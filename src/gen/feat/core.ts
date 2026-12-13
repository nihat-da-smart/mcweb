// Feature decoration core: placed features, placement modifiers, block predicates, state providers and rule tests.
import type { Blocks } from '../../shared/blocks';
import { StateInfo } from '../../shared/stateinfo';
import type { TerrainGenerator } from '../chunkgen';
import { nsId } from '../state';
import { RandomSource, WorldgenRandom, LegacyRandom } from '../random';
import { sampleInt, sampleHeight, GenY, anchorY } from '../providers';
import { NormalNoiseDef, Noise } from '../noise';
import { f, clampedMapD } from '../num';
import { BIOME_INFO, coldEnoughToSnow } from '../biomeinfo';
import { Level, MIN_Y, DX, DY, DZ, DIR_ID, DIR_NAMES, AXIS_NAME, HM_NAMES, OCEAN_FLOOR, WORLD_SURFACE, MOTION_BLOCKING } from './level';
import { Rules, fluidId, fluidProp, propsMatch } from './rules';
import { ShapeUpdater } from './shape';

export type Pred = (x: number, y: number, z: number) => boolean;
export type Prov = (r: RandomSource, x: number, y: number, z: number) => number;
export type RuleTest = (s: number, r: RandomSource, y: number) => boolean;
export type Mod = (r: RandomSource, x: number, y: number, z: number, out: number[]) => void;
export type FeatureFn = (D: Core, c: any, r: RandomSource, x: number, y: number, z: number) => boolean;
export interface Placed { mods: Mod[]; cfg: any; fn: FeatureFn | null; name: string | null; type: string; }
export const FEATURES: Record<string, FeatureFn> = {};
const strip = (s: string) => (s.startsWith('minecraft:') ? s.slice(10) : s);
export const typeOf = (d: any) => strip(String(d.type));

