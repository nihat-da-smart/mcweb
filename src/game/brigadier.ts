// Brigadier as the game's client runs it over the command tree: the reader, the parse with its ranges and errors, the
// suggestions at a cursor and the usage of what may follow. The argument types read what the port's commands read.
import { SnbtReader, SnbtError } from './snbt';

export type Tr = (key: string, ...a: (string | number)[]) => string;

/** CommandSyntaxException: the message, and the input and cursor it came with */
export class CSE extends Error {
  constructor(msg: string, public input: string | null = null, public cursor = -1) { super(msg); }
  /** CommandSyntaxException.getContext: up to ten characters before the cursor, then the marker */
  context(): string | null {
    if (this.input === null || this.cursor < 0) return null;
    const c = Math.min(this.input.length, this.cursor);
    return (c > 10 ? '...' : '') + this.input.slice(Math.max(0, c - 10), c) + '<--[HERE]';
  }
}

/** what the suggestions and the argument checks need to know of the game (ClientSuggestionProvider) */
export interface Source {
  tr: Tr;
  playerName: string;
  /** a command of the root the player may use */
  canUse(command: string): boolean;
  items: string[]; itemTags: string[];
  blockNames: string[]; blockTags: string[];
  blockProps(name: string): [string, string[]][] | null;
  /** the ids of a registry (namespaced), or null for one the port does not know */
  registry(id: string): string[] | null;
  registryTags(id: string): string[];
  /** EntityType keys for selectors, the ones /summon takes (with their names) */
  entityTypes: string[]; summonable: { id: string; name: string }[];
  /** getRelevantCoordinates and getAbsoluteCoordinates: the block looked at, or nothing */
  relevant(): [string, string, string] | null; absolute(): [string, string, string] | null;
  timeMarkers: string[]; timelines: string[];
  criteria(advancement: string): string[];
}

// ---------------- the reader
const NUM = /[0-9.-]/, UNQ = /[0-9A-Za-z_\-.+]/, ID = /[0-9a-z_:/.-]/;
export class StringReader {
  constructor(public s: string, public cursor = 0, public tr: Tr = (k) => k) {}
  copy() { return new StringReader(this.s, this.cursor, this.tr); }
  canRead(n = 1) { return this.cursor + n <= this.s.length; }
  peek(o = 0) { return this.s[this.cursor + o]; }
  read() { return this.s[this.cursor++]; }
  skip() { this.cursor++; }
  get remaining() { return this.s.slice(this.cursor); }
  get remainingLength() { return this.s.length - this.cursor; }
  skipWhitespace() { while (this.canRead() && /\s/.test(this.peek())) this.skip(); }
  err(key: string, ...a: (string | number)[]) { return new CSE(this.tr(key, ...a), this.s, this.cursor); }
  private number(kind: 'int' | 'float' | 'double'): number {
    const start = this.cursor;
    while (this.canRead() && NUM.test(this.peek())) this.skip();
    const n = this.s.slice(start, this.cursor);
    if (!n) throw this.err(`parsing.${kind}.expected`);
    const v = Number(n), ok = kind === 'int' ? /^-?\d+$/.test(n) && v >= -2147483648 && v <= 2147483647 : n !== '-' && n !== '.' && /^-?(\d+\.?\d*|\.\d+)$/.test(n);
    if (!ok) { this.cursor = start; throw this.err(`parsing.${kind}.invalid`, n); }
    return kind === 'float' ? Math.fround(v) : v;
  }
  readInt() { return this.number('int'); }
  readFloat() { return this.number('float'); }
  readDouble() { return this.number('double'); }
  readUnquotedString() { const s = this.cursor; while (this.canRead() && UNQ.test(this.peek())) this.skip(); return this.s.slice(s, this.cursor); }
  readStringUntil(q: string): string {
    let out = '', esc = false;
    while (this.canRead()) {
      const c = this.read();
      if (esc) { if (c === q || c === '\\') { out += c; esc = false; } else { this.cursor--; throw this.err('parsing.quote.escape', c); } }
      else if (c === '\\') esc = true; else if (c === q) return out; else out += c;
    }
    throw this.err('parsing.quote.expected.end');
  }
  readQuotedString() { if (!this.canRead()) return ''; const q = this.peek(); if (q !== '"' && q !== "'") throw this.err('parsing.quote.expected.start'); this.skip(); return this.readStringUntil(q); }
  readString() { if (!this.canRead()) return ''; const c = this.peek(); if (c === '"' || c === "'") { this.skip(); return this.readStringUntil(c); } return this.readUnquotedString(); }
  readBoolean() {
    const start = this.cursor, v = this.readString();
    if (!v) throw this.err('parsing.bool.expected');
    if (v === 'true') return true; if (v === 'false') return false;
    this.cursor = start; throw this.err('parsing.bool.invalid', v);
  }
  expect(c: string) { if (!this.canRead() || this.peek() !== c) throw this.err('parsing.expected', c); this.skip(); }
  /** Identifier.read: the characters an id may have, then a valid id (the namespace minecraft when there is none) */
  readId(): string {
    const start = this.cursor; while (this.canRead() && ID.test(this.peek())) this.skip();
    const v = this.s.slice(start, this.cursor), i = v.indexOf(':');
    if (i >= 0 && (v.indexOf(':', i + 1) >= 0 || !/^[a-z0-9_.-]*$/.test(v.slice(0, i)))) { this.cursor = start; throw this.err('argument.id.invalid'); }
    return i < 0 ? 'minecraft:' + v : (i === 0 ? 'minecraft' : '') + v;
  }
}

