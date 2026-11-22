// Main-thread world: chunk storage, job scheduling (terrain -> features -> mesh), persistence.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';
import { Store, rleEncode, rleDecode, SavedChunk } from './storage';
import { canShare, setShared, isShared, transferable } from '../shared/shared';

export const MIN_Y = -64, HEIGHT = 384, VOL = 16 * 16 * HEIGHT;
export interface GLMeshLike { free(): void; }
export interface MeshSink { upload(c: Chunk, solid: ArrayBuffer, solidCount: number, trans: ArrayBuffer, transCount: number): void; drop(c: Chunk): void; }
const key = (cx: number, cz: number) => (cx + 2097152) * 4194304 + (cz + 2097152);

export class Chunk {
  blocks: Uint16Array | null = null; biomes: Uint8Array | null = null; wsWG: Int16Array | null = null; ofWG: Int16Array | null = null;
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
  /** post-processing has run: the chunk takes part in the simulation */
  live = false;
  /** live chunks among this one and its eight neighbours; a chunk is meshed when all nine are (their post-processing can still change it) */
  liveN = 0; meshT = 0;
  /** the pending remesh only refreshes light that leaked in from a neighbour: it can wait longer */
  soft = true; remeshJob = false;
  /** per section: how many blocks tick randomly (LevelChunkSection.isRandomlyTicking); built on first use */
  rt: Uint16Array | null = null;
  /** small mushrooms waiting for the first light pass (the game removes them where it is too bright) */
  lightMarks: number[] | null = null;
  constructor(public cx: number, public cz: number) {}
}
interface Job { type: string; cx: number; cz: number; msg: any; transfer?: Transferable[]; }

export class World {
  chunks = new Map<number, Chunk>();
  private workers: Worker[] = []; private idle: number[] = [];
  ready = 0; renderDist = 8; biomeNames: string[] = [];
  private spiral: number[][] = []; private spiralR = -1;
  private lastUnload = 0; private saving = false; private lastSave = 0;
  private cacheKey = -1; private cacheChunk: Chunk | null = null;
  stats = { gen: 0, deco: 0, mesh: 0, loaded: 0, errors: 0 };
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
  /** something outside the block array changed in the chunk at a block position */
  markUnsaved(x: number, z: number) { const c = this.get(x >> 4, z >> 4); if (c) c.unsaved = true; }
  private goLive: Chunk[] = []; private remeshing = 0;
  /** set while the player edits blocks: those remeshes jump the queue, simulation changes are batched */
  urgentEdits = false;
  private setLive(c: Chunk, v: boolean) {
    if (c.live === v) return;
    c.live = v;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.chunk(c.cx + dx, c.cz + dz).liveN += v ? 1 : -1;
  }
  private pendingAsk = new Map<number, (m: any) => void>(); private askId = 0;

