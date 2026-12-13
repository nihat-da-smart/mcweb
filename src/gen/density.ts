// Port of the 26.x density function engine (float32 semantics, volume and point sampling paths,
// cache cells, slice rewriting). Evaluation order matters for cache state, so it mirrors the game.
import { f, lerpF, lerp3F, clampF, floorMod, floorDiv, cosT, toInt } from './num';
import { Noise, NormalNoiseDef, NoiseParams, createSmearedFbm, smearedFbmRangeMax } from './noise';
import type { RandomSource } from './random';
import { SimplexNoise } from './biomeinfo';

// ---------------------------------------------------------------- volume + buffers
export class Volume {
  readonly size: number;
  constructor(public sizeX: number, public sizeY: number, public sizeZ: number, public minX: number, public minY: number, public minZ: number,
              public stepX = 1, public stepY = 1, public stepZ = 1) { this.size = sizeX * sizeY * sizeZ; }
  index(ix: number, iy: number, iz: number) { return iy + (ix + iz * this.sizeX) * this.sizeY; }
  blockX(i: number) { return this.minX + i * this.stepX; }
  blockY(i: number) { return this.minY + i * this.stepY; }
  blockZ(i: number) { return this.minZ + i * this.stepZ; }
  maxX() { return this.minX + this.sizeX * this.stepX - 1; }
  maxY() { return this.minY + this.sizeY * this.stepY - 1; }
  maxZ() { return this.minZ + this.sizeZ * this.stepZ - 1; }
  equals(o: Volume) {
    return this.sizeX === o.sizeX && this.sizeY === o.sizeY && this.sizeZ === o.sizeZ && this.minX === o.minX && this.minY === o.minY && this.minZ === o.minZ
      && this.stepX === o.stepX && this.stepY === o.stepY && this.stepZ === o.stepZ;
  }
  indexOfBlock(x: number, y: number, z: number): number {
    const rx = x - this.minX, ry = y - this.minY, rz = z - this.minZ;
    if (this.stepX === 1 && this.stepY === 1 && this.stepZ === 1) {
      if (rx >= 0 && ry >= 0 && rz >= 0 && rx < this.sizeX && ry < this.sizeY && rz < this.sizeZ) return this.index(rx, ry, rz);
    } else if (rx >= 0 && ry >= 0 && rz >= 0 && rx < this.sizeX * this.stepX && ry < this.sizeY * this.stepY && rz < this.sizeZ * this.stepZ
      && rx % this.stepX === 0 && ry % this.stepY === 0 && rz % this.stepZ === 0) {
      return this.index(rx / this.stepX, ry / this.stepY, rz / this.stepZ);
    }
    return -1;
  }
}

const pool = new Map<number, Float32Array[]>();
export function acquire(n: number): Float32Array { const l = pool.get(n); return l && l.length ? l.pop()! : new Float32Array(n); }
export function release(b: Float32Array) { let l = pool.get(b.length); if (!l) pool.set(b.length, (l = [])); if (l.length < 48) l.push(b); }

class CacheCell { volume: Volume | null = null; buffer: Float32Array | null = null; kx = 0; ky = 0; kz = 0; value = NaN; }

export class SamplerContext {
  cells: CacheCell[] | null;
  beardifier: Sampler | null = null;
  constructor(enableCaches: boolean) { this.cells = enableCaches ? [] : null; }
  private cell(id: number): CacheCell | null {
    const c = this.cells; if (!c) return null;
    while (c.length <= id) c.push(new CacheCell());
    return c[id];
  }
  sampleVolumeCached(id: number, input: Sampler, out: Float32Array, vol: Volume) {
    const cell = this.cell(id);
    if (!cell) { input.sampleVolume(this, out, vol); return; }
    if (cell.buffer === null || !vol.equals(cell.volume!)) {
      if (cell.buffer !== null) release(cell.buffer);
      cell.volume = vol; cell.buffer = acquire(vol.size);
      input.sampleVolume(this, cell.buffer, vol);
    }
    out.set(cell.buffer);
  }
  sampleValueCached(id: number, input: Sampler, x: number, y: number, z: number): number {
    const cell = this.cell(id);
    if (!cell) return input.sampleValue(this, x, y, z);
    if (cell.kx === x && cell.ky === y && cell.kz === z && cell.value === cell.value) return cell.value;
    if (cell.buffer !== null && cell.volume !== null) { const i = cell.volume.indexOfBlock(x, y, z); if (i !== -1) return cell.buffer[i]; }
    const v = input.sampleValue(this, x, y, z);
    cell.kx = x; cell.ky = y; cell.kz = z; cell.value = v;
    return v;
  }
  dispose() { if (this.cells) for (const c of this.cells) if (c.buffer) { release(c.buffer); c.buffer = null; } this.cells = this.cells ? [] : null; }
}
export const EMPTY_UNCACHED = new SamplerContext(false);

export interface Sampler {
  sampleValue(c: SamplerContext, x: number, y: number, z: number): number;
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume): void;
}

// ---------------------------------------------------------------- intervals
export class Interval {
  constructor(public min: number, public max: number) {}
  get nai() { return this.min !== this.min; }
  contains(v: number) { return v >= this.min && v <= this.max; }
}
const NaI = new Interval(NaN, NaN);
const INF = new Interval(-Infinity, Infinity);
const iv = (a: number, b: number) => new Interval(f(a), f(b));
const exact = (v: number) => iv(v, v);
function encaps(list: Interval[]): Interval {
  let lo = Infinity, hi = -Infinity;
  for (const i of list) if (!i.nai) { lo = Math.min(i.min, lo); hi = Math.max(i.max, hi); }
  return hi < lo ? NaI : iv(lo, hi);
}
function encapsF(a: number, b: number): Interval { const an = a !== a, bn = b !== b; return an && bn ? NaI : an ? exact(b) : bn ? exact(a) : iv(Math.min(a, b), Math.max(a, b)); }
const mulB = (a: number, b: number) => (a !== 0 && b !== 0 ? f(a * b) : 0);
const I = {
  add: (a: Interval, b: Interval) => { const lo = f(a.min + b.min), hi = f(a.max + b.max); return lo === lo && hi === hi ? iv(lo, hi) : NaI; },
  sub: (a: Interval, b: Interval) => { const lo = f(a.min - b.max), hi = f(a.max - b.min); return lo === lo && hi === hi ? iv(lo, hi) : NaI; },
  mul: (a: Interval, b: Interval) => {
    if (a.nai || b.nai) return NaI;
    const p = [mulB(a.min, b.min), mulB(a.min, b.max), mulB(a.max, b.min), mulB(a.max, b.max)];
    return iv(Math.min(...p), Math.max(...p));
  },
  recip: (a: Interval) => {
    if (a.nai || (a.min === 0 && a.max === 0)) return NaI;
    if (!a.contains(0)) return iv(f(1 / a.max), f(1 / a.min));
    if (a.max === 0) return iv(-Infinity, f(1 / a.min));
    return a.min === 0 ? iv(f(1 / a.max), Infinity) : INF;
  },
  div: (a: Interval, b: Interval) => I.mul(a, I.recip(b)),
  min: (a: Interval, b: Interval) => (a.nai || b.nai ? NaI : iv(Math.min(a.min, b.min), Math.min(a.max, b.max))),
  max: (a: Interval, b: Interval) => (a.nai || b.nai ? NaI : iv(Math.max(a.min, b.min), Math.max(a.max, b.max))),
  clamp: (a: Interval, lo: number, hi: number) => (a.nai ? NaI : a.min >= hi ? iv(hi, hi) : a.max <= lo ? iv(lo, lo) : iv(Math.max(a.min, lo), Math.min(a.max, hi))),
  abs: (a: Interval) => { if (a.nai) return NaI; const m = Math.max(Math.abs(a.min), Math.abs(a.max)); return a.contains(0) ? iv(0, m) : iv(Math.min(Math.abs(a.min), Math.abs(a.max)), m); },
  square: (a: Interval) => { if (a.nai) return NaI; const s0 = f(a.min * a.min), s1 = f(a.max * a.max), m = Math.max(s0, s1); return a.contains(0) ? iv(0, m) : iv(Math.min(s0, s1), m); },
  mono: (a: Interval, op: (v: number) => number) => { if (a.nai) return NaI; const x = op(a.min), y = op(a.max); return iv(Math.min(x, y), Math.max(x, y)); },
  lerpFF: (al: Interval, a: number, b: number): Interval => {
    if (al.nai || a !== a || b !== b) return NaI;
    if (Number.isFinite(a) && Number.isFinite(b)) return encapsF(f(a + mulB(al.min, f(b - a))), f(a + mulB(al.max, f(b - a))));
    if (a === b) return exact(a);
    const bound = (t: number) => { const p = mulB(f(1 - t), a), q = mulB(t, b); if (Number.isFinite(p) || Number.isFinite(q)) return f(p + q); if (t <= 0) return b > a ? -Infinity : Infinity; if (t >= 1) return b > a ? Infinity : -Infinity; return NaN; };
    const lo = bound(al.min), hi = bound(al.max); return lo === lo && hi === hi ? encapsF(lo, hi) : NaI;
  },
  lerp: (al: Interval, a: Interval, b: Interval) => (al.nai || a.nai || b.nai ? NaI : encaps([I.lerpFF(al, a.min, b.min), I.lerpFF(al, a.max, b.min), I.lerpFF(al, a.min, b.max), I.lerpFF(al, a.max, b.max)])),
};

// ---------------------------------------------------------------- compile context
export interface WorldgenData {
  density: Record<string, any>;
  noise: Record<string, NoiseParams>;
}
export interface CompileEnv { noise(name: string): Noise; noiseDef(name: string): NormalNoiseDef; randomFor(seedName: string): RandomSource; /** CompileContext.createEndIslandRandom */ endIslandRandom?(): RandomSource; /** CompileContext.verticalAnchors: the noise settings' bottom, height and sea level */ verticalAnchors?(): { minY: number; height: number; seaLevel: number }; }
type Rule = (fn: DF) => DF;

export abstract class DF {
  abstract key: string;
  abstract axes(): number;
  abstract range(): Interval;
  abstract rewrite(rule: Rule): DF;
  abstract compile(c: CompileEnv): Sampler;
}