export class Core {
  L: Level; rules: Rules; shapes: ShapeUpdater; genY: GenY; data: any;
  /** feature types that have no implementation yet: type -> number of skipped placements */
  missing = new Map<string, number>();
  /** set of placed feature names per biome index (BiomeGenerationSettings.hasFeature) */
  biomeFeatures: Set<string>[]; hasPrecipitation: boolean[];
  topName: string | null = null;
  /** block entity data that features leave with the chunk (a dungeon's chest loot table and spawner mob) */
  bes: any[] | null = null;
  /** entities that features place (the End's crystals) */
  ents: any[] | null = null;
  private tagCache = new Map<string, Uint8Array>(); private setCache = new Map<string, Uint8Array>();
  private predCache = new WeakMap<object, Pred>(); private provCache = new WeakMap<object, Prov>(); private ruleCache = new WeakMap<object, RuleTest>();
  private placedCache = new WeakMap<object, Placed>(); private placedByName = new Map<string, Placed>(); private parseCache = new WeakMap<object, number>();
  private strStates = new Map<string, number>();
  constructor(data: any, public blocks: Blocks, public info: StateInfo, public gen: TerrainGenerator, public seed: bigint) {
    this.data = data;
    this.L = new Level(blocks, info, gen, data.blockTags, data.dimension);
    this.rules = new Rules(blocks, info, data.blockTags, data.fluidTags ?? {});
    this.shapes = new ShapeUpdater(blocks, info, this.rules);
    const s = data.settings;
    this.genY = { minY: s.noise.min_y, height: s.noise.height, seaLevel: s.sea_level };
    this.biomeFeatures = gen.biomeNames.map((n) => { const set = new Set<string>(); for (const step of data.biomes[n]?.features ?? []) for (const k of [step].flat()) set.add(nsId(k)); return set; });
    this.hasPrecipitation = gen.biomeNames.map((n) => data.biomes[n]?.has_precipitation !== false);
  }
  /** the block tags changed (a /reload): everything worked out from them is worked out again as it is next asked for */
  retag() {
    const d = this.data;
    this.tagCache = new Map(); this.setCache = new Map(); this.predCache = new WeakMap(); this.provCache = new WeakMap(); this.ruleCache = new WeakMap();
    this.placedCache = new WeakMap(); this.placedByName = new Map(); this.parseCache = new WeakMap();
    this.L.retag(d.blockTags);
    this.rules = new Rules(this.blocks, this.info, d.blockTags, d.fluidTags ?? {});
    this.shapes = new ShapeUpdater(this.blocks, this.info, this.rules);
  }
  // ---------------- states, tags and sets
  private biomeTagCache = new Map<string, Set<number>>();
  /** the biomes of a biome tag, as the generator's biome indices */
  biomeTag(name: string): Set<number> {
    let t = this.biomeTagCache.get(name);
    if (!t) { const l: string[] = this.data.biomeTags?.['minecraft:' + name] ?? []; t = new Set(l.map((b) => this.gen.biomeNames.indexOf(b)).filter((i) => i >= 0)); this.biomeTagCache.set(name, t); }
    return t;
  }
  tag(name: string): Uint8Array {
    name = strip(name.startsWith('#') ? name.slice(1) : name);
    let t = this.tagCache.get(name);
    if (!t) { t = this.blocks.stateSet(this.data.blockTags['minecraft:' + name] ?? []); this.tagCache.set(name, t); }
    return t;
  }
  /** HolderSet<Block>: a block id, a "#tag" or a list of block ids */
  blockSet(def: string | string[]): Uint8Array {
    if (typeof def === 'string' && def.startsWith('#')) return this.tag(def);
    const key = typeof def === 'string' ? def : def.join(','); let t = this.setCache.get(key);
    if (!t) { t = this.blocks.stateSet((typeof def === 'string' ? [def] : def).map(strip)); this.setCache.set(key, t); }
    return t;
  }
  /** block state from JSON (a block id or {id, properties}) */
  state(def: any): number {
    if (typeof def === 'string') { let s = this.strStates.get(def); if (s === undefined) { s = this.blocks.parse(def); this.strStates.set(def, s); } return s; }
    let s = this.parseCache.get(def);
    if (s === undefined) { s = this.blocks.parse(def); this.parseCache.set(def, s); }
    return s;
  }
  id(name: string, props?: Record<string, string>): number { return this.blocks.id(name, props); }
  is(s: number, name: string): boolean { return this.blocks.names[this.blocks.stateBlock[s]] === name; }
  isA(s: number, cls: string): boolean { return this.info.isA(this.blocks.names[this.blocks.stateBlock[s]], cls); }
  hasValue(s: number, prop: string, value: string): boolean { const p = this.blocks.props[this.blocks.stateBlock[s]].find((q) => q[0] === prop); return !!p && p[1].includes(value); }
  /** BlockState.trySetValue */
  trySet(s: number, prop: string, value: string): number { return this.hasValue(s, prop, value) ? this.blocks.with(s, prop, value) : s; }

  // ---------------- biome climate
  /** Biome.shouldFreeze(level, pos, false) */
  shouldFreeze(biome: number, x: number, y: number, z: number): boolean {
    if (!coldEnoughToSnow(this.gen.climates[biome], x, y, z, this.genY.seaLevel)) return false;
    if (this.L.outsideBuildHeight(y)) return false;
    return this.L.get(x, y, z) === this.L.WATER;
  }
  /** Biome.shouldSnow */
  shouldSnow(biome: number, x: number, y: number, z: number): boolean {
    if (!this.hasPrecipitation[biome] || !coldEnoughToSnow(this.gen.climates[biome], x, y, z, this.genY.seaLevel)) return false;
    if (this.L.outsideBuildHeight(y)) return false;
    const s = this.L.get(x, y, z), snow = this.id('snow');
    return (this.L.isAir(s) || this.is(s, 'snow')) && this.rules.canSurvive(snow, x, y, z, this.L);
  }

