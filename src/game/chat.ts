// The chat (ChatComponent): the messages at the lower left, the history of what was sent, and the commands behind "/".
import { decorateChat } from './chattypes';
import type { Game } from '../engine/game';
import type { Gfx } from '../ui/gfx';
import { FORMAT_COLORS } from '../ui/gfx';
import { isFontMark } from '../ui/fonts';
import { perform, playerSource, commandTree } from './cmd/engine';
import './cmd/commands/index';
import { hoverAtX, withHover } from '../ui/hover';
import { clickAtX, type ClickAction } from '../ui/click';

/** GuiMessageSource: what the client says itself, what the server says, what players say */
export type ChatSource = 'client' | 'server' | 'player';
interface Message { text: string; time: number; /** the grey bar of a system message */ tag: boolean; source: ChatSource }
interface Line { text: string; time: number; tag: boolean; }
const MAX = 100;
/** ChatComponent.getWidth and getHeight: the chat's size from the shares the options keep */
export const chatWidth = (pct: number) => Math.floor(pct * 280 + 40);
export const chatHeight = (pct: number) => Math.floor(pct * 160 + 20);
/** ChatAbilities: what the chat visibility option leaves the player (ChatRestriction.CHAT_DISABLED_BY_OPTIONS and CHAT_AND_COMMANDS_DISABLED_BY_OPTIONS) */
export interface ChatAbilities { restricted: boolean; sendMessages: boolean; sendCommands: boolean; receivePlayer: boolean; receiveSystem: boolean; restriction: string | null }