// ---------------------------------------------------------------- samplers: basics
class ConstS implements Sampler {
  constructor(public v: number) {}
  sampleValue() { return this.v; }
  sampleVolume(_c: SamplerContext, out: Float32Array) { out.fill(this.v); }
}
class NoiseS implements Sampler {
  constructor(public noise: Noise, public xz: number, public ys: number) {}
  sampleValue(_c: SamplerContext, x: number, y: number, z: number) { return this.noise.get(x * this.xz, y * this.ys, z * this.xz); }
  sampleVolume(_c: SamplerContext, out: Float32Array, vol: Volume) { this.noise.addToVolume(out, vol, this.xz, this.ys, 1, true); }
}
class ShiftedXzS implements Sampler {
  constructor(public sx: Sampler, public sz: Sampler, public noise: Noise, public xz: number, public ys: number) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const nx = x * this.xz + this.sx.sampleValue(c, x, y, z), ny = y * this.ys, nz = z * this.xz + this.sz.sampleValue(c, x, y, z);
    return this.noise.get(nx, ny, nz);
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.sx.sampleVolume(c, out, vol);
    const zb = acquire(vol.size);
    this.sz.sampleVolume(c, zb, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) { const bz = vol.blockZ(z) * this.xz;
      for (let x = 0; x < vol.sizeX; x++) { const bx = vol.blockX(x) * this.xz;
        for (let y = 0; y < vol.sizeY; y++) { out[i] = this.noise.get(bx + out[i], vol.blockY(y) * this.ys, bz + zb[i]); i++; } } }
    release(zb);
  }
}
class ShiftedXyzS implements Sampler {
  constructor(public sx: Sampler, public sy: Sampler, public sz: Sampler, public noise: Noise, public xz: number, public ys: number) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const nx = x * this.xz + this.sx.sampleValue(c, x, y, z), ny = y * this.ys + this.sy.sampleValue(c, x, y, z), nz = z * this.xz + this.sz.sampleValue(c, x, y, z);
    return this.noise.get(nx, ny, nz);
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.sx.sampleVolume(c, out, vol);
    const yb = acquire(vol.size); this.sy.sampleVolume(c, yb, vol);
    const zb = acquire(vol.size); this.sz.sampleVolume(c, zb, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) { const bz = vol.blockZ(z) * this.xz;
      for (let x = 0; x < vol.sizeX; x++) { const bx = vol.blockX(x) * this.xz;
        for (let y = 0; y < vol.sizeY; y++) { out[i] = this.noise.get(bx + out[i], vol.blockY(y) * this.ys + yb[i], bz + zb[i]); i++; } } }
    release(zb); release(yb);
  }
}
class ShiftBS implements Sampler {
  constructor(public noise: Noise) {}
  sampleValue(_c: SamplerContext, x: number, _y: number, z: number) { return f(this.noise.get(z * 0.25, x * 0.25, 0.0) * 4); }
  sampleVolume(_c: SamplerContext, out: Float32Array, vol: Volume) {
    const tv = new Volume(vol.sizeZ, vol.sizeX, 1, vol.minZ, vol.minX, 0, vol.stepZ, vol.stepX, 1);
    const tb = acquire(tv.size);
    this.noise.addToVolume(tb, tv, 0.25, 0.25, 4, true);
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) { const v = tb[tv.index(z, x, 0)], o = vol.index(x, 0, z); out.fill(v, o, o + vol.sizeY); }
    release(tb);
  }
}
class GradientS implements Sampler {
  private factor: number; private lo: number; private hi: number; private range: number;
  constructor(public axis: number, public tiling: string, public from: number, to: number, public fromValue: number, toValue: number) {
    this.range = to - from; this.factor = f(f(toValue - fromValue) / this.range); this.lo = Math.min(from, to); this.hi = Math.max(from, to);
  }
  compute(coord: number): number {
    if (this.tiling === 'clamp_to_edge') { const rel = Math.min(Math.max(coord, this.lo), this.hi) - this.from; return f(this.fromValue + f(rel * this.factor)); }
    const rel = coord - this.from;
    if (this.tiling === 'repeat') return f(this.fromValue + f(floorMod(rel, this.range) * this.factor));
    const tile = Math.floor(rel / this.range), local = rel - tile * this.range;
    return (tile & 1) === 0 ? f(this.fromValue + f(local * this.factor)) : f(this.fromValue + f((this.range - local) * this.factor));
  }
  sampleValue(_c: SamplerContext, x: number, y: number, z: number) { return this.compute(this.axis === 0 ? x : this.axis === 1 ? y : z); }
  sampleVolume(_c: SamplerContext, out: Float32Array, vol: Volume) {
    if (this.axis === 0) { for (let x = 0; x < vol.sizeX; x++) { const v = this.compute(vol.blockX(x)); for (let z = 0; z < vol.sizeZ; z++) { const o = vol.index(x, 0, z); out.fill(v, o, o + vol.sizeY); } } }
    else if (this.axis === 1) { for (let y = 0; y < vol.sizeY; y++) { const v = this.compute(vol.blockY(y)); for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) out[vol.index(x, y, z)] = v; } }
    else { for (let z = 0; z < vol.sizeZ; z++) { const v = this.compute(vol.blockZ(z)); const o = vol.index(0, 0, z); out.fill(v, o, o + vol.sizeX * vol.sizeY); } }
  }
}

