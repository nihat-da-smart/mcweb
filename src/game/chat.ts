// The chat (ChatComponent): the messages at the lower left, the history of what was sent, and the commands behind "/".
import type { Game } from '../engine/game';
import type { Gfx } from '../ui/gfx';
import { FORMAT_COLORS } from '../ui/gfx';
import { Commands } from './commands';

interface Line { text: string; time: number; /** the grey bar of a system message */ tag: boolean; }
const MAX = 100, WIDTH = 320;

export class Chat {
  /** wrapped lines, the newest first */
  private lines: Line[] = []; private messages: { text: string; time: number; tag: boolean }[] = [];
  /** what the player sent, the oldest first (ChatComponent.recentChat) */
  recent: string[] = [];
  private scroll = 0; private newSinceScroll = false;
  /** Hud.guiTicks: the clock the lines fade by */
  ticks = 0;
  /** true while the chat screen is open (ChatComponent.isChatFocused) */
  focused = false;
  commands: Commands;
  constructor(private game: Game) {
    this.commands = new Commands(game);
    // CommandHistory: the last commands survive a restart
    try { const h = JSON.parse(localStorage.getItem('mcweb.commandHistory') ?? '[]'); if (Array.isArray(h)) this.recent = h.filter((s) => typeof s === 'string').slice(-50); } catch { /* none */ }
  }
  tick() { this.ticks++; }
  /** a message arrives; system messages carry the grey tag */
  add(text: string, tag = true) {
    for (const part of text.split('\n')) {
      const msg = { text: part, time: this.ticks, tag };
      this.messages.unshift(msg); if (this.messages.length > MAX) this.messages.length = MAX;
      this.push(msg);
    }
  }
  private push(msg: { text: string; time: number; tag: boolean }) {
    for (const line of this.wrap(msg.text, WIDTH)) {
      if (this.focused && this.scroll > 0) { this.newSinceScroll = true; this.scrollBy(1); }
      this.lines.unshift({ text: line, time: msg.time, tag: msg.tag });
    }
    if (this.lines.length > MAX) this.lines.length = MAX;
  }
  /**
   * ComponentRenderUtils.wrapComponents: breaks at spaces (inside a word when it has to), the formatting carries over and
   * every continuation line starts with a space.
   */
  private wrap(text: string, maxWidth: number): string[] {
    const a = this.game.uiAssets, out: string[] = [];
    let line = '', width = 0, style = '', bold = false, lastSpace = -1, styleAtSpace = '', first = true;
    const start = () => { line = (first ? '' : ' ') + style; width = first ? 0 : a.space; lastSpace = -1; };
    start();
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '§' && i + 1 < text.length) {
        const k = text[++i].toLowerCase();
        if (FORMAT_COLORS[k] !== undefined || k === 'r') { style = '§' + k; bold = false; } else { style += '§' + k; if (k === 'l') bold = true; }
        line += '§' + k; continue;
      }
      const w = a.textWidth(ch) + (bold ? 1 : 0);
      if (width + w > maxWidth && line.length > 0) {
        first = false;
        if (ch === ' ') { out.push(line); start(); continue; }
        if (lastSpace >= 0) {
          // back to the last space: the rest of the word moves to the next line
          const rest = line.slice(lastSpace + 1); out.push(line.slice(0, lastSpace));
          const keep = style; style = styleAtSpace; start(); style = keep;
          line += rest; width += a.textWidth(rest.replace(/§./g, ''));
        } else { out.push(line); start(); }
      }
      if (ch === ' ') { lastSpace = line.length; styleAtSpace = style; }
      line += ch; width += w;
    }
    out.push(line);
    return out;
  }
  /** F3 + D, and a new world */
  clear(history: boolean) { this.lines = []; this.messages = []; this.scroll = 0; this.newSinceScroll = false; if (history) this.recent = []; }
  addRecent(msg: string) {
    if (msg !== this.recent[this.recent.length - 1]) { if (this.recent.length >= MAX) this.recent.shift(); this.recent.push(msg); }
    if (msg.startsWith('/')) { try { localStorage.setItem('mcweb.commandHistory', JSON.stringify(this.recent.filter((s) => s.startsWith('/')).slice(-50))); } catch { /* storage blocked */ } }
  }
  /** ChatComponent.getLinesPerPage: 180 units of height while typing, 90 otherwise, nine a line */
  linesPerPage(): number { return this.focused ? 20 : 10; }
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
    if (msg.startsWith('/')) this.commands.run(msg.slice(1));
    else this.add(this.game.uiAssets.tr('chat.type.text', 'Player', msg), false);
  }
  /** ChatComponent.extractRenderState: the lines above the hotbar, fading after ten seconds unless the chat is open */
  render(g: Gfx) {
    const total = this.lines.length; if (!total) return;
    const bottom = Math.floor(g.height - 40), per = this.linesPerPage(), n = Math.min(total - this.scroll, per);
    let count = 0;
    for (let i = n - 1; i >= 0; i--) {
      const line = this.lines[i + this.scroll];
      let alpha = 1;
      if (!this.focused) { let t = (1 - (this.ticks - line.time) / 200) * 10; t = Math.min(Math.max(t, 0), 1); alpha = t * t; }
      if (alpha <= 1.0e-5) continue;
      count++;
      const entryBottom = bottom - i * 9, top = entryBottom - 9;
      g.fill(0, top, WIDTH + 12, 9, (Math.round(alpha * 0.5 * 255) << 24) >>> 0);
      if (line.tag) g.fill(0, top, 2, 9, ((Math.round(alpha * 255) << 24) | 0xd0d0d0) >>> 0);
      // GuiGraphics.drawString leaves out text that is nearly invisible
      if (alpha * 255 > 3) g.formatted(line.text, 4, entryBottom - 8, 0xffffff, true, alpha);
    }
    if (this.focused) {
      // the scroll bar beside the lines
      const chatHeight = count * 9, virtual = total * 9;
      if (virtual !== chatHeight && chatHeight > 0) {
        const y = Math.trunc((this.scroll * chatHeight) / total) - bottom, h = Math.trunc((chatHeight * chatHeight) / virtual), x = WIDTH + 4 + 4;
        g.fill(x, -y - h, 2, h, (((y > -bottom ? 170 : 96) << 24) | (this.newSinceScroll ? 0xcc3333 : 0x3333aa)) >>> 0);
        g.fill(x + 1, -y - h, 1, h, (((y > -bottom ? 170 : 96) << 24) | 0xcccccc) >>> 0);
      }
    }
  }
}
