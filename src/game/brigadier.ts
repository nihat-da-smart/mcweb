// Brigadier as the game's client runs it over the command tree: the reader, the parse with its ranges and errors, the
// suggestions at a cursor and the usage of what may follow. The argument types read what the port's commands read.
import { NbtPath, PathError, SnbtSyntax, readCompound, readTag, plain, type Compound } from './cmd/tag';
import { javaFloat, javaDouble } from './cmd/javanum';
import { SLOT_RANGES } from './cmd/slots';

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
  /** CommandSyntaxException.getMessage: the message, and where it went wrong */
  full(): string { const c = this.context(); return c === null ? this.message : this.message + ' at position ' + this.cursor + ': ' + c; }
}

/** what the suggestions and the argument checks need to know of the game (ClientSuggestionProvider) */
export interface Source {
  tr: Tr;
  playerName: string;
  /** ClientSuggestionProvider.getOnlinePlayerNames: on a server, everyone in the player list */
  players?(): string[];
  /** a command of the root the player may use */
  canUse(command: string): boolean;
  /** the feature flags of the world */
  features?: readonly string[];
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
  /** CommandStorage.keys: the ids storage is kept under */
  storageIds(): string[];
  /** CustomBossEvents.getIds: the custom boss bars; Stopwatches.ids */
  bossbarIds(): string[]; stopwatchIds(): string[];
  /** ShaderManager: the post effects there are */
  postEffectIds(): string[];
  /** SoundManager.getAvailableSounds: the sound events there are */
  availableSounds(): string[];
  /** ServerFunctionManager.getFunctionNames and getTagNames */
  functionIds(): string[]; functionTags(): string[];
  /** TimerQueue.getEventsIds */
  scheduleIds(): string[];
  /** PackRepository: the packs in use, and those that are not */
  packsEnabled(): string[]; packsAvailable(): string[];
  criteria(advancement: string): string[];
  /** entity type tags, the blocks that keep data, the dimensions */
  entityTypeTags: string[]; blockEntities: Set<string>; dimensions: string[];
  /** the scoreboard's names (objectives, holders, teams), the criteria and display slots */
  objectives(): string[]; scoreHolders(): string[]; teams(): string[]; criteriaNames(): string[]; displaySlots: string[];
  /** SlotArgument: the names of slots */
  slotNames(): string[];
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
  readLong() { const start = this.cursor; while (this.canRead() && NUM.test(this.peek())) this.skip(); const n = this.s.slice(start, this.cursor); if (!n) throw this.err('parsing.long.expected'); if (!/^-?\d+$/.test(n)) { this.cursor = start; throw this.err('parsing.long.invalid', n); } return Number(n); }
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
/** StringArgumentType.escapeIfRequired: in double quotes (with \\ and " escaped) when not every character may stand unquoted */
export const escapeIfRequired = (s: string) => (/^[0-9A-Za-z_\-.+]*$/.test(s) ? s : '"' + s.replace(/[\\"]/g, (c) => '\\' + c) + '"');
/** SharedSuggestionProvider.suggest */
export function suggestStrings(values: Iterable<string>, b: SuggestionsBuilder, tooltip?: (v: string) => string | undefined) {
  for (const v of values) if (matchesSubStr(b.remainingLower, v.toLowerCase())) b.suggest(v, tooltip?.(v));
  return b;
}
/** SharedSuggestionProvider.suggestResource (ids with their namespace), with a prefix (# for tags) */
export function suggestResource(ids: Iterable<string>, b: SuggestionsBuilder, prefix = '', tooltip?: (id: string) => string | undefined, display: (id: string) => string = (id) => id) {
  let contents = b.remainingLower;
  if (prefix && contents) { let n = 0; while (n < contents.length && n < prefix.length && contents[n] === prefix[n]) n++; if (!n) return b; contents = contents.slice(n); }
  const hasNs = contents.includes(':');
  for (const raw of ids) {
    const id = raw.includes(':') ? raw : 'minecraft:' + raw, i = id.indexOf(':');
    if (hasNs ? matchesSubStr(contents, id) : matchesSubStr(contents, id.slice(0, i)) || matchesSubStr(contents, id.slice(i + 1))) b.suggest(prefix + display(id), tooltip?.(id));
  }
  return b;
}

// ---------------- the tree
export interface CmdNode {
  kind: 'root' | 'literal' | 'argument'; name: string; parser?: string; props?: Record<string, unknown>; exec: boolean;
  redirect: CmdNode | null; children: CmdNode[]; literals: Map<string, CmdNode>; args: CmdNode[];
  /** the names along the way from the root (the custom suggestions go by it) */
  path: string;
  /** a feature flag the world must have for the node to be there (GameRuleCommand: a rule behind a flag) */
  feature?: string;
  /**
   * the node's own suggestions (SerializableCustomSuggestion: minecraft:ask_server, a server's tree only, are the server's;
   * the rest the client makes, with the words of minecraft:literal), and whether it needs more rights than none
   */
  suggest?: string; suggestValues?: string[]; restricted?: boolean;
}
/** the nodes that are there only with a feature flag of the world */
const FEATURE_NODES: Record<string, string> = { 'gamerule max_minecart_speed': 'minecraft:minecart_improvements', 'gamerule minecraft:max_minecart_speed': 'minecraft:minecart_improvements' };
interface Parsed { node: CmdNode; start: number; end: number }
/** CommandContextBuilder: the nodes and arguments read, the range they cover, and the context of a redirect */
export class Ctx {
  nodes: Parsed[] = []; args = new Map<string, { start: number; end: number; value: unknown }>(); child: Ctx | null = null; start: number; end: number; exec = false;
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
  /** reads the argument, returning what it read */
  parse(r: StringReader, node: CmdNode, src: Source): unknown;
  suggest?(b: SuggestionsBuilder, node: CmdNode, src: Source, ctx: Ctx): Suggestion[];
}

export class Dispatcher {
  root: CmdNode;
  constructor(json: any) {
    const all: CmdNode[] = [];
    const build = (j: any, name: string, path: string): CmdNode => {
      const n: CmdNode = { kind: j.type, name, parser: j.parser, props: j.properties, exec: !!j.executable, redirect: null, children: [], literals: new Map(), args: [], path, feature: FEATURE_NODES[path], suggest: j.suggestions, suggestValues: j.suggestion_values, restricted: !!j.restricted };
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
      // (the report leaves out a redirect to the root, the one of execute run: a node that runs nothing and leads nowhere has it)
      else if (n !== this.root && !n.exec && !n.children.length) n.redirect = this.root;
    }
  }
  private canUse(n: CmdNode, src: Source, parent: CmdNode) { return (!n.feature || !!src.features?.includes(n.feature)) && (parent !== this.root || src.canUse(n.name)); }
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
    const value = t.parse(r, n, src);
    ctx.args.set(n.name, { start, end: r.cursor, value }); ctx.withNode(n, start, r.cursor);
  }
  /** CommandDispatcher.getCompletionSuggestions */
  /** (`ask`: an argument there takes its suggestions from the server: ClientSuggestionProvider.customSuggestion) */
  completions(p: ParseResults, cursor: number, src: Source): Suggestions & { ask?: boolean } {
    const at = p.ctx.findSuggestionContext(cursor), start = Math.min(at.start, cursor), input = p.reader.s.slice(0, cursor), all: Suggestion[] = [];
    let ask = false;
    for (const n of at.parent.children) {
      if (!this.canUse(n, src, at.parent)) continue;
      if (n.kind === 'argument' && n.suggest === 'minecraft:ask_server') { ask = true; continue; }
      const b = new SuggestionsBuilder(input, start);
      try {
        if (n.kind === 'literal') { if (n.name.toLowerCase().startsWith(b.remainingLower)) b.suggest(n.name); all.push(...b.result); }
        else all.push(...(CLIENT_SUGGESTIONS[n.suggest ?? '']?.(b, n, src) ?? CUSTOM[n.path]?.(b, n, src, p.ctx) ?? (n.parser === 'minecraft:resource_location' && / storage [A-Za-z]+$/.test(n.path) ? suggestResource(src.storageIds(), b).result : undefined) ?? TYPES[n.parser ?? '']?.suggest?.(b, n, src, p.ctx) ?? []));
      } catch (e) { if (!(e instanceof CSE)) throw e; }
    }
    const out: Suggestions & { ask?: boolean } = makeSuggestions(p.reader.s, all);
    if (ask) out.ask = true;
    return out;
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
const range = (r: StringReader, start: number, v: number, min: number | undefined, max: number | undefined, kind: 'integer' | 'long' | 'float' | 'double') => {
  if (min !== undefined && v < min) { r.cursor = start; throw r.err(`argument.${kind}.low`, fmtNum(min, kind), fmtNum(v, kind)); }
  if (max !== undefined && v > max) { r.cursor = start; throw r.err(`argument.${kind}.big`, fmtNum(max, kind), fmtNum(v, kind)); }
};
/** how Java prints the bound and the value (BrigadierExceptions: Float.toString and Double.toString, with their exponents) */
const fmtNum = (v: number, kind: 'integer' | 'long' | 'float' | 'double') => (kind === 'float' ? javaFloat(v) : kind === 'double' ? javaDouble(v) : String(v));
const num = (p: Record<string, unknown> | undefined, k: string) => (p && typeof p[k] === 'number' ? (p[k] as number) : undefined);

type WC = import('./cmd/selector').WC; type Coords = import('./cmd/selector').Coords;
/** WorldCoordinate.parseInt / parseDouble: ~ and an offset, or a number (a whole number is the middle of its block where `center`) */
function worldCoord(r: StringReader, int: boolean, center = false): WC {
  if (r.canRead() && r.peek() === '^') throw r.err('argument.pos.mixed');
  if (!r.canRead()) throw r.err(int ? 'argument.pos.missing.int' : 'argument.pos.missing.double');
  const rel = r.peek() === '~'; if (rel) r.skip();
  if (int) return { rel, v: r.canRead() && r.peek() !== ' ' ? (rel ? r.readDouble() : r.readInt()) : 0 };
  const start = r.cursor; let v = r.canRead() && r.peek() !== ' ' ? r.readDouble() : 0;
  const text = r.s.slice(start, r.cursor);
  if (rel && !text) return { rel: true, v: 0 };
  if (!text.includes('.') && !rel && center) v += 0.5;
  return { rel, v };
}
/** LocalCoordinates.parse: three ^ coordinates */
function localCoords(r: StringReader): Coords {
  const start = r.cursor;
  const one = () => {
    if (!r.canRead()) throw r.err('argument.pos.missing.double');
    if (r.peek() !== '^') { r.cursor = start; throw r.err('argument.pos.mixed'); }
    r.skip(); return r.canRead() && r.peek() !== ' ' ? r.readDouble() : 0;
  };
  const left = one(); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); const up = one(); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); const fwd = one();
  return { local: true, left, up, fwd };
}
/** BlockPosArgument and Vec3Argument: local coordinates, or three world ones */
function coords3(r: StringReader, int: boolean, center = !int): Coords {
  if (r.canRead() && r.peek() === '^') return localCoords(r);
  const start = r.cursor;
  const x = worldCoord(r, int, center); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); const y = worldCoord(r, int, false); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos3d.incomplete'); }
  r.skip(); const z = worldCoord(r, int, center);
  return { local: false, x, y, z };
}
/** LocalCoordinates.parseXZ (26.4): ^left ^forwards */
function localCoords2(r: StringReader): { local: true; left: number; fwd: number } {
  const start = r.cursor;
  const one = () => {
    if (!r.canRead()) throw r.err('argument.pos.missing.double');
    if (r.peek() !== '^') { r.cursor = start; throw r.err('argument.pos.mixed'); }
    r.skip(); return r.canRead() && r.peek() !== ' ' ? r.readDouble() : 0;
  };
  const left = one(); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.pos2d.incomplete'); }
  r.skip(); const fwd = one();
  return { local: true, left, fwd };
}
/** Vec2Argument and ColumnPosArgument (Coordinates.parseXZ): x and z, or (26.4) local coordinates */
function coords2(r: StringReader, int: boolean): [WC, WC] | { local: true; left: number; fwd: number } {
  if (r.canRead() && r.peek() === '^') return localCoords2(r);
  const start = r.cursor;
  if (!r.canRead()) throw r.err('argument.pos2d.incomplete');
  const x = worldCoord(r, int, !int); if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err(int ? 'argument.pos2d.incomplete' : 'argument.pos2d.incomplete'); }
  r.skip(); const z = worldCoord(r, int, !int);
  return [x, z];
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
const validator = (parse: (r: StringReader) => unknown) => (v: string) => { try { parse(new StringReader(v)); return true; } catch { return false; } };

/** MinMaxBounds.Bounds.fromReader: a number, or either end of a range with ".." */
export function readRange(r: StringReader, int: boolean): { min?: number; max?: number } {
  if (!r.canRead()) throw r.err('argument.range.empty');
  const start = r.cursor;
  const allowed = () => { const c = r.peek(); return (c >= '0' && c <= '9') || c === '-' || (c === '.' && !(r.canRead(2) && r.peek(1) === '.')); };
  const num = (): number | undefined => {
    const s = r.cursor; while (r.canRead() && allowed()) r.skip();
    const t = r.s.slice(s, r.cursor); if (!t) return undefined;
    const v = Number(t), ok = int ? /^-?\d+$/.test(t) && v >= -2147483648 && v <= 2147483647 : /^-?(\d+\.?\d*|\.\d+)$/.test(t);
    if (!ok) { const e = r.err(int ? 'parsing.int.invalid' : 'parsing.double.invalid', t); e.cursor = start; r.cursor = start; throw e; }
    return v;
  };
  try {
    const min = num(); let max = min;
    if (r.canRead(2) && r.peek() === '.' && r.peek(1) === '.') { r.skip(); r.skip(); max = num(); }
    if (min === undefined && max === undefined) throw r.err('argument.range.empty');
    if (min !== undefined && max !== undefined && min > max) { r.cursor = start; throw r.err('argument.range.swapped'); }
    return { min, max };
  } catch (e) { if (e instanceof CSE) { r.cursor = start; e.cursor = start; } throw e; }
}
/** InvertableSetOptionState: one positive value, or any number of negated ones (and tags, each once) */
class SetState {
  private state: 0 | 1 | 2 = 0; private tags = new Set<string>();
  get positive() { return this.state === 0; } get negative() { return this.state !== 1; }
  canTag(id: string) { return this.negative && !this.tags.has(id); }
  canAny() { return this.state !== 1; }
  can(inv: boolean) { return inv ? this.negative : this.positive; }
  mark(inv: boolean) { this.state = inv ? 2 : 1; }
  markTag(id: string) { this.state = 2; this.tags.add(id); }
}
/** what the selector options read (the game's checks are made when the selector is used) */
type SelPred = import('./cmd/selector').Pred;
const GAMEMODES = ['survival', 'creative', 'adventure', 'spectator'];
const SEL_OPTIONS = ['name', 'distance', 'level', 'x', 'y', 'z', 'dx', 'dy', 'dz', 'x_rotation', 'y_rotation', 'limit', 'sort', 'gamemode', 'team', 'type', 'tag', 'nbt', 'scores', 'advancements', 'predicate'];
/** EntitySelectorParser: a player's name (or an entity's uuid), or @p @a @r @s @e @n with options in brackets */
class SelectorParser {
  sug: (b: SuggestionsBuilder) => void; start = 0;
  max = 1; entities = false; worldLimited = false; current = false; usesSelectors = false; type: string | null = null;
  distance: { min?: number; max?: number } | null = null; level: { min?: number; max?: number } | null = null;
  x?: number; y?: number; z?: number; dx?: number; dy?: number; dz?: number; rotX: { min?: number; max?: number } | null = null; rotY: { min?: number; max?: number } | null = null;
  preds: SelPred[] = []; order: import('./cmd/selector').Order = 'arbitrary'; playerName: string | null = null; uuid: string | null = null;
  private nameOpt = new SetState(); private limited = false; private sorted = false; private gamemodeOpt = new SetState(); private teamOpt = new SetState();
  private typeOpt = new SetState(); private scored = false; private advanced = false;
  constructor(private r: StringReader, private src: Source, private allowSelectors = true) { this.sug = (b) => this.nameOrSelector(b); }
  private selectors(b: SuggestionsBuilder) {
    const t = this.src.tr;
    b.suggest('@p', t('argument.entity.selector.nearestPlayer')); b.suggest('@a', t('argument.entity.selector.allPlayers'));
    b.suggest('@r', t('argument.entity.selector.randomPlayer')); b.suggest('@s', t('argument.entity.selector.self'));
    b.suggest('@e', t('argument.entity.selector.allEntities')); b.suggest('@n', t('argument.entity.selector.nearestEntity'));
  }
  private nameOrSelector(b: SuggestionsBuilder) { suggestStrings(this.src.players?.() ?? [this.src.playerName], b); if (this.allowSelectors) this.selectors(b); }
  /** EntitySelectorParser.parse and getSelector */
  parse(): import('./cmd/selector').Selector {
    const r = this.r; this.start = r.cursor;
    this.sug = (b) => this.nameOrSelector(b);
    if (r.canRead() && r.peek() === '@') {
      if (!this.allowSelectors) throw r.err('argument.entity.selector.not_allowed');
      r.skip(); this.selector();
    } else this.nameOrUuid();
    // finalizePredicates
    const rot = (range: { min?: number; max?: number }, get: (e: import('./cmd/ents').Ent) => number): SelPred => {
      const min = wrap(range.min ?? 0), max = wrap(range.max ?? 359);
      return (e) => { const v = wrap(get(e)); return min > max ? v >= min || v <= max : v >= min && v <= max; };
    };
    if (this.rotX) this.preds.push(rot(this.rotX, (e) => e.pitch));
    if (this.rotY) this.preds.push(rot(this.rotY, (e) => e.yaw));
    if (this.level) { const lv = this.level; this.preds.push((e, g) => e.isPlayer && (lv.min === undefined || g.survival.xpLevel >= lv.min) && (lv.max === undefined || g.survival.xpLevel <= lv.max)); }
    let aabb: import('./cmd/ents').Box | null = null;
    if (this.dx === undefined && this.dy === undefined && this.dz === undefined) {
      if (this.distance && this.distance.max !== undefined) { const m = this.distance.max; aabb = [-m, -m, -m, m + 1, m + 1, m + 1]; }
    } else {
      const dx = this.dx ?? 0, dy = this.dy ?? 0, dz = this.dz ?? 0;
      aabb = [Math.min(dx, 0), Math.min(dy, 0), Math.min(dz, 0), Math.max(dx, 0) + 1, Math.max(dy, 0) + 1, Math.max(dz, 0) + 1];
    }
    return { max: this.max, includesEntities: this.entities, worldLimited: this.worldLimited, preds: this.preds, distance: this.distance, x: this.x, y: this.y, z: this.z, aabb, order: this.order, current: this.current, playerName: this.playerName, uuid: this.uuid, type: this.type, usesSelector: this.usesSelectors };
  }
  private nameOrUuid() {
    const r = this.r;
    if (r.canRead()) this.sug = (b) => { const s = b.createOffset(this.start); suggestStrings(this.src.players?.() ?? [this.src.playerName], s); b.add(s); };
    const start = r.cursor, name = r.readString();
    if (/^[0-9a-fA-F]{1,8}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,12}$/.test(name)) { this.uuid = name.toLowerCase(); this.entities = true; }
    else {
      if (!name || name.length > 16) { r.cursor = start; throw r.err('argument.entity.invalid'); }
      this.entities = false; this.playerName = name;
    }
    this.max = 1;
  }
  private selector() {
    const r = this.r; this.usesSelectors = true;
    this.sug = (b) => { const s = b.createOffset(b.start - 1); this.selectors(s); b.add(s); };
    if (!r.canRead()) throw r.err('argument.entity.selector.missing');
    const start = r.cursor, t = r.read();
    let alive = false;
    if (t === 'a') { this.max = 2147483647; this.entities = false; this.type = 'player'; }
    else if (t === 'e') { this.max = 2147483647; this.entities = true; alive = true; }
    else if (t === 'n') { this.max = 1; this.entities = true; this.order = 'nearest'; alive = true; }
    else if (t === 'p') { this.max = 1; this.entities = false; this.order = 'nearest'; this.type = 'player'; }
    else if (t === 'r') { this.max = 1; this.entities = false; this.order = 'random'; this.type = 'player'; }
    else if (t === 's') { this.max = 1; this.entities = true; this.current = true; }
    else { r.cursor = start; throw r.err('argument.entity.selector.unknown', '@' + t); }
    if (alive) this.preds.push((e) => e.alive);
    this.sug = (b) => b.suggest('[');
    if (r.canRead() && r.peek() === '[') { r.skip(); this.sug = (b) => { b.suggest(']'); this.optionNames(b); }; this.options(); }
  }
  /** Option.canUse */
  private canUse(k: string): boolean {
    switch (k) {
      case 'name': return this.nameOpt.canAny(); case 'distance': return this.distance === null; case 'level': return this.level === null;
      case 'x': return this.x === undefined; case 'y': return this.y === undefined; case 'z': return this.z === undefined;
      case 'dx': return this.dx === undefined; case 'dy': return this.dy === undefined; case 'dz': return this.dz === undefined;
      case 'x_rotation': return this.rotX === null; case 'y_rotation': return this.rotY === null;
      case 'limit': return !this.current && !this.limited; case 'sort': return !this.current && !this.sorted;
      case 'gamemode': return this.gamemodeOpt.canAny(); case 'team': return this.teamOpt.canAny(); case 'type': return this.typeOpt.canAny();
      case 'scores': return !this.scored; case 'advancements': return !this.advanced;
      default: return true;
    }
  }
  private optionNames(b: SuggestionsBuilder) {
    const p = b.remainingLower;
    for (const k of SEL_OPTIONS) if (this.canUse(k) && k.startsWith(p)) b.suggest(k + '=', this.src.tr('argument.entity.options.' + k + '.description'));
  }
  private invert(): boolean { const r = this.r; r.skipWhitespace(); if (r.canRead() && r.peek() === '!') { r.skip(); r.skipWhitespace(); return true; } return false; }
  private isTag(): boolean { const r = this.r; r.skipWhitespace(); if (r.canRead() && r.peek() === '#') { r.skip(); r.skipWhitespace(); return true; } return false; }
  private fail(at: number, key: string, ...a: (string | number)[]): CSE { this.r.cursor = at; return this.r.err(key, ...a); }
  private options() {
    const r = this.r;
    this.sug = (b) => this.optionNames(b);
    r.skipWhitespace();
    while (r.canRead() && r.peek() !== ']') {
      r.skipWhitespace();
      const start = r.cursor, key = r.readString();
      if (!SEL_OPTIONS.includes(key)) throw this.fail(start, 'argument.entity.options.unknown', key);
      if (!this.canUse(key)) throw this.fail(start, 'argument.entity.options.inapplicable', key);
      r.skipWhitespace();
      if (!r.canRead() || r.peek() !== '=') throw this.fail(start, 'argument.entity.options.valueless', key);
      r.skip(); r.skipWhitespace();
      this.sug = () => {};
      this.option(key);
      r.skipWhitespace();
      this.sug = (b) => { b.suggest(','); b.suggest(']'); };
      if (r.canRead()) {
        if (r.peek() !== ',') { if (r.peek() !== ']') throw r.err('argument.entity.options.unterminated'); break; }
        r.skip(); this.sug = (b) => this.optionNames(b);
      }
    }
    if (r.canRead()) { r.skip(); this.sug = () => {}; } else throw r.err('argument.entity.options.unterminated');
  }
  /** EntitySelectorOptions: what each option reads */
  private option(key: string) {
    const r = this.r, src = this.src;
    switch (key) {
      case 'name': {
        const start = r.cursor, inv = this.invert(), name = r.readString();
        if (!this.nameOpt.can(inv)) throw this.fail(start, 'argument.entity.options.inapplicable', 'name');
        // (Entity.getName().getString(): the name without its formatting)
        this.nameOpt.mark(inv); this.preds.push((e) => (e.name().replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, '') === name) !== inv); return;
      }
      case 'distance': {
        const start = r.cursor, v = readRange(r, false);
        if ((v.min !== undefined && v.min < 0) || (v.max !== undefined && v.max < 0)) throw this.fail(start, 'argument.entity.options.distance.negative');
        this.distance = v; this.worldLimited = true; return;
      }
      case 'level': {
        const start = r.cursor, v = readRange(r, true);
        if ((v.min !== undefined && v.min < 0) || (v.max !== undefined && v.max < 0)) throw this.fail(start, 'argument.entity.options.level.negative');
        this.level = v; this.entities = false; return;
      }
      case 'x': case 'y': case 'z': case 'dx': case 'dy': case 'dz': this.worldLimited = true; this[key] = r.readDouble(); return;
      case 'x_rotation': this.rotX = readRange(r, false); return;
      case 'y_rotation': this.rotY = readRange(r, false); return;
      case 'limit': {
        const start = r.cursor, n = r.readInt();
        if (n < 1) throw this.fail(start, 'argument.entity.options.limit.toosmall');
        this.max = n; this.limited = true; return;
      }
      case 'sort': {
        const start = r.cursor, name = r.readUnquotedString();
        this.sug = (b) => { suggestStrings(['nearest', 'furthest', 'random', 'arbitrary'], b); };
        if (!['nearest', 'furthest', 'random', 'arbitrary'].includes(name)) throw this.fail(start, 'argument.entity.options.sort.irreversible', name);
        this.order = name as import('./cmd/selector').Order; this.sorted = true; return;
      }
      case 'gamemode': {
        const st = this.gamemodeOpt;
        this.sug = (b) => {
          let prefix = b.remainingLower, normal = st.positive, inverted = st.negative;
          if (prefix) { if (prefix[0] === '!') { normal = false; prefix = prefix.slice(1); } else inverted = false; }
          for (const m of GAMEMODES) if (m.startsWith(prefix)) { if (inverted) b.suggest('!' + m); if (normal) b.suggest(m); }
        };
        const start = r.cursor, inv = this.invert();
        if (!st.can(inv)) throw this.fail(start, 'argument.entity.options.inapplicable', 'gamemode');
        const name = r.readUnquotedString();
        if (!GAMEMODES.includes(name)) throw this.fail(start, 'argument.entity.options.mode.invalid', name);
        this.entities = false; this.preds.push((e, g) => e.isPlayer && (g.survival.mode === name) !== inv); st.mark(inv); return;
      }
      case 'team': {
        const start = r.cursor, inv = this.invert(), name = r.readUnquotedString();
        if (!this.teamOpt.can(inv)) throw this.fail(start, 'argument.entity.options.inapplicable', 'team');
        this.preds.push((e, g) => ((g.scoreboard.teamOf(e, g.playerName) ?? '') === name) !== inv); this.teamOpt.mark(inv); return;
      }
      case 'type': {
        const st = this.typeOpt, types = src.entityTypes;
        this.sug = (b) => {
          if (st.negative) suggestResource(types, b, '!');
          if (st.positive) suggestResource(types, b);
          const tags = src.entityTypeTags.filter((t) => st.canTag(t));
          if (st.negative && tags.length) { suggestResource(tags, b, '#'); suggestResource(tags, b, '!#'); }
        };
        const start = r.cursor, inv = this.invert();
        if (this.isTag()) {
          if (!st.negative) throw this.fail(start, 'argument.entity.options.inapplicable', 'type');
          const id = r.readId();
          if (!st.canTag(id)) throw this.fail(start, 'argument.entity.options.inapplicable', 'type');
          this.preds.push((e, g) => g.entityTypeInTag(e.type, id) !== inv); st.markTag(id);
        } else {
          if (!st.can(inv)) throw this.fail(start, 'argument.entity.options.inapplicable', 'type');
          const id = r.readId();
          if (!types.includes(id)) throw this.fail(start, 'argument.entity.options.type.invalid', id);
          const t = id.slice(10);
          if (t === 'player' && !inv) this.entities = false;
          this.preds.push((e) => (e.type === t) !== inv);
          if (!inv) this.type = t;
          st.mark(inv);
        }
        return;
      }
      case 'tag': {
        const inv = this.invert(), tag = r.readUnquotedString();
        this.preds.push((e) => (tag === '' ? (e.tags.size === 0) !== inv : e.tags.has(tag) !== inv)); return;
      }
      case 'nbt': {
        // (TagParser.parseCompoundAsArgument: typed, so 1b is not 1)
        const inv = this.invert(); let want: Compound;
        try { const res = readCompound(r.s, r.cursor); r.cursor = res.end; want = res.tag; } catch (e) { throw nbtError(r, e); }
        this.preds.push((e, g) => g.cmdNbtMatches(e, want) !== inv); return;
      }
      case 'scores': {
        const want = new Map<string, { min?: number; max?: number }>();
        r.expect('{'); r.skipWhitespace();
        while (r.canRead() && r.peek() !== '}') {
          r.skipWhitespace(); const name = r.readUnquotedString(); r.skipWhitespace(); r.expect('='); r.skipWhitespace();
          want.set(name, readRange(r, true)); r.skipWhitespace();
          if (r.canRead() && r.peek() === ',') r.skip();
        }
        r.expect('}');
        if (want.size) this.preds.push((e, g) => {
          for (const [obj, range] of want) { const v = g.scoreboard.scoreOf(e, obj, g.playerName); if (v === undefined || !((range.min === undefined || v >= range.min) && (range.max === undefined || v <= range.max))) return false; }
          return true;
        });
        this.scored = true; return;
      }
      case 'advancements': {
        const want = new Map<string, boolean | Map<string, boolean>>();
        r.expect('{'); r.skipWhitespace();
        while (r.canRead() && r.peek() !== '}') {
          r.skipWhitespace(); const id = r.readId(); r.skipWhitespace(); r.expect('='); r.skipWhitespace();
          if (r.canRead() && r.peek() === '{') {
            const crit = new Map<string, boolean>(); r.skipWhitespace(); r.expect('{'); r.skipWhitespace();
            while (r.canRead() && r.peek() !== '}') {
              r.skipWhitespace(); const c = r.readUnquotedString(); r.skipWhitespace(); r.expect('='); r.skipWhitespace();
              crit.set(c, r.readBoolean()); r.skipWhitespace();
              if (r.canRead() && r.peek() === ',') r.skip();
            }
            r.skipWhitespace(); r.expect('}'); r.skipWhitespace();
            want.set(id, crit);
          } else want.set(id, r.readBoolean());
          r.skipWhitespace();
          if (r.canRead() && r.peek() === ',') r.skip();
        }
        r.expect('}');
        if (want.size) { this.preds.push((e, g) => e.isPlayer && g.advancements.matchesSelector(want)); this.entities = false; }
        this.advanced = true; return;
      }
      case 'predicate': {
        // (data packs bring the predicates; there are none here, so nothing passes one)
        const inv = this.invert(); r.readId(); this.preds.push(() => inv); return;
      }
    }
  }
}
/** an entity selector read on its own (a selector inside a text component) */
export function readSelector(r: StringReader, src: Source) { return new SelectorParser(r, src).parse(); }
const wrap = (v: number) => { let a = Math.fround(v % 360); if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };

