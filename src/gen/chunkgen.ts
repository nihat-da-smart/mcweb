// Terrain generation for one chunk: biomes, noise fill with aquifers, surface (material rules), carvers.
import { RandomState, WorldgenBundle, nsId } from './state';
import { SamplerContext, EMPTY_UNCACHED, Volume, DF, Sampler, release } from './density';
import { Aquifer, AquiferLike, Bound, DisabledAquifer, FluidPicker } from './aquifer';
import { BiomeSource, BiomeZoom } from './climate';
import { MaterialSystem, ChunkLike, GenContext, StateTables, TerrainColumn, SOLID } from './material';
import { CarvingMask, Carver, makeCarver } from './carver';
import { LegacyRandom, WorldgenRandom } from './random';
import { obfuscateSeed } from './num';
import type { BiomeClimate } from './biomeinfo';
import { Blocks } from '../shared/blocks';
import { blockArray } from '../shared/shared';

export const MIN_Y = -64, HEIGHT = 384, SECTIONS = 24;
const QY = HEIGHT >> 2; // 96 quart layers

export class ProtoChunk implements ChunkLike {
  blocks = blockArray(16 * HEIGHT * 16);
  wsWG: Int16Array; ofWG: Int16Array;
  post: number[] = [];
  private nonAir = new Int32Array(SECTIONS);
  constructor(public cx: number, public cz: number, private st: StateTables, private motion: Uint8Array, private minY = MIN_Y) { this.wsWG = new Int16Array(256).fill(minY); this.ofWG = new Int16Array(256).fill(minY); }
  get(x: number, y: number, z: number): number { return this.blocks[((y - MIN_Y) * 16 + z) * 16 + x]; }
  private upd(map: Int16Array, opaque: boolean, x: number, y: number, z: number, pred: (s: number) => boolean) {
    const i = z * 16 + x, first = map[i];
    if (y <= first - 2) return;
    if (opaque) { if (y >= first) map[i] = y + 1; }
    else if (first - 1 === y) {
      for (let yy = y - 1; yy >= this.minY; yy--) if (pred(this.get(x, yy, z))) { map[i] = yy + 1; return; }
      map[i] = this.minY;
    }
  }
  private notAir = (s: number) => !this.st.air[s];
  private isMotion = (s: number) => this.motion[s] === 1;
  set(x: number, y: number, z: number, state: number): void {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return;
    const i = ((y - MIN_Y) * 16 + z) * 16 + x, old = this.blocks[i], sec = (y - MIN_Y) >> 4;
    if (this.nonAir[sec] === 0 && state === 0) return;
    this.blocks[i] = state;
    this.nonAir[sec] += (this.st.air[state] ? 0 : 1) - (this.st.air[old] ? 0 : 1);
    this.upd(this.ofWG, this.motion[state] === 1, x, y, z, this.isMotion);
    this.upd(this.wsWG, !this.st.air[state], x, y, z, this.notAir);
  }
  surfaceWG(x: number, z: number): number { return this.wsWG[z * 16 + x] - 1; }
  markPost(x: number, y: number, z: number) { this.post.push(((y - MIN_Y) * 16 + z) * 16 + x); }
  highestFilledSection(): number { for (let i = SECTIONS - 1; i >= 0; i--) if (this.nonAir[i] > 0) return i; return -1; }
}

export interface TerrainResult {
  blocks: Uint16Array; biomes: Uint8Array; post: Int32Array;
  /** worldgen heightmaps after carving (first available y): WORLD_SURFACE_WG, OCEAN_FLOOR_WG */
  wsWG: Int16Array; ofWG: Int16Array;
  /** final heightmaps (first available y): WORLD_SURFACE, OCEAN_FLOOR, MOTION_BLOCKING, MOTION_BLOCKING_NO_LEAVES */
  heightmaps: Int16Array[];
}

/**
 * TheEndBiomeSource: the End's own biome around the middle (within 64 chunks), further out by the height of the islands
 * (the noise router's erosion) at the middle of the chunk: highlands, midlands, barrens, small islands
 */
class EndBiomeSource {
  names = ['minecraft:the_end', 'minecraft:end_highlands', 'minecraft:end_midlands', 'minecraft:small_end_islands', 'minecraft:end_barrens'];
  constructor(private erosion: Sampler) {}
  find(qx: number, qy: number, qz: number): number {
    const bx = qx << 2, by = qy << 2, bz = qz << 2, cx = bx >> 4, cz = bz >> 4;
    if (cx * cx + cz * cz <= 4096) return 0;
    const h = this.erosion.sampleValue(EMPTY_UNCACHED, (cx * 2 + 1) * 8, by, (cz * 2 + 1) * 8);
    return h > 0.25 ? 1 : h >= -0.0625 ? 2 : h < -0.21875 ? 3 : 4;
  }
}