export class Chat {
  /** wrapped lines, the newest first (trimmedMessages), and every message kept (allMessages) */
  private lines: Line[] = []; private messages: Message[] = [];
  /** ChatListener: player messages held back by the chat delay, and when the last one was shown */
  private queue: Message[] = []; private previousMessageTime = 0;
  /** what the player sent, the oldest first (ChatComponent.recentChat) */
  recent: string[] = [];
  private scroll = 0; private newSinceScroll = false;
  /** Hud.guiTicks: the clock the lines fade by */
  ticks = 0;
  /** true while the chat screen is open (ChatComponent.isChatFocused) */
  focused = false;
  constructor(private game: Game) {
    // the command tree, read once the game starts
    void commandTree();
    // CommandHistory: the last commands survive a restart
    try { const h = JSON.parse(localStorage.getItem('mcweb.commandHistory') ?? '[]'); if (Array.isArray(h)) this.recent = h.filter((s) => typeof s === 'string').slice(-50); } catch { /* none */ }
  }
  private get o() { return this.game.options; }
  /** Minecraft.computeChatAbilities: the chat visibility option takes away player chat (commands only) or everything (hidden) */
  abilities(): ChatAbilities {
    const v = this.o.chatVisibility;
    return { restricted: v !== 'full', sendMessages: v === 'full', sendCommands: v !== 'hidden', receivePlayer: v === 'full', receiveSystem: v !== 'hidden', restriction: v === 'hidden' ? 'chat_restriction.chat_and_commands_disabled_by_options' : v === 'system' ? 'chat_restriction.chat_disabled_by_options' : null };
  }
  /** ChatAbilities.visibleMessagesFilter: what the client says itself always shows */
  private visible(m: Message): boolean { const a = this.abilities(); return m.source === 'client' || (m.source === 'player' ? a.receivePlayer : a.receiveSystem); }
  /** ChatListener.tick: a held back message shows once the delay has passed since the last one (the delay stops while paused) */
  tick() {
    this.ticks++;
    const delay = Math.trunc(this.o.chatDelay * 1000);
    if (this.game.paused) { if (delay > 0) this.previousMessageTime += 50; return; }
    if (!this.queue.length) return;
    if (delay === 0) { this.flushQueue(); return; }
    // (one message a tick: those that no longer show are passed over)
    if (performance.now() >= this.previousMessageTime + delay) { let m; do m = this.queue.shift(); while (m && !this.accept(m)); }
  }
  /** ChatListener.flushQueue */
  flushQueue() { const q = this.queue; this.queue = []; for (const m of q) this.accept(m); this.previousMessageTime = 0; }
  /** ChatListener.acceptNextDelayedMessage */
  acceptNext() { const m = this.queue.shift(); if (m) this.accept(m); }
  get queueSize() { return this.queue.length; }
  /**
   * A message arrives: system messages (from the server, or the client's own) carry the grey tag; player messages wait out
   * the chat delay (ChatListener.handleMessage). What the chat visibility hides is dropped.
   */
  add(text: string, tag = true, source: ChatSource = tag ? 'server' : 'player') {
    for (const part of text.split('\n')) {
      const msg: Message = { text: part, time: this.ticks, tag, source };
      if (source === 'player' && this.o.chatDelay > 0) this.queue.push(msg); else this.accept(msg);
    }
  }
  private accept(m: Message): boolean {
    m.time = this.ticks;
    if (!this.visible(m)) return false;
    // GameNarrator: player chat when narrating chat, system messages when narrating anything
    if (m.source === 'player') this.game.narrator.sayChat(m.text); else this.game.narrator.saySystemChat(m.text);
    this.push(m);
    this.messages.unshift(m); if (this.messages.length > MAX) this.messages.length = MAX;
    if (m.source === 'player') this.previousMessageTime = performance.now();
    return true;
  }
  /** the width lines are broken at: the chat's width at its scale */
  private get wrapWidth() { return Math.floor(chatWidth(this.o.chatWidth) / this.o.chatScale); }
  private push(msg: Message) {
    for (const line of this.wrap(msg.text, this.wrapWidth)) {
      if (this.focused && this.scroll > 0) { this.newSinceScroll = true; this.scrollBy(1); }
      this.lines.unshift({ text: line, time: msg.time, tag: msg.tag });
    }
    if (this.lines.length > MAX) this.lines.length = MAX;
  }
  /** ChatComponent.rescaleChat: the lines broken again (the size changed) and filtered again (the visibility changed) */
  rescale() {
    this.resetScroll(); this.lines = [];
    for (let i = this.messages.length - 1; i >= 0; i--) { const m = this.messages[i]; if (this.visible(m)) this.push(m); }
  }
  /**
   * ComponentRenderUtils.wrapComponents: breaks at spaces (inside a word when it has to), the formatting carries over and
   * every continuation line starts with a space.
   */
  private wrap(text: string, maxWidth: number): string[] {
    const a = this.game.uiAssets, out: string[] = [];
    let line = '', width = 0, style = '', bold = false, lastSpace = -1, styleAtSpace = '', first = true, font = a.font, fontMark = '', fontAtSpace = '';
    // (a continuation line starts with a space in the font the line before ended in)
    const start = () => { line = (first ? '' : ' ') + style + fontMark; width = first ? 0 : a.space; lastSpace = -1; };
    start();
    for (let i = 0; i < text.length; i++) {
      let ch = text[i];
      if (ch === '§' && i + 1 < text.length) {
        const raw = text.charCodeAt(i + 1), k = text[++i].toLowerCase();
        if (isFontMark(raw)) { font = a.fonts.ofMark(raw); fontMark = '§' + text[i]; line += fontMark; continue; }
        if (k === '#') { const code = text.slice(i - 1, i + 7); i += 6; style = code; bold = false; line += code; continue; }
        if (FORMAT_COLORS[k] !== undefined || k === 'r') { style = '§' + k; bold = false; if (k === 'r') { font = a.font; fontMark = ''; } } else { style += '§' + text[i]; if (k === 'l') bold = true; }
        line += '§' + text[i]; continue;
      }
      const cp = text.codePointAt(i)!; if (cp > 0xffff) { ch = String.fromCodePoint(cp); i++; }
      const w = font.advance(ch) + (bold ? 1 : 0);
      if (width + w > maxWidth && line.length > 0) {
        first = false;
        if (ch === ' ') { out.push(line); start(); continue; }
        if (lastSpace >= 0) {
          // back to the last space: the rest of the word moves to the next line
          const rest = line.slice(lastSpace + 1); out.push(line.slice(0, lastSpace));
          const keep = style, keepFont = fontMark; style = styleAtSpace; fontMark = fontAtSpace; start(); style = keep; fontMark = keepFont;
          line += rest; width += this.game.ui.g.formattedWidth(fontAtSpace + rest);
        } else { out.push(line); start(); }
      }
      if (ch === ' ') { lastSpace = line.length; styleAtSpace = style; fontAtSpace = fontMark; }
      line += ch; width += w;
    }
    out.push(line);
    return out;
  }
  /** F3 + D, and a new world */
  clear(history: boolean) { this.flushQueue(); this.lines = []; this.messages = []; this.scroll = 0; this.newSinceScroll = false; if (history) this.recent = []; }
  addRecent(msg: string) {
    if (msg !== this.recent[this.recent.length - 1]) { if (this.recent.length >= MAX) this.recent.shift(); this.recent.push(msg); }
    if (msg.startsWith('/')) { try { localStorage.setItem('mcweb.commandHistory', JSON.stringify(this.recent.filter((s) => s.startsWith('/')).slice(-50))); } catch { /* storage blocked */ } }
  }
  /** ChatComponent.getLinesPerPage: the focused or unfocused height over the height of a line */
  linesPerPage(): number { return Math.trunc(chatHeight(this.focused ? this.o.chatHeightFocused : this.o.chatHeightUnfocused) / this.lineHeight()); }
  private lineHeight(): number { return Math.trunc(9 * (this.o.chatLineSpacing + 1)); }
  resetScroll() { this.scroll = 0; this.newSinceScroll = false; }
  scrollBy(dir: number) {
    this.scroll += dir;
    const max = this.lines.length - this.linesPerPage();
    if (this.scroll > max) this.scroll = max;
    if (this.scroll <= 0) { this.scroll = 0; this.newSinceScroll = false; }
  }
  /** ChatScreen.handleChatInput: a command behind the slash, a chat line otherwise */
  send(raw: string) {
    const msg = raw.trim().replace(/\s+/g, ' ').slice(0, 256);
    if (!msg) return;
    this.addRecent(msg);
    // (a mod's own command, or a mod that keeps the line from the chat)
    if (msg.startsWith('/') && this.game.mods.command(msg.slice(1))) return;
    if (!msg.startsWith('/') && this.game.mods.emit('chat', { message: msg }).cancelled) return;
    // (on a server: the server reads it, and sends back what is to show)
    if (this.game.remote) { this.game.remote.chat(msg); return; }
    if (msg.startsWith('/')) perform(playerSource(this.game), msg.slice(1));
    else this.add(decorateChat(this.game, 'chat', this.game.cmdEntities.player().display(), msg), false, 'player');
  }
  /** ChatComponent.draft: an unsent line kept for the next time the chat opens (Save Unsent Chats) */
  draft: string | null = null;
  /** where the restricted prompt is (the line to click above the messages of the open chat), when it is drawn */
  restrictedAt: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** where the pending lines are (a click there shows the next held back message) */
  queueAt: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** the lines drawn last, where their text starts (in the chat's own units), and the scale (for what the pointer is on) */
  private drawn: { text: string; top: number }[] = []; private drawnScale = 1;
  /** the tooltip of the text under the pointer in the open chat (HoveredTextEffects.TOOLTIP_AND_CURSOR), if it has one */
  hoverAt(g: Gfx, mx: number, my: number): string | null {
    if (!this.focused) return null;
    const lx = mx / this.drawnScale - 4, ly = my / this.drawnScale;
    for (const l of this.drawn) if (ly >= l.top && ly < l.top + 9) return hoverAtX(g, l.text, lx);
    return null;
  }
  /** the click event of the text under the pointer in the open chat (ChatScreen.mouseClicked), if it has one */
  clickAt(g: Gfx, mx: number, my: number): ClickAction | null {
    if (!this.focused) return null;
    const lx = mx / this.drawnScale - 4, ly = my / this.drawnScale;
    for (const l of this.drawn) if (ly >= l.top && ly < l.top + 9) return clickAtX(g, l.text, lx);
    return null;
  }
  /**
   * ChatComponent.extractRenderState: the lines above the hotbar at the chat's size and scale, fading after ten seconds
   * unless the chat is open; while it is open the scroll bar, the pending lines of the chat delay and, when the chat is
   * restricted, the line that leads to the restrictions
   */
  render(g: Gfx, restrictedPrompt = false) {
    this.restrictedAt = null; this.queueAt = null; this.drawn = [];
    const total = this.lines.length, queued = this.queue.length;
    if (!total && !restrictedPrompt && !queued) return;
    const o = this.o, scale = o.chatScale;
    if (scale <= 0) return;
    const maxWidth = Math.ceil(chatWidth(o.chatWidth) / scale), chatBottom = Math.floor((g.height - 40) / scale);
    const textOpacity = Math.fround(o.chatOpacity) * 0.9 + 0.1, bgOpacity = o.textBackgroundOpacity, spacing = o.chatLineSpacing;
    const entryHeight = Math.trunc(9 * (spacing + 1)), toText = Math.round(8 * (spacing + 1) - 4 * spacing);
    const black = (a: number) => (Math.max(0, Math.min(255, Math.floor(a * 255))) << 24) >>> 0;
    const c = g.ctx; c.save(); c.scale(scale, scale); c.translate(4, 0); this.drawnScale = scale;
    const per = this.linesPerPage(), n = Math.min(total - this.scroll, per), shown: [Line, number, number][] = [];
    for (let i = n - 1; i >= 0; i--) {
      const line = this.lines[i + this.scroll];
      let alpha = 1;
      if (!this.focused) { let t = (1 - (this.ticks - line.time) / 200) * 10; t = Math.min(Math.max(t, 0), 1); alpha = t * t; }
      if (alpha > 1.0e-5) shown.push([line, i, alpha]);
    }
    for (const [, i, alpha] of shown) { const bottom = chatBottom - i * entryHeight; g.fill(-4, bottom - entryHeight, maxWidth + 12, entryHeight, black(alpha * bgOpacity)); }
    const above = chatBottom - (shown.length + 1) * entryHeight;
    if (queued > 0) g.fill(-2, chatBottom, maxWidth + 6, 9, black(bgOpacity));
    if (restrictedPrompt) g.fill(-2, above, maxWidth + 10, entryHeight, black(bgOpacity));
    for (const [line, i, alpha] of shown) {
      const bottom = chatBottom - i * entryHeight, top = bottom - entryHeight, a = alpha * textOpacity;
      // GuiGraphics.drawString leaves out text that is nearly invisible
      if (a * 255 > 3) g.formatted(line.text, 0, bottom - toText, 0xffffff, true, a);
      this.drawn.push({ text: line.text, top: bottom - toText });
      if (line.tag) g.fill(-4, top, 2, entryHeight, ((Math.round(a * 255) << 24) | 0xd0d0d0) >>> 0);
    }
    const tr = this.game.uiAssets.tr.bind(this.game.uiAssets);
    if (queued > 0) {
      const t = tr('chat.queue', queued);
      g.formatted(t, 0, chatBottom + 9 - 8, 0xffffff, true, 0.5 * textOpacity);
      this.queueAt = { x0: 4 * scale, y0: chatBottom * scale, x1: (4 + g.formattedWidth(t)) * scale, y1: (chatBottom + 9) * scale };
    }
    if (restrictedPrompt) {
      // (ComponentRenderUtils.clipText: what is too wide ends in an ellipsis)
      let t = tr('chat_screen.restricted'); const full = t;
      if (g.a.textWidth(t) > maxWidth) { while (t.length > 0 && g.a.textWidth(t) > maxWidth - g.a.textWidth('...')) t = t.slice(0, -1); t += '...'; }
      // (cut short, it shows the whole line when pointed at)
      const shown = '\u00a7c\u00a7n' + (t !== full ? withHover('chat_screen.restricted', full, t) : t);
      g.formatted(shown, 0, above + entryHeight - toText - 1, 0xffffff, true, textOpacity);
      this.drawn.push({ text: shown, top: above + entryHeight - toText - 1 });
      this.restrictedAt = { x0: 4 * scale, y0: above * scale, x1: (4 + g.a.textWidth(t)) * scale, y1: (above + entryHeight) * scale };
    }
    if (total > 0 && this.focused) {
      // the scroll bar beside the lines
      const chatH = shown.length * entryHeight, virtual = total * entryHeight;
      const y = Math.trunc((this.scroll * chatH) / total) - chatBottom, h = Math.trunc((chatH * chatH) / virtual), x = maxWidth + 4;
      if (virtual !== chatH) {
        g.fill(x, -y - h, 2, h, (((y > 0 ? 170 : 96) << 24) | (this.newSinceScroll ? 0xcc3333 : 0x3333aa)) >>> 0);
        g.fill(x + 1, -y - h, 1, h, (((y > 0 ? 170 : 96) << 24) | 0xcccccc) >>> 0);
      }
    }
    c.restore();
  }
}