  constructor(public blocks: Blocks, public info: StateInfo, private sink: MeshSink, private store: Store, seed: string, init: { grass: Uint8ClampedArray; foliage: Uint8ClampedArray; dry: Uint8ClampedArray }, nWorkers: number) {
    const base = new URL('.', location.href).href;
    // block arrays in shared memory where the page is isolated: mesh jobs then read the chunks in place
    setShared(canShare());
    for (let i = 0; i < nWorkers; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.onMsg(i, e.data);
      w.onerror = (e) => { this.stats.errors++; this.onError('worker: ' + e.message); };
      w.onmessageerror = () => { this.stats.errors++; this.onError('worker: a message could not be read'); };
      w.postMessage({ type: 'init', seed, base, shared: isShared(), ...init });
      this.workers.push(w);
    }
  }
  get nWorkers() { return this.workers.length; }
  /** stop workers and release GPU meshes; the world must not be used afterwards */
  dispose() { for (const w of this.workers) w.terminate(); this.workers = []; this.idle = []; for (const c of this.chunks.values()) if (c.hasMesh) this.sink.drop(c); this.chunks.clear(); this.cacheKey = -1; this.disposed = true; }
  disposed = false;
  get(cx: number, cz: number): Chunk | undefined { return this.chunks.get(key(cx, cz)); }
  chunk(cx: number, cz: number): Chunk { const k = key(cx, cz); let c = this.chunks.get(k); if (!c) { c = new Chunk(cx, cz); this.chunks.set(k, c); } return c; }
  private at(x: number, z: number): Chunk | null {
    const k = key(x >> 4, z >> 4);
    if (k === this.cacheKey) return this.cacheChunk;
    const c = this.chunks.get(k) ?? null; this.cacheKey = k; this.cacheChunk = c; return c;
  }
  getState(x: number, y: number, z: number): number {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return 0;
    const c = this.at(x, z);
    return c && c.blocks ? c.blocks[((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15)] : 0;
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
      if (!c.live || c.stableN !== 9 || !c.blocks || Math.abs(c.cx - pcx) > dist || Math.abs(c.cz - pcz) > dist) continue;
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
  setState(x: number, y: number, z: number, s: number): boolean {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return false;
    const c = this.at(x, z);
    if (!c || !c.blocks || c.decoN !== 9) return false;
    const i = ((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15), old = c.blocks[i];
    if (old === s) return false;
    c.blocks[i] = s; c.unsaved = true;
    if (c.rt) { const d = this.rtFlag[s] - this.rtFlag[old]; if (d) c.rt[(y - MIN_Y) >> 4] += d; }
    // states that look the same need no new mesh; a change that leaves light alone only reaches chunks it touches
    const sameLight = this.lightOf(old) === this.lightOf(s), lx = x & 15, lz = z & 15;
    if (sameLight && this.lookOf(old) === this.lookOf(s)) return true;
    // how far the change can alter light: nowhere when light is unaffected, else as far as the brightest light around it reaches
    let reach = 0;
    if (!sameLight) {
      if (this.info.emission[old] !== this.info.emission[s]) reach = 15;
      else for (let d = -1; d < 6 && reach < 15; d++) { const l = this.getLight(x + (d === 4 ? -1 : d === 5 ? 1 : 0), y + (d === 0 ? -1 : d === 1 ? 1 : 0), z + (d === 2 ? -1 : d === 3 ? 1 : 0)); reach = l < 0 ? 15 : Math.max(reach, l >> 4, l & 15); }
    }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      // distance from the block to the neighbouring chunk in each direction
      const gx = dx < 0 ? lx + 1 : dx > 0 ? 16 - lx : 0, gz = dz < 0 ? lz + 1 : dz > 0 ? 16 - lz : 0, gap = Math.max(gx, gz);
      const touches = gap <= 1;
      if (!touches && gap > reach) continue;
      const n = this.get(c.cx + dx, c.cz + dz); if (!n) continue;
      n.rev++;
      if (this.urgentEdits) n.urgent = true;
      if (touches) n.soft = false;
    }
    return true;
  }
  /** highest non-air block y in a column, or MIN_Y - 1 */
  topY(x: number, z: number): number {
    const c = this.at(x, z); if (!c || !c.blocks) return MIN_Y - 1;
    const b = (z & 15) * 16 + (x & 15);
    for (let y = HEIGHT - 1; y >= 0; y--) if (c.blocks[y * 256 + b] !== 0) return y + MIN_Y;
    return MIN_Y - 1;
  }
  ask(msg: any, transfer: Transferable[] = []): Promise<any> { return new Promise((res) => { const id = ++this.askId; this.pendingAsk.set(id, res); this.workers[id % this.workers.length].postMessage({ ...msg, id }, transfer); }); }
  /**
   * Runs a configured feature at a position of the live world on a worker (copies of the 3x3 chunks around it) and resolves
   * with what it wrote: x, y, z, state per block. `clear` (x, y, z, state...) is applied to the copies first.
   * null when a chunk of the region is not loaded.
   */
  placeFeature(feature: string, x: number, y: number, z: number, clear: number[]): Promise<{ ok: boolean; writes: Int32Array }> | null {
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
  private send(job: Job): boolean {
    const wi = this.idle.pop(); if (wi === undefined) return false;
    this.workers[wi].postMessage(job.msg, job.transfer ?? []);
    return true;
  }
  private onMsg(wi: number, m: any) {
    if (this.disposed) return;
    if (m.type === 'ready') { this.ready++; this.idle.push(wi); this.biomeNames = m.biomeNames; return; }
    if (m.type === 'biome' || m.type === 'spawn' || m.type === 'feature') { const f = this.pendingAsk.get(m.id); this.pendingAsk.delete(m.id); f?.(m); return; }
    this.idle.push(wi);
    if (m.type === 'error') {
      this.stats.errors++; this.onError(`${m.job} ${m.cx},${m.cz}: ${m.message}`);
      const c = this.get(m.cx, m.cz);
      if (c) { if (c.meshing && c.remeshJob) this.remeshing--; c.meshing = false; if (m.job === 'mesh') c.meshRev = c.rev; }
      return;
    }
    const c = this.chunk(m.cx, m.cz);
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
      this.cacheKey = -1;
      c.unsaved = true; this.setDecorated(c); this.stats.deco++;
    } else if (m.type === 'mesh') {
      if (c.remeshJob) this.remeshing--;
      c.meshing = false; this.stats.mesh++;
      if (!c.blocks) return;
      c.meshRev = m.rev; c.light = m.light; c.hasMesh = true; c.special = m.special && m.special.length ? m.special : null;
      this.sink.upload(c, m.solid, m.solidCount, m.trans, m.transCount);
      if (c.lightMarks) this.onLight(c);
    }
  }
  private async load(c: Chunk) {
    c.busy = true;
    const s = await this.store.loadChunk(c.cx, c.cz);
    if (this.disposed) return;
    c.busy = false;
    if (!s) { this.store.keys.delete(c.cx + ',' + c.cz); return; }
    c.blocks = rleDecode(s.rle, VOL); c.rt = null; c.biomes = s.biomes; c.wsWG = s.wsWG; c.ofWG = s.ofWG; c.stage = 1; this.stats.loaded++;
    c.post = s.post ? Array.from(s.post) : []; c.gticks = s.gticks ? Array.from(s.gticks) : []; c.saved = s.ticks ?? null; c.lightMarks = null;
    this.setLive(c, !!s.live);
    if (s.stage === 2) this.setDecorated(c);
    this.cacheKey = -1;
    if (c.live && c.saved) { this.onRestore(c, c.saved); c.saved = null; }
    if (s.extra) this.onRestoreExtra(c, s.extra);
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

  /** schedule work around the player; call once per frame */
  update(px: number, pz: number, now: number) {
    if (this.disposed) return;
    const R = this.renderDist, ccx = Math.floor(px / 16), ccz = Math.floor(pz / 16);
    if (this.spiralR !== R + 4) this.buildSpiral(R + 4);
    if (this.idle.length) {
      // handing a job to a worker copies the chunks it needs, which takes a moment: no more of that per frame than fits into
      // a few milliseconds (the edits of the player always go out)
      const started = performance.now(), spent = () => performance.now() - started > 2.5;
      // remeshes of chunks that are already visible: player edits at once, simulation changes in batches and on a share of the
      // workers only, so that flowing water never holds back generation
      const cap = Math.max(1, this.workers.length >> 1);
      for (const c of this.chunks.values()) {
        if (!this.idle.length) break;
        if (!c.hasMesh || c.meshing || c.liveN !== 9 || c.meshRev === c.rev) continue;
        if (c.urgent || (this.remeshing < cap && now - c.meshT > (c.soft ? 1500 : 250) && !spent())) this.requestMesh(c, now);
      }
      for (const off of this.spiral) {
        if (!this.idle.length || spent()) break;
        const c = this.chunk(ccx + off[0], ccz + off[1]), d = off[2];
        if (c.busy) continue;
        if (c.stage === 0) {
          if (this.store.has(c.cx, c.cz)) { void this.load(c); continue; }
          c.busy = true; this.send({ type: 'gen', cx: c.cx, cz: c.cz, msg: { type: 'gen', cx: c.cx, cz: c.cz } });
        } else if (c.stage === 1) {
          if (d <= R + 3 && this.canDecorate(c)) {
            const chunks = this.region(c, (n) => n.blocks!), biomes = this.region(c, (n) => n.biomes!), wsWG = this.region(c, (n) => n.wsWG!), ofWG = this.region(c, (n) => n.ofWG!);
            this.region(c, (n) => { n.busy = true; n.blocks = null; });
            this.cacheKey = -1;
            this.send({ type: 'deco', cx: c.cx, cz: c.cz, msg: { type: 'deco', cx: c.cx, cz: c.cz, chunks, biomes, wsWG, ofWG }, transfer: transferable(chunks.map((b) => b.buffer)) });
          }
        } else if (d <= R && c.liveN === 9 && !c.hasMesh && !c.meshing) this.requestMesh(c, now);
      }
    }
    // chunks whose surroundings are complete go through post-processing before they are meshed: a few per frame, and no
    // more than fit into a couple of milliseconds, so that walking into new terrain does not cost frames
    const t0 = performance.now();
    for (let n = 0; n < 6 && this.goLive.length; ) {
      const c = this.goLive.shift()!;
      if (c.live || c.stableN !== 9 || !c.blocks) continue;
      this.onLive(c); this.setLive(c, true); c.post = []; c.gticks = []; c.saved = null; c.unsaved = true; n++;
      if (performance.now() - t0 > 2) break;
    }
    if (now - this.lastUnload > 1000) { this.lastUnload = now; this.unloadFar(ccx, ccz); }
    this.saveStep(now);
  }
  /** what is written to the store for a chunk */
  private packChunk(c: Chunk): { cx: number; cz: number; data: SavedChunk } {
    const data: SavedChunk = { stage: c.stage, rle: rleEncode(c.blocks!), biomes: c.biomes!, wsWG: c.wsWG!, ofWG: c.ofWG!, live: c.live };
    if (c.live) { const t = this.packTicks(c); if (t && t.length) data.ticks = t; }
    else { if (c.post.length) data.post = Int32Array.from(c.post); if (c.gticks.length) data.gticks = Int32Array.from(c.gticks); }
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
  private requestMesh(c: Chunk, now: number) {
    const chunks = this.region(c, (n) => n.blocks), biomes = this.region(c, (n) => n.biomes);
    c.meshing = true; c.urgent = false; c.soft = true; c.meshT = now; c.remeshJob = c.hasMesh;
    if (c.remeshJob) this.remeshing++;
    this.send({ type: 'mesh', cx: c.cx, cz: c.cz, msg: { type: 'mesh', cx: c.cx, cz: c.cz, rev: c.rev, chunks, biomes } });
  }
  private unloadFar(ccx: number, ccz: number) {
    const lim = this.renderDist + 6;
    for (const [k, c] of this.chunks) {
      const d = Math.max(Math.abs(c.cx - ccx), Math.abs(c.cz - ccz));
      if (d > this.renderDist + 1 && c.hasMesh) { this.sink.drop(c); c.hasMesh = false; c.meshRev = 0; c.light = null; c.special = null; }
      if (d <= lim) continue;
      if (c.busy || c.meshing || c.unsaved) continue;
      if (c.live) { const t = this.packTicks(c); if (t && t.length) { c.unsaved = true; continue; } }
      this.onUnload(c);
      if (c.stage === 2) this.unsetDecorated(c);
      if (c.hasMesh) { this.sink.drop(c); c.hasMesh = false; }
      c.blocks = null; c.rt = null; c.biomes = null; c.wsWG = null; c.ofWG = null; c.light = null; c.stage = 0; c.meshRev = 0;
      c.post = []; c.gticks = []; this.setLive(c, false); c.saved = null; c.lightMarks = null;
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
  /** LevelRenderer.allChanged (F3 + A): every chunk mesh is built again */
  reloadAll() { for (const c of this.chunks.values()) if (c.hasMesh) { c.rev++; c.soft = false; } }
}