/** FlatLevelGeneratorSettings: the layers from the bottom up, the one biome, its features and lakes, the structure sets */
export interface FlatSettings {
  layers: { block: string; height: number }[]; biome: string; features?: boolean; lakes?: boolean;
  structure_overrides?: string | string[];
}
/**
 * the generator of a dimension besides the noise: superflat (FlatLevelSource), the debug world (DebugLevelSource), one
 * biome (FixedBiomeSource), biomes in a checkerboard (CheckerboardColumnBiomeSource: the biomes and the size of the
 * squares as a power of two of quarts), or the End's biome source in a dimension of a data pack
 */
export interface GenOptions { flat?: FlatSettings | null; fixedBiome?: string | null; debug?: boolean; checkerboard?: { biomes: string[]; scale: number } | null; endSource?: boolean }
/** the opaque test of MOTION_BLOCKING (blocks motion, or holds a fluid) */
export type OpaqueTest = (state: number) => boolean;

export class TerrainGenerator {
  rs: RandomState; blocks: Blocks; st: StateTables; source: BiomeSource; zoom: BiomeZoom; zoomU: BiomeZoom; material: MaterialSystem;
  /** the End's biome source, when this is the End */
  private end: EndBiomeSource | null = null;
  biomeNames: string[]; climates: BiomeClimate[];
  private motion: Uint8Array; private motionNoLeaves: Uint8Array; private uncarvable: Uint8Array;
  private erodedBadlands = -1; private frozenOcean = -1; private deepFrozenOcean = -1; private dirtBlock = -1;
  private finalDensity: Sampler; private climateS: Sampler[]; private aqFns: Record<string, Sampler>;
  private biomeCache = new Map<number, Uint8Array>(); private carverCache = new Map<number, Carver[]>(); private carvers = new Map<string, Carver>();
  /** the noise settings' vertical range and sea level (WorldGenerationContext of the generator) */
  gen: GenContext; private picker: FluidPicker;
  /** the dimension's build range (DimensionType min_y and height) */
  dimMinY = MIN_Y; dimHeight = HEIGHT; private lava: number; private water: number;
  private grass: number; private mycelium: number; private dirt: number;

