// Main-thread world: chunk storage, job scheduling (terrain -> features -> mesh), persistence.
import type { Blocks } from '../shared/blocks';
import { F, type StateInfo } from '../shared/stateinfo';
import { Store, rleEncode, rleDecode, SavedChunk } from './storage';
import { canShare, setShared, isShared, transferable } from '../shared/shared';
/** WorldOptions and the world preset of a world: its world type (with a superflat world's layers or the one biome) and
 * whether structures generate */
export interface WorldGenSettings { preset?: string; flat?: unknown; biome?: string; structures?: boolean }
/** the options the meshes follow */
export interface MeshOptions { ao: boolean; cutoutLeaves: boolean; blend: number }

export const MIN_Y = -64, HEIGHT = 384, VOL = 16 * 16 * HEIGHT;
/** where a block's biome is in Chunk.blockBiomes */
export const blockBiomeCell = (x: number, y: number, z: number) => ((y - MIN_Y) << 8) | ((z & 15) << 4) | (x & 15);
export interface GLMeshLike { free(): void; }
export interface MeshSink { upload(c: Chunk, solid: ArrayBuffer, solidCount: number, trans: ArrayBuffer, transCount: number): void; drop(c: Chunk): void; }
const key = (cx: number, cz: number) => (cx + 2097152) * 4194304 + (cz + 2097152);

export class Chunk {
  blocks: Uint16Array | null = null; biomes: Uint8Array | null = null; wsWG: Int16Array | null = null; ofWG: Int16Array | null = null;
  /**
   * a biome per block (index y * 256 + z * 16 + x), once /fillbiome has changed some: 26.4 keeps a biome for every block;
   * the others are worked out from the quart cells (`biomes`) by BiomeManager's zoom, as the game did when it made them
   */
  blockBiomes: Uint8Array | null = null;
  light: Uint8Array | null = null;
  /** x, y, z, state of the blocks in this chunk that block entity renderers draw (from the last mesh) */
  special: Int32Array | null = null;
  /** 0 = nothing, 1 = terrain, 2 = own features placed */
  stage = 0; busy = false; decoN = 0; stableN = 0;
  rev = 1; meshRev = 0; meshing = false; hasMesh = false;
  solid: GLMeshLike | null = null; trans: GLMeshLike | null = null;
  unsaved = false; urgent = false;
  /** generation leftovers that run when the chunk goes live: post-processing marks (x, y, z) and scheduled ticks */
  post: number[] = []; gticks: number[] = []; saved: Int32Array | null = null;
  /** what structures left for the chunk to take on when it goes live: block entity data and entities */
  gen: { bes: any[]; ents: any[] } | null = null;
  /** post-processing has run: the chunk takes part in the simulation */
  live = false;
  /** LevelChunk.inhabitedTime: the ticks a player has spent near the chunk (regional difficulty) */
  inhabited = 0;
  /** live chunks among this one and its eight neighbours; a chunk is meshed when all nine are (their post-processing can still change it) */
  liveN = 0; meshT = 0;
  /** place in the order of new meshes (see World.remesh) */
  dist = 0;
  /** the pending remesh only refreshes light that leaked in from a neighbour: it can wait longer */
  soft = true; remeshJob = false;
  /** the mesh being made was asked for before the atlas was laid out again: it is thrown away when it comes */
  oldLayout = false;
  /** nothing but water or lava moved since the last mesh: flows are slow, and new terrain is full of them */
  slow = true;
  /** the count of light changes (World.editSeq) when the last mesh was asked for, and at the last change of light in the 3x3 chunks around */
  meshSeq = 0; regionSeq = 0;
  /** per section: how many blocks tick randomly (LevelChunkSection.isRandomlyTicking); built on first use */
  rt: Uint16Array | null = null;
  /** small mushrooms waiting for the first light pass (the game removes them where it is too bright) */
  lightMarks: number[] | null = null;
  constructor(public cx: number, public cz: number) {}
}
interface Job { type: string; cx: number; cz: number; msg: any; transfer?: Transferable[]; }
/** jobs a worker holds at most: the one it works on and one that waits */
const DEPTH = 2;
/** how many chunks ahead of a moving player the order of work may start */
const LEAD = 2;
/** within this many chunks of the player, what the simulation changes gets its new mesh at once */
const NEAR = 4;

