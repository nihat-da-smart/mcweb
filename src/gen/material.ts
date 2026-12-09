// Port of MaterialSystem / MaterialRuleContext / material rules and conditions (surface building, ore veins).
import { f, mapD, toInt, roundF } from './num';
import { Volume, DF } from './density';
import { Bound } from './aquifer';
import { RandomState, nsId } from './state';
import { Xoroshiro, RandomSource, nextIntBetweenInclusive } from './random';
import type { Noise } from './noise';
import { coldEnoughToSnow, shouldMeltIceberg, BiomeClimate } from './biomeinfo';
import type { Blocks } from '../shared/blocks';
import { WAY_BELOW_MIN_Y } from './aquifer';

export interface GenContext { minY: number; height: number; seaLevel: number; }
export interface ChunkLike {
  get(x: number, y: number, z: number): number;                // local x,z; world y
  set(x: number, y: number, z: number, state: number): void;   // updates WG heightmaps
  surfaceWG(x: number, z: number): number;                     // getHeight(WORLD_SURFACE_WG)
  markPost(x: number, y: number, z: number): void;
  highestFilledSection(): number;                              // section index or -1
}
export interface StateTables { air: Uint8Array; fluid: Uint8Array; }
type Rule = (x: number, y: number, z: number) => number; // -1 = no result
type Cond = () => boolean;
const anchorY = (a: any, g: GenContext) => ('absolute' in a ? a.absolute : 'above_bottom' in a ? g.minY + a.above_bottom : 'below_top' in a ? g.height - 1 + g.minY - a.below_top : g.seaLevel + (a.relative_to_sea_level ?? 0));

class Ctx {
  lastXZ = -9007199254740000; lastY = -9007199254740000;
  blockX = 0; blockY = 0; blockZ = 0; gradX = 0; gradZ = 0; surfaceDepth = 0;
  private lastSec = this.lastXZ - 1; private secondary = 0; private lastMin = this.lastXZ - 1; private minSurface = 0;
  private biome = -1; waterHeight = 0; stoneBelow = 0; stoneAbove = 0;
  private prelimVol: Volume; private prelimBuf: Float32Array | null = null;
  constructor(public sys: MaterialSystem, public expected: Volume, public samplers: (fn: DF) => Bound, public biomeAt: (x: number, y: number, z: number) => number, public gen: GenContext, public possible: Set<number> | null) {
    this.prelimVol = new Volume(expected.sizeX, 1, expected.sizeZ, expected.minX, 0, expected.minZ);
  }
  updateXZ(x: number, z: number, gx: number, gz: number) { this.lastXZ++; this.lastY++; this.blockX = x; this.blockZ = z; this.gradX = gx; this.gradZ = gz; this.surfaceDepth = this.sys.getSurfaceDepth(x, z); }
  updateY(above: number, below: number, water: number, y: number) { this.lastY++; this.biome = -1; this.blockY = y; this.waterHeight = water; this.stoneBelow = below; this.stoneAbove = above; }
  getSecondary() { if (this.lastSec !== this.lastXZ) { this.lastSec = this.lastXZ; this.secondary = this.sys.surfaceSecondary.get(this.blockX, 0.0, this.blockZ); } return this.secondary; }
  getBiome() { if (this.biome < 0) this.biome = this.biomeAt(this.blockX, this.blockY, this.blockZ); return this.biome; }
  getMinSurfaceLevel() {
    if (this.lastMin !== this.lastXZ) {
      this.lastMin = this.lastXZ;
      const i = this.prelimVol.indexOfBlock(this.blockX, 0, this.blockZ); let lvl: number;
      const b = this.samplers(this.sys.prelimFn);
      if (i !== -1) { if (!this.prelimBuf) { this.prelimBuf = new Float32Array(this.prelimVol.size); b.s.sampleVolume(b.c, this.prelimBuf, this.prelimVol); } lvl = this.prelimBuf[i]; }
      else lvl = b.value(this.blockX, 0, this.blockZ);
      this.minSurface = Math.floor(lvl) + this.surfaceDepth - 8;
    }
    return this.minSurface;
  }
}

