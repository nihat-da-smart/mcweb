// The screens of books: BookEditScreen (a book and quill written in, page by page, in a MultiLineEditBox), BookSignScreen
// (its title, before it is signed into a written book), BookViewScreen (a written book read) and LecternScreen (a book on a
// lectern, its pages turned for everyone, with the button that takes it).
import { Screen, Button, TextField, LEFT, editModifier, wordModifier, type Widget } from './ui';
import { FORMAT_COLORS, type Gfx } from './gfx';
import type { UiAssets } from './assets';
import { clickAtX, isClickMark, type ClickAction } from './click';
import { hoverAtX, splitStyled, isHoverMark } from './hover';
import { isFontMark } from './fonts';

/** StringUtil.isAllowedChatCharacter */
const allowed = (c: number) => c !== 167 && c >= 32 && c !== 127;
/** Character.isWhitespace for what a page can hold */
const white = (c: string) => c === ' ' || c === '\n' || c === '\t';

/**
 * StringSplitter.splitLines for plain text (LineBreakFinder): the start and end of each line, no wider than maxWidth, broken
 * at line breaks and at the last space before the text runs over (within a word that is longer than a line); the space or
 * line break a line ends at is left out unless `includeAll`
 */
export function splitLines(text: string, maxWidth: number, width: (ch: string) => number, includeAll = false): [number, number][] {
  const out: [number, number][] = [], size = text.length, max = Math.max(maxWidth, 1);
  let start = 0;
  while (start < size) {
    let lineBreak = -1, w = 0, had = false, lastSpace = -1, next = start, end = true;
    for (let i = start; i < size;) {
      const cp = text.codePointAt(i)!, n = cp > 0xffff ? 2 : 1;
      if (cp === 10) { lineBreak = i; end = false; break; }
      if (cp === 32) lastSpace = i;
      const cw = width(String.fromCodePoint(cp)); w += cw;
      if (had && w > max) { lineBreak = lastSpace !== -1 ? lastSpace : i; end = false; break; }
      had ||= cw !== 0; next = i + n; i += n;
    }
    if (end) { out.push([start, size]); break; }
    const br = lineBreak === -1 ? next : lineBreak, c = text[br], adj = c !== '\n' && c !== ' ' ? br : br + 1;
    out.push([start, includeAll ? adj : br]);
    start = adj;
  }
  return out;
}

/** Font.split of a page (StringSplitter.splitLines of a FormattedText): its lines, and an empty one after a closing line break */
export function pageLines(text: string, maxWidth: number, width: (ch: string) => number): string[] {
  const lines = splitLines(text, maxWidth, width).map(([a, b]) => text.slice(a, b));
  if (text.endsWith('\n')) lines.push('');
  return lines;
}

/**
 * MultiLineEditBox with its MultilineTextField: text over several lines, wrapped at the width less its padding, with a
 * cursor and a selection, moved by characters, words, lines and the ends; a limit to the characters and to the lines
 */
