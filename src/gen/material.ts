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
  /** the expected volume flattened to y 0 (for the preliminary surface and the functions of x and z alone) */
  expected2d: Volume; private prelimBuf: Float32Array | null = null;
  /** MaterialRuleContext.densityGetterCache: one getter per function, shared by the rules that read it */
  private getters = new Map<string, () => number>();
  constructor(public sys: MaterialSystem, public expected: Volume, public samplers: (fn: DF) => Bound, public biomeAt: (x: number, y: number, z: number) => number, public gen: GenContext, public possible: Set<number> | null) {
    this.expected2d = new Volume(expected.sizeX, 1, expected.sizeZ, expected.minX, 0, expected.minZ, expected.stepX, 1, expected.stepZ);
  }
  /**
   * MaterialRuleContext.getDensitiesInChunk: read from a buffer filled over the expected volume (2d for a function without y)
   * when asked to prefill and the block is in it, else sampled at the block once per column or block
   */
  density(fn: DF, prefill: boolean): () => number {
    let g = this.getters.get(fn.key);
    if (!g) {
      const is2d = (fn.axes() & 2) === 0, b = this.samplers(fn), vol = is2d ? this.expected2d : this.expected;
      let buf: Float32Array | null = null, last = is2d ? this.lastXZ : this.lastY, v = 0;
      const getter = Object.assign(() => {
        if (buf) { const i = vol.indexOfBlock(this.blockX, is2d ? 0 : this.blockY, this.blockZ); if (i !== -1) return buf[i]; }
        const now = is2d ? this.lastXZ : this.lastY;
        if (now !== last) { last = now; v = b.value(this.blockX, this.blockY, this.blockZ); }
        return v;
      }, { prefill: () => { if (!buf) { buf = new Float32Array(vol.size); b.s.sampleVolume(b.c, buf, vol); } } });
      this.getters.set(fn.key, (g = getter));
    }
    if (prefill) (g as unknown as { prefill(): void }).prefill();
    return g;
  }
  updateXZ(x: number, z: number, gx: number, gz: number) { this.lastXZ++; this.lastY++; this.blockX = x; this.blockZ = z; this.gradX = gx; this.gradZ = gz; this.surfaceDepth = this.sys.getSurfaceDepth(x, z); }
  updateY(above: number, below: number, water: number, y: number) { this.lastY++; this.biome = -1; this.blockY = y; this.waterHeight = water; this.stoneBelow = below; this.stoneAbove = above; }
  getSecondary() { if (this.lastSec !== this.lastXZ) { this.lastSec = this.lastXZ; this.secondary = this.sys.surfaceSecondary.get(this.blockX, 0.0, this.blockZ); } return this.secondary; }
  getBiome() { if (this.biome < 0) this.biome = this.biomeAt(this.blockX, this.blockY, this.blockZ); return this.biome; }
  getMinSurfaceLevel() {
    if (this.lastMin !== this.lastXZ) {
      this.lastMin = this.lastXZ;
      const i = this.expected2d.indexOfBlock(this.blockX, 0, this.blockZ); let lvl: number;
      const b = this.samplers(this.sys.prelimFn);
      if (i !== -1) { if (!this.prelimBuf) { this.prelimBuf = new Float32Array(this.expected2d.size); b.s.sampleVolume(b.c, this.prelimBuf, this.expected2d); } lvl = this.prelimBuf[i]; }
      else lvl = b.value(this.blockX, 0, this.blockZ);
      this.minSurface = Math.floor(lvl) + this.surfaceDepth - 8;
    }
    return this.minSurface;
  }
}
/** a rule compiled against a context (ChunkTerrainBuilder.ruleEvaluator) */
export interface RuleEvaluation { ctx: Ctx; rule: Rule; }