// ---------------- suggestions
export interface Suggestion { start: number; end: number; text: string; tooltip?: string; num?: number }
export class SuggestionsBuilder {
  readonly remaining: string; readonly remainingLower: string; result: Suggestion[] = [];
  constructor(readonly input: string, readonly start: number) { this.remaining = input.slice(start); this.remainingLower = this.remaining.toLowerCase(); }
  suggest(text: string, tooltip?: string) { if (text !== this.remaining) this.result.push({ start: this.start, end: this.input.length, text, tooltip }); return this; }
  suggestInt(n: number) { this.result.push({ start: this.start, end: this.input.length, text: String(n), num: n }); return this; }
  createOffset(start: number) { return new SuggestionsBuilder(this.input, start); }
  add(o: SuggestionsBuilder) { this.result.push(...o.result); return this; }
}
export interface Suggestions { start: number; end: number; list: Suggestion[] }
/** Suggestions.create: one range for all (each widened with the input around it), no doubles, sorted ignoring case */
export function makeSuggestions(input: string, all: Suggestion[]): Suggestions {
  if (!all.length) return { start: 0, end: 0, list: [] };
  let start = Infinity, end = -Infinity; for (const s of all) { start = Math.min(start, s.start); end = Math.max(end, s.end); }
  const seen = new Set<string>(), list: Suggestion[] = [];
  for (const s of all) {
    const text = (start < s.start ? input.slice(start, s.start) : '') + s.text + (end > s.end ? input.slice(s.end, end) : '');
    const key = text + '\u0000' + (s.tooltip ?? '');
    if (!seen.has(key)) { seen.add(key); list.push({ start, end, text, tooltip: s.tooltip, num: start === s.start && end === s.end ? s.num : undefined }); }
  }
  list.sort((a, b) => (a.num !== undefined && b.num !== undefined ? a.num - b.num : cmpIgnoreCase(a.text, b.text)));
  return { start, end, list };
}
const cmpIgnoreCase = (a: string, b: string) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; };
/** Suggestion.apply */
export function applySuggestion(s: Suggestion, input: string): string {
  if (s.start === 0 && s.end === input.length) return s.text;
  return input.slice(0, s.start) + s.text + input.slice(s.end);
}
/** SharedSuggestionProvider.matchesSubStr: the text at the start or after a . _ or / */
export function matchesSubStr(pattern: string, input: string): boolean {
  let i = 0;
  while (!input.startsWith(pattern, i)) { const n = input.slice(i).search(/[._/]/); if (n < 0) return false; i += n + 1; }
  return true;
}
/** SharedSuggestionProvider.suggest */
export function suggestStrings(values: Iterable<string>, b: SuggestionsBuilder, tooltip?: (v: string) => string | undefined) {
  for (const v of values) if (matchesSubStr(b.remainingLower, v.toLowerCase())) b.suggest(v, tooltip?.(v));
  return b;
}
/** SharedSuggestionProvider.suggestResource (ids with their namespace), with a prefix (# for tags) */
export function suggestResource(ids: Iterable<string>, b: SuggestionsBuilder, prefix = '', tooltip?: (id: string) => string | undefined) {
  let contents = b.remainingLower;
  if (prefix && contents) { let n = 0; while (n < contents.length && n < prefix.length && contents[n] === prefix[n]) n++; if (!n) return b; contents = contents.slice(n); }
  const hasNs = contents.includes(':');
  for (const raw of ids) {
    const id = raw.includes(':') ? raw : 'minecraft:' + raw, i = id.indexOf(':');
    if (hasNs ? matchesSubStr(contents, id) : matchesSubStr(contents, id.slice(0, i)) || matchesSubStr(contents, id.slice(i + 1))) b.suggest(prefix + id, tooltip?.(id));
  }
  return b;
}