export class MultiLineEditBox implements Widget {
  visible = true; active = true; focused = false;
  value = ''; cursor = 0; private selectCursor = 0; private selecting = false; private focusT = performance.now();
  private lines: [number, number][] = [[0, 0]];
  characterLimit = Infinity; lineLimit = Infinity;
  /** what is told of every change of the value */
  onChange: (v: string) => void = () => {};
  textColor = 0xe0e0e0; cursorColor = 0xd0d0d0; shadow = true;
  private dragging = false; private lastClick = 0;
  constructor(private a: UiAssets, public x: number, public y: number, public w: number, public h: number) {}
  /** AbstractTextAreaWidget: four units of padding all round */
  private get inner(): number { return this.w - 8; }
  private width(s: string) { return this.a.textWidth(s); }
  private split(v: string) { return splitLines(v, this.inner, (c) => this.a.textWidth(c)); }
  setValue(v: string, overflow = false) {
    const nv = this.truncate(v, this.characterLimit);
    if (!overflow && this.overflows(nv)) return;
    this.value = nv; this.cursor = this.selectCursor = nv.length; this.changed();
  }
  private truncate(s: string, n: number) { return s.length > n ? s.slice(0, Math.max(0, n)) : s; }
  private overflows(v: string) { return this.lineLimit !== Infinity && this.split(v).length + (v.endsWith('\n') ? 1 : 0) > this.lineLimit; }
  /** reflowDisplayLines */
  private changed() {
    const v = this.value;
    this.lines = v ? this.split(v) : [[0, 0]];
    if (v && v.endsWith('\n')) this.lines.push([v.length, v.length]);
    this.onChange(v);
  }
  private get sel(): [number, number] { return [Math.min(this.selectCursor, this.cursor), Math.max(this.selectCursor, this.cursor)]; }
  get hasSelection() { return this.selectCursor !== this.cursor; }
  get selectedText() { const [a, b] = this.sel; return this.value.slice(a, b); }
  insertText(input: string) {
    if (!input && !this.hasSelection) return;
    let t = ''; for (const ch of input) { const c = ch.codePointAt(0)!; if (allowed(c) || c === 10) t += ch; }
    t = this.truncate(t, this.characterLimit - this.value.length);
    const [a, b] = this.sel, nv = this.value.slice(0, a) + t + this.value.slice(b);
    if (this.overflows(nv)) return;
    this.value = nv; this.cursor = this.selectCursor = a + t.length; this.changed();
  }
  private deleteText(dir: number) { if (!this.hasSelection) this.selectCursor = Math.min(Math.max(this.cursor + dir, 0), this.value.length); this.insertText(''); }
  private lineAt(): number { for (let i = 0; i < this.lines.length; i++) if (this.cursor >= this.lines[i][0] && this.cursor <= this.lines[i][1]) return i; return -1; }
  private lineView(off = 0): [number, number] { const i = this.lineAt(); return i < 0 ? this.lines[this.lines.length - 1] : this.lines[Math.min(Math.max(i + off, 0), this.lines.length - 1)]; }
  private seek(pos: number) { this.cursor = Math.min(Math.max(pos, 0), this.value.length); if (!this.selecting) this.selectCursor = this.cursor; }
  /** Font.plainSubstrByWidth */
  private fit(s: string, max: number): number { let w = 0, n = 0; for (const ch of s) { w += this.width(ch); if (w > max) break; n += ch.length; } return n; }
  private seekLine(off: number) {
    if (!off) return;
    const cur = this.lineView(), left = this.width(this.value.slice(cur[0], this.cursor)) + 2, l = this.lineView(off);
    this.seek(l[0] + this.fit(this.value.slice(l[0], l[1]), left));
  }
  private seekPoint(px: number, py: number) {
    const l = this.lines[Math.min(Math.max(Math.floor(py / 9), 0), this.lines.length - 1)];
    this.seek(l[0] + this.fit(this.value.slice(l[0], l[1]), Math.floor(px)));
  }
  private wordEnd(from: number) { let e = from; while (e < this.value.length && !white(this.value[e])) e++; return e; }
  private previousWord(): [number, number] {
    if (!this.value) return [0, 0];
    let p = Math.min(Math.max(this.cursor, 0), this.value.length - 1);
    while (p > 0 && white(this.value[p - 1])) p--;
    while (p > 0 && !white(this.value[p - 1])) p--;
    return [p, this.wordEnd(p)];
  }
  private nextWord(): [number, number] {
    if (!this.value) return [0, 0];
    let p = Math.min(Math.max(this.cursor, 0), this.value.length - 1);
    while (p < this.value.length && !white(this.value[p])) p++;
    while (p < this.value.length && white(this.value[p])) p++;
    return [p, this.wordEnd(p)];
  }
  selectAll() { this.cursor = this.value.length; this.selectCursor = 0; }
  keyDown(e: KeyboardEvent): boolean {
    if (!this.focused || !this.visible) return false;
    this.selecting = e.shiftKey;
    const mod = editModifier(e), word = wordModifier(e);
    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'a') { this.selectAll(); return true; }
      // copying, cutting and pasting go through the clipboard events
      if (k === 'c' || k === 'x') return true;
      if (k === 'v') return false;
    }
    switch (e.key) {
      case 'Backspace': if (word) this.deleteText(this.previousWord()[0] - this.cursor); else this.deleteText(-1); return true;
      case 'Enter': this.insertText('\n'); return true;
      case 'Delete': if (word) this.deleteText(this.nextWord()[0] - this.cursor); else this.deleteText(1); return true;
      case 'Home': this.seek(word ? 0 : this.lineView()[0]); return true;
      case 'PageUp': this.seek(0); return true;
      case 'End': this.seek(word ? this.value.length : this.lineView()[1]); return true;
      case 'PageDown': this.seek(this.value.length); return true;
      case 'ArrowRight': this.seek(word ? this.nextWord()[0] : this.cursor + 1); return true;
      case 'ArrowLeft': this.seek(word ? this.previousWord()[0] : this.cursor - 1); return true;
      case 'ArrowDown': if (!word) this.seekLine(1); return true;
      case 'ArrowUp': if (!word) this.seekLine(-1); return true;
    }
    return false;
  }
  charTyped(ch: string): boolean { if (!this.visible || !this.focused || !allowed(ch.codePointAt(0)!)) return false; this.insertText(ch); return true; }
  mouseDown(mx: number, my: number, button: number, dbl: boolean, shift: boolean): boolean {
    const inside = mx >= this.x && my >= this.y && mx < this.x + this.w && my < this.y + this.h;
    if (button !== LEFT || !inside) { return false; }
    if (!this.focused) { this.focused = true; this.focusT = performance.now(); }
    // a double click selects the word (selectWordAtCursor); a click puts the cursor there, extending with Shift
    if (dbl) { this.selecting = false; const [b, e] = this.previousWord(); this.seek(b); this.selecting = true; this.seek(e); this.selecting = false; }
    else { this.selecting = shift; this.seekPoint(mx - this.x - 4, my - this.y - 4); this.dragging = true; }
    this.lastClick = performance.now();
    return true;
  }
  mouseDrag(mx: number, my: number) { if (!this.dragging) return; const s = this.selecting; this.selecting = true; this.seekPoint(mx - this.x - 4, my - this.y - 4); this.selecting = s; }
  mouseUp() { this.dragging = false; }
  render(g: Gfx, mx: number, my: number, now: number) {
    const v = this.value, top = this.y + 4, left = this.x + 4, show = this.focused && Math.floor((now - this.focusT) / 300) % 2 === 0;
    const insert = this.cursor < v.length; let cx = 0, cy = 0, drawn = false, y = top;
    for (const [b, e] of this.lines) {
      if (!drawn && show && insert && this.cursor >= b && this.cursor <= e) {
        const before = v.slice(b, this.cursor); cx = left + this.width(before); cy = y;
        g.text(before, left, y, this.textColor, this.shadow); g.text(v.slice(this.cursor, e), cx, y, this.textColor, this.shadow);
        // TextCursorUtils.extractInsertCursor
        g.fill(cx, cy - 1, 1, 11, 0xff000000 | this.cursorColor);
        drawn = true;
      } else {
        const s = v.slice(b, e); g.text(s, left, y, this.textColor, this.shadow);
        if (!insert) { cx = left + this.width(s); cy = y; }
      }
      y += 9;
    }
    // TextCursorUtils.extractAppendCursor
    if (show && !insert) g.text('_', cx, cy, this.cursorColor, this.shadow);
    if (this.hasSelection) {
      const [sb, se] = this.sel; let ty = top;
      for (const [b, e] of this.lines) {
        if (sb > e) { ty += 9; continue; }
        if (b > se) break;
        const x0 = this.width(v.slice(b, Math.max(sb, b))), x1 = se > e ? this.w - 4 : this.width(v.slice(b, se));
        // GuiGraphics.textHighlight
        g.fill(left + x0, ty, x1 - x0, 9, 0x800000ff);
        ty += 9;
      }
    }
    if (mx >= this.x && my >= this.y && mx < this.x + this.w && my < this.y + this.h) g.requestCursor('text');
  }
}

