import { umulhi, getSeed, H as _H, md5, big, bigHi, bigLo } from './num';
import * as num from './num';
void _H;
const SILVER = 0x6A09E667F3BCC909n, GOLDEN = 0x9E3779B97F4A7C15n, M64 = (1n << 64n) - 1n;
const mix = (z: bigint) => { z &= M64; z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64; z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64; return z ^ (z >> 31n); };
const P24 = 16777216, INV24 = 1 / 16777216, INV53 = 1.1102230246251565e-16;

export interface RandomSource {
  nextInt(): number; nextIntB(bound: number): number; nextLong(): bigint; nextBoolean(): boolean; nextFloat(): number; nextDouble(): number;
  setSeed(seed: bigint): void; fork(): RandomSource; forkPositional(): PositionalFactory; consumeCount(n: number): void; nextGaussian(): number;
}
export interface PositionalFactory { at(x: number, y: number, z: number): RandomSource; fromHashOf(name: string): RandomSource; }
export const nextIntBetweenInclusive = (r: RandomSource, min: number, max: number) => r.nextIntB(max - min + 1) + min;

class Gaussian {
  private next = 0; private have = false;
  reset() { this.have = false; }
  sample(r: RandomSource): number {
    if (this.have) { this.have = false; return this.next; }
    for (;;) {
      const x = 2 * r.nextDouble() - 1, y = 2 * r.nextDouble() - 1, s = x * x + y * y;
      if (s < 1 && s !== 0) { const m = Math.sqrt(-2 * Math.log(s) / s); this.next = y * m; this.have = true; return x * m; }
    }
  }
}

export class Xoroshiro implements RandomSource {
  s0h = 0; s0l = 0; s1h = 0; s1l = 0; rh = 0; rl = 0; private g = new Gaussian();
  constructor(loH: number, loL: number, hiH: number, hiL: number) { this.set(loH, loL, hiH, hiL); }
  set(loH: number, loL: number, hiH: number, hiL: number) {
    if ((loH | loL | hiH | hiL) === 0) { loH = 0x9E3779B9 | 0; loL = 0x7F4A7C15 | 0; hiH = 0x6A09E667 | 0; hiL = 0xF3BCC909 | 0; }
    this.s0h = loH | 0; this.s0l = loL | 0; this.s1h = hiH | 0; this.s1l = hiL | 0;
  }
  static fromSeed(seed: bigint): Xoroshiro { const r = new Xoroshiro(1, 0, 0, 0); r.setSeed(seed); return r; }
  setSeed(seed: bigint) {
    const lo = (seed ^ SILVER) & M64, hi = (lo + GOLDEN) & M64, a = mix(lo), b = mix(hi);
    this.set(bigHi(a), bigLo(a), bigHi(b), bigLo(b)); this.g.reset();
  }
  next64(): void {
    const s0h = this.s0h, s0l = this.s0l; let s1h = this.s1h, s1l = this.s1l;
    const suml = (s0l + s1l) | 0, sumh = (s0h + s1h + ((suml >>> 0) < (s0l >>> 0) ? 1 : 0)) | 0;
    const th = (sumh << 17) | (suml >>> 15), tl = (suml << 17) | (sumh >>> 15);
    const rl = (tl + s0l) | 0;
    this.rh = (th + s0h + ((rl >>> 0) < (tl >>> 0) ? 1 : 0)) | 0; this.rl = rl;
    s1h ^= s0h; s1l ^= s0l;
    this.s0h = ((s0l << 17) | (s0h >>> 15)) ^ s1h ^ ((s1h << 21) | (s1l >>> 11));
    this.s0l = ((s0h << 17) | (s0l >>> 15)) ^ s1l ^ (s1l << 21);
    this.s1h = (s1h << 28) | (s1l >>> 4); this.s1l = (s1l << 28) | (s1h >>> 4);
  }
  nextInt(): number { this.next64(); return this.rl; }
  nextIntB(bound: number): number {
    this.next64(); let r = this.rl >>> 0; let frac = Math.imul(r, bound) >>> 0;
    if (frac < bound) { const t = (4294967296 - bound) % bound; while (frac < t) { this.next64(); r = this.rl >>> 0; frac = Math.imul(r, bound) >>> 0; } }
    return umulhi(r, bound) | 0;
  }
  nextLong(): bigint { this.next64(); return big(this.rh, this.rl); }
  nextBoolean(): boolean { this.next64(); return (this.rl & 1) !== 0; }
  nextFloat(): number { this.next64(); return (this.rh >>> 8) * INV24; }
  nextDouble(): number { this.next64(); return ((this.rh >>> 0) * 2097152 + (this.rl >>> 11)) * INV53; }
  nextGaussian(): number { return this.g.sample(this); }
  consumeCount(n: number) { for (let i = 0; i < n; i++) this.next64(); }
  fork(): Xoroshiro { this.next64(); const ah = this.rh, al = this.rl; this.next64(); return new Xoroshiro(ah, al, this.rh, this.rl); }
  forkPositional(): XoroPositional { this.next64(); const ah = this.rh, al = this.rl; this.next64(); return new XoroPositional(ah, al, this.rh, this.rl); }
}