// ---------------------------------------------------------------- samplers: binary
type B2 = (a: number, b: number) => number;
class Bin2S implements Sampler {
  constructor(public l: Sampler, public r: Sampler, public op: string, public bound: number) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const a = this.l.sampleValue(c, x, y, z);
    switch (this.op) {
      case 'add': return f(a + this.r.sampleValue(c, x, y, z));
      case 'sub': return f(a - this.r.sampleValue(c, x, y, z));
      case 'mul': return a === 0 ? 0 : f(a * this.r.sampleValue(c, x, y, z));
      case 'div': return a === 0 ? 0 : f(a / this.r.sampleValue(c, x, y, z));
      case 'min': return a <= this.bound ? a : Math.min(a, this.r.sampleValue(c, x, y, z));
      default: return a >= this.bound ? a : Math.max(a, this.r.sampleValue(c, x, y, z));
    }
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.l.sampleVolume(c, out, vol);
    const rb = acquire(vol.size); this.r.sampleVolume(c, rb, vol);
    const n = out.length;
    switch (this.op) {
      case 'add': for (let i = 0; i < n; i++) out[i] = out[i] + rb[i]; break;
      case 'sub': for (let i = 0; i < n; i++) out[i] = out[i] + -rb[i]; break;
      case 'mul': for (let i = 0; i < n; i++) out[i] = out[i] * rb[i]; break;
      case 'div': for (let i = 0; i < n; i++) out[i] = out[i] / rb[i]; break;
      case 'min': for (let i = 0; i < n; i++) { const v = rb[i]; if (v < out[i]) out[i] = v; } break;
      default: for (let i = 0; i < n; i++) { const v = rb[i]; if (v > out[i]) out[i] = v; }
    }
    release(rb);
  }
}
class Const1S implements Sampler {
  constructor(public s: Sampler, public k: number, public op: string) {}
  private ap(v: number): number {
    switch (this.op) {
      case 'add': return f(v + this.k);
      case 'mul': return f(v * this.k);
      case 'rsub': return f(this.k - v);
      case 'rdiv': return f(this.k / v);
      case 'min': return Math.min(v, this.k);
      default: return Math.max(v, this.k);
    }
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.ap(this.s.sampleValue(c, x, y, z)); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.s.sampleVolume(c, out, vol);
    const n = out.length, k = this.k;
    switch (this.op) {
      case 'add': for (let i = 0; i < n; i++) out[i] = out[i] + k; break;
      case 'mul': for (let i = 0; i < n; i++) out[i] = out[i] * k; break;
      case 'rsub': for (let i = 0; i < n; i++) out[i] = k - out[i]; break;
      case 'rdiv': for (let i = 0; i < n; i++) out[i] = k / out[i]; break;
      case 'min': for (let i = 0; i < n; i++) if (k < out[i]) out[i] = k; break;
      default: for (let i = 0; i < n; i++) if (k > out[i]) out[i] = k;
    }
  }
}
// ---------------------------------------------------------------- samplers: unary & friends
const UNARY: Record<string, (v: number) => number> = {
  abs: Math.abs, square: (v) => f(v * v), cube: (v) => f(f(v * v) * v), sqrt: (v) => f(Math.sqrt(v)),
  half_negative: (v) => (v > 0 ? v : f(v * 0.5)), quarter_negative: (v) => (v > 0 ? v : f(v * 0.25)),
  reciprocal: (v) => f(1 / v), negate: (v) => -v,
  squeeze: (v) => { const c = clampF(v, -1, 1); return f(f(c / 2) - f(f(f(c * c) * c) / 24)); },
  log: (v) => f(Math.log(v)), sign: (v) => Math.sign(v),
};
class MapS implements Sampler {
  /** `op` names the function where a loop written out for it exists (the same arithmetic, without a call per value) */
  constructor(public s: Sampler, public fn: (v: number) => number, public op = '', public lo = 0, public hi = 0) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.fn(this.s.sampleValue(c, x, y, z)); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.s.sampleVolume(c, out, vol);
    const n = out.length;
    switch (this.op) {
      case 'abs': for (let i = 0; i < n; i++) out[i] = Math.abs(out[i]); break;
      case 'square': for (let i = 0; i < n; i++) { const v = out[i]; out[i] = v * v; } break;
      case 'cube': for (let i = 0; i < n; i++) { const v = out[i]; out[i] = f(v * v) * v; } break;
      case 'half_negative': for (let i = 0; i < n; i++) { const v = out[i]; if (!(v > 0)) out[i] = v * 0.5; } break;
      case 'quarter_negative': for (let i = 0; i < n; i++) { const v = out[i]; if (!(v > 0)) out[i] = v * 0.25; } break;
      case 'negate': for (let i = 0; i < n; i++) out[i] = -out[i]; break;
      case 'squeeze': for (let i = 0; i < n; i++) { const v = out[i], k = v < -1 ? -1 : Math.min(v, 1); out[i] = f(k / 2) - f(f(f(k * k) * k) / 24); } break;
      case 'clamp': { const lo = this.lo, hi = this.hi; for (let i = 0; i < n; i++) { const v = out[i]; out[i] = v < lo ? lo : Math.min(v, hi); } break; }
      default: { const fn = this.fn; for (let i = 0; i < n; i++) out[i] = fn(out[i]); }
    }
  }
}
class RangeChoiceS implements Sampler {
  constructor(public input: Sampler, public lo: number, public hi: number, public inR: Sampler, public outR: Sampler) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const v = this.input.sampleValue(c, x, y, z);
    return v >= this.lo && v < this.hi ? this.inR.sampleValue(c, x, y, z) : this.outR.sampleValue(c, x, y, z);
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.inR.sampleVolume(c, out, vol);
    const ib = acquire(vol.size); this.input.sampleVolume(c, ib, vol);
    const ob = acquire(vol.size); this.outR.sampleVolume(c, ob, vol);
    for (let i = 0; i < out.length; i++) { const v = ib[i]; if (!(v >= this.lo) || !(v < this.hi)) out[i] = ob[i]; }
    release(ob); release(ib);
  }
}
class IntervalSelectS implements Sampler {
  constructor(public input: Sampler, public th: number[], public ss: Sampler[]) {}
  private sel(v: number) { for (let i = 0; i < this.th.length; i++) if (v < this.th[i]) return i; return this.ss.length - 1; }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.ss[this.sel(this.input.sampleValue(c, x, y, z))].sampleValue(c, x, y, z); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.input.sampleVolume(c, out, vol);
    if (this.th.length === 1) {
      const a = acquire(vol.size); this.ss[0].sampleVolume(c, a, vol);
      const b = acquire(vol.size); this.ss[this.ss.length - 1].sampleVolume(c, b, vol);
      const t = this.th[0];
      for (let i = 0; i < out.length; i++) out[i] = out[i] < t ? a[i] : b[i];
      release(b); release(a); return;
    }
    const bufs = this.ss.map((s) => { const b = acquire(vol.size); s.sampleVolume(c, b, vol); return b; });
    for (let i = 0; i < out.length; i++) out[i] = bufs[this.sel(out[i])][i];
    for (const b of bufs) release(b);
  }
}
class LerpS implements Sampler {
  // first/second may be constants (kind: 0 both samplers, 1 const first, 2 const second)
  constructor(public alpha: Sampler, public first: Sampler, public second: Sampler, public kind: number, public k: number) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const a = this.alpha.sampleValue(c, x, y, z);
    if (this.kind === 1) return a === 0 ? this.k : a === 1 ? this.second.sampleValue(c, x, y, z) : lerpF(a, this.k, this.second.sampleValue(c, x, y, z));
    if (this.kind === 2) return a === 0 ? this.first.sampleValue(c, x, y, z) : a === 1 ? this.k : lerpF(a, this.first.sampleValue(c, x, y, z), this.k);
    if (a === 0) return this.first.sampleValue(c, x, y, z);
    return a === 1 ? this.second.sampleValue(c, x, y, z) : lerpF(a, this.first.sampleValue(c, x, y, z), this.second.sampleValue(c, x, y, z));
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    this.alpha.sampleVolume(c, out, vol);
    const n = out.length;
    if (this.kind === 1) {
      const sb = acquire(vol.size); this.second.sampleVolume(c, sb, vol); const k = this.k;
      for (let i = 0; i < n; i++) { const a = out[i]; out[i] = a === 0 ? k : a === 1 ? sb[i] : lerpF(a, k, sb[i]); }
      release(sb);
    } else if (this.kind === 2) {
      const fb = acquire(vol.size); this.first.sampleVolume(c, fb, vol); const k = this.k;
      for (let i = 0; i < n; i++) { const a = out[i]; out[i] = a === 0 ? fb[i] : a === 1 ? k : lerpF(a, fb[i], k); }
      release(fb);
    } else {
      const fb = acquire(vol.size); this.first.sampleVolume(c, fb, vol);
      const sb = acquire(vol.size); this.second.sampleVolume(c, sb, vol);
      for (let i = 0; i < n; i++) { const a = out[i]; out[i] = a === 0 ? fb[i] : a === 1 ? sb[i] : lerpF(a, fb[i], sb[i]); }
      release(sb); release(fb);
    }
  }
}
// ---------------------------------------------------------------- spline
interface SplineNode { coord: number; loc: Float32Array; der: Float32Array; vals: (SplineNode | number)[]; }
class SplineS implements Sampler {
  constructor(public root: SplineNode | number, public coords: Sampler[]) {}
  private ctx!: SamplerContext; private px = 0; private py = 0; private pz = 0; private vals: Float32Array = new Float32Array(0);
  private bufs: (Float32Array | null)[] = []; private vol!: Volume; private idx = 0; private pointMode = true;
  private coordValue(i: number): number {
    if (this.pointMode) { let v = this.vals[i]; if (v === v) return v; v = this.coords[i].sampleValue(this.ctx, this.px, this.py, this.pz); this.vals[i] = v; return v; }
    let b = this.bufs[i];
    if (!b) { b = acquire(this.vol.size); this.coords[i].sampleVolume(this.ctx, b, this.vol); this.bufs[i] = b; }
    return b[this.idx];
  }
  private ev(s: SplineNode | number): number {
    if (typeof s === 'number') return s;
    const x = this.coordValue(s.coord), loc = s.loc, n = loc.length;
    // CubicSpline.Multipoint.sample (26.4): NaN stays NaN, the ends extend linearly, else the first location above x
    if (x !== x) return NaN;
    const last = n - 1;
    if (x <= loc[0]) { const v = this.ev(s.vals[0]), d = s.der[0]; return d === 0 ? v : f(v + f(d * f(x - loc[0]))); }
    if (x >= loc[last]) { const v = this.ev(s.vals[last]), d = s.der[last]; return d === 0 ? v : f(v + f(d * f(x - loc[last]))); }
    let i2 = 1;
    while (i2 < n - 1 && !(x < loc[i2])) i2++;
    const start = i2 - 1;
    const x1 = loc[start], x2 = loc[start + 1], dx = f(x2 - x1), t = f(f(x - x1) / dx);
    const d1 = s.der[start], d2 = s.der[start + 1];
    const y1 = this.ev(s.vals[start]), y2 = this.ev(s.vals[start + 1]), dy = f(y2 - y1);
    const a = f(f(d1 * dx) - dy), b = f(f(-d2 * dx) + dy);
    return f(lerpF(t, y1, y2) + f(f(t * f(1 - t)) * lerpF(t, a, b)));
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    // re-entrancy safe: save state
    const sv = this.vals, sm = this.pointMode, sc = this.ctx, sx = this.px, sy = this.py, sz = this.pz;
    this.vals = new Float32Array(this.coords.length).fill(NaN); this.pointMode = true; this.ctx = c; this.px = x; this.py = y; this.pz = z;
    const r = this.ev(this.root);
    this.vals = sv; this.pointMode = sm; this.ctx = sc; this.px = sx; this.py = sy; this.pz = sz;
    return r;
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    const sb = this.bufs, sm = this.pointMode, sc = this.ctx, svol = this.vol, si = this.idx;
    this.bufs = new Array(this.coords.length).fill(null); this.pointMode = false; this.ctx = c; this.vol = vol;
    for (let i = 0; i < out.length; i++) { this.idx = i; out[i] = this.ev(this.root); }
    for (const b of this.bufs) if (b) release(b);
    this.bufs = sb; this.pointMode = sm; this.ctx = sc; this.vol = svol; this.idx = si;
  }
}
// ---------------------------------------------------------------- structure samplers
class FindTopS implements Sampler {
  constructor(public density: Sampler, public upper: Sampler, public lower: number, public cellH: number) {}
  private find(c: SamplerContext, x: number, z: number, ub: number): number {
    const top = Math.floor(f(ub / this.cellH)) * this.cellH;
    if (top <= this.lower) return this.lower;
    for (let y = top; y >= this.lower; y -= this.cellH) if (this.density.sampleValue(c, x, y, z) > 0) return y;
    return this.lower;
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.find(c, x, z, this.upper.sampleValue(c, x, y, z)); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    if (vol.sizeY !== 1) throw new Error('Cannot sample with sizeY=' + vol.sizeY);
    this.upper.sampleVolume(c, out, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) { const bz = vol.blockZ(z); for (let x = 0; x < vol.sizeX; x++) { out[i] = this.find(c, vol.blockX(x), bz, out[i]); i++; } }
  }
}
// ---------------------------------------------------------------- samplers: upscale (26.4 UpscaleFunction, Upscaler, PolymorphicUpscaler)
// modes: nearest_neighbor, interpolate_linear, interpolate_cosine, interpolate_cubic, b_spline_cubic
const UP_MODES = ['nearest_neighbor', 'interpolate_linear', 'interpolate_cosine', 'interpolate_cubic', 'b_spline_cubic'];
const UP_BEFORE = [0, 0, 0, 1, 1], UP_AFTER = [0, 1, 1, 2, 2], UP_EXACT = [true, true, true, true, false];
const upCount = (m: number) => UP_BEFORE[m] + 1 + UP_AFTER[m];
/** Upscaler.Coefficients.compute (float arithmetic; Ease.inOutSine reads Mth.cos) */
function upCoefficients(m: number, a: number): Float32Array {
  if (m === 0) return Float32Array.of(1);
  if (m === 2) a = f(f(-f(cosT(f(f(Math.PI) * a)) - 1)) / 2);
  if (m === 1 || m === 2) return Float32Array.of(f(1 - a), a);
  const sq = f(a * a), cu = f(sq * a);
  if (m === 3) return Float32Array.of(f(f(f(-0.5 * cu) + sq) - f(0.5 * a)), f(f(f(1.5 * cu) - f(2.5 * sq)) + 1), f(f(f(-1.5 * cu) + f(2 * sq)) + f(0.5 * a)), f(f(0.5 * cu) - f(0.5 * sq)));
  const b = f(1 - a), bc = f(f(b * b) * b);
  return Float32Array.of(f(bc / 6), f(f(f(f(3 * cu) - f(6 * sq)) + 4) / 6), f(f(f(f(f(-3 * cu) + f(3 * sq)) + f(3 * a)) + 1) / 6), f(cu / 6));
}
const upMultiply = (c: Float32Array, s: Float32Array | number[], i: number, st: number): number =>
  c.length === 1 ? s[i] : c.length === 2 ? f(f(c[0] * s[i]) + f(c[1] * s[i + st])) : f(f(f(f(c[0] * s[i]) + f(c[1] * s[i + st])) + f(c[2] * s[i + 2 * st])) + f(c[3] * s[i + 3 * st]));
