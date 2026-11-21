// Biome climate helpers (Biome.getTemperature etc.) with the game's fixed-seed simplex noises.
import { f } from './num';
import { LegacyRandom, WorldgenRandom, RandomSource } from './random';

const GX = [1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0], GY = [1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1];
const SQRT3 = Math.sqrt(3.0), F2 = 0.5 * (SQRT3 - 1.0), G2 = (3.0 - SQRT3) / 6.0;
export class SimplexNoise {
  p = new Uint8Array(256); ox: number; oy: number; oz: number;
  constructor(r: RandomSource, discardOffset: boolean) {
    const s = discardOffset ? 0.0 : 256.0;
    this.ox = r.nextDouble() * s; this.oy = r.nextDouble() * s; this.oz = r.nextDouble() * s;
    for (let i = 0; i < 256; i++) this.p[i] = i;
    for (let i = 0; i < 256; i++) { const o = r.nextIntB(256 - i); const t = this.p[i]; this.p[i] = this.p[o + i]; this.p[o + i] = t; }
  }
  private corner(gi: number, x: number, y: number): number { let t = 0.5 - x * x - y * y - 0.0; if (t < 0.0) return 0.0; t *= t; return t * t * (GX[gi] * x + GY[gi] * y + 0.0); }
  get(_x: number, _y: number): number {
    const xin = _x + this.ox, yin = _y + this.oy, s = (xin + yin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1.0 + 2.0 * G2, y2 = y0 - 1.0 + 2.0 * G2;
    const ii = i & 255, jj = j & 255, p = this.p;
    const gi0 = p[(ii + p[jj]) & 255] % 12, gi1 = p[(ii + i1 + p[(jj + j1) & 255]) & 255] % 12, gi2 = p[(ii + 1 + p[(jj + 1) & 255]) & 255] % 12;
    return f(70.0 * (this.corner(gi0, x0, y0) + this.corner(gi1, x1, y1) + this.corner(gi2, x2, y2)));
  }
}
const TEMPERATURE = new SimplexNoise(new WorldgenRandom(new LegacyRandom(1234n)), true);
const frozenRandom = new WorldgenRandom(new LegacyRandom(3456n));
const FROZEN = [new SimplexNoise(frozenRandom, true), new SimplexNoise(frozenRandom, true), new SimplexNoise(frozenRandom, true)];
const FROZEN_F = [1.0, 0.5, 0.25], FROZEN_A = [f(0.14285715), f(0.2857143), f(0.5714286)];
export const BIOME_INFO = new SimplexNoise(new WorldgenRandom(new LegacyRandom(2345n)), true);
const frozenGet = (x: number, y: number) => { let v = 0; for (let i = 0; i < 3; i++) v = f(v + f(FROZEN_A[i] * FROZEN[i].get(x * FROZEN_F[i], y * FROZEN_F[i]))); return v; };

export interface BiomeClimate { temperature: number; frozen: boolean; }
const F005 = f(0.05), F02 = f(0.2);
export function biomeTemperature(b: BiomeClimate, x: number, y: number, z: number, seaLevel: number): number {
  let adj = f(b.temperature);
  if (b.frozen) {
    const large = f(frozenGet(x * 0.05, z * 0.05) * 7), edge = BIOME_INFO.get(x * 0.2, z * 0.2);
    if (large + edge < 0.3) { const small = BIOME_INFO.get(x * 0.09, z * 0.09); if (small < 0.8) adj = F02; }
  }
  const snow = seaLevel + 17;
  if (y > snow) { const v = f(TEMPERATURE.get(f(x / 8), f(z / 8)) * 8); return f(adj - f(f(f(f(v + y) - snow) * F005) / 40)); }
  return adj;
}
export const coldEnoughToSnow = (b: BiomeClimate, x: number, y: number, z: number, sea: number) => !(biomeTemperature(b, x, y, z, sea) >= f(0.15));
export const shouldMeltIceberg = (b: BiomeClimate, x: number, y: number, z: number, sea: number) => biomeTemperature(b, x, y, z, sea) > f(0.1);