export class MaterialSystem {
  clayBands: number[]; private clayOffset: Noise; private surfaceNoise: Noise; surfaceSecondary: Noise;
  private badPillar: Noise; private badRoof: Noise; private badSurface: Noise; private icePillar: Noise; private iceRoof: Noise; private iceSurface: Noise;
  prelimFn: DF; private scratch: any;
  private defaultBlock: number; private water: number; private snowBlock: number; private packedIce: number; private dirt: number;
  private erodedBadlands: number; private frozenOcean: number; private deepFrozenOcean: number;
  constructor(private rs: RandomState, private blocks: Blocks, private st: StateTables, public seaLevel: number, private biomeNames: string[], private climates: BiomeClimate[]) {
    const s = rs.data.settings;
    this.defaultBlock = blocks.parse(s.default_block);
    this.prelimFn = rs.fn(s.noise_router.chunk_surface_level ?? 0);
    this.scratch = rs.random.scratch();
    const n = (k: string) => rs.noise(k);
    this.clayOffset = n('clay_bands_offset');
    this.clayBands = this.generateBands(rs.random.fromHashOf('minecraft:clay_bands'));
    this.surfaceNoise = n('surface'); this.surfaceSecondary = n('surface_secondary');
    this.badPillar = n('badlands_pillar'); this.badRoof = n('badlands_pillar_roof'); this.badSurface = n('badlands_surface');
    this.icePillar = n('iceberg_pillar'); this.iceRoof = n('iceberg_pillar_roof'); this.iceSurface = n('iceberg_surface');
    this.water = blocks.id('water'); this.snowBlock = blocks.id('snow_block'); this.packedIce = blocks.id('packed_ice'); this.dirt = blocks.id('dirt');
    const bi = (k: string) => biomeNames.indexOf('minecraft:' + k);
    this.erodedBadlands = bi('eroded_badlands'); this.frozenOcean = bi('frozen_ocean'); this.deepFrozenOcean = bi('deep_frozen_ocean');
  }
  getSurfaceDepth(x: number, z: number): number {
    const nv = this.surfaceNoise.get(x, 0.0, z);
    return toInt(nv * 2.75 + 3.0 + this.rs.random.atInto(this.scratch, x, 0, z).nextDouble() * 0.25);
  }
  getBand(x: number, y: number, z: number): number {
    const off = roundF(f(this.clayOffset.get(x, 0.0, z) * 4));
    return this.clayBands[(y + off + 192) % 192];
  }
  private generateBands(r: RandomSource): number[] {
    const b = this.blocks, T = b.id('terracotta'), bands = new Array<number>(192).fill(T);
    for (let i = 0; i < 192; i++) { i += r.nextIntB(5) + 1; if (i < 192) bands[i] = b.id('orange_terracotta'); }
    const make = (base: number, state: number) => { const count = nextIntBetweenInclusive(r, 6, 15); for (let i = 0; i < count; i++) { const w = base + r.nextIntB(3), start = r.nextIntB(192); for (let p = 0; start + p < 192 && p < w; p++) bands[start + p] = state; } };
    make(1, b.id('yellow_terracotta')); make(2, b.id('brown_terracotta')); make(1, b.id('red_terracotta'));
    const white = nextIntBetweenInclusive(r, 9, 15); const W = b.id('white_terracotta'), LG = b.id('light_gray_terracotta');
    for (let i = 0, start = 0; i < white && start < 192; start += r.nextIntB(16) + 4) {
      bands[start] = W;
      if (start - 1 > 0 && r.nextBoolean()) bands[start - 1] = LG;
      if (start + 1 < 192 && r.nextBoolean()) bands[start + 1] = LG;
      i++;
    }
    return bands;
  }