const upTable = (cell: number, m: number) => Array.from({ length: cell }, (_v, i) => upCoefficients(m, f(i / cell)));
/** Upscaler.AxisPlan */
interface AxisPlan { mode: number; exact: boolean; count: number; minBlock: number; step: number; cells: number; minOut: number; cell: number; }
/** UpscaleFunction.Axis.planUpsample: how an output axis maps onto cells, or null when the steps do not line up */
function planUpsample(mode: number, cellSize: number, outMin: number, outSize: number, outStep: number): AxisPlan | null {
  if (outSize === 1) outStep = cellSize;
  const outMax = outMin + (outSize - 1) * outStep;
  const minAligned = outMin % cellSize === 0, maxAligned = outMax % cellSize === 0, divides = outStep % cellSize === 0;
  if (divides && minAligned && UP_EXACT[mode]) return { mode: 0, exact: true, count: outSize, minBlock: outMin, step: outStep, cells: outSize, minOut: 0, cell: 1 };
  if (cellSize % outStep !== 0) return null;
  const minCell = floorDiv(outMin, cellSize), maxCell = floorDiv(outMax, cellSize);
  const minSample = minCell - UP_BEFORE[mode], maxSample = maxCell + Math.max(UP_AFTER[mode] - (UP_EXACT[mode] && maxAligned ? 1 : 0), 0);
  const rel = minCell * cellSize - outMin;
  let minOut: number, cellOut: number;
  if (outStep !== 1 && outSize !== 1) { if (rel % outStep !== 0) return null; minOut = rel / outStep; cellOut = cellSize / outStep; }
  else { minOut = rel; cellOut = cellSize; }
  return { mode, exact: false, count: maxSample - minSample + 1, minBlock: minSample * cellSize, step: cellSize, cells: maxCell - minCell + 1, minOut, cell: cellOut };
}
/** PolymorphicUpscaler: the coefficient tables of one combination of modes and (output) cell sizes */
class Upscaler {
  cx: Float32Array[]; cy: Float32Array[]; cz: Float32Array[];
  nx: number; ny: number; nz: number; strideX: number; strideZ: number; invY: number; invZ: number;
  constructor(public mx: number, public my: number, public mz: number, public sx: number, public sy: number, public sz: number) {
    this.nx = upCount(mx); this.ny = upCount(my); this.nz = upCount(mz);
    this.strideZ = this.ny; this.strideX = this.nz * this.ny;
    this.invY = f(1 / sy); this.invZ = f(1 / sz);
    this.cx = upTable(sx, mx); this.cy = upTable(sy, my); this.cz = upTable(sz, mz);
  }
  /** doUpscale: cell samples (cellVol) to the output volume, cell by cell (samples kept in the game's x, z, y order) */
  upscale(px: AxisPlan, py: AxisPlan, pz: AxisPlan, out: Float32Array, vol: Volume, cells: Float32Array, cellVol: Volume) {
    const samples = new Float32Array(this.nx * this.ny * this.nz), scrX = new Float32Array(this.strideX), scrZ = new Float32Array(this.strideZ);
    const sX = this.strideX, sZ = this.strideZ;
    for (let cz = 0; cz < pz.cells; cz++) {
      const outZ = pz.minOut + cz * this.sz;
      for (let cx = 0; cx < px.cells; cx++) {
        const outX = px.minOut + cx * this.sx;
        for (let ox = 0; ox < this.nx; ox++) {
          const sxi = Math.min(cx + ox, cellVol.sizeX - 1);
          for (let oz = 0; oz < this.nz; oz++) {
            const szi = Math.min(cz + oz, cellVol.sizeZ - 1);
            for (let oy = 0; oy < this.ny; oy++) samples[ox * sX + oy + oz * sZ] = cells[cellVol.index(sxi, Math.min(oy, cellVol.sizeY - 1), szi)];
          }
        }
        this.fillCell(out, vol, outX, py.minOut, outZ, samples, scrX, scrZ);
        for (let cy = 1; cy < py.cells; cy++) {
          const outY = py.minOut + cy * this.sy, newOff = this.ny - 1, newY = Math.min(cy + newOff, cellVol.sizeY - 1);
          for (let ox = 0; ox < this.nx; ox++) {
            const sxi = Math.min(cx + ox, cellVol.sizeX - 1);
            for (let oz = 0; oz < this.nz; oz++) {
              const szi = Math.min(cz + oz, cellVol.sizeZ - 1), col = ox * sX + oz * sZ;
              for (let oy = 1; oy < this.ny; oy++) samples[col + oy - 1] = samples[col + oy];
              samples[col + newOff] = cells[cellVol.index(sxi, newY, szi)];
            }
          }
          this.fillCell(out, vol, outX, outY, outZ, samples, scrX, scrZ);
        }
      }
    }
  }
  private fillCell(out: Float32Array, vol: Volume, cox: number, coy: number, coz: number, samples: Float32Array, scrX: Float32Array, scrZ: Float32Array) {
    const x0 = this.sx === 1 ? 0 : Math.max(0, -cox), y0 = this.sy === 1 ? 0 : Math.max(0, -coy), z0 = this.sz === 1 ? 0 : Math.max(0, -coz);
    const x1 = this.sx === 1 ? 0 : Math.min(this.sx, vol.sizeX - cox) - 1, y1 = this.sy === 1 ? 0 : Math.min(this.sy, vol.sizeY - coy) - 1, z1 = this.sz === 1 ? 0 : Math.min(this.sz, vol.sizeZ - coz) - 1;
    for (let x = x0; x <= x1; x++) {
      const c = this.cx[x];
      for (let i = 0; i < this.strideX; i++) scrX[i] = upMultiply(c, samples, i, this.strideX);
      // fillCellZy
      if (this.mz === 1 && this.my === 0) {
        const v0 = scrX[0], step = f(f(scrX[1] - v0) * this.invZ);
        for (let z = z0; z <= z1; z++) { scrZ[0] = f(v0 + f(step * z)); this.fillCellY(out, scrZ, y0, y1, vol.index(cox + x, coy + y0, coz + z)); }
      } else {
        for (let z = z0; z <= z1; z++) {
          const cz = this.cz[z];
          for (let i = 0; i < this.strideZ; i++) scrZ[i] = upMultiply(cz, scrX, i, this.strideZ);
          this.fillCellY(out, scrZ, y0, y1, vol.index(cox + x, coy + y0, coz + z));
        }
      }
    }
  }
  private fillCellY(out: Float32Array, s: Float32Array, y0: number, y1: number, oi: number) {
    if (this.my === 0) { const v = s[0]; for (let y = y0; y <= y1; y++) out[oi++] = v; }
    else if (this.my === 1) { const v0 = s[0], step = f(f(s[1] - v0) * this.invY); for (let y = y0; y <= y1; y++) out[oi++] = f(v0 + f(step * y)); }
    else for (let y = y0; y <= y1; y++) out[oi++] = upMultiply(this.cy[y], s, 0, 1);
  }
  /** upscaleValue: one value from the samples of its cell (buffer in the game's x, z, y order) */
  value(xi: number, yi: number, zi: number, buf: Float32Array): number {
    const cx = this.cx[xi], sx = new Float32Array(this.strideX);
    for (let i = 0; i < this.strideX; i++) sx[i] = upMultiply(cx, buf, i, this.strideX);
    const cz = this.cz[zi], sz = new Float32Array(this.strideZ);
    for (let i = 0; i < this.strideZ; i++) sz[i] = upMultiply(cz, sx, i, this.strideZ);
    return upMultiply(this.cy[yi], sz, 0, 1);
  }
}
/** Upscaler.Cache: one upscaler per combination */
const upscalers = new Map<string, Upscaler>();
function upscalerFor(mx: number, my: number, mz: number, sx: number, sy: number, sz: number): Upscaler {
  const k = `${mx},${my},${mz},${sx},${sy},${sz}`;
  let u = upscalers.get(k); if (!u) { u = new Upscaler(mx, my, mz, sx, sy, sz); upscalers.set(k, u); }
  return u;
}
/** UpscaleFunction.Sampler */
class UpscaleS implements Sampler {
  private value: Upscaler;
  constructor(public input: Sampler, public mx: number, public cx: number, public my: number, public cy: number, public mz: number, public cz: number) { this.value = upscalerFor(mx, my, mz, cx, cy, cz); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    const px = planUpsample(this.mx, this.cx, vol.minX, vol.sizeX, vol.stepX), py = planUpsample(this.my, this.cy, vol.minY, vol.sizeY, vol.stepY), pz = planUpsample(this.mz, this.cz, vol.minZ, vol.sizeZ, vol.stepZ);
    if (px && py && pz) { this.sampleAndUpscale(c, out, vol, px, py, pz); return; }
    // sampleAndUpscaleFallback: every block of the span, then the wanted ones
    const bv = new Volume((vol.sizeX - 1) * vol.stepX + 1, (vol.sizeY - 1) * vol.stepY + 1, (vol.sizeZ - 1) * vol.stepZ + 1, vol.minX, vol.minY, vol.minZ, 1, 1, 1);
    const bb = acquire(bv.size);
    this.sampleAndUpscale(c, bb, bv, planUpsample(this.mx, this.cx, bv.minX, bv.sizeX, 1)!, planUpsample(this.my, this.cy, bv.minY, bv.sizeY, 1)!, planUpsample(this.mz, this.cz, bv.minZ, bv.sizeZ, 1)!);
    for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++) out[vol.index(x, y, z)] = bb[bv.index(x * vol.stepX, y * vol.stepY, z * vol.stepZ)];
    release(bb);
  }
  private sampleAndUpscale(c: SamplerContext, out: Float32Array, vol: Volume, px: AxisPlan, py: AxisPlan, pz: AxisPlan) {
    if (px.exact && py.exact && pz.exact) { this.input.sampleVolume(c, out, vol); return; }
    const cv = new Volume(px.count, py.count, pz.count, px.minBlock, py.minBlock, pz.minBlock, px.step, py.step, pz.step), cb = acquire(cv.size);
    this.input.sampleVolume(c, cb, cv);
    upscalerFor(px.mode, py.mode, pz.mode, px.cell, py.cell, pz.cell).upscale(px, py, pz, out, vol, cb, cv);
    release(cb);
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const xi = floorMod(x, this.cx), yi = floorMod(y, this.cy), zi = floorMod(z, this.cz);
    if (xi === 0 && UP_EXACT[this.mx] && yi === 0 && UP_EXACT[this.my] && zi === 0 && UP_EXACT[this.mz]) return this.input.sampleValue(c, x, y, z);
    const nx = upCount(this.mx), ny = upCount(this.my), nz = upCount(this.mz);
    const vol = new Volume(nx, ny, nz, x - xi - UP_BEFORE[this.mx] * this.cx, y - yi - UP_BEFORE[this.my] * this.cy, z - zi - UP_BEFORE[this.mz] * this.cz, this.cx, this.cy, this.cz);
    const b = acquire(vol.size);
    this.input.sampleVolume(c, b, vol);
    // (into the game's buffer order: x, then z, then y)
    const g = new Float32Array(vol.size);
    for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) for (let iy = 0; iy < ny; iy++) g[iy + (iz + ix * nz) * ny] = b[vol.index(ix, iy, iz)];
    release(b);
    return this.value.value(xi, yi, zi, g);
  }
}
/** UpscaleFunction.NearestNeighborSampler */
class NearestS implements Sampler {
  constructor(public input: Sampler, public cx: number, public cy: number, public cz: number) {}
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    const fits = (vol.sizeX === 1 || vol.stepX % this.cx === 0) && (vol.sizeY === 1 || vol.stepY % this.cy === 0) && (vol.sizeZ === 1 || vol.stepZ % this.cz === 0)
      && floorMod(vol.minX, this.cx) === 0 && floorMod(vol.minY, this.cy) === 0 && floorMod(vol.minZ, this.cz) === 0;
    if (fits) { this.input.sampleVolume(c, out, vol); return; }
    const mcx = floorDiv(vol.minX, this.cx), mcy = floorDiv(vol.minY, this.cy), mcz = floorDiv(vol.minZ, this.cz);
    const xX = floorDiv(vol.minX + (vol.sizeX - 1) * vol.stepX, this.cx), xY = floorDiv(vol.minY + (vol.sizeY - 1) * vol.stepY, this.cy), xZ = floorDiv(vol.minZ + (vol.sizeZ - 1) * vol.stepZ, this.cz);
    const cv = new Volume(xX - mcx + 1, xY - mcy + 1, xZ - mcz + 1, mcx * this.cx, mcy * this.cy, mcz * this.cz, this.cx, this.cy, this.cz), cb = acquire(cv.size);
    this.input.sampleVolume(c, cb, cv);
    for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++)
      out[vol.index(x, y, z)] = cb[cv.index(floorDiv(vol.blockX(x), this.cx) - mcx, floorDiv(vol.blockY(y), this.cy) - mcy, floorDiv(vol.blockZ(z), this.cz) - mcz)];
    release(cb);
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.input.sampleValue(c, floorDiv(x, this.cx) * this.cx, floorDiv(y, this.cy) * this.cy, floorDiv(z, this.cz) * this.cz); }
}
// ---------------------------------------------------------------- samplers: domain warp (26.4 DomainWarpFunction)
/** DomainWarpFunction.shouldSampleNaively */
function warpNaive(vol: Volume, sx: number, sy: number, sz: number): boolean {
  const n = sx * sy * sz;
  if (n > 9.223372036854776e18) return false;
  return n > 2147483647 || n > vol.size * 16;
}
class WarpConstS implements Sampler {
  constructor(public input: Sampler, public ox: number, public oy: number, public oz: number) {}
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) { this.input.sampleVolume(c, out, new Volume(vol.sizeX, vol.sizeY, vol.sizeZ, vol.minX + this.ox, vol.minY + this.oy, vol.minZ + this.oz, vol.stepX, vol.stepY, vol.stepZ)); }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return this.input.sampleValue(c, x + this.ox, y + this.oy, z + this.oz); }
}
class WarpS implements Sampler {
  /** `oy` null: the input does not depend on y (FlatXzSampler: it is read at y 0) */
  constructor(public input: Sampler, public ox: Sampler, public oy: Sampler | null, public oz: Sampler) {}
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    const n = vol.size, xs = new Int32Array(n), ys = new Int32Array(n), zs = new Int32Array(n);
    let mnX = 2147483647, mnY = 2147483647, mnZ = 2147483647, mxX = -2147483648, mxY = -2147483648, mxZ = -2147483648;
    this.ox.sampleVolume(c, out, vol);
    for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++) { const i = vol.index(x, y, z), v = (vol.blockX(x) + toInt(out[i])) | 0; xs[i] = v; mnX = Math.min(v, mnX); mxX = Math.max(v, mxX); }
    if (this.oy) {
      this.oy.sampleVolume(c, out, vol);
      for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++) { const i = vol.index(x, y, z), v = (vol.blockY(y) + toInt(out[i])) | 0; ys[i] = v; mnY = Math.min(v, mnY); mxY = Math.max(v, mxY); }
    } else { mnY = 0; mxY = 0; }
    this.oz.sampleVolume(c, out, vol);
    for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++) { const i = vol.index(x, y, z), v = (vol.blockZ(z) + toInt(out[i])) | 0; zs[i] = v; mnZ = Math.min(v, mnZ); mxZ = Math.max(v, mxZ); }
    if (warpNaive(vol, mxX - mnX + 1, mxY - mnY + 1, mxZ - mnZ + 1)) { for (let i = 0; i < n; i++) out[i] = this.input.sampleValue(c, xs[i], ys[i], zs[i]); return; }
    const iv2 = new Volume(mxX - mnX + 1, mxY - mnY + 1, mxZ - mnZ + 1, mnX, mnY, mnZ), ib = acquire(iv2.size);
    this.input.sampleVolume(c, ib, iv2);
    for (let i = 0; i < n; i++) out[i] = ib[iv2.index(xs[i] - mnX, ys[i] - mnY, zs[i] - mnZ)];
    release(ib);
  }
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    const dx = toInt(this.ox.sampleValue(c, x, y, z)), dy = this.oy ? toInt(this.oy.sampleValue(c, x, y, z)) : 0, dz = toInt(this.oz.sampleValue(c, x, y, z));
    return this.oy ? this.input.sampleValue(c, x + dx, y + dy, z + dz) : this.input.sampleValue(c, x + dx, 0, z + dz);
  }
}
class SliceS implements Sampler {
  // mode: 0 x, 1 y, 2 z, 3 xz
  constructor(public input: Sampler, public mode: number, public a: number, public b: number) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) {
    switch (this.mode) { case 0: return this.input.sampleValue(c, this.a, y, z); case 1: return this.input.sampleValue(c, x, this.a, z); case 2: return this.input.sampleValue(c, x, y, this.a); default: return this.input.sampleValue(c, this.a, y, this.b); }
  }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) {
    const m = this.mode;
    if (m === 0) {
      if (vol.sizeX === 1 && vol.minX === this.a) { this.input.sampleVolume(c, out, vol); return; }
      const iv2 = new Volume(1, vol.sizeY, vol.sizeZ, this.a, vol.minY, vol.minZ, vol.stepX, vol.stepY, vol.stepZ), ib = acquire(iv2.size);
      this.input.sampleVolume(c, ib, iv2);
      let i = 0; for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = ib[iv2.index(0, y, z)];
      release(ib);
    } else if (m === 1) {
      if (vol.sizeY === 1 && vol.minY === this.a) { this.input.sampleVolume(c, out, vol); return; }
      const iv2 = new Volume(vol.sizeX, 1, vol.sizeZ, vol.minX, this.a, vol.minZ, vol.stepX, vol.stepY, vol.stepZ), ib = acquire(iv2.size);
      this.input.sampleVolume(c, ib, iv2);
      for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) { const v = ib[iv2.index(x, 0, z)], o = vol.index(x, 0, z); out.fill(v, o, o + vol.sizeY); }
      release(ib);
    } else if (m === 2) {
      if (vol.sizeZ === 1 && vol.minZ === this.a) { this.input.sampleVolume(c, out, vol); return; }
      const iv2 = new Volume(vol.sizeX, vol.sizeY, 1, vol.minX, vol.minY, this.a, vol.stepX, vol.stepY, vol.stepZ), ib = acquire(iv2.size);
      this.input.sampleVolume(c, ib, iv2);
      let i = 0; for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = ib[iv2.index(x, y, 0)];
      release(ib);
    } else {
      if (vol.sizeX === 1 && vol.sizeZ === 1 && vol.minX === this.a && vol.minZ === this.b) { this.input.sampleVolume(c, out, vol); return; }
      const iv2 = new Volume(1, vol.sizeY, 1, this.a, vol.minY, this.b, vol.stepX, vol.stepY, vol.stepZ), ib = acquire(iv2.size);
      this.input.sampleVolume(c, ib, iv2);
      for (let y = 0; y < vol.sizeY; y++) { const v = ib[iv2.index(0, y, 0)]; let i = vol.index(0, y, 0); for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) { out[i] = v; i += vol.sizeY; } }
      release(ib);
    }
  }
}
class CachingS implements Sampler {
  constructor(public id: number, public input: Sampler) {}
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return c.sampleValueCached(this.id, this.input, x, y, z); }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) { c.sampleVolumeCached(this.id, this.input, out, vol); }
}
class BeardS implements Sampler {
  sampleValue(c: SamplerContext, x: number, y: number, z: number) { return c.beardifier ? c.beardifier.sampleValue(c, x, y, z) : 0; }
  sampleVolume(c: SamplerContext, out: Float32Array, vol: Volume) { if (c.beardifier) c.beardifier.sampleVolume(c, out, vol); else out.fill(0); }
}

