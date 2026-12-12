// Where structures start and what they reach: the structure sets with their placements (StructurePlacement), the
// starts of a chunk (ChunkGenerator.createStructures), the starts that reach a chunk (createReferences) and the
// terrain shaping around them during noise generation (Beardifier).
import type { Blocks } from '../../shared/blocks';
import type { StateInfo } from '../../shared/stateinfo';
import type { TerrainGenerator } from '../chunkgen';
import type { Sampler, SamplerContext, Volume } from '../density';
import { LegacyRandom, WorldgenRandom } from '../random';
import { sampleHeight } from '../providers';
import { readNbt } from '../../game/cmd/nbtio';
import { templateFromNbt } from './templatefile';
import { BB, Template, makeElem, addPieces, poolAliases, EMPTY, type Elem, type JigsawWorld, type Piece, type Pool, type JigsawConfig } from './jigsaw';
import { StructurePiece } from './piece';
import { SwampHutPiece, DesertPyramidPiece, JungleTemplePiece } from './scattered';
import { iglooPieces, BuriedTreasurePiece, NetherFossilPiece } from './simple';
import { fortressPieces } from './fortress';
import { mineshaftPieces } from './mineshaft';
import { strongholdPieces } from './stronghold';
import { shipwreckPieces, oceanRuinPieces, RuinedPortalPiece } from './ruins';
import { templateBox } from './tplace';
import { endCityPieces } from './endcity';
import { monumentPieces } from './monument';
import { mansionPieces } from './mansion';
import { coldEnoughToSnow } from '../biomeinfo';

export interface StructuresJson { sets: Record<string, any>; structures: Record<string, any>; pools: Record<string, any>; processors: Record<string, any>; templates: Record<string, any> }
/** GenerationStep.Decoration */
export const STEPS = ['raw_generation', 'lakes', 'local_modifications', 'underground_structures', 'surface_structures', 'strongholds', 'underground_ores', 'underground_decoration', 'fluid_springs', 'vegetal_decoration', 'top_layer_modification'];
export interface Start { id: string; type: string; adaptation: string; pieces: (Piece | StructurePiece)[]; box: BB; cx: number; cz: number }

const floorDiv = (a: number, b: number) => Math.floor(a / b);
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

interface SetDef { id: string; p: any; structures: { id: string; weight: number }[] }