export class MaterialSystem {
  clayBands: number[]; private clayOffset: Noise; private surfaceNoise: Noise; surfaceSecondary: Noise;
  private badPillar: Noise; private badRoof: Noise; private badSurface: Noise; private icePillar: Noise; private iceRoof: Noise; private iceSurface: Noise;
  prelimFn: DF; private scratch: any;
  private water: number; private snowBlock: number; private packedIce: number; private dirt: number; private stone: number;
  private erodedBadlands: number; private frozenOcean: number; private deepFrozenOcean: number;
  constructor(private rs: RandomState, private blocks: Blocks, private st: StateTables, public seaLevel: number, private biomeNames: string[], private climates: BiomeClimate[]) {
    const s = rs.data.settings;
    this.prelimFn = rs.fn(s.noise_router.chunk_surface_level ?? 0);
    this.scratch = rs.random.scratch();
    const n = (k: string) => rs.noise(k);
    this.clayOffset = n('clay_bands_offset');
    this.clayBands = this.generateBands(rs.random.fromHashOf('minecraft:clay_bands'));
    this.surfaceNoise = n('surface'); this.surfaceSecondary = n('surface_secondary');
    this.badPillar = n('badlands_pillar'); this.badRoof = n('badlands_pillar_roof'); this.badSurface = n('badlands_surface');
    this.icePillar = n('iceberg_pillar'); this.iceRoof = n('iceberg_pillar_roof'); this.iceSurface = n('iceberg_surface');
    this.water = blocks.id('water'); this.snowBlock = blocks.id('snow_block'); this.packedIce = blocks.id('packed_ice'); this.dirt = blocks.id('dirt'); this.stone = blocks.id('stone');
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
        const density = c.density(this.rs.fn(def.density), true), richness = c.density(this.rs.fn(def.richness), true), gap = c.density(this.rs.fn(def.filler_gap), false);
        const factory = this.rs.factory('minecraft:ore'), scratch = factory.scratch() as any;
        return (x, y, z) => {
          const d = density(); if (d <= 0) return -1;
          const r = factory.atInto(scratch, x, y, z);
          if (r.nextFloat() > d) return -1;
          const rich = richness();
          if (r.nextFloat() < rich && gap() < 0) return r.nextFloat() < chance ? raw : ore;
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

  /**
   * ChunkTerrainBuilder's rule: the material rule (or, with the surface disabled, stone everywhere) compiled against a context
   * over the expected volume (NoiseChunk.volumeWithBlocks)
   */
  evaluator(expected: Volume, samplers: (fn: DF) => Bound, biomeAt: (x: number, y: number, z: number) => number, gen: GenContext, possible: Set<number> | null, disabled = false): RuleEvaluation {
    const ctx = new Ctx(this, expected, samplers, biomeAt, gen, possible);
    const rule = disabled ? ((() => this.stone) as Rule) : this.compileRule(this.rs.data.settings.material_rule, ctx);
    return { ctx, rule };
  }
  /** SurfaceExtensions.extendErodedBadlands: the pillars of eroded badlands, raised as solid in the noise column */
  extendErodedBadlands(col: TerrainColumn, bx: number, bz: number) {
    const buffer = Math.min(Math.abs(this.badSurface.get(bx, 0.0, bz) * 8.25), f(this.badPillar.get(bx * 0.2, 0.0, bz * 0.2) * 15));
    if (buffer <= 0.0) return;
    const floor = Math.abs(this.badRoof.get(bx * 0.75, 0.0, bz * 0.75) * 1.5);
    const top = 64.0 + Math.min(buffer * buffer * 2.5, Math.ceil(floor * 50.0) + 24.0);
    const startY = Math.min(Math.floor(top), col.maxBlockY());
    if (col.topBlockY() + 1 <= startY) {
      for (let y = startY; y >= col.minY; y--) { const b = col.get(y); if (b === SOLID) break; if (this.blocks.stateBlock[b] === this.waterBlock) return; }
      for (let y = startY; y >= col.minY && col.get(y) === 0; y--) col.setSolid(y);
    }
  }
  private get waterBlock() { return this.blocks.stateBlock[this.water]; }
  /** SurfaceExtensions.extendFrozenOcean: icebergs of packed ice with snow on top, over air and the sea */
  extendFrozenOcean(minSurface: number, biome: number, get: (y: number) => number, set: (y: number, s: number) => void, bx: number, bz: number, height: number) {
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
    for (let y = Math.max(height, toInt(top) + 1); y >= minSurface; y--) {
      const b = get(y);
      if ((this.st.air[b] && y < toInt(top) && r.nextDouble() > 0.01) || (this.blocks.stateBlock[b] === this.waterBlock && y > toInt(bottom) && y < sea && r.nextDouble() > 0.15)) {
        if (snow <= maxSnow && y > minSnowH) { set(y, this.snowBlock); snow++; } else set(y, this.packedIce);
      }
    }
  }
}

/** NoiseColumn.SOLID: a block of the noise that the material rules decide (air is 0, anything else is a fluid from the aquifer) */
export const SOLID = -1;
/** NoiseColumn: what the noise and the aquifer give a column, from the bottom (prepared again for each column) */
export class TerrainColumn {
  blocks: Int32Array; fluidUpdates: Uint8Array; topIndexY = -1; gradX = 0; gradZ = 0;
  constructor(public minY: number, size: number) { this.blocks = new Int32Array(size); this.fluidUpdates = new Uint8Array(size); }
  get size() { return this.blocks.length; }
  blockY(i: number) { return i + this.minY; }
  get(y: number): number { const i = y - this.minY; return i >= 0 && i < this.blocks.length ? this.blocks[i] : 0; }
  setSolid(y: number) { const i = y - this.minY; this.blocks[i] = SOLID; this.topIndexY = Math.max(this.topIndexY, i); }
  /** the index just above the nearest block below `i` that is not solid, or far below the world when there is none */
  ceilingBelow(i: number): number { for (let p = i - 1; p >= 0; p--) if (this.blocks[p] !== SOLID) return p + 1; return WAY_BELOW_MIN_Y; }
  findTopSolidBlockY(): number { for (let i = this.topIndexY; i >= 0; i--) if (this.blocks[i] === SOLID) return this.minY + i; return this.minY - 1; }
  topBlockY() { return this.minY + this.topIndexY; }
  maxBlockY() { return this.minY + this.blocks.length - 1; }
}