// ---------------- the tree
export interface CmdNode {
  kind: 'root' | 'literal' | 'argument'; name: string; parser?: string; props?: Record<string, unknown>; exec: boolean;
  redirect: CmdNode | null; children: CmdNode[]; literals: Map<string, CmdNode>; args: CmdNode[];
  /** the names along the way from the root (the custom suggestions go by it) */
  path: string;
}
interface Parsed { node: CmdNode; start: number; end: number }
/** CommandContextBuilder: the nodes and arguments read, the range they cover, and the context of a redirect */
export class Ctx {
  nodes: Parsed[] = []; args = new Map<string, { start: number; end: number }>(); child: Ctx | null = null; start: number; end: number; exec = false;
  constructor(public root: CmdNode, at: number) { this.start = at; this.end = at; }
  copy(): Ctx { const c = new Ctx(this.root, this.start); c.end = this.end; c.nodes = this.nodes.slice(); c.args = new Map(this.args); c.child = this.child; c.exec = this.exec; return c; }
  withNode(node: CmdNode, start: number, end: number) { this.nodes.push({ node, start, end }); this.start = Math.min(this.start, start); this.end = Math.max(this.end, end); }
  get lastChild(): Ctx { let c: Ctx = this; while (c.child) c = c.child; return c; }
  /** CommandContextBuilder.findSuggestionContext: the node whose children may come at the cursor, and where it starts */
  findSuggestionContext(cursor: number): { parent: CmdNode; start: number } {
    if (this.start > cursor) throw new Error("Can't find node before cursor");
    if (this.end < cursor) {
      if (this.child) return this.child.findSuggestionContext(cursor);
      if (this.nodes.length) { const last = this.nodes[this.nodes.length - 1]; return { parent: last.node, start: last.end + 1 }; }
      return { parent: this.root, start: this.start };
    }
    let prev = this.root;
    for (const n of this.nodes) { if (n.start <= cursor && cursor <= n.end) return { parent: prev, start: n.start }; prev = n.node; }
    return { parent: prev, start: this.start };
  }
  /** what an argument read, as text */
  argText(name: string, input: string): string | null { for (let c: Ctx | null = this; c; c = c.child) { const a = c.args.get(name); if (a) return input.slice(a.start, a.end); } return null; }
}
export interface ParseResults { ctx: Ctx; reader: StringReader; errors: Map<CmdNode, CSE> }

/** an argument type: how it reads, and what it suggests for the text from the builder's start */
interface ArgType {
  parse(r: StringReader, node: CmdNode, src: Source): void;
  suggest?(b: SuggestionsBuilder, node: CmdNode, src: Source, ctx: Ctx): Suggestion[];
}