  /** FixedBiomeSource: every quart has this biome (a superflat world, the Single Biome world type), or -1 */
  readonly fixed: number = -1;
  /** DebugLevelSource: barriers at y 60 and every block state at y 70 */
  readonly debug: boolean = false;
  /** CheckerboardColumnBiomeSource: the biomes' indices and the shift from quarts to squares */
  private checker: { idx: number[]; shift: number } | null = null;
  /** FlatLevelSource: the state of every layer from the bottom up (0 where a feature places it: FILL_LAYER), or null */
  readonly flatLayers: Uint16Array | null = null;
  readonly flat: FlatSettings | null;
  constructor(public data: WorldgenBundle, blocks: Blocks, public seed: bigint, opts: GenOptions = {}) {
    this.blocks = blocks; this.rs = new RandomState(data, seed);
    const s = data.settings, r = s.noise_router, rs = this.rs;
    this.flat = opts.flat ?? null; this.debug = !!opts.debug;
    this.gen = { minY: s.noise.min_y, height: s.noise.height, seaLevel: s.sea_level };
    // (FlatLevelSource.getMinY, getGenDepth and getSeaLevel; DebugLevelSource's)
    if (this.flat) this.gen = { minY: 0, height: 384, seaLevel: -63 };
    if (this.debug) this.gen = { minY: 0, height: 384, seaLevel: 63 };
    if (data.dimension) { this.dimMinY = data.dimension.min_y; this.dimHeight = data.dimension.height; }
    // (the End's own biome source, unless a data pack gave the End a list of biomes or another generator)
    const other = !!(this.flat || this.debug || opts.fixedBiome || opts.checkerboard);
    if (!other && (data.dimId === 'minecraft:the_end' || opts.endSource) && !data.biomeParams?.length) this.end = new EndBiomeSource(rs.sampler(r.erosion));
    else if (!data.biomeParams && !other) throw new Error('biome parameter table missing (run setup with the server jar)');
    this.source = new BiomeSource(other ? [] : data.biomeParams ?? []);
    this.biomeNames = this.end ? this.end.names : this.source.names;
    // CheckerboardColumnBiomeSource: its biomes in the order given (a biome once), squares of 1 << (scale + 2) quarts
    if (opts.checkerboard && !this.flat && !this.debug) {
      const list = [...new Set(opts.checkerboard.biomes.map(nsId))];
      if (list.length) { this.biomeNames = list; this.checker = { idx: list.map((_n, i) => i), shift: Math.min(Math.max(Math.trunc(opts.checkerboard.scale), 0), 62) + 2 }; }
    }
    const fixedName = this.flat ? this.flat.biome : this.debug ? 'minecraft:plains' : this.checker ? null : opts.fixedBiome ?? (opts.checkerboard ? 'minecraft:plains' : null);
    if (fixedName && !this.end) {
      const n = nsId(fixedName);
      if (!this.biomeNames.includes(n)) this.biomeNames = [...this.biomeNames, n];
      this.fixed = this.biomeNames.indexOf(n);
    }
    // (every other biome after those the source makes, so that a chunk can hold any biome: /fillbiome)
    const extra = Object.keys(data.biomes ?? {}).filter((n) => !this.biomeNames.includes(n)).sort();
    if (extra.length) this.biomeNames = [...this.biomeNames, ...extra];
    this.climates = this.biomeNames.map((n) => { const b = data.biomes[n] ?? {}; return { temperature: b.temperature ?? 0.5, frozen: b.temperature_modifier === 'frozen' }; });
    this.zoom = new BiomeZoom(obfuscateSeed(seed), true); this.zoomU = new BiomeZoom(obfuscateSeed(seed));
    // state tables
    const air = blocks.stateSet(['air', 'cave_air', 'void_air']);
    const fluid = new Uint8Array(blocks.stateCount);
    for (let i = 0; i < blocks.names.length; i++) {
      const n = blocks.names[i], count = blocks.count(i), base = blocks.base[i];
      const always = n === 'water' || n === 'lava' || n === 'bubble_column' || n === 'kelp' || n === 'kelp_plant' || n === 'seagrass' || n === 'tall_seagrass';
      for (let k = 0; k < count; k++) if (always || blocks.get(base + k, 'waterlogged') === 'true') fluid[base + k] = 1;
    }
    this.st = { air, fluid };
    this.motion = this.motionNoLeaves = this.uncarvable = new Uint8Array(0);
    this.retag();
    this.lava = blocks.id('lava'); this.water = blocks.id('water');
    this.grass = blocks.id('grass_block'); this.mycelium = blocks.id('mycelium'); this.dirt = blocks.id('dirt'); this.dirtBlock = blocks.block('dirt');
    const bi = (k: string) => this.biomeNames.indexOf('minecraft:' + k);
    this.erodedBadlands = bi('eroded_badlands'); this.frozenOcean = bi('frozen_ocean'); this.deepFrozenOcean = bi('deep_frozen_ocean');
    const sea = s.sea_level, defFluid = blocks.parse(s.default_fluid);
    const lavaStatus = { level: -54, type: this.lava }, seaStatus = { level: sea, type: defFluid }, cut = Math.min(-54, sea);
    this.picker = (y) => (y < cut ? lavaStatus : seaStatus);
    this.material = new MaterialSystem(rs, blocks, this.st, sea, this.biomeNames, this.climates);
    this.finalDensity = rs.sampler(r.final_density);
    if (this.flat) {
      // FlatLevelGeneratorSettings.getLayers: the layers stacked from the bottom, at most the build height; adjustGenerationSettings
      // leaves out the layers MOTION_BLOCKING does not count (a feature fills them in later)
      const states: number[] = [];
      for (const l of this.flat.layers) { const st = blocks.parse(l.block); for (let i = 0; i < l.height && states.length < this.dimHeight; i++) states.push(st); }
      (this as { flatLayers: Uint16Array }).flatLayers = Uint16Array.from(states.map((st) => (this.motionOpaque(st) ? st : 0)));
    }
    this.climateS = [r.temperature, r.vegetation, r.continents, r.erosion, r.depth, r.ridges].map((d) => rs.sampler(d));
    const a = s.aquifers;
    this.aqFns = a ? { barrier: rs.sampler(a.barrier), floodedness: rs.sampler(a.fluid_level_floodedness), spread: rs.sampler(a.fluid_level_spread), lava: rs.sampler(a.lava), exclusion: rs.sampler(a.exclusion), surfaceLevel: rs.sampler(a.surface_level) } : {};
  }

