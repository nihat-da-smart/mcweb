// NBT as the commands see it: typed tags (Tag and its kinds), read from SNBT (SnbtGrammar), written back (StringTagVisitor,
// and TextComponentTagVisitor's coloured form), compared (NbtUtils.compareNbt), merged (CompoundTag.merge), and NBT paths
// (NbtPathArgument): getting, creating, setting, inserting and removing what they name.

export type Tag =
  | { t: 'byte' | 'short' | 'int' | 'float' | 'double'; v: number } | { t: 'long'; v: bigint } | { t: 'string'; v: string }
  | { t: 'list'; v: Tag[] } | Compound
  | { t: 'byte_array' | 'int_array'; v: number[] } | { t: 'long_array'; v: bigint[] };
/** a compound keeps its entries in a HashMap: `cap` is the size of its table once an entry was taken out (the table never shrinks) */
export type Compound = { t: 'compound'; v: Map<string, Tag>; cap?: number };
export type NumericTag = Extract<Tag, { t: 'byte' | 'short' | 'int' | 'float' | 'double' | 'long' }>;
export type ListTag = Extract<Tag, { t: 'list' }>;
type Collection = Extract<Tag, { t: 'list' | 'byte_array' | 'int_array' | 'long_array' }>;

// ---------------- making tags
export const byte = (v: number | boolean): Tag => ({ t: 'byte', v: typeof v === 'boolean' ? (v ? 1 : 0) : (v << 24) >> 24 });
export const short = (v: number): Tag => ({ t: 'short', v: (v << 16) >> 16 });
export const int = (v: number): Tag => ({ t: 'int', v: v | 0 });
export const long = (v: bigint | number): Tag => ({ t: 'long', v: BigInt.asIntN(64, typeof v === 'bigint' ? v : BigInt(Math.trunc(v))) });
export const float = (v: number): Tag => ({ t: 'float', v: Math.fround(v) });
export const double = (v: number): Tag => ({ t: 'double', v });
export const str = (v: string): Tag => ({ t: 'string', v });
export const list = (v: Tag[]): ListTag => ({ t: 'list', v });
export const intArray = (v: number[]): Tag => ({ t: 'int_array', v: v.map((x) => x | 0) });
/** a compound of the entries given, in their order (as a TagValueOutput puts them) */
export function compound(entries?: Record<string, Tag | undefined | null> | Iterable<[string, Tag]>): Compound {
  const c: Compound = { t: 'compound', v: new Map() };
  if (!entries) return c;
  if (Symbol.iterator in Object(entries)) { for (const [k, v] of entries as Iterable<[string, Tag]>) c.v.set(k, v); }
  else for (const [k, v] of Object.entries(entries)) if (v) c.v.set(k, v);
  return c;
}
export const isNumeric = (t: Tag | undefined | null): t is NumericTag => !!t && (t.t === 'byte' || t.t === 'short' || t.t === 'int' || t.t === 'long' || t.t === 'float' || t.t === 'double');
export const isCollection = (t: Tag | undefined | null): t is Collection => !!t && (t.t === 'list' || t.t === 'byte_array' || t.t === 'int_array' || t.t === 'long_array');

// ---------------- NumericTag: the conversions of each kind (Mth.floor of a decimal, the low bits of a wider integer)
/** Java's (int) of a double: toward zero, NaN as 0, held to the range */
export const javaInt = (d: number): number => (Number.isNaN(d) ? 0 : d >= 2147483647 ? 2147483647 : d <= -2147483648 ? -2147483648 : Math.trunc(d));
/** Java's (long) of a double */
export function javaLong(d: number): bigint {
  if (Number.isNaN(d)) return 0n;
  if (d >= 9223372036854775807) return 9223372036854775807n; if (d <= -9223372036854775808) return -9223372036854775808n;
  return BigInt(Math.trunc(d));
}
const floor = (d: number) => javaInt(Math.floor(d));
export function intValue(t: NumericTag): number { return t.t === 'long' ? Number(BigInt.asIntN(32, t.v)) : t.t === 'float' || t.t === 'double' ? floor(t.v) : t.v; }
// (26.4: a float's long is its floor too, and a decimal's short and byte are held to their range, not cut to their low bits:
// Shorts.saturatedCast and SignedBytes.saturatedCast of the floor)
export function longValue(t: NumericTag): bigint { return t.t === 'long' ? t.v : t.t === 'float' || t.t === 'double' ? javaLong(Math.floor(t.v)) : BigInt(t.v); }
const saturated = (d: number, lo: number, hi: number) => { const v = Number(javaLong(Math.floor(d))); return v < lo ? lo : v > hi ? hi : v; };
export const shortValue = (t: NumericTag): number => (t.t === 'byte' || t.t === 'short' ? t.v : t.t === 'float' || t.t === 'double' ? saturated(t.v, -32768, 32767) : (intValue(t) << 16) >> 16);
export const byteValue = (t: NumericTag): number => (t.t === 'byte' ? t.v : t.t === 'float' || t.t === 'double' ? saturated(t.v, -128, 127) : (intValue(t) << 24) >> 24);
export const doubleValue = (t: NumericTag): number => (t.t === 'long' ? Number(t.v) : t.v);
export const floatValue = (t: NumericTag): number => Math.fround(doubleValue(t));