const hashCache = new Map<string, [number, number, number, number]>();
export class XoroPositional implements PositionalFactory {
  constructor(public loH: number, public loL: number, public hiH: number, public hiL: number) {}
  at(x: number, y: number, z: number): Xoroshiro { const l = getSeed(x, y, z); return new Xoroshiro(num.H ^ this.loH, l ^ this.loL, this.hiH, this.hiL); }
  /** reseed an existing instance (no allocation) */
  atInto(r: Xoroshiro, x: number, y: number, z: number): Xoroshiro { const l = getSeed(x, y, z); r.set(num.H ^ this.loH, l ^ this.loL, this.hiH, this.hiL); return r; }
  /** an instance for atInto */
  scratch(): Xoroshiro { return new Xoroshiro(1, 0, 0, 0); }
  fromHashOf(name: string): Xoroshiro {
    let h = hashCache.get(name);
    if (!h) { const d = new DataView(md5(name).buffer); h = [d.getInt32(0, false), d.getInt32(4, false), d.getInt32(8, false), d.getInt32(12, false)]; hashCache.set(name, h); }
    return new Xoroshiro(h[0] ^ this.loH, h[1] ^ this.loL, h[2] ^ this.hiH, h[3] ^ this.hiL);
  }
}

/** Java-style bit source: next(bits) plus the BitRandomSource default methods */
export abstract class BitRandom implements RandomSource {
  protected g = new Gaussian();
  abstract next(bits: number): number;
  abstract setSeed(seed: bigint): void;
  abstract fork(): RandomSource; abstract forkPositional(): PositionalFactory;
  nextInt(): number { return this.next(32); }
  nextIntB(bound: number): number {
    if ((bound & (bound - 1)) === 0) { const r = this.next(31); return bound <= 4194304 ? Math.floor((r * bound) / 2147483648) : Number((BigInt(bound) * BigInt(r)) >> 31n); }
    let s: number, m: number;
    do { s = this.next(31); m = s % bound; } while (((s - m + (bound - 1)) | 0) < 0);
    return m;
  }
  nextLong(): bigint { const u = this.next(32), l = this.next(32); return BigInt.asIntN(64, (BigInt(u) << 32n) + BigInt(l)); }
  nextBoolean(): boolean { return this.next(1) !== 0; }
  nextFloat(): number { return this.next(24) * INV24; }
  nextDouble(): number { const u = this.next(26), l = this.next(27); return (u * 134217728 + l) * INV53; }
  nextGaussian(): number { return this.g.sample(this); }
  consumeCount(n: number) { for (let i = 0; i < n; i++) this.next(32); }
}