export class Dispatcher {
  root: CmdNode;
  constructor(json: any) {
    const all: CmdNode[] = [];
    const build = (j: any, name: string, path: string): CmdNode => {
      const n: CmdNode = { kind: j.type, name, parser: j.parser, props: j.properties, exec: !!j.executable, redirect: null, children: [], literals: new Map(), args: [], path };
      (n as any).redirectPath = j.redirect; all.push(n);
      for (const [k, c] of Object.entries(j.children ?? {})) {
        const ch = build(c, k, path ? path + ' ' + k : k); n.children.push(ch);
        if (ch.kind === 'literal') n.literals.set(k, ch); else n.args.push(ch);
      }
      return n;
    };
    this.root = build(json, '', '');
    for (const n of all) {
      const p = (n as any).redirectPath as string[] | undefined;
      if (p) { let t: CmdNode | undefined = this.root; for (const k of p) t = t?.children.find((c) => c.name === k); n.redirect = t ?? null; }
    }
  }
  private canUse(n: CmdNode, src: Source, parent: CmdNode) { return parent !== this.root || src.canUse(n.name); }
  /** CommandNode.getRelevantNodes: the literal the next word names, else the arguments */
  private relevant(n: CmdNode, r: StringReader): CmdNode[] {
    if (!n.literals.size) return n.args;
    const at = r.cursor; let e = at; while (e < r.s.length && r.s[e] !== ' ') e++;
    const lit = n.literals.get(r.s.slice(at, e));
    return lit ? [lit] : n.args;
  }
  /** CommandDispatcher.parse (from the reader's cursor, the slash already skipped) */
  parse(input: string, start: number, src: Source): ParseResults {
    const r = new StringReader(input, start, src.tr);
    return this.parseNodes(this.root, r, new Ctx(this.root, start), src);
  }
  private parseNodes(node: CmdNode, original: StringReader, so: Ctx, src: Source): ParseResults {
    let errors: Map<CmdNode, CSE> | null = null; const potentials: ParseResults[] = [];
    const cursor = original.cursor;
    for (const child of this.relevant(node, original)) {
      if (!this.canUse(child, src, node)) continue;
      const ctx = so.copy(), r = original.copy();
      try {
        this.parseNode(child, r, ctx, src);
        if (r.canRead() && r.peek() !== ' ') throw r.err('command.expected.separator');
      } catch (e) {
        if (!(e instanceof CSE)) throw e;
        (errors ??= new Map()).set(child, e); r.cursor = cursor; continue;
      }
      ctx.exec = child.exec;
      if (r.canRead(child.redirect ? 1 : 2)) {
        r.skip();
        if (child.redirect) {
          const childCtx = new Ctx(child.redirect, r.cursor), p = this.parseNodes(child.redirect, r, childCtx, src);
          ctx.child = p.ctx;
          return { ctx, reader: p.reader, errors: p.errors };
        }
        potentials.push(this.parseNodes(child, r, ctx, src));
      } else potentials.push({ ctx, reader: r, errors: new Map() });
    }
    if (potentials.length) {
      potentials.sort((a, b) => {
        if (!a.reader.canRead() && b.reader.canRead()) return -1;
        if (a.reader.canRead() && !b.reader.canRead()) return 1;
        if (!a.errors.size && b.errors.size) return -1;
        if (a.errors.size && !b.errors.size) return 1;
        return 0;
      });
      return potentials[0];
    }
    return { ctx: so, reader: original, errors: errors ?? new Map() };
  }
  private parseNode(n: CmdNode, r: StringReader, ctx: Ctx, src: Source) {
    const start = r.cursor;
    if (n.kind === 'literal') {
      const end = start + n.name.length;
      if (r.canRead(n.name.length) && r.s.slice(start, end) === n.name && (end >= r.s.length || r.s[end] === ' ')) { r.cursor = end; ctx.withNode(n, start, end); return; }
      throw r.err('argument.literal.incorrect', n.name);
    }
    const t = TYPES[n.parser ?? ''];
    if (!t) throw r.err('command.exception', 'unsupported argument ' + n.parser);
    t.parse(r, n, src);
    ctx.args.set(n.name, { start, end: r.cursor }); ctx.withNode(n, start, r.cursor);
  }
  /** CommandDispatcher.getCompletionSuggestions */
  completions(p: ParseResults, cursor: number, src: Source): Suggestions {
    const at = p.ctx.findSuggestionContext(cursor), start = Math.min(at.start, cursor), input = p.reader.s.slice(0, cursor), all: Suggestion[] = [];
    for (const n of at.parent.children) {
      if (!this.canUse(n, src, at.parent)) continue;
      const b = new SuggestionsBuilder(input, start);
      try {
        if (n.kind === 'literal') { if (n.name.toLowerCase().startsWith(b.remainingLower)) b.suggest(n.name); all.push(...b.result); }
        else all.push(...(CUSTOM[n.path]?.(b, n, src, p.ctx) ?? TYPES[n.parser ?? '']?.suggest?.(b, n, src, p.ctx) ?? []));
      } catch (e) { if (!(e instanceof CSE)) throw e; }
    }
    return makeSuggestions(p.reader.s, all);
  }
  /** CommandDispatcher.getSmartUsage: what each child of a node may be followed by */
  smartUsage(node: CmdNode, src: Source): Map<CmdNode, string> {
    const out = new Map<CmdNode, string>(), optional = node.exec;
    for (const c of node.children) { const u = this.usageOf(c, src, optional, false, node); if (u !== null) out.set(c, u); }
    return out;
  }
  private usageText(n: CmdNode) { return n.kind === 'literal' ? n.name : '<' + n.name + '>'; }
  private usageOf(n: CmdNode, src: Source, optional: boolean, deep: boolean, parent: CmdNode): string | null {
    if (!this.canUse(n, src, parent)) return null;
    const self = optional ? '[' + this.usageText(n) + ']' : this.usageText(n), childOptional = n.exec, open = childOptional ? '[' : '(', close = childOptional ? ']' : ')';
    if (deep) return self;
    if (n.redirect) return self + ' ' + (n.redirect === this.root ? '...' : '-> ' + this.usageText(n.redirect));
    const kids = n.children.filter((c) => this.canUse(c, src, n));
    if (kids.length === 1) { const u = this.usageOf(kids[0], src, childOptional, childOptional, n); if (u !== null) return self + ' ' + u; }
    else if (kids.length > 1) {
      const uses = new Set<string>(); for (const c of kids) { const u = this.usageOf(c, src, childOptional, true, n); if (u !== null) uses.add(u); }
      if (uses.size === 1) { const u = [...uses][0]; return self + ' ' + (childOptional ? '[' + u + ']' : u); }
      if (uses.size > 1) return self + ' ' + open + kids.map((c) => this.usageText(c)).join('|') + close;
    }
    return self;
  }
  /** Commands.getParseException: what went wrong with a command that was not read to its end */
  static parseException(p: ParseResults, tr: Tr): CSE | null {
    if (!p.reader.canRead()) return null;
    if (p.errors.size === 1) return [...p.errors.values()][0];
    return p.reader.err(p.ctx.start === p.ctx.end ? 'command.unknown.command' : 'command.unknown.argument');
  }
}

// ---------------- argument types
const range = (r: StringReader, start: number, v: number, min: number | undefined, max: number | undefined, kind: 'integer' | 'float') => {
  if (min !== undefined && v < min) { r.cursor = start; throw r.err(`argument.${kind}.low`, fmtNum(min, kind), fmtNum(v, kind)); }
  if (max !== undefined && v > max) { r.cursor = start; throw r.err(`argument.${kind}.big`, fmtNum(max, kind), fmtNum(v, kind)); }
};
/** how Java prints the bound and the value (a float always with its point) */
const fmtNum = (v: number, kind: 'integer' | 'float') => (kind === 'integer' ? String(v) : Number.isInteger(v) ? v.toFixed(1) : String(v));
const num = (p: Record<string, unknown> | undefined, k: string) => (p && typeof p[k] === 'number' ? (p[k] as number) : undefined);