/** PageButton: the arrow under a page, highlighted under the pointer; it turns the page with a rustle when it should */
export class PageButton extends Button {
  focusable = false;
  constructor(x: number, y: number, private forward: boolean, onPress: () => void, private turnSound: (() => void) | null) { super(x, y, 23, 13, '', onPress); }
  render(g: Gfx, mx: number, my: number) {
    const over = mx >= this.x && my >= this.y && mx < this.x + this.w && my < this.y + this.h;
    g.sprite(`widget/page_${this.forward ? 'forward' : 'backward'}${over || this.focused ? '_highlighted' : ''}`, this.x, this.y, 23, 13);
    if (over) g.requestCursor('pointer');
  }
  mouseDown(mx: number, my: number, button: number) {
    if (button !== LEFT || !this.active || mx < this.x || my < this.y || mx >= this.x + this.w || my >= this.y + this.h) return false;
    this.press(); return true;
  }
  /** Button.onPress with PageButton.playDownSound */
  press() { if (!this.visible) return; this.turnSound?.(); this.onPress(); }
}

/** what the book screens need of the game */
export interface BookHost {
  a: UiAssets;
  /** the item.book.page_turn sound, for the interface */
  pageTurn(): void;
  playerName: string;
  /** a page's text component as formatted text (with the marks of its click and hover events) */
  render(c: unknown): string;
  /** Screen.defaultHandleGameClickEvent */
  click(ev: ClickAction, screen: Screen | null): void;
  /** Screen.clickCommandAction (the book closes) */
  runCommand(cmd: string): void;
}

