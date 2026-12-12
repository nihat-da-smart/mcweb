// The flashes of the End's sky (EndFlashState): each 600 ticks of the End's clock bring one flash, somewhere in the sky
// and at some moment of the interval (seeded by the interval), lasting 100 to 380 ticks. The sky light swells with it and,
// 30 ticks after it starts, a sound comes from its direction.
import { LegacyRandom } from '../gen/random';

const f = Math.fround;

export class EndFlash {
  private seed = Number.NaN; private offset = 0; private duration = 0; private now = 0; private before = 0;
  /** where it is: EndFlashState.xAngle (-60 to 10 degrees) and yAngle (-180 to 180) */
  xAngle = 0; yAngle = 0;

  /** EndFlashState.tick with the clock's total ticks */
  tick(clock: number) {
    const s = Math.floor(clock / 600);
    if (s !== this.seed) {
      // (RandomSource.createThreadLocalInstance: a plain LCG seeded with the interval, its first float thrown away)
      const r = new LegacyRandom(BigInt(s)); r.nextFloat();
      this.offset = r.nextIntB(201);
      this.duration = r.nextIntB(Math.min(380, 600 - this.offset) - 100 + 1) + 100;
      this.xAngle = f(f(r.nextFloat() * 70) - 60);
      this.yAngle = f(f(r.nextFloat() * 360) - 180);
      this.seed = s;
    }
    this.before = this.now;
    const t = clock % 600;
    this.now = t >= this.offset && t <= this.offset + this.duration ? f(Math.sin(f(f(f(t - this.offset) * f(Math.PI)) / this.duration))) : 0;
  }
  /** EndFlashState.getIntensity */
  intensity(partial: number): number { return this.before + (this.now - this.before) * partial; }
  /** EndFlashState.flashStartedThisTick */
  started(): boolean { return this.now > 0 && this.before <= 0; }
}

/** Vec3.directionFromRotation: the way a rotation looks, as a vector */
export function directionFromRotation(xRot: number, yRot: number): [number, number, number] {
  const r = Math.PI / 180, yc = Math.cos(-yRot * r - Math.PI), ys = Math.sin(-yRot * r - Math.PI), xc = -Math.cos(-xRot * r), xs = Math.sin(-xRot * r);
  return [ys * xc, xs, yc * xc];
}