/** BlockStateParser (no block entity data): an id and its properties, or with tags allowed a #tag */
export interface BlockArg { id: string; tag: boolean; props: Record<string, string>; nbt: Record<string, unknown> | null; /** the data as it was written (for the tags it keeps) */ nbtText?: string }
class BlockParser {
  sug: (b: SuggestionsBuilder) => void; private props: [string, string[]][] = []; private used = new Set<string>(); private id = ''; private values: Record<string, string> = {}; private nbt: Record<string, unknown> | null = null;
  constructor(private r: StringReader, private src: Source, private tags: boolean) {
    this.sug = tags ? (b) => { suggestResource(src.blockTags, b, '#'); suggestResource(src.blockNames, b); } : (b) => suggestResource(src.blockNames, b);
  }
  parse(): BlockArg {
    const r = this.r;
    if (r.canRead() && r.peek() === '#') {
      if (!this.tags) throw r.err('argument.block.tag.disallowed');
      const start = r.cursor; r.skip(); this.sug = (b) => suggestResource(this.src.blockTags, b, '#');
      const id = r.readId();
      if (!this.src.blockTags.includes(id)) { r.cursor = start; throw r.err('arguments.block.tag.unknown', id); }
      this.sug = () => {};
      // (a tag's members may be given properties too; they are checked on each block)
      if (r.canRead() && r.peek() === '[') this.properties(true);
      if (r.canRead() && r.peek() === '{') this.nbt = snbtValue(r, true) as Record<string, unknown>;
      return { id, tag: true, props: this.values, nbt: this.nbt };
    }
    const start = r.cursor; this.id = r.readId();
    const props = this.src.blockProps(this.id);
    if (!props) { r.cursor = start; throw r.err('argument.block.id.invalid', this.id); }
    this.props = props;
    this.sug = (b) => { if (!b.remaining && this.props.length) b.suggest('['); if (!b.remaining && this.src.blockEntities.has(this.id)) b.suggest('{'); };
    if (r.canRead() && r.peek() === '[') { this.properties(); this.sug = (b) => { if (!b.remaining && this.src.blockEntities.has(this.id)) b.suggest('{'); }; }
    let nbtText: string | undefined;
    if (r.canRead() && r.peek() === '{' && this.src.blockEntities.has(this.id)) { this.sug = () => {}; const at = r.cursor; this.nbt = snbtValue(r, true) as Record<string, unknown>; nbtText = r.s.slice(at, r.cursor); }
    return { id: this.id, tag: false, props: this.values, nbt: this.nbt, nbtText };
  }
  private names(b: SuggestionsBuilder) { const p = b.remainingLower; for (const [k] of this.props) if (!this.used.has(k) && k.startsWith(p)) b.suggest(k + '='); }
  private properties(free = false) {
    const r = this.r; r.skip();
    if (free) {
      // BlockStateParser.readVagueProperties: any name and value
      r.skipWhitespace();
      while (r.canRead() && r.peek() !== ']') {
        r.skipWhitespace(); const k = r.readString(); r.skipWhitespace();
        if (!r.canRead() || r.peek() !== '=') throw r.err('argument.block.property.novalue', k, this.id);
        r.skip(); r.skipWhitespace(); this.values[k] = r.readString(); r.skipWhitespace();
        if (r.canRead()) { if (r.peek() !== ',') { if (r.peek() !== ']') throw r.err('argument.block.property.unclosed'); break; } r.skip(); }
      }
      if (r.canRead()) r.skip(); else throw r.err('argument.block.property.unclosed');
      return;
    }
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
      this.used.add(key); this.values[key] = v;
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
/** the component types (DataComponentType registry), or the few an older setup knew */
const itemComponents = (src: Source) => src.registry('minecraft:data_component_type') ?? ['minecraft:custom_name', 'minecraft:damage', 'minecraft:enchantments', 'minecraft:stored_enchantments'];
/** ItemParser: an item id, then [component=value,...] */
export interface ItemArg { id: string; comps: Record<string, unknown>; removed: string[]; /** the components as typed tags */ tags?: Record<string, import('./cmd/tag').Tag> }
class ItemParser {
  sug: (b: SuggestionsBuilder) => void; private comps: Record<string, unknown> = {}; private tags: Record<string, import('./cmd/tag').Tag> = {}; private removed: string[] = [];
  constructor(private r: StringReader, private src: Source) { this.sug = (b) => suggestResource(src.items, b); }
  parse(): ItemArg {
    const r = this.r, start = r.cursor, id = r.readId();
    if (!this.src.items.includes(id)) { r.cursor = start; throw r.err('argument.item.id.invalid', id); }
    this.sug = (b) => { if (!b.remaining) b.suggest('['); };
    if (r.canRead() && r.peek() === '[') { this.sug = () => {}; this.components(); }
    return { id, comps: this.comps, removed: this.removed, tags: this.tags };
  }
  private names(b: SuggestionsBuilder, suffix: string) { for (const s of suggestResource(itemComponents(this.src), b.createOffset(b.start)).result) b.suggest(s.text + suffix); }
  private components() {
    const r = this.r; r.expect('[');
    this.sug = (b) => { b.suggest('!'); this.names(b, '='); };
    const seen = new Set<string>();
    while (r.canRead() && r.peek() !== ']') {
      r.skipWhitespace();
      const remove = r.canRead() && r.peek() === '!'; if (remove) { r.skip(); this.sug = (b) => this.names(b, ''); }
      if (!r.canRead()) throw r.err('argument.item.component.expected');
      const at = r.cursor, id = r.readId();
      if (!itemComponents(this.src).includes(id)) { r.cursor = at; throw r.err('arguments.item.component.unknown', id); }
      if (seen.has(id)) throw new CSE(this.src.tr('arguments.item.component.repeated', id));
      seen.add(id);
      if (!remove) {
        this.sug = (b) => { if (!b.remaining) b.suggest('='); };
        r.skipWhitespace(); r.expect('='); this.sug = () => {}; r.skipWhitespace();
        try { const res = readTag(r.s, r.cursor); r.cursor = res.end; this.tags[id] = res.tag; this.comps[id] = plain(res.tag); } catch (e) { throw nbtError(r, e); }
      } else this.removed.push(id);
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
/** an SNBT value read with the game's grammar (its errors), given as plain values to the parts that take those */
function snbtValue(r: StringReader, compound = false): unknown {
  try { const res = compound ? readCompound(r.s, r.cursor) : readTag(r.s, r.cursor); r.cursor = res.end; return plain(res.tag); }
  catch (e) { throw nbtError(r, e); }
}
/** a syntax error of SNBT or of a path, as a command syntax error at its place */
function nbtError(r: StringReader, e: unknown): unknown {
  if (e instanceof PathError || e instanceof SnbtSyntax) { if (e.at >= 0) r.cursor = Math.min(e.at, r.s.length); return r.err(e.key, ...e.args); }
  return e;
}

/** the parser of a stateful argument run for its suggestions (parse what is there, then suggest from where it stopped) */
function stateful<P extends { sug: (b: SuggestionsBuilder) => void; parse(): unknown }>(make: (r: StringReader, src: Source) => P): ArgType {
  return {
    parse(r, _n, src) { return make(r, src).parse(); },
    suggest(b, _n, src) {
      const r = new StringReader(b.input, b.start, src.tr), p = make(r, src);
      try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; }
      const o = b.createOffset(r.cursor); p.sug(o); return o.result;
    },
  };
}
const registryIds = (src: Source, reg: string, r?: StringReader): string[] => { const l = src.registry(reg); if (!l && r) throw r.err('command.exception', 'unknown registry ' + reg); return l ?? []; };

const numberArg = (kind: 'integer' | 'float' | 'double' | 'long'): ArgType => ({
  parse(r, n) {
    const s = r.cursor, v = kind === 'integer' ? r.readInt() : kind === 'long' ? r.readLong() : kind === 'float' ? r.readFloat() : r.readDouble();
    range(r, s, v, num(n.props, 'min'), num(n.props, 'max'), kind); return v;
  },
});
const ANCHORS = ['eyes', 'feet'], HEIGHTMAPS = ['world_surface', 'motion_blocking', 'motion_blocking_no_leaves', 'ocean_floor'];
const COLORS = ['black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray', 'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white'];
const OPERATIONS = ['=', '+=', '-=', '*=', '/=', '%=', '<', '>', '><'];
/** a word of fixed choices (StringRepresentableArgument) */
const choice = (values: string[], invalid: string): ArgType => ({
  parse(r) { const s = r.cursor, w = r.readUnquotedString(); if (!values.includes(w)) { r.cursor = s; throw r.err(invalid, w); } return w; },
  suggest(b) { return suggestStrings(values, b).result; },
});
/** ScoreHolderArgument: *, a selector, or a name (which need not be a player's) */
const scoreHolder: ArgType = {
  parse(r, n, src) {
    if (r.canRead() && r.peek() === '@') return { selector: new SelectorParser(r, src).parse() };
    const s = r.cursor; while (r.canRead() && r.peek() !== ' ') r.skip();
    const name = r.s.slice(s, r.cursor);
    if (name === '*') return { all: true };
    void n; return { name };
  },
  suggest(b, _n, src) { const r = new StringReader(b.input, b.start, src.tr), p = new SelectorParser(r, src); try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; } const o = b.createOffset(r.cursor); p.sug(o); suggestStrings(src.scoreHolders(), o); return o.result; },
};
export const TYPES: Record<string, ArgType> = {
  'brigadier:bool': {
    parse(r) { return r.readBoolean(); },
    suggest(b) { if ('true'.startsWith(b.remainingLower)) b.suggest('true'); if ('false'.startsWith(b.remainingLower)) b.suggest('false'); return b.result; },
  },
  'brigadier:integer': numberArg('integer'), 'brigadier:float': numberArg('float'), 'brigadier:double': numberArg('double'), 'brigadier:long': numberArg('long'),
  'brigadier:string': {
    parse(r, n) { const t = n.props?.type; if (t === 'greedy') { const v = r.remaining; r.cursor = r.s.length; return v; } return t === 'word' ? r.readUnquotedString() : r.readString(); },
  },
  'minecraft:entity': {
    parse(r, n, src) {
      const start = r.cursor, players = n.props?.type === 'players', single = n.props?.amount === 'single', sel = new SelectorParser(r, src).parse();
      if (sel.max > 1 && single) { r.cursor = start; throw r.err(players ? 'argument.player.toomany' : 'argument.entity.toomany'); }
      if (sel.includesEntities && players && !sel.current) { r.cursor = start; throw r.err('argument.player.entities'); }
      return sel;
    },
    suggest(b, n, src) {
      const r = new StringReader(b.input, b.start, src.tr), p = new SelectorParser(r, src);
      try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; }
      const o = b.createOffset(r.cursor); p.sug(o); return o.result;
    },
  },
  'minecraft:game_profile': {
    parse(r, _n, src) { if (r.canRead() && r.peek() === '@') return { selector: new SelectorParser(r, src).parse() }; const s = r.cursor; while (r.canRead() && r.peek() !== ' ') r.skip(); return { name: r.s.slice(s, r.cursor) }; },
    suggest(b, _n, src) { const r = new StringReader(b.input, b.start, src.tr), p = new SelectorParser(r, src); try { p.parse(); } catch (e) { if (!(e instanceof CSE)) throw e; } const o = b.createOffset(r.cursor); p.sug(o); return o.result; },
  },
  'minecraft:score_holder': scoreHolder,
  'minecraft:item_stack': stateful((r, src) => new ItemParser(r, src)),
  'minecraft:item_predicate': {
    // ItemPredicateArgument: an item or #tag (or * for anything), with component tests in brackets
    parse(r, _n, src) {
      const start = r.cursor;
      if (r.canRead() && r.peek() === '*') { r.skip(); return { any: true, tests: itemTests(r) } satisfies ItemPredArg; }
      const tag = r.canRead() && r.peek() === '#'; if (tag) r.skip();
      const id = r.readId();
      if (tag ? !src.itemTags.includes(id) : !src.items.includes(id)) { r.cursor = start; throw r.err(tag ? 'arguments.item.tag.unknown' : 'argument.item.id.invalid', id); }
      return { id, tag, tests: itemTests(r) } satisfies ItemPredArg;
    },
    suggest(b, _n, src) { suggestResource(src.itemTags, b, '#'); suggestResource(src.items, b); return b.result; },
  },
  'minecraft:block_state': stateful((r, src) => new BlockParser(r, src, false)),
  'minecraft:block_predicate': stateful((r, src) => new BlockParser(r, src, true)),
  'minecraft:block_pos': {
    parse(r) { return coords3(r, true); },
    suggest(b, _n, src) { const at = src.relevant(); return suggestCoords(b, b.remaining.startsWith('^') ? [['^', '^', '^']] : [at ?? ['~', '~', '~']], validator((r) => coords3(r, true))); },
  },
  'minecraft:vec3': {
    // (Vec3Argument.vec3(false): the particle's spread takes whole numbers as they are)
    parse(r, n) { return coords3(r, false, n.props?.auto_center !== false && n.props?.center !== false && n.path !== 'particle name pos delta'); },
    suggest(b, _n, src) { const at = src.absolute(); return suggestCoords(b, b.remaining.startsWith('^') ? [['^', '^', '^']] : [at ?? ['~', '~', '~']], validator((r) => coords3(r, false))); },
  },
  'minecraft:vec2': { parse(r) { return coords2(r, false); } },
  'minecraft:column_pos': { parse(r) { return coords2(r, true); } },
  'minecraft:rotation': {
    parse(r) {
      const start = r.cursor;
      if (!r.canRead()) throw r.err('argument.rotation.incomplete');
      const yaw = worldCoord(r, false);
      if (!r.canRead() || r.peek() !== ' ') { r.cursor = start; throw r.err('argument.rotation.incomplete'); }
      r.skip(); const pitch = worldCoord(r, false);
      return { yaw, pitch };
    },
  },
  'minecraft:angle': {
    parse(r) { if (!r.canRead()) throw r.err('argument.angle.incomplete'); const rel = r.peek() === '~'; if (rel) r.skip(); const v = r.canRead() && r.peek() !== ' ' ? r.readFloat() : 0; if (!Number.isFinite(v)) throw r.err('argument.angle.invalid'); return { rel, v }; },
  },
  'minecraft:time': {
    parse(r, n) {
      const v = r.readFloat(), unit = r.readUnquotedString(), f = ({ d: 24000, s: 20, t: 1, '': 1 } as Record<string, number>)[unit] ?? 0;
      if (!f) throw r.err('argument.time.invalid_unit');
      const ticks = Math.round(Math.fround(v * f)), min = num(n.props, 'min') ?? 0;
      if (ticks < min) throw r.err('argument.time.tick_count_too_low', min, ticks);
      return ticks;
    },
    suggest(b) { const r = new StringReader(b.remaining); try { r.readFloat(); } catch { return []; } return suggestStrings(['d', 's', 't', ''], b.createOffset(b.start + r.cursor)).result; },
  },
  'minecraft:gamemode': choice(['survival', 'creative', 'adventure', 'spectator'], 'argument.gamemode.invalid'),
  'minecraft:entity_anchor': choice(ANCHORS, 'argument.anchor.invalid'),
  'minecraft:heightmap': choice(HEIGHTMAPS, 'argument.enum.invalid'),
  'minecraft:team_color': choice([...COLORS, 'reset'], 'argument.color.invalid'),
  'minecraft:operation': {
    parse(r) { const s = r.cursor; while (r.canRead() && r.peek() !== ' ') r.skip(); const op = r.s.slice(s, r.cursor); if (!OPERATIONS.includes(op)) { r.cursor = s; throw r.err(op ? 'arguments.operation.invalid' : 'arguments.operation.invalid'); } return op; },
    suggest(b) { return suggestStrings(OPERATIONS, b).result; },
  },
  'minecraft:swizzle': {
    parse(r) {
      const s = r.cursor, set = new Set<string>();
      while (r.canRead() && r.peek() !== ' ') { const c = r.read(); if (!'xyz'.includes(c) || set.has(c)) { r.cursor = s; throw r.err('arguments.swizzle.invalid'); } set.add(c); }
      return set;
    },
    suggest(b) { return suggestStrings(['xyz', 'x', 'y', 'z', 'xy', 'xz', 'yz'], b).result; },
  },
  'minecraft:int_range': { parse(r) { return readRange(r, true); } },
  'minecraft:float_range': { parse(r) { return readRange(r, false); } },
  'minecraft:dimension': {
    parse(r, _n, src) { const s = r.cursor, id = r.readId(); if (!src.dimensions.includes(id)) { r.cursor = s; throw r.err('argument.dimension.invalid', id); } return id; },
    suggest(b, _n, src) { return suggestResource(src.dimensions, b).result; },
  },
  'minecraft:objective': {
    parse(r) { return r.readUnquotedString(); },
    suggest(b, _n, src) { return suggestStrings(src.objectives(), b).result; },
  },
  'minecraft:objective_criteria': {
    parse(r, _n, src) { const s = r.cursor; while (r.canRead() && r.peek() !== ' ') r.skip(); const c = r.s.slice(s, r.cursor); if (!src.criteriaNames().includes(c) && !/^minecraft\.[a-z_]+:minecraft\.[a-z0-9_./]+$/.test(c)) { r.cursor = s; throw r.err('argument.criteria.invalid', c); } return c; },
    suggest(b, _n, src) { return suggestStrings(src.criteriaNames(), b).result; },
  },
  'minecraft:scoreboard_slot': {
    parse(r, _n, src) { const s = r.cursor, w = r.readUnquotedString(); if (!src.displaySlots.includes(w)) { r.cursor = s; throw r.err('argument.scoreboardDisplaySlot.invalid', w); } return w; },
    suggest(b, _n, src) { return suggestStrings(src.displaySlots, b).result; },
  },
  'minecraft:team': { parse(r) { return r.readUnquotedString(); }, suggest(b, _n, src) { return suggestStrings(src.teams(), b).result; } },
  'minecraft:uuid': {
    parse(r) { const s = r.cursor; while (r.canRead() && /[0-9a-fA-F-]/.test(r.peek())) r.skip(); const u = r.s.slice(s, r.cursor); if (!/^[0-9a-fA-F]{1,8}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,4}-[0-9a-fA-F]{1,12}$/.test(u)) { r.cursor = s; throw r.err('argument.uuid.invalid'); } return u.toLowerCase(); },
  },
  'minecraft:hex_color': {
    parse(r) { const s = r.cursor, w = r.readUnquotedString(); if (!/^[0-9a-fA-F]{6}$/.test(w)) { r.cursor = s; throw r.err('argument.hexcolor.invalid', w); } return parseInt(w, 16); },
  },
  'minecraft:resource': {
    parse(r, n, src) {
      const reg = String(n.props?.registry), id = r.readId();
      if (!registryIds(src, reg, r).includes(id)) throw r.err('argument.resource.not_found', id, reg);
      return id;
    },
    suggest(b, n, src) { return suggestResource(registryIds(src, String(n.props?.registry)), b).result; },
  },
  'minecraft:resource_key': { parse(r) { return r.readId(); }, suggest(b, n, src) { return suggestResource(registryIds(src, String(n.props?.registry)), b).result; } },
  'minecraft:resource_or_tag_key': {
    parse(r) { const tag = r.canRead() && r.peek() === '#'; if (tag) r.skip(); return { tag, id: r.readId() }; },
    suggest(b, n, src) { const reg = String(n.props?.registry); suggestResource(src.registryTags(reg), b, '#'); return suggestResource(registryIds(src, reg), b).result; },
  },
  'minecraft:resource_or_tag': {
    parse(r, n, src) {
      const reg = String(n.props?.registry), s = r.cursor, tag = r.canRead() && r.peek() === '#'; if (tag) r.skip();
      const id = r.readId();
      if (tag ? !src.registryTags(reg).includes(id) : !registryIds(src, reg, r).includes(id)) { r.cursor = s; throw r.err(tag ? 'argument.resource_tag.not_found' : 'argument.resource.not_found', id, reg); }
      return { tag, id };
    },
    suggest(b, n, src) { const reg = String(n.props?.registry); suggestResource(src.registryTags(reg), b, '#'); return suggestResource(registryIds(src, reg), b).result; },
  },
  'minecraft:resource_location': { parse(r) { return r.readId(); } },
  // ResourceSelectorArgument: the elements whose ids match a pattern (* any characters, ? one; the game's namespace when
  // none is given), at least one
  'minecraft:resource_selector': {
    parse(r, n, src) {
      const reg = String(n.props?.registry), start = r.cursor;
      while (r.canRead() && /[0-9a-z_:/.\-*?]/.test(r.peek())) r.skip();
      const raw = r.s.slice(start, r.cursor), pattern = raw.includes(':') ? raw : 'minecraft:' + raw;
      // (FilenameUtils.wildcardMatch)
      const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\/-]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      const found = registryIds(src, reg, r).filter((id) => re.test(id));
      if (!found.length) throw r.err('argument.resource_selector.not_found', pattern, reg);
      return found;
    },
    // (/test suggests its tests, those of the game without their namespace: TestCommand.suggestTestInstanceIds)
    suggest(b, n, src) { const reg = String(n.props?.registry); return suggestResource(registryIds(src, reg), b, '', undefined, reg === 'minecraft:test_instance' ? (id) => id.replace(/^minecraft:/, '') : undefined).result; },
  },
  'minecraft:particle': {
    parse(r, _n, src) {
      const s = r.cursor, id = r.readId(); if (!registryIds(src, 'minecraft:particle_type').includes(id)) { r.cursor = s; throw r.err('particle.notFound', id); }
      const opts = r.canRead() && r.peek() === '{' ? snbtValue(r, true) : null;
      // (ParticleArgument.readParticle: the options as the type's codec reads them; 26.4's current_down needs its radius, a
      // number of zero or more, and bubble_column_up's pop chance is from 0 to 1)
      const o = (opts ?? {}) as Record<string, unknown>, k = id.replace(/^minecraft:/, '');
      if (k === 'current_down') {
        if (o.radius === undefined) throw r.err('particle.invalidOptions', `No key radius in MapLike[${JSON.stringify(o).replace(/"/g, '')}]`);
        if (typeof o.radius !== 'number' || !(o.radius >= 0)) throw r.err('particle.invalidOptions', `Value must be non-negative: ${o.radius}`);
      }
      if (k === 'bubble_column_up' && o.pop_chance !== undefined && (typeof o.pop_chance !== 'number' || !(o.pop_chance >= 0 && o.pop_chance <= 1))) throw r.err('particle.invalidOptions', `Value ${o.pop_chance} outside of range [0.0:1.0]`);
      return { id, opts };
    },
    suggest(b, _n, src) { return suggestResource(registryIds(src, 'minecraft:particle_type'), b).result; },
  },
  'minecraft:message': {
    // MessageArgument: the text to the end, with the selectors in it (for those who may use selectors)
    parse(r, _n, src) {
      const text = r.remaining, base = r.cursor, parts: { start: number; end: number; sel: import('./cmd/selector').Selector }[] = [];
      for (let i = 0; i < text.length; i++) {
        if (text[i] !== '@' || !(i + 1 < text.length && 'aenprs'.includes(text[i + 1]))) continue;
        const sr = new StringReader(r.s, base + i, r.tr);
        try { const sel = new SelectorParser(sr, src).parse(); parts.push({ start: i, end: sr.cursor - base, sel }); i = sr.cursor - base - 1; } catch (e) { if (!(e instanceof CSE)) throw e; throw e; }
      }
      r.cursor = r.s.length; return { text, parts };
    },
  },
  'minecraft:component': {
    // ComponentArgument: a text component as SNBT (or JSON)
    parse(r) { return snbtValue(r); },
  },
  'minecraft:style': { parse(r) { return snbtValue(r, true); } },
  'minecraft:nbt_compound_tag': { parse(r) { return snbtValue(r, true); } },
  // NbtPathArgument: the path, and where its parts end (for the error of a path that finds nothing)
  'minecraft:nbt_path': {
    parse(r) {
      try { const { path, end } = NbtPath.parse(r.s, r.cursor); r.cursor = end; return path; }
      catch (e) { throw nbtError(r, e); }
    },
  },
  'minecraft:nbt_tag': { parse(r) { return snbtValue(r); } },
  'minecraft:item_slot': {
    parse(r, _n, src) { const s = r.cursor, w = r.readUnquotedString(); if (src.slotNames().indexOf(w) < 0) { r.cursor = s; throw r.err('slot.unknown', w); } return w; },
    suggest(b, _n, src) { return suggestStrings(src.slotNames(), b).result; },
  },
  // ResourceOrIdArgument: an id of the registry (which must hold it), or the thing itself written as SNBT
  'minecraft:loot_table': resourceOrId('minecraft:loot_table'),
  'minecraft:loot_modifier': resourceOrId('minecraft:item_modifier'),
  'minecraft:loot_predicate': resourceOrId('minecraft:predicate'),
  'minecraft:context_int_provider': resourceOrId('minecraft:context_int_provider'),
  'minecraft:context_float_provider': resourceOrId('minecraft:context_float_provider'),
  // SwingAnimationArgument: the kind of swing
  // SwingAnimationArgument: the error where the word ends
  'minecraft:swing_animation': {
    parse(r) { const w = r.readUnquotedString(); if (!['none', 'whack', 'stab'].includes(w)) throw r.err('argument.swing_animation.invalid', w); return w; },
    suggest(b) { return suggestStrings(['none', 'whack', 'stab'], b).result; },
  },
  'minecraft:feature': resourceOrId('minecraft:worldgen/feature'),
  'minecraft:dialog': resourceOrId('minecraft:dialog'),
  // FunctionArgument: a function, or # and a tag of them (whether they are there is asked when it runs)
  'minecraft:function': {
    parse(r) { const tag = r.canRead() && r.peek() === '#'; if (tag) r.skip(); const id = r.readId(); return { tag, id } satisfies FunctionArg; },
    suggest(b, _n, src) { suggestResource(src.functionTags(), b, '#'); return suggestResource(src.functionIds(), b).result; },
  },
  // SlotSourceArgument: the name of a slot or of a group of slots (SlotRanges), else a slot source
  'minecraft:slot_source': {
    parse(r, n, src) {
      let e = r.cursor; while (e < r.s.length && r.s[e] !== ' ') e++;
      const name = r.s.slice(r.cursor, e), slots = SLOT_RANGES.get(name);
      if (slots) { r.cursor = e; return { name, slots } satisfies SlotSourceArg; }
      const res = resourceOrId('minecraft:slot_source').parse(r, n, src) as { id?: string; inline?: unknown };
      return { name: res.id ?? null, inline: res.inline ?? null } satisfies SlotSourceArg;
    },
    suggest(b, _n, src) { const sub = suggestStrings([...SLOT_RANGES.keys()], b).result; return [...sub, ...suggestResource(src.registry('minecraft:slot_source') ?? [], b).result]; },
  },
  'minecraft:template_mirror': choice(['none', 'front_back', 'left_right'], 'argument.enum.invalid'),
  'minecraft:template_rotation': choice(['none', 'clockwise_90', '180', 'counterclockwise_90'], 'argument.enum.invalid'),
};
/** what a slot source argument read: the slots of a name of SlotRanges, or a slot source written out */
export interface SlotSourceArg { name: string | null; slots?: number[]; inline?: unknown }
/** a test of an item predicate: a component there (or not), equal to a value, or a component predicate */
export interface ItemTest { neg: boolean; name: string; op: '' | '=' | '~'; value: import('./cmd/tag').Tag | null }
/** ItemPredicateArgument's result: an item, a #tag or anything, and the tests in brackets (each a list of alternatives) */
export interface ItemPredArg { any?: boolean; id?: string; tag?: boolean; tests: ItemTest[][] }
/** ComponentPredicateParser: [a, b=value, c~predicate, !d, e|f] after an item predicate */
function itemTests(r: StringReader): ItemTest[][] {
  const out: ItemTest[][] = [];
  if (!r.canRead() || r.peek() !== '[') return out;
  r.skip(); r.skipWhitespace();
  while (r.canRead() && r.peek() !== ']') {
    const alts: ItemTest[] = [];
    for (;;) {
      r.skipWhitespace();
      const neg = r.canRead() && r.peek() === '!'; if (neg) r.skip();
      const name = r.readId().replace(/^minecraft:/, ''); r.skipWhitespace();
      let op: ItemTest['op'] = '', value: ItemTest['value'] = null;
      if (r.canRead() && (r.peek() === '=' || r.peek() === '~')) {
        op = r.read() as '=' | '~'; r.skipWhitespace();
        try { const res = readTag(r.s, r.cursor); r.cursor = res.end; value = res.tag; } catch (e) { throw nbtError(r, e); }
      }
      alts.push({ neg, name, op, value }); r.skipWhitespace();
      if (r.canRead() && r.peek() === '|') { r.skip(); continue; }
      break;
    }
    out.push(alts); r.skipWhitespace();
    if (r.canRead() && r.peek() === ',') { r.skip(); r.skipWhitespace(); continue; }
    if (!r.canRead() || r.peek() !== ']') throw r.err('parsing.expected', ']');
  }
  r.expect(']');
  return out;
}
/** FunctionArgument.Result: a function's id, or a tag's */
export interface FunctionArg { tag: boolean; id: string }
/** ResourceOrIdArgument: what it read, an id or the value itself (plain, and as it was typed) */
export interface ResourceOrId { id?: string; inline?: unknown }
function resourceOrId(registry: string): ArgType {
  return {
    parse(r, _n, src) {
      const s = r.cursor; while (r.canRead() && /[a-z0-9_.\-:/]/.test(r.peek())) r.skip();
      if (r.cursor > s) {
        const raw = r.s.slice(s, r.cursor), id = raw.includes(':') ? (raw.startsWith(':') ? 'minecraft' + raw : raw) : 'minecraft:' + raw;
        if (!(src.registry(registry) ?? []).includes(id)) throw r.err('argument.resource_or_id.no_such_element', id, registry);
        return { id } satisfies ResourceOrId;
      }
      try { const res = readTag(r.s, s); r.cursor = res.end; return { inline: plain(res.tag) } satisfies ResourceOrId; }
      catch (e) { throw nbtError(r, e); }
    },
    suggest(b, _n, src) { return suggestResource(src.registry(registry) ?? [], b).result; },
  };
}
/** the suggestions the client makes for a node of its own kind (SerializableSuggestionTypes, but ask_server) */
const CLIENT_SUGGESTIONS: Record<string, (b: SuggestionsBuilder, n: CmdNode, src: Source) => Suggestion[]> = {
  // SuggestLiteralString
  'minecraft:literal': (b, n) => suggestStrings(n.suggestValues ?? [], b).result,
  // SuggestAvailableSounds: the sound events the client has
  'minecraft:available_sounds': (b, _n, src) => suggestResource(src.availableSounds(), b).result,
  // SuggestSummonableEntities, with the entity's name
  'minecraft:summonable_entities': (b, _n, src) => { const names = new Map(src.summonable.map((e) => [e.id, e.name])); return suggestResource(names.keys(), b, '', (id) => names.get(id)).result; },
  // SuggestPostEffects: the post effects the client knows
  'minecraft:post_effects': (b, _n, src) => suggestResource(src.postEffectIds(), b).result,
};
/** the suggestions of nodes with their own provider (ArgumentBuilder.suggests) */
const CUSTOM: Record<string, (b: SuggestionsBuilder, n: CmdNode, src: Source, ctx: Ctx) => Suggestion[]> = {
  'time set timemarker': (b, _n, src) => suggestResource(src.timeMarkers, b).result,
  // PlaceCommand.SUGGEST_TEMPLATES
  'place template template': (b, _n, src) => suggestResource(src.registry('minecraft:structure_template') ?? [], b).result,
  'time query timeline': (b, _n, src) => suggestResource(src.timelines, b).result,
  // BossBarCommands.SUGGEST_BOSS_BAR
  'bossbar remove id': (b, _n, src) => suggestResource(src.bossbarIds(), b).result,
  'bossbar get id': (b, _n, src) => suggestResource(src.bossbarIds(), b).result,
  'bossbar set id': (b, _n, src) => suggestResource(src.bossbarIds(), b).result,
  // StopwatchCommand.SUGGEST_STOPWATCHES
  'stopwatch query id': (b, _n, src) => suggestResource(src.stopwatchIds(), b).result,
  'stopwatch restart id': (b, _n, src) => suggestResource(src.stopwatchIds(), b).result,
  'stopwatch remove id': (b, _n, src) => suggestResource(src.stopwatchIds(), b).result,
  // ScheduleCommand.SUGGEST_SCHEDULE: the ids of what is scheduled, read as ids (a tag's cannot be: then there are none)
  'schedule clear function': (b, _n, src) => { const ids = src.scheduleIds(); return ids.some((i) => i.startsWith('#')) ? [] : suggestResource(ids, b).result; },
  // DataPackCommand.SELECTED_PACKS and UNSELECTED_PACKS (quoted when they need to be)
  'datapack enable name': (b, _n, src) => suggestStrings(src.packsAvailable().map(escapeIfRequired), b).result,
  'datapack enable name after existing': (b, _n, src) => suggestStrings(src.packsEnabled().map(escapeIfRequired), b).result,
  'datapack enable name before existing': (b, _n, src) => suggestStrings(src.packsEnabled().map(escapeIfRequired), b).result,
  'datapack disable name': (b, _n, src) => suggestStrings(src.packsEnabled().map(escapeIfRequired), b).result,
};
for (const a of ['grant', 'revoke']) {
  // the criteria of the advancement named before
  CUSTOM[`advancement ${a} targets only advancement criterion`] = (b, _n, src, ctx) => {
    const id = ctx.argText('advancement', b.input); return id ? suggestStrings(src.criteria(id.includes(':') ? id : 'minecraft:' + id), b).result : [];
  };
}
