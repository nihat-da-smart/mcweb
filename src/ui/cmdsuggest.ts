// CommandSuggestions: for a command typed into the chat, the colours of its arguments, the usage or the error at the
// cursor above the input, and the list of what may come next (shown at once with the Command Suggestions option, or
// with Tab); for a chat message, the player names on Tab.
import { Dispatcher, SuggestionsBuilder, makeSuggestions, applySuggestion, suggestStrings, CSE, type ParseResults, type Suggestion, type Suggestions, type Source } from '../game/brigadier';
import type { TextField, Screen } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { EFFECTS } from '../game/effects';
import { BOAT_ITEMS } from '../game/boats';

/** ARGUMENT_STYLES: aqua, yellow, green, light purple, gold, round again; the rest grey (LITERAL_STYLE), the unread red */
const ARG_STYLES = ['§b', '§e', '§a', '§d', '§6'];
const LINE_LIMIT = 10, FILL = 0xd0000000;

let tree: Dispatcher | null = null, loading: Promise<void> | null = null;
/** the command tree (public/commands.json, made by the setup); without it there are no suggestions */
function loadTree(): Promise<void> {
  return (loading ??= fetch('commands.json').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) tree = new Dispatcher(j); }).catch(() => {}));
}

/** ClientSuggestionProvider over the game */
function makeSource(g: Game): Source {
  const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id), short = (id: string) => id.replace(/^minecraft:/, '');
  const tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  const items = Object.keys(g.assets.items ?? {}).filter((i) => i !== 'air').map(ns);
  const itemTags = Object.keys(g.survival.gameData.itemTags ?? {}).map(ns);
  const blockNames = g.blocks.names.map(ns), blockTags = Object.keys(g.worldgen.blockTags ?? {}).map(ns);
  const mobs = g.mobs.types();
  const entityTypes = ['player', 'item', ...mobs].map(ns);
  const summonable = [...mobs, 'lightning_bolt', 'end_crystal', ...BOAT_ITEMS].map((id) => ({ id: ns(id), name: tr('entity.minecraft.' + id) }));
  const registries: Record<string, () => string[]> = {
    'minecraft:entity_type': () => [...new Set([...entityTypes, ...summonable.map((e) => e.id)])],
    'minecraft:mob_effect': () => Object.keys(EFFECTS).map(ns),
    'minecraft:enchantment': () => Object.keys(g.survival.ench.defs).map(ns),
    'minecraft:timeline': () => Object.keys(g.worldgen.timelines ?? { day: 1 }).map(ns),
    'minecraft:advancement': () => [...g.advancements.nodes.keys()].map(ns),
    'minecraft:recipe': () => Object.keys(g.survival.gameData.recipes ?? {}).filter((id) => !g.survival.recipes.isSpecial(id)).map(ns),
    'minecraft:worldgen/structure': () => Object.keys(g.worldgen.structures ?? {}).map(ns),
  };
  const cache = new Map<string, string[]>();
  const hitText = (abs: boolean): [string, string, string] | null => {
    const h = g.hit; if (!h) return null;
    return abs ? [h.px.toFixed(2), h.py.toFixed(2), h.pz.toFixed(2)] : [String(h.x), String(h.y), String(h.z)];
  };
  return {
    tr, playerName: g.playerName,
    canUse: (c) => g.cheats || ['help', 'me', 'seed'].includes(c),
    items, itemTags, blockNames, blockTags,
    blockProps: (id) => { const n = short(id); if (!id.startsWith('minecraft:') || !g.blocks.has(n)) return null; return g.blocks.props[g.blocks.block(n)]; },
    registry: (id) => { const f = registries[id]; if (!f) return null; let l = cache.get(id); if (!l) cache.set(id, (l = f())); return l; },
    registryTags: (id) => (id === 'minecraft:worldgen/structure' ? Object.keys(g.worldgen.structureTags ?? {}).map(ns) : []),
    entityTypes, summonable,
    relevant: () => hitText(false), absolute: () => hitText(true),
    timeMarkers: ['day', 'midnight', 'night', 'noon'].map(ns),
    timelines: Object.keys(g.worldgen.timelines ?? { day: 1 }).map(ns),
    criteria: (id) => Object.keys(g.advancements.nodes.get(short(id))?.criteria ?? {}),
  };
}