// ---------------------------------------------------------------- function nodes
class Const extends DF {
  key: string;
  constructor(public v: number) { super(); this.v = f(v); this.key = 'c' + this.v; }
  axes() { return 0; } range() { return exact(this.v); } rewrite() { return this; }
  compile() { return new ConstS(this.v); }
}
const isZero = (d: DF) => d instanceof Const && d.v === 0;
class Simple extends DF {
  key: string;
  constructor(public id: string) { super(); this.key = id; }
  axes() { return this.id === 'beardifier' ? 7 : 5; }
  range() { return this.id === 'blend_alpha' ? iv(0, 1) : INF; }
  rewrite() { return this; }
  compile(): Sampler { return this.id === 'blend_alpha' ? new ConstS(1) : this.id === 'blend_offset' ? new ConstS(0) : new BeardS(); }
}
class NoiseFn extends DF {
  key: string;
  constructor(public noise: string, public xz: number, public ys: number, public sx: DF, public sy: DF, public sz: DF, private env: () => CompileEnv) {
    super(); this.key = `noise(${noise},${xz},${ys},${sx.key},${sy.key},${sz.key})`;
  }
  axes() { let a = 7; if (this.ys === 0) a &= ~2; if (this.xz === 0) a &= ~5; return a | this.sx.axes() | this.sy.axes() | this.sz.axes(); }
  range() { const m = this.env().noiseDef(this.noise).rangeMax; return iv(-m, m); }
  rewrite(rule: Rule) { const a = rule(this.sx), b = rule(this.sy), c = rule(this.sz); return a === this.sx && b === this.sy && c === this.sz ? this : new NoiseFn(this.noise, this.xz, this.ys, a, b, c, this.env); }
  compile(c: CompileEnv): Sampler {
    const n = c.noise(this.noise);
    if (isZero(this.sx) && isZero(this.sy) && isZero(this.sz)) return new NoiseS(n, this.xz, this.ys);
    const sx = this.sx.compile(c), sz = this.sz.compile(c);
    if (isZero(this.sy)) return new ShiftedXzS(sx, sz, n, this.xz, this.ys);
    return new ShiftedXyzS(sx, this.sy.compile(c), sz, n, this.xz, this.ys);
  }
}
class ShiftFn extends DF {
  key: string;
  constructor(public kind: string, public noise: string, private env: () => CompileEnv) { super(); this.key = `${kind}(${noise})`; }
  axes() { return this.kind === 'shift' ? 7 : 5; }
  range() { const m = this.env().noiseDef(this.noise).rangeMax; return I.mul(iv(-m, m), exact(4)); }
  rewrite() { return this; }
  compile(c: CompileEnv): Sampler {
    const n = c.noise(this.noise);
    if (this.kind === 'shift_a') return new Const1S(new NoiseS(n, 0.25, 0.0), 4, 'mul');
    if (this.kind === 'shift') return new Const1S(new NoiseS(n, 0.25, 0.25), 4, 'mul');
    return new ShiftBS(n);
  }
}
const AXIS: Record<string, number> = { x: 0, y: 1, z: 2 };
/** GradientFunction.Coordinate: a plain number, or a vertical anchor (26.4; y only) */
type GradCoord = number | Record<string, number>;
function resolveCoord(v: GradCoord, c: CompileEnv): number {
  if (typeof v === 'number') return v;
  const va = c.verticalAnchors?.() ?? { minY: -64, height: 384, seaLevel: 63 };
  if ('absolute' in v) return v.absolute;
  if ('above_bottom' in v) return va.minY + v.above_bottom;
  if ('below_top' in v) return va.minY + va.height - 1 - v.below_top;
  return va.seaLevel + (v.relative_to_sea_level ?? 0);
}
class Gradient extends DF {
  key: string;
  constructor(public axis: string, public tiling: string, public from: GradCoord, public to: GradCoord, public fv: number, public tv: number) {
    super(); this.fv = f(fv); this.tv = f(tv); this.key = `grad(${axis},${tiling},${JSON.stringify(from)},${JSON.stringify(to)},${this.fv},${this.tv})`;
  }
  axes() { return 1 << AXIS[this.axis]; }
  range() { return encapsF(this.fv, this.tv); }
  rewrite() { return this; }
  compile(c: CompileEnv) {
    const from = resolveCoord(this.from, c); let to = resolveCoord(this.to, c);
    if (from === to) to = from + 1;
    return new GradientS(AXIS[this.axis], this.tiling, from, to, this.fv, this.tv);
  }
}
class Binary extends DF {
  key: string;
  constructor(public type: string, public l: DF, public r: DF) { super(); this.key = `${type}(${l.key},${r.key})`; }
  axes() { return this.l.axes() | this.r.axes(); }
  range() { const a = this.l.range(), b = this.r.range(); return (I as any)[this.type](a, b) as Interval; }
  rewrite(rule: Rule) { const a = rule(this.l), b = rule(this.r); return a === this.l && b === this.r ? this : new Binary(this.type, a, b); }
  compile(c: CompileEnv): Sampler {
    const l = this.l.compile(c), r = this.r.compile(c), L = this.l, R = this.r;
    switch (this.type) {
      case 'add': if (L instanceof Const) return new Const1S(r, L.v, 'add'); if (R instanceof Const) return new Const1S(l, R.v, 'add'); return new Bin2S(l, r, 'add', 0);
      case 'sub': if (L instanceof Const) return new Const1S(r, L.v, 'rsub'); if (R instanceof Const) return new Const1S(l, -R.v, 'add'); return new Bin2S(l, r, 'sub', 0);
      case 'mul': if (L instanceof Const) return new Const1S(r, L.v, 'mul'); if (R instanceof Const) return new Const1S(l, R.v, 'mul'); return new Bin2S(l, r, 'mul', 0);
      case 'div': if (L instanceof Const) return new Const1S(r, L.v, 'rdiv'); if (R instanceof Const) return new Const1S(l, f(1 / R.v), 'mul'); return new Bin2S(l, r, 'div', 0);
      case 'min': {
        const lr = L.range(), rr = R.range();
        if (lr.max < rr.min) return l; if (rr.max < lr.min) return r;
        if (L instanceof Const) return new Const1S(r, L.v, 'min'); if (R instanceof Const) return new Const1S(l, R.v, 'min');
        return new Bin2S(l, r, 'min', rr.min);
      }
      default: {
        const lr = L.range(), rr = R.range();
        if (lr.min > rr.max) return l; if (rr.min > lr.max) return r;
        if (L instanceof Const) return new Const1S(r, L.v, 'max'); if (R instanceof Const) return new Const1S(l, R.v, 'max');
        return new Bin2S(l, r, 'max', rr.max);
      }
    }
  }
}
class Unary extends DF {
  key: string;
  constructor(public type: string, public input: DF) { super(); this.key = `${type}(${input.key})`; }
  axes() { return this.input.axes(); }
  range(): Interval {
    const r = this.input.range();
    switch (this.type) {
      case 'abs': return I.abs(r); case 'square': return I.square(r); case 'reciprocal': return I.recip(r); case 'negate': return I.sub(exact(0), r);
      case 'sqrt': return I.mono(I.max(r, exact(0)), UNARY.sqrt); case 'log': return r.max < 0 ? NaI : I.mono(I.max(r, exact(0)), UNARY.log);
      case 'sign': return r.nai ? NaI : iv(Math.sign(r.min), Math.sign(r.max));
      default: return I.mono(r, UNARY[this.type]);
    }
  }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Unary(this.type, a); }
  compile(c: CompileEnv) { return new MapS(this.input.compile(c), UNARY[this.type], this.type); }
}
class Clamp extends DF {
  key: string;
  constructor(public input: DF, public lo: number, public hi: number) { super(); this.lo = f(lo); this.hi = f(hi); this.key = `clamp(${input.key},${this.lo},${this.hi})`; }
  axes() { return this.input.axes(); } range() { return I.clamp(this.input.range(), this.lo, this.hi); }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Clamp(a, this.lo, this.hi); }
  compile(c: CompileEnv) { const lo = this.lo, hi = this.hi; return new MapS(this.input.compile(c), (v) => clampF(v, lo, hi), 'clamp', lo, hi); }
}
class RangeChoice extends DF {
  key: string;
  constructor(public input: DF, public lo: number, public hi: number, public inR: DF, public outR: DF) { super(); this.lo = f(lo); this.hi = f(hi); this.key = `rc(${input.key},${this.lo},${this.hi},${inR.key},${outR.key})`; }
  axes() { return this.input.axes() | this.inR.axes() | this.outR.axes(); }
  range() { return encaps([this.inR.range(), this.outR.range()]); }
  rewrite(rule: Rule) { const a = rule(this.input), b = rule(this.inR), c = rule(this.outR); return a === this.input && b === this.inR && c === this.outR ? this : new RangeChoice(a, this.lo, this.hi, b, c); }
  compile(c: CompileEnv): Sampler {
    const input = this.input.compile(c);
    if (this.inR instanceof Const && this.outR instanceof Const) { const lo = this.lo, hi = this.hi, a = this.inR.v, b = this.outR.v; return new MapS(input, (v) => (v >= lo && v < hi ? a : b)); }
    return new RangeChoiceS(input, this.lo, this.hi, this.inR.compile(c), this.outR.compile(c));
  }
}
class IntervalSelect extends DF {
  key: string;
  constructor(public input: DF, public th: number[], public fns: DF[]) { super(); this.th = th.map(f); this.key = `is(${input.key},[${this.th}],[${fns.map((x) => x.key)}])`; }
  axes() { let a = this.input.axes(); for (const x of this.fns) a |= x.axes(); return a; }
  range() { return encaps(this.fns.map((x) => x.range())); }
  rewrite(rule: Rule) { const a = rule(this.input); let ch = false; const fns = this.fns.map((x) => { const n = rule(x); if (n !== x) ch = true; return n; }); return a === this.input && !ch ? this : new IntervalSelect(a, this.th, fns); }
  compile(c: CompileEnv): Sampler {
    const input = this.input.compile(c);
    if (this.th.length === 1) { const below = this.fns[0].compile(c), above = this.fns[this.fns.length - 1].compile(c); return new IntervalSelectS(input, this.th, [below, above]); }
    return new IntervalSelectS(input, this.th, this.fns.map((x) => x.compile(c)));
  }
}
class Lerp extends DF {
  key: string;
  constructor(public alpha: DF, public first: DF, public second: DF) { super(); this.key = `lerp(${alpha.key},${first.key},${second.key})`; }
  axes() { return this.alpha.axes() | this.first.axes() | this.second.axes(); }
  range() { return I.lerp(this.alpha.range(), this.first.range(), this.second.range()); }
  rewrite(rule: Rule) { const a = rule(this.alpha), b = rule(this.first), c = rule(this.second); return a === this.alpha && b === this.first && c === this.second ? this : new Lerp(a, b, c); }
  compile(c: CompileEnv): Sampler {
    const a = this.alpha.compile(c), fs = this.first.compile(c), ss = this.second.compile(c);
    if (this.first instanceof Const) return new LerpS(a, fs, ss, 1, this.first.v);
    if (this.second instanceof Const) return new LerpS(a, fs, ss, 2, this.second.v);
    return new LerpS(a, fs, ss, 0, 0);
  }
}
interface SplineDef { coord: DF; loc: number[]; der: number[]; vals: (SplineDef | number)[]; }
const splineKey = (s: SplineDef | number): string => (typeof s === 'number' ? '' + s : `sp(${s.coord.key},[${s.loc}],[${s.der}],[${s.vals.map(splineKey)}])`);
function mapSpline(s: SplineDef | number, fn: (d: DF) => DF, changed: { v: boolean }): SplineDef | number {
  if (typeof s === 'number') return s;
  const c = fn(s.coord); if (c !== s.coord) changed.v = true;
  return { coord: c, loc: s.loc, der: s.der, vals: s.vals.map((v) => mapSpline(v, fn, changed)) };
}
function splineRange(s: SplineDef | number): Interval {
  if (typeof s === 'number') return exact(s);
  const last = s.loc.length - 1; let lo = Infinity, hi = -Infinity;
  const inR = s.coord.range(); if (inR.nai) return inR;
  const ext = (inp: number, v: number, i: number) => (s.der[i] === 0 ? v : f(v + f(s.der[i] * f(inp - s.loc[i]))));
  const vr = s.vals.map(splineRange);
  if (inR.min < s.loc[0]) { const a = ext(inR.min, vr[0].min, 0), b = ext(inR.min, vr[0].max, 0); lo = Math.min(lo, Math.min(a, b)); hi = Math.max(hi, Math.max(a, b)); }
  if (inR.max > s.loc[last]) { const a = ext(inR.max, vr[last].min, last), b = ext(inR.max, vr[last].max, last); lo = Math.min(lo, Math.min(a, b)); hi = Math.max(hi, Math.max(a, b)); }
  for (const r of vr) { lo = Math.min(lo, r.min); hi = Math.max(hi, r.max); }
  for (let i = 0; i < last; i++) {
    const xd = f(s.loc[i + 1] - s.loc[i]), r1 = vr[i], r2 = vr[i + 1], d1 = s.der[i], d2 = s.der[i + 1];
    if (d1 !== 0 || d2 !== 0) {
      const p1 = f(d1 * xd), p2 = f(d2 * xd);
      const minA = f(f(p1 - r2.max) + r1.min), maxA = f(f(p1 - r2.min) + r1.max), minB = f(f(-p2 + r2.min) - r1.max), maxB = f(f(-p2 + r2.max) - r1.min);
      lo = Math.min(lo, f(Math.min(r1.min, r2.min) + f(0.25 * Math.min(minA, minB)))); hi = Math.max(hi, f(Math.max(r1.max, r2.max) + f(0.25 * Math.max(maxA, maxB))));
    }
  }
  return iv(lo, hi);
}
class Spline extends DF {
  key: string;
  constructor(public s: SplineDef | number) { super(); this.key = splineKey(s); }
  axes() { let a = 0; const w = (s: SplineDef | number) => { if (typeof s !== 'number') { a |= s.coord.axes(); s.vals.forEach(w); } }; w(this.s); return a; }
  range() { return splineRange(this.s); }
  rewrite(rule: Rule) { const ch = { v: false }; const n = mapSpline(this.s, rule, ch); return ch.v ? new Spline(n) : this; }
  compile(c: CompileEnv): Sampler {
    const index = new Map<string, number>(); const coords: Sampler[] = [];
    const conv = (s: SplineDef | number): SplineNode | number => {
      if (typeof s === 'number') return f(s);
      let i = index.get(s.coord.key);
      if (i === undefined) { i = coords.length; index.set(s.coord.key, i); coords.push(s.coord.compile(c)); }
      return { coord: i, loc: Float32Array.from(s.loc), der: Float32Array.from(s.der), vals: s.vals.map(conv) };
    };
    return new SplineS(conv(this.s), coords);
  }
}
class FindTop extends DF {
  key: string;
  constructor(public density: DF, public upper: DF, public lower: number, public cellH: number) { super(); this.key = `fts(${density.key},${upper.key},${lower},${cellH})`; }
  axes() { return (this.density.axes() | this.upper.axes()) & ~2; }
  range() { return iv(this.lower, Math.max(this.lower, this.upper.range().max)); }
  rewrite(rule: Rule) { const a = rule(this.density), b = rule(this.upper); return a === this.density && b === this.upper ? this : new FindTop(a, b, this.lower, this.cellH); }
  compile(c: CompileEnv) { return new SliceS(new FindTopS(this.density.compile(c), this.upper.compile(c), this.lower, this.cellH), 1, 0, 0); }
}
class Wrap extends DF { // blend_density (no blending support): passthrough with its own identity
  key: string;
  constructor(public input: DF) { super(); this.key = `bd(${input.key})`; }
  axes() { return this.input.axes(); } range() { return this.input.range(); }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Wrap(a); }
  compile(c: CompileEnv) { return this.input.compile(c); }
}
class Upscale extends DF {
  key: string;
  constructor(public input: DF, public mx: number, public cx: number, public my: number, public cy: number, public mz: number, public cz: number) { super(); this.key = `upscale(${input.key},${mx},${cx},${my},${cy},${mz},${cz})`; }
  axes() { return this.input.axes(); }
  /** UpscaleFunction.range: each axis widens the range by its coefficients (z, then x, then y) */
  range() { let r = this.input.range(); r = upRange(r, this.cz, this.mz); r = upRange(r, this.cx, this.mx); return upRange(r, this.cy, this.my); }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Upscale(a, this.mx, this.cx, this.my, this.cy, this.mz, this.cz); }
  compile(c: CompileEnv): Sampler {
    const input = this.input.compile(c);
    if (this.mx === 0 && this.my === 0 && this.mz === 0) return new NearestS(input, this.cx, this.cy, this.cz);
    return new UpscaleS(input, this.mx, this.cx, this.my, this.cy, this.mz, this.cz);
  }
}
/** Upscaler.Coefficients.modifyRange over the whole table */
function upRange(input: Interval, cell: number, mode: number): Interval {
  return encaps(upTable(cell, mode).map((co) => { let sum = exact(0); for (const v of co) sum = I.add(sum, I.mul(exact(v), input)); return sum; }));
}
class DomainWarp extends DF {
  key: string;
  constructor(public input: DF, public ox: DF, public oy: DF, public oz: DF) { super(); this.key = `warp(${input.key},${ox.key},${oy.key},${oz.key})`; }
  axes() { return this.input.axes() | this.ox.axes() | this.oy.axes() | this.oz.axes(); }
  range() { return this.input.range(); }
  rewrite(rule: Rule) { const a = rule(this.input), b = rule(this.ox), c = rule(this.oy), d = rule(this.oz); return a === this.input && b === this.ox && c === this.oy && d === this.oz ? this : new DomainWarp(a, b, c, d); }
  compile(c: CompileEnv): Sampler {
    const input = this.input.compile(c);
    if (this.ox instanceof Const && this.oy instanceof Const && this.oz instanceof Const) return new WarpConstS(input, toInt(this.ox.v), toInt(this.oy.v), toInt(this.oz.v));
    const ox = this.ox.compile(c), oz = this.oz.compile(c);
    return (this.input.axes() & 2) === 0 ? new WarpS(input, ox, null, oz) : new WarpS(input, ox, this.oy.compile(c), oz);
  }
}
class Cache extends DF {
  key: string;
  constructor(public input: DF) { super(); this.key = `cache(${input.key})`; }
  axes() { return this.input.axes(); } range() { return this.input.range(); }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Cache(a); }
  compile(): Sampler { throw new Error('Cannot compile cache before it has been deduplicated'); }
}
class Prepared extends DF {
  key: string;
  constructor(public id: number, private r: Interval, private ax: number, private s: Sampler) { super(); this.key = 'prepared' + id; }
  axes() { return this.ax; } range() { return this.r; } rewrite() { return this; } compile() { return this.s; }
}
class Slice extends DF {
  key: string;
  constructor(public axis: string, public coord: number, public input: DF) { super(); this.key = `slice(${axis},${coord},${input.key})`; }
  axes() { return this.input.axes() & ~(this.axis === 'x' ? 1 : this.axis === 'y' ? 2 : 4); }
  range() { return this.input.range(); }
  rewrite(rule: Rule) { const a = rule(this.input); return a === this.input ? this : new Slice(this.axis, this.coord, a); }
  compile(c: CompileEnv): Sampler {
    const inner = this.input;
    if (inner instanceof Slice && ((this.axis === 'x' && inner.axis === 'z') || (this.axis === 'z' && inner.axis === 'x'))) {
      const x = this.axis === 'x' ? this.coord : inner.coord, z = this.axis === 'x' ? inner.coord : this.coord;
      return new SliceS(inner.input.compile(c), 3, x, z);
    }
    return new SliceS(this.input.compile(c), AXIS[this.axis], this.coord, 0);
  }
}
class Ref extends DF {
  key: string;
  constructor(public name: string, private resolve: (n: string) => DF) { super(); this.key = 'ref:' + name; }
  value() { return this.resolve(this.name); }
  axes() { return this.value().axes(); } range() { return this.value().range(); }
  rewrite(rule: Rule) { return rule(this.value()); }
  compile(c: CompileEnv) { return this.value().compile(c); }
}
class OldBlended extends DF {
  key: string;
  constructor(public xzScale: number, public yScale: number, public xzFactor: number, public yFactor: number, public smear: number) { super(); this.key = `obn(${xzScale},${yScale},${xzFactor},${yFactor},${smear})`; }
  axes() { return 7; }
  range() { const m = smearedFbmRangeMax(-15, 684.412 * this.yScale * this.smear, f(0.99998474)); return iv(-m, m); }
  rewrite() { return this; }
  compile(c: CompileEnv): Sampler {
    const random = c.randomFor('minecraft:terrain');
    const yMul = 684.412 * this.yScale, xzMul = 684.412 * this.xzScale;
    const limitSmear = yMul * this.smear, mainSmear = limitSmear / this.yFactor;
    const minL = createSmearedFbm(random, -15, limitSmear, f(0.99998474)), maxL = createSmearedFbm(random, -15, limitSmear, f(0.99998474)), main = createSmearedFbm(random, -7, mainSmear, 12.75);
    const choice = new MapS(new Const1S(new NoiseS(main, xzMul / this.xzFactor, yMul / this.yFactor), 0.5, 'add'), (v) => clampF(v, 0, 1), 'clamp', 0, 1);
    return new LerpS(choice, new NoiseS(minL, xzMul, yMul), new NoiseS(maxL, xzMul, yMul), 0, 0);
  }
}

