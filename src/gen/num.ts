// Numeric helpers that mirror Java float/long semantics.
export const f = Math.fround;
export const lerpF = (a: number, p0: number, p1: number) => f(p0 + f(a * f(p1 - p0)));
export const lerp2F = (a1: number, a2: number, x00: number, x10: number, x01: number, x11: number) => lerpF(a2, lerpF(a1, x00, x10), lerpF(a1, x01, x11));
export const lerp3F = (a1: number, a2: number, a3: number, x000: number, x100: number, x010: number, x110: number, x001: number, x101: number, x011: number, x111: number) =>
  lerpF(a3, lerp2F(a1, a2, x000, x100, x010, x110), lerp2F(a1, a2, x001, x101, x011, x111));
export const smoothstepF = (x: number) => f(f(f(x * x) * x) * f(f(x * f(f(x * 6) - 15)) + 10));
export const clampF = (v: number, lo: number, hi: number) => (v < lo ? lo : Math.min(v, hi));
export const clampD = (v: number, lo: number, hi: number) => (v < lo ? lo : Math.min(v, hi));
export const lerpD = (a: number, p0: number, p1: number) => p0 + a * (p1 - p0);
export const clampedLerpD = (a: number, lo: number, hi: number) => (a < 0 ? lo : a > 1 ? hi : lerpD(a, lo, hi));
export const inverseLerpD = (v: number, lo: number, hi: number) => (v - lo) / (hi - lo);
export const mapD = (v: number, a: number, b: number, c: number, d: number) => lerpD(inverseLerpD(v, a, b), c, d);
export const clampedMapD = (v: number, a: number, b: number, c: number, d: number) => clampedLerpD(inverseLerpD(v, a, b), c, d);
export const floorMod = (a: number, b: number) => ((a % b) + b) % b;
export const floorDiv = (a: number, b: number) => Math.floor(a / b);
/** Java (int) cast of a double */
export const toInt = (d: number) => (d !== d ? 0 : d >= 2147483647 ? 2147483647 : d <= -2147483648 ? -2147483648 : d < 0 ? Math.ceil(d) : Math.floor(d));
/** Java Math.round(float) */
export const roundF = (v: number) => Math.floor(f(v) + 0.5) | 0;

// ---- 64-bit integer helpers on (hi, lo) int32 pairs. Results: low word returned, high word in H.
export let H = 0;
export function umulhi(a: number, b: number): number {
  a >>>= 0; b >>>= 0;
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  const mid = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
  return (p11 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
}
export function mul64(ah: number, al: number, bh: number, bl: number): number {
  H = (umulhi(al, bl) + Math.imul(ah, bl) + Math.imul(al, bh)) | 0;
  return Math.imul(al, bl);
}
export function add64(ah: number, al: number, bh: number, bl: number): number {
  const lo = (al + bl) | 0;
  H = (ah + bh + ((lo >>> 0) < (al >>> 0) ? 1 : 0)) | 0;
  return lo;
}
/** Mth.getSeed(x, y, z): low word returned, high in H */
export function getSeed(x: number, y: number, z: number): number {
  const a = Math.imul(x, 3129871);
  const bl = mul64(z >> 31, z, 0, 116129781), bh = H;
  const lh = (a >> 31) ^ bh ^ (y >> 31), ll = a ^ bl ^ y;
  const sl = mul64(lh, ll, lh, ll), sh = H;
  const tl = mul64(sh, sl, 0, 42317861), th = H;
  const ul = mul64(lh, ll, 0, 11), uh = H;
  const rl = add64(th, tl, uh, ul), rh = H;
  H = rh >> 16;
  return (rl >>> 16) | (rh << 16);
}
export const big = (h: number, l: number) => BigInt.asIntN(64, (BigInt(h) << 32n) | BigInt(l >>> 0));
export const bigHi = (v: bigint) => Number(BigInt.asIntN(32, v >> 32n));
export const bigLo = (v: bigint) => Number(BigInt.asIntN(32, v));

/** Mth.getSeed as a 64 bit value */
export function getSeedBig(x: number, y: number, z: number): bigint { const lo = getSeed(x, y, z); return BigInt.asIntN(64, (BigInt(H) << 32n) | BigInt(lo >>> 0)); }
export function md5(str: string): Uint8Array {
  const data = new TextEncoder().encode(str);
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const len = data.length, padded = new Uint8Array((((len + 8) >> 6) << 6) + 64);
  padded.set(data); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, (len * 8) >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor((len * 8) / 4294967296), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(o + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16), odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return out;
}

export function sha256(data: Uint8Array): Uint8Array {
  const K = new Uint32Array(64); const Hh = new Uint32Array(8);
  const isPrime = (n: number) => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
  const frac = (x: number) => ((x - Math.floor(x)) * 4294967296) >>> 0;
  for (let n = 2, i = 0; i < 64; n++) if (isPrime(n)) { if (i < 8) Hh[i] = frac(Math.sqrt(n)); K[i++] = frac(Math.cbrt(n)); }
  const len = data.length, padded = new Uint8Array((((len + 8) >> 6) << 6) + 64);
  padded.set(data); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, (len * 8) >>> 0, false); dv.setUint32(padded.length - 8, Math.floor((len * 8) / 4294967296), false);
  const W = new Uint32Array(64); const rr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4, false);
    for (let i = 16; i < 64; i++) { const s0 = rr(W[i - 15], 7) ^ rr(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rr(W[i - 2], 17) ^ rr(W[i - 2], 19) ^ (W[i - 2] >>> 10); W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0; }
    let [a, b, c, d, e, ff, g, h] = Hh;
    for (let i = 0; i < 64; i++) {
      const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & ff) ^ (~e & g), t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), maj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + maj) >>> 0;
      h = g; g = ff; ff = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    Hh[0] += a; Hh[1] += b; Hh[2] += c; Hh[3] += d; Hh[4] += e; Hh[5] += ff; Hh[6] += g; Hh[7] += h;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, Hh[i], false);
  return out;
}
/** BiomeManager.obfuscateSeed: sha256 of the seed's 8 little-endian bytes, first 8 bytes read little-endian */
export function obfuscateSeed(seed: bigint): bigint {
  const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, seed, true);
  return new DataView(sha256(b).buffer).getBigInt64(0, true);
}
// Mth.sin / Mth.cos: a table of (float) Math.sin(i / 10430.378350470453) (65536 / 2 pi, a double) with the four quadrants exact,
// read at the nearest entry (26.4 rounds the index and mirrors negative angles; before it truncated)
const SIN = new Float32Array(65536);
const SIN_SCALE = 10430.378350470453;
for (let i = 0; i < 65536; i++) SIN[i] = Math.sin(i / SIN_SCALE);
SIN[0] = 0; SIN[16384] = 1; SIN[32768] = 0; SIN[49152] = -1;
/** (int) ((long) d & 65535): the cast truncates toward zero and saturates at the long range (NaN is 0) */
const toLong16 = (d: number) => {
  if (d !== d) return 0;
  if (d >= 9223372036854775807) return 65535;
  if (d <= -9223372036854775808) return 0;
  const t = d < 0 ? Math.ceil(d) : Math.floor(d);
  return ((t % 65536) + 65536) % 65536;
};
export const sinT = (d: number) => (d >= 0 ? SIN[toLong16(d * SIN_SCALE + 0.5)] : -SIN[toLong16(-d * SIN_SCALE + 0.5)]);
export const cosT = (d: number) => (d >= 0 ? SIN[toLong16(d * SIN_SCALE + 16384.0 + 0.5)] : SIN[toLong16(-d * SIN_SCALE + 16384.0 + 0.5)]);