/** a coordinate of WorldCoordinate.parseInt / parseDouble (~ and a number, or a number), the ^ of LocalCoordinates refused */
function worldCoord(r: StringReader, int: boolean) {
  if (r.canRead() && r.peek() === '^') throw r.err('argument.pos.mixed');
  if (!r.canRead()) throw r.err(int ? 'argument.pos.missing.int' : 'argument.pos.missing.double');
  const rel = r.peek() === '~'; if (rel) r.skip();
  if (r.canRead() && r.peek() !== ' ') { if (int && !rel) r.readInt(); else r.readDouble(); }
}
/** LocalCoordinates.parse: three ^ coordinates */
function localCoords(r: StringReader) {
  const start = r.cursor;
  const one = () => {
    if (!r.canRead()) throw r.err('argument.pos.missing.double');
    if (r.peek() !== '^') { r.cursor = start; throw r.err('argument.pos.mixed'); }
    r.skip(); if (r.canRead() && r.peek() !== ' ') r.readDouble();
  };
  one(); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); one(); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); one();
}
function coords3(r: StringReader, int: boolean) {
  if (r.canRead() && r.peek() === '^') { localCoords(r); return; }
  const start = r.cursor;
  worldCoord(r, int); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); worldCoord(r, int); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); worldCoord(r, int);
}
/** SharedSuggestionProvider.suggestCoordinates: the rest of x y z, kept to what reads as coordinates */
function suggestCoords(b: SuggestionsBuilder, all: [string, string, string][], valid: (v: string) => boolean): Suggestion[] {
  const cur = b.remaining, out: string[] = [];
  if (!cur) { for (const c of all) { const full = c.join(' '); if (valid(full)) out.push(c[0], c[0] + ' ' + c[1], full); } }
  else {
    // (String.split drops the empty strings at the end)
    const f = cur.split(' '); while (f.length && f[f.length - 1] === '') f.pop();
    if (f.length === 1) for (const c of all) { const full = f[0] + ' ' + c[1] + ' ' + c[2]; if (valid(full)) out.push(f[0] + ' ' + c[1], full); }
    else if (f.length === 2) for (const c of all) { const full = f[0] + ' ' + f[1] + ' ' + c[2]; if (valid(full)) out.push(full); }
  }
  return suggestStrings(out, b).result;
}
const validator = (parse: (r: StringReader) => void) => (v: string) => { try { parse(new StringReader(v)); return true; } catch { return false; } };

/** EntitySelectorParser for what the port's selectors take: a name, or @p @a @r @s @e @n with [type=...,limit=...] */
class SelectorParser {
  sug: (b: SuggestionsBuilder) => void; start = 0; max = 1; entities = false; self = false;
  constructor(private r: StringReader, private src: Source) { this.sug = (b) => this.nameOrSelector(b); }
  private selectors(b: SuggestionsBuilder) {
    const t = this.src.tr;
    b.suggest('@p', t('argument.entity.selector.nearestPlayer')); b.suggest('@a', t('argument.entity.selector.allPlayers'));
    b.suggest('@r', t('argument.entity.selector.randomPlayer')); b.suggest('@s', t('argument.entity.selector.self'));
    b.suggest('@e', t('argument.entity.selector.allEntities')); b.suggest('@n', t('argument.entity.selector.nearestEntity'));
  }
  private nameOrSelector(b: SuggestionsBuilder) { suggestStrings([this.src.playerName], b); this.selectors(b); }
  parse() {
    const r = this.r; this.start = r.cursor;
    if (r.canRead() && r.peek() === '@') { r.skip(); this.selector(); }
    else {
      if (r.canRead()) this.sug = (b) => { const s = b.createOffset(this.start); suggestStrings([this.src.playerName], s); b.add(s); };
      const start = r.cursor, name = r.readString();
      if (!name || name.length > 16) { r.cursor = start; throw r.err('argument.entity.invalid'); }
      this.max = 1;
    }
  }
  private selector() {
    const r = this.r;
    this.sug = (b) => { const s = b.createOffset(b.start - 1); this.selectors(s); b.add(s); };
    if (!r.canRead()) throw r.err('argument.entity.selector.missing');
    const start = r.cursor, t = r.read();
    if (!'aenprs'.includes(t)) { r.cursor = start; throw r.err('argument.entity.selector.unknown', '@' + t); }
    this.max = t === 'a' || t === 'e' ? 2147483647 : 1; this.entities = t === 'e' || t === 'n' || t === 's'; this.self = t === 's';
    this.sug = (b) => b.suggest('[');
    if (r.canRead() && r.peek() === '[') { r.skip(); this.sug = (b) => { b.suggest(']'); this.optionNames(b); }; this.options(); }
  }
  private optionNames(b: SuggestionsBuilder) { for (const k of ['limit', 'type']) if (k.startsWith(b.remainingLower)) b.suggest(k + '=', this.src.tr('argument.entity.options.' + k + '.description')); }
  private options() {
    const r = this.r;
    this.sug = (b) => this.optionNames(b);
    r.skipWhitespace();
    while (r.canRead() && r.peek() !== ']') {
      r.skipWhitespace();
      const start = r.cursor, key = r.readString();
      if (key !== 'type' && key !== 'limit') { r.cursor = start; throw r.err('argument.entity.options.unknown', key); }
      r.skipWhitespace();
      if (!r.canRead() || r.peek() !== '=') { r.cursor = start; throw r.err('argument.entity.options.valueless', key); }
      r.skip(); r.skipWhitespace();
      this.sug = () => {};
      if (key === 'limit') {
        const at = r.cursor, n = r.readInt();
        if (n < 1) { r.cursor = at; throw r.err('argument.entity.options.limit.toosmall'); }
        this.max = n;
      } else {
        // the type option: what may be negated, tags and ids
        const types = this.src.entityTypes;
        this.sug = (b) => { suggestResource(types, b, '!'); suggestResource(types, b); };
        const at = r.cursor, not = r.canRead() && r.peek() === '!'; if (not) r.skip();
        const id = r.readId();
        if (!types.includes(id)) { r.cursor = at; throw r.err('argument.entity.options.type.invalid', id); }
        if (!not && id !== 'minecraft:player') this.entities = true;
      }
      r.skipWhitespace();
      this.sug = (b) => { b.suggest(','); b.suggest(']'); };
      if (r.canRead()) {
        if (r.peek() !== ',') { if (r.peek() !== ']') throw r.err('argument.entity.options.unterminated'); break; }
        r.skip(); this.sug = (b) => this.optionNames(b);
      }
    }
    if (r.canRead()) { r.skip(); this.sug = () => {}; } else throw r.err('argument.entity.options.unterminated');
  }
}