/** a structure that reaches over a chunk: its id, its box, and the boxes of its pieces over the chunk (x0, y0, z0, x1, y1, z1) */
export interface StructRef { id: string; box: number[]; pieces: number[][]; /** Structure.spawnOverrides by mob category */ so?: Record<string, { bounding_box: string; spawns: any[] }> }
export class World {
  chunks = new Map<number, Chunk>();
  private workers: Worker[] = [];
  /** jobs every worker has been handed and not answered yet (a worker that is not ready counts as full) */
  private jobs: number[] = [];
  ready = 0; renderDist = 8; biomeNames: string[] = [];
  private spiral: number[][] = []; private spiralR = -1;
  private lastUnload = 0; private saving = false; private lastSave = 0;
  private cacheKey = -1; private cacheChunk: Chunk | null = null;
  /** the workers run the noise loops as WebAssembly */
  wasm = false;
  /** jobs done and the worker time they took (ms) */
  stats = { gen: 0, deco: 0, mesh: 0, loaded: 0, errors: 0, genMs: 0, decoMs: 0, meshMs: 0, initMs: 0 };
  onError: (msg: string) => void = () => {};
  /** called when a chunk and its eight neighbours are complete: run post-processing and start ticking it */
  onLive: (c: Chunk) => void = () => {};
  /** called before a chunk is saved or dropped so that its pending ticks can be stored with it */
  packTicks: (c: Chunk) => Int32Array | null = () => null;
  onUnload: (c: Chunk) => void = () => {};
  /** called with the first light data of a chunk */
  onLight: (c: Chunk) => void = () => {};
  /** called when a saved live chunk comes back with ticks that were pending */
  onRestore: (c: Chunk, ticks: Int32Array) => void = () => {};
  /** data that belongs to a chunk but lives outside it (block entities): saved with the chunk, handed back when it loads */
  packExtra: (c: Chunk) => unknown = () => null;
  onRestoreExtra: (c: Chunk, extra: unknown) => void = () => {};
  /** called when a saved chunk has been read back (its blocks are in place) */
  onLoad: (c: Chunk) => void = () => {};
  /** something outside the block array changed in the chunk at a block position */
  markUnsaved(x: number, z: number) { const c = this.get(x >> 4, z >> 4); if (c) c.unsaved = true; }
  /** the biome of a quart (4 x 4 x 4 cell) of a loaded chunk set (FillBiomeCommand); false when the chunk is not there */
  setBiomeQuart(qx: number, qy: number, qz: number, biome: number): boolean {
    const c = this.chunks.get(key(qx >> 2, qz >> 2)); if (!c || !c.biomes) return false;
    const y = Math.min(Math.max(qy, MIN_Y >> 2), (MIN_Y >> 2) + 95) - (MIN_Y >> 2);
    c.biomes[y + ((qx & 3) + (qz & 3) * 4) * 96] = biome; c.unsaved = true; return true;
  }
  /** the biome /fillbiome set for a block, or -1 (the chunk keeps none of its own: the zoom of its quart cells decides) */
  blockBiome(x: number, y: number, z: number): number {
    const c = this.chunks.get(key(x >> 4, z >> 4)), a = c?.blockBiomes; if (!a) return -1;
    const ly = Math.min(Math.max(y, MIN_Y), MIN_Y + HEIGHT - 1) - MIN_Y;
    return a[(ly << 8) | ((z & 15) << 4) | (x & 15)];
  }
  /**
   * the biomes of a loaded chunk's blocks to be set one by one (FillBiomeCommand, 26.4): made the first time from `zoomed`
   * (the biome each block has now); null when the chunk is not there
   */
  blockBiomesOf(cx: number, cz: number, zoomed: (x: number, y: number, z: number) => number): Uint8Array | null {
    const c = this.chunks.get(key(cx, cz)); if (!c || !c.biomes) return null;
    if (!c.blockBiomes) {
      const a = new Uint8Array(VOL), x0 = cx << 4, z0 = cz << 4;
      for (let ly = 0; ly < HEIGHT; ly++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) a[(ly << 8) | (lz << 4) | lx] = zoomed(x0 + lx, MIN_Y + ly, z0 + lz);
      c.blockBiomes = a;
    }
    c.unsaved = true;
    return c.blockBiomes;
  }
  /** ChunkMap.resendBiomesForChunks: the chunks and those around them are drawn again (their colours blend) */
  biomesChanged(chunks: [number, number][]) {
    const seen = new Set<Chunk>();
    for (const [cx, cz] of chunks) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const q = this.get(cx + dx, cz + dz); if (!q || seen.has(q)) continue; seen.add(q);
      if (q.hasMesh) { q.rev++; q.soft = false; q.slow = false; this.stale.add(q); }
    }
  }
  /** chunks kept loaded whatever the distance (the chunk of an end gateway until the trip through it is over) */
  pinned = new Set<Chunk>();
  /**
   * A server's world (multiplayer): nothing is generated, loaded or saved here; the chunks come whole from the server
   * (putRemote) and go when it says (forgetRemote), and one is drawn once it and its eight neighbours are in
   */
  remote = false;
  putRemote(cx: number, cz: number, blocks: Uint16Array, biomes: Uint8Array, blockBiomes: Uint8Array | null = null) {
    const c = this.chunk(cx, cz), had = !!c.blocks;
    // (decoN 9: as complete as a chunk of the game's own gets, for everything that asks whether a chunk is loaded)
    c.blocks = blocks; c.biomes = biomes; c.blockBiomes = blockBiomes; c.rt = null; c.stage = 2; c.busy = false; c.unsaved = false; c.decoN = 9;
    c.wsWG ??= new Int16Array(256); c.ofWG ??= new Int16Array(256);
    this.setLive(c, true);
    this.cacheKey = -1; this.touch();
    // (the chunk and the neighbours whose edges it changes are drawn again)
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const q = this.get(cx + dx, cz + dz);
      if (q && q.hasMesh && (had || dx || dz)) { q.rev++; q.soft = false; q.slow = false; this.stale.add(q); }
    }
  }
  /** ClientboundChunksBiomesPacket: a loaded chunk's biomes anew, drawn again with its neighbours (their blends change) */
  replaceBiomes(cx: number, cz: number, biomes: Uint8Array, blockBiomes: Uint8Array | null = null) {
    const c = this.get(cx, cz); if (!c || !c.blocks) return;
    c.biomes = biomes; c.blockBiomes = blockBiomes; this.cacheKey = -1; this.touch();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const q = this.get(cx + dx, cz + dz);
      if (q && q.hasMesh) { q.rev++; q.soft = false; q.slow = false; this.stale.add(q); }
    }
  }
  forgetRemote(cx: number, cz: number) {
    const c = this.get(cx, cz); if (!c || !c.blocks) return;
    this.onUnload(c);
    if (c.hasMesh) { this.sink.drop(c); c.hasMesh = false; }
    c.blocks = null; c.rt = null; c.biomes = null; c.blockBiomes = null; c.light = null; c.special = null; c.stage = 0; c.meshRev = 0; c.decoN = 0;
    this.setLive(c, false); this.stale.delete(c);
    this.cacheKey = -1; this.touch();
  }
  /** every chunk of a server's world let go (a respawn into another dimension) */
  forgetAllRemote() { for (const c of [...this.chunks.values()]) if (c.blocks) this.forgetRemote(c.cx, c.cz); }
  /**
   * A ticket (TicketType.DRAGON): the chunks within `r` of a chunk are kept loaded whatever the player's distance (terrain
   * out to r + 2 and decoration to r + 1 for that), the inner ones simulated
   */
  ticket: { cx: number; cz: number; r: number } | null = null;
  /**
   * ForcedChunksSavedData (/forceload): chunks kept loaded and ticking whatever the player's distance. A forced chunk is
   * entity ticking, the ring around it block ticking (TicketType.FORCED at level 31); the ring beyond is loaded to hold it.
   */
  readonly forced = new Set<string>(); private forcedRing = new Set<string>(); private forcedKeep = new Set<string>();
  /** ServerLevel.setChunkForced: whether that changed anything */
  setForced(cx: number, cz: number, on: boolean): boolean {
    const k = cx + ',' + cz; if (this.forced.has(k) === on) return false;
    if (on) this.forced.add(k); else this.forced.delete(k);
    this.forcedRing.clear(); this.forcedKeep.clear();
    for (const f of this.forced) {
      const [x, z] = f.split(',').map(Number);
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) { const q = x + dx + ',' + (z + dz); this.forcedKeep.add(q); if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) this.forcedRing.add(q); }
    }
    return true;
  }
  /** a chunk inside the ticket's loaded square, or a forced one: its entities tick */
  ticketed(cx: number, cz: number): boolean { const t = this.ticket; return (!!t && Math.abs(cx - t.cx) <= t.r && Math.abs(cz - t.cz) <= t.r) || (this.forced.size > 0 && this.forced.has(cx + ',' + cz)); }
  /** a chunk whose blocks tick whatever the player's distance (next to a forced chunk) */
  forcedTicking(cx: number, cz: number): boolean { return this.forcedRing.size > 0 && this.forcedRing.has(cx + ',' + cz); }
  /** terrain and decoration for the tickets, when a worker is free (the player's surroundings come first) */
  private pumpTicket() {
    if (this.ticket) this.pumpOne(this.ticket);
    for (const f of this.forced) { const [cx, cz] = f.split(',').map(Number); if (!this.pumpOne({ cx, cz, r: 1 })) return; }
  }
  /** (false: no worker is free) */
  private pumpOne(t: { cx: number; cz: number; r: number }): boolean {
    if (this.disposed || this.remote) return false;
    const G = t.r + 2, D = t.r + 1;
    for (let d = 0; d <= G; d++) for (let dz = -d; dz <= d; dz++) for (let dx = -d; dx <= d; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== d) continue;
      const c = this.chunk(t.cx + dx, t.cz + dz);
      if (c.stage === 2 || (c.stage === 1 && d > D) || c.busy) continue;
      if (c.stage === 0) {
        // (the jobs may wait behind a worker's: nothing a ticket decorates is next to a live chunk, whose blocks it would take)
        if (this.store.has(c.cx, c.cz)) { void this.load(c); continue; }
        if (!this.send({ type: 'gen', cx: c.cx, cz: c.cz, msg: { type: 'gen', cx: c.cx, cz: c.cz } }, true)) return false;
        c.busy = true;
      } else if (c.stage === 1 && d <= D) {
        if (!this.canDecorate(c)) continue;
        if (this.pick(true) < 0) return false;
        const chunks = this.region(c, (q) => q.blocks!), biomes = this.region(c, (q) => q.biomes!), wsWG = this.region(c, (q) => q.wsWG!), ofWG = this.region(c, (q) => q.ofWG!);
        this.region(c, (q) => { q.busy = true; q.blocks = null; });
        this.cacheKey = -1;
        this.send({ type: 'deco', cx: c.cx, cz: c.cz, msg: { type: 'deco', cx: c.cx, cz: c.cz, chunks, biomes, wsWG, ofWG }, transfer: transferable(chunks.map((q) => q.buffer)) }, true);
      }
    }
    return true;
  }
  private goLive: Chunk[] = []; private remeshing = 0;
  /** set while the player edits blocks: those remeshes jump the queue even far away */
  urgentEdits = false;
  /** chunks whose mesh is out of date, and a count of the block changes that altered light */
  private stale = new Set<Chunk>(); private editSeq = 0;
  private setLive(c: Chunk, v: boolean) {
    if (c.live === v) return;
    c.live = v;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.chunk(c.cx + dx, c.cz + dz).liveN += v ? 1 : -1;
  }
  private pendingAsk = new Map<number, (m: any) => void>(); private askId = 0;

  /** the dimension and its build limits: the lowest y and the y above the highest (the block arrays always span -64 to 319) */
  dim = 'minecraft:overworld'; minY = MIN_Y; buildTop = MIN_Y + HEIGHT;
  /** the temples and huts settled onto the ground so far (StructureSystem.settled), kept with the world as they come */
  private settledPieces = new Map<string, number[]>();
  constructor(public blocks: Blocks, public info: StateInfo, private sink: MeshSink, private store: Store, seed: string, init: { grass: Uint8ClampedArray; foliage: Uint8ClampedArray; dry: Uint8ClampedArray; alpha?: number[]; meshOptions?: MeshOptions; assets?: { atlas: unknown; models?: unknown; blockstates?: unknown }; worldgenOverlay?: Record<string, unknown> | null; templateFiles?: Record<string, Uint8Array>; dim?: string; dimType?: { min_y: number; height: number }; worldGen?: WorldGenSettings; settled?: [string, number[]][] }, nWorkers: number) {
    const base = new URL('.', location.href).href;
    if (init.dim) this.dim = init.dim;
    if (init.meshOptions) this.meshOpts = JSON.stringify(init.meshOptions);
    for (const [k, v] of init.settled ?? []) this.settledPieces.set(k, v);
    if (init.dimType) { this.minY = Math.max(MIN_Y, init.dimType.min_y); this.buildTop = Math.min(MIN_Y + HEIGHT, init.dimType.min_y + init.dimType.height); }
    // block arrays in shared memory where the page is isolated: mesh jobs then read the chunks in place
    setShared(canShare());
    for (let i = 0; i < nWorkers; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.onMsg(i, e.data);
      w.onerror = (e) => { this.stats.errors++; this.onError('worker: ' + e.message); };
      w.onmessageerror = () => { this.stats.errors++; this.onError('worker: a message could not be read'); };
      w.postMessage({ type: 'init', seed, base, shared: isShared(), wasm: !/[?&]nowasm\b/.test(location.search), structInfo: i === 0, ...init });
      this.workers.push(w); this.jobs.push(DEPTH);
    }
  }
  get nWorkers() { return this.workers.length; }
  /** stop workers and release GPU meshes; the world must not be used afterwards */
  dispose() { for (const w of this.workers) w.terminate(); this.workers = []; this.jobs = []; for (const c of this.chunks.values()) if (c.hasMesh) this.sink.drop(c); this.chunks.clear(); this.cacheKey = -1; this.disposed = true; }
  disposed = false;
  get(cx: number, cz: number): Chunk | undefined { return this.chunks.get(key(cx, cz)); }
  chunk(cx: number, cz: number): Chunk { const k = key(cx, cz); let c = this.chunks.get(k); if (!c) { c = new Chunk(cx, cz); this.chunks.set(k, c); } return c; }
  at(x: number, z: number): Chunk | null {
    const k = key(x >> 4, z >> 4);
    if (k === this.cacheKey) return this.cacheChunk;
    const c = this.chunks.get(k) ?? null; this.cacheKey = k; this.cacheChunk = c; return c;
  }
  getState(x: number, y: number, z: number): number {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return 0;
    const c = this.at(x, z);
    return c && c.blocks ? c.blocks[((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15)] : 0;
  }
  /**
   * The blocks of a chunk as they are or will be, for a look that cannot wait for it to load (SpreadPlayersCommand looking
   * for ground): a loaded chunk's own, else what was saved of it, else its terrain made now with its own features
   */
  async peekChunk(cx: number, cz: number): Promise<Uint16Array | null> {
    const c = this.get(cx, cz); if (c && c.blocks && (c.live || c.stage === 2)) return c.blocks;
    if (this.store.has(cx, cz)) { const s = await this.store.loadChunk(cx, cz); if (s && (s.live || s.stage === 2)) return rleDecode(s.rle, VOL); }
    if (this.disposed) return null;
    const r = await this.ask({ type: 'surface', cx, cz });
    return (r?.blocks as Uint16Array | undefined) ?? null;
  }
  isLoaded(x: number, z: number): boolean { const c = this.at(x, z); return !!c && !!c.blocks && c.decoN === 9; }
  /** packed light (sky << 4 | block) from the last mesh pass, or -1 */
  getLight(x: number, y: number, z: number): number {
    if (y < MIN_Y) return 0; if (y >= MIN_Y + HEIGHT) return 0xf0;
    const c = this.at(x, z);
    return c && c.light ? c.light[((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15)] : -1;
  }
  biomeQuart = (qx: number, qy: number, qz: number): number => {
    const c = this.chunks.get(key(qx >> 2, qz >> 2));
    if (!c || !c.biomes) return 0;
    const y = Math.min(Math.max(qy, MIN_Y >> 2), (MIN_Y >> 2) + 95) - (MIN_Y >> 2);
    return c.biomes[y + ((qx & 3) + (qz & 3) * 4) * 96];
  };
  /** 1 for states that receive random ticks; set by the game */
  rtFlag: Uint8Array = new Uint8Array(0);
  private randValue = (Math.random() * 4294967296) | 0;
  /**
   * ServerLevel.tickChunk for every simulated chunk within `dist` chunks of (pcx, pcz): `onChunk` first (ice and snow), then
   * `speed` random positions in every section that holds randomly ticking blocks.
   */
  randomTicks(pcx: number, pcz: number, dist: number, speed: number, onChunk: (c: Chunk) => void, onBlock: (s: number, x: number, y: number, z: number) => void) {
    const flag = this.rtFlag;
    for (const c of this.chunks.values()) {
      if (!c.live || c.stableN !== 9 || !c.blocks || ((Math.abs(c.cx - pcx) > dist || Math.abs(c.cz - pcz) > dist) && !this.forcedTicking(c.cx, c.cz))) continue;
      onChunk(c);
      let rt = c.rt;
      if (!rt) { rt = c.rt = new Uint16Array(HEIGHT >> 4); const bl = c.blocks; for (let i = 0; i < VOL; i++) if (flag[bl[i]]) rt[i >> 12]++; }
      for (let sec = 0; sec < rt.length; sec++) {
        if (!rt[sec]) continue;
        for (let i = 0; i < speed; i++) {
          // Level.getBlockRandomPos
          this.randValue = (Math.imul(this.randValue, 3) + 1013904223) | 0;
          const val = this.randValue >> 2, lx = val & 15, ly = (val >> 16) & 15, lz = (val >> 8) & 15;
          const st = c.blocks[((sec * 16 + ly) * 16 + lz) * 16 + lx];
          if (flag[st]) onBlock(st, c.cx * 16 + lx, MIN_Y + sec * 16 + ly, c.cz * 16 + lz);
        }
      }
    }
  }
  /** a random column of a chunk (Level.getBlockRandomPos with a zero y mask) */
  randomColumn(c: Chunk): [number, number] { this.randValue = (Math.imul(this.randValue, 3) + 1013904223) | 0; const val = this.randValue >> 2; return [c.cx * 16 + (val & 15), c.cz * 16 + ((val >> 8) & 15)]; }
  /** look[s]: render class of a state (equal = same mesh), lightOf[s]: light class (equal = same light propagation); set by the game */
  lookOf: (s: number) => number = (s) => s; lightOf: (s: number) => number = (s) => s;
  /** how many blocks were set so far (what is drawn from the blocks of a place knows when to look again) */
  edits = 0;
  setState(x: number, y: number, z: number, s: number): boolean {
    // Level.isOutsideBuildHeight: nothing is set below or above the dimension's build range
    if (y < this.minY || y >= this.buildTop) return false;
    const c = this.at(x, z);
    if (!c || !c.blocks || c.decoN !== 9) return false;
    const i = ((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15), old = c.blocks[i];
    if (old === s) return false;
    c.blocks[i] = s; c.unsaved = true; this.edits++;
    if (this.onEdit) this.onEdit(x, y, z, old);
    if (c.rt) { const d = this.rtFlag[s] - this.rtFlag[old]; if (d) c.rt[(y - MIN_Y) >> 4] += d; }
    if (this.watch && (this.watch[old] | this.watch[s])) this.onWatch(x, y, z, old, s);
    // states that look the same need no new mesh
    const sameLight = this.lightOf(old) === this.lightOf(s), lx = x & 15, lz = z & 15;
    if (sameLight && this.lookOf(old) === this.lookOf(s)) return true;
    // The chunk gets a new mesh, and so do the neighbours the block is right next to. Light that changed farther off is
    // found when that mesh comes back: its light is compared with the old one along the edges of the chunk, and a
    // neighbour follows only where the two differ (lightSpread). A chunk that is not drawn cannot tell its neighbours:
    // there those within reach of the light are marked on suspicion, and may take their time.
    let reach = 0;
    // water or lava spreading into air or drying up
    const fo = this.info.fluid[old] !== 0, fn = this.info.fluid[s] !== 0;
    const flow = (fo || fn) && (fo || (this.info.flags[old] & F.AIR) !== 0) && (fn || (this.info.flags[s] & F.AIR) !== 0);
    if (!sameLight) {
      const seq = ++this.editSeq;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const n = this.get(c.cx + dx, c.cz + dz); if (n) n.regionSeq = seq; }
      if (!c.hasMesh) {
        // a light that went on or off reaches as far as it shines, anything else as far as the brightest light around it
        const e0 = this.info.emission[old], e1 = this.info.emission[s];
        if (e0 !== e1) reach = Math.max(e0, e1);
        if (this.lightOf(old) - e0 * 16 !== this.lightOf(s) - e1 * 16) for (let d = -1; d < 6 && reach < 15; d++) { const l = this.getLight(x + (d === 4 ? -1 : d === 5 ? 1 : 0), y + (d === 0 ? -1 : d === 1 ? 1 : 0), z + (d === 2 ? -1 : d === 3 ? 1 : 0)); reach = l < 0 ? 15 : Math.max(reach, l >> 4, l & 15); }
      }
    }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      // distance from the block to the neighbouring chunk along each axis (light travels the sum of the two)
      const gx = dx < 0 ? lx + 1 : dx > 0 ? 16 - lx : 0, gz = dz < 0 ? lz + 1 : dz > 0 ? 16 - lz : 0;
      const touches = gx <= 1 && gz <= 1;
      if (!touches && gx + gz > reach) continue;
      const n = this.get(c.cx + dx, c.cz + dz); if (!n) continue;
      n.rev++; this.stale.add(n);
      if (this.urgentEdits) n.urgent = true;
      if (touches) { n.soft = false; if (!flow) n.slow = false; }
    }
    return true;
  }
  /** told of every block that changes (a server's world records the blocks a prediction changes: BlockStatePredictionHandler) */
  onEdit: ((x: number, y: number, z: number, old: number) => void) | null = null;
  /** states whose coming and going someone keeps track of (nether portals: PoiManager), and who is told */
  watch: Uint8Array | null = null;
  onWatch: (x: number, y: number, z: number, old: number, s: number) => void = () => {};
  /** highest non-air block y in a column, or MIN_Y - 1 */
  topY(x: number, z: number): number {
    const c = this.at(x, z); if (!c || !c.blocks) return MIN_Y - 1;
    const b = (z & 15) * 16 + (x & 15);
    for (let y = HEIGHT - 1; y >= 0; y--) if (c.blocks[y * 256 + b] !== 0) return y + MIN_Y;
    return MIN_Y - 1;
  }
  private structCache = new Map<number, StructRef[] | null>();
  /**
   * The structures that reach over a chunk (the chunk's structure references): asked of a worker the first time, so null
   * until the answer is in
   */
  structureRefs(cx: number, cz: number): StructRef[] | null {
    const k = key(cx, cz);
    if (this.structCache.has(k)) return this.structCache.get(k)!;
    if (this.structCache.size > 4096) this.structCache.clear();
    this.structCache.set(k, null);
    void this.ask({ type: 'structs', cx, cz }).then((r) => { if (!this.disposed) this.structCache.set(k, r.refs ?? []); });
    return null;
  }
  /** StructureManager.getStructureAt and structureHasPieceAt: a structure of this id whose box (or one of whose pieces) holds the block */
  structureAt(x: number, y: number, z: number, id: string, piece = false): boolean {
    const refs = this.structureRefs(x >> 4, z >> 4); if (!refs) return false;
    const inside = (b: number[]) => x >= b[0] && x <= b[3] && y >= b[1] && y <= b[4] && z >= b[2] && z <= b[5];
    return refs.some((r) => r.id === id && (piece ? r.pieces.some(inside) : inside(r.box)));
  }
  ask(msg: any, transfer: Transferable[] = []): Promise<any> { return new Promise((res) => { const id = ++this.askId; this.pendingAsk.set(id, res); this.workers[id % this.workers.length].postMessage({ ...msg, id }, transfer); }); }
  /**
   * Runs a configured feature at a position of the live world on a worker (copies of the 3x3 chunks around it) and resolves
   * with what it wrote: x, y, z, state per block. `clear` (x, y, z, state...) is applied to the copies first.
   * null when a chunk of the region is not loaded.
   */
  /** the structures, template pools and templates (with their sizes) the generator has, for the /place command */
  structInfo: { structures: string[]; pools: string[]; templates: Record<string, number[]> } | null = null;
  /**
   * PlaceCommand: a template, structure or jigsaw placed on a worker over copies of the chunks from (cx0, cz0) to (cx1, cz1)
   * (a chunk that is not loaded goes as null, and nothing is placed in it). Resolves with what was written: x, y, z, state
   * and kind of write per block (see Level.recMode), the block entities, the entities, the blocks whose neighbours are told
   * (x, y, z) and the scheduled ticks.
   */
  placeLive(msg: Record<string, unknown>, cx0: number, cz0: number, cx1: number, cz1: number): Promise<{ ok: boolean; error?: string; writes: Int32Array; bes: any[]; ents: any[]; placed: Int32Array; ticks: Int32Array }> {
    const w = cx1 - cx0 + 1, h = cz1 - cz0 + 1, chunks: (Uint16Array | null)[] = [], biomes: (Uint8Array | null)[] = [];
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const c = this.get(cx, cz), live = !!c && !!c.blocks && !!c.biomes && this.isLoaded(cx << 4, cz << 4);
      chunks.push(live ? c!.blocks!.slice() : null); biomes.push(live ? c!.biomes : null);
    }
    return this.ask({ ...msg, type: 'place', rect: { cx0, cz0, w, h }, chunks, biomes, seed: Math.floor(Math.random() * 2 ** 48) }, transferable(chunks.filter((c): c is Uint16Array => !!c).map((c) => c.buffer)));
  }
  placeFeature(feature: string, x: number, y: number, z: number, clear: number[]): Promise<{ ok: boolean; writes: Int32Array; bes: { x: number; y: number; z: number; nbt: any }[] }> | null {
    const cx = x >> 4, cz = z >> 4, chunks: Uint16Array[] = [], biomes: Uint8Array[] = [], ws: Int16Array[] = [], of: Int16Array[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const c = this.get(cx + dx, cz + dz); if (!c || !c.blocks || !c.biomes) return null;
      chunks.push(c.blocks.slice()); biomes.push(c.biomes); ws.push(c.wsWG ?? new Int16Array(256)); of.push(c.ofWG ?? new Int16Array(256));
    }
    return this.ask({ type: 'feature', feature, x, y, z, clear, chunks, biomes, wsWG: ws, ofWG: of, seed: Math.floor(Math.random() * 2 ** 48) }, transferable(chunks.map((c) => c.buffer)));
  }

  // ---------------- stage bookkeeping
  private setDecorated(c: Chunk) {
    c.stage = 2;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const n = this.chunk(c.cx + dx, c.cz + dz);
      if (++n.decoN === 9) for (let ez = -1; ez <= 1; ez++) for (let ex = -1; ex <= 1; ex++) { const q = this.chunk(n.cx + ex, n.cz + ez); if (++q.stableN === 9 && !q.live) this.goLive.push(q); }
    }
  }
  private unsetDecorated(c: Chunk) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const n = this.chunk(c.cx + dx, c.cz + dz);
      if (n.decoN-- === 9) for (let ez = -1; ez <= 1; ez++) for (let ex = -1; ex <= 1; ex++) this.chunk(n.cx + ex, n.cz + ez).stableN--;
    }
  }

  // ---------------- jobs
  /**
   * A worker for a job: an idle one, or with `queue` one that is still busy with its only job. The second job waits in the
   * worker's own queue, so the worker goes straight on when it finishes instead of standing still until this thread
   * finds the time to answer it.
   */
  private pick(queue: boolean): number {
    let best = -1, least = queue ? DEPTH : 1;
    for (let i = 0; i < this.jobs.length; i++) if (this.jobs[i] < least) { best = i; least = this.jobs[i]; if (!least) break; }
    return best;
  }
  private send(job: Job, queue = false): boolean {
    const wi = this.pick(queue); if (wi < 0) return false;
    this.jobs[wi]++; this.workers[wi].postMessage(job.msg, job.transfer ?? []);
    return true;
  }
  private onMsg(wi: number, m: any) {
    if (this.disposed) return;
    this.touch();
    if (m.type === 'ready') { this.ready++; this.jobs[wi] = 0; this.biomeNames = m.biomeNames; this.wasm = !!m.wasm; this.stats.initMs = Math.max(this.stats.initMs, m.ms ?? 0); if (m.structInfo) this.structInfo = m.structInfo; return; }
    if (m.type === 'biome' || m.type === 'spawn' || m.type === 'feature' || m.type === 'structs' || m.type === 'locate' || m.type === 'locateStructure' || m.type === 'locateBiome' || m.type === 'gatewayExit' || m.type === 'mapBiomes' || m.type === 'placeInfo' || m.type === 'place' || m.type === 'surface' || m.type === 'templateJson') { const f = this.pendingAsk.get(m.id); this.pendingAsk.delete(m.id); f?.(m); return; }
    this.jobs[wi]--;
    if (m.type === 'error') {
      this.stats.errors++; this.onError(`${m.job} ${m.cx},${m.cz}: ${m.message}`);
      const c = this.get(m.cx, m.cz);
      if (c) { if (c.meshing && c.remeshJob) this.remeshing--; c.meshing = false; if (m.job === 'mesh') c.meshRev = c.rev; }
      this.pump(1);
      return;
    }
    const c = this.chunk(m.cx, m.cz);
    if (m.ms) { if (m.type === 'gen') this.stats.genMs += m.ms; else if (m.type === 'deco') this.stats.decoMs += m.ms; else if (m.type === 'mesh') this.stats.meshMs += m.ms; }
    if (m.type === 'gen') {
      c.blocks = m.blocks; c.rt = null; c.biomes = m.biomes; c.wsWG = m.wsWG; c.ofWG = m.ofWG; c.stage = 1; c.busy = false; this.stats.gen++;
      // terrain marks are packed local indices
      const bx = m.cx * 16, bz = m.cz * 16, post: Int32Array = m.post;
      for (let i = 0; i < post.length; i++) { const p = post[i]; c.post.push(bx + (p & 15), (p >> 8) + MIN_Y, bz + ((p >> 4) & 15)); }
    } else if (m.type === 'deco') {
      let i = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++, i++) {
        const n = this.chunk(m.cx + dx, m.cz + dz);
        n.blocks = m.chunks[i]; n.rt = null; n.busy = false;
        if (m.changed & (1 << i)) n.unsaved = true;
      }
      const post: Int32Array = m.post, ticks: Int32Array = m.ticks;
      for (let k = 0; k < post.length; k += 3) { const n = this.get(post[k] >> 4, post[k + 2] >> 4); if (n && !n.live) n.post.push(post[k], post[k + 1], post[k + 2]); }
      for (let k = 0; k < ticks.length; k += 5) { const n = this.get(ticks[k] >> 4, ticks[k + 2] >> 4); if (n && !n.live) n.gticks.push(ticks[k], ticks[k + 1], ticks[k + 2], ticks[k + 3], ticks[k + 4]); }
      if ((m.bes && m.bes.length) || (m.ents && m.ents.length)) c.gen = { bes: [...(c.gen?.bes ?? []), ...(m.bes ?? [])], ents: [...(c.gen?.ents ?? []), ...(m.ents ?? [])] };
      // a temple or a hut this chunk settled: the other workers build the rest of it at the same height, and so does the
      // world after a reload (no other chunk of it can be decorating now: their regions overlap this one)
      if (m.settled) {
        for (const [k, v] of m.settled as [string, number[]][]) this.settledPieces.set(k, v);
        for (let w = 0; w < this.workers.length; w++) if (w !== wi) this.workers[w].postMessage({ type: 'settled', entries: m.settled });
        void this.store.setMeta('settled:' + this.dim, [...this.settledPieces]);
      }
      this.cacheKey = -1;
      c.unsaved = true; this.setDecorated(c); this.stats.deco++;
    } else if (m.type === 'mesh') {
      if (c.remeshJob) this.remeshing--;
      c.meshing = false; this.stats.mesh++;
      if (c.oldLayout) { c.oldLayout = false; this.touch(); this.pump(1); return; }
      if (!c.blocks) { this.pump(1); return; }
      const before = c.hasMesh ? c.light : null;
      c.meshRev = m.rev; c.light = m.light; c.hasMesh = true; c.special = m.special && m.special.length ? m.special : null;
      this.sink.upload(c, m.solid, m.solidCount, m.trans, m.transCount);
      if (before) this.lightSpread(c, before, m.light);
      if (c.meshRev !== c.rev) this.stale.add(c);
      if (c.lightMarks) this.onLight(c);
      // what this mesh showed to be out of date next to it goes out now, not with the next frame
      this.remesh(performance.now(), false);
    }
    // the worker that answered gets its next job now, not at the next frame
    this.pump(1);
  }
  private async load(c: Chunk) {
    c.busy = true;
    const s = await this.store.loadChunk(c.cx, c.cz);
    if (this.disposed) return;
    c.busy = false; this.touch();
    if (!s) { this.store.keys.delete(this.store.prefix + c.cx + ',' + c.cz); return; }
    c.blocks = rleDecode(s.rle, VOL); c.rt = null; c.biomes = s.biomes; c.blockBiomes = s.blockBiomes ?? null; c.wsWG = s.wsWG; c.ofWG = s.ofWG; c.stage = 1; this.stats.loaded++;
    c.post = s.post ? Array.from(s.post) : []; c.gticks = s.gticks ? Array.from(s.gticks) : []; c.saved = s.ticks ?? null; c.lightMarks = null; c.gen = s.gen ?? null;
    c.inhabited = s.inhabited ?? 0;
    this.setLive(c, !!s.live);
    if (s.stage === 2) this.setDecorated(c);
    this.cacheKey = -1;
    if (c.live && c.saved) { this.onRestore(c, c.saved); c.saved = null; }
    if (s.extra) this.onRestoreExtra(c, s.extra);
    this.onLoad(c);
  }
  private canDecorate(c: Chunk): boolean {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const n = this.get(c.cx + dx, c.cz + dz); if (!n || n.stage < 1 || n.busy || !n.blocks) return false; }
    return true;
  }
  private region<T>(c: Chunk, f: (n: Chunk) => T): T[] { const out: T[] = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) out.push(f(this.chunk(c.cx + dx, c.cz + dz))); return out; }

  private buildSpiral(r: number) {
    this.spiral = []; this.spiralR = r;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) this.spiral.push([dx, dz, Math.max(Math.abs(dx), Math.abs(dz)), dx * dx + dz * dz]);
    this.spiral.sort((a, b) => a[3] - b[3]);
  }

  // where the work is centred: the chunk of the player, and how far ahead of it (in chunks) the order of work starts
  private ccx = 0; private ccz = 0; private leadX = 0; private leadZ = 0;
  private lastPx = NaN; private lastPz = 0; private lastPosT = 0; private lastR = -1;
  /** everything around the player is built: the workers may prepare one more ring in the background */
  private settled = false;
  /** LevelRenderer.hasRenderedAllSections: nothing around the player is waiting to be made or drawn */
  get allMeshed(): boolean { return this.settled; }
  /** something changed since the last look for work (a job came back, the player moved on, chunks came or went) */
  private dirty = true; private ringDirty = true;
  private touch() { this.dirty = true; this.ringDirty = true; }
  /** the loading screen is up: nobody watches frames, so post-processing may take more of each */
  loading = false;
  /**
   * Hands out first-time work (generate, decorate, mesh) until the workers are full or `budget` milliseconds are spent.
   * How far out each step has to go for a chunk at distance R to be drawn: it is meshed once it is live, it goes live
   * when the chunks around it are complete (all their neighbours decorated), which takes decoration out to R + 2 and
   * terrain out to R + 3. The order starts a little ahead of a moving player, and the same distances measured from there
   * prepare the rows that come into range next.
   */
  private pump(budget: number) {
    // (a server's world is never generated here: only meshes are made)
    if (this.remote) { this.pumpRemote(performance.now(), budget); return; }
    if (this.disposed || (this.settled && !this.dirty) || this.pick(true) < 0) return;
    this.dirty = false;
    const R = this.renderDist, G = R + 3, D = R + 2, lx = this.leadX, lz = this.leadZ, sx = this.ccx + lx, sz = this.ccz + lz;
    if (this.spiralR !== G + LEAD + 1) this.buildSpiral(G + LEAD + 1);
    const started = performance.now(); let n = 0, open = 0, full = false;
    for (const off of this.spiral) {
      // distances from the player and from the point ahead; the nearer one decides what the chunk needs
      const dl = off[2], dt = Math.max(Math.abs(off[0] + lx), Math.abs(off[1] + lz)), d = dl < dt ? dl : dt;
      if (d > G) continue;
      const c = this.chunk(sx + off[0], sz + off[1]);
      if (c.stage === 0) {
        open++;
        if (c.busy) continue;
        if (this.store.has(c.cx, c.cz)) { void this.load(c); continue; }
        if (!this.send({ type: 'gen', cx: c.cx, cz: c.cz, msg: { type: 'gen', cx: c.cx, cz: c.cz } }, true)) { full = true; break; }
        c.busy = true;
      } else if (c.stage === 1) {
        if (d > D) continue;
        open++;
        // a decoration job takes its nine chunks with it: only for a worker that starts at once
        if (c.busy || this.pick(false) < 0 || !this.canDecorate(c)) continue;
        const chunks = this.region(c, (q) => q.blocks!), biomes = this.region(c, (q) => q.biomes!), wsWG = this.region(c, (q) => q.wsWG!), ofWG = this.region(c, (q) => q.ofWG!);
        this.region(c, (q) => { q.busy = true; q.blocks = null; });
        this.cacheKey = -1;
        this.send({ type: 'deco', cx: c.cx, cz: c.cz, msg: { type: 'deco', cx: c.cx, cz: c.cz, chunks, biomes, wsWG, ofWG }, transfer: transferable(chunks.map((q) => q.buffer)) });
      } else if (!c.hasMesh && (dt <= R || (dl <= R && dt <= R + 1))) {
        open++;
        if (c.meshing || !c.live || c.stableN !== 9) continue;
        if (this.pick(true) < 0) { full = true; break; }
        this.requestMesh(c, started, true);
        // without shared memory a mesh request copies its nine chunks: never several of those in a row
        if (performance.now() - started > budget) { full = true; break; }
      } else continue;
      if ((++n & 3) === 0 && (this.pick(true) < 0 || performance.now() - started > budget)) { full = true; break; }
    }
    this.settled = !full && open === 0;
    if (full) this.touch();
  }
  /** a server's world: the first meshes of the chunks around the player whose neighbours are all in */
  private pumpRemote(now: number, budget: number) {
    if (this.disposed || (this.settled && !this.dirty) || this.pick(true) < 0) return;
    this.dirty = false;
    const R = this.renderDist;
    if (this.spiralR !== R + 1) this.buildSpiral(R + 1);
    const started = performance.now(); let open = 0, full = false;
    for (const off of this.spiral) {
      if (off[2] > R) continue;
      const c = this.get(this.ccx + off[0], this.ccz + off[1]);
      if (!c || !c.blocks || c.hasMesh) continue;
      open++;
      if (c.meshing || c.liveN !== 9) continue;
      if (this.pick(true) < 0) { full = true; break; }
      this.requestMesh(c, now, true);
      if (performance.now() - started > budget) { full = true; break; }
    }
    this.settled = !full && open === 0;
    if (full) this.touch();
  }
  /** with nothing left to do around the player, one more ring of terrain is prepared: whichever way they set off, the first row is there */
  private pumpRing(): boolean {
    if (this.remote) return false;
    const G = this.renderDist + 4, D = G - 1;
    let open = false;
    for (const off of this.spiral) {
      const d = off[2]; if (d > G || d < D) continue;
      const c = this.chunk(this.ccx + off[0], this.ccz + off[1]);
      if (c.stage === 0) {
        open = true;
        if (c.busy || this.pick(false) < 0) continue;
        if (this.store.has(c.cx, c.cz)) { void this.load(c); continue; }
        c.busy = true; this.send({ type: 'gen', cx: c.cx, cz: c.cz, msg: { type: 'gen', cx: c.cx, cz: c.cz } });
      } else if (c.stage === 1 && d === D) {
        open = true;
        if (c.busy || this.pick(false) < 0 || !this.canDecorate(c)) continue;
        const chunks = this.region(c, (q) => q.blocks!), biomes = this.region(c, (q) => q.biomes!), wsWG = this.region(c, (q) => q.wsWG!), ofWG = this.region(c, (q) => q.ofWG!);
        this.region(c, (q) => { q.busy = true; q.blocks = null; });
        this.cacheKey = -1;
        this.send({ type: 'deco', cx: c.cx, cz: c.cz, msg: { type: 'deco', cx: c.cx, cz: c.cz, chunks, biomes, wsWG, ofWG }, transfer: transferable(chunks.map((q) => q.buffer)) });
      }
    }
    return open;
  }

  /** schedule work around the player; call once per frame */
  update(px: number, pz: number, now: number) {
    if (this.disposed) return;
    const R = this.renderDist, ccx = Math.floor(px / 16), ccz = Math.floor(pz / 16);
    if (ccx !== this.ccx || ccz !== this.ccz || R !== this.lastR) { this.touch(); this.lastR = R; }
    this.ccx = ccx; this.ccz = ccz;
    // where the player is heading: three seconds ahead at this speed, two chunks at most
    if (this.lastPx !== this.lastPx) { this.lastPx = px; this.lastPz = pz; this.lastPosT = now; }
    else if (now - this.lastPosT >= 250) {
      const k = 1000 / (now - this.lastPosT), vx = (px - this.lastPx) * k, vz = (pz - this.lastPz) * k, sp = Math.hypot(vx, vz);
      this.lastPx = px; this.lastPz = pz; this.lastPosT = now;
      const reach = sp > 1 && sp < 200 ? Math.min(LEAD, (sp * 3) / 16) / sp : 0;
      const ax = Math.round(vx * reach), az = Math.round(vz * reach);
      if (ax !== this.leadX || az !== this.leadZ) { this.leadX = ax; this.leadZ = az; this.touch(); }
    }
    // new meshes for what changed next to the player first, then new terrain, then the changes farther away
    this.remesh(now, false);
    if (this.remote) { this.pumpRemote(now, 2.5); this.remesh(now); return; }
    this.pump(2.5);
    this.remesh(now);
    if (this.settled && this.ringDirty && this.leadX === 0 && this.leadZ === 0) this.ringDirty = this.pumpRing();
    if ((this.ticket || this.forced.size) && this.settled) this.pumpTicket();
    // chunks whose surroundings are complete go through post-processing before they are meshed: a few per frame, and no
    // more than fit into a couple of milliseconds, so that walking into new terrain does not cost frames
    const t0 = performance.now(), most = this.loading ? 12 : 2;
    let went = false;
    for (let n = 0; n < (this.loading ? 48 : 6) && this.goLive.length; ) {
      const c = this.goLive.shift()!;
      if (c.live || c.stableN !== 9 || !c.blocks) continue;
      this.onLive(c); this.setLive(c, true); c.post = []; c.gticks = []; c.saved = null; c.gen = null; c.unsaved = true; n++; went = true;
      if (performance.now() - t0 > most) break;
    }
    // a chunk that just went live can be meshed: no need to wait for the next frame
    if (went) { this.touch(); this.pump(1); }
    if (now - this.lastUnload > 1000) { this.lastUnload = now; this.unloadFar(ccx, ccz); }
    this.saveStep(now);
  }
  /** what is written to the store for a chunk */
  private packChunk(c: Chunk): { cx: number; cz: number; data: SavedChunk } {
    const data: SavedChunk = { stage: c.stage, rle: rleEncode(c.blocks!), biomes: c.biomes!, wsWG: c.wsWG!, ofWG: c.ofWG!, live: c.live };
    if (c.blockBiomes) data.blockBiomes = c.blockBiomes;
    if (c.inhabited) data.inhabited = c.inhabited;
    if (c.live) { const t = this.packTicks(c); if (t && t.length) data.ticks = t; }
    else { if (c.post.length) data.post = Int32Array.from(c.post); if (c.gticks.length) data.gticks = Int32Array.from(c.gticks); if (c.gen) data.gen = c.gen; }
    const extra = this.packExtra(c); if (extra) data.extra = extra;
    c.unsaved = false;
    return { cx: c.cx, cz: c.cz, data };
  }
  private saveQueue: { cx: number; cz: number; data: SavedChunk }[] = []; private saveScan: Iterator<Chunk> | null = null;
  private writing: Promise<void> | null = null; private draining = false;
  private async writeQueue(max = Infinity): Promise<number> {
    const list = max >= this.saveQueue.length ? this.saveQueue : this.saveQueue.splice(0, max); if (!list.length) return 0;
    if (list === this.saveQueue) this.saveQueue = [];
    this.saving = true;
    this.writing = this.store.saveChunks(list);
    try { await this.writing; } finally { this.saving = false; this.writing = null; }
    return list.length;
  }
  /**
   * Saving in the background: every second and a half the chunks touched by decoration or edits are packed, a millisecond's
   * worth per frame (packing a whole batch at once used to hold a frame back while new terrain streamed in), then written
   * four at a time (the store copies what it is handed, and a batch of 48 took as long as packing them).
   */
  private saveStep(now: number) {
    if (this.saving) return;
    if (this.draining) { if (this.saveQueue.length) void this.writeQueue(4); else this.draining = false; return; }
    if (!this.saveScan) { if (now - this.lastSave <= 1500) return; this.lastSave = now; this.saveScan = this.chunks.values(); }
    const t0 = performance.now();
    for (;;) {
      const r = this.saveScan.next();
      if (r.done) { this.saveScan = null; break; }
      const c = r.value; if (!c.unsaved || c.busy || !c.blocks || !c.biomes) continue;
      this.saveQueue.push(this.packChunk(c));
      if (this.saveQueue.length >= 48 || performance.now() - t0 > 1) break;
    }
    if (this.saveQueue.length && (!this.saveScan || this.saveQueue.length >= 48)) this.draining = true;
  }
  /**
   * The light of a chunk's new mesh against that of the mesh before, along the four edges of the chunk. Where they differ,
   * light changed across the border, and the neighbour on that side is out of date, unless its own mesh was asked for
   * after the last change of light around it (then it has seen the change already: without this the two would send each
   * other back and forth). The corner columns stand for the diagonal neighbours, whose smooth lighting reads them.
   */
  private lightSpread(c: Chunk, a: Uint8Array, b: Uint8Array) {
    let w = false, e = false, n = false, s = false, nw = false, ne = false, sw = false, se = false;
    for (let o = 0; o < a.length; o += 256) {
      for (let x = 0; x < 16; x++) {
        if (a[o + x] !== b[o + x]) { n = true; if (x === 0) nw = true; else if (x === 15) ne = true; }
        if (a[o + 240 + x] !== b[o + 240 + x]) { s = true; if (x === 0) sw = true; else if (x === 15) se = true; }
      }
      for (let r = o + 16; r < o + 240; r += 16) { if (a[r] !== b[r]) w = true; if (a[r + 15] !== b[r + 15]) e = true; }
    }
    if (nw || sw) w = true; if (ne || se) e = true;
    const mark = (dx: number, dz: number) => {
      const q = this.get(c.cx + dx, c.cz + dz);
      if (!q || !q.hasMesh || q.meshSeq >= q.regionSeq) return;
      q.rev++; q.soft = false; q.slow = false; this.stale.add(q);
    };
    if (w) mark(-1, 0); if (e) mark(1, 0); if (n) mark(0, -1); if (s) mark(0, 1);
    if (nw) mark(-1, -1); if (ne) mark(1, -1); if (sw) mark(-1, 1); if (se) mark(1, 1);
  }
  /**
   * New meshes for chunks that changed. What the player did goes out at once, and so does what the simulation changed
   * within NEAR chunks (a lamp has to blink in step with its clock, a repeater chain has to run, not hop); farther away
   * the changes of a few ticks share a mesh, on a share of the workers and behind new terrain (`far`, once per frame).
   * Called at every frame, after the game ticks of a frame and when a mesh comes back, so that a change is on its way to
   * a worker before the frame that follows it is drawn.
   */
  remesh(now: number, far = true) {
    if (!this.stale.size || this.disposed) return;
    const ccx = this.ccx, ccz = this.ccz;
    let list: Chunk[] | null = null;
    for (const c of this.stale) {
      // chunks without a mesh get their first one from pump; that one is as new as can be
      if (!c.hasMesh || c.meshRev === c.rev) { if (!c.meshing) this.stale.delete(c); continue; }
      if (c.meshing || !c.live || (this.remote ? c.liveN !== 9 : c.stableN !== 9)) continue;
      const d = Math.max(Math.abs(c.cx - ccx), Math.abs(c.cz - ccz));
      // batches: suspected light, flows (new terrain is full of water and lava finding their level: a mesh for every step
      // of every chunk would hold up the terrain behind it), anything while the loading screen is up, anything far away
      const tier = d <= 1 ? 1 : d <= 4 ? 2 : 4;
      const wait = c.urgent ? 0 : c.soft ? 1500 * tier : c.slow || this.loading ? 250 * tier : d <= NEAR ? 0 : d <= 8 ? 100 : 250;
      if (wait && (!far || now - c.meshT <= wait)) continue;
      // order: what the player did, then what is to show at once by distance, then the batches by distance
      c.dist = wait ? d + 1000 : c.urgent ? -1 : d;
      (list ??= []).push(c);
    }
    if (!list) return;
    if (list.length > 1) list.sort((p, q) => p.dist - q.dist);
    const started = performance.now(), cap = Math.max(1, this.workers.length >> 1);
    for (const c of list) {
      if (c.dist < 1000) {
        // one worker stays with new terrain however much is going on around the player
        if (c.dist >= 0 && this.remeshing >= Math.max(1, this.workers.length - 1)) continue;
        if (this.pick(true) < 0) break;
        this.requestMesh(c, now, true);
      } else {
        // a batch waits for a worker with nothing to do, on half of them at most; only one next to the player, or one
        // that has waited long, may queue up behind a worker's job
        const queue = c.dist <= 1001 || now - c.meshT > 2000;
        if (this.remeshing >= cap || this.pick(queue) < 0) continue;
        this.requestMesh(c, now, queue);
      }
      // without shared memory a mesh request copies its nine chunks
      if (performance.now() - started > 2.5) break;
    }
  }
  private requestMesh(c: Chunk, now: number, queue = false) {
    const chunks = this.region(c, (n) => n.blocks), biomes = this.region(c, (n) => n.biomes), blockBiomes = this.region(c, (n) => n.blockBiomes);
    c.meshing = true; c.urgent = false; c.soft = true; c.slow = true; c.meshT = now; c.remeshJob = c.hasMesh; c.meshSeq = this.editSeq;
    if (c.remeshJob) this.remeshing++;
    this.send({ type: 'mesh', cx: c.cx, cz: c.cz, msg: { type: 'mesh', cx: c.cx, cz: c.cz, rev: c.rev, chunks, biomes, blockBiomes: blockBiomes.some((a) => a) ? blockBiomes : undefined } }, queue);
  }
  private unloadFar(ccx: number, ccz: number) {
    const lim = this.renderDist + 6;
    this.touch();
    for (const [k, c] of this.chunks) {
      const d = Math.max(Math.abs(c.cx - ccx), Math.abs(c.cz - ccz));
      if (d > this.renderDist + 1 && c.hasMesh) { this.sink.drop(c); c.hasMesh = false; c.meshRev = 0; c.light = null; c.special = null; }
      // (nor what a ticket keeps, with the ring that holds it complete, nor what a forced chunk keeps)
      const t = this.ticket;
      if (d <= lim || this.pinned.has(c) || (t && Math.abs(c.cx - t.cx) <= t.r + 3 && Math.abs(c.cz - t.cz) <= t.r + 3) || (this.forcedKeep.size && this.forcedKeep.has(c.cx + ',' + c.cz))) continue;
      if (c.busy || c.meshing || c.unsaved) continue;
      if (c.live) { const t = this.packTicks(c); if (t && t.length) { c.unsaved = true; continue; } }
      this.onUnload(c);
      if (c.stage === 2) this.unsetDecorated(c);
      if (c.hasMesh) { this.sink.drop(c); c.hasMesh = false; }
      c.blocks = null; c.rt = null; c.biomes = null; c.blockBiomes = null; c.wsWG = null; c.ofWG = null; c.light = null; c.stage = 0; c.meshRev = 0;
      c.post = []; c.gticks = []; c.gen = null; this.setLive(c, false); c.saved = null; c.lightMarks = null;
      if (c.decoN === 0 && c.stableN === 0 && c.liveN === 0) this.chunks.delete(k);
    }
    this.cacheKey = -1;
  }
  /** persist chunks touched by decoration or edits */
  async flush(max: number): Promise<number> {
    // a write that is under way finishes first
    if (this.writing) { try { await this.writing; } catch { /* reported by the store */ } }
    if (this.saving) return 0;
    for (const c of this.chunks.values()) {
      if (this.saveQueue.length >= max) break;
      if (!c.unsaved || c.busy || !c.blocks || !c.biomes) continue;
      this.saveQueue.push(this.packChunk(c));
    }
    return this.writeQueue();
  }
  pendingSaves(): number { let n = this.saveQueue.length; for (const c of this.chunks.values()) if (c.unsaved) n++; return n; }
  countMeshed(): number { let n = 0; for (const c of this.chunks.values()) if (c.hasMesh) n++; return n; }
  /** a structure template's file the generator takes over its own (null: none, the game's own again) */
  setTemplateFile(id: string, bytes: Uint8Array | null) { for (const w of this.workers) w.postMessage({ type: 'templateFile', id, bytes }); }
  /** all of them anew (the data packs were reloaded) */
  setTemplateFiles(files: Record<string, Uint8Array>) { for (const w of this.workers) w.postMessage({ type: 'templateFiles', files }); }
  /** the block tags the generator tests blocks against (a /reload changed them): for the chunks made from now on */
  setBlockTags(tags: Record<string, string[]>) { for (const w of this.workers) w.postMessage({ type: 'blockTags', tags }); }
  /** the resource packs changed what the meshes are made of (the sprites' transparency, the colour maps): every worker is told, and every mesh is built again */
  updateResources(assets: { atlas: unknown; models: unknown; blockstates: unknown }, grass: Uint8ClampedArray, foliage: Uint8ClampedArray, dry: Uint8ClampedArray, relayout = false) {
    for (const w of this.workers) w.postMessage({ type: 'resources', assets, grass, foliage, dry });
    if (!relayout) { this.reloadAll(); return; }
    // LevelRenderer.allChanged with the sprites moved: no mesh can stay, every one goes and is made anew (fading in again)
    for (const c of this.chunks.values()) {
      if (c.meshing) c.oldLayout = true;
      if (c.hasMesh) { this.sink.drop(c); c.hasMesh = false; c.rev++; c.soft = false; c.slow = false; this.stale.delete(c); }
    }
    this.settled = false; this.touch();
  }
  /** the options the meshes follow (smooth lighting, see-through leaves, the biome blend): when they change every mesh is built again (Options: LevelExtractor.allChanged) */
  private meshOpts: string | null = null;
  setMeshOptions(o: MeshOptions) {
    const k = JSON.stringify(o); if (k === this.meshOpts) return;
    const first = this.meshOpts === null; this.meshOpts = k;
    for (const w of this.workers) w.postMessage({ type: 'meshOptions', ...o });
    if (!first) this.reloadAll();
  }
  /** LevelRenderer.allChanged (F3 + A): every chunk mesh is built again */
  reloadAll() { for (const c of this.chunks.values()) if (c.hasMesh) { c.rev++; c.soft = false; c.slow = false; this.stale.add(c); } }
}