// ---------------- reading a compound (TagValueInput: any number will do where a number is read)
export const getTag = (c: Compound | null | undefined, k: string): Tag | undefined => c?.v.get(k);
export const getNum = (c: Compound | null | undefined, k: string): NumericTag | undefined => { const t = c?.v.get(k); return isNumeric(t) ? t : undefined; };
export const getBool = (c: Compound | null | undefined, k: string, d: boolean): boolean => { const n = getNum(c, k); return n ? byteValue(n) !== 0 : d; };
export const getInt = (c: Compound | null | undefined, k: string, d: number): number => { const n = getNum(c, k); return n ? intValue(n) : d; };
export const getShort = (c: Compound | null | undefined, k: string, d: number): number => { const n = getNum(c, k); return n ? shortValue(n) : d; };
export const getFloat = (c: Compound | null | undefined, k: string, d: number): number => { const n = getNum(c, k); return n ? floatValue(n) : d; };
export const getDouble = (c: Compound | null | undefined, k: string, d: number): number => { const n = getNum(c, k); return n ? doubleValue(n) : d; };
export const getString = (c: Compound | null | undefined, k: string): string | undefined => { const t = c?.v.get(k); return t?.t === 'string' ? t.v : undefined; };
export const getCompound = (c: Compound | null | undefined, k: string): Compound | undefined => { const t = c?.v.get(k); return t?.t === 'compound' ? t : undefined; };
export const getList = (c: Compound | null | undefined, k: string): Tag[] | undefined => { const t = c?.v.get(k); return t?.t === 'list' ? t.v : undefined; };

// ---------------- the HashMap a compound keeps its entries in
function javaHash(s: string): number { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h ^ (h >>> 16); }
/** the table of a HashMap grown to hold this many entries (16, doubled whenever three quarters are used) */
const grown = (n: number) => { let cap = 16; while (n > cap * 0.75) cap *= 2; return cap; };
const capOf = (c: Compound) => Math.max(c.cap ?? 0, grown(c.v.size));
/** CompoundTag.put */
export function put(c: Compound, k: string, v: Tag): Compound { c.v.set(k, v); return c; }
/** CompoundTag.remove (the table keeps its size) */
export function remove(c: Compound, k: string): boolean { if (!c.v.has(k)) return false; c.cap = capOf(c); c.v.delete(k); return true; }
/** the order a HashMap goes through its keys: by bucket of the table, then in the order they came */
export function keyOrder(c: Compound): string[] {
  const mask = capOf(c) - 1;
  return [...c.v.keys()].map((k, i) => ({ k, i, b: javaHash(k) & mask })).sort((a, b) => a.b - b.b || a.i - b.i).map((e) => e.k);
}

// ---------------- copies, equality, compareNbt, merge
export function copy<T extends Tag>(t: T): T {
  switch (t.t) {
    case 'list': return { t: 'list', v: t.v.map(copy) } as T;
    // (CompoundTag.copy: a new map, filled in the order the old one goes through its entries)
    case 'compound': { const c = compound(); for (const k of keyOrder(t)) c.v.set(k, copy(t.v.get(k)!)); return c as T; }
    case 'byte_array': case 'int_array': return { t: t.t, v: [...t.v] } as T;
    case 'long_array': return { t: 'long_array', v: [...t.v] } as T;
    default: return { ...t };
  }
}
export function equals(a: Tag | undefined | null, b: Tag | undefined | null): boolean {
  if (!a || !b) return !a && !b;
  if (a.t !== b.t) return false;
  switch (a.t) {
    case 'list': { const bv = (b as ListTag).v; return a.v.length === bv.length && a.v.every((x, i) => equals(x, bv[i])); }
    case 'byte_array': case 'int_array': case 'long_array': { const bv = b.v as unknown[]; return a.v.length === bv.length && (a.v as unknown[]).every((x, i) => x === bv[i]); }
    case 'compound': { const bm = (b as Compound).v; if (a.v.size !== bm.size) return false; for (const [k, x] of a.v) if (!equals(x, bm.get(k))) return false; return true; }
    // (Float.equals and Double.equals: by their bits, so NaN is itself and 0.0 is not -0.0)
    case 'float': case 'double': return Object.is(a.v, b.v);
    default: return a.v === b.v;
  }
}
/** NbtUtils.compareNbt: every key wanted is there and matches; with partial lists, each wanted element is somewhere in the list */
export function compareNbt(want: Tag | undefined | null, have: Tag | undefined | null, partial: boolean): boolean {
  if (want === have || !want) return true;
  if (!have || want.t !== have.t) return false;
  if (want.t === 'compound') { const h = (have as Compound).v; for (const [k, w] of want.v) if (!compareNbt(w, h.get(k), partial)) return false; return true; }
  if (want.t === 'list' && partial) {
    const h = (have as ListTag).v;
    if (!want.v.length) return !h.length;
    return want.v.every((w) => h.some((x) => compareNbt(w, x, partial)));
  }
  return equals(want, have);
}
/** CompoundTag.merge: what the other has goes in (a copy), compounds merged into each other */
export function merge(into: Compound, from: Compound): Compound {
  for (const k of keyOrder(from)) {
    const v = from.v.get(k)!, cur = into.v.get(k);
    if (v.t === 'compound' && cur?.t === 'compound') merge(cur, v); else put(into, k, copy(v));
  }
  return into;
}

