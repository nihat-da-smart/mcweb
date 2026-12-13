import type { ItemStack } from './items';

// SNBT (SnbtGrammar): the text form of NBT that commands take, read into plain values: a compound becomes an object, a list or
// a typed array an array, a number (whatever its suffix) a number, true and false 1 and 0, and a string a string.

export class SnbtError extends Error {
  constructor(message: string, public pos: number) { super(message); }
}

const UNQUOTED = /[0-9A-Za-z_\-.+]/;

export class SnbtReader {
  pos = 0;
  constructor(public text: string) {}
  private ws() { while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) this.pos++; }
  private peek(): string { this.ws(); return this.text[this.pos] ?? ''; }
  private expect(c: string) { if (this.peek() !== c) throw new SnbtError(`Expected '${c}'`, this.pos); this.pos++; }
  /** one value, from where the reader is */
  value(): unknown {
    const c = this.peek();
    if (c === '{') return this.compound();
    if (c === '[') return this.list();
    if (c === '"' || c === "'") return this.quoted();
    return this.literal();
  }
  compound(): Record<string, unknown> {
    this.expect('{');
    const out: Record<string, unknown> = {};
    if (this.peek() === '}') { this.pos++; return out; }
    for (;;) {
      const c = this.peek(), key = c === '"' || c === "'" ? this.quoted() : this.word();
      if (!key && c !== '"' && c !== "'") throw new SnbtError('Expected key', this.pos);
      this.expect(':');
      out[key] = this.value();
      const n = this.peek();
      if (n === ',') { this.pos++; if (this.peek() === '}') { this.pos++; return out; } continue; }
      if (n === '}') { this.pos++; return out; }
      throw new SnbtError("Expected '}'", this.pos);
    }
  }
  private list(): unknown[] {
    this.expect('[');
    // [B; ...], [I; ...], [L; ...]: arrays of numbers
    const m = /^([BIL])\s*;/.exec(this.text.slice(this.pos));
    if (m) this.pos += m[0].length;
    const out: unknown[] = [];
    if (this.peek() === ']') { this.pos++; return out; }
    for (;;) {
      out.push(this.value());
      const n = this.peek();
      if (n === ',') { this.pos++; if (this.peek() === ']') { this.pos++; return out; } continue; }
      if (n === ']') { this.pos++; return out; }
      throw new SnbtError("Expected ']'", this.pos);
    }
  }
  private quoted(): string {
    const q = this.text[this.pos++]; let s = '';
    while (this.pos < this.text.length) {
      const c = this.text[this.pos++];
      if (c === q) return s;
      if (c !== '\\') { s += c; continue; }
      const e = this.text[this.pos++];
      if (e === 'n') s += '\n'; else if (e === 't') s += '\t'; else if (e === 'r') s += '\r'; else if (e === 'b') s += '\b'; else if (e === 'f') s += '\f'; else if (e === 's') s += ' ';
      else if (e === 'x' || e === 'u' || e === 'U') {
        const n = e === 'x' ? 2 : e === 'u' ? 4 : 8, hex = this.text.slice(this.pos, this.pos + n);
        if (!new RegExp(`^[0-9a-fA-F]{${n}}$`).test(hex)) throw new SnbtError('Invalid escape', this.pos);
        s += String.fromCodePoint(parseInt(hex, 16)); this.pos += n;
      } else if (e === '\\' || e === '"' || e === "'") s += e;
      else throw new SnbtError('Invalid escape', this.pos - 1);
    }
    throw new SnbtError('Unterminated string', this.pos);
  }
  private word(): string {
    this.ws(); const at = this.pos;
    while (this.pos < this.text.length && UNQUOTED.test(this.text[this.pos])) this.pos++;
    return this.text.slice(at, this.pos);
  }
  /** a number with its suffix, true or false, or a bare word */
  private literal(): unknown {
    const at = this.pos, w = this.word();
    if (!w) throw new SnbtError('Expected value', at);
    if (w === 'true') return 1;
    if (w === 'false') return 0;
    const n = number(w);
    return n ?? w;
  }
}