  /** the tests from the block tags: the heightmaps', what carvers leave (again after a /reload changed them) */
  retag() {
    const tag = (k: string) => this.blocks.stateSet(this.data.blockTags['minecraft:' + k] ?? []);
    this.motion = tag('blocks_motion_in_heightmap'); this.motionNoLeaves = tag('blocks_motion_in_heightmap_no_leaves'); this.uncarvable = tag('uncarvable');
  }
  /** Heightmap.Types.MOTION_BLOCKING.isOpaque */
  motionOpaque(state: number): boolean { return this.motion[state] === 1 || this.st.fluid[state] === 1; }
  // ---------------- biomes
  private ckey(cx: number, cz: number) { return (cx + 2097152) * 4194304 + (cz + 2097152); }
  /** stored chunk biomes: index iy + (ix + iz * 4) * 96 (quart coords local to the chunk) */
  chunkBiomes(cx: number, cz: number): Uint8Array {
    const k = this.ckey(cx, cz); let b = this.biomeCache.get(k);
    if (b) return b;
    if (this.fixed >= 0) { b = new Uint8Array(4 * QY * 4).fill(this.fixed); this.biomeCache.set(k, b); return b; }
    if (this.checker) {
      // (one biome for a whole column of quarts)
      b = new Uint8Array(4 * QY * 4);
      for (let x = 0; x < 4; x++) for (let z = 0; z < 4; z++) b.fill(this.checkerAt((cx << 2) + x, (cz << 2) + z), (x + z * 4) * QY, (x + z * 4 + 1) * QY);
      this.biomeCache.set(k, b);
      return b;
    }
    if (this.end) {
      // TheEndBiomeSource asks for each quart on its own
      b = new Uint8Array(4 * QY * 4);
      for (let x = 0; x < 4; x++) for (let z = 0; z < 4; z++) for (let y = 0; y < QY; y++) b[y + (x + z * 4) * QY] = this.end.find((cx << 2) + x, (MIN_Y >> 2) + y, (cz << 2) + z);
      this.biomeCache.set(k, b);
      return b;
    }
    const vol = new Volume(4, QY, 4, cx << 4, MIN_Y, cz << 4, 4, 4, 4), ctx = new SamplerContext(true);
    const bufs = this.climateS.map((s) => { const o = new Float32Array(vol.size); s.sampleVolume(ctx, o, vol); return o; });
    ctx.dispose();
    b = new Uint8Array(vol.size);
    // query order of fillBiomesFromNoise: sections ascending, then x, y, z
    for (let sec = 0; sec < SECTIONS; sec++) for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 4; z++) {
      const i = vol.index(x, sec * 4 + y, z);
      b[i] = this.source.find(bufs[0][i], bufs[1][i], bufs[2][i], bufs[3][i], bufs[4][i], bufs[5][i]);
    }
    if (this.biomeCache.size > 600) { let n = 0; for (const key of this.biomeCache.keys()) { this.biomeCache.delete(key); if (++n > 200) break; } }
    this.biomeCache.set(k, b);
    return b;
  }
  storedBiome(qx: number, qy: number, qz: number): number {
    const b = this.chunkBiomes(qx >> 2, qz >> 2);
    const y = Math.min(Math.max(qy, MIN_Y >> 2), (MIN_Y >> 2) + QY - 1) - (MIN_Y >> 2);
    return b[y + ((qx & 3) + (qz & 3) * 4) * QY];
  }
  /** CheckerboardColumnBiomeSource.getNoiseBiome: by the square of the quart column */
  private checkerAt(qx: number, qz: number): number {
    const c = this.checker!, n = c.idx.length, sh = (v: number) => (c.shift >= 31 ? (v < 0 ? -1 : 0) : v >> c.shift);
    return c.idx[(((sh(qx) + sh(qz)) % n) + n) % n];
  }
  /** BiomeSource.possibleBiomes: what the source can give (one for a fixed source) */
  possibleBiomeNames(): string[] { return this.fixed >= 0 ? [this.biomeNames[this.fixed]] : this.checker ? this.checker.idx.map((i) => this.biomeNames[i]) : this.end ? this.end.names : this.source.names; }
  uncachedBiome(qx: number, qy: number, qz: number): number {
    if (this.end) return this.end.find(qx, qy, qz);
    if (this.fixed >= 0) return this.fixed;
    if (this.checker) return this.checkerAt(qx, qz);
    const x = qx << 2, y = qy << 2, z = qz << 2, s = this.climateS, c = EMPTY_UNCACHED;
    return this.source.find(s[0].sampleValue(c, x, y, z), s[1].sampleValue(c, x, y, z), s[2].sampleValue(c, x, y, z), s[3].sampleValue(c, x, y, z), s[4].sampleValue(c, x, y, z), s[5].sampleValue(c, x, y, z));
  }
  /** BiomeManager.getBiome over stored chunk biomes */
  biomeAt = (x: number, y: number, z: number): number => { const zm = this.zoom; zm.locate(x, Math.min(Math.max(y, this.dimMinY), this.dimMinY + this.dimHeight - 1), z); return this.storedBiome(zm.qx, zm.qy, zm.qz); };
  private biomeAtUncached = (x: number, y: number, z: number): number => { const zm = this.zoomU; zm.locate(x, y, z); return this.uncachedBiome(zm.qx, zm.qy, zm.qz); };
  /** Level.getBiome at a block from the biome source, wherever it is (the sketch on an explorer map) */
  biomeAtBlock(x: number, y: number, z: number): number { return this.biomeAtUncached(x, y, z); }

  private carversFor(sx: number, sz: number): Carver[] {
    const k = this.ckey(sx, sz); let l = this.carverCache.get(k);
    if (l) return l;
    const biome = this.biomeNames[this.uncachedBiome((sx << 4) >> 2, 0, (sz << 4) >> 2)];
    let list = this.data.biomes[biome]?.carvers ?? [];
    if (typeof list === 'string') list = list.startsWith('#') ? [] : [list];
    l = (list as string[]).map((id) => { id = nsId(id); let c = this.carvers.get(id); if (!c) { c = makeCarver(this.data.carvers[id]); this.carvers.set(id, c); } return c; });
    if (this.carverCache.size > 4000) this.carverCache.clear();
    this.carverCache.set(k, l);
    return l;
  }

  // ---------------- world spawn (NoiseSpawnFinder)
  findSpawn(): [number, number] {
    // (a superflat world's noise settings have no spawn targets: Climate.Sampler.findSpawnPosition gives the origin)
    if (this.flat) return [0, 0];
    const targets: { s: Sampler; min: bigint; max: bigint }[][] = (this.data.settings.spawn_target ?? []).map((pt: Record<string, number | number[]>) =>
      Object.entries(pt).map(([k, v]) => { const a = Array.isArray(v) ? v : [v, v]; return { s: this.rs.sampler(k), min: BigInt(Math.trunc(Math.fround(Math.fround(a[0]) * 10000))), max: BigInt(Math.trunc(Math.fround(Math.fround(a[1]) * 10000))) }; }));
    const fit = (bx: number, bz: number): bigint => {
      const qx = (bx >> 2) << 2, qz = (bz >> 2) << 2; let min = (1n << 63n) - 1n;
      for (const pt of targets) {
        let f = 0n;
        for (const p of pt) { const v = BigInt(Math.trunc(Math.fround(p.s.sampleValue(EMPTY_UNCACHED, qx, 0, qz) * 10000))); const above = v - p.max, below = p.min - v, d = above > 0n ? above : below > 0n ? below : 0n; f += d * d; }
        if (f < min) min = f;
      }
      return min * 4194304n + BigInt(bx * bx + bz * bz);
    };
    let rx = 0, rz = 0, rf = fit(0, 0);
    const radial = (maxR: number, inc: number) => {
      let angle = 0, radius = inc; const ox = rx, oz = rz;
      while (radius <= maxR) {
        const x = ox + Math.trunc(Math.sin(angle) * radius), z = oz + Math.trunc(Math.cos(angle) * radius), f = fit(x, z);
        if (f < rf) { rf = f; rx = x; rz = z; }
        angle = Math.fround(angle + Math.fround(inc / radius));
        if (angle > Math.PI * 2) { angle = 0; radius = Math.fround(radius + inc); }
      }
    };
    radial(2048, 512); radial(512, 32);
    return [rx, rz];
  }

  // ---------------- NoiseBasedChunkGenerator.getBaseHeight
  /**
   * The first free height of a column from the noise alone (no structures, surface or carvers): above the highest
   * block that is not air (`motion` false: WORLD_SURFACE_WG) or that blocks motion (OCEAN_FLOOR_WG); MIN_Y if none.
   */
  baseHeight(x: number, z: number, motion = false): number {
    // ChunkGenerator.getFirstFreeHeight: above the top of the base column (WORLD_SURFACE_WG) or its top solid block (the others)
    const col = this.noiseColumn(x, z);
    return motion ? col.findTopSolidBlockY() + 1 : col.topBlockY() + 1;
  }

  /**
   * NoiseBasedChunkGenerator.getBaseColumn: the column of the noise and aquifers alone, from the bottom up: 0 air, SOLID for
   * the blocks the material rules would decide, else the aquifer's fluid
   */
  baseColumn(x: number, z: number): Int32Array { return this.noiseColumn(x, z).blocks; }
  private noiseColumn(x: number, z: number): TerrainColumn {
    const fl = this.flatLayers;
    if (fl) {
      // FlatLevelSource.getBaseColumn: its layers from the bottom of the world, liquids as they are and the rest solid
      const col = new TerrainColumn(this.dimMinY, fl.length);
      for (let i = 0; i < fl.length; i++) { const s = fl[i]; if (s && !this.st.air[s]) { col.blocks[i] = this.st.fluid[s] && this.liquidBlock(s) ? s : SOLID; col.topIndexY = i; } }
      return col;
    }
    const ctx = new SamplerContext(true), vol = new Volume(1, this.gen.height, 1, x, this.gen.minY, z);
    const aquifer = this.aquifer(ctx, vol), dens = new Bound(this.finalDensity, ctx).volume(vol);
    const col = new TerrainColumn(vol.minY, vol.sizeY), max = findColumnMaxY(vol, 0, 0, dens, aquifer);
    prepareColumn(col, vol, 0, 0, dens, aquifer, max, 0, 0);
    release(dens); ctx.dispose();
    return col;
  }
  /** a LiquidBlock (water or lava), not a block that merely holds a fluid */
  private liquidBlock(s: number): boolean { const b = this.blocks.stateBlock[s]; return b === this.blocks.stateBlock[this.water] || b === this.blocks.stateBlock[this.lava]; }
  /** NoiseChunk's aquifer: noise based where the settings enable aquifers, else the plain fluid picker */
  private aquifer(ctx: SamplerContext, vol: Volume): AquiferLike {
    const q = this.aqFns;
    if (!q.barrier) return new DisabledAquifer(this.picker);
    const bound = (sm: Sampler) => new Bound(sm, ctx);
    return new Aquifer({ barrier: bound(q.barrier), floodedness: bound(q.floodedness), spread: bound(q.spread), lava: bound(q.lava), exclusion: bound(q.exclusion), surfaceLevel: bound(q.surfaceLevel) },
      this.rs.factory('minecraft:aquifer'), vol, this.picker, this.lava, this.water);
  }
  /** the terrain shaping of structures near the chunk (Beardifier), set by the structure system */
  beardifier: ((cx: number, cz: number) => Sampler | null) | null = null;

  // ---------------- terrain
  /**
   * NoiseBasedChunkGenerator.buildTerrain (26.4): the noise chunk, the carving mask, then ChunkTerrainBuilder.fillChunk column by
   * column (noise, material rules and carving at once). `stages`: 1 noise only (the material rule gives stone, as with the surface
   * disabled), 2 with the material rules, 3 with carvers too.
   */
  generate(cx: number, cz: number, stages = 3): TerrainResult {
    const biomes = this.chunkBiomes(cx, cz);
    if (this.flatLayers) return this.generateFlat(cx, cz, biomes);
    if (this.debug) return this.generateDebug(cx, cz, biomes);
    const possible = new Set<number>();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const b = this.chunkBiomes(cx + dx, cz + dz); for (let i = 0; i < b.length; i++) possible.add(b[i]); }
    const chunk = new ProtoChunk(cx, cz, this.st, this.motion, this.dimMinY);
    const ctx = new SamplerContext(true);
    ctx.beardifier = this.beardifier ? this.beardifier(cx, cz) : null;
    const vol = new Volume(16, this.gen.height, 16, cx << 4, this.gen.minY, cz << 4);
    const samplers = (fn: DF) => new Bound(this.rs.compiler.getSampler(fn), ctx);
    // NoiseChunk: the aquifer, the final density over the chunk and the top of each column (z outer, x inner)
    const aquifer = this.aquifer(ctx, vol);
    const dens = new Bound(this.finalDensity, ctx).volume(vol);
    const maxYs = new Int32Array(256);
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) maxYs[x + z * 16] = findColumnMaxY(vol, x, z, dens, aquifer);
    const mask = stages >= 3 ? this.carvingMask(cx, cz) : null;
    // NoiseChunk.volumeWithBlocks: up to the highest column (where the rules expect to be asked)
    let top = -2147483648; for (let i = 0; i < 256; i++) if (maxYs[i] > top) top = maxYs[i];
    const expected = new Volume(16, Math.max(vol.blockY(top) - vol.minY + 1, 1), 16, vol.minX, vol.minY, vol.minZ);
    const ev = this.material.evaluator(expected, samplers, this.biomeAt, this.gen, possible, stages < 2);
    const col = new TerrainColumn(vol.minY, vol.sizeY), minY = this.dimMinY, maxY = this.dimMinY + this.dimHeight - 1;
    const getMax = (x: number, z: number) => maxYs[Math.min(Math.max(x, 0), 15) + Math.min(Math.max(z, 0), 15) * 16];
    for (let x = 0; x < 16; x++) {
      const bx = vol.minX + x;
      for (let z = 0; z < 16; z++) {
        const bz = vol.minZ + z;
        prepareColumn(col, vol, x, z, dens, aquifer, maxYs[x + z * 16], getMax(x + 1, z) - getMax(x - 1, z), getMax(x, z + 1) - getMax(x, z - 1));
        const initial = col.topBlockY() + 1;
        // (ChunkAccess.getBiome clamps the height into the chunk)
        const surfaceBiome = this.biomeAt(bx, Math.min(Math.max(initial, minY), maxY), bz);
        if (surfaceBiome === this.erodedBadlands) this.material.extendErodedBadlands(col, bx, bz);
        this.fillColumn(chunk, col, x, z, bx, bz, mask, aquifer, ev.ctx, ev.rule);
        if (surfaceBiome === this.frozenOcean || surfaceBiome === this.deepFrozenOcean) {
          // ChunkTerrainBuilder.createBlockColumn: the chunk's blocks, never over a carved block
          const get = (y: number) => (y < minY || y > maxY ? 0 : chunk.get(x, y, z));
          const set = (y: number, s: number) => { if (y < minY || y > maxY || (mask && mask.isCarved(x, y, z))) return; chunk.set(x, y, z, s); if (this.st.fluid[s]) chunk.markPost(x, y, z); };
          this.material.extendFrozenOcean(ev.ctx.getMinSurfaceLevel(), surfaceBiome, get, set, bx, bz, initial);
        }
      }
    }
    release(dens);
    ctx.dispose();
    return { blocks: chunk.blocks, biomes, post: Int32Array.from(chunk.post), wsWG: chunk.wsWG, ofWG: chunk.ofWG, heightmaps: this.primeHeightmaps(chunk.blocks) };
  }
  /** ChunkTerrainBuilder.fillColumn: down the column, the rules for its solid blocks, carving and the fluids of the aquifer */
  private fillColumn(chunk: ProtoChunk, col: TerrainColumn, x: number, z: number, bx: number, bz: number, mask: CarvingMask | null, aquifer: AquiferLike,
    ctx: ReturnType<MaterialSystem['evaluator']>['ctx'], rule: (x: number, y: number, z: number) => number) {
    const st = this.st, minGen = this.dimMinY, maxGen = this.dimMinY + this.dimHeight - 1;
    ctx.updateXZ(bx, bz, col.gradX, col.gradZ);
    let solidAbove = 0, fluidHeight = -2147483648, nextCeiling = 2147483647, carvedTop = false;
    for (let y = col.topIndexY; y >= 0; y--) {
      const by = col.blockY(y), inRange = by >= minGen && by <= maxGen;
      const carved = mask !== null && mask.isCarved(x, by, z), nb = col.blocks[y];
      if (nb === 0) { solidAbove = 0; fluidHeight = -2147483648; carvedTop = carvedTop && carved; }
      else if (nb !== SOLID) {
        if (fluidHeight === -2147483648) fluidHeight = by + 1;
        if (inRange) { chunk.set(x, by, z, nb); if (col.fluidUpdates[y]) chunk.markPost(x, by, z); }
        carvedTop = carvedTop && carved;
      } else {
        if (y <= nextCeiling) nextCeiling = col.ceilingBelow(y);
        solidAbove++;
        if (!inRange) continue;
        const below = y - nextCeiling + 1;
        ctx.updateY(solidAbove, below, fluidHeight, by);
        let block = rule(bx, by, bz);
        if (carved && (block < 0 || !this.uncarvable[block])) {
          const ab = aquifer.computeSubstance(bx, by, bz, 0.0);
          if (ab === 0) { carvedTop = carvedTop || solidAbove === 1; continue; }
          if (ab !== SOLID) { carvedTop = carvedTop || solidAbove === 1; chunk.set(x, by, z, ab); if (aquifer.shouldScheduleFluidUpdate) chunk.markPost(x, by, z); continue; }
        }
        if (carvedTop) {
          if (block >= 0 && this.blocks.stateBlock[block] === this.dirtBlock) { ctx.updateY(1, below, fluidHeight, by); block = rule(bx, by, bz); }
          carvedTop = false;
        }
        if (block >= 0) { chunk.set(x, by, z, block); if (st.fluid[block]) chunk.markPost(x, by, z); }
      }
    }
  }
  /** NoiseBasedChunkGenerator.generateCarvingMask: the carvers of the chunks around, started in their own biomes */
  private carvingMask(cx: number, cz: number): CarvingMask | null {
    const g = this.gen, random = new WorldgenRandom(new LegacyRandom(0n));
    const mask = new CarvingMask(g.minY + 1, g.minY + g.height - 1 - 7);
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
      const sx = cx + dx, sz = cz + dz, list = this.carversFor(sx, sz);
      for (let i = 0; i < list.length; i++) {
        random.setLargeFeatureSeed(this.seed + BigInt(i), sx, sz);
        if (list[i].isStartChunk(random)) list[i].carve(g, random, cx, cz, sx, sz, mask);
      }
    }
    return mask.any ? mask : null;
  }
  /**
   * DebugLevelSource.applyBiomeDecoration: a barrier under every column at y 60, and at y 70 every block state in the order of
   * their ids, one on every other block from the corner at 1, 1 on a square grid (getBlockStateFor)
   */
  private generateDebug(cx: number, cz: number, biomes: Uint8Array): TerrainResult {
    const chunk = new ProtoChunk(cx, cz, this.st, this.motion, this.dimMinY), n = this.blocks.stateCount, barrier = this.blocks.id('barrier');
    // (GRID_WIDTH and GRID_HEIGHT with the game's float square root)
    const W = Math.ceil(Math.fround(Math.sqrt(n))), H = Math.ceil(Math.fround(n / W));
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      chunk.set(x, 60, z, barrier);
      let wx = (cx << 4) + x, wz = (cz << 4) + z;
      if (wx > 0 && wz > 0 && wx % 2 !== 0 && wz % 2 !== 0) {
        wx = Math.trunc(wx / 2); wz = Math.trunc(wz / 2);
        // (26.4: within the grid, no row past its edge)
        if (wx < W && wz < H) { const i = Math.abs(wx * W + wz); if (i < n && i > 0) chunk.set(x, 70, z, i); }
      }
    }
    return { blocks: chunk.blocks, biomes, post: new Int32Array(0), wsWG: chunk.wsWG, ofWG: chunk.ofWG, heightmaps: this.primeHeightmaps(chunk.blocks) };
  }
  /** FlatLevelSource.buildTerrain: every layer that has a state, across the chunk (no surface, no carvers) */
  private generateFlat(cx: number, cz: number, biomes: Uint8Array): TerrainResult {
    const chunk = new ProtoChunk(cx, cz, this.st, this.motion, this.dimMinY), fl = this.flatLayers!;
    for (let i = 0; i < Math.min(this.dimHeight, fl.length); i++) {
      const s = fl[i]; if (!s) continue;
      const y = this.dimMinY + i;
      for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) chunk.set(x, y, z, s);
    }
    return { blocks: chunk.blocks, biomes, post: new Int32Array(0), wsWG: chunk.wsWG, ofWG: chunk.ofWG, heightmaps: this.primeHeightmaps(chunk.blocks) };
  }

  /** Heightmap.primeHeightmaps for the four final types; values are "first available" y */
  primeHeightmaps(blocks: Uint16Array): Int16Array[] {
    const st = this.st, motion = this.motion, noLeaves = this.motionNoLeaves;
    const lo = this.dimMinY, ws = new Int16Array(256).fill(lo), of = new Int16Array(256).fill(lo), mb = new Int16Array(256).fill(lo), mbnl = new Int16Array(256).fill(lo);
    let top = SECTIONS - 1;
    outer: for (; top >= 0; top--) { const b = top * 4096; for (let i = 0; i < 4096; i++) if (!st.air[blocks[b + i]]) break outer; }
    if (top < 0) return [ws, of, mb, mbnl];
    const topY = MIN_Y + top * 16 + 15;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const c = z * 16 + x; let need = 15;
      for (let y = topY; y >= lo && need; y--) {
        const s = blocks[((y - MIN_Y) * 16 + z) * 16 + x];
        if (s === 0) continue;
        if ((need & 1) && !st.air[s]) { ws[c] = y + 1; need &= ~1; }
        if ((need & 2) && motion[s]) { of[c] = y + 1; need &= ~2; }
        if ((need & 4) && (motion[s] || st.fluid[s])) { mb[c] = y + 1; need &= ~4; }
        if ((need & 8) && (noLeaves[s] || st.fluid[s])) { mbnl[c] = y + 1; need &= ~8; }
      }
    }
    return [ws, of, mb, mbnl];
  }
}

