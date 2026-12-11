// CommandStorage: the compounds /data keeps under ids of their own, saved with the world.
import { type Compound, compound, toJson, fromJson } from './tag';

export class CommandStorage {
  private map = new Map<string, Compound>();
  /** CommandStorage.get: the compound kept under the id (itself, changed in place), or a new empty one */
  get(id: string): Compound { return this.map.get(id) ?? compound(); }
  /** CommandStorage.set: an empty compound takes the id away */
  set(id: string, c: Compound) { if (c.v.size) this.map.set(id, c); else this.map.delete(id); }
  keys(): string[] { return [...this.map.keys()]; }
  save(): unknown { return [...this.map].map(([k, v]) => [k, toJson(v)]); }
  load(j: unknown) {
    this.map.clear();
    if (Array.isArray(j)) for (const e of j) if (Array.isArray(e) && typeof e[0] === 'string') { const t = fromJson(e[1]); if (t?.t === 'compound') this.map.set(e[0], t); }
  }
}
