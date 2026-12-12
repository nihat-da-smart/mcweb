// Points of interest (PoiManager): the blocks villagers look for and claim. Workstations make a villager's job site,
// bed heads its home, bells the meeting point. Chunks are indexed when they go live and kept up as blocks change.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';

/** PoiTypes: the job sites (one villager each), home (one), meeting (32) */
export const JOB_SITES: Record<string, string[]> = {
  armorer: ['blast_furnace'], butcher: ['smoker'], cartographer: ['cartography_table'], cleric: ['brewing_stand'], farmer: ['composter'],
  fisherman: ['barrel'], fletcher: ['fletching_table'], leatherworker: ['cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron'],
  librarian: ['lectern'], mason: ['stonecutter'], shepherd: ['loom'], toolsmith: ['smithing_table'], weaponsmith: ['grindstone'],
};
export const PROFESSIONS = Object.keys(JOB_SITES);
export interface Poi { x: number; y: number; z: number; type: string; /** villagers holding a ticket */ owners: number[] }
const MAX_TICKETS: Record<string, number> = { home: 1, meeting: 32, beehive: 0, bee_nest: 0, nether_portal: 0, lodestone: 0, test_instance: 0, lightning_rod: 0 };
/** PoiTypeTags.VILLAGE: the job sites, beds and bells */
export const isVillagePoi = (t: string) => t === 'home' || t === 'meeting' || t in JOB_SITES;
const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
const ckey = (cx: number, cz: number) => cx * 65536 + cz;

