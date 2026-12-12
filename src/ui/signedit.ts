// AbstractSignEditScreen with SignEditScreen and HangingSignEditScreen: the sign drawn large with its four lines, typed into
// with TextFieldHelper (the cursor and selection, words with Control, the clipboard, Home and End), Up, Down and Enter to
// change lines, Done or Escape to finish. The sign in the world shows the text as it is typed.
import { Screen, Button, editModifier } from './ui';
import type { Gfx } from './gfx';
import type { UiAssets } from './assets';

export interface SignEditHost {
  lines: string[]; maxWidth: number; lineHeight: number; hanging: boolean; wall: boolean; wood: string;
  /** the colour the text is shown in (glowing: its own colour, else the dark one), opaque ARGB */
  textColor: number;
  /** a line changed */ set(i: number, s: string): void;
  /** AbstractSignEditScreen.isValid */ valid(): boolean;
  /** AbstractSignEditScreen.removed: the lines go to the server (on a server) */ done?(lines: string[]): void;
}
/** StringUtil.isAllowedChatCharacter */
const allowed = (c: number) => c !== 167 && c >= 32 && c !== 127;

export class SignEditScreen extends Screen {
  pauses = false; inGameUi = true;
  private line = 0; private cursor = 0; private sel = 0; private blinkStart = performance.now();
  constructor(private a: UiAssets, private h: SignEditHost) { super(); this.toEnd(false); }
  init() {
    this.blinkStart = performance.now();
    this.add(new Button(Math.floor(this.width / 2) - 100, Math.floor(this.height / 4) + 144, 200, 20, this.a.tr('gui.done'), () => this.ui.close()));
  }
  /** Screen.isInputCaptured: every key types */
  inputCaptured(): boolean { return true; }
  tick() { if (!this.h.valid()) this.ui.close(); }
  onClose() { this.h.done?.(this.h.lines.slice()); }
  private get msg(): string { return this.h.lines[this.line]; }
  /** AbstractSignEditScreen.setMessage */
  private setMsg(s: string) { if (s !== this.h.lines[this.line]) { this.h.lines[this.line] = s; this.h.set(this.line, s); } }
  private fits(s: string) { return this.a.textWidth(s) <= this.h.maxWidth; }
  // ---- TextFieldHelper
  private toEnd(selecting: boolean) { this.cursor = this.msg.length; if (!selecting) this.sel = this.cursor; }
  private deleteSelection(m: string): string {
    if (this.sel === this.cursor) return m;
    const a = Math.min(this.cursor, this.sel), b = Math.max(this.cursor, this.sel);
    this.sel = this.cursor = a;
    return m.slice(0, a) + m.slice(b);
  }
  private insert(text: string) {
    let m = this.msg;
    if (this.sel !== this.cursor) m = this.deleteSelection(m);
    this.cursor = Math.min(Math.max(this.cursor, 0), m.length);
    const next = m.slice(0, this.cursor) + text + m.slice(this.cursor);
    if (this.fits(next)) { this.setMsg(next); this.sel = this.cursor = Math.min(next.length, this.cursor + text.length); }
  }
  /** Util.offsetByCodepoints */
  private offset(m: string, pos: number, n: number): number {
    let p = pos;
    if (n > 0) for (let i = 0; i < n && p < m.length; i++) p += m.codePointAt(p)! > 0xffff ? 2 : 1;
    else for (let i = 0; i < -n && p > 0; i++) p -= p >= 2 && /[\udc00-\udfff]/.test(m[p - 1]) && /[\ud800-\udbff]/.test(m[p - 2]) ? 2 : 1;
    return p;
  }
  /** StringSplitter.getWordPosition, skipping spaces */
  private word(m: string, dir: number, from: number): number {
    let r = from;
    if (dir < 0) { while (r > 0 && m[r - 1] === ' ') r--; while (r > 0 && m[r - 1] !== ' ') r--; }
    else { r = m.indexOf(' ', r); if (r === -1) r = m.length; while (r < m.length && m[r] === ' ') r++; }
    return r;
  }
  private removeFromCursor(n: number, words: boolean) {
    const m = this.msg; if (!m) return;
    if (words) n = this.word(m, n, this.cursor) - this.cursor;
    if (this.sel !== this.cursor) { this.setMsg(this.deleteSelection(m)); return; }
    const other = this.offset(m, this.cursor, n), a = Math.min(other, this.cursor), b = Math.max(other, this.cursor);
    const next = m.slice(0, a) + m.slice(b);
    if (n < 0) this.sel = this.cursor = a;
    this.setMsg(next);
  }
  private selected(): string { return this.msg.slice(Math.min(this.cursor, this.sel), Math.max(this.cursor, this.sel)); }
  copy(): string | null { return this.selected(); }
  cut(): string | null { const s = this.selected(); this.setMsg(this.deleteSelection(this.msg)); return s; }
  paste(text: string): boolean {
    // TextFieldHelper.getClipboardContents: no carriage returns and no formatting codes (nor anything that cannot be typed)
    let t = ''; for (const ch of text.replace(/§./g, '')) if (allowed(ch.codePointAt(0)!)) t += ch;
    this.insert(t); this.sel = this.cursor;
    return true;
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'ArrowUp') { this.line = (this.line - 1) & 3; this.toEnd(false); return true; }
    if (e.key === 'ArrowDown' || e.key === 'Enter') { this.line = (this.line + 1) & 3; this.toEnd(false); return true; }
    const mod = editModifier(e), shift = e.shiftKey, k = e.key.toLowerCase();
    if (mod && !shift && !e.altKey) {
      if (k === 'a') { this.sel = 0; this.cursor = this.msg.length; return true; }
      // copying and cutting go through copy() and cut(); a paste comes with the browser's paste event
      if (k === 'c' || k === 'x') return true;
      if (k === 'v') return false;
    }
    switch (e.key) {
      case 'Backspace': this.removeFromCursor(-1, e.ctrlKey || e.altKey); return true;
      case 'Delete': this.removeFromCursor(1, e.ctrlKey || e.altKey); return true;
      case 'ArrowLeft': this.cursor = e.ctrlKey || e.altKey ? this.word(this.msg, -1, this.cursor) : this.offset(this.msg, this.cursor, -1); if (!shift) this.sel = this.cursor; return true;
      case 'ArrowRight': this.cursor = e.ctrlKey || e.altKey ? this.word(this.msg, 1, this.cursor) : this.offset(this.msg, this.cursor, 1); if (!shift) this.sel = this.cursor; return true;
      case 'Home': this.cursor = 0; if (!shift) this.sel = 0; return true;
      case 'End': this.toEnd(shift); return true;
    }
    return super.keyDown(e);
  }
  charTyped(ch: string): boolean { if (allowed(ch.codePointAt(0)!)) this.insert(ch); return true; }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g);
    for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
    g.centered(this.a.tr(this.h.hanging ? 'hanging_sign.edit' : 'sign.edit'), this.width / 2, 40, 0xffffff);
    const c = g.ctx, h = this.h, lh = h.lineHeight;
    c.save(); c.translate(this.width / 2, h.hanging ? 125 : 90);
    // extractSignBackground: the sign's picture, four and a half (hanging) or 3.9 times its size; a wall sign without its post
    const im = this.a.files[(h.hanging ? 'hanging_sign_' : 'sign_') + h.wood] ?? this.a.files[h.hanging ? 'hanging_sign_oak' : 'sign_oak'];
    c.save();
    if (h.hanging) { c.translate(0, -13); c.scale(4.5, 4.5); if (im) g.image(im, -8, -8, 16, 16, 0, 0, 16, 16); }
    else { const dh = h.wall ? 12 : 26; c.translate(0, 27); c.scale(3.9, 3.9); if (im) g.image(im, -12, -13, 24, dh, 0, 0, 24, dh); }
    c.restore();
    if (!h.hanging) c.scale(0.9765628, 0.9765628);
    // extractSignText: the lines round the middle, the cursor blinking on the one being written
    const rgb = h.textColor & 0xffffff, show = Math.floor((now - this.blinkStart) / 300) % 2 === 0, mid = 2 * lh, cy = this.line * lh - mid;
    for (let i = 0; i < 4; i++) {
      const s = h.lines[i], w = this.a.textWidth(s);
      g.text(s, -Math.floor(w / 2), i * lh - mid, rgb, false);
      if (i !== this.line) continue;
      const cx = this.a.textWidth(s.slice(0, Math.min(Math.max(this.cursor, 0), s.length))) - Math.floor(w / 2);
      if (show) { if (this.cursor >= s.length) g.text('_', cx, cy, rgb, false); else g.fill(cx, cy - 1, 1, lh + 1, h.textColor); }
      if (this.sel !== this.cursor) {
        // GuiGraphics.textHighlight
        const a = this.a.textWidth(s.slice(0, Math.min(this.cursor, this.sel))) - Math.floor(w / 2), b = this.a.textWidth(s.slice(0, Math.max(this.cursor, this.sel))) - Math.floor(w / 2);
        g.fill(Math.min(a, b), cy, Math.abs(b - a), lh, 0x800000ff);
      }
    }
    c.restore();
  }
}