const BOOK = 'book';
/** the picture of the open book, 192 square, two units from the top */
function drawBook(g: Gfx, a: UiAssets, width: number) { const im = a.files[BOOK]; if (im) g.image(im, Math.trunc((width - 192) / 2), 2, 192, 192, 0, 0, 192, 192); }

/** BookEditScreen: the pages of a book and quill, written in until Done keeps them or Sign moves on to the title */
export class BookEditScreen extends Screen {
  inGameUi = true;
  private page = 0; private box!: MultiLineEditBox; private back!: PageButton; private fwd!: PageButton;
  private sign: BookSignScreen;
  /** `save`: what to keep of the pages (and the title, when it is signed) */
  constructor(private host: BookHost, readonly pages: string[], private save: (pages: string[], title: string | null) => void) {
    super();
    if (!this.pages.length) this.pages.push('');
    this.sign = new BookSignScreen(host, this);
  }
  private get left() { return Math.trunc((this.width - 192) / 2); }
  init() {
    const a = this.host.a, left = this.left, top = 2;
    const box = (this.box = new MultiLineEditBox(a, Math.trunc((this.width - 114) / 2) - 8, 28, 122, 134));
    box.textColor = 0; box.cursorColor = 0; box.shadow = false; box.characterLimit = 1024; box.lineLimit = Math.trunc(126 / 9);
    box.onChange = (v) => { this.pages[this.page] = v; };
    this.add(box);
    box.setValue(this.pages[this.page], true);
    box.focused = true;
    this.back = this.add(new PageButton(left + 43, top + 157, false, () => this.pageBack(), () => this.host.pageTurn()));
    this.fwd = this.add(new PageButton(left + 116, top + 157, true, () => this.pageForward(), () => this.host.pageTurn()));
    this.add(new Button(Math.trunc(this.width / 2) - 98 - 2, top + 192 + 2, 98, 20, a.tr('book.signButton'), () => this.ui.open(this.sign)));
    this.add(new Button(Math.trunc(this.width / 2) + 2, top + 192 + 2, 98, 20, a.tr('gui.done'), () => { this.ui.close(); this.saveChanges(null); }));
    this.updateButtons();
  }
  inputCaptured(): boolean { return true; }
  /** the page keeps the keyboard (PageButton.shouldTakeFocusAfterInteraction: the arrows do not take it) */
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean { const r = super.mouseDown(mx, my, button, dbl); this.box.focused = true; return r; }
  private updateButtons() { this.back.visible = this.page > 0; }
  private pageBack() { if (this.page > 0) { this.page--; this.box.setValue(this.pages[this.page], true); } this.updateButtons(); }
  private pageForward() {
    if (this.page < this.pages.length - 1) this.page++;
    else { if (this.pages.length < 100) this.pages.push(''); if (this.page < this.pages.length - 1) this.page++; }
    this.box.setValue(this.pages[this.page], true); this.updateButtons();
  }
  /** eraseEmptyTrailingPages, then the pages go to the book in the hand (with the title, signed) */
  saveChanges(title: string | null) {
    while (this.pages.length && this.pages[this.pages.length - 1] === '') this.pages.pop();
    this.save(this.pages.slice(), title);
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'PageUp') { this.back.press(); return true; }
    if (e.key === 'PageDown') { this.fwd.press(); return true; }
    if (e.key === 'Escape') { this.onEscape(); return true; }
    if (this.box.keyDown(e)) return true;
    return super.keyDown(e);
  }
  copy(): string | null { return this.box.selectedText; }
  cut(): string | null { const s = this.box.selectedText; this.box.insertText(''); return s; }
  paste(text: string): boolean { this.box.insertText(text.replace(/\r\n?/g, '\n')); return true; }
  renderBackground(g: Gfx) { super.renderBackground(g); drawBook(g, this.host.a, this.width); }
  renderOver(g: Gfx) { g.right(this.host.a.tr('book.pageIndicator', this.page + 1, this.pages.length), this.left + 148, 2 + 16, 0, false); }
}