export class Pois {
  /** the poi type of every block state ('' none) */
  private typeOf: string[];
  private byChunk = new Map<number, Map<string, Poi>>();
  /** tickets claimed before their chunk was indexed (villagers loaded first) */
  private pending = new Map<string, number[]>();
  constructor(blocks: Blocks, info: StateInfo, count: number) {
    this.typeOf = new Array(count).fill('');
    const job: Record<string, string> = {};
    for (const [p, list] of Object.entries(JOB_SITES)) for (const b of list) job[b] = p;
    for (let s = 0; s < count; s++) {
      const n = blocks.name(s);
      if (job[n]) this.typeOf[s] = job[n];
      else if (n === 'bell') this.typeOf[s] = 'meeting';
      // PoiTypes.BEEHIVE and BEE_NEST (the bee_home tag), and those that hold no tickets: portals, lodestones, test
      // instances and every lightning rod
      else if (n === 'beehive' || n === 'bee_nest' || n === 'nether_portal' || n === 'lodestone') this.typeOf[s] = n;
      else if (n === 'test_instance_block') this.typeOf[s] = 'test_instance';
      else if (n.endsWith('lightning_rod')) this.typeOf[s] = 'lightning_rod';
      else if (info.isA(n, 'BedBlock') && blocks.get(s, 'part') === 'head') this.typeOf[s] = 'home';
    }
  }
  type(state: number): string { return this.typeOf[state] ?? ''; }
  /** a chunk's blocks went live (or were loaded): its points of interest */
  scanChunk(cx: number, cz: number, blocks: Uint16Array, minY: number) {
    const m = new Map<string, Poi>(), t = this.typeOf;
    for (let i = 0; i < blocks.length; i++) {
      const ty = t[blocks[i]]; if (!ty) continue;
      const x = (cx << 4) + (i & 15), z = (cz << 4) + ((i >> 4) & 15), y = (i >> 8) + minY, k = key(x, y, z);
      m.set(k, { x, y, z, type: ty, owners: this.pending.get(k) ?? [] }); this.pending.delete(k);
    }
    this.byChunk.set(ckey(cx, cz), m);
  }
  dropChunk(cx: number, cz: number) {
    const m = this.byChunk.get(ckey(cx, cz)); if (!m) return;
    for (const [k, p] of m) if (p.owners.length) this.pending.set(k, p.owners);
    this.byChunk.delete(ckey(cx, cz));
  }
  /** a block changed: a point of interest appeared or went away */
  changed(x: number, y: number, z: number, state: number) {
    const m = this.byChunk.get(ckey(x >> 4, z >> 4)); if (!m) return;
    const ty = this.typeOf[state]; if (!ty && !m.size) return;
    const k = key(x, y, z), cur = m.get(k);
    if (cur && cur.type === ty) return;
    if (cur) m.delete(k);
    if (ty) m.set(k, { x, y, z, type: ty, owners: [] });
  }
  get(x: number, y: number, z: number): Poi | null { return this.byChunk.get(ckey(x >> 4, z >> 4))?.get(key(x, y, z)) ?? null; }
  free(p: Poi): boolean { return p.owners.length < (MAX_TICKETS[p.type] ?? 1); }
  /** PoiManager.take: a ticket for a villager */
  claim(p: Poi, owner: number) { if (!p.owners.includes(owner)) p.owners.push(owner); }
  release(x: number, y: number, z: number, owner: number) {
    const p = this.get(x, y, z), k = key(x, y, z);
    if (p) p.owners = p.owners.filter((o) => o !== owner);
    else { const l = this.pending.get(k); if (l) this.pending.set(k, l.filter((o) => o !== owner)); }
  }
  /** a ticket held from a save, before or after the chunk is indexed */
  restoreClaim(x: number, y: number, z: number, owner: number) {
    const p = this.get(x, y, z);
    if (p) this.claim(p, owner);
    else { const k = key(x, y, z), l = this.pending.get(k) ?? []; if (!l.includes(owner)) l.push(owner); this.pending.set(k, l); }
  }
  /** PoiManager.findClosestWithType: the point of these types nearest a block within a distance (between blocks) */
  closest(types: (t: string) => boolean, x: number, y: number, z: number, dist: number): Poi | null {
    let best: Poi | null = null, bd = Infinity;
    for (let cx = (x - dist) >> 4; cx <= (x + dist) >> 4; cx++) for (let cz = (z - dist) >> 4; cz <= (z + dist) >> 4; cz++) {
      const m = this.byChunk.get(ckey(cx, cz)); if (!m) continue;
      for (const p of m.values()) {
        if (!types(p.type)) continue;
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
        if (d <= dist * dist && d < bd) { bd = d; best = p; }
      }
    }
    return best;
  }
  /**
   * PoiManager.getInRange: the points of some types within a distance of a block, in the order the game comes to them: the
   * chunks a row at a time from the north-west, each by its sections from the bottom, and in a section as its set of
   * points keeps them (a HashSet of the positions' hash codes; points that share a bucket in the order they came)
   */
  inRange(types: (t: string) => boolean, x: number, y: number, z: number, radius: number): Poi[] {
    const out: Poi[] = [], cr = Math.floor(radius / 16) + 1, ccx = x >> 4, ccz = z >> 4, r2 = radius * radius;
    for (let cz = ccz - cr; cz <= ccz + cr; cz++) for (let cx = ccx - cr; cx <= ccx + cr; cx++) {
      const m = this.byChunk.get(ckey(cx, cz)); if (!m) continue;
      const sections = new Map<number, Poi[]>();
      for (const p of m.values()) { if (!types(p.type)) continue; const sy = p.y >> 4; let l = sections.get(sy); if (!l) sections.set(sy, (l = [])); l.push(p); }
      for (const sy of [...sections.keys()].sort((a, b) => a - b)) {
        const l = sections.get(sy)!; let cap = 16; while (l.length > cap * 0.75) cap *= 2;
        const bucket = (p: Poi) => { const h = (Math.imul((p.y + Math.imul(p.z, 31)) | 0, 31) + p.x) | 0; return (h ^ (h >>> 16)) & (cap - 1); };
        const order = l.map((p, i) => [bucket(p), i, p] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        for (const [, , p] of order) if (Math.abs(p.x - x) <= radius && Math.abs(p.z - z) <= radius && (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 <= r2) out.push(p);
      }
    }
    return out;
  }
  /** the points of some types within a distance, nearest first (PoiManager.findAllClosestFirstWithType) */
  near(types: (t: string) => boolean, x: number, y: number, z: number, dist: number, filter: (p: Poi) => boolean = () => true): Poi[] {
    const out: [Poi, number][] = [], d2 = dist * dist;
    for (let cx = (Math.floor(x) - dist) >> 4; cx <= (Math.floor(x) + dist) >> 4; cx++) for (let cz = (Math.floor(z) - dist) >> 4; cz <= (Math.floor(z) + dist) >> 4; cz++) {
      const m = this.byChunk.get(ckey(cx, cz)); if (!m) continue;
      for (const p of m.values()) {
        if (!types(p.type)) continue;
        const d = (p.x + 0.5 - x) ** 2 + (p.y + 0.5 - y) ** 2 + (p.z + 0.5 - z) ** 2;
        if (d <= d2 && filter(p)) out.push([p, d]);
      }
    }
    return out.sort((a, b) => a[1] - b[1]).map((q) => q[0]);
  }
}