/** BlockStateParser (no block entity data): an id and its properties, or with tags allowed a #tag */
class BlockParser {
  sug: (b: SuggestionsBuilder) => void; private props: [string, string[]][] = []; private used = new Set<string>(); private id = '';
  constructor(private r: StringReader, private src: Source, private tags: boolean) {
    this.sug = tags ? (b) => { suggestResource(src.blockTags, b, '#'); suggestResource(src.blockNames, b); } : (b) => suggestResource(src.blockNames, b);
  }
  parse() {
    const r = this.r;
    if (r.canRead() && r.peek() === '#') {
      if (!this.tags) throw r.err('argument.block.tag.disallowed');
      const start = r.cursor; r.skip(); this.sug = (b) => suggestResource(this.src.blockTags, b, '#');
      const id = r.readId();
      if (!this.src.blockTags.includes(id)) { r.cursor = start; throw r.err('arguments.block.tag.unknown', id); }
      this.sug = () => {};
      return;
    }
    const start = r.cursor; this.id = r.readId();
    const props = this.src.blockProps(this.id);
    if (!props) { r.cursor = start; throw r.err('argument.block.id.invalid', this.id); }
    this.props = props;
    this.sug = (b) => { if (!b.remaining && this.props.length) b.suggest('['); };
    if (r.canRead() && r.peek() === '[') { this.properties(); this.sug = () => {}; }
  }
  private names(b: SuggestionsBuilder) { const p = b.remainingLower; for (const [k] of this.props) if (!this.used.has(k) && k.startsWith(p)) b.suggest(k + '='); }
  private properties() {
    const r = this.r; r.skip();
    this.sug = (b) => { if (!b.remaining) b.suggest(']'); this.names(b); };
    r.skipWhitespace();
    while (r.canRead() && r.peek() !== ']') {
      r.skipWhitespace();
      const ks = r.cursor, key = r.readString(), prop = this.props.find((p) => p[0] === key);
      if (!prop) { r.cursor = ks; throw r.err('argument.block.property.unknown', this.id, key); }
      if (this.used.has(key)) { r.cursor = ks; throw r.err('argument.block.property.duplicate', key, this.id); }
      r.skipWhitespace();
      this.sug = (b) => { if (!b.remaining) b.suggest('='); };
      if (!r.canRead() || r.peek() !== '=') throw r.err('argument.block.property.novalue', key, this.id);
      r.skip(); r.skipWhitespace();
      // (every value, the numbers in their order)
      this.sug = (b) => { for (const v of prop[1]) { if (/^\d+$/.test(v)) b.suggestInt(+v); else b.suggest(v); } };
      const vs = r.cursor, v = r.readString();
      if (!prop[1].includes(v)) { r.cursor = vs; throw r.err('argument.block.property.invalid', this.id, v, key); }
      this.used.add(key);
      this.sug = (b) => { if (!b.remaining) { b.suggest(']'); if (this.used.size < this.props.length) b.suggest(','); } };
      r.skipWhitespace();
      if (r.canRead()) {
        if (r.peek() !== ',') { if (r.peek() !== ']') throw r.err('argument.block.property.unclosed'); break; }
        r.skip(); this.sug = (b) => this.names(b);
      }
    }
    if (r.canRead()) r.skip(); else throw r.err('argument.block.property.unclosed');
  }
}