// ---------------- kept in a save (JSON that keeps each kind, and the order of a compound's entries)
export function toJson(t: Tag): unknown {
  switch (t.t) {
    case 'long': return ['L', t.v.toString()];
    case 'long_array': return ['LA', t.v.map(String)];
    case 'list': return ['l', t.v.map(toJson)];
    case 'compound': return ['c', [...t.v].map(([k, v]) => [k, toJson(v)]), t.cap ?? 0];
    default: return [t.t, t.v];
  }
}
export function fromJson(j: unknown): Tag | null {
  if (!Array.isArray(j)) return null;
  const [k, v] = j as [string, any];
  switch (k) {
    case 'L': return long(BigInt(v));
    case 'LA': return { t: 'long_array', v: (v as string[]).map((x) => BigInt(x)) };
    case 'l': return list((v as unknown[]).map(fromJson).filter((x): x is Tag => !!x));
    case 'c': { const c = compound(); for (const [ek, ev] of v as [string, unknown][]) { const x = fromJson(ev); if (x) c.v.set(ek, x); } if (j[2]) c.cap = j[2]; return c; }
    case 'byte': case 'short': case 'int': case 'float': case 'double': return { t: k, v: Number(v) } as Tag;
    case 'string': return str(String(v));
    case 'byte_array': case 'int_array': return { t: k, v: (v as number[]).map(Number) } as Tag;
    default: return null;
  }
}
/** plain values as tags (whole numbers as ints, others as doubles), for the parts of the port that read plain values */
export function fromPlain(v: unknown): Tag {
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 2147483647 ? int(v) : double(v);
  if (typeof v === 'boolean') return byte(v);
  if (typeof v === 'string') return str(v);
  if (typeof v === 'bigint') return long(v);
  if (Array.isArray(v)) return list(v.map(fromPlain));
  if (v && typeof v === 'object') return compound(Object.entries(v as Record<string, unknown>).map(([k, x]): [string, Tag] => [k, fromPlain(x)]));
  return str(String(v));
}
/** the tag as the plain values older parts of the port read (objects, arrays, numbers, strings) */
export function plain(t: Tag): unknown {
  switch (t.t) {
    case 'long': return Number(t.v);
    case 'long_array': return t.v.map(Number);
    case 'list': return t.v.map(plain);
    case 'compound': { const o: Record<string, unknown> = {}; for (const [k, v] of t.v) o[k] = plain(v); return o; }
    default: return t.v;
  }
}

// ---------------- writing
/** Float.toString and Double.toString: the shortest digits that read back as the number, plain between 10^-3 and 10^7 */
export function javaNumber(v: number, isFloat: boolean): string {
  if (Number.isNaN(v)) return 'NaN';
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  let n = v;
  if (isFloat) for (let p = 1; p <= 9; p++) { const t = parseFloat(v.toPrecision(p)); if (Math.fround(t) === v) { n = t; break; } }
  const [m, e] = Math.abs(n).toExponential().split('e'), exp = parseInt(e, 10), digits = m.replace('.', ''), sign = v < 0 ? '-' : '', a = Math.abs(v);
  if (a >= 1e-3 && a < 1e7) {
    if (exp >= 0) { const whole = digits.slice(0, exp + 1).padEnd(exp + 1, '0'), frac = digits.slice(exp + 1); return sign + whole + '.' + (frac || '0'); }
    return sign + '0.' + '0'.repeat(-exp - 1) + digits;
  }
  return sign + digits[0] + '.' + (digits.slice(1) || '0') + 'E' + exp;
}
/** SnbtGrammar.escapeControlCharacters */
function escapeControl(c: string): string | null {
  switch (c) { case '\b': return 'b'; case '\t': return 't'; case '\n': return 'n'; case '\f': return 'f'; case '\r': return 'r'; }
  const n = c.charCodeAt(0); return n < 32 ? 'x' + n.toString(16).toUpperCase().padStart(2, '0') : null;
}
/** StringTag.quoteAndEscape: in double quotes, or in single quotes when a double quote comes before any single one */
export function quote(s: string): string {
  let q = '', out = '';
  for (const c of s) {
    if (c === '\\') out += '\\\\';
    else if (c === '"' || c === "'") { if (!q) q = c === '"' ? "'" : '"'; out += (q === c ? '\\' : '') + c; }
    else { const e = escapeControl(c); out += e !== null ? '\\' + e : c; }
  }
  q ||= '"'; return q + out + q;
}
const UNQUOTED_KEY = /^[A-Za-z._]+[A-Za-z0-9._+-]*$/, SIMPLE_VALUE = /^[A-Za-z0-9._+-]+$/;
/** Tag.toString (StringTagVisitor): the keys sorted, nothing between the parts */
export function snbt(t: Tag): string {
  switch (t.t) {
    case 'byte': return t.v + 'b'; case 'short': return t.v + 's'; case 'int': return String(t.v); case 'long': return t.v + 'L';
    case 'float': return javaNumber(t.v, true) + 'f'; case 'double': return javaNumber(t.v, false) + 'd'; case 'string': return quote(t.v);
    case 'byte_array': return '[B;' + t.v.map((x) => x + 'B').join(',') + ']';
    case 'int_array': return '[I;' + t.v.join(',') + ']';
    case 'long_array': return '[L;' + t.v.map((x) => x + 'L').join(',') + ']';
    case 'list': return '[' + t.v.map(snbt).join(',') + ']';
    case 'compound': return '{' + [...t.v.keys()].sort(javaCompare).map((k) => (!/^(true|false)$/i.test(k) && UNQUOTED_KEY.test(k) ? k : quote(k)) + ':' + snbt(t.v.get(k)!)).join(',') + '}';
  }
}
/** String.compareTo: by UTF-16 code units */
export const javaCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** NbtUtils.toPrettyComponent (TextComponentTagVisitor, RichStyling): keys aqua, strings green, numbers gold and their suffix red */
export function pretty(t: Tag, depth = 0): string {
  const R = '§r', NUM = (v: string) => '§6' + v + R, SUF = (s: string) => '§c' + s + R, FOLD = '§7<...>' + R;
  switch (t.t) {
    case 'byte': return NUM(String(t.v)) + SUF('b'); case 'short': return NUM(String(t.v)) + SUF('s'); case 'int': return NUM(String(t.v)); case 'long': return NUM(String(t.v)) + SUF('L');
    case 'float': return NUM(javaNumber(t.v, true)) + SUF('f'); case 'double': return NUM(javaNumber(t.v, false)) + SUF('d');
    case 'string': { const q = quote(t.v); return q[0] + '§a' + q.slice(1, -1) + R + q[0]; }
    case 'byte_array': case 'int_array': case 'long_array': {
      const [pre, suf] = t.t === 'byte_array' ? ['B', 'b'] : t.t === 'int_array' ? ['I', ''] : ['L', 'L'], data = t.v as (number | bigint)[];
      let s = '[' + SUF(pre) + ';';
      for (let i = 0; i < data.length && i < 128; i++) { s += ' ' + NUM(String(data[i])) + (suf ? SUF(suf) : ''); if (i !== data.length - 1) s += ','; }
      return s + (data.length > 128 ? FOLD : '') + ']';
    }
    case 'list': {
      if (!t.v.length) return '[]';
      if (depth >= 64) return '[' + FOLD + ']';
      // (under eight elements with one that is no number: each written after a space, at most 128 of them)
      const wrap = t.v.length < 8 && t.v.some((x) => !isNumeric(x)), n = wrap ? Math.min(t.v.length, 128) : t.v.length;
      return '[' + t.v.slice(0, n).map((x) => pretty(x, depth + 1)).join(', ') + (wrap && t.v.length > 128 ? FOLD : '') + ']';
    }
    case 'compound': {
      if (!t.v.size) return '{}';
      if (depth >= 64) return '{' + FOLD + '}';
      return '{' + keyOrder(t).map((k) => {
        const key = SIMPLE_VALUE.test(k) ? '§b' + k + R : (() => { const q = quote(k); return q[0] + '§b' + q.slice(1, -1) + R + q[0]; })();
        return key + ': ' + pretty(t.v.get(k)!, depth + 1);
      }).join(', ') + '}';
    }
  }
}

