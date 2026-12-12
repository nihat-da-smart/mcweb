// NBT in its binary form (NbtIo): what a structure template file (.nbt) holds, read and written as the game does it, big
// endian and gzipped (NbtIo.readCompressed and writeCompressed); a file that is not gzipped is read as it is.
import { gunzipSync, gzipSync } from 'fflate';
import { type Tag, type Compound, keyOrder } from './tag';

const TYPES: Record<string, number> = { byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, byte_array: 7, string: 8, list: 9, compound: 10, int_array: 11, long_array: 12 };
const dec = new TextDecoder();

/** ModifiedUtf8: a string as Java's DataOutput.writeUTF writes it (a NUL and characters outside the BMP as surrogate pairs of three bytes) */
function utf(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 1 && c <= 0x7f) out.push(c);
    else if (c <= 0x7ff) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}
function fromUtf(b: Uint8Array): string {
  // (plain ASCII and UTF-8 read the same; the modified forms of a NUL and of surrogates are put together by hand)
  let ascii = true; for (const x of b) if (x >= 0x80) { ascii = false; break; }
  if (ascii) return dec.decode(b);
  let s = '';
  for (let i = 0; i < b.length; ) {
    const x = b[i];
    if (x < 0x80) { s += String.fromCharCode(x); i++; }
    else if ((x & 0xe0) === 0xc0) { s += String.fromCharCode(((x & 31) << 6) | (b[i + 1] & 63)); i += 2; }
    else { s += String.fromCharCode(((x & 15) << 12) | ((b[i + 1] & 63) << 6) | (b[i + 2] & 63)); i += 3; }
  }
  return s;
}

/** the kind of a list's entries: END when empty, COMPOUND (each wrapped as needed) when they are not all of one kind */
function listType(l: Tag[]): number {
  if (!l.length) return 0;
  const t = l[0].t; return l.every((e) => e.t === t) ? TYPES[t] : 10;
}
/** ListTag.isWrapper: a compound of a single entry with an empty name */
const isWrapper = (c: Compound) => c.v.size === 1 && c.v.has('');

export function writeNbt(root: Compound, gzip = true): Uint8Array {
  let buf = new Uint8Array(1 << 16), dv = new DataView(buf.buffer), o = 0;
  const room = (n: number) => { if (o + n <= buf.length) return; let m = buf.length * 2; while (m < o + n) m *= 2; const nb = new Uint8Array(m); nb.set(buf); buf = nb; dv = new DataView(buf.buffer); };
  const u8 = (v: number) => { room(1); dv.setInt8(o, v); o += 1; };
  const i32 = (v: number) => { room(4); dv.setInt32(o, v); o += 4; };
  const str = (s: string) => { const b = utf(s); room(2 + b.length); dv.setUint16(o, b.length); o += 2; buf.set(b, o); o += b.length; };
  const payload = (t: Tag) => {
    switch (t.t) {
      case 'byte': u8(t.v); break;
      case 'short': room(2); dv.setInt16(o, t.v); o += 2; break;
      case 'int': i32(t.v); break;
      case 'long': room(8); dv.setBigInt64(o, t.v); o += 8; break;
      case 'float': room(4); dv.setFloat32(o, t.v); o += 4; break;
      case 'double': room(8); dv.setFloat64(o, t.v); o += 8; break;
      case 'string': str(t.v); break;
      case 'byte_array': i32(t.v.length); for (const x of t.v) u8(x); break;
      case 'int_array': i32(t.v.length); for (const x of t.v) i32(x); break;
      case 'long_array': i32(t.v.length); room(8 * t.v.length); for (const x of t.v) { dv.setBigInt64(o, x); o += 8; } break;
      case 'list': {
        const et = listType(t.v); u8(et); i32(t.v.length);
        const mixed = et === 10 && t.v.some((e) => e.t !== 'compound');
        for (const e of t.v) payload(mixed && (e.t !== 'compound' || isWrapper(e)) ? ({ t: 'compound', v: new Map([['', e]]) } as Compound) : e);
        break;
      }
      // (in the order of the compound's HashMap, as the game writes it)
      case 'compound': for (const k of keyOrder(t)) { const v = t.v.get(k)!; u8(TYPES[v.t]); str(k); payload(v); } u8(0); break;
    }
  };
  u8(10); str(''); payload(root);
  const raw = buf.slice(0, o);
  return gzip ? gzipSync(raw) : raw;
}

/** NbtIo.readCompressed (or read, for a file that is not gzipped): the root compound */
export function readNbt(bytes: Uint8Array): Compound {
  const b = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let o = 0;
  const str = () => { const n = dv.getUint16(o); o += 2; const s = fromUtf(b.subarray(o, o + n)); o += n; return s; };
  const payload = (t: number, depth: number): Tag => {
    if (depth > 512) throw new Error('Tried to read NBT tag with too high complexity, depth > 512');
    switch (t) {
      case 1: return { t: 'byte', v: dv.getInt8(o++) };
      case 2: { const v = dv.getInt16(o); o += 2; return { t: 'short', v }; }
      case 3: { const v = dv.getInt32(o); o += 4; return { t: 'int', v }; }
      case 4: { const v = dv.getBigInt64(o); o += 8; return { t: 'long', v }; }
      case 5: { const v = dv.getFloat32(o); o += 4; return { t: 'float', v }; }
      case 6: { const v = dv.getFloat64(o); o += 8; return { t: 'double', v }; }
      case 7: { const n = dv.getInt32(o); o += 4; const v = Array.from(new Int8Array(b.buffer, b.byteOffset + o, n)); o += n; return { t: 'byte_array', v }; }
      case 8: return { t: 'string', v: str() };
      case 9: {
        const et = dv.getUint8(o++), n = dv.getInt32(o); o += 4; const v: Tag[] = [];
        for (let i = 0; i < n; i++) { const e = payload(et, depth + 1); v.push(e.t === 'compound' && isWrapper(e) ? e.v.get('')! : e); }
        return { t: 'list', v };
      }
      case 10: { const v = new Map<string, Tag>(); for (;;) { const tt = dv.getUint8(o++); if (tt === 0) break; const k = str(); v.set(k, payload(tt, depth + 1)); } return { t: 'compound', v }; }
      case 11: { const n = dv.getInt32(o); o += 4; const v: number[] = []; for (let i = 0; i < n; i++) { v.push(dv.getInt32(o)); o += 4; } return { t: 'int_array', v }; }
      case 12: { const n = dv.getInt32(o); o += 4; const v: bigint[] = []; for (let i = 0; i < n; i++) { v.push(dv.getBigInt64(o)); o += 8; } return { t: 'long_array', v }; }
      default: throw new Error('Invalid tag id: ' + t);
    }
  };
  const t = dv.getUint8(o++);
  if (t !== 10) throw new Error('Root tag must be a named compound tag');
  str();
  return payload(10, 0) as Compound;
}
