// FriendlyByteBuf: the wire types of the Java protocol (big endian; VarInt and VarLong, strings as a VarInt length and
// UTF-8, block positions packed into a long, angles in 256ths of a turn, bit sets, optional values, lists).
const enc = new TextEncoder(), dec = new TextDecoder();

export class Reader {
  o = 0; readonly dv: DataView;
  constructor(readonly b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  get left() { return this.b.length - this.o; }
  private need(n: number) { if (this.o + n > this.b.length) throw new Error('packet too short (wanted ' + n + ' more bytes at ' + this.o + ' of ' + this.b.length + ')'); }
  u8() { this.need(1); return this.b[this.o++]; }
  i8() { this.need(1); return this.dv.getInt8(this.o++); }
  bool() { return this.u8() !== 0; }
  i16() { this.need(2); const v = this.dv.getInt16(this.o); this.o += 2; return v; }
  u16() { this.need(2); const v = this.dv.getUint16(this.o); this.o += 2; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.o); this.o += 4; return v; }
  i64() { this.need(8); const v = this.dv.getBigInt64(this.o); this.o += 8; return v; }
  f32() { this.need(4); const v = this.dv.getFloat32(this.o); this.o += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.o); this.o += 8; return v; }
  /** VarInt: seven bits a byte, at most five bytes */
  varInt(): number {
    let v = 0, shift = 0;
    for (;;) {
      const b = this.u8(); v |= (b & 0x7f) << shift;
      if (!(b & 0x80)) return v | 0;
      shift += 7; if (shift >= 35) throw new Error('VarInt too big');
    }
  }
  varLong(): bigint {
    let v = 0n, shift = 0n;
    for (;;) {
      const b = this.u8(); v |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return BigInt.asIntN(64, v);
      shift += 7n; if (shift >= 70n) throw new Error('VarLong too big');
    }
  }
  bytes(n: number): Uint8Array { this.need(n); const v = this.b.subarray(this.o, this.o + n); this.o += n; return v; }
  rest(): Uint8Array { return this.bytes(this.left); }
  /** readUtf: a VarInt count of bytes, then UTF-8 (at most `max` characters) */
  str(max = 32767): string {
    const n = this.varInt(); if (n < 0 || n > max * 3) throw new Error('string too long (' + n + ' bytes)');
    return dec.decode(this.bytes(n));
  }
  /** a VarInt-prefixed byte array */
  byteArray(): Uint8Array { return this.bytes(this.varInt()); }
  uuid(): string {
    const h = Array.from(this.bytes(16), (x) => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  /** BlockPos.of: x in the top 26 bits, z in the next 26, y in the low 12 */
  pos(): [number, number, number] {
    const v = this.i64();
    return [Number(BigInt.asIntN(26, v >> 38n)), Number(BigInt.asIntN(12, v)), Number(BigInt.asIntN(26, v >> 12n))];
  }
  /** a rotation in 256ths of a turn (Mth.unpackDegrees) */
  angle(): number { return (this.i8() * 360) / 256; }
  /** BitSet.valueOf(long[]): a VarInt count of longs */
  bitSet(): bigint[] { const n = this.varInt(); const out: bigint[] = []; for (let i = 0; i < n; i++) out.push(this.i64()); return out; }
  /** FixedBitSet of `bits` bits: ceil(bits / 8) bytes */
  fixedBitSet(bits: number): Uint8Array { return this.bytes(Math.ceil(bits / 8)); }
  opt<T>(f: () => T): T | null { return this.bool() ? f() : null; }
  list<T>(f: () => T, max = 1 << 20): T[] { const n = this.varInt(); if (n < 0 || n > max) throw new Error('list too long (' + n + ')'); const out: T[] = []; for (let i = 0; i < n; i++) out.push(f()); return out; }
  /** an identifier (ResourceLocation) */
  id(): string { return this.str(32767); }
  /** Vec3 as three doubles */
  vec3(): [number, number, number] { return [this.f64(), this.f64(), this.f64()]; }
  /** LpVec3 (the low-precision motion of 26.3's entity packets) */
  lpVec3(): [number, number, number] {
    const a = this.u8(); if (a === 0) return [0, 0, 0];
    const b = this.u8(), c = this.u32();
    const packed = (BigInt(c) << 16n) | (BigInt(b) << 8n) | BigInt(a);
    let scale = a & 3;
    if ((a & 4) === 4) scale += (this.varInt() >>> 0) * 4;
    const unpack = (v: bigint) => (Math.min(Number(v & 0x7fffn), 32766) * 2) / 32766 - 1;
    return [unpack(packed >> 3n) * scale, unpack(packed >> 18n) * scale, unpack(packed >> 33n) * scale];
  }
  u32() { this.need(4); const v = this.dv.getUint32(this.o); this.o += 4; return v; }
}

export class Writer {
  private buf = new Uint8Array(256); private dv = new DataView(this.buf.buffer); o = 0;
  private room(n: number) {
    if (this.o + n <= this.buf.length) return;
    let m = this.buf.length * 2; while (m < this.o + n) m *= 2;
    const nb = new Uint8Array(m); nb.set(this.buf.subarray(0, this.o)); this.buf = nb; this.dv = new DataView(nb.buffer);
  }
  u8(v: number) { this.room(1); this.buf[this.o++] = v & 255; return this; }
  bool(v: boolean) { return this.u8(v ? 1 : 0); }
  i16(v: number) { this.room(2); this.dv.setInt16(this.o, v); this.o += 2; return this; }
  i32(v: number) { this.room(4); this.dv.setInt32(this.o, v); this.o += 4; return this; }
  i64(v: bigint) { this.room(8); this.dv.setBigInt64(this.o, BigInt.asIntN(64, v)); this.o += 8; return this; }
  f32(v: number) { this.room(4); this.dv.setFloat32(this.o, v); this.o += 4; return this; }
  f64(v: number) { this.room(8); this.dv.setFloat64(this.o, v); this.o += 8; return this; }
  varInt(v: number) { v >>>= 0; while (v >= 0x80) { this.u8((v & 0x7f) | 0x80); v >>>= 7; } return this.u8(v); }
  varLong(v: bigint) { let x = BigInt.asUintN(64, v); while (x >= 0x80n) { this.u8(Number(x & 0x7fn) | 0x80); x >>= 7n; } return this.u8(Number(x)); }
  bytes(b: Uint8Array) { this.room(b.length); this.buf.set(b, this.o); this.o += b.length; return this; }
  byteArray(b: Uint8Array) { this.varInt(b.length); return this.bytes(b); }
  str(s: string) { const b = enc.encode(s); this.varInt(b.length); return this.bytes(b); }
  uuid(u: string) { const h = u.replace(/-/g, ''); for (let i = 0; i < 32; i += 2) this.u8(parseInt(h.slice(i, i + 2), 16)); return this; }
  pos(x: number, y: number, z: number) { return this.i64((BigInt(x & 0x3ffffff) << 38n) | (BigInt(z & 0x3ffffff) << 12n) | BigInt(y & 0xfff)); }
  angle(deg: number) { return this.u8(Math.floor((deg * 256) / 360)); }
  bitSet(longs: bigint[]) { this.varInt(longs.length); for (const l of longs) this.i64(l); return this; }
  vec3(x: number, y: number, z: number) { return this.f64(x).f64(y).f64(z); }
  /** LpVec3.write: a small vector in three 15-bit fractions of a whole-number scale (two bits of it here, the rest after) */
  lpVec3(x: number, y: number, z: number) {
    const san = (v: number) => (Number.isNaN(v) ? 0 : Math.max(-1.717987e10, Math.min(1.717987e10, v)));
    x = san(x); y = san(y); z = san(z);
    const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    if (m < 3.051944e-5) return this.u8(0);
    const scale = Math.ceil(m), partial = scale % 4 !== scale, markers = partial ? (scale % 4) | 4 : scale;
    const pack = (v: number) => BigInt(Math.floor((v * 0.5 + 0.5) * 32766 + 0.5));
    const b = BigInt(markers) | (pack(x / scale) << 3n) | (pack(y / scale) << 18n) | (pack(z / scale) << 33n);
    this.u8(Number(b & 0xffn)); this.u8(Number((b >> 8n) & 0xffn)); this.i32(Number(BigInt.asIntN(32, b >> 16n)));
    if (partial) this.varInt(Math.floor(scale / 4));
    return this;
  }
  done(): Uint8Array { return this.buf.slice(0, this.o); }
}

/** the length of a VarInt */
export const varIntSize = (v: number) => { v >>>= 0; let n = 1; while (v >= 0x80) { v >>>= 7; n++; } return n; };
