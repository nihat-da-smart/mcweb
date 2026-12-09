import { f, lerp3F, smoothstepF } from './num';
import type { RandomSource } from './random';
import type { Volume } from './density';
import { wasm, heapF32, NoiseExports } from './wasm/host';

const GX = new Int8Array([1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0]);
const GY = new Int8Array([1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1]);
const GZ = new Int8Array([0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1]);
const HALF_ROUND_OFF = 16777215.999999998; // Math.nextDown(1.6777216E7)
const wrap = (x: number) => (x >= -HALF_ROUND_OFF && x < HALF_ROUND_OFF ? x : x - Math.floor(x / 3.3554432e7 + 0.5) * 3.3554432e7);

export interface Noise {
  get(x: number, y: number, z: number): number;
  /** adds the noise over the volume to `buf`; with `fresh` whatever the buffer held is ignored (it starts from zero) */
  addToVolume(buf: Float32Array, vol: Volume, xzScale: number, yScale: number, amplitude: number, fresh?: boolean): void;
}

export class PerlinNoise implements Noise {
  p = new Uint8Array(256); ox: number; oy: number; oz: number;
  constructor(r: RandomSource) {
    this.ox = r.nextDouble() * 256; this.oy = r.nextDouble() * 256; this.oz = r.nextDouble() * 256;
    const p = this.p;
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) { const o = r.nextIntB(256 - i); const t = p[i]; p[i] = p[o + i]; p[o + i] = t; }
  }
  get(_x: number, _y: number, _z: number): number {
    const x = wrap(_x) + this.ox, y = wrap(_y) + this.oy, z = wrap(_z) + this.oz;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const ry = f(y - fy);
    return this.sampleAndLerp(fx, fy, fz, f(x - fx), ry, f(z - fz), ry);
  }
  protected sampleAndLerp(x: number, y: number, z: number, rx: number, ry: number, rz: number, ory: number): number {
    const p = this.p;
    const x0 = p[x & 255], x1 = p[(x + 1) & 255];
    const xy00 = p[(x0 + y) & 255], xy01 = p[(x0 + y + 1) & 255], xy10 = p[(x1 + y) & 255], xy11 = p[(x1 + y + 1) & 255];
    const rx1 = f(rx - 1), ry1 = f(ry - 1), rz1 = f(rz - 1);
    let h = p[(xy00 + z) & 255] & 15; const d000 = f(f(GX[h] * rx + GY[h] * ry) + GZ[h] * rz);
    h = p[(xy10 + z) & 255] & 15; const d100 = f(f(GX[h] * rx1 + GY[h] * ry) + GZ[h] * rz);
    h = p[(xy01 + z) & 255] & 15; const d010 = f(f(GX[h] * rx + GY[h] * ry1) + GZ[h] * rz);
    h = p[(xy11 + z) & 255] & 15; const d110 = f(f(GX[h] * rx1 + GY[h] * ry1) + GZ[h] * rz);
    h = p[(xy00 + z + 1) & 255] & 15; const d001 = f(f(GX[h] * rx + GY[h] * ry) + GZ[h] * rz1);
    h = p[(xy10 + z + 1) & 255] & 15; const d101 = f(f(GX[h] * rx1 + GY[h] * ry) + GZ[h] * rz1);
    h = p[(xy01 + z + 1) & 255] & 15; const d011 = f(f(GX[h] * rx + GY[h] * ry1) + GZ[h] * rz1);
    h = p[(xy11 + z + 1) & 255] & 15; const d111 = f(f(GX[h] * rx1 + GY[h] * ry1) + GZ[h] * rz1);
    return lerp3F(smoothstepF(rx), smoothstepF(ory), smoothstepF(rz), d000, d100, d010, d110, d001, d101, d011, d111);
  }
  /** fudge: 0 for plain perlin, else the smear scale (SmearedPerlinNoise) */
  protected fudge = 0;
  /** where this noise lives in the memory of the WebAssembly module: offsets, smear scale, permutation */
  private ptr = 0; private owner: NoiseExports | null = null;
  upload(w: NoiseExports): number {
    if (this.owner === w) return this.ptr;
    const ptr = w.alloc(288), dv = new DataView(w.memory.buffer);
    dv.setFloat64(ptr, this.ox, true); dv.setFloat64(ptr + 8, this.oy, true); dv.setFloat64(ptr + 16, this.oz, true); dv.setFloat64(ptr + 24, this.fudge, true);
    new Uint8Array(w.memory.buffer, ptr + 32, 256).set(this.p);
    this.owner = w; this.ptr = ptr;
    return ptr;
  }
  addToVolume(buf: Float32Array, vol: Volume, xzScale: number, yScale: number, amplitude: number, fresh = false): void {
    if (fresh) buf.fill(0);
    const p = this.p, fudge = this.fudge;
    let d000 = 0, d100 = 0, d010 = 0, d110 = 0, d001 = 0, d101 = 0, d011 = 0, d111 = 0;
    let g000 = 0, g100 = 0, g010 = 0, g110 = 0, g001 = 0, g101 = 0, g011 = 0, g111 = 0;
    let index = 0;
    const sx = vol.sizeX, sy = vol.sizeY, sz = vol.sizeZ;
    for (let iz = 0; iz < sz; iz++) {
      const z = wrap((vol.minZ + iz * vol.stepZ) * xzScale) + this.oz;
      const fz = Math.floor(z), rz = f(z - fz), rz1 = f(rz - 1), az = smoothstepF(rz);
      for (let ix = 0; ix < sx; ix++) {
        const x = wrap((vol.minX + ix * vol.stepX) * xzScale) + this.ox;
        const fx = Math.floor(x), rx = f(x - fx), rx1 = f(rx - 1);
        const x0 = p[fx & 255], x1 = p[(fx + 1) & 255];
        const ax = smoothstepF(rx);
        let lastFy = -2147483648;
        for (let iy = 0; iy < sy; iy++) {
          const origY = (vol.minY + iy * vol.stepY) * yScale;
          const y = wrap(origY) + this.oy;
          const fy = Math.floor(y);
          const relY = y - fy; // double
          const ay = smoothstepF(f(relY));
          if (lastFy !== fy) {
            const xy00 = p[(x0 + fy) & 255], xy01 = p[(x0 + fy + 1) & 255], xy10 = p[(x1 + fy) & 255], xy11 = p[(x1 + fy + 1) & 255];
            let h = p[(xy00 + fz) & 255] & 15; d000 = f(GX[h] * rx + GZ[h] * rz); g000 = GY[h];
            h = p[(xy10 + fz) & 255] & 15; d100 = f(GX[h] * rx1 + GZ[h] * rz); g100 = GY[h];
            h = p[(xy01 + fz) & 255] & 15; d010 = f(GX[h] * rx + GZ[h] * rz); g010 = GY[h];
            h = p[(xy11 + fz) & 255] & 15; d110 = f(GX[h] * rx1 + GZ[h] * rz); g110 = GY[h];
            h = p[(xy00 + fz + 1) & 255] & 15; d001 = f(GX[h] * rx + GZ[h] * rz1); g001 = GY[h];
            h = p[(xy10 + fz + 1) & 255] & 15; d101 = f(GX[h] * rx1 + GZ[h] * rz1); g101 = GY[h];
            h = p[(xy01 + fz + 1) & 255] & 15; d011 = f(GX[h] * rx + GZ[h] * rz1); g011 = GY[h];
            h = p[(xy11 + fz + 1) & 255] & 15; d111 = f(GX[h] * rx1 + GZ[h] * rz1); g111 = GY[h];
            lastFy = fy;
          }
          let ry: number;
          if (fudge === 0) ry = f(relY);
          else {
            const lim = origY >= 0 && origY < relY ? origY : relY;
            ry = f(relY - Math.floor(lim / fudge + 1.0000000116860974e-7) * fudge);
          }
          const ry1 = f(ry - 1);
          const v = lerp3F(ax, ay, az, f(d000 + g000 * ry), f(d100 + g100 * ry), f(d010 + g010 * ry1), f(d110 + g110 * ry1), f(d001 + g001 * ry), f(d101 + g101 * ry), f(d011 + g011 * ry1), f(d111 + g111 * ry1));
          buf[index] = buf[index] + f(amplitude * v);
          index++;
        }
      }
    }
  }
}