export class LegacyRandom extends BitRandom {
  private hi = 0; private lo = 0;
  constructor(seed: bigint) { super(); this.setSeed(seed); }
  setSeed(seed: bigint) { const s = (seed ^ 0x5DEECE66Dn) & 0xFFFFFFFFFFFFn; this.hi = Number(s >> 24n); this.lo = Number(s & 0xFFFFFFn); this.g.reset(); }
  /** setSeed of an int (sign extended), without BigInt */
  setSeedInt(seed: number) { this.hi = ((((seed < 0 ? 0xffff : 0) << 8) | ((seed >>> 24) & 0xff)) ^ 0x5de) & 0xffffff; this.lo = (seed & 0xffffff) ^ 0xece66d; this.g.reset(); }
  next(bits: number): number {
    const full = this.lo * 15525485 + 11, carry = Math.floor(full * INV24);
    const lo = full - carry * P24, hi = (this.hi * 15525485 + this.lo * 1502 + carry) % P24;
    this.lo = lo; this.hi = hi;
    return bits <= 24 ? hi >>> (24 - bits) : (hi * (1 << (bits - 24)) + (lo >>> (48 - bits))) | 0;
  }
  fork(): LegacyRandom { return new LegacyRandom(this.nextLong()); }
  forkPositional(): LegacyPositional { return new LegacyPositional(this.nextLong()); }
  /** setSeed of a 64 bit value given as its high and low words (no BigInt) */
  setSeedHL(h: number, l: number) { this.hi = ((((h & 0xffff) << 8) | ((l >>> 24) & 0xff)) ^ 0x5de) & 0xffffff; this.lo = (l & 0xffffff) ^ 0xece66d; this.g.reset(); }
}

/** LegacyRandomSource.LegacyPositionalRandomFactory */
export class LegacyPositional implements PositionalFactory {
  private h: number; private l: number;
  constructor(public seed: bigint) { this.h = bigHi(seed); this.l = bigLo(seed); }
  at(x: number, y: number, z: number): LegacyRandom { const r = new LegacyRandom(0n); return this.atInto(r, x, y, z); }
  atInto(r: LegacyRandom, x: number, y: number, z: number): LegacyRandom { const l = getSeed(x, y, z); r.setSeedHL(num.H ^ this.h, l ^ this.l); return r; }
  fromHashOf(name: string): LegacyRandom { let h = 0; for (let i = 0; i < name.length; i++) h = (Math.imul(h, 31) + name.charCodeAt(i)) | 0; const r = new LegacyRandom(0n); r.setSeedHL((h < 0 ? -1 : 0) ^ this.h, h ^ this.l); return r; }
  /** an instance for atInto */
  scratch(): LegacyRandom { return new LegacyRandom(0n); }
}

export class WorldgenRandom extends BitRandom {
  constructor(public inner: Xoroshiro | LegacyRandom) { super(); }
  next(bits: number): number {
    const r = this.inner;
    if (r instanceof LegacyRandom) return r.next(bits);
    r.next64(); return bits === 32 ? r.rh : r.rh >>> (32 - bits);
  }
  // like the game, the gaussian cache of this wrapper survives reseeding
  setSeed(seed: bigint) { this.inner.setSeed(seed); }
  fork(): RandomSource { return this.inner.fork(); }
  forkPositional(): PositionalFactory { return this.inner.forkPositional(); }
  setDecorationSeed(seed: bigint, blockX: number, blockZ: number): bigint {
    this.setSeed(seed); const xs = this.nextLong() | 1n, zs = this.nextLong() | 1n;
    const r = BigInt.asIntN(64, (BigInt(blockX) * xs + BigInt(blockZ) * zs) ^ seed); this.setSeed(r); return r;
  }
  setFeatureSeed(seed: bigint, index: number, step: number) { this.setSeed(BigInt.asIntN(64, seed + BigInt(index) + BigInt(10000 * step))); }
  setLargeFeatureWithSalt(seed: bigint, x: number, z: number, salt: number) { this.setSeed(BigInt.asIntN(64, BigInt(x) * 341873128712n + BigInt(z) * 132897987541n + seed + BigInt(salt))); }
  setLargeFeatureSeed(seed: bigint, cx: number, cz: number) {
    this.setSeed(seed); const xs = this.nextLong(), zs = this.nextLong();
    this.setSeed(BigInt.asIntN(64, (BigInt(cx) * xs) ^ (BigInt(cz) * zs) ^ seed));
  }
}
