// The 3x3 chunk region that feature decoration reads and writes (WorldGenRegion with write radius 1), or a larger box of
// chunks for what a command places in the live world (a structure, a template).
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';
import type { TerrainGenerator } from '../chunkgen';
import type { RandomSource } from '../random';

export const MIN_Y = -64, TOP_Y = 320;
export const WORLD_SURFACE_WG = 0, WORLD_SURFACE = 1, OCEAN_FLOOR_WG = 2, OCEAN_FLOOR = 3, MOTION_BLOCKING = 4, MOTION_BLOCKING_NO_LEAVES = 5;
export const HM_NAMES: Record<string, number> = { WORLD_SURFACE_WG, WORLD_SURFACE, OCEAN_FLOOR_WG, OCEAN_FLOOR, MOTION_BLOCKING, MOTION_BLOCKING_NO_LEAVES };
/** direction ids: down, up, north, south, west, east (Direction.values() order) */
export const DOWN = 0, UP = 1, NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5;
export const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
export const OPPOSITE = [1, 0, 3, 2, 5, 4];
export const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
export const DIR_ID: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** Direction.Plane.HORIZONTAL iteration order */
export const HORIZONTAL = [NORTH, EAST, SOUTH, WEST];
export const AXIS_NAME = ['y', 'y', 'z', 'z', 'x', 'x'];
export const CLOCKWISE = [0, 1, EAST, WEST, NORTH, SOUTH], COUNTER_CLOCKWISE = [0, 1, WEST, EAST, SOUTH, NORTH];

export class Level {
  cx = 0; cz = 0; ox = 0; oz = 0;
  /** the region in chunks (3 x 3 when decorating) and in blocks, and its first chunk */
  w = 3; h = 3; wx = 48; wz = 48; cx0 = 0; cz0 = 0;
  chunks: Uint16Array[] = []; biomes: Uint8Array[] = []; wsWG: Int16Array[] = []; ofWG: Int16Array[] = [];
  /** live final heightmaps per chunk: WORLD_SURFACE, OCEAN_FLOOR, MOTION_BLOCKING, MOTION_BLOCKING_NO_LEAVES (first available y) */
  hm: Int16Array[][] = []; private nonAir: Int32Array[] = [];
  changed = 0; post: number[] = []; ticks: number[] = [];
  flags: Uint32Array; fluid: Uint8Array; air: Uint8Array;
  private tWS: Uint8Array; private tOF: Uint8Array; private tMB: Uint8Array; private tNL: Uint8Array;
  VOID_AIR: number; CAVE_AIR: number; WATER: number; LAVA: number;
  private postKind: Uint8Array;
  /** debugging: when set, records which feature wrote each position last */
  trace: Map<string, string> | null = null; writer = '';
  /** debugging: when set, every write is logged as (chunk index, block index, previous state) */
  rec: number[] | null = null;
  /**
   * with `rec`, the kind of write each one is (what a structure placed in the live world does with it): 0 none beyond
   * the block (update flags 18), 1 the shapes of the neighbours follow (flags 2)
   */
  recMode: number[] | null = null; wmode = 0;
  /** WorldGenRegion.getRandom(): seeded from the centre chunk */
  private rand: RandomSource | null = null;
  /** the dimension's build limits: lowest y and the y above the highest (LevelHeightAccessor) */
  minY = MIN_Y; topY = TOP_Y;
  constructor(public blocks: Blocks, public info: StateInfo, public gen: TerrainGenerator, blockTags: Record<string, string[]>, dim?: { min_y: number; height: number }) {
    if (dim) { this.minY = dim.min_y; this.topY = dim.min_y + dim.height; }
    const n = info.count; this.flags = info.flags; this.fluid = info.fluid;
    this.air = new Uint8Array(n); this.tWS = new Uint8Array(n); this.tOF = new Uint8Array(n); this.tMB = new Uint8Array(n); this.tNL = new Uint8Array(n);
    this.retag(blockTags);
    this.VOID_AIR = blocks.id('void_air'); this.CAVE_AIR = blocks.id('cave_air'); this.WATER = blocks.id('water'); this.LAVA = blocks.id('lava');
    this.postKind = new Uint8Array(n);
    for (const [name, kind] of [['brown_mushroom', 1], ['red_mushroom', 1], ['soul_sand', 2], ['magma_block', 2]] as [string, number][]) {
      if (!blocks.has(name)) continue;
      const bi = blocks.block(name); this.postKind.fill(kind, blocks.base[bi], blocks.base[bi] + blocks.count(bi));
    }
  }  /** the heightmaps' tests from the block tags (again after a /reload changed them) */
  retag(blockTags: Record<string, string[]>) {
    const n = this.info.count, info = this.info, blocks = this.blocks;
    const motion = blocks.stateSet(blockTags['minecraft:blocks_motion_in_heightmap'] ?? []), noLeaves = blocks.stateSet(blockTags['minecraft:blocks_motion_in_heightmap_no_leaves'] ?? []);
    this.tOF = motion;
    for (let s = 0; s < n; s++) {
      const a = (info.flags[s] & F.AIR) !== 0, fl = (info.fluid[s] & 3) !== 0;
      this.air[s] = a ? 1 : 0; this.tWS[s] = a ? 0 : 1; this.tMB[s] = motion[s] || fl ? 1 : 0; this.tNL[s] = noLeaves[s] || fl ? 1 : 0;
    }
  }