/** the components the port keeps on an item given by a command */
const ITEM_COMPONENTS = ['minecraft:custom_name', 'minecraft:damage', 'minecraft:enchantments', 'minecraft:stored_enchantments'];
/** ItemParser: an item id, then [component=value,...] */
class ItemParser {
  sug: (b: SuggestionsBuilder) => void;
  constructor(private r: StringReader, private src: Source) { this.sug = (b) => suggestResource(src.items, b); }
  parse() {
    const r = this.r, start = r.cursor, id = r.readId();
    if (!this.src.items.includes(id)) { r.cursor = start; throw r.err('argument.item.id.invalid', id); }
    this.sug = (b) => { if (!b.remaining) b.suggest('['); };
    if (r.canRead() && r.peek() === '[') { this.sug = () => {}; this.components(); }
  }
  private names(b: SuggestionsBuilder, suffix: string) { for (const s of suggestResource(ITEM_COMPONENTS, b.createOffset(b.start)).result) b.suggest(s.text + suffix); }
  private components() {
    const r = this.r; r.expect('[');
    this.sug = (b) => { b.suggest('!'); this.names(b, '='); };
    const seen = new Set<string>();
    while (r.canRead() && r.peek() !== ']') {
      r.skipWhitespace();
      const remove = r.canRead() && r.peek() === '!'; if (remove) { r.skip(); this.sug = (b) => this.names(b, ''); }
      if (!r.canRead()) throw r.err('argument.item.component.expected');
      const at = r.cursor, id = r.readId();
      if (!ITEM_COMPONENTS.includes(id)) { r.cursor = at; throw r.err('arguments.item.component.unknown', id); }
      if (seen.has(id)) throw new CSE(this.src.tr('arguments.item.component.repeated', id));
      seen.add(id);
      if (!remove) {
        this.sug = (b) => { if (!b.remaining) b.suggest('='); };
        r.skipWhitespace(); r.expect('='); this.sug = () => {}; r.skipWhitespace();
        snbtValue(r);
      }
      r.skipWhitespace();
      this.sug = (b) => { if (!b.remaining) { b.suggest(','); b.suggest(']'); } };
      if (!r.canRead() || r.peek() !== ',') break;
      r.skip(); r.skipWhitespace();
      this.sug = (b) => { b.suggest('!'); this.names(b, '='); };
      if (!r.canRead()) throw r.err('argument.item.component.expected');
    }
    r.expect(']'); this.sug = () => {};
  }
}
/** one SNBT value from the reader (TagParser.parseAsArgument) */
function snbtValue(r: StringReader, compound = false) {
  const s = new SnbtReader(r.s); s.pos = r.cursor;
  try { if (compound) s.compound(); else s.value(); } catch (e) { if (e instanceof SnbtError) { r.cursor = Math.min(e.pos, r.s.length); throw r.err('command.exception', e.message); } throw e; }
  r.cursor = s.pos;
}

/** the parser of a stateful argument run for its suggestions (parse what is there, then suggest from where it stopped) */
function stateful<P extends { sug: (b: SuggestionsBuilder) => void; parse(): void }>(make: (r: StringReader, src: Source) => P): ArgType {
  return {
    parse(r, _n, src) { make(r, src).parse(); },
    suggest(b, _n, src) {
      const r = new StringReader(b.input, b.start, src.tr), p = make(r, src);
      try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; }
      const o = b.createOffset(r.cursor); p.sug(o); return o.result;
    },
  };
}
const registryIds = (src: Source, reg: string, r?: StringReader): string[] => { const l = src.registry(reg); if (!l && r) throw r.err('command.exception', 'unknown registry ' + reg); return l ?? []; };