/** DistanceToPointFunction: the distance of a block to a point by a metric (DistanceMetric.compute, in floats) */
class DistToPoint extends DF {
  key: string;
  constructor(public p: number[], public metric: string) { super(); this.key = `dist(${p.join(',')},${metric})`; }
  axes() { return 7; }
  range() { return iv(0, Infinity); }
  rewrite() { return this; }
  compile(): Sampler {
    const [px, py, pz] = this.p, m = this.metric;
    const value = (x: number, y: number, z: number) => {
      const dx = px - x, dy = py - y, dz = pz - z;
      if (m === 'manhattan') return f(f(Math.abs(dx) + Math.abs(dy)) + Math.abs(dz));
      if (m === 'chebyshev') return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
      const sq = f(f(f(dx * dx) + f(dy * dy)) + f(dz * dz));
      return m === 'euclidean_squared' ? sq : f(Math.sqrt(sq));
    };
    return {
      sampleValue: (_c, x, y, z) => value(x, y, z),
      sampleVolume: (_c, out, vol) => { let i = 0; for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = value(vol.blockX(x), vol.blockY(y), vol.blockZ(z)); },
    };
  }
}
const ISLAND_THRESHOLD = f(-0.9);
/** EndIslandFunction (end_outer_islands): the small islands of the outer End from a simplex noise over chunks, in floats */
class EndIslands extends DF {
  key = 'end_outer_islands';
  axes() { return 5; }
  range() { return iv(-0.84375, 0.5625); }
  rewrite() { return this; }
  compile(c: CompileEnv): Sampler {
    // createEndIslandRandom, 17292 values skipped, a simplex noise without its offset
    const r = c.endIslandRandom!(); r.consumeCount(17292);
    const noise = new SimplexNoise(r, true), cache = new Map<number, number>();
    /** EndIslandFunction.getHeightValue (Java's division and remainder round toward zero) */
    const height = (sectionX: number, sectionZ: number): number => {
      const chunkX = Math.trunc(sectionX / 2), chunkZ = Math.trunc(sectionZ / 2), subX = sectionX % 2, subZ = sectionZ % 2;
      let doffs = -100;
      for (let xo = -12; xo <= 12; xo++) for (let zo = -12; zo <= 12; zo++) {
        const tx = chunkX + xo, tz = chunkZ + zo;
        if (!(tx * tx + tz * tz > 4096 && noise.get(tx, tz) < ISLAND_THRESHOLD)) continue;
        const size = f(f(f(f(Math.abs(tx) * 3439) + f(Math.abs(tz) * 147)) % 13) + 9);
        const xd = subX - xo * 2, zd = subZ - zo * 2;
        let nd = f(100 - f(f(Math.sqrt(xd * xd + zd * zd)) * size));
        nd = Math.min(Math.max(nd, -100), 80);
        if (nd > doffs) doffs = nd;
      }
      return doffs;
    };
    const value = (x: number, z: number) => {
      const sx = Math.trunc(x / 8), sz = Math.trunc(z / 8), k = (sx + 0x200000) * 0x400000 + (sz + 0x200000);
      let v = cache.get(k);
      if (v === undefined) { v = f(f(height(sx, sz) - 8) / 128); if (cache.size > 20000) cache.clear(); cache.set(k, v); }
      return v;
    };
    return {
      sampleValue: (_c, x, _y, z) => value(x, z),
      sampleVolume: (_c, out, vol) => { for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) { const o = vol.index(x, 0, z); out.fill(value(vol.blockX(x), vol.blockZ(z)), o, o + vol.sizeY); } },
    };
  }
}