export class StructureSystem implements JigsawWorld {
  minY = -64; maxY = 319;
  private templates = new Map<string, Template | null>();
  private pools = new Map<string, Pool | null>();
  private sets: SetDef[];
  private setById = new Map<string, SetDef>();
  private startCache = new Map<number, Start[]>();
  private refCache = new Map<number, Start[]>();
  /**
   * the pieces that have settled onto the ground, by start and piece (StructurePiece.settledState). In the game one
   * StructureStart serves every chunk it reaches (and is saved with its pieces' heights); here each worker makes its
   * own, so the first chunk's decision is passed around and kept with the world.
   */
  settled = new Map<string, number[]>();
  private biomeOk = new Map<string, Uint8Array>();
  /** the structures of every generation step, in registry order (ChunkGenerator.applyBiomeDecoration) */
  readonly byStep: string[][];
  constructor(readonly data: StructuresJson, private biomeTags: Record<string, string[]>, private gen: TerrainGenerator, private blocks: Blocks, private info: StateInfo, private seed: bigint, private dynamic: Uint8Array) {
    this.minY = gen.dimMinY; this.maxY = this.minY + gen.dimHeight - 1; this.ringSeed = seed;
    // ChunkGeneratorStructureState.createForNormal: the sets with a structure that can find its biome in this dimension
    // (createForFlat: only the superflat settings' structure sets, the rings placed by seed 0; a fixed biome is the only one)
    const flat = gen.flat, only = flat ? new Set([flat.structure_overrides ?? []].flat().map(ns)) : null;
    if (flat) this.ringSeed = 0n;
    this.sets = Object.entries(data.sets).map(([id, s]) => ({ id, p: s.placement, structures: (s.structures as any[]).map((e) => ({ id: ns(e.structure), weight: e.weight ?? 1 })) }))
      .filter((s) => (!only || only.has(s.id)) && s.structures.some((e) => { const b = this.biomesOf(e.id); return gen.fixed >= 0 ? !!b[gen.fixed] : b.some((v) => v); }));
    for (const s of this.sets) this.setById.set(s.id, s);
    this.byStep = STEPS.map((st) => Object.keys(data.structures).filter((k) => String(data.structures[k].step) === st));
  }
  /** WorldGenerationContext of the generator in this dimension: the overlap of the noise range and the build range */
  genCtx() { const g = this.gen.gen, minY = Math.max(this.minY, g.minY); return { minY, height: Math.min(this.maxY + 1 - this.minY, g.height), seaLevel: g.seaLevel }; }
  /** a template that came from elsewhere (the world's own, a pack's) */
  makeTemplate(json: unknown): Template { return new Template(json, this.blocks, this.info, this.dynamic); }
  /** the template files of the world and its data packs (StructureTemplateManager's other sources), over the game's own */
  private files = new Map<string, Uint8Array>();
  setTemplateFile(id: string, bytes: Uint8Array | null) { if (bytes) this.files.set(id, bytes); else this.files.delete(id); this.templates.delete(id); }
  setTemplateFiles(files: Record<string, Uint8Array>) { this.files = new Map(Object.entries(files)); this.templates.clear(); }
  /** the size of a template of the world or of its packs (the generator's own are in its data) */
  fileTemplates(): Record<string, number[]> { const out: Record<string, number[]> = {}; for (const id of this.files.keys()) { const t = this.template(id); if (t) out[id] = [t.sx, t.sy, t.sz]; } return out; }
  // ---------------- JigsawWorld
  template(id: string): Template | null {
    let t = this.templates.get(id);
    if (t === undefined) {
      // StructureTemplateManager.tryLoad: the world's or a pack's file first (one that does not read: the game's own)
      const f = this.files.get(id);
      if (f) { try { t = new Template(templateFromNbt(readNbt(f), this.blocks), this.blocks, this.info, this.dynamic); } catch { t = undefined; } }
      if (t === undefined) { const j = this.data.templates[id]; t = j ? new Template(j, this.blocks, this.info, this.dynamic) : null; }
      this.templates.set(id, t);
    }
    return t;
  }
  pool(id: string): Pool | null {
    let p = this.pools.get(id);
    if (p === undefined) {
      const j = this.data.pools[id];
      if (!j) p = null;
      else {
        const templates: Elem[] = [];
        for (const e of j.elements as any[]) { const el = makeElem(e.element); for (let i = 0; i < (e.weight ?? 1); i++) templates.push(el); }
        p = { templates, fallback: ns(j.fallback ?? 'minecraft:empty'), maxSize: -2147483648 };
      }
      this.pools.set(id, p);
    }
    return p;
  }
  private heights = new Map<number, number>();
  firstFree(x: number, z: number, oceanFloor = false): number {
    const k = ((x + 30000000) * 60000001 + (z + 30000000)) * 2 + (oceanFloor ? 1 : 0);
    let h = this.heights.get(k);
    if (h === undefined) { h = this.gen.baseHeight(x, z, oceanFloor); if (this.heights.size > 20000) this.heights.clear(); this.heights.set(k, h); }
    return h;
  }
  // ---------------- biomes
  /** a biome tag as a flag per biome of the generator */
  private tagFlags(tag: string): Uint8Array {
    let m = this.biomeOk.get('#' + tag);
    if (!m) {
      const names = this.gen.biomeNames; m = new Uint8Array(names.length);
      for (const b of this.biomeTags[tag] ?? []) { const i = names.indexOf(ns(b)); if (i >= 0) m[i] = 1; }
      this.biomeOk.set('#' + tag, m);
    }
    return m;
  }
  /** a structure's biomes as a flag per biome of the generator */
  private biomesOf(id: string): Uint8Array {
    let m = this.biomeOk.get(id);
    if (!m) {
      const def = this.data.structures[id], names = this.gen.biomeNames; m = new Uint8Array(names.length);
      const list: string[] = !def ? [] : typeof def.biomes === 'string' ? (def.biomes.startsWith('#') ? this.biomeTags[ns(def.biomes.slice(1))] ?? [] : [def.biomes]) : def.biomes ?? [];
      for (const b of list) { const i = names.indexOf(ns(b)); if (i >= 0) m[i] = 1; }
      this.biomeOk.set(id, m);
    }
    return m;
  }
  // ---------------- placement
  // ---------------- concentric rings (strongholds)
  private rings = new Map<string, { initial: number[][]; forks: LegacyRandom[]; resolved: (number[] | null)[]; ok: Uint8Array }>();
  /** ChunkGeneratorStructureState.concentricRingsSeed: the world's seed, nought in a superflat world */
  private ringSeed: bigint;
  /**
   * ChunkGeneratorStructureState.generateRingPositions: where the rings put their structures before the biome search
   * (the search of each position is done when a chunk near it asks, see ringPosition)
   */
  private ringsOf(s: SetDef) {
    let rg = this.rings.get(s.id); if (rg) return rg;
    const p = s.p, distance = p.distance, count = p.count;
    let spread = p.spread;
    const r = new LegacyRandom(this.ringSeed), initial: number[][] = [], forks: LegacyRandom[] = [];
    let angle = r.nextDouble() * Math.PI * 2, inCircle = 0, circle = 0;
    for (let i = 0; i < count; i++) {
      const dist = 4 * distance + distance * circle * 6 + (r.nextDouble() - 0.5) * (distance * 2.5);
      initial.push([Math.round(Math.cos(angle) * dist), Math.round(Math.sin(angle) * dist)]);
      forks.push(r.fork());
      angle += (Math.PI * 2) / spread;
      if (++inCircle === spread) { circle++; inCircle = 0; spread += Math.trunc((2 * spread) / (circle + 1)); spread = Math.min(spread, count - i); angle += r.nextDouble() * Math.PI * 2; }
    }
    // the preferred biomes of the search
    const names = this.gen.biomeNames, ok = new Uint8Array(names.length), pref = p.preferred_biomes;
    const list: string[] = typeof pref === 'string' ? (pref.startsWith('#') ? this.biomeTags[ns(pref.slice(1))] ?? [] : [pref]) : pref ?? [];
    for (const b of list) { const i = names.indexOf(ns(b)); if (i >= 0) ok[i] = 1; }
    rg = { initial, forks, resolved: initial.map(() => null), ok };
    this.rings.set(s.id, rg);
    return rg;
  }
  /** BiomeSource.findBiomeHorizontal over 112 blocks around a ring position: one of the preferred biomes at random, or the position itself */
  private ringPosition(s: SetDef, i: number): number[] {
    const rg = this.ringsOf(s);
    let pos = rg.resolved[i]; if (pos) return pos;
    const [ix, iz] = rg.initial[i], r = rg.forks[i], qx = ((ix << 4) + 8) >> 2, qz = ((iz << 4) + 8) >> 2, rad = 112 >> 2;
    let found = 0, rx = 0, rz = 0, any = false;
    for (let z = -rad; z <= rad; z++) for (let x = -rad; x <= rad; x++) {
      if (!rg.ok[this.gen.uncachedBiome(qx + x, 0, qz + z)]) continue;
      if (!any || r.nextIntB(found + 1) === 0) { rx = (qx + x) << 2; rz = (qz + z) << 2; any = true; }
      found++;
    }
    pos = any ? [rx >> 4, rz >> 4] : [ix, iz];
    rg.resolved[i] = pos;
    return pos;
  }
  /**
   * ChunkGenerator.findNearestMapStructure for structures placed on concentric rings (the eye of ender's strongholds): the
   * ring position nearest to the block whose structure really starts there, as its locate position (the chunk's corner).
   * The positions are resolved nearest first; one that moved in its biome search is never more than 112 blocks off.
   */
  locateRings(ids: string[], x: number, y: number, z: number): [number, number, number] | null {
    let best: [number, number, number] | null = null, bestD = Infinity;
    for (const s of this.sets) {
      if (String(s.p.type).replace('minecraft:', '') !== 'concentric_rings' || !s.structures.some((o) => ids.includes(o.id))) continue;
      const rg = this.ringsOf(s), d2 = (cx: number, cz: number) => { const dx = cx * 16 + 8 - x, dy = 32 - y, dz = cz * 16 + 8 - z; return dx * dx + dy * dy + dz * dz; };
      const order = rg.initial.map((p, i) => ({ i, d: Math.sqrt(d2(p[0], p[1])) })).sort((a, b) => a.d - b.d);
      for (const o of order) {
        if (o.d - 160 > Math.sqrt(bestD)) break;
        const p = this.ringPosition(s, o.i), d = d2(p[0], p[1]);
        if (d >= bestD) continue;
        if (!this.startsAt(p[0], p[1]).some((st) => ids.includes(st.id))) continue;
        best = [p[0] << 4, 0, p[1] << 4]; bestD = d;
      }
    }
    return best;
  }
  /**
   * ChunkGenerator.findNearestMapStructure (the /locate command): the ring placements for their nearest real start, then the
   * random spreads ring by ring of their grid cells out to `maxRadius` cells, stopping at the first ring that has one. The
   * locate position is the chunk's corner moved by the placement's locate offset; y is 0 (32 for a ring's distance).
   */
  locate(ids: string[], x: number, y: number, z: number, maxRadius = 100): [number, number, number, string] | null {
    let best: [number, number, number, string] | null = null, bestD = Infinity;
    const offset = (s: SetDef, cx: number, cz: number, id: string): [number, number, number, string] => { const o = s.p.locate_offset ?? [0, 0, 0]; return [(cx << 4) + o[0], o[1], (cz << 4) + o[2], id]; };
    const d2 = (q: [number, number, number, string]) => (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2;
    for (const s of this.sets) {
      if (String(s.p.type).replace('minecraft:', '') !== 'concentric_rings') continue;
      const want = s.structures.filter((o) => ids.includes(o.id)); if (!want.length) continue;
      const rg = this.ringsOf(s);
      for (let i = 0; i < rg.initial.length; i++) {
        const p = this.ringPosition(s, i), dd = ((p[0] << 4) + 8 - x) ** 2 + (32 - y) ** 2 + ((p[1] << 4) + 8 - z) ** 2;
        if (best && dd >= bestD) continue;
        const st = this.startsAt(p[0], p[1]).find((q) => ids.includes(q.id));
        if (st) { best = offset(s, p[0], p[1], st.id); bestD = dd; }
      }
    }
    const spreads = this.sets.filter((s) => String(s.p.type).replace('minecraft:', '') === 'random_spread' && s.structures.some((o) => ids.includes(o.id)));
    if (spreads.length) {
      const ocx = x >> 4, ocz = z >> 4;
      for (let radius = 0; radius <= maxRadius; radius++) {
        let found = false;
        for (const s of spreads) {
          const p = s.p, spacing = p.spacing, lim = spacing - p.separation, tri = p.spread_type === 'triangular';
          let hit: [number, number, number, string] | null = null;
          for (let gx = -radius; gx <= radius && !hit; gx++) for (let gz = -radius; gz <= radius && !hit; gz++) {
            if (gx !== -radius && gx !== radius && gz !== -radius && gz !== radius) continue;
            // RandomSpreadStructurePlacement.getPotentialStructureChunk
            const cellX = floorDiv(ocx + spacing * gx, spacing), cellZ = floorDiv(ocz + spacing * gz, spacing);
            const r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureWithSalt(this.seed, cellX, cellZ, p.salt);
            const ox = tri ? Math.trunc((r.nextIntB(lim) + r.nextIntB(lim)) / 2) : r.nextIntB(lim), oz = tri ? Math.trunc((r.nextIntB(lim) + r.nextIntB(lim)) / 2) : r.nextIntB(lim);
            const cx = cellX * spacing + ox, cz = cellZ * spacing + oz;
            const st = this.startsAt(cx, cz).find((q) => ids.includes(q.id) && s.structures.some((o) => o.id === q.id));
            if (st) hit = offset(s, cx, cz, st.id);
          }
          if (hit) { found = true; const dd = d2(hit); if (dd < bestD) { best = hit; bestD = dd; } }
        }
        if (found) return best;
      }
    }
    return best;
  }
  /** the chunks of a ring set's structures near a chunk (each search reaches seven chunks from its first position) */
  ringChunks(s: SetDef, cx: number, cz: number, range: number): number[][] {
    const rg = this.ringsOf(s), out: number[][] = [];
    for (let i = 0; i < rg.initial.length; i++) if (Math.abs(rg.initial[i][0] - cx) <= range + 8 && Math.abs(rg.initial[i][1] - cz) <= range + 8) { const p = this.ringPosition(s, i); if (Math.abs(p[0] - cx) <= range && Math.abs(p[1] - cz) <= range) out.push(p); }
    return out;
  }
  /** StructurePlacement.isStructureChunk */
  private isStructureChunk(s: SetDef, cx: number, cz: number): boolean {
    const p = s.p, type = String(p.type).replace('minecraft:', '');
    if (type === 'concentric_rings') return this.ringChunks(s, cx, cz, 0).some((q) => q[0] === cx && q[1] === cz);
    if (type !== 'random_spread') return false;
    const spacing = p.spacing, separation = p.separation, salt = p.salt, gx = floorDiv(cx, spacing), gz = floorDiv(cz, spacing);
    const r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureWithSalt(this.seed, gx, gz, salt);
    const lim = spacing - separation, tri = p.spread_type === 'triangular';
    const ox = tri ? Math.trunc((r.nextIntB(lim) + r.nextIntB(lim)) / 2) : r.nextIntB(lim), oz = tri ? Math.trunc((r.nextIntB(lim) + r.nextIntB(lim)) / 2) : r.nextIntB(lim);
    if (gx * spacing + ox !== cx || gz * spacing + oz !== cz) return false;
    // applyAdditionalChunkRestrictions: the frequency, reduced in one of four ways
    const freq = Math.fround(p.frequency ?? 1);
    if (freq < 1) {
      const m = String(p.frequency_reduction_method ?? 'default'), q = new WorldgenRandom(new LegacyRandom(0n));
      let ok: boolean;
      if (m === 'legacy_type_1') { q.setSeed(BigInt(cx >> 4) ^ (BigInt(cz >> 4) << 4n) ^ this.seed); q.nextInt(); ok = q.nextIntB(Math.trunc(1 / freq)) === 0; }
      else if (m === 'legacy_type_2') { q.setLargeFeatureWithSalt(this.seed, cx, cz, 10387320); ok = q.nextFloat() < freq; }
      else if (m === 'legacy_type_3') { q.setLargeFeatureSeed(this.seed, cx, cz); ok = q.nextDouble() < freq; }
      else { q.setLargeFeatureWithSalt(this.seed, salt, cx, cz); ok = q.nextFloat() < freq; }
      if (!ok) return false;
    }
    // ExclusionZone: no other set's placement chunk within the range
    if (p.exclusion_zone) {
      const other = this.setById.get(ns(p.exclusion_zone.other_set)), n = p.exclusion_zone.chunk_count;
      if (other) for (let x = cx - n; x <= cx + n; x++) for (let z = cz - n; z <= cz + n; z++) if (this.isStructureChunk(other, x, z)) return false;
    }
    return true;
  }
  /** ChunkGenerator.createStructures: the structures that start in a chunk */
  startsAt(cx: number, cz: number): Start[] {
    const k = (cx + 2000000) * 4000001 + (cz + 2000000);
    let l = this.startCache.get(k); if (l) return l;
    l = [];
    for (const s of this.sets) {
      if (!this.isStructureChunk(s, cx, cz)) continue;
      if (s.structures.length === 1) { const st = this.generate(s.structures[0].id, cx, cz); if (st) l.push(st); continue; }
      // a weighted pick, then the others until one works
      const options = s.structures.slice(), r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureSeed(this.seed, cx, cz);
      let total = 0; for (const o of options) total += o.weight;
      while (options.length) {
        let choice = r.nextIntB(total), sel = 0;
        for (const o of options) { choice -= o.weight; if (choice < 0) break; sel++; }
        const o = options[sel], st = this.generate(o.id, cx, cz);
        if (st) { l.push(st); break; }
        options.splice(sel, 1); total -= o.weight;
      }
    }
    if (this.startCache.size > 50000) this.startCache.clear();
    this.startCache.set(k, l);
    return l;
  }
  /**
   * Structure.generate for the structure types there are: the start, or null. `anyBiome`: every biome will do (the /place
   * structure command's predicate)
   */
  generate(id: string, cx: number, cz: number, anyBiome = false): Start | null {
    const def = this.data.structures[id]; if (!def) return null;
    const type = String(def.type).replace('minecraft:', ''), ok = anyBiome ? new Uint8Array(this.gen.biomeNames.length).fill(1) : this.biomesOf(id);
    const biome = (x: number, y: number, z: number) => ok[this.gen.uncachedBiome(x >> 2, y >> 2, z >> 2)] === 1;
    let pieces: (Piece | StructurePiece)[] | null = null;
    const random = () => { const r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureSeed(this.seed, cx, cz); return r; };
    const midX = (cx << 4) + 8, midZ = (cz << 4) + 8;
    // Structure.GenerationContext.couldValidBiomeExistOnTopOfChunkCenter: a valid biome somewhere in the middle column
    const couldExist = () => { for (let qy = (this.minY - 1) >> 2; qy <= this.maxY >> 2; qy++) if (ok[this.gen.uncachedBiome(midX >> 2, qy, midZ >> 2)] === 1) return true; return false; };
    // ChunkGenerator.getFirstOccupiedHeight
    const occupied = (x: number, z: number, oceanFloor = false) => this.firstFree(x, z, oceanFloor) - 1;
    // Structure.getLowestY: the lowest of the four corners of a box from the chunk's corner
    const lowestY = (w: number, d: number) => { const x = cx << 4, z = cz << 4; return Math.min(occupied(x, z), occupied(x, z + d), occupied(x + w, z), occupied(x + w, z + d)); };
    // onTopOfChunkCenter, then Structure.isValidBiome at the stub
    const onTop = (oceanFloor: boolean, build: () => StructurePiece[]): StructurePiece[] | null => {
      if (!couldExist()) return null;
      const y = occupied(midX, midZ, oceanFloor);
      return biome(midX, y, midZ) ? build() : null;
    };
    if (type === 'swamp_hut') pieces = onTop(false, () => [new SwampHutPiece(random(), cx << 4, cz << 4)]);
    else if (type === 'desert_pyramid' || type === 'jungle_temple') {
      // SinglePieceStructure: not where a corner lies below the sea
      const [w, d] = type === 'desert_pyramid' ? [21, 21] : [12, 15];
      if (couldExist() && lowestY(w, d) >= 63) {
        const y = occupied(midX, midZ);
        if (biome(midX, y, midZ)) pieces = [type === 'desert_pyramid' ? new DesertPyramidPiece(random(), cx << 4, cz << 4) : new JungleTemplePiece(random(), cx << 4, cz << 4)];
      }
    } else if (type === 'igloo') pieces = onTop(false, () => { const r = random(), rot = r.nextIntB(4); return iglooPieces((n) => this.template(n), [cx << 4, 90, cz << 4], rot, r); });
    else if (type === 'buried_treasure') pieces = onTop(true, () => [new BuriedTreasurePiece((cx << 4) + 9, 90, (cz << 4) + 9)]);
    else if (type === 'shipwreck') {
      const beached = !!def.is_beached;
      pieces = onTop(!beached, () => {
        // Structure.getLowestY(context, minX, minZ, sizeX, sizeZ) and getMeanFirstOccupiedHeight(context, minX, sizeX, minZ, sizeZ)
        const corners = (x: number, sx: number, z: number, sz: number) => [occupied(x, z), occupied(x, z + sz), occupied(x + sx, z), occupied(x + sx, z + sz)];
        const lowest = (x: number, z: number, sx: number, sz: number) => Math.min(...corners(x, sx, z, sz));
        const mean = (x: number, sx: number, z: number, sz: number) => { const c = corners(x, sx, z, sz); return Math.trunc((c[0] + c[1] + c[2] + c[3]) / 4); };
        return shipwreckPieces((n) => this.template(n), random(), cx, cz, beached, (x, a, z, b) => lowest(x, a, z, b), mean);
      });
    } else if (type === 'ocean_ruin') {
      pieces = onTop(true, () => oceanRuinPieces((n) => this.template(n), random(), cx, cz, def.biome_temp === 'cold' ? 'cold' : 'warm', def.large_probability ?? 0, def.cluster_probability ?? 0));
    } else if (type === 'ruined_portal') {
      const p = this.ruinedPortal(def, random(), cx, cz, biome);
      if (p) pieces = [p];
    } else if (type === 'stronghold') {
      // StrongholdStructure: the start is the chunk's corner, the biome checked there
      if (biome(cx << 4, 0, cz << 4)) pieces = strongholdPieces(random(), this.seed, cx, cz);
    } else if (type === 'fortress') {
      // NetherFortressStructure: the start at the chunk's corner at y 64, the biome checked there
      if (biome(cx << 4, 64, cz << 4)) pieces = fortressPieces(random(), cx, cz);
    } else if (type === 'nether_fossil') {
      // NetherFossilStructure: a random spot of the chunk, down from a random height to floor below air in the bare noise column
      const r = random(), x = (cx << 4) + r.nextIntB(16), z = (cz << 4) + r.nextIntB(16), g = this.gen.gen, sea = g.seaLevel;
      let y = sampleHeight(def.height, r, this.genCtx());
      const col = this.gen.baseColumn(x, z), at = (yy: number) => { const i = yy - g.minY; return i >= 0 && i < col.length ? col[i] : 0; };
      const soulSand = this.blocks.block('soul_sand');
      while (y > sea) {
        const cur = at(y), below = at(--y);
        if (cur === 0 && (this.blocks.stateBlock[below] === soulSand || ((this.info.sturdy[below] >> 1) & 1) === 1)) break;
      }
      if (y > sea && biome(x, y, z)) {
        const rot = r.nextIntB(4), name = 'nether_fossils/fossil_' + (r.nextIntB(14) + 1), t = this.template('minecraft:' + name);
        if (t) pieces = [new NetherFossilPiece(t, name, [x, y, z], rot)];
      }
    } else if (type === 'end_city') {
      // EndCityStructure: from the block at 7, 7 of the chunk, as high as the lowest corner of a 5 by 5 box turned with the city
      const bx = (cx << 4) + 7, bz = (cz << 4) + 7;
      let could = false;
      for (let qy = (this.minY - 1) >> 2; qy <= this.maxY >> 2 && !could; qy++) could = ok[this.gen.uncachedBiome(bx >> 2, qy, bz >> 2)] === 1;
      if (could) {
        const r = random(), rot = r.nextIntB(4), ox = rot === 1 || rot === 2 ? -5 : 5, oz = rot === 2 || rot === 3 ? -5 : 5;
        const y = Math.min(occupied(bx, bz), occupied(bx, bz + oz), occupied(bx + ox, bz), occupied(bx + ox, bz + oz));
        if (y >= 60 && biome(bx, y, bz)) pieces = endCityPieces((n) => this.template(n), [bx, y, bz], rot, r);
      }
    } else if (type === 'woodland_mansion') {
      // WoodlandMansionStructure: from the block at 7, 7 of the chunk, as high as the lowest corner of a 5 by 5 box turned
      // with the mansion, not below 60
      const bx = (cx << 4) + 7, bz = (cz << 4) + 7;
      let could = false;
      for (let qy = (this.minY - 1) >> 2; qy <= this.maxY >> 2 && !could; qy++) could = ok[this.gen.uncachedBiome(bx >> 2, qy, bz >> 2)] === 1;
      if (could) {
        const r = random(), rot = r.nextIntB(4), ox = rot === 1 || rot === 2 ? -5 : 5, oz = rot === 2 || rot === 3 ? -5 : 5;
        const y = Math.min(occupied(bx, bz), occupied(bx, bz + oz), occupied(bx + ox, bz), occupied(bx + ox, bz + oz));
        if (y >= 60 && biome(bx, y, bz)) pieces = mansionPieces((n) => this.template(n), [bx, y, bz], rot, r);
      }
    } else if (type === 'ocean_monument') {
      // OceanMonumentStructure: every biome within 29 blocks of the chunk's ninth block at sea level is ocean or river
      const around = this.tagFlags('minecraft:required_ocean_monument_surrounding'), x = (cx << 4) + 9, z = (cz << 4) + 9, y = this.gen.gen.seaLevel, r = 29;
      let all = true;
      for (let qz = (z - r) >> 2; qz <= (z + r) >> 2 && all; qz++) for (let qx = (x - r) >> 2; qx <= (x + r) >> 2 && all; qx++) for (let qy = (y - r) >> 2; qy <= (y + r) >> 2; qy++) if (!around[this.gen.uncachedBiome(qx, qy, qz)]) { all = false; break; }
      if (all) pieces = onTop(true, () => monumentPieces(random(), cx, cz));
    } else if (type === 'mineshaft') {
      // the pieces come first; the biome is checked at the start position after the move
      const m = mineshaftPieces(random(), cx, cz, def.mineshaft_type === 'mesa' ? 'mesa' : 'normal', (x, z) => this.firstFree(x, z));
      if (biome(midX, m.y, cz << 4)) pieces = m.pieces;
    }
    if (type === 'jigsaw') {
      const r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureSeed(this.seed, cx, cz);
      const y = sampleHeight(def.start_height, r, this.genCtx());
      const md = def.max_distance_from_center, pad = def.dimension_padding;
      const c: JigsawConfig = {
        startPool: ns(def.start_pool), startJigsaw: def.start_jigsaw_name ? ns(def.start_jigsaw_name) : null, maxDepth: def.size, expansionHack: !!def.use_expansion_hack,
        heightmap: def.project_start_to_heightmap ?? null, maxH: typeof md === 'number' ? md : md.horizontal, maxV: typeof md === 'number' ? md : md.vertical ?? 384,
        padBottom: typeof pad === 'number' ? pad : pad?.bottom ?? 0, padTop: typeof pad === 'number' ? pad : pad?.top ?? 0, liquid: def.liquid_settings ?? 'apply_waterlogging',
        // Structure.GenerationContext.couldStructureExistInColumn
        couldExist: (x, z) => { for (let qy = this.minY >> 2; qy <= this.maxY >> 2; qy++) if (ok[this.gen.uncachedBiome(x >> 2, qy, z >> 2)] === 1) return true; return false; },
        // (JigsawStructure.findGenerationPoint: the aliases are resolved at the start, the chunk's corner at its height)
        alias: poolAliases(def.pool_aliases, cx << 4, y, cz << 4, this.seed),
      };
      const stub = addPieces(this, r, c, cx << 4, y, cz << 4);
      if (!stub || !biome(stub.x, stub.y, stub.z)) return null;
      pieces = stub.build();
    }
    if (!pieces || !pieces.length) return null;
    const box = pieces[0].box.copy(); for (const p of pieces) box.encapsulateBox(p.box);
    const adaptation = String(def.terrain_adaptation ?? 'none');
    // Structure.adjustBoundingBox
    return { id, type, adaptation, pieces, box: adaptation !== 'none' ? box.inflated(12) : box, cx, cz };
  }
  /**
   * JigsawPlacement.generateJigsaw (the /place jigsaw command): the pieces grown from a pool's start element, anchored at the
   * position by its jigsaw of the target name, no further than 128 blocks out; the pieces are laid out by the chunk's large
   * feature seed. null when the start is empty or has no such jigsaw.
   */
  jigsawPieces(pool: string, target: string, maxDepth: number, x: number, y: number, z: number): Piece[] | null {
    const r = new WorldgenRandom(new LegacyRandom(0n)); r.setLargeFeatureSeed(this.seed, x >> 4, z >> 4);
    const c: JigsawConfig = { startPool: pool, startJigsaw: target, maxDepth, expansionHack: false, heightmap: null, maxH: 128, maxV: 128, padBottom: 0, padTop: 0, liquid: 'apply_waterlogging', couldExist: () => true };
    const stub = addPieces(this, r, c, x, y, z);
    return stub ? stub.build() : null;
  }
  /** RuinedPortalStructure.findGenerationPoint: a setup, a portal, its turn and mirror, and a height that fits the placement */
  private ruinedPortal(def: any, r: WorldgenRandom, cx: number, cz: number, biome: (x: number, y: number, z: number) => boolean): RuinedPortalPiece | null {
    const fr = Math.fround, setups: any[] = def.setups ?? [];
    let setup = setups[0];
    if (setups.length > 1) {
      let total = 0; for (const q of setups) total = fr(total + fr(q.weight ?? 1));
      let pick = r.nextFloat();
      setup = null;
      for (const q of setups) { pick = fr(pick - fr(fr(q.weight ?? 1) / total)); if (pick < 0) { setup = q; break; } }
      if (!setup) return null;
    }
    const sample = (lim: number) => { lim = fr(lim); return lim === 0 ? false : lim === 1 ? true : r.nextFloat() < lim; };
    const airPocket = sample(setup.air_pocket_probability ?? 0);
    const name = r.nextFloat() < fr(0.05) ? 'ruined_portal/giant_portal_' + (r.nextIntB(3) + 1) : 'ruined_portal/portal_' + (r.nextIntB(10) + 1);
    const t = this.template('minecraft:' + name); if (!t) return null;
    const rot = r.nextIntB(4), mirror = r.nextFloat() < fr(0.5) ? 0 : 2, pivot = [Math.trunc(t.sx / 2), 0, Math.trunc(t.sz / 2)];
    const base = [cx << 4, 0, cz << 4], bb = templateBox(t, base, rot, pivot, mirror), ctr = bb.center(), placement = String(setup.placement ?? 'on_land_surface');
    const surfaceY = this.firstFree(ctr[0], ctr[2], placement === 'on_ocean_floor') - 1;
    const y = this.findSuitableY(r, placement, airPocket, surfaceY, bb.y1 - bb.y0 + 1, bb);
    const origin = [cx << 4, y, cz << 4];
    if (!biome(origin[0], origin[1], origin[2])) return null;
    const b = this.gen.uncachedBiome(origin[0] >> 2, origin[1] >> 2, origin[2] >> 2);
    const cold = !!setup.can_be_cold && coldEnoughToSnow(this.gen.climates[b], origin[0], origin[1], origin[2], this.gen.gen.seaLevel);
    return new RuinedPortalPiece(t, name, origin, placement, { cold, mossiness: fr(setup.mossiness ?? 0), airPocket, overgrown: !!setup.overgrown, vines: !!setup.vines, blackstone: !!setup.replace_with_blackstone }, rot, mirror, pivot);
  }
  private findSuitableY(r: WorldgenRandom, placement: string, airPocket: boolean, surfaceY: number, ySpan: number, bb: BB): number {
    const minY = this.minY + 15, between = (a: number, b: number) => r.nextIntB(b - a + 1) + a, within = (a: number, b: number) => (a < b ? between(a, b) : b);
    let newY: number;
    if (placement === 'in_nether') newY = airPocket ? between(32, 100) : r.nextFloat() < Math.fround(0.5) ? between(27, 29) : between(29, 100);
    else if (placement === 'in_mountain') newY = within(70, surfaceY - ySpan);
    else if (placement === 'underground') newY = within(minY, surfaceY - ySpan);
    else if (placement === 'partly_buried') newY = surfaceY - ySpan + between(2, 8);
    else newY = surfaceY;
    const cols = [[bb.x0, bb.z0], [bb.x1, bb.z0], [bb.x0, bb.z1], [bb.x1, bb.z1]].map(([x, z]) => this.gen.baseColumn(x, z));
    const def = this.gen.defaultBlock, ocean = placement === 'on_ocean_floor';
    let y = newY;
    for (; y > minY; y--) {
      let n = 0;
      for (const c of cols) { const i = y - this.gen.gen.minY, s = i >= 0 && i < c.length ? c[i] : 0; if (ocean ? s === def : s !== 0) { if (++n === 3) return y; } }
    }
    return y;
  }
  settledKey(st: Start, i: number) { return st.id + ' ' + st.cx + ' ' + st.cz + ' ' + i; }
  /** a start's scattered pieces as some chunk already settled them */
  applySettled(st: Start) {
    if (!this.settled.size) return;
    for (let i = 0; i < st.pieces.length; i++) {
      const p = st.pieces[i]; if (!(p instanceof StructurePiece) || p.settledState?.() !== null) continue;
      const v = this.settled.get(this.settledKey(st, i)); if (v) p.applySettled!(v);
    }
  }
  /** the starts within eight chunks whose box reaches over this chunk (StructureManager.startsForStructure) */
  referencing(cx: number, cz: number): Start[] {
    const k = (cx + 2000000) * 4000001 + (cz + 2000000);
    let l = this.refCache.get(k); if (l) return l;
    l = [];
    const x0 = cx << 4, z0 = cz << 4;
    for (let sx = cx - 8; sx <= cx + 8; sx++) for (let sz = cz - 8; sz <= cz + 8; sz++) for (const st of this.startsAt(sx, sz)) if (st.box.intersectsXZ(x0, z0, x0 + 15, z0 + 15)) l.push(st);
    if (this.refCache.size > 20000) this.refCache.clear();
    this.refCache.set(k, l);
    return l;
  }
  /** Beardifier.forStructuresInChunk: the shaping of the terrain around the pieces near a chunk, or null */
  beardifier(cx: number, cz: number): Sampler | null {
    const starts = this.referencing(cx, cz).filter((s) => s.adaptation !== 'none');
    if (!starts.length) return null;
    const x0 = cx << 4, z0 = cz << 4, rigids: [BB, number, number][] = [], junctions: number[] = [];
    let any: BB | null = null;
    const include = (b: BB) => { any = any ? any.encapsulateBox(b) : b.copy(); };
    for (const st of starts) {
      const adj = ADAPT[st.adaptation] ?? 0;
      for (const p of st.pieces) {
        if (!p.box.intersectsXZ(x0 - 12, z0 - 12, x0 + 15 + 12, z0 + 15 + 12)) continue;
        if (p instanceof StructurePiece) { rigids.push([p.box, adj, 0]); include(p.box); continue; }
        if (p.elem.projection === 'rigid') { rigids.push([p.box, adj, p.ground]); include(p.box); }
        for (const j of p.junctions) {
          if (j.x > x0 - 12 && j.z > z0 - 12 && j.x < x0 + 15 + 12 && j.z < z0 + 15 + 12) { junctions.push(j.x, j.groundY, j.z); include(new BB(j.x, j.groundY, j.z, j.x, j.groundY, j.z)); }
        }
      }
    }
    if (!any) return null;
    return new Beard(rigids, junctions, (any as BB).inflated(24));
  }
}

// ---------------------------------------------------------------- Beardifier
/** TerrainAdjustment */
const NONE = 0, BURY = 1, BEARD_THIN = 2, BEARD_BOX = 3, ENCAPSULATE = 4;
const ADAPT: Record<string, number> = { none: NONE, bury: BURY, beard_thin: BEARD_THIN, beard_box: BEARD_BOX, encapsulate: ENCAPSULATE };
const fr = Math.fround;
const KERNEL = new Float32Array(13824);
for (let zi = 0; zi < 24; zi++) for (let xi = 0; xi < 24; xi++) for (let yi = 0; yi < 24; yi++) {
  const dx = xi - 12, dy = yi - 12 + 0.5, dz = zi - 12;
  KERNEL[zi * 576 + xi * 24 + yi] = Math.pow(Math.E, -(dx * dx + dy * dy + dz * dz) / 16.0);
}
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);
/** Mth.fastInvSqrt (doubles, the bits of the value halved and taken from a magic constant) */
function fastInvSqrt(x: number): number {
  const xhalf = 0.5 * x; F64[0] = x;
  const lo = U32[0], hi = U32[1], shLo = ((lo >>> 1) | ((hi & 1) << 31)) >>> 0, shHi = hi >> 1;
  let rLo = 0xC7B537AA - shLo, borrow = 0; if (rLo < 0) { rLo += 4294967296; borrow = 1; }
  U32[0] = rLo; U32[1] = (0x5FE6EB50 - shHi - borrow) >>> 0;
  const y = F64[0];
  return y * (1.5 - xhalf * y * y);
}
function buryContribution(dx: number, dy: number, dz: number): number {
  const d = fr(fr(fr(dx * dx) + fr(dy * dy)) + fr(dz * dz));
  return d >= 36 ? 0 : fr(1 - fr(fr(Math.sqrt(d)) / 6));
}
function beardContribution(dx: number, dy: number, dz: number, yToGround: number): number {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (xi < 0 || xi >= 24 || yi < 0 || yi >= 24 || zi < 0 || zi >= 24) return 0;
  const dyo = fr(yToGround + 0.5), d = fr(fr(fr(dx * dx) + fr(dyo * dyo)) + fr(dz * dz));
  const value = fr(fr(-dyo * fr(fastInvSqrt(fr(d / 2)))) / 2);
  return fr(value * KERNEL[zi * 576 + xi * 24 + yi]);
}
class Beard implements Sampler {
  constructor(private rigids: [BB, number, number][], private junctions: number[], private box: BB) {}
  private at(x: number, y: number, z: number): number {
    let v = 0;
    for (const [b, adj, ground] of this.rigids) {
      const dx = Math.max(0, Math.max(b.x0 - x, x - b.x1)), dz = Math.max(0, Math.max(b.z0 - z, z - b.z1));
      const groundY = b.y0 + ground, dyToGround = y - groundY;
      const dy = adj === BURY || adj === BEARD_THIN ? dyToGround : adj === BEARD_BOX ? Math.max(0, Math.max(groundY - y, y - b.y1)) : adj === ENCAPSULATE ? Math.max(0, Math.max(b.y0 - y, y - b.y1)) : 0;
      const c = adj === BURY ? buryContribution(dx, fr(dy / 2), dz) : adj === BEARD_THIN || adj === BEARD_BOX ? fr(beardContribution(dx, dy, dz, dyToGround) * fr(0.8)) : adj === ENCAPSULATE ? fr(buryContribution(fr(dx / 2), fr(dy / 2), fr(dz / 2)) * fr(0.8)) : 0;
      v = fr(v + c);
    }
    const j = this.junctions;
    for (let i = 0; i < j.length; i += 3) { const dx = x - j[i], dy = y - j[i + 1], dz = z - j[i + 2]; v = fr(v + fr(beardContribution(dx, dy, dz, dy) * fr(0.4))); }
    return v;
  }
  sampleValue(_c: SamplerContext, x: number, y: number, z: number): number { return this.box.inside(x, y, z) ? this.at(x, y, z) : 0; }
  sampleVolume(_c: SamplerContext, out: Float32Array, vol: Volume): void {
    out.fill(0);
    const b = this.box;
    if (b.x1 < vol.minX || b.x0 > vol.maxX() || b.y1 < vol.minY || b.y0 > vol.maxY() || b.z1 < vol.minZ || b.z0 > vol.maxZ()) return;
    const minX = floorDiv(Math.max(0, b.x0 - vol.minX), vol.stepX), minY = floorDiv(Math.max(0, b.y0 - vol.minY), vol.stepY), minZ = floorDiv(Math.max(0, b.z0 - vol.minZ), vol.stepZ);
    const maxX = Math.min(vol.sizeX - 1, floorDiv(b.x1 - vol.minX, vol.stepX)), maxY = Math.min(vol.sizeY - 1, floorDiv(b.y1 - vol.minY, vol.stepY)), maxZ = Math.min(vol.sizeZ - 1, floorDiv(b.z1 - vol.minZ, vol.stepZ));
    for (let z = minZ; z <= maxZ; z++) { const bz = vol.blockZ(z);
      for (let x = minX; x <= maxX; x++) { const bx = vol.blockX(x);
        for (let y = minY; y <= maxY; y++) out[vol.index(x, y, z)] = this.at(bx, vol.blockY(y), bz);
      }
    }
  }
}
void EMPTY;