/** BookSignScreen: the title (fifteen characters) and the warning; Sign and Close turns the book into a written one */
export class BookSignScreen extends Screen {
  inGameUi = true;
  private title = ''; private box!: TextField;
  constructor(private host: BookHost, private edit: BookEditScreen) { super(); }
  init() {
    const a = this.host.a;
    const fin = new Button(Math.trunc(this.width / 2) - 100, 196, 98, 20, a.tr('book.finalizeButton'), () => this.finish());
    fin.active = false;
    const box = (this.box = new TextField(Math.trunc((this.width - 114) / 2) - 3, 50, 114, 20, (v) => { fin.active = v.trim() !== ''; this.title = v; }));
    box.maxLength = 15; box.bordered = false; box.centered = true; box.textColor = 0; box.shadow = false;
    this.add(box);
    box.setValue(this.title); box.setFocused(true);
    this.add(fin);
    this.add(new Button(Math.trunc(this.width / 2) + 2, 196, 98, 20, a.tr('gui.cancel'), () => { this.title = box.value; this.ui.open(this.edit); }));
  }
  private finish() { this.ui.close(); this.edit.saveChanges(this.box.value.trim()); }
  keyDown(e: KeyboardEvent): boolean {
    if (this.box.focused && this.box.value !== '' && (e.key === 'Enter')) { this.finish(); return true; }
    return super.keyDown(e);
  }
  renderBackground(g: Gfx) { super.renderBackground(g); drawBook(g, this.host.a, this.width); }
  renderOver(g: Gfx) {
    const a = this.host.a, xo = Math.trunc((this.width - 192) / 2), head = a.tr('book.editTitle'), by = a.tr('book.byAuthor', this.host.playerName);
    g.text(head, xo + 36 + Math.trunc((114 - a.textWidth(head)) / 2), 34, 0, false);
    g.text(by, xo + 36 + Math.trunc((114 - a.textWidth(by)) / 2), 60, 0x555555, false);
    g.wrap(a.tr('book.finalizeWarning'), 114).forEach((l, i) => g.text(l, xo + 36, 82 + i * 9, 0, false));
  }
}

/**
 * BookViewScreen: a book read page by page (up to fourteen lines of each), with Done under it. A written book's pages are
 * text components: their styles show, their hover text shows by the pointer, and a click on a part with a click event
 * turns to its page, runs its command (closing the book), or does what a click does elsewhere
 */