/** NoiseChunk.findColumnMaxY: the index of the highest block of the column that is not air (-1 if none) */
export function findColumnMaxY(vol: Volume, x: number, z: number, dens: Float32Array, aquifer: AquiferLike): number {
  const bx = vol.blockX(x), bz = vol.blockZ(z);
  for (let y = vol.sizeY - 1; y >= 0; y--) if (aquifer.computeSubstance(bx, vol.blockY(y), bz, dens[vol.index(x, y, z)]) !== 0) return y;
  return -1;
}
/** NoiseChunk.prepareColumn: the column's noise blocks from the bottom to its top, and where fluids need an update */
export function prepareColumn(col: TerrainColumn, vol: Volume, x: number, z: number, dens: Float32Array, aquifer: AquiferLike, maxY: number, gradX: number, gradZ: number) {
  col.blocks.fill(0); col.fluidUpdates.fill(0);
  col.topIndexY = maxY; col.gradX = gradX; col.gradZ = gradZ;
  const bx = vol.blockX(x), bz = vol.blockZ(z);
  for (let y = 0; y <= maxY; y++) {
    const s = aquifer.computeSubstance(bx, vol.blockY(y), bz, dens[vol.index(x, y, z)]);
    if (s !== 0) { col.blocks[y] = s; if (s !== SOLID && aquifer.shouldScheduleFluidUpdate) col.fluidUpdates[y] = 1; }
  }
}