export class SmearedPerlinNoise extends PerlinNoise {
  constructor(r: RandomSource, private fudgeYScale: number) { super(r); this.fudge = fudgeYScale; }
  get(_x: number, _y: number, _z: number): number {
    const x = wrap(_x) + this.ox, y = wrap(_y) + this.oy, z = wrap(_z) + this.oz;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const relY = y - fy;
    const lim = _y >= 0 && _y < relY ? _y : relY;
    const fudged = f(relY - Math.floor(lim / this.fudgeYScale + 1.0000000116860974e-7) * this.fudgeYScale);
    return this.sampleAndLerp(fx, fy, fz, f(x - fx), fudged, f(z - fz), f(relY));
  }
}

export class NoiseStack implements Noise {
  constructor(public noises: PerlinNoise[], public freqs: number[], public amps: number[]) {}
  private ptr = 0; private owner: NoiseExports | null = null;
  /** the stack in the memory of the WebAssembly module (written on first use) */
  private handle(w: NoiseExports): number {
    if (this.owner === w) return this.ptr;
    const n = this.noises.length, each = this.noises.map((o) => o.upload(w));
    const list = w.alloc(n * 4), freqs = w.alloc(n * 8), amps = w.alloc(n * 4), ptr = w.alloc(16), dv = new DataView(w.memory.buffer);
    for (let i = 0; i < n; i++) { dv.setUint32(list + i * 4, each[i], true); dv.setFloat64(freqs + i * 8, this.freqs[i], true); dv.setFloat32(amps + i * 4, this.amps[i], true); }
    dv.setInt32(ptr, n, true); dv.setUint32(ptr + 4, list, true); dv.setUint32(ptr + 8, freqs, true); dv.setUint32(ptr + 12, amps, true);
    this.owner = w; this.ptr = ptr;
    return ptr;
  }
  get(x: number, y: number, z: number): number {
    const w = wasm; if (w) return w.stack_get(this.owner === w ? this.ptr : this.handle(w), x, y, z);
    let v = 0;
    for (let i = 0; i < this.noises.length; i++) { const fr = this.freqs[i]; v = f(v + f(this.amps[i] * this.noises[i].get(x * fr, y * fr, z * fr))); }
    return v;
  }
  addToVolume(buf: Float32Array, vol: Volume, xzScale: number, yScale: number, amplitude: number, fresh = false): void {
    const w = wasm;
    if (w) {
      // the volume is filled inside the module's memory and copied out
      const n = vol.size, stack = this.owner === w ? this.ptr : this.handle(w), at = w.reserve(n), heap = heapF32(w), o = at >> 2;
      if (!fresh) heap.set(n === buf.length ? buf : buf.subarray(0, n), o); else if (buf.length > n) buf.fill(0, n);
      w.stack_add(stack, at, fresh ? 1 : 0, vol.sizeX, vol.sizeY, vol.sizeZ, vol.minX, vol.minY, vol.minZ, vol.stepX, vol.stepY, vol.stepZ, xzScale, yScale, amplitude);
      buf.set(heap.subarray(o, o + n));
      return;
    }
    if (fresh) buf.fill(0);
    for (let i = 0; i < this.noises.length; i++) { const fr = this.freqs[i]; this.noises[i].addToVolume(buf, vol, xzScale * fr, yScale * fr, f(amplitude * this.amps[i])); }
  }
}