  // ---------------- block predicates
  pred(def: any): Pred {
    let p = this.predCache.get(def);
    if (!p) { p = this.makePred(def); this.predCache.set(def, p); }
    return p;
  }
  private makePred(d: any): Pred {
    const L = this.L, o = d.offset ?? [0, 0, 0], ox = o[0], oy = o[1], oz = o[2], t = typeOf(d);
    switch (t) {
      case 'matching_blocks': { const set = this.blockSet(d.blocks); return (x, y, z) => set[L.get(x + ox, y + oy, z + oz)] === 1; }
      case 'matching_block_tag': { const set = this.tag(d.tag); return (x, y, z) => set[L.get(x + ox, y + oy, z + oz)] === 1; }
      case 'matching_fluids': {
        const names: string[] = [];
        for (const n of [d.fluids].flat()) { if (n.startsWith('#')) names.push(...(this.data.fluidTags?.[nsId(n.slice(1))] ?? [])); else names.push(nsId(n)); }
        // (26.4: and the fluid state's properties, such as only sources)
        const fl = this.info.fluid, want = d.state as Record<string, any> | undefined;
        return (x, y, z) => {
          const v = fl[L.get(x + ox, y + oy, z + oz)];
          return names.includes(fluidId(v)) && propsMatch(want, (k) => fluidProp(v, k));
        };
      }
      case 'solid': return (x, y, z) => L.solid(L.get(x + ox, y + oy, z + oz));
      // (26.4) BelowHeightmapPredicate: under the heightmap's surface at the position itself
      case 'below_heightmap': { const hm = HM_NAMES[d.heightmap]; return (x, y, z) => y < L.height(hm, x, z); }
      case 'height_range': { const lo = anchorY(d.min_inclusive, this.genY), hi = anchorY(d.max_inclusive, this.genY); return (_x, y) => y >= lo && y <= hi; }
      case 'replaceable': return (x, y, z) => L.replaceable(L.get(x + ox, y + oy, z + oz));
      case 'has_sturdy_face': { const dir = DIR_ID[d.direction]; return (x, y, z) => L.sturdy(L.get(x + ox, y + oy, z + oz), dir); }
      case 'inside_world_bounds': return (_x, y) => !L.outsideBuildHeight(y + oy);
      case 'would_survive': { const s = this.state(d.state), rules = this.rules; return (x, y, z) => rules.canSurvive(s, x + ox, y + oy, z + oz, L); }
      case 'all_of': { const ps: Pred[] = d.predicates.map((q: any) => this.pred(q)); return (x, y, z) => { for (let i = 0; i < ps.length; i++) if (!ps[i](x, y, z)) return false; return true; }; }
      case 'any_of': { const ps: Pred[] = d.predicates.map((q: any) => this.pred(q)); return (x, y, z) => { for (let i = 0; i < ps.length; i++) if (ps[i](x, y, z)) return true; return false; }; }
      case 'not': { const q = this.pred(d.predicate); return (x, y, z) => !q(x, y, z); }
      case 'true': return () => true;
      case 'unobstructed': return () => true;
      case 'volume_match': {
        const mn = d.min ?? d.min_inclusive ?? [0, 0, 0], mx = d.max ?? d.max_inclusive ?? [0, 0, 0], q = this.pred(d.match ?? d.predicate);
        return (x, y, z) => { for (let a = mn[0]; a <= mx[0]; a++) for (let c = mn[2]; c <= mx[2]; c++) for (let b = mn[1]; b <= mx[1]; b++) if (!q(x + a, y + b, z + c)) return false; return true; };
      }
      case 'matching_biomes': { const names = new Set([d.biomes].flat().map((n: string) => nsId(n))); return (x, y, z) => names.has(this.gen.biomeNames[L.biome(x + ox, y + oy, z + oz)]); }
      default: throw new Error('block predicate ' + d.type);
    }
  }