// ---------------------------------------------------------------- decoding + compiler
const strip = (s: string) => s.replace(/^minecraft:/, '');
export class DensityCompiler {
  private named = new Map<string, DF>();
  private samplers = new Map<string, Sampler>();
  private prepared = new Map<string, Prepared>();
  private nextId = 0;
  constructor(private data: WorldgenData, public env: CompileEnv) {}

  ref(name: string): DF { return new Ref(name.includes(':') ? name : 'minecraft:' + name, (n) => this.resolve(n)); }
  private resolve(name: string): DF {
    let d = this.named.get(name);
    if (!d) { const def = this.data.density[name]; if (def === undefined) throw new Error('missing density function ' + name); d = this.decode(def); this.named.set(name, d); }
    return d;
  }
  decode(n: any): DF {
    if (typeof n === 'number') return new Const(n);
    if (typeof n === 'string') return this.ref(n);
    const t = strip(n.type), d = (k: string) => this.decode(n[k]), env = () => this.env;
    switch (t) {
      case 'constant': return new Const(n.value);
      case 'blend_alpha': case 'blend_offset': case 'beardifier': return new Simple(t);
      case 'noise': return new NoiseFn(n.noise, n.xz_scale, n.y_scale, n.shift_x !== undefined ? d('shift_x') : new Const(0), n.shift_y !== undefined ? d('shift_y') : new Const(0), n.shift_z !== undefined ? d('shift_z') : new Const(0), env);
      case 'shift_a': case 'shift_b': case 'shift': return new ShiftFn(t, n.noise, env);
      case 'gradient': return new Gradient(n.axis, n.tiling ?? 'clamp_to_edge', n.from_coordinate, n.to_coordinate, n.from_value, n.to_value);
      case 'add': case 'sub': case 'mul': case 'div': case 'min': case 'max': return new Binary(t, d('left'), d('right'));
      case 'abs': case 'square': case 'cube': case 'sqrt': case 'half_negative': case 'quarter_negative': case 'reciprocal': case 'negate': case 'squeeze': case 'log': case 'sign': return new Unary(t, d('input'));
      case 'clamp': return new Clamp(d('input'), n.min, n.max);
      case 'range_choice': return new RangeChoice(d('input'), n.min_inclusive, n.max_exclusive, d('when_in_range'), d('when_out_of_range'));
      case 'interval_select': return new IntervalSelect(d('input'), n.thresholds, n.functions.map((x: any) => this.decode(x)));
      case 'lerp': return new Lerp(d('alpha'), d('first'), d('second'));
      case 'spline': return new Spline(this.decodeSpline(n.spline));
      case 'find_top_surface': return new FindTop(d('density'), d('upper_bound'), n.lower_bound, n.cell_height);
      case 'blend_density': return new Wrap(d('input'));
      case 'upscale': { const m = (a: any) => UP_MODES.indexOf(strip(a.mode)); return new Upscale(d('input'), m(n.x), n.x.cell_size, m(n.y), n.y.cell_size, m(n.z), n.z.cell_size); }
      case 'domain_warp': return new DomainWarp(d('input'), n.offset_x !== undefined ? d('offset_x') : new Const(0), n.offset_y !== undefined ? d('offset_y') : new Const(0), n.offset_z !== undefined ? d('offset_z') : new Const(0));
      case 'cache': return new Cache(d('input'));
      case 'slice': return new Slice(n.axis, n.coordinate, d('input'));
      case 'old_blended_noise': return new OldBlended(n.xz_scale, n.y_scale, n.xz_factor, n.y_factor, n.smear_scale_multiplier);
      case 'distance_to_point': return new DistToPoint(n.point, n.metric ?? 'euclidean');
      case 'end_outer_islands': return new EndIslands();
      default: throw new Error('unsupported density function type ' + n.type);
    }
  }
  private decodeSpline(s: any): SplineDef | number {
    if (typeof s === 'number') return f(s);
    return { coord: this.decode(s.coordinate), loc: s.points.map((p: any) => f(p.location)), der: s.points.map((p: any) => f(p.derivative)), vals: s.points.map((p: any) => this.decodeSpline(p.value)) };
  }