/** CommandSuggestions.getLastWordIndex: after the last run of whitespace */
const lastWordIndex = (s: string) => { let r = 0; const re = /\s+/g; let m: RegExpExecArray | null; while ((m = re.exec(s))) r = m.index + m[0].length; return r; };
const plain = (s: string) => s.replace(/§./g, '');

export class CommandSuggestions {
  private parsed: ParseResults | null = null; private parsedText = '';
  private pending: Suggestions | null = null; private list: SuggestionsList | null = null;
  /** commandUsage: lines with their colours, where they start and how wide they are */
  private usage: string[] = []; private usageX = 0; private usageW = 0;
  private isCommand = false; private isMessage = false;
  keep = false; allowSuggestions = false; allowHiding = true; messagesAllowed = true; commandsAllowed = true;
  private src: Source | null = null;
  constructor(readonly game: Game, readonly screen: Screen, readonly input: TextField) {
    if (!tree) void loadTree().then(() => { if (this.screen.ui?.screen === this.screen) this.updateCommandInfo(); });
  }
  private get source(): Source { return (this.src ??= makeSource(this.game)); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  setAllowSuggestions(v: boolean) { this.allowSuggestions = v; if (!v) this.list = null; }
  get visible() { return this.list !== null; }
  hide() { this.list = null; }
  /** updateCommandInfo: read the text again; the usage and (when allowed) the list follow */
  updateCommandInfo() {
    const text = this.input.value, cursor = this.input.cursorPos;
    if (this.parsed && this.parsedText !== text) { this.parsed = null; this.isCommand = false; this.isMessage = false; }
    if (!this.keep) { this.input.suggestion = null; this.list = null; }
    this.usage = [];
    const slash = text.startsWith('/');
    if (slash && tree) {
      if (!this.parsed) { this.parsed = tree.parse(text, 1, this.source); this.parsedText = text; this.isCommand = true; this.isMessage = this.hasMessageArgument(this.parsed); }
      if (cursor >= 1 && (!this.list || !this.keep)) { this.pending = tree.completions(this.parsed, cursor, this.source); this.updateUsageInfo(this.parsed, this.pending); }
    } else if (slash) {
      this.isCommand = true; this.pending = null;
      if (!this.commandsAllowed) this.usage.push('§c' + this.tr('chat_screen.commands_not_allowed'));
      this.recomputeWidth(); this.usageX = 0;
    } else if (text.trim()) {
      this.isMessage = true;
      const partial = text.slice(0, cursor), b = new SuggestionsBuilder(partial, lastWordIndex(partial));
      this.pending = makeSuggestions(partial, suggestStrings([this.game.playerName], b).result);
      if (!this.messagesAllowed) this.usage.push('§c' + this.tr('chat_screen.messages_not_allowed'));
      this.recomputeWidth(); this.usageX = 0;
    } else this.pending = null;
  }
  /** hasMessageArguments: a command that sends a message (/say, /me) counts as a chat message too */
  private hasMessageArgument(p: ParseResults): boolean {
    for (let c: ParseResults['ctx'] | null = p.ctx; c; c = c.child) for (const n of c.nodes) if (n.node.parser === 'minecraft:message') return true;
    return false;
  }
  private exceptionLine(e: CSE): string { const c = e.context(); return c === null ? e.message : this.tr('command.context.parse_error', e.message, e.cursor, c); }
  private updateUsageInfo(p: ParseResults, s: Suggestions) {
    const text = this.input.value, cursor = this.input.cursorPos; let trailing = false;
    if (cursor === text.length) {
      if (!s.list.length && p.errors.size) for (const e of p.errors.values()) this.usage.push(this.exceptionLine(e));
      else if (p.reader.canRead()) trailing = true;
    }
    const at = p.ctx.findSuggestionContext(cursor);
    if (!this.usage.length) {
      // fillNodeUsage: what the arguments that may follow look like, in grey
      const lines: string[] = [];
      for (const [n, u] of tree!.smartUsage(at.parent, this.source)) if (n.kind !== 'literal') lines.push('§7' + u);
      if (!lines.length && trailing) { const e = Dispatcher.parseException(p, this.source.tr); if (e) this.usage.push(this.exceptionLine(e)); }
      this.usage.push(...lines);
    }
    if (this.isCommand && !this.commandsAllowed) this.usage.push('§c' + this.tr('chat_screen.commands_not_allowed'));
    if (this.isMessage && !this.messagesAllowed) this.usage.push('§c' + this.tr('chat_screen.messages_not_allowed'));
    this.recomputeWidth();
    this.usageX = this.usage.length ? Math.min(Math.max(this.input.screenX(at.start), 0), this.input.screenX(0) + this.input.innerWidth - this.usageW) : 0;
    this.list = null;
    if (this.allowSuggestions && this.game.options.autoSuggestions) this.showSuggestions(false);
  }
  private recomputeWidth() { let w = 0; for (const l of this.usage) w = Math.max(w, this.game.uiAssets.textWidth(plain(l))); this.usageW = w; }
  /** sortSuggestions: what starts like the last word (or minecraft: and it) first */
  private sorted(s: Suggestions): Suggestion[] {
    const partial = this.input.value.slice(0, this.input.cursorPos), last = partial.slice(lastWordIndex(partial)).toLowerCase();
    const first: Suggestion[] = [], rest: Suggestion[] = [];
    for (const x of s.list) (x.text.startsWith(last) || x.text.startsWith('minecraft:' + last) ? first : rest).push(x);
    return first.concat(rest);
  }
  showSuggestions(immediate: boolean) {
    const s = this.pending; if (!s || !s.list.length) return;
    let w = 0; for (const x of s.list) w = Math.max(w, this.game.uiAssets.textWidth(x.text));
    const x = Math.min(Math.max(this.input.screenX(s.start), 0), this.input.screenX(0) + this.input.innerWidth - w);
    this.list = new SuggestionsList(this, x, this.screen.height - 12, w, this.sorted(s), immediate);
  }
  /** keyPressed: the list's keys first; Tab with no list shows it */
  keyPressed(e: KeyboardEvent): boolean {
    const vis = this.list !== null;
    if (vis && this.list!.keyPressed(e)) return true;
    if (e.code !== 'Tab' || (this.allowHiding && !vis)) return false;
    this.showSuggestions(true);
    return true;
  }
  mouseScrolled(scroll: number): boolean { return this.list !== null && this.list.mouseScrolled(Math.min(Math.max(scroll, -1), 1)); }
  mouseClicked(mx: number, my: number): boolean { return this.list !== null && this.list.mouseClicked(mx, my); }
  hasAllowedInput() { return this.isMessage && !this.messagesAllowed ? false : !this.isCommand || this.commandsAllowed; }
  /** formatChat for the input: grey, the arguments in turn in their colours, what could not be read red */
  format(text: string, offset: number): string | null {
    const p = this.parsed; if (!p) return null;
    const out: string[] = []; let from = 0, color = -1;
    for (const a of p.ctx.lastChild.args.values()) {
      if (++color >= ARG_STYLES.length) color = 0;
      const start = Math.max(a.start - offset, 0); if (start >= text.length) break;
      const end = Math.min(a.end - offset, text.length);
      if (end > 0) { out.push('§7' + text.slice(from, start), ARG_STYLES[color] + text.slice(start, end)); from = end; }
    }
    if (p.reader.canRead()) {
      const start = Math.max(p.reader.cursor - offset, 0);
      if (start < text.length) { const end = Math.min(start + p.reader.remainingLength, text.length); out.push('§7' + text.slice(from, start), '§c' + text.slice(start, end)); from = end; }
    }
    out.push('§7' + text.slice(from));
    return out.join('');
  }
  render(g: Gfx, mx: number, my: number) {
    if (this.list) { this.list.render(g, mx, my); return; }
    // renderUsage: the lines up from just above the input
    this.usage.forEach((l, i) => {
      const y = this.screen.height - 27 - 12 * i;
      g.fill(this.usageX - 1, y, this.usageW + 2, 12, FILL); g.formatted(l, this.usageX, y + 2, 0xffffff);
    });
  }
  narrate(text: string) { this.game.ui?.narrate?.(text, true); }
}

/** CommandSuggestions.SuggestionsList: up to ten lines above the input, the current one yellow */
class SuggestionsList {
  private rect: { x: number; y: number; w: number; h: number }; private original: string; private offset = 0; private current = 0;
  private lastMouse: [number, number] = [0, 0]; tabCycles = false; private lastNarrated: number;
  constructor(private o: CommandSuggestions, x: number, y: number, width: number, private list: Suggestion[], immediate: boolean) {
    const n = Math.min(list.length, LINE_LIMIT), input = o.input;
    this.rect = { x: x - (input.bordered ? 0 : 1), y: y - 3 - n * 12, w: width + 1, h: n * 12 };
    this.original = input.value; this.lastNarrated = immediate ? -1 : 0;
    this.select(0);
  }
  private contains(x: number, y: number) { const r = this.rect; return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  render(g: Gfx, mx: number, my: number) {
    const r = this.rect, limit = Math.min(this.list.length, LINE_LIMIT), prev = this.offset > 0, next = this.list.length > this.offset + limit;
    const moved = this.lastMouse[0] !== mx || this.lastMouse[1] !== my; if (moved) this.lastMouse = [mx, my];
    if (prev || next) {
      g.fill(r.x, r.y - 1, r.w, 1, FILL); g.fill(r.x, r.y + r.h, r.w, 1, FILL);
      // a dotted line where there is more
      for (let x = 0; x < r.w; x += 2) { if (prev) g.fill(r.x + x, r.y - 1, 1, 1, 0xffffffff); if (next) g.fill(r.x + x, r.y + r.h, 1, 1, 0xffffffff); }
    }
    let hovered = false;
    for (let i = 0; i < limit; i++) {
      const s = this.list[i + this.offset];
      g.fill(r.x, r.y + 12 * i, r.w, 12, FILL);
      if (mx > r.x && mx < r.x + r.w && my > r.y + 12 * i && my < r.y + 12 * i + 12) { if (moved) this.select(i + this.offset); hovered = true; }
      g.text(s.text, r.x + 1, r.y + 2 + 12 * i, i + this.offset === this.current ? 0xffff00 : 0xaaaaaa);
    }
    if (hovered) { const t = this.list[this.current].tooltip; if (t) g.tooltip([t], mx, my); }
    if (this.contains(mx, my)) g.requestCursor('pointer');
  }
  mouseClicked(x: number, y: number): boolean {
    if (!this.contains(x, y)) return false;
    const line = Math.floor((y - this.rect.y) / 12) + this.offset;
    if (line >= 0 && line < this.list.length) { this.select(line); this.useSuggestion(); }
    return true;
  }
  mouseScrolled(scroll: number): boolean {
    const m = this.o.screen.ui;
    if (!this.contains(m.mx, m.my)) return false;
    this.offset = Math.min(Math.max(Math.trunc(this.offset - scroll), 0), Math.max(this.list.length - LINE_LIMIT, 0));
    return true;
  }
  keyPressed(e: KeyboardEvent): boolean {
    if (e.code === 'ArrowUp') { this.cycle(-1); this.tabCycles = false; return true; }
    if (e.code === 'ArrowDown') { this.cycle(1); this.tabCycles = false; return true; }
    if (e.code === 'Tab') { if (this.tabCycles) this.cycle(e.shiftKey ? -1 : 1); this.useSuggestion(); return true; }
    if (e.code === 'Escape') { this.o.hide(); this.o.input.suggestion = null; return true; }
    return false;
  }
  private cycle(dir: number) {
    this.select(this.current + dir);
    const first = this.offset, last = this.offset + LINE_LIMIT - 1, max = Math.max(this.list.length - LINE_LIMIT, 0);
    if (this.current < first) this.offset = Math.min(Math.max(this.current, 0), max);
    else if (this.current > last) this.offset = Math.min(Math.max(this.current + 1 - LINE_LIMIT, 0), max);
  }
  private select(i: number) {
    const n = this.list.length; this.current = ((i % n) + n) % n;
    const s = this.list[this.current], applied = applySuggestion(s, this.original), v = this.o.input.value;
    // calculateSuggestionSuffix: what the suggestion adds after the text, in grey
    this.o.input.suggestion = applied.startsWith(v) ? applied.slice(v.length) : null;
    if (this.lastNarrated !== this.current) {
      this.lastNarrated = this.current;
      const t = (k: string, ...a: (string | number)[]) => this.o.game.uiAssets.tr(k, ...a);
      this.o.narrate(s.tooltip ? t('narration.suggestion.tooltip', this.current + 1, n, s.text, s.tooltip) : t('narration.suggestion', this.current + 1, n, s.text));
    }
  }
  /** useSuggestion: the text becomes the suggestion's, the cursor after it; Tab again goes on to the next */
  private useSuggestion() {
    const s = this.list[this.current], input = this.o.input;
    this.o.keep = true;
    input.setValue(applySuggestion(s, this.original));
    const end = s.start + s.text.length; input.setCursorPosition(end); input.setHighlightPos(end);
    this.select(this.current);
    this.o.keep = false; this.tabCycles = true;
  }
}
