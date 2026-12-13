// IndexedDB persistence for generated chunks and world metadata.
import { blockArray } from '../shared/shared';
export interface SavedChunk {
  stage: number; rle: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array;
  /** the biome of every block, once /fillbiome changed some (see Chunk.blockBiomes) */
  blockBiomes?: Uint8Array;
  /** post-processing marks (x, y, z) and generation ticks (x, y, z, delay * 2 + fluid, type) that have not run yet */
  post?: Int32Array; gticks?: Int32Array;
  /** block entity data and entities that structures left for the chunk (until it goes live) */
  gen?: { bes: any[]; ents: any[] };
  /** the chunk went through post-processing; ticks = scheduled ticks that were pending when it was saved */
  live?: boolean; ticks?: Int32Array;
  /** block entities of the chunk (plain data) */
  extra?: unknown;
  /** LevelChunk.inhabitedTime */
  inhabited?: number;
}
let rleScratch = new Uint16Array(0);
export function rleEncode(a: Uint16Array): Uint16Array {
  // one buffer for the worst case is kept between calls: a fresh one of that size for every chunk was a lot of garbage
  if (rleScratch.length < a.length * 2) rleScratch = new Uint16Array(a.length * 2);
  const out = rleScratch; let n = 0, i = 0;
  while (i < a.length) { const v = a[i]; let j = i + 1; while (j < a.length && a[j] === v && j - i < 65535) j++; out[n++] = v; out[n++] = j - i; i = j; }
  return out.slice(0, n);
}
export function rleDecode(r: Uint16Array, len: number): Uint16Array {
  const out = blockArray(len); let o = 0;
  for (let i = 0; i < r.length; i += 2) { const v = r[i], c = r[i + 1]; if (v !== 0) out.fill(v, o, o + c); o += c; }
  return out;
}
export class Store {
  private db: IDBDatabase | null = null;
  /** fallback when IndexedDB is unavailable: chunks stay in memory for the session */
  private mem = new Map<string, SavedChunk>();
  keys = new Set<string>();
  /** chunk keys of a dimension other than the overworld start with this ('nether:', 'end:') */
  prefix = '';
  constructor(private name: string) {}
  private key(cx: number, cz: number) { return this.prefix + cx + ',' + cz; }
  async open() {
    try {
      this.db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('mcweb2-' + this.name, 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('chunks'); r.result.createObjectStore('meta'); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      const ks = await this.req<IDBValidKey[]>('chunks', 'readonly', (s) => s.getAllKeys());
      for (const k of ks ?? []) this.keys.add(String(k));
    } catch { this.db = null; }
  }
  private req<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
    return new Promise((res) => {
      if (!this.db) return res(undefined);
      try { const t = this.db.transaction(store, mode); const r = f(t.objectStore(store)); r.onsuccess = () => res(r.result as T); r.onerror = () => res(undefined); } catch { res(undefined); }
    });
  }
  has(cx: number, cz: number) { return this.keys.has(this.key(cx, cz)); }
  loadChunk(cx: number, cz: number): Promise<SavedChunk | undefined> { if (!this.db) return Promise.resolve(this.mem.get(this.key(cx, cz))); return this.req<SavedChunk>('chunks', 'readonly', (s) => s.get(this.key(cx, cz))); }
  saveChunks(list: { cx: number; cz: number; data: SavedChunk }[]): Promise<void> {
    return new Promise((res) => {
      if (!list.length) return res();
      if (!this.db) { for (const c of list) { this.mem.set(this.key(c.cx, c.cz), c.data); this.keys.add(this.key(c.cx, c.cz)); } return res(); }
      try {
        const t = this.db.transaction('chunks', 'readwrite'), s = t.objectStore('chunks');
        for (const c of list) { s.put(c.data, this.key(c.cx, c.cz)); this.keys.add(this.key(c.cx, c.cz)); }
        t.oncomplete = () => res(); t.onerror = () => res(); t.onabort = () => res();
      } catch { res(); }
    });
  }
  getMeta<T>(k: string) { return this.req<T>('meta', 'readonly', (s) => s.get(k)); }
  /** everything a store holds, by key (for a backup) */
  async dump(): Promise<{ chunks: [string, unknown][]; meta: [string, unknown][] }> {
    const read = async (store: string): Promise<[string, unknown][]> => {
      const ks = (await this.req<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys())) ?? [], vs = (await this.req<unknown[]>(store, 'readonly', (s) => s.getAll())) ?? [];
      return ks.map((k, i) => [String(k), vs[i]]);
    };
    if (!this.db) return { chunks: [...this.mem].map(([k, v]) => [k, v]), meta: [] };
    return { chunks: await read('chunks'), meta: await read('meta') };
  }
  setMeta(k: string, v: unknown) { return this.req('meta', 'readwrite', (s) => s.put(v, k)); }
  close() { this.db?.close(); this.db = null; }
  static destroy(name: string): Promise<void> { return new Promise((res) => { try { const r = indexedDB.deleteDatabase('mcweb2-' + name); r.onsuccess = () => res(); r.onerror = () => res(); r.onblocked = () => res(); } catch { res(); } }); }
  async wipe() { await this.req('chunks', 'readwrite', (s) => s.clear()); await this.req('meta', 'readwrite', (s) => s.clear()); this.keys.clear(); }
}