// ---------------- reading (SnbtGrammar)
/** a syntax error of SNBT: the key of its message and where it is */
export class SnbtSyntax extends Error { constructor(readonly key: string, readonly args: (string | number)[], readonly at: number) { super(key); } }
const UNQUOTED_CHAR = /[0-9A-Za-z_\-.+]/;
const NUMBER_START = /[+\-.0-9]/;
type IntSuffix = { signed?: boolean; type?: 'b' | 's' | 'i' | 'l' };
export class SnbtParser {
  pos: number;
  constructor(readonly s: string, at = 0) { this.pos = at; }
  private ws() { while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) this.pos++; }
  private fail(key: string, ...args: (string | number)[]): never { throw new SnbtSyntax(key, args, this.pos); }
  /** a character term: after whitespace */
  private char(c: string): boolean { this.ws(); if (this.s[this.pos] === c) { this.pos++; return true; } return false; }
  private expect(c: string) { if (!this.char(c)) this.fail('parsing.expected', c); }
  value(): Tag {
    this.ws();
    const c = this.s[this.pos] ?? '';
    if (NUMBER_START.test(c)) { const n = this.number(); if (n) return n; }
    if (c === '"' || c === "'") return str(this.quoted());
    if (c === '{') return this.compound();
    if (c === '[') return this.listOrArray();
    return this.unquotedOrBuiltin();
  }
  compound(): Compound {
    this.expect('{');
    const out = compound();
    if (this.char('}')) return out;
    for (;;) {
      this.ws();
      const at = this.pos, c = this.s[this.pos];
      const key = c === '"' || c === "'" ? this.quoted() : this.unquoted();
      this.expect(':');
      const v = this.value();
      if (!key) { this.pos = at; this.fail('snbt.parser.empty_key'); }
      put(out, key, v);
      if (this.char(',')) { if (this.char('}')) return out; continue; }
      this.expect('}'); return out;
    }
  }
  private listOrArray(): Tag {
    this.expect('[');
    this.ws();
    const m = /^([BIL])\s*;/.exec(this.s.slice(this.pos));
    if (m) {
      this.pos += m[0].length;
      const items: { v: bigint; signedType: string; at: number }[] = [];
      const prefix = m[1], allowed = prefix === 'B' ? ['b'] : prefix === 'I' ? ['i', 'b', 's'] : ['l', 'b', 's', 'i'];
      if (!this.char(']')) for (;;) {
        this.ws(); const at = this.pos, lit = this.integer();
        if (!lit) this.fail('snbt.parser.expected_integer_type');
        const type = lit.suffix.type ?? allowed[0];
        if (!allowed.includes(type)) { this.pos = at; this.fail('snbt.parser.invalid_array_element_type'); }
        items.push({ v: this.makeInteger(lit, type, at), signedType: type, at });
        if (this.char(',')) { if (this.char(']')) break; continue; }
        this.expect(']'); break;
      }
      if (prefix === 'B') return { t: 'byte_array', v: items.map((x) => Number(BigInt.asIntN(8, x.v))) };
      if (prefix === 'I') return { t: 'int_array', v: items.map((x) => Number(BigInt.asIntN(32, x.v))) };
      return { t: 'long_array', v: items.map((x) => BigInt.asIntN(64, x.v)) };
    }
    const items: Tag[] = [];
    if (!this.char(']')) for (;;) {
      items.push(this.value());
      if (this.char(',')) { if (this.char(']')) break; continue; }
      this.expect(']'); break;
    }
    return list(items);
  }
  /** a quoted string (the escapes \b \s \t \n \f \r \\ \' \" \xHH \uHHHH \UHHHHHHHH) */
  quoted(): string {
    this.ws();
    const q = this.s[this.pos++]; let out = '';
    while (this.pos < this.s.length) {
      const c = this.s[this.pos++];
      if (c === q) return out;
      if (c !== '\\') { out += c; continue; }
      const e = this.s[this.pos++];
      const hex = (n: number) => {
        const h = this.s.slice(this.pos, this.pos + n);
        if (h.length !== n || !/^[0-9a-fA-F]+$/.test(h)) this.fail('snbt.parser.expected_hex_escape', n);
        this.pos += n; const cp = parseInt(h, 16);
        if (cp > 0x10ffff) this.fail('snbt.parser.invalid_codepoint', 'U+' + h.toUpperCase().padStart(8, '0'));
        return String.fromCodePoint(cp);
      };
      const simple: Record<string, string> = { b: '\b', s: ' ', t: '\t', n: '\n', f: '\f', r: '\r', '\\': '\\', "'": "'", '"': '"' };
      if (e !== undefined && e in simple) out += simple[e];
      else if (e === 'x') out += hex(2); else if (e === 'u') out += hex(4); else if (e === 'U') out += hex(8);
      else { this.pos--; this.fail('snbt.parser.invalid_string_contents'); }
    }
    this.fail('parsing.expected', q);
  }
  private unquoted(): string { const st = this.pos; while (this.pos < this.s.length && UNQUOTED_CHAR.test(this.s[this.pos])) this.pos++; return this.s.slice(st, this.pos); }
  private unquotedOrBuiltin(): Tag {
    this.ws();
    const st = this.pos, w = this.unquoted();
    if (!w) this.fail('snbt.parser.expected_unquoted_string');
    let args: Tag[] | null = null;
    if (this.char('(')) {
      args = [];
      if (!this.char(')')) for (;;) {
        args.push(this.value());
        if (this.char(',')) { if (this.char(')')) break; continue; }
        this.expect(')'); break;
      }
    }
    if (NUMBER_START.test(w[0])) { this.pos = st; this.fail('snbt.parser.invalid_unquoted_start'); }
    if (args) {
      // SnbtOperations: bool(x) and uuid("...")
      if (w === 'bool' && args.length === 1) {
        const a = args[0]; if (isNumeric(a)) return byte(doubleValue(a) !== 0);
        this.fail('snbt.parser.expected_number_or_boolean');
      }
      if (w === 'uuid' && args.length === 1) {
        const a = args[0], ints = a.t === 'string' ? uuidInts(a.v) : null;
        if (!ints) this.fail('snbt.parser.expected_string_uuid');
        return intArray(ints!);
      }
      this.fail('snbt.parser.no_such_operation', w + '/' + args.length);
    }
    if (/^true$/i.test(w)) return byte(1);
    if (/^false$/i.test(w)) return byte(0);
    return str(w);
  }
  /** a number: a decimal one first, then an integer; null when there is neither (the caller reads on as text) */
  private number(): Tag | null {
    const st = this.pos;
    const f = this.decimal(); if (f) return f;
    this.pos = st;
    const lit = this.integer();
    if (lit) return this.integerTag(lit, st);
    this.pos = st; return null;
  }
  private run(re: RegExp, errKey: string): string | null {
    const st = this.pos; while (this.pos < this.s.length && re.test(this.s[this.pos])) this.pos++;
    const r = this.s.slice(st, this.pos);
    if (!r) return null;
    if (r.startsWith('_') || r.endsWith('_')) { this.pos = r.startsWith('_') ? st : this.pos - 1; this.fail('snbt.parser.undescore_not_allowed'); }
    void errKey; return r;
  }
  private sign(): '' | '-' { this.ws(); const c = this.s[this.pos]; if (c === '+') { this.pos++; return ''; } if (c === '-') { this.pos++; return '-'; } return ''; }
  private decimal(): Tag | null {
    const sign = this.sign(), dec = /[0-9_]/;
    const st = this.pos;
    let whole: string | null = this.run(dec, 'decimal'), frac: string | null = null, exp: string | null = null, type: string | null = null, dot = false;
    const expPart = () => {
      const at = this.pos; if (!this.char('e') && !this.char('E')) return null;
      const es = this.sign(), ed = this.run(dec, 'decimal'); if (ed === null) { this.pos = at; return null; } return es + ed;
    };
    const typeSuffix = () => { this.ws(); const c = this.s[this.pos]; if (c && /[fFdD]/.test(c)) { this.pos++; return c.toLowerCase(); } return null; };
    if (whole !== null && this.s[this.pos] === '.') { this.pos++; dot = true; frac = this.run(dec, 'decimal'); exp = expPart(); type = typeSuffix(); }
    else if (whole === null && this.s[this.pos] === '.') { this.pos++; dot = true; frac = this.run(dec, 'decimal'); if (frac === null) { this.fail('snbt.parser.expected_decimal_numeral'); } exp = expPart(); type = typeSuffix(); }
    else if (whole !== null) { exp = expPart(); type = typeSuffix(); if (exp === null && type === null) return null; }
    else return null;
    void dot; void st;
    const text = sign + (whole ?? '').replace(/_/g, '') + (frac !== null ? '.' + frac.replace(/_/g, '') : '') + (exp !== null ? 'e' + exp.replace(/_/g, '') : '');
    const v = parseFloat(text.startsWith('.') || text.startsWith('-.') ? text.replace('.', '0.') : text);
    if (type === 'f') { const fv = Math.fround(v); if (!Number.isFinite(fv)) this.fail('snbt.parser.infinity_not_allowed'); return float(fv); }
    if (!Number.isFinite(v)) this.fail('snbt.parser.infinity_not_allowed');
    return double(v);
  }
  private integer(): { sign: '' | '-'; base: 2 | 10 | 16; digits: string; suffix: IntSuffix } | null {
    const sign = this.sign(); let base: 2 | 10 | 16 = 10, digits: string | null;
    if (this.s[this.pos] === '0') {
      this.pos++;
      const c = this.s[this.pos];
      if (c === 'x' || c === 'X') { this.pos++; base = 16; digits = this.run(/[0-9a-fA-F_]/, 'hex'); if (digits === null) this.fail('snbt.parser.expected_hex_numeral'); }
      else if ((c === 'b' || c === 'B') && /[01_]/.test(this.s[this.pos + 1] ?? '')) { this.pos++; base = 2; digits = this.run(/[01_]/, 'binary'); }
      else if (/[0-9_]/.test(c ?? '')) { this.run(/[0-9_]/, 'decimal'); this.fail('snbt.parser.leading_zero_not_allowed'); }
      else digits = '0';
    } else { digits = this.run(/[0-9_]/, 'decimal'); if (digits === null) return null; }
    return { sign, base, digits: digits!, suffix: this.intSuffix() };
  }
  private intSuffix(): IntSuffix {
    const at = this.pos; this.ws();
    const c = this.s[this.pos]?.toLowerCase(), n = this.s[this.pos + 1]?.toLowerCase(), type = (x?: string) => (x && 'bsil'.includes(x) ? (x as IntSuffix['type']) : undefined);
    if (c === 'u' && type(n)) { this.pos += 2; return { signed: false, type: type(n) }; }
    if (c === 's' && type(n)) { this.pos += 2; return { signed: true, type: type(n) }; }
    if (type(c)) { this.pos++; return { type: type(c) }; }
    this.pos = at; return {};
  }
  private integerTag(lit: { sign: '' | '-'; base: 2 | 10 | 16; digits: string; suffix: IntSuffix }, at: number): Tag {
    const type = lit.suffix.type ?? 'i', v = this.makeInteger(lit, type, at);
    return type === 'b' ? byte(Number(BigInt.asIntN(8, v))) : type === 's' ? short(Number(BigInt.asIntN(16, v))) : type === 'l' ? long(v) : int(Number(BigInt.asIntN(32, v)));
  }
  /** IntegerLiteral.create: signed by default in base ten, unsigned otherwise; out of its range it is an error (Java's own words) */
  private makeInteger(lit: { sign: '' | '-'; base: 2 | 10 | 16; digits: string; suffix: IntSuffix }, type: string, at: number): bigint {
    const signed = lit.suffix.signed ?? lit.base === 10;
    if (!signed && lit.sign === '-') { this.pos = at; this.fail('snbt.parser.expected_non_negative_number'); }
    const clean = lit.digits.replace(/_/g, ''), text = lit.sign + clean;
    const v = BigInt(lit.sign === '-' ? -1 : 1) * BigInt((lit.base === 16 ? '0x' : lit.base === 2 ? '0b' : '') + clean);
    const bits = type === 'b' ? 8 : type === 's' ? 16 : type === 'l' ? 64 : 32;
    const err = (msg: string): never => { this.pos = at; this.fail('snbt.parser.number_parse_failure', msg); };
    if (signed) {
      const lo = -(1n << BigInt(bits - 1)), hi = (1n << BigInt(bits - 1)) - 1n;
      if (v < lo || v > hi) err(bits <= 16 ? `Value out of range. Value:"${text}" Radix:${lit.base}` : `For input string: "${text}"` + (lit.base === 10 ? '' : ' under radix ' + lit.base));
    } else {
      const hi = (1n << BigInt(bits)) - 1n;
      if (v > hi) err(bits === 8 ? 'out of range: ' + v : bits === 16 ? 'out of range: ' + v : `String value ${clean} exceeds range of unsigned ${bits === 32 ? 'int' : 'long'}.`);
    }
    return v;
  }
}
/** UUID.fromString, then UUIDUtil.uuidToIntArray; null for text that is no UUID */
export function uuidInts(s: string): number[] | null {
  const parts = s.split('-');
  if (parts.length !== 5 || s.length > 36 || parts.some((p) => !/^[0-9a-fA-F]+$/.test(p))) return null;
  const [a, b, c, d, e] = parts.map((p) => BigInt('0x' + p));
  const most = BigInt.asUintN(64, (BigInt.asUintN(32, a) << 32n) | (BigInt.asUintN(16, b) << 16n) | BigInt.asUintN(16, c));
  const least = BigInt.asUintN(64, (BigInt.asUintN(16, d) << 48n) | BigInt.asUintN(48, e));
  return [most >> 32n, most, least >> 32n, least].map((x) => Number(BigInt.asIntN(32, x)));
}
/** a whole SNBT text (TagParser.parseFully) */
export function parseTag(text: string): Tag {
  const p = new SnbtParser(text); const t = p.value();
  if (text.slice(p.pos).trim()) throw new SnbtSyntax('argument.nbt.trailing', [], p.pos);
  return t;
}
/** TagParser.parseCompoundAsArgument: a compound, from where the reader stands */
export function readCompound(s: string, at: number): { tag: Compound; end: number } {
  const p = new SnbtParser(s, at), t = p.value();
  if (t.t !== 'compound') throw new SnbtSyntax('argument.nbt.expected.compound', [], p.pos);
  return { tag: t, end: p.pos };
}
export function readTag(s: string, at: number): { tag: Tag; end: number } { const p = new SnbtParser(s, at), t = p.value(); return { tag: t, end: p.pos }; }

