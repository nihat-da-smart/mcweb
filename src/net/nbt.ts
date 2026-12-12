// NBT on the wire (FriendlyByteBuf.readNbt and writeNbt, NbtIo.readAnyTag): the tag's type and its payload, with no name
// (an END tag for none). Strings are in Java's modified UTF-8.
import type { Tag, Compound } from '../game/cmd/tag';
import type { Reader, Writer } from './buf';

const TYPES: Record<string, number> = { byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, byte_array: 7, string: 8, list: 9, compound: 10, int_array: 11, long_array: 12 };
const isWrapper = (c: Compound) => c.v.size === 1 && c.v.has('');

function mutf8(r: Reader): string {
  const n = r.u16(), b = r.bytes(n);
  let s = '';
  for (let i = 0; i < b.length; ) {
    const x = b[i];
    if (x < 0x80) { s += String.fromCharCode(x); i++; }
    else if ((x & 0xe0) === 0xc0) { s += String.fromCharCode(((x & 31) << 6) | (b[i + 1] & 63)); i += 2; }
    else { s += String.fromCharCode(((x & 15) << 12) | ((b[i + 1] & 63) << 6) | (b[i + 2] & 63)); i += 3; }
  }
  return s;
}
function writeMutf8(w: Writer, s: string) {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 1 && c <= 0x7f) out.push(c);
    else if (c <= 0x7ff) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  w.i16(out.length); w.bytes(Uint8Array.from(out));
}

function payload(r: Reader, t: number, depth: number): Tag {
  if (depth > 512) throw new Error('NBT too deep');
  switch (t) {
    case 1: return { t: 'byte', v: r.i8() };
    case 2: return { t: 'short', v: r.i16() };
    case 3: return { t: 'int', v: r.i32() };
    case 4: return { t: 'long', v: r.i64() };
    case 5: return { t: 'float', v: r.f32() };
    case 6: return { t: 'double', v: r.f64() };
    case 7: { const n = r.i32(); return { t: 'byte_array', v: Array.from(new Int8Array(r.bytes(n).slice().buffer)) }; }
    case 8: return { t: 'string', v: mutf8(r) };
    case 9: {
      const et = r.u8(), n = r.i32(), v: Tag[] = [];
      for (let i = 0; i < n; i++) { const e = payload(r, et, depth + 1); v.push(e.t === 'compound' && isWrapper(e) ? e.v.get('')! : e); }
      return { t: 'list', v };
    }
    case 10: { const v = new Map<string, Tag>(); for (;;) { const tt = r.u8(); if (tt === 0) break; const k = mutf8(r); v.set(k, payload(r, tt, depth + 1)); } return { t: 'compound', v }; }
    case 11: { const n = r.i32(), v: number[] = []; for (let i = 0; i < n; i++) v.push(r.i32()); return { t: 'int_array', v }; }
    case 12: { const n = r.i32(), v: bigint[] = []; for (let i = 0; i < n; i++) v.push(r.i64()); return { t: 'long_array', v }; }
    default: throw new Error('bad NBT tag type ' + t);
  }
}
/** readNbt: any tag, or null for END */
export function readTag(r: Reader): Tag | null { const t = r.u8(); return t === 0 ? null : payload(r, t, 0); }
export function readCompound(r: Reader): Compound | null { const t = readTag(r); if (t && t.t !== 'compound') throw new Error('expected a compound tag'); return t as Compound | null; }

function listType(l: Tag[]): number { if (!l.length) return 0; const t = l[0].t; return l.every((e) => e.t === t) ? TYPES[t] : 10; }
function writePayload(w: Writer, t: Tag) {
  switch (t.t) {
    case 'byte': w.u8(t.v); break;
    case 'short': w.i16(t.v); break;
    case 'int': w.i32(t.v); break;
    case 'long': w.i64(t.v); break;
    case 'float': w.f32(t.v); break;
    case 'double': w.f64(t.v); break;
    case 'string': writeMutf8(w, t.v); break;
    case 'byte_array': w.i32(t.v.length); for (const x of t.v) w.u8(x); break;
    case 'int_array': w.i32(t.v.length); for (const x of t.v) w.i32(x); break;
    case 'long_array': w.i32(t.v.length); for (const x of t.v) w.i64(x); break;
    case 'list': {
      const et = listType(t.v); w.u8(et); w.i32(t.v.length);
      const mixed = et === 10 && t.v.some((e) => e.t !== 'compound');
      for (const e of t.v) writePayload(w, mixed && (e.t !== 'compound' || isWrapper(e)) ? ({ t: 'compound', v: new Map([['', e]]) } as Compound) : e);
      break;
    }
    case 'compound': for (const [k, v] of t.v) { w.u8(TYPES[v.t]); writeMutf8(w, k); writePayload(w, v); } w.u8(0); break;
  }
}
/** writeNbt: the tag's type and payload (END for none) */
export function writeTag(w: Writer, t: Tag | null) { if (!t) { w.u8(0); return; } w.u8(TYPES[t.t]); writePayload(w, t); }