  // ---------------- block state providers
  prov(def: any): Prov {
    if (typeof def === 'string') {
      const ref = this.data.stateProviders?.[nsId(def)];
      if (ref) return this.prov(ref);
      const s = this.state(def); return () => s;
    }
    let p = this.provCache.get(def);
    if (!p) { p = this.makeProv(def); this.provCache.set(def, p); }
    return p;
  }
  private noiseOf(def: any, key = 'noise'): Noise { return new NormalNoiseDef(def[key]).create(new WorldgenRandom(new LegacyRandom(BigInt(def.seed)))); }
  private makeProv(d: any): Prov {
    if (!d.type) { const s = this.state(d); return () => s; }
    const t = typeOf(d);
    switch (t) {
      case 'simple_state_provider': case 'simple': { const s = this.state(d.state); return () => s; }
      case 'weighted_state_provider': case 'weighted': {
        const es: { s: number; w: number }[] = d.entries.map((e: any) => ({ s: this.state(e.data), w: e.weight ?? 1 })); let total = 0; for (const e of es) total += e.w;
        return (r) => { let k = r.nextIntB(total); for (const e of es) { k -= e.w; if (k < 0) return e.s; } return es[0].s; };
      }
      case 'rotated_block_provider': case 'rotated': {
        const inner = this.prov(d.state), fixed = d.direction !== undefined ? DIR_ID[d.direction] : -1;
        return (r, x, y, z) => {
          const dir = fixed >= 0 ? fixed : r.nextIntB(6);
          let s = inner(r, x, y, z);
          s = this.trySetAxis(s, AXIS_NAME[dir]);
          if (this.hasValue(s, 'facing', 'up')) s = this.blocks.with(s, 'facing', DIR_NAMES[dir]);
          else if (dir >= 2 && this.hasValue(s, 'facing', 'north')) s = this.blocks.with(s, 'facing', DIR_NAMES[dir]);
          return s;
        };
      }
      case 'randomized_int_state_provider': case 'randomized_int': {
        const src = this.prov(d.source), prop = d.property, values = d.values;
        return (r, x, y, z) => { const s = src(r, x, y, z); return this.blocks.with(s, prop, String(sampleInt(values, r))); };
      }
      case 'noise_provider': case 'noise': {
        const noise = this.noiseOf(d), scale = f(d.scale), states: number[] = d.states.map((q: any) => this.state(q));
        return (_r, x, y, z) => pickByNoise(states, noise.get(x * scale, y * scale, z * scale));
      }
      case 'noise_threshold_provider': case 'noise_threshold': {
        const noise = this.noiseOf(d), scale = f(d.scale), thr = f(d.threshold), hc = f(d.high_chance), def = this.state(d.default_state);
        const low: number[] = d.low_states.map((q: any) => this.state(q)), high: number[] = d.high_states.map((q: any) => this.state(q));
        return (r, x, y, z) => {
          if (noise.get(x * scale, y * scale, z * scale) < thr) return low[r.nextIntB(low.length)];
          return r.nextFloat() < hc ? high[r.nextIntB(high.length)] : def;
        };
      }
      case 'dual_noise_provider': case 'dual_noise': {
        const noise = this.noiseOf(d), slow = this.noiseOf(d, 'slow_noise'), scale = f(d.scale), slowScale = f(d.slow_scale), states: number[] = d.states.map((q: any) => this.state(q));
        const vmin = d.variety[0] ?? d.variety.min_inclusive, vmax = d.variety[1] ?? d.variety.max_inclusive;
        return (_r, x, y, z) => {
          const vn = slow.get(x * slowScale, y * slowScale, z * slowScale), n = Math.trunc(clampedMapD(vn, -1.0, 1.0, vmin, vmax + 1)), possible: number[] = [];
          for (let i = 0; i < n; i++) possible.push(pickByNoise(states, slow.get((x + i * 54545) * slowScale, y * slowScale, (z + i * 34234) * slowScale)));
          return pickByNoise(possible, noise.get(x * scale, y * scale, z * scale));
        };
      }
      case 'rule_based_state_provider': case 'rule_based': {
        const rules: { p: Pred; then: Prov }[] = (d.rules ?? []).map((q: any) => ({ p: this.pred(q.if_true), then: this.prov(q.then) })), fb = d.fallback !== undefined ? this.prov(d.fallback) : null;
        return (r, x, y, z) => {
          for (const q of rules) if (q.p(x, y, z)) { const s = q.then(r, x, y, z); if (s >= 0) return s; }
          return fb ? fb(r, x, y, z) : -1;
        };
      }
      case 'random_block_provider': case 'random_block': {
        // HolderSet.getRandomElement: tag contents in tag order, default states
        const src: string[] = typeof d.blocks === 'string' ? (d.blocks.startsWith('#') ? (this.data.blockTags[nsId(d.blocks.slice(1))] ?? []) : [d.blocks]) : d.blocks;
        const list = src.map((n) => this.id(strip(n)));
        return (r, x, y, z) => (list.length ? list[r.nextIntB(list.length)] : this.L.get(x, y, z));
      }
      case 'copy_properties_provider': case 'copy_properties': {
        const src = this.prov(d.source);
        return (r, x, y, z) => this.blocks.withPropertiesOf(src(r, x, y, z), this.L.get(x, y, z));
      }
      default: throw new Error('state provider ' + d.type);
    }
  }
  private trySetAxis(s: number, axis: string): number {
    const p = this.blocks.props[this.blocks.stateBlock[s]].find((q) => q[0] === 'axis');
    return p && p[1].length === 3 ? this.blocks.with(s, 'axis', axis) : s;
  }