export const TYPES: Record<string, ArgType> = {
  'brigadier:bool': {
    parse(r) { r.readBoolean(); },
    suggest(b) { if ('true'.startsWith(b.remainingLower)) b.suggest('true'); if ('false'.startsWith(b.remainingLower)) b.suggest('false'); return b.result; },
  },
  'brigadier:integer': { parse(r, n) { const s = r.cursor, v = r.readInt(); range(r, s, v, num(n.props, 'min'), num(n.props, 'max'), 'integer'); } },
  'brigadier:float': { parse(r, n) { const s = r.cursor, v = r.readFloat(); range(r, s, v, num(n.props, 'min'), num(n.props, 'max'), 'float'); } },
  'brigadier:string': {
    parse(r, n) { const t = n.props?.type; if (t === 'greedy') r.cursor = r.s.length; else if (t === 'word') r.readUnquotedString(); else r.readString(); },
  },
  'minecraft:entity': {
    parse(r, n, src) {
      const start = r.cursor, players = n.props?.type === 'players', single = n.props?.amount === 'single', p = new SelectorParser(r, src);
      p.parse();
      if (p.max > 1 && single) { r.cursor = start; throw r.err(players ? 'argument.player.toomany' : 'argument.entity.toomany'); }
      if (p.entities && players && !p.self) { r.cursor = start; throw r.err('argument.player.entities'); }
    },
    suggest(b, n, src) {
      const r = new StringReader(b.input, b.start, src.tr), p = new SelectorParser(r, src);
      try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; }
      const o = b.createOffset(r.cursor); p.sug(o); return o.result;
    },
  },
  'minecraft:item_stack': stateful((r, src) => new ItemParser(r, src)),
  'minecraft:item_predicate': {
    // ItemPredicateArgument: an item or #tag (the port's /clear reads no component tests)
    parse(r, _n, src) {
      const start = r.cursor, tag = r.canRead() && r.peek() === '#'; if (tag) r.skip();
      const id = r.readId();
      if (tag ? !src.itemTags.includes(id) : !src.items.includes(id)) { r.cursor = start; throw r.err(tag ? 'arguments.item.tag.unknown' : 'argument.item.id.invalid', id); }
    },
    suggest(b, _n, src) { suggestResource(src.itemTags, b, '#'); suggestResource(src.items, b); return b.result; },
  },
  'minecraft:block_state': stateful((r, src) => new BlockParser(r, src, false)),
  'minecraft:block_predicate': stateful((r, src) => new BlockParser(r, src, true)),
  'minecraft:block_pos': {
    parse(r) { coords3(r, true); },
    suggest(b, _n, src) { const at = src.relevant(); return suggestCoords(b, b.remaining.startsWith('^') ? [['^', '^', '^']] : [at ?? ['~', '~', '~']], validator((r) => coords3(r, true))); },
  },
  'minecraft:vec3': {
    parse(r) { coords3(r, false); },
    suggest(b, _n, src) { const at = src.absolute(); return suggestCoords(b, b.remaining.startsWith('^') ? [['^', '^', '^']] : [at ?? ['~', '~', '~']], validator((r) => coords3(r, false))); },
  },
  'minecraft:rotation': {
    parse(r) {
      const start = r.cursor;
      if (!r.canRead()) throw r.err('argument.rotation.incomplete');
      worldCoord(r, false);
      if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.rotation.incomplete'); }
      r.skip(); worldCoord(r, false);
    },
  },
  'minecraft:time': {
    parse(r, n) {
      const v = r.readFloat(), unit = r.readUnquotedString(), f = ({ d: 24000, s: 20, t: 1, '': 1 } as Record<string, number>)[unit] ?? 0;
      if (!f) throw r.err('argument.time.invalid_unit');
      const ticks = Math.round(Math.fround(v * f)), min = num(n.props, 'min') ?? 0;
      if (ticks < min) throw r.err('argument.time.tick_count_too_low', min, ticks);
    },
    suggest(b) { const r = new StringReader(b.remaining); try { r.readFloat(); } catch { return []; } return suggestStrings(['d', 's', 't', ''], b.createOffset(b.start + r.cursor)).result; },
  },
  'minecraft:gamemode': {
    parse(r) { const w = r.readUnquotedString(); if (!['survival', 'creative', 'adventure', 'spectator'].includes(w)) throw r.err('argument.gamemode.invalid', w); },
    suggest(b) { return suggestStrings(['survival', 'creative', 'adventure', 'spectator'], b).result; },
  },
  'minecraft:resource': {
    parse(r, n, src) {
      const reg = String(n.props?.registry), id = r.readId();
      if (!registryIds(src, reg, r).includes(id)) throw r.err('argument.resource.not_found', id, reg);
    },
    suggest(b, n, src) { return suggestResource(registryIds(src, String(n.props?.registry)), b).result; },
  },
  'minecraft:resource_key': { parse(r) { r.readId(); }, suggest(b, n, src) { return suggestResource(registryIds(src, String(n.props?.registry)), b).result; } },
  'minecraft:resource_or_tag_key': {
    parse(r) { if (r.canRead() && r.peek() === '#') r.skip(); r.readId(); },
    suggest(b, n, src) { const reg = String(n.props?.registry); suggestResource(src.registryTags(reg), b, '#'); return suggestResource(registryIds(src, reg), b).result; },
  },
  'minecraft:resource_location': { parse(r) { r.readId(); } },
  'minecraft:message': { parse(r) { r.cursor = r.s.length; } },
  'minecraft:nbt_compound_tag': { parse(r) { snbtValue(r, true); } },
};
/** the suggestions of nodes with their own provider (ArgumentBuilder.suggests) */
const CUSTOM: Record<string, (b: SuggestionsBuilder, n: CmdNode, src: Source, ctx: Ctx) => Suggestion[]> = {
  // SuggestionProviders.SUMMONABLE_ENTITIES, with the entity's name
  'summon entity': (b, _n, src) => { const names = new Map(src.summonable.map((e) => [e.id, e.name])); return suggestResource(names.keys(), b, '', (id) => names.get(id)).result; },
  'time set timemarker': (b, _n, src) => suggestResource(src.timeMarkers, b).result,
  'time query timeline': (b, _n, src) => suggestResource(src.timelines, b).result,
};
for (const a of ['grant', 'revoke']) {
  // the criteria of the advancement named before
  CUSTOM[`advancement ${a} targets only advancement criterion`] = (b, _n, src, ctx) => {
    const id = ctx.argText('advancement', b.input); return id ? suggestStrings(src.criteria(id.includes(':') ? id : 'minecraft:' + id), b).result : [];
  };
}