  // ---------------- rule compilation
  private compileRule(def: any, c: Ctx): Rule {
    if (typeof def === 'string') return this.compileRule(this.rs.data.materialRules[nsId(def)], c);
    const t = def.type.replace('minecraft:', '');
    switch (t) {
      case 'block': { const s = this.blocks.parse(def.result_state); return () => s; }
      case 'bandlands': return (x, y, z) => this.getBand(x, y, z);
      case 'sequence': {
        if (def.sequence.length === 1) return this.compileRule(def.sequence[0], c);
        const rs: Rule[] = def.sequence.map((r: any) => this.compileRule(r, c));
        return (x, y, z) => { for (let i = 0; i < rs.length; i++) { const s = rs[i](x, y, z); if (s >= 0) return s; } return -1; };
      }
      case 'condition': { const cond = this.compileCond(def.if_true, c), then = this.compileRule(def.then_run, c); return (x, y, z) => (!cond() ? -1 : then(x, y, z)); }
      case 'ore_vein': {
        const b = this.blocks, ore = b.parse(def.ore_block), raw = b.parse(def.raw_ore_block), filler = b.parse(def.filler_block), chance = f(def.raw_ore_chance);
        const prefilled = (fnDef: any) => { const bd = c.samplers(this.rs.fn(fnDef)); const buf = new Float32Array(c.expected.size); bd.s.sampleVolume(bd.c, buf, c.expected); return () => { const i = c.expected.indexOfBlock(c.blockX, c.blockY, c.blockZ); return i === -1 ? bd.value(c.blockX, c.blockY, c.blockZ) : buf[i]; }; };
        const density = prefilled(def.density), richness = prefilled(def.richness);
        const gapB = c.samplers(this.rs.fn(def.filler_gap));
        const factory = this.rs.factory('minecraft:ore'), scratch = factory.scratch() as any;
        return (x, y, z) => {
          const d = density(); if (d <= 0) return -1;
          const r = factory.atInto(scratch, x, y, z);
          if (r.nextFloat() > d) return -1;
          const rich = richness();
          if (r.nextFloat() < rich && gapB.value(c.blockX, c.blockY, c.blockZ) < 0) return r.nextFloat() < chance ? raw : ore;
          return filler;
        };
      }
      default: throw new Error('material rule ' + def.type);
    }
  }
  private biomeSet(v: string | string[]): Set<number> {
    const names: string[] = [];
    for (const e of Array.isArray(v) ? v : [v]) { if (e.startsWith('#')) names.push(...(this.rs.data.biomeTags[nsId(e.slice(1))] ?? [])); else names.push(nsId(e)); }
    return new Set(names.map((n) => this.biomeNames.indexOf(n)).filter((i) => i >= 0));
  }
  private compileCond(def: any, c: Ctx): Cond {
    if (typeof def === 'string') return this.compileCond(this.rs.data.materialConditions[nsId(def)], c);
    const t = def.type.replace('minecraft:', '');
    const lazyY = (compute: () => boolean): Cond => { let last = c.lastY - 1, res = false; return () => { if (c.lastY !== last) { last = c.lastY; res = compute(); } return res; }; };
    const lazyXZ = (compute: () => boolean): Cond => { let last = c.lastXZ - 1, res = false; return () => { if (c.lastXZ !== last) { last = c.lastXZ; res = compute(); } return res; }; };
    switch (t) {
      case 'above_preliminary_surface': return () => c.blockY >= c.getMinSurfaceLevel();
      case 'biome': {
        const set = this.biomeSet(def.biome_is);
        if (c.possible) {
          let never = true; for (const b of set) if (c.possible.has(b)) { never = false; break; }
          if (never) return () => false;
          let always = true; for (const b of c.possible) if (!set.has(b)) { always = false; break; }
          if (always) return () => true;
        }
        return lazyY(() => set.has(c.getBiome()));
      }
      case 'hole': return lazyXZ(() => c.surfaceDepth <= 0);
      case 'noise_threshold': {
        const noise = this.rs.noise(def.noise), lo = def.min_threshold, hi = def.max_threshold;
        if (def.is_3d) { let last = c.lastY - 1, v = 0; return () => { if (last !== c.lastY) { v = noise.get(c.blockX, c.blockY, c.blockZ); last = c.lastY; } return v >= lo && v <= hi; }; }
        let last = c.lastXZ - 1, v = 0; return () => { if (last !== c.lastXZ) { v = noise.get(c.blockX, 0.0, c.blockZ); last = c.lastXZ; } return v >= lo && v <= hi; };
      }
      case 'not': { const inner = this.compileCond(def.invert, c); return () => !inner(); }
      case 'steep': return lazyXZ(() => c.gradX <= -4 || c.gradZ >= 4);
      case 'stone_depth': {
        const ceiling = def.surface_type === 'ceiling', off = def.offset, add = def.add_surface_depth, range = def.secondary_depth_range;
        return lazyY(() => { const sd = ceiling ? c.stoneBelow : c.stoneAbove; const sec = range === 0 ? 0 : toInt(mapD(c.getSecondary(), -1.0, 1.0, 0.0, range)); return sd <= 1 + off + (add ? c.surfaceDepth : 0) + sec; });
      }
      case 'temperature': return () => coldEnoughToSnow(this.climates[c.getBiome()], c.blockX, c.blockY, c.blockZ, this.seaLevel);
      case 'vertical_gradient': {
        const lo = anchorY(def.true_at_and_below, c.gen), hi = anchorY(def.false_at_and_above, c.gen), fct = this.rs.factory(def.random_name), scratch = fct.scratch() as any;
        return lazyY(() => { const y = c.blockY; if (y <= lo) return true; if (y >= hi) return false; const p = mapD(y, lo, hi, 1.0, 0.0); return fct.atInto(scratch, c.blockX, y, c.blockZ).nextFloat() < p; });
      }
      case 'water': { const off = def.offset, mul = def.surface_depth_multiplier, add = def.add_stone_depth; return lazyY(() => c.waterHeight === -2147483648 || c.blockY + (add ? c.stoneAbove : 0) >= c.waterHeight + off + c.surfaceDepth * mul); }
      case 'y_above': { const mul = def.surface_depth_multiplier, add = def.add_stone_depth, a = anchorY(def.anchor, c.gen); return lazyY(() => c.blockY + (add ? c.stoneAbove : 0) >= a + c.surfaceDepth * mul); }
      default: throw new Error('material condition ' + def.type);
    }
  }