  // ---------------- rule tests (structure processors / ore targets)
  rule(def: any): RuleTest {
    let p = this.ruleCache.get(def);
    if (!p) { p = this.makeRule(def); this.ruleCache.set(def, p); }
    return p;
  }
  private makeRule(d: any): RuleTest {
    const t = strip(String(d.predicate_type)), sb = this.blocks.stateBlock;
    switch (t) {
      case 'always_true': return () => true;
      case 'tag_match': { const set = this.tag(d.tag); return (s) => set[s] === 1; }
      case 'block_match': { const b = this.blocks.block(d.block); return (s) => sb[s] === b; }
      case 'blockstate_match': { const st = this.state(d.block_state); return (s) => s === st; }
      case 'random_block_match': { const b = this.blocks.block(d.block), p = f(d.probability); return (s, r) => sb[s] === b && r.nextFloat() < p; }
      case 'random_blockstate_match': { const st = this.state(d.block_state), p = f(d.probability); return (s, r) => s === st && r.nextFloat() < p; }
      case 'any_of': { const rs: RuleTest[] = d.rules.map((q: any) => this.rule(q)); return (s, r, y) => { for (const q of rs) if (q(s, r, y)) return true; return false; }; }
      case 'all_of': { const rs: RuleTest[] = d.rules.map((q: any) => this.rule(q)); return (s, r, y) => { for (const q of rs) if (!q(s, r, y)) return false; return true; }; }
      case 'not': { const q = this.rule(d.rule); return (s, r, y) => !q(s, r, y); }
      case 'height_match': { const lo = d.min_inclusive ?? -2147483648, hi = d.max_inclusive ?? 2147483647; return (_s, _r, y) => y >= lo && y <= hi; }
      default: throw new Error('rule test ' + d.predicate_type);
    }
  }