  getSampler(fn: DF): Sampler {
    let s = this.samplers.get(fn.key);
    if (!s) { s = this.optimize(fn).compile(this.env); this.samplers.set(fn.key, s); }
    return s;
  }
  private inlineRule: Rule = (fn) => {
    while (fn instanceof Ref) fn = fn.value();
    return fn instanceof Cache ? this.reuseOrPrepare(fn) : fn.rewrite(this.inlineRule);
  };
  private optimize(fn: DF): DF { return sliceRule(7)(this.inlineRule(fn)); }
  private reuseOrPrepare(cache: Cache): DF {
    const k = cache.input.key;
    let p = this.prepared.get(k);
    if (!p) {
      const id = this.nextId++;
      const input = this.optimize(cache.input);
      p = new Prepared(id, input.range(), input.axes(), new CachingS(id, input.compile(this.env)));
      this.prepared.set(k, p);
    }
    return p;
  }
}
function existingRemoved(fn: DF): number { let a = 0; while (fn instanceof Slice) { a |= fn.axis === 'x' ? 1 : fn.axis === 'y' ? 2 : 4; fn = fn.input; } return a; }
function sliceRule(parent: number): Rule {
  const self: Rule = (fn) => {
    if (fn instanceof Const || fn instanceof Gradient) return fn;
    const ax = fn.axes();
    if (parent === ax) return fn.rewrite(self);
    let nf = fn.rewrite(sliceRule(ax));
    const filtered = (parent & ~ax) & ~existingRemoved(nf);
    if (filtered & 1) nf = new Slice('x', 0, nf);
    if (filtered & 4) nf = new Slice('z', 0, nf);
    if (filtered & 2) nf = new Slice('y', 0, nf);
    return nf;
  };
  return self;
}
export { NormalNoiseDef };