/** a number the way SNBT writes one: signs, underscores, hex and binary, exponents, and the type suffixes */
function number(w: string): number | null {
  let s = w.replace(/_/g, '');
  const m = /^([-+]?)(0x[0-9a-fA-F]+|0b[01]+)([us]?[bsil])?$/i.exec(s);
  if (m) { const v = m[2][1].toLowerCase() === 'x' ? parseInt(m[2].slice(2), 16) : parseInt(m[2].slice(2), 2); return m[1] === '-' ? -v : v; }
  const d = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(?:[us]?[bsil]|[fd])?$/i.exec(s);
  return d ? Number(d[1]) : null;
}

/** a whole compound (and nothing after it) */
export function parseCompound(text: string): Record<string, unknown> {
  const r = new SnbtReader(text), v = r.compound();
  if (text.slice(r.pos).trim()) throw new SnbtError('Unexpected trailing data', r.pos);
  return v;
}

/** the plain text of a text component as SNBT gives it: a string, a compound with text and extra, or a list of parts */
export function plainText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (typeof c === 'number') return String(c);
  if (Array.isArray(c)) return c.map(plainText).join('');
  if (c && typeof c === 'object') {
    const o = c as Record<string, unknown>;
    let s = typeof o.text === 'string' ? o.text : typeof o[''] === 'string' ? (o[''] as string) : typeof o.translate === 'string' ? (o.fallback as string | undefined) ?? (o.translate as string) : '';
    if (Array.isArray(o.extra)) s += o.extra.map(plainText).join('');
    return s;
  }
  return '';
}

/**
 * ItemStack.CODEC as SNBT gives it ({id, count, components}), for what a summoned mob wears or holds: the components this game
 * keeps on a stack (a name, enchantments, damage, dye, a potion, a trim). Null for nothing or air
 */
export function stackFromNbt(o: unknown): ItemStack | null {
  if (!o || typeof o !== 'object') return null;
  const t = o as Record<string, any>, id = typeof t.id === 'string' ? t.id.replace(/^minecraft:/, '') : '';
  if (!id || id === 'air') return null;
  const st: ItemStack = { id, count: typeof t.count === 'number' ? Math.max(1, Math.floor(t.count)) : 1 }, c = t.components;
  if (c && typeof c === 'object') {
    const short = (k: string) => k.replace(/^minecraft:/, ''), levels = (v: any): Record<string, number> | undefined => {
      const m = v && typeof v === 'object' ? (v.levels && typeof v.levels === 'object' ? v.levels : v) : null; if (!m) return undefined;
      const out: Record<string, number> = {}; for (const k in m) if (typeof m[k] === 'number') out[short(k)] = m[k]; return out;
    };
    for (const k in c) {
      const v = c[k], key = short(k);
      if (key === 'custom_name') st.name = plainText(v);
      else if (key === 'enchantments') { const e = levels(v); if (e) st.ench = e; }
      else if (key === 'stored_enchantments') { const e = levels(v); if (e) st.stored = e; }
      else if (key === 'damage' && typeof v === 'number') st.damage = v;
      else if (key === 'dyed_color') { const n = typeof v === 'number' ? v : v?.rgb; if (typeof n === 'number') st.color = n; }
      else if (key === 'potion_contents') st.potion = short(String(typeof v === 'string' ? v : v?.potion ?? 'water'));
      else if (key === 'trim' && v?.material && v?.pattern) st.trim = { material: short(String(v.material)), pattern: short(String(v.pattern)) };
      // (what the port keeps as SNBT: the equipment asset it is worn as, and its lore)
      else if ((key === 'equippable' || key === 'lore') && v !== null && typeof v === 'object') (st.extra ??= {})['minecraft:' + key] = plainSnbt(v);
    }
  }
  return st;
}
/** SNBT of a value as data commands read it (whole numbers as ints, true and false as bytes) */
function plainSnbt(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v + 'd';
  if (typeof v === 'boolean') return v ? '1b' : '0b';
  if (Array.isArray(v)) return '[' + v.map(plainSnbt).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.entries(v as Record<string, unknown>).map(([k, x]) => (/^[A-Za-z0-9_.+-]+$/.test(k) ? k : JSON.stringify(k)) + ':' + plainSnbt(x)).join(',') + '}';
  return '""';
}
