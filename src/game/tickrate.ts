// The game's tick rate (TickRateManager and ServerTickRateManager): how many ticks a second the world runs, whether it is
// frozen (only the players move, and what they ride), a number of ticks to step it on while frozen, and a sprint (ticks
// back to back, as fast as they can be run). The client keeps to its twenty ticks a second, or fewer when the world is
// slower (Minecraft.getTickTargetMillis). Also the times the ticks took (MinecraftServer.tickTimesNanos).

import { javaFixed } from './cmd/javanum';

const f = Math.fround;
/** MinecraftServer.TICK_STATS_SPAN */
const SAMPLES = 100;

export class TickRate {
  rate = 20; nanosPerTick = 50_000_000; frozen = false; stepTicks = 0;
  /** TickRateManager.runGameElements: this tick runs the world (not frozen, or a step) */
  runs = true;
  // the sprint (ServerTickRateManager)
  private remaining = 0; private scheduled = 0; private spent = 0; private prevFrozen = false;
  /** MinecraftServer.getCurrentSmoothedTickTime */
  smoothedMs = 0;
  /** the time each of the last hundred ticks took, in milliseconds */
  private times = new Float64Array(SAMPLES); private timeAt = 0; private sum = 0; private count = 0;
  /** what a finished sprint reports (sent by whoever runs the ticks) */
  onReport: ((ticksPerSecond: number, msPerTick: string) => void) | null = null;

  setRate(rate: number) { this.rate = Math.max(rate, 1); this.nanosPerTick = Math.trunc(1e9 / this.rate); }
  /** TickRateManager.millisecondsPerTick */
  msPerTick() { return f(f(this.nanosPerTick) / f(1e6)); }
  /** TickRateManager.tick: at the start of a tick of the world */
  tick(): boolean { this.runs = !this.frozen || this.stepTicks > 0; if (this.stepTicks > 0) this.stepTicks--; return this.runs; }
  isSprinting() { return this.scheduled > 0; }
  stepIfFrozen(ticks: number) { if (!this.frozen) return false; this.stepTicks = ticks; return true; }
  stopStepping() { if (this.stepTicks > 0) { this.stepTicks = 0; return true; } return false; }
  stopSprinting() { if (this.remaining > 0) { this.finishSprint(); return true; } return false; }
  /** requestGameToSprint: true when a sprint was already under way */
  sprint(ticks: number): boolean {
    const interrupted = this.remaining > 0;
    this.spent = 0; this.scheduled = ticks; this.remaining = ticks; this.prevFrozen = this.frozen; this.frozen = false;
    return interrupted;
  }
  /** finishTickSprint: how fast it went, then back to frozen if it was */
  private finishSprint() {
    const done = this.scheduled - this.remaining, ms = Math.max(1, this.spent * 1e6) / 1e6, tps = Math.trunc((1000 * done) / ms);
    const per = done === 0 ? this.msPerTick() : ms / done;
    this.scheduled = 0; this.spent = 0; this.remaining = 0; this.frozen = this.prevFrozen;
    this.onReport?.(tps, javaFixed(per, 2));
  }
  /** checkShouldSprintThisTick: one more tick of the sprint, or its end */
  sprintTick(): boolean {
    if (!this.runs) return false;
    if (this.remaining > 0) { this.remaining--; return true; }
    this.finishSprint(); return false;
  }
  /** endTickWork: a tick of the sprint took this long */
  sprintSpent(ms: number) { this.spent += ms; }
  /** a tick took this long */
  record(ms: number) {
    // (MinecraftServer.tickServer: smoothedTickTimeMillis)
    this.smoothedMs = f(f(this.smoothedMs * f(0.8)) + f(f(ms) * f(0.19999999)));
    this.sum += ms - this.times[this.timeAt]; this.times[this.timeAt] = ms; this.timeAt = (this.timeAt + 1) % SAMPLES; if (this.count < SAMPLES) this.count++;
  }
  /** MinecraftServer.getAverageTickTimeNanos: over the samples taken (a hundred at most) */
  averageNanos() { return Math.trunc((this.sum * 1e6) / Math.min(SAMPLES, Math.max(this.count, 1))); }
  /** getTickTimesNanos, sorted */
  sortedNanos(): number[] { return Array.from(this.times, (t) => t * 1e6).sort((a, b) => a - b); }
}