  // ---------------- placement modifiers
  private mod(d: any): Mod {
    const L = this.L, t = typeOf(d);
    switch (t) {
      case 'count': { const c = d.count; return (r, x, y, z, out) => { const n = sampleInt(c, r); for (let i = 0; i < n; i++) out.push(x, y, z); }; }
      case 'in_square': return (r, x, y, z, out) => { const nx = r.nextIntB(16) + x, nz = r.nextIntB(16) + z; out.push(nx, y, nz); };
      case 'heightmap': { const type = HM_NAMES[d.heightmap]; return (_r, x, _y, z, out) => { const h = L.height(type, x, z); if (h > L.minY) out.push(x, h, z); }; }
      case 'height_range': { const h = d.height, g = this.genY; return (r, x, _y, z, out) => { out.push(x, sampleHeight(h, r, g), z); }; }
      case 'biome': return (_r, x, y, z, out) => { if (this.topName !== null && this.biomeFeatures[L.biome(x, y, z)].has(this.topName)) out.push(x, y, z); };
      case 'rarity_filter': { const p = f(1.0 / d.chance); return (r, x, y, z, out) => { if (r.nextFloat() < p) out.push(x, y, z); }; }
      case 'random_chance': { const p = f(d.chance ?? d.probability); return (r, x, y, z, out) => { if (r.nextFloat() < p) out.push(x, y, z); }; }
      case 'block_predicate_filter': { const p = this.pred(d.predicate); return (_r, x, y, z, out) => { if (p(x, y, z)) out.push(x, y, z); }; }
      case 'offset': { const ox = d.x ?? 0, oy = d.y ?? 0, oz = d.z ?? 0; return (r, x, y, z, out) => { const a = sampleInt(ox, r), b = sampleInt(oy, r), c = sampleInt(oz, r); out.push(x + a, y + b, z + c); }; }
      case 'surface_water_depth_filter': { const max = d.max_water_depth; return (_r, x, y, z, out) => { if (L.height(WORLD_SURFACE, x, z) - L.height(OCEAN_FLOOR, x, z) <= max) out.push(x, y, z); }; }
      case 'surface_relative_threshold_filter': {
        const type = HM_NAMES[d.heightmap], lo = d.min_inclusive ?? -2147483648, hi = d.max_inclusive ?? 2147483647;
        return (_r, x, y, z, out) => { const h = L.height(type, x, z); if (h + lo <= y && y <= h + hi) out.push(x, y, z); };
      }
      case 'environment_scan': {
        const dir = DIR_ID[d.direction_of_search], target = this.pred(d.target_condition), allowed = d.allowed_search_condition ? this.pred(d.allowed_search_condition) : () => true, max = d.max_steps;
        return (_r, x, y, z, out) => {
          if (!allowed(x, y, z)) return;
          for (let i = 0; i < max; i++) {
            if (target(x, y, z)) { out.push(x, y, z); return; }
            y += DY[dir];
            if (L.outsideBuildHeight(y)) return;
            if (!allowed(x, y, z)) break;
          }
          if (target(x, y, z)) out.push(x, y, z);
        };
      }
      case 'noise_threshold_count': { const lvl = d.noise_level, below = d.below_noise, above = d.above_noise; return (_r, x, y, z, out) => { const n = BIOME_INFO.get(x / 200.0, z / 200.0) < lvl ? below : above; for (let i = 0; i < n; i++) out.push(x, y, z); }; }
      case 'noise_based_count': {
        const ratio = d.noise_to_count_ratio, factor = d.noise_factor, off = d.noise_offset ?? 0;
        return (_r, x, y, z, out) => { const n = Math.ceil((BIOME_INFO.get(x / factor, z / factor) + off) * ratio); for (let i = 0; i < n; i++) out.push(x, y, z); };
      }
      case 'randomly_selected': { const ms: Mod[] = d.placements.map((q: any) => this.mod(q)); return (r, x, y, z, out) => ms[r.nextIntB(ms.length)](r, x, y, z, out); }
      case 'count_on_every_layer': {
        const c = d.count, water = L.WATER, lava = L.LAVA, bedrock = this.id('bedrock');
        const empty = (s: number) => L.isAir(s) || this.blocks.stateBlock[s] === this.blocks.stateBlock[water] || this.blocks.stateBlock[s] === this.blocks.stateBlock[lava];
        return (r, x, _y, z, out) => {
          let layer = 0, found: boolean;
          do {
            found = false;
            for (let i = 0; i < sampleInt(c, r); i++) {
              const px = r.nextIntB(16) + x, pz = r.nextIntB(16) + z, startY = L.height(MOTION_BLOCKING, px, pz);
              let cur = L.get(px, startY, pz), curLayer = 0, res = 2147483647;
              for (let yy = startY; yy >= L.minY + 1; yy--) {
                const below = L.get(px, yy - 1, pz);
                if (!empty(below) && empty(cur) && below !== bedrock) { if (curLayer === layer) { res = yy; break; } curLayer++; }
                cur = below;
              }
              if (res !== 2147483647) { out.push(px, res, pz); found = true; }
            }
            layer++;
          } while (found);
        };
      }
      case 'fixed_placement': { const ps: number[][] = d.positions; return (_r, x, _y, z, out) => { for (const p of ps) if (p[0] >> 4 === x >> 4 && p[2] >> 4 === z >> 4) out.push(p[0], p[1], p[2]); }; }
      case 'cuboid': {
        const xz = d.xz_size, ys = d.y_size, edges = d.include_edges ?? true, interior = d.include_interior ?? true;
        return (r, x, y, z, out) => {
          const h = sampleInt(ys, r), w = sampleInt(xz, r), l = sampleInt(xz, r);
          // (26.4: the sizes count blocks, from 0 below each)
          for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) for (let c = 0; c < l; c++) {
            const ex = a === 0 || a === w - 1, ey = b === 0 || b === h - 1, ez = c === 0 || c === l - 1;
            if ((edges || !ex || !ey) && (edges || !ez || !ey) && (edges || !ex || !ez) && (interior || ex || ey || ez)) out.push(x + a, y + b, z + c);
          }
        };
      }
      default: throw new Error('placement modifier ' + d.type);
    }
  }

  // ---------------- placed features
  /** Holder<PlacedFeature>: registry name or inline {feature, placement} */
  placed(ref: any): Placed {
    if (typeof ref === 'string') {
      const name = nsId(ref); let p = this.placedByName.get(name);
      if (!p) { const def = this.data.placed[name]; if (!def) throw new Error('unknown placed feature ' + name); p = this.compilePlaced(def, name); this.placedByName.set(name, p); }
      return p;
    }
    let p = this.placedCache.get(ref);
    if (!p) { p = this.compilePlaced(ref, null); this.placedCache.set(ref, p); }
    return p;
  }
  private compilePlaced(def: any, name: string | null): Placed {
    let cfg = def.feature;
    if (typeof cfg === 'string') { const c = this.data.features[nsId(cfg)]; if (!c) throw new Error('unknown feature ' + cfg); cfg = c; }
    const type = typeOf(cfg);
    return { mods: (def.placement ?? []).map((m: any) => this.mod(m)), cfg, fn: FEATURES[type] ?? null, name, type };
  }
  /** FeaturePlacer.place: depth first over the placement modifiers */
  place(p: Placed, r: RandomSource, x: number, y: number, z: number): boolean { return this.run(p, r, x, y, z, 0); }
  private run(p: Placed, r: RandomSource, x: number, y: number, z: number, i: number): boolean {
    if (i === p.mods.length) {
      if (!p.fn) { this.missing.set(p.type, (this.missing.get(p.type) ?? 0) + 1); return false; }
      return p.fn(this, p.cfg, r, x, y, z);
    }
    const out: number[] = []; p.mods[i](r, x, y, z, out);
    let any = false;
    for (let k = 0; k < out.length; k += 3) if (this.run(p, r, out[k], out[k + 1], out[k + 2], i + 1)) any = true;
    return any;
  }
  /** configured feature placed directly (no modifiers) */
  placeConfigured(cfg: any, r: RandomSource, x: number, y: number, z: number): boolean {
    if (typeof cfg === 'string') cfg = this.data.features[nsId(cfg)];
    const fn = FEATURES[typeOf(cfg)];
    if (!fn) { const t = typeOf(cfg); this.missing.set(t, (this.missing.get(t) ?? 0) + 1); return false; }
    return fn(this, cfg, r, x, y, z);
  }
  /** DoublePlantBlock.placeAt */
  placeDoublePlant(s: number, x: number, y: number, z: number) {
    const L = this.L, b = this.blocks, wl = b.hasProp(s, 'waterlogged');
    let lower = b.with(s, 'half', 'lower'), upper = b.with(s, 'half', 'upper');
    if (wl) { lower = b.with(lower, 'waterlogged', String(L.isWaterAt(x, y, z))); upper = b.with(upper, 'waterlogged', String(L.isWaterAt(x, y + 1, z))); }
    L.set(x, y, z, lower); L.set(x, y + 1, z, upper);
  }
}
function pickByNoise(states: number[], noise: number): number {
  const v = f(f(1.0 + noise) / 2.0), pv = v < 0.0 ? 0.0 : Math.min(v, f(0.9999));
  return states[Math.trunc(f(pv * states.length))];
}
export { DX, DY, DZ };