  buildSurface(chunk: ChunkLike, vol: Volume, samplers: (fn: DF) => Bound, biomeAt: (x: number, y: number, z: number) => number, gen: GenContext, possible: Set<number> | null) {
    const minX = vol.minX, minZ = vol.minZ, minY = gen.minY, maxY = gen.minY + gen.height - 1, st = this.st;
    const hf = chunk.highestFilledSection();
    const maxBlockY = (hf + (minY >> 4)) * 16 + 15;
    const narrowed = new Volume(vol.sizeX, Math.max(maxBlockY - vol.minY + 1, 1), vol.sizeZ, vol.minX, vol.minY, vol.minZ);
    const c = new Ctx(this, narrowed, samplers, biomeAt, gen, possible);
    const rule = this.compileRule(this.rs.data.settings.material_rule, c);
    const setBlock = (x: number, y: number, z: number, s: number) => { if (y >= minY && y <= maxY) { chunk.set(x, y, z, s); if (st.fluid[s]) chunk.markPost(x, y, z); } };
    const gX = (x: number, z: number) => chunk.surfaceWG(Math.min(x + 1, 15), z) - chunk.surfaceWG(Math.max(x - 1, 0), z);
    const gZ = (x: number, z: number) => chunk.surfaceWG(x, Math.min(z + 1, 15)) - chunk.surfaceWG(x, Math.max(z - 1, 0));
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const bx = minX + x, bz = minZ + z;
      const startH = chunk.surfaceWG(x, z) + 1;
      const surfaceBiome = biomeAt(bx, startH, bz);
      if (surfaceBiome === this.erodedBadlands) this.erodedBadlandsExtension(chunk, setBlock, x, z, bx, bz, startH, minY);
      const height = chunk.surfaceWG(x, z) + 1;
      c.updateXZ(bx, bz, gX(x, z), gZ(x, z));
      let above = 0, water = -2147483648, nextCeil = 2147483647;
      for (let y = height; y >= minY; y--) {
        const old = y > maxY ? 0 : chunk.get(x, y, z);
        if (st.air[old]) { above = 0; water = -2147483648; }
        else if (st.fluid[old]) { if (water === -2147483648) water = y + 1; }
        else {
          if (nextCeil >= y) {
            nextCeil = WAY_BELOW_MIN_Y;
            for (let ly = y - 1; ly >= minY - 1; ly--) { const ns = ly < minY ? 0 : chunk.get(x, ly, z); if (st.air[ns] || st.fluid[ns]) { nextCeil = ly + 1; break; } }
          }
          above++;
          c.updateY(above, y - nextCeil + 1, water, y);
          if (y >= minY && y <= maxY) { const s = rule(bx, y, bz); if (s >= 0) setBlock(x, y, z, s); }
        }
      }
      if (surfaceBiome === this.frozenOcean || surfaceBiome === this.deepFrozenOcean) this.frozenOceanExtension(c.getMinSurfaceLevel(), surfaceBiome, chunk, setBlock, x, z, bx, bz, startH, maxY, minY);
    }
  }
  /** MaterialSystem.topMaterial (used when carving through grass); compiles the rule again like the game does */
  topMaterial(chunk: ChunkLike, samplers: (fn: DF) => Bound, biomeAt: (x: number, y: number, z: number) => number, gen: GenContext, lx: number, y: number, lz: number, bx: number, bz: number, underFluid: boolean): number {
    const vol = new Volume(1, 1, 1, bx, y, bz);
    const c = new Ctx(this, vol, samplers, biomeAt, gen, null);
    const rule = this.compileRule(this.rs.data.settings.material_rule, c);
    const gx = chunk.surfaceWG(Math.min(lx + 1, 15), lz) - chunk.surfaceWG(Math.max(lx - 1, 0), lz), gz = chunk.surfaceWG(lx, Math.min(lz + 1, 15)) - chunk.surfaceWG(lx, Math.max(lz - 1, 0));
    c.updateXZ(bx, bz, gx, gz);
    c.updateY(1, 1, underFluid ? y + 1 : -2147483648, y);
    return rule(bx, y, bz);
  }
  private erodedBadlandsExtension(chunk: ChunkLike, setBlock: (x: number, y: number, z: number, s: number) => void, x: number, z: number, bx: number, bz: number, height: number, minY: number) {
    const buffer = Math.min(Math.abs(this.badSurface.get(bx, 0.0, bz) * 8.25), f(this.badPillar.get(bx * 0.2, 0.0, bz * 0.2) * 15));
    if (buffer <= 0.0) return;
    const floor = Math.abs(this.badRoof.get(bx * 0.75, 0.0, bz * 0.75) * 1.5);
    const top = 64.0 + Math.min(buffer * buffer * 2.5, Math.ceil(floor * 50.0) + 24.0);
    const startY = Math.floor(top);
    if (height <= startY) {
      const get = (y: number) => (y > 319 ? 0 : chunk.get(x, y, z));
      for (let y = startY; y >= minY; y--) { const o = get(y); if (o === this.defaultBlock) break; if (o === this.water) return; }
      for (let y = startY; y >= minY && this.st.air[get(y)]; y--) setBlock(x, y, z, this.defaultBlock);
    }
  }
  private frozenOceanExtension(minSurface: number, biome: number, chunk: ChunkLike, setBlock: (x: number, y: number, z: number, s: number) => void, x: number, z: number, bx: number, bz: number, height: number, maxY: number, minY: number) {
    const sea = this.seaLevel;
    const iceberg = Math.min(Math.abs(this.iceSurface.get(bx, 0.0, bz) * 8.25), f(this.icePillar.get(bx * 1.28, 0.0, bz * 1.28) * 15));
    if (iceberg <= 1.8) return;
    const roof = Math.abs(this.iceRoof.get(bx * 1.17, 0.0, bz * 1.17) * 1.5);
    let top = Math.min(iceberg * iceberg * 1.2, Math.ceil(roof * 40.0) + 14.0);
    if (shouldMeltIceberg(this.climates[biome], bx, sea, bz, sea)) top -= 2.0;
    if (top <= 2.0) return;
    const bottom = sea - top - 7.0; top += sea;
    const r = this.rs.random.at(bx, 0, bz);
    const maxSnow = 2 + r.nextIntB(4), minSnowH = sea + 18 + r.nextIntB(10);
    let snow = 0;
    const get = (y: number) => (y > maxY || y < minY ? 0 : chunk.get(x, y, z));
    for (let y = Math.max(height, toInt(top) + 1); y >= minSurface; y--) {
      if ((this.st.air[get(y)] && y < toInt(top) && r.nextDouble() > 0.01) || (get(y) === this.water && y > toInt(bottom) && y < sea && r.nextDouble() > 0.15)) {
        if (snow <= maxSnow && y > minSnowH) { setBlock(x, y, z, this.snowBlock); snow++; } else setBlock(x, y, z, this.packedIce);
      }
    }
  }
}