  begin(cx: number, cz: number, chunks: Uint16Array[], biomes: Uint8Array[], wsWG: Int16Array[], ofWG: Int16Array[], rect?: { cx0: number; cz0: number; w: number; h: number }) {
    this.cx = cx; this.cz = cz;
    this.cx0 = rect ? rect.cx0 : cx - 1; this.cz0 = rect ? rect.cz0 : cz - 1; this.w = rect ? rect.w : 3; this.h = rect ? rect.h : 3;
    this.wx = this.w << 4; this.wz = this.h << 4; this.ox = this.cx0 << 4; this.oz = this.cz0 << 4;
    this.chunks = chunks; this.biomes = biomes; this.wsWG = wsWG; this.ofWG = ofWG; this.changed = 0; this.post = []; this.ticks = []; this.rand = null;
    this.hm = []; this.nonAir = [];
    const air = this.air;
    for (let c = 0; c < this.w * this.h; c++) {
      this.hm.push(this.prime(chunks[c]));
      const na = new Int32Array(24), b = chunks[c];
      for (let sec = 0; sec < 24; sec++) { let n = 0; const o = sec * 4096; for (let i = 0; i < 4096; i++) if (!air[b[o + i]]) n++; na[sec] = n; }
      this.nonAir.push(na);
    }
  }
  /**
   * A region of the live world (what a command places): the worldgen heightmaps of a chunk that is no longer generating
   * are made anew from its blocks when asked for (ChunkAccess.getOrCreateHeightmapUnprimed), and chunks that are not
   * there (null) read as air (what is written to them is left out when the result is applied).
   */
  beginLive(rect: { cx0: number; cz0: number; w: number; h: number }, chunks: (Uint16Array | null)[], biomes: (Uint8Array | null)[]) {
    const full = chunks.map((c) => c ?? new Uint16Array(98304));
    this.begin(rect.cx0 + (rect.w >> 1), rect.cz0 + (rect.h >> 1), full, biomes as Uint8Array[], [], [], rect);
    this.wsWG = this.hm.map((h) => h[0].slice()); this.ofWG = this.hm.map((h) => h[1].slice());
  }
  private prime(b: Uint16Array): Int16Array[] {
    const lo = this.minY, ws = new Int16Array(256).fill(lo), of = new Int16Array(256).fill(lo), mb = new Int16Array(256).fill(lo), nl = new Int16Array(256).fill(lo);
    const tWS = this.tWS, tOF = this.tOF, tMB = this.tMB, tNL = this.tNL;
    for (let c = 0; c < 256; c++) {
      let need = 15;
      for (let y = this.topY - 1; y >= lo && need; y--) {
        const s = b[(y - MIN_Y) * 256 + c];
        if (s === 0) continue;
        if ((need & 1) && tWS[s]) { ws[c] = y + 1; need &= ~1; }
        if ((need & 2) && tOF[s]) { of[c] = y + 1; need &= ~2; }
        if ((need & 4) && tMB[s]) { mb[c] = y + 1; need &= ~4; }
        if ((need & 8) && tNL[s]) { nl[c] = y + 1; need &= ~8; }
      }
    }
    return [ws, of, mb, nl];
  }
  get random(): RandomSource { return (this.rand ??= this.gen.rs.factory('minecraft:worldgen_region_random').at(this.cx << 4, 0, this.cz << 4)); }
  inRegion(x: number, z: number): boolean { const lx = x - this.ox, lz = z - this.oz; return lx >= 0 && lx < this.wx && lz >= 0 && lz < this.wz; }
  outsideBuildHeight(y: number): boolean { return y < this.minY || y >= this.topY; }
  get(x: number, y: number, z: number): number {
    if (y < this.minY || y >= this.topY) return this.VOID_AIR;
    const lx = x - this.ox, lz = z - this.oz;
    if (lx < 0 || lx >= this.wx || lz < 0 || lz >= this.wz) return 0;
    return this.chunks[(lz >> 4) * this.w + (lx >> 4)][((y - MIN_Y) * 16 + (lz & 15)) * 16 + (lx & 15)];
  }
  /** WorldGenRegion.setBlock: false only when the position is outside the writable 3x3 chunks */
  set(x: number, y: number, z: number, s: number, heightmaps = true): boolean {
    const lx = x - this.ox, lz = z - this.oz;
    if (lx < 0 || lx >= this.wx || lz < 0 || lz >= this.wz) return false;
    if (y < this.minY || y >= this.topY) return true;
    const ci = (lz >> 4) * this.w + (lx >> 4), c = this.chunks[ci], col = (lz & 15) * 16 + (lx & 15), i = (y - MIN_Y) * 256 + col;
    const sec = (y - MIN_Y) >> 4, na = this.nonAir[ci];
    // BlockState.getPostProcessPos: small mushrooms mark themselves, soul sand and magma the block above
    const pk = this.postKind[s]; if (pk) this.markPost(x, y + pk - 1, z);
    if (na[sec] === 0 && s === 0) return true;
    const old = c[i];
    if (old === s) return true;
    c[i] = s; na[sec] += this.air[old] - this.air[s];
    this.changed |= 1 << ci;
    if (this.trace) this.trace.set(x + ',' + y + ',' + z, this.writer);
    if (this.rec) { this.rec.push(ci, i, old); this.recMode?.push(this.wmode); }
    if (heightmaps) {
      const h = this.hm[ci];
      this.upd(h[0], this.tWS, c, col, y, s); this.upd(h[1], this.tOF, c, col, y, s); this.upd(h[2], this.tMB, c, col, y, s); this.upd(h[3], this.tNL, c, col, y, s);
    }
    return true;
  }
  private upd(map: Int16Array, table: Uint8Array, c: Uint16Array, col: number, y: number, s: number) {
    const first = map[col];
    if (y <= first - 2) return;
    if (table[s]) { if (y >= first) map[col] = y + 1; }
    else if (first - 1 === y) {
      let yy = y - 1;
      for (; yy >= this.minY; yy--) if (table[c[(yy - MIN_Y) * 256 + col]]) break;
      map[col] = yy + 1;
    }
  }
  /** WorldGenLevel.getHeight: first free y of the column (chunk height + 1) */
  height(type: number, x: number, z: number): number {
    const lx = x - this.ox, lz = z - this.oz;
    if (lx < 0 || lx >= this.wx || lz < 0 || lz >= this.wz) return this.minY;
    const ci = (lz >> 4) * this.w + (lx >> 4), col = (lz & 15) * 16 + (lx & 15);
    switch (type) {
      case WORLD_SURFACE_WG: return this.wsWG[ci][col];
      case OCEAN_FLOOR_WG: return this.ofWG[ci][col];
      case WORLD_SURFACE: return this.hm[ci][0][col];
      case OCEAN_FLOOR: return this.hm[ci][1][col];
      case MOTION_BLOCKING: return this.hm[ci][2][col];
      default: return this.hm[ci][3][col];
    }
  }
  /** BiomeManager.getBiome over the stored biomes of the region */
  biome(x: number, y: number, z: number): number {
    // (26.4) ChunkAccess.getBiome: a biome per block, the height clamped to the world first
    const zm = this.gen.zoom; zm.locate(x, Math.min(Math.max(y, this.minY), this.topY - 1), z);
    const qx = zm.qx, qy = zm.qy, qz = zm.qz, lcx = (qx >> 2) - this.cx0, lcz = (qz >> 2) - this.cz0;
    const arr = lcx < 0 || lcx >= this.w || lcz < 0 || lcz >= this.h ? null : this.biomes[lcz * this.w + lcx];
    if (!arr) return this.gen.storedBiome(qx, qy, qz);
    const yy = Math.min(Math.max(qy, -16), 79) + 16;
    return arr[yy + ((qx & 3) + (qz & 3) * 4) * 96];
  }
  markPost(x: number, y: number, z: number) { if (this.inRegion(x, z) && y >= this.minY && y < this.topY) this.post.push(x, y, z); }
  /** Feature.markAboveForPostProcessing */
  markAbove(x: number, y: number, z: number) { for (let i = 1; i <= 2; i++) { if (this.air[this.get(x, y + i, z)]) return; this.markPost(x, y + i, z); } }
  /**
   * Scheduled ticks requested during generation, 5 ints each: x, y, z, delay * 2 + (1 for a fluid tick), type. The type is the block
   * index, or the fluid type (1 water, 2 flowing water, 3 lava, 4 flowing lava). The engine runs them once the chunk is live.
   */
  blockTick(x: number, y: number, z: number, delay: number, block?: number) { if (this.inRegion(x, z) && y >= this.minY && y < this.topY) this.ticks.push(x, y, z, delay * 2, block ?? this.blocks.stateBlock[this.get(x, y, z)]); }
  fluidTick(x: number, y: number, z: number, delay: number, state?: number) {
    if (!this.inRegion(x, z) || y < this.minY || y >= this.topY) return;
    const s = state ?? this.get(x, y, z), fs = this.fluid[s], liquid = (this.flags[s] & F.LIQUID) !== 0;
    this.ticks.push(x, y, z, delay * 2 + 1, liquid && fs !== 0 ? ((fs & 3) - 1) * 2 + ((fs & 4) !== 0 ? 1 : 2) : 1);
  }
  hasBlockTick(x: number, y: number, z: number, block?: number): boolean {
    const t = this.ticks;
    for (let i = 0; i < t.length; i += 5) if (t[i] === x && t[i + 1] === y && t[i + 2] === z && (t[i + 3] & 1) === 0 && (block === undefined || t[i + 4] === block)) return true;
    return false;
  }
  isAir(s: number): boolean { return this.air[s] === 1; }
  isEmpty(x: number, y: number, z: number): boolean { return this.air[this.get(x, y, z)] === 1; }
  solid(s: number): boolean { return (this.flags[s] & F.SOLID) !== 0; }
  liquid(s: number): boolean { return (this.flags[s] & F.LIQUID) !== 0; }
  replaceable(s: number): boolean { return (this.flags[s] & F.REPLACEABLE) !== 0; }
  /** isFaceSturdy with SupportType FULL (0), CENTER (1) or RIGID (2) */
  sturdy(s: number, dir: number, type = 0): boolean { return ((this.info.sturdy[s] >> (type * 6 + dir)) & 1) === 1; }
  /** fluid state is in the water tag (source or flowing) */
  isWater(s: number): boolean { return (this.fluid[s] & 3) === 1; }
  isWaterAt(x: number, y: number, z: number): boolean { return (this.fluid[this.get(x, y, z)] & 3) === 1; }
  isSourceWater(s: number): boolean { return (this.fluid[s] & 7) === 5; }
  isLava(s: number): boolean { return (this.fluid[s] & 3) === 2; }
}