export interface NoiseParams { base_amplitude?: number; base_octave: number; octave_count?: number; normalize?: boolean | string; amplitude_modifiers?: number[]; }
const F_STD = 0.2702247831245211, F_THIRD = 0.3333333333333333, F_INPUT = 1.0181268882175227;
interface Oct { index: number; freq: number; amp: number; }
function buildOctaves(baseOctave: number, baseAmplitude: number, count: number, normalize: boolean, mods: number[]): Oct[] {
  let freq = Math.pow(2, baseOctave), amp = baseAmplitude;
  if (normalize) amp *= Math.pow(0.5, -(count - 1)) / (Math.pow(0.5, -count) - 1.0);
  const out: Oct[] = [];
  for (let i = 0; i < count; i++) {
    const m = mods.length ? mods[i] : 1;
    if (m !== 0) out.push({ index: baseOctave + i, freq, amp: amp * m });
    freq *= 2; amp *= 0.5;
  }
  return out;
}
function normalizationFactor(target: number, octs: Oct[]): number {
  let variance = 0;
  for (const o of octs) { const d = F_STD * Math.abs(o.amp); variance += d * d; }
  const dev = Math.sqrt(variance);
  if (dev === 0) return 0;
  return (target * F_THIRD) / (dev * Math.sqrt(2));
}
export class NormalNoiseDef {
  octs: Oct[]; factor: number; rangeMax: number;
  constructor(public p: NoiseParams) {
    const mods = p.amplitude_modifiers ?? [], count = p.octave_count ?? 1, base = p.base_amplitude ?? 1;
    const norm = p.normalize ?? true;
    this.octs = buildOctaves(p.base_octave, base, count, norm !== false, mods);
    let target = 0; for (const o of this.octs) target += Math.abs(o.amp);
    let nf = normalizationFactor(target, this.octs);
    if (norm === 'legacy' && nf !== 0) {
      let lo = 2147483647, hi = -2147483648;
      for (let i = 0; i < count; i++) if ((mods.length ? mods[i] : 1) !== 0) { lo = Math.min(lo, i); hi = Math.max(hi, i); }
      const parity = (base * 0.5 * F_THIRD) / (0.1 * (1.0 + 1.0 / (hi - lo + 1)));
      target *= parity / nf; nf = parity;
    }
    this.factor = nf; this.rangeMax = f(target * F_THIRD * 6.0);
  }
  create(random: RandomSource): NoiseStack {
    const first = random.forkPositional(), second = random.forkPositional();
    const ns: PerlinNoise[] = [], fr: number[] = [], am: number[] = [];
    for (const o of this.octs) {
      const seed = 'octave_' + o.index;
      const a = new PerlinNoise(first.fromHashOf(seed)), b = new PerlinNoise(second.fromHashOf(seed));
      const vf = f(this.factor * o.amp);
      ns.push(a); fr.push(o.freq); am.push(vf);
      ns.push(b); fr.push(o.freq * F_INPUT); am.push(vf);
    }
    return new NoiseStack(ns, fr, am);
  }
  /** NormalNoise.createForLegacyNetherBiome: two stacks made the old way (LegacyFbmInitializer) from one random */
  createForLegacyNetherBiome(random: RandomSource): NoiseStack {
    const p = this.p, count = p.octave_count ?? 1, amps = p.amplitude_modifiers?.length ? p.amplitude_modifiers : new Array<number>(count).fill(1);
    const vf = f(this.factor * (p.base_amplitude ?? 1));
    const ns: PerlinNoise[] = [], fr: number[] = [], am: number[] = [];
    for (const mul of [1, F_INPUT]) {
      const octaves = amps.length, zero = -p.base_octave, levels: (PerlinNoise | null)[] = new Array(octaves).fill(null);
      const zeroOctave = new PerlinNoise(random);
      if (zero >= 0 && zero < octaves && amps[zero] !== 0) levels[zero] = zeroOctave;
      for (let i = zero - 1; i >= 0; i--) {
        if (i < octaves && amps[i] !== 0) levels[i] = new PerlinNoise(random);
        else random.consumeCount(262);
      }
      if (zero < octaves - 1) throw new Error('Positive octaves are temporarily disabled');
      let factor = Math.pow(2.0, -zero), valueFactor = Math.pow(2.0, octaves - 1) / (Math.pow(2.0, octaves) - 1.0);
      for (let i = 0; i < octaves; i++) {
        const n = levels[i];
        if (n) { ns.push(n); fr.push(factor * mul); am.push(f(f(valueFactor * amps[i]) * vf)); }
        factor *= 2.0; valueFactor /= 2.0;
      }
    }
    return new NoiseStack(ns, fr, am);
  }
}

/** BlendedNoise.createFbm */
export function createSmearedFbm(random: RandomSource, firstOctave: number, smearScaleY: number, valueFactor: number): NoiseStack {
  const octaves = -firstOctave + 1; let factor = 1.0;
  valueFactor /= Math.pow(2.0, octaves) - 1.0;
  const ns: PerlinNoise[] = [], fr: number[] = [], am: number[] = [];
  for (let i = octaves - 1; i >= 0; i--) {
    ns.push(new SmearedPerlinNoise(random, smearScaleY * factor)); fr.push(factor); am.push(f(valueFactor));
    factor /= 2.0; valueFactor *= 2.0;
  }
  return new NoiseStack(ns, fr, am);
}
export function smearedFbmRangeMax(firstOctave: number, smearScaleY: number, valueFactor: number): number {
  const octaves = -firstOctave + 1; let factor = 1.0; valueFactor /= Math.pow(2.0, octaves) - 1.0;
  let max = 0;
  for (let i = octaves - 1; i >= 0; i--) {
    const r = f(Math.abs(smearScaleY * factor) + 2.0), a = f(valueFactor);
    max = f(max + f(Math.abs(f(r * a))));
    factor /= 2.0; valueFactor *= 2.0;
  }
  return max;
}
