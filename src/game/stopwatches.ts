// The world's stopwatches (Stopwatches, Stopwatch): real time since each was made or restarted, kept with the world as
// the milliseconds run so far, so that they stand still while the world is closed.
/** Stopwatches.currentTime (Util.getMillis) */
export const now = () => Math.floor(performance.now());
export interface Stopwatch { created: number; accumulated: number }
export class Stopwatches {
  map = new Map<string, Stopwatch>();
  /** Stopwatch.elapsedMilliseconds */
  elapsed(s: Stopwatch, at = now()) { return s.accumulated + (at - s.created); }
  /** what is saved: each stopwatch's time so far, in the order of its id (a TreeMap) */
  save(): Record<string, number> { const at = now(), out: Record<string, number> = {}; for (const k of [...this.map.keys()].sort()) out[k] = this.elapsed(this.map.get(k)!, at); return out; }
  load(d: unknown) {
    this.map.clear(); const at = now();
    if (d && typeof d === 'object') for (const [k, v] of Object.entries(d as Record<string, unknown>)) if (typeof v === 'number') this.map.set(k, { created: at, accumulated: v });
  }
}