export class BookViewScreen extends Screen {
  inGameUi = true;
  protected page = 0; protected pages: string[];
  private back!: PageButton; private fwd!: PageButton; private cached = -1; private lines: string[] = [];
  constructor(protected host: BookHost, pages: string[], private turnSound = true, protected raw?: unknown[]) { super(); this.pages = pages; }
  protected get left() { return Math.trunc((this.width - 192) / 2); }
  protected menuTop() { return 2 + 192 + 2; }
  init() { this.createMenuControls(); this.createPageButtons(); }
  protected createMenuControls() { this.add(new Button(Math.trunc((this.width - 200) / 2), this.menuTop(), 200, 20, this.host.a.tr('gui.done'), () => this.onEscape())); }
  private createPageButtons() {
    const s = this.turnSound ? () => this.host.pageTurn() : null;
    this.fwd = this.add(new PageButton(this.left + 116, 2 + 157, true, () => this.pageForward(), s));
    this.back = this.add(new PageButton(this.left + 43, 2 + 157, false, () => this.pageBack(), s));
    this.updateButtons();
  }
  /** setBookAccess: the pages change (the lectern's book was swapped) */
  setPages(p: string[], raw?: unknown[]) { this.pages = p; this.raw = raw; this.page = Math.min(Math.max(this.page, 0), p.length); this.updateButtons(); this.cached = -1; }
  setPage(p: number): boolean {
    const c = Math.min(Math.max(p, 0), this.pages.length - 1);
    if (c !== this.page) { this.page = c; this.updateButtons(); this.cached = -1; return true; }
    return false;
  }
  protected updateButtons() { if (!this.fwd) return; this.fwd.visible = this.page < this.pages.length - 1; this.back.visible = this.page > 0; }
  protected pageBack() { if (this.page > 0) this.page--; this.updateButtons(); }
  protected pageForward() { if (this.page < this.pages.length - 1) this.page++; this.updateButtons(); }
  keyDown(e: KeyboardEvent): boolean {
    if (super.keyDown(e)) return true;
    if (e.key === 'PageUp') { this.back.press(); return true; }
    if (e.key === 'PageDown') { this.fwd.press(); return true; }
    return false;
  }
  renderBackground(g: Gfx) { super.renderBackground(g); drawBook(g, this.host.a, this.width); }
  /** the lines of the page in view (Font.split at 114 units; a component's styles and events carried from line to line) */
  private pageText(g: Gfx): string[] {
    if (this.cached !== this.page) {
      const raw = this.raw?.[this.page];
      this.lines = raw !== undefined ? splitMarked(g, this.host.render(raw), 114) : pageLines(this.pages[this.page] ?? '', 114, (c) => this.host.a.textWidth(c));
      this.cached = this.page;
    }
    return this.lines;
  }
  renderOver(g: Gfx, mx: number, my: number) {
    const a = this.host.a, left = this.left, top = 2, lines = this.pageText(g);
    g.right(a.tr('book.pageIndicator', this.page + 1, Math.max(this.pages.length, 1)), left + 148, top + 16, 0, false);
    const n = Math.min(Math.trunc(128 / 9), lines.length);
    for (let i = 0; i < n; i++) { if (this.raw) g.formatted(lines[i], left + 36, top + 30 + i * 9, 0, false); else g.text(lines[i], left + 36, top + 30 + i * 9, 0, false); }
    // (HoveredTextEffects.TOOLTIP_AND_CURSOR: the hover text, and the hand over what can be clicked)
    const at = this.lineAt(mx, my);
    if (at) {
      if (clickAtX(g, at[0], at[1])) g.requestCursor('pointer');
      // (GuiGraphics.renderComponentHoverEffect: the text split at half the screen, 200 at the least)
      const tip = hoverAtX(g, at[0], at[1]); if (tip) g.tooltip(splitStyled(g, tip, Math.max(Math.trunc(this.width / 2), 200)), mx, my, null, false);
    }
  }
  /** the line under the pointer and how far into it */
  private lineAt(mx: number, my: number): [string, number] | null {
    if (!this.raw) return null;
    const i = Math.floor((my - (2 + 30)) / 9), lines = this.lines;
    if (my < 2 + 30 || i < 0 || i >= Math.min(Math.trunc(128 / 9), lines.length)) return null;
    return [lines[i], mx - (this.left + 36)];
  }
  /** BookViewScreen.forcePage: a page of the book (held within it) */
  protected forcePage(p: number): boolean { return this.setPage(p); }
  /** the screen of the lectern first lets the lectern go */
  protected closeContainerOnServer() {}
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (button === LEFT) {
      const at = this.lineAt(mx, my), ev = at ? clickAtX(this.ui.g, at[0], at[1]) : null;
      if (ev) {
        // BookViewScreen.handleClickEvent
        if (ev.action === 'change_page') { this.forcePage((ev.page ?? 1) - 1); return true; }
        if (ev.action === 'run_command') { this.closeContainerOnServer(); this.host.runCommand(ev.command ?? ''); return true; }
        this.host.click(ev, this); return true;
      }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
}
/** Font.split of formatted text: the colour, styles and the open click and hover marks of a line go on in the next */
function splitMarked(g: Gfx, text: string, width: number): string[] {
  const out: string[] = []; let carry = '';
  for (const part of text.split('\n')) for (const line of g.wrap(part, width)) {
    const full = carry + line; out.push(full);
    // (the formatting in force at the end of the line, and a click or hover part still open)
    let style = '', click = '', hover = '', font = '';
    for (let i = 0; i < full.length; i++) {
      if (full[i] !== '\u00a7' || i + 1 >= full.length) continue;
      const raw = full.charCodeAt(i + 1), c = full[i + 1].toLowerCase();
      if (isClickMark(raw)) { click = raw === 0xf000 ? '' : full.slice(i, i + 2); i++; continue; }
      if (isHoverMark(raw)) { hover = raw === 0xe000 ? '' : full.slice(i, i + 2); i++; continue; }
      // (a font goes on through a colour; a reset ends it)
      if (isFontMark(raw)) { font = full.slice(i, i + 2); i++; continue; }
      if (c === '#') { style = full.slice(i, i + 8); i += 7; continue; }
      if (FORMAT_COLORS[c] !== undefined) style = full.slice(i, i + 2); else if (c === 'r') { style = ''; font = ''; } else if ('lonmk'.includes(c)) style += full.slice(i, i + 2);
      i++;
    }
    carry = style + font + hover + click;
  }
  return out;
}

/** what a lectern's screen asks of its lectern (LecternMenu) */
export interface LecternHost {
  /** the book's pages, and the page it is open at (null: no book any more) */
  book(): { pages: string[]; page: number; raw?: unknown[] } | null;
  /** LecternMenu.clickMenuButton: 1 back, 2 forward, 3 take the book, 100 and up a page */
  button(id: number): void;
  /** Player.mayBuild: who may take the book */
  mayBuild(): boolean;
  closed(): void;
}

/** LecternScreen: the lectern's book; its pages turn for everyone (the lectern rustles), and the book can be taken */
export class LecternScreen extends BookViewScreen {
  /** LecternScreen.isPauseScreen: the world goes on while the lectern's book is read */
  pauses = false;
  constructor(host: BookHost, private lec: LecternHost) { super(host, lec.book()?.pages ?? [], false, lec.book()?.raw); this.page = lec.book()?.page ?? 0; }
  /** LecternScreen.forcePage: the lectern turns to the page */
  protected forcePage(p: number): boolean { this.lec.button(100 + p); this.tick(); return true; }
  /** LecternScreen.closeContainerOnServer */
  protected closeContainerOnServer() { this.lec.closed(); }
  protected createMenuControls() {
    if (!this.lec.mayBuild()) { super.createMenuControls(); return; }
    const y = this.menuTop(), mid = Math.trunc(this.width / 2);
    this.add(new Button(mid - 98 - 2, y, 98, 20, this.host.a.tr('gui.done'), () => this.onEscape()));
    this.add(new Button(mid + 2, y, 98, 20, this.host.a.tr('lectern.take_book'), () => this.lec.button(3)));
  }
  protected pageBack() { this.lec.button(1); this.tick(); }
  protected pageForward() { this.lec.button(2); this.tick(); }
  /** the menu's listeners: a new book, a new page */
  tick() {
    const b = this.lec.book();
    if (!b) return;
    if (b.pages !== this.pages) this.setPages(b.pages, b.raw);
    this.setPage(b.page);
  }
  onClose() { this.lec.closed(); }
}