// ---------------- NBT paths (NbtPathArgument)
type PathNode =
  | { k: 'child'; name: string } | { k: 'matchObject'; name: string; pattern: Compound } | { k: 'matchRoot'; pattern: Compound }
  | { k: 'index'; i: number } | { k: 'all' } | { k: 'matchElement'; pattern: Compound };
/** a command error of a path: the key of its message, its arguments, and where in the text (for those read with context) */
export class PathError extends Error { constructor(readonly key: string, readonly args: (string | number)[], readonly at = -1) { super(key); } }
/** CollectionTag.addTag: a list takes anything; an array any number, as its own kind */
function addTag(c: Collection, i: number, t: Tag): boolean {
  if (i < 0 || i > c.v.length) throw new RangeError('index');
  if (c.t === 'list') { c.v.splice(i, 0, t); return true; }
  if (!isNumeric(t)) return false;
  if (c.t === 'byte_array') c.v.splice(i, 0, byteValue(t)); else if (c.t === 'int_array') c.v.splice(i, 0, intValue(t)); else c.v.splice(i, 0, longValue(t));
  return true;
}
function setTag(c: Collection, i: number, t: Tag): boolean {
  if (c.t === 'list') { c.v[i] = t; return true; }
  if (!isNumeric(t)) return false;
  if (c.t === 'byte_array') c.v[i] = byteValue(t); else if (c.t === 'int_array') c.v[i] = intValue(t); else c.v[i] = longValue(t);
  return true;
}
/** an element of a list or array as a tag */
export function elementAt(c: Collection, i: number): Tag {
  if (c.t === 'list') return c.v[i];
  if (c.t === 'byte_array') return byte(c.v[i]); if (c.t === 'int_array') return int(c.v[i]); return long(c.v[i]);
}
const elements = (c: Collection): Tag[] => (c.t === 'list' ? c.v : c.v.map((_, i) => elementAt(c, i)));
export class NbtPath {
  constructor(readonly text: string, private nodes: PathNode[], private ends: number[]) {}
  toString() { return this.text; }
  /** NbtPathArgument.parse (errors with the place they were found) */
  static parse(s: string, at: number): { path: NbtPath; end: number } {
    const nodes: PathNode[] = [], ends: number[] = []; let pos = at, first = true;
    const fail = (key: string, ...a: (string | number)[]): never => { throw new PathError(key, a, pos); };
    const pattern = (): Compound => { const r = readCompound(s, pos); pos = r.end; return r.tag; };
    const object = (name: string): PathNode => { if (!name) fail('arguments.nbtpath.node.invalid'); if (s[pos] === '{') return { k: 'matchObject', name, pattern: pattern() }; return { k: 'child', name }; };
    while (pos < s.length && s[pos] !== ' ') {
      const c = s[pos];
      let node: PathNode;
      if (c === '"' || c === "'") node = object(readQuoted(s, pos, (p) => (pos = p)));
      else if (c === '[') {
        pos++;
        if (s[pos] === '{') { node = { k: 'matchElement', pattern: pattern() }; if (s[pos] !== ']') fail('parsing.expected', ']'); pos++; }
        else if (s[pos] === ']') { pos++; node = { k: 'all' }; }
        else {
          const m = /^[0-9.+-]+/.exec(s.slice(pos));
          if (!m) fail('parsing.int.expected');
          if (!/^[+-]?\d+$/.test(m![0])) fail('parsing.int.invalid', m![0]);
          pos += m![0].length; if (s[pos] !== ']') fail('parsing.expected', ']'); pos++;
          node = { k: 'index', i: parseInt(m![0], 10) | 0 };
        }
      } else if (c === '{') { if (!first) fail('arguments.nbtpath.node.invalid'); node = { k: 'matchRoot', pattern: pattern() }; }
      else { const st = pos; while (pos < s.length && !' "\'[].{}'.includes(s[pos])) pos++; if (pos === st) fail('arguments.nbtpath.node.invalid'); node = object(s.slice(st, pos)); }
      nodes.push(node); ends.push(pos - at); first = false;
      if (pos < s.length) { const n = s[pos]; if (n !== ' ' && n !== '[' && n !== '{') { if (n !== '.') fail('parsing.expected', '.'); pos++; } }
    }
    return { path: new NbtPath(s.slice(at, pos), nodes, ends), end: pos };
  }
  private getTag(n: PathNode, parent: Tag, out: Tag[]) {
    switch (n.k) {
      case 'child': if (parent.t === 'compound') { const r = parent.v.get(n.name); if (r) out.push(r); } break;
      case 'matchObject': if (parent.t === 'compound') { const r = parent.v.get(n.name); if (r && compareNbt(n.pattern, r, true)) out.push(r); } break;
      case 'matchRoot': if (parent.t === 'compound' && compareNbt(n.pattern, parent, true)) out.push(parent); break;
      case 'index': if (isCollection(parent)) { const i = n.i < 0 ? parent.v.length + n.i : n.i; if (i >= 0 && i < parent.v.length) out.push(elementAt(parent, i)); } break;
      case 'all': if (isCollection(parent)) out.push(...elements(parent)); break;
      case 'matchElement': if (parent.t === 'list') for (const x of parent.v) if (compareNbt(n.pattern, x, true)) out.push(x); break;
    }
  }
  private getOrCreateTag(n: PathNode, parent: Tag, child: () => Tag, out: Tag[]) {
    switch (n.k) {
      case 'child': if (parent.t === 'compound') { let r = parent.v.get(n.name); if (!r) put(parent, n.name, (r = child())); out.push(r); } break;
      case 'matchObject': if (parent.t === 'compound') { const r = parent.v.get(n.name); if (!r) { const c = copy(n.pattern); put(parent, n.name, c); out.push(c); } else if (compareNbt(n.pattern, r, true)) out.push(r); } break;
      case 'all': if (isCollection(parent)) { if (!parent.v.length) { const r = child(); if (addTag(parent, 0, r)) out.push(r); } else out.push(...elements(parent)); } break;
      case 'matchElement': if (parent.t === 'list') { let found = false; for (const x of parent.v) if (compareNbt(n.pattern, x, true)) { out.push(x); found = true; } if (!found) { const c = copy(n.pattern); parent.v.push(c); out.push(c); } } break;
      default: this.getTag(n, parent, out);
    }
  }
  private preferredParent(n: PathNode): Tag { return n.k === 'index' || n.k === 'all' || n.k === 'matchElement' ? list([]) : compound(); }
  private setNode(n: PathNode, parent: Tag, add: () => Tag): number {
    switch (n.k) {
      case 'child': if (parent.t === 'compound') { const nv = add(), prev = parent.v.get(n.name); put(parent, n.name, nv); return equals(nv, prev) ? 0 : 1; } return 0;
      case 'matchObject': if (parent.t === 'compound') { const cur = parent.v.get(n.name); if (cur && compareNbt(n.pattern, cur, true)) { const nv = add(); if (!equals(nv, cur)) { put(parent, n.name, nv); return 1; } } } return 0;
      case 'index': if (isCollection(parent)) { const i = n.i < 0 ? parent.v.length + n.i : n.i; if (i >= 0 && i < parent.v.length) { const prev = elementAt(parent, i), nv = add(); if (!equals(nv, prev) && setTag(parent, i, nv)) return 1; } } return 0;
      case 'all': {
        if (!isCollection(parent)) return 0;
        const size = parent.v.length; if (!size) { addTag(parent, 0, add()); return 1; }
        const nv = add(); let same = 0; for (let i = 0; i < size; i++) if (equals(nv, elementAt(parent, i))) same++;
        const changed = size - same; if (!changed) return 0;
        parent.v.length = 0; if (!addTag(parent, 0, nv)) return 0;
        for (let i = 1; i < size; i++) addTag(parent, i, add());
        return changed;
      }
      case 'matchElement': {
        if (parent.t !== 'list') return 0;
        if (!parent.v.length) { parent.v.push(add()); return 1; }
        let changed = 0; for (let i = 0; i < parent.v.length; i++) if (compareNbt(n.pattern, parent.v[i], true)) { const nv = add(); if (!equals(nv, parent.v[i])) { parent.v[i] = nv; changed++; } }
        return changed;
      }
      default: return 0;
    }
  }
  private removeNode(n: PathNode, parent: Tag): number {
    switch (n.k) {
      case 'child': return parent.t === 'compound' && remove(parent, n.name) ? 1 : 0;
      case 'matchObject': if (parent.t === 'compound') { const cur = parent.v.get(n.name); if (cur && compareNbt(n.pattern, cur, true)) { remove(parent, n.name); return 1; } } return 0;
      case 'index': if (isCollection(parent)) { const i = n.i < 0 ? parent.v.length + n.i : n.i; if (i >= 0 && i < parent.v.length) { parent.v.splice(i, 1); return 1; } } return 0;
      case 'all': if (isCollection(parent) && parent.v.length) { const k = parent.v.length; parent.v.length = 0; return k; } return 0;
      case 'matchElement': { if (parent.t !== 'list') return 0; let k = 0; for (let i = parent.v.length - 1; i >= 0; i--) if (compareNbt(n.pattern, parent.v[i], true)) { parent.v.splice(i, 1); k++; } return k; }
      default: return 0;
    }
  }
  private notFound(i: number) { return new PathError('arguments.nbtpath.nothing_found', [this.text.slice(0, this.ends[i])]); }
  /** NbtPath.get: what the path names (an error when nothing) */
  get(root: Tag): Tag[] {
    let cur = [root];
    this.nodes.forEach((n, i) => { const out: Tag[] = []; for (const t of cur) this.getTag(n, t, out); cur = out; if (!cur.length) throw this.notFound(i); });
    return cur;
  }
  /** NbtPath.countMatching */
  count(root: Tag): number {
    let cur = [root];
    for (const n of this.nodes) { const out: Tag[] = []; for (const t of cur) this.getTag(n, t, out); cur = out; if (!cur.length) return 0; }
    return cur.length;
  }
  private parents(root: Tag): Tag[] {
    let cur = [root];
    for (let i = 0; i < this.nodes.length - 1; i++) {
      const next = this.nodes[i + 1], out: Tag[] = [];
      for (const t of cur) this.getOrCreateTag(this.nodes[i], t, () => this.preferredParent(next), out);
      cur = out; if (!cur.length) throw this.notFound(i);
    }
    return cur;
  }
  /** NbtPath.getOrCreate */
  getOrCreate(root: Tag, make: () => Tag): Tag[] { const last = this.nodes[this.nodes.length - 1], out: Tag[] = []; for (const t of this.parents(root)) this.getOrCreateTag(last, t, make, out); return out; }
  /** NbtPath.set: the value at each place the path names (copies after the first) */
  set(root: Tag, value: Tag): number {
    if (tooDeep(value, this.nodes.length)) throw new PathError('arguments.nbtpath.too_deep', []);
    const first = copy(value); let used = false;
    const parents = this.parents(root), last = this.nodes[this.nodes.length - 1];
    return parents.reduce((n, p) => n + this.setNode(last, p, () => (used ? copy(first) : ((used = true), first))), 0);
  }
  /** NbtPath.insert: into each list it names, at the index (from the end when negative) */
  insert(index: number, root: Tag, values: Tag[]): number {
    const vals = values.map((v) => { const c = copy(v); if (tooDeep(c, this.nodes.length)) throw new PathError('arguments.nbtpath.too_deep', []); return c; });
    let n = 0, usedFirst = false;
    for (const target of this.getOrCreate(root, () => list([]))) {
      if (!isCollection(target)) throw new PathError('commands.data.modify.expected_list', [snbt(target)]);
      let at = index < 0 ? target.v.length + index + 1 : index, modified = false;
      for (const v of vals) {
        try { if (addTag(target, at, usedFirst ? copy(v) : v)) { at++; modified = true; } } catch { throw new PathError('commands.data.modify.invalid_index', [at]); }
      }
      usedFirst = true; if (modified) n++;
    }
    return n;
  }
  /** NbtPath.remove */
  remove(root: Tag): number {
    let cur = [root];
    for (let i = 0; i < this.nodes.length - 1; i++) { const out: Tag[] = []; for (const t of cur) this.getTag(this.nodes[i], t, out); cur = out; }
    const last = this.nodes[this.nodes.length - 1];
    return cur.reduce((n, p) => n + this.removeNode(last, p), 0);
  }
}
/** Brigadier's readString: a quoted string with \\ and its quote escaped */
function readQuoted(s: string, at: number, done: (p: number) => void): string {
  const q = s[at]; let pos = at + 1, out = '', esc = false;
  while (pos < s.length) {
    const c = s[pos++];
    if (esc) { if (c !== q && c !== '\\') throw new PathError('parsing.quote.escape', [c], pos - 1); out += c; esc = false; }
    else if (c === '\\') esc = true;
    else if (c === q) { done(pos); return out; }
    else out += c;
  }
  throw new PathError('parsing.quote.expected.end', [], pos);
}
/** NbtPath.isTooDeep: 512 levels at the most */
export function tooDeep(t: Tag, depth: number): boolean {
  if (depth >= 512) return true;
  if (t.t === 'compound') { for (const x of t.v.values()) if (tooDeep(x, depth + 1)) return true; }
  else if (t.t === 'list') { for (const x of t.v) if (tooDeep(x, depth + 1)) return true; }
  return false;
}
