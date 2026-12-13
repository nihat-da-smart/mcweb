// GUI toolkit: widgets (button, slider, text field), screens and the manager that routes input and draws.
// Mouse buttons are the browser's: 0 left, 1 middle, 2 right.
import { Gfx } from './gfx';
import type { UiAssets } from './assets';

export const LEFT = 0, MIDDLE = 1, RIGHT = 2;
export interface Widget {
  x: number; y: number; w: number; h: number; visible: boolean; active: boolean;
  render(g: Gfx, mx: number, my: number, now: number): void;
  mouseDown?(mx: number, my: number, button: number, dbl: boolean, shift: boolean): boolean;
  mouseUp?(mx: number, my: number): void;
  mouseDrag?(mx: number, my: number): void;
  keyDown?(e: KeyboardEvent): boolean;
  charTyped?(ch: string): boolean;
  /** keyboard focus (Tab and the arrow keys move it) */
  focused?: boolean;
  /** false for widgets the keyboard focus skips */
  focusable?: boolean;
}
const inside = (w: Widget, mx: number, my: number) => mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h;
/** the keys that press a focused widget (InputWithModifiers.isSelection) */
const isSelection = (e: KeyboardEvent) => e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter';
/** the modifier of the edit shortcuts: Command on a Mac, Control elsewhere (InputQuirks) */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const editModifier = (e: KeyboardEvent | MouseEvent) => (MAC ? e.metaKey : e.ctrlKey);
/** KeyEvent.hasControlDownWithQuirk: the modifier that moves by words, Option on a Mac and Control elsewhere */
export const wordModifier = (e: KeyboardEvent) => (MAC ? e.altKey : e.ctrlKey);

/** set by the game: plays the UI click sound */
export const uiSound = { click: () => {} };
export class Button implements Widget {
  visible = true; active = true; tooltip: string | null = null; focused = false;
  constructor(public x: number, public y: number, public w: number, public h: number, public label: string, public onPress: () => void) {}
  render(g: Gfx, mx: number, my: number) {
    const over = inside(this, mx, my), hov = this.active && (over || this.focused);
    g.sprite(!this.active ? 'widget/button_disabled' : hov ? 'widget/button_highlighted' : 'widget/button', this.x, this.y, this.w, this.h);
    // AbstractWidget.extractScrollingStringOverContents: centred in whole pixels, or sliding to and fro when too wide
    g.scrolling(this.label, this.x + 2, this.x + this.w - 2, this.y, this.y + this.h, this.active ? 0xffffff : 0xa0a0a0);
    // AbstractWidget.handleCursor
    if (over) g.requestCursor(this.active ? 'pointer' : 'not-allowed');
  }
  mouseDown(mx: number, my: number, button: number) { if (button === LEFT && this.active && inside(this, mx, my)) { uiSound.click(); this.onPress(); return true; } return false; }
  keyDown(e: KeyboardEvent) { if (this.focused && this.active && isSelection(e)) { uiSound.click(); this.onPress(); return true; } return false; }
}
/** SpriteIconButton.CenteredIcon: a button that shows a sprite instead of its label */
export class IconButton extends Button {
  constructor(x: number, y: number, w: number, h: number, private icon: string, private iw: number, private ih: number, label: string, onPress: () => void) { super(x, y, w, h, label, onPress); }
  render(g: Gfx, mx: number, my: number) {
    const over = inside(this, mx, my), hov = this.active && (over || this.focused);
    g.sprite(!this.active ? 'widget/button_disabled' : hov ? 'widget/button_highlighted' : 'widget/button', this.x, this.y, this.w, this.h);
    if (over) g.requestCursor(this.active ? 'pointer' : 'not-allowed');
    g.sprite(this.icon, this.x + Math.floor(this.w / 2) - Math.floor(this.iw / 2), this.y + Math.floor(this.h / 2) - Math.floor(this.ih / 2), this.iw, this.ih);
  }
}
export class Slider implements Widget {
  visible = true; active = true; private dragging = false; focused = false; private canChange = false; tooltip: string | null = null;
  /** value in 0..1 */
  constructor(public x: number, public y: number, public w: number, public h: number, public value: number, public text: (v: number) => string, public onChange: (v: number) => void) {}
  render(g: Gfx, mx: number, my: number) {
    // (AbstractSliderButton: an inactive one is not highlighted, and says what it says in grey, WithInactiveMessage)
    const act = this.active;
    g.sprite(act && this.focused && !this.canChange ? 'widget/slider_highlighted' : 'widget/slider', this.x, this.y, this.w, this.h);
    g.sprite(act && (inside(this, mx, my) || this.dragging || this.canChange) ? 'widget/slider_handle_highlighted' : 'widget/slider_handle', this.x + Math.trunc(this.value * (this.w - 8)), this.y, 8, this.h);
    // (extractScrollingStringOverContents: a label too long for the slider scrolls to and fro)
    g.scrolling(this.text(this.value), this.x + 2, this.x + this.w - 2, this.y, this.y + this.h, act ? 0xffffff : 0xa0a0a0);
    if (inside(this, mx, my)) g.requestCursor(!act ? 'not-allowed' : this.dragging ? 'ew-resize' : 'pointer');
  }
  private setValue(v: number) { v = Math.min(1, Math.max(0, v)); if (v !== this.value) { this.value = v; this.onChange(v); } }
  private set(mx: number) { this.setValue((mx - (this.x + 4)) / (this.w - 8)); }
  mouseDown(mx: number, my: number, button: number) { if (button === LEFT && inside(this, mx, my)) { this.dragging = this.active; if (this.active) this.set(mx); return true; } return false; }
  mouseDrag(mx: number) { if (this.dragging) this.set(mx); }
  /** called when the handle is let go (OptionInstance's sliders that apply their value only then) */
  onRelease: (() => void) | null = null;
  mouseUp() { if (this.dragging) { uiSound.click(); this.onRelease?.(); } this.dragging = false; }
  /** AbstractSliderButton.keyPressed: Enter or Space lets the arrow keys move the handle */
  keyDown(e: KeyboardEvent) {
    if (!this.focused) { this.canChange = false; return false; }
    if (isSelection(e)) { if (this.active) this.canChange = !this.canChange; return true; }
    if (this.canChange && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) { this.setValue(this.value + (e.code === 'ArrowLeft' ? -1 : 1) / (this.w - 8)); return true; }
    return false;
  }
}

/** EditBox: a one line text input with a cursor, a selection, word jumps and the clipboard */
export class TextField implements Widget {
  visible = true; active = true; focused = false; value = ''; maxLength = 32; hint = ''; bordered = true; textColor = 0xe0e0e0; shadow = true;
  /** EditBox.setCentered: the text shown in the middle of the box */
  centered = false;
  /** the chat input cannot lose its focus */
  canLoseFocus = true;
  /** EditBox.setEditable: false for text that may be read and selected but not changed (grey: textColorUneditable) */
  editable = true;
  private cursor = 0; private highlight = 0; private displayPos = 0; private focusT = 0; private a: UiAssets | null = null; private selecting = false;
  /** EditBox.addFormatter: the text from `offset` with its colours (a draft's grey, a command's arguments), or null */
  format: ((s: string, offset: number) => string | null) | null = null;
  /** EditBox.setSuggestion: grey text after the cursor at the end (what a command suggestion would add) */
  suggestion: string | null = null;
  constructor(public x: number, public y: number, public w: number, public h: number, public onChange: (v: string) => void = () => {}) {}
  get innerWidth() { return this.bordered ? this.w - 8 : this.w; }
  get cursorPos() { return this.cursor; }
  /** EditBox.getScreenX: where a character of the text is (from the start, however it is scrolled) */
  screenX(i: number) { return i > this.value.length ? this.x : this.x + this.width(this.value.slice(0, i)); }
  private get textX() { return this.x + (this.centered ? Math.trunc((this.w - this.width(this.fit(this.value.slice(this.displayPos), this.innerWidth))) / 2) : this.bordered ? 4 : 0); }
  private get textY() { return this.bordered ? this.y + Math.floor((this.h - 8) / 2) : this.y; }
  private width(s: string) { return this.a ? this.a.textWidth(s) : s.length * 6; }
  /** Font.plainSubstrByWidth */
  private fit(s: string, maxWidth: number, fromEnd = false): string {
    const chars = Array.from(s); let w = 0, out = '';
    if (fromEnd) { for (let i = chars.length - 1; i >= 0; i--) { w += this.width(chars[i]); if (w > maxWidth) break; out = chars[i] + out; } return out; }
    for (const ch of chars) { w += this.width(ch); if (w > maxWidth) break; out += ch; }
    return out;
  }
  setValue(v: string) { this.value = v.length > this.maxLength ? v.slice(0, this.maxLength) : v; this.moveCursorToEnd(false); this.highlight = this.cursor; this.onChange(this.value); }
  setFocused(f: boolean) { if (!this.canLoseFocus && !f) return; if (f && !this.focused) this.focusT = performance.now(); this.focused = f; }
  get highlighted(): string { return this.value.slice(Math.min(this.cursor, this.highlight), Math.max(this.cursor, this.highlight)); }
  /** StringUtil.filterText: no control characters, no section signs */
  private static filter(s: string): string { let o = ''; for (const ch of s) { const c = ch.codePointAt(0)!; if (c !== 167 && c >= 32 && c !== 127) o += ch; } return o; }
  insertText(input: string) {
    if (!this.editable) return;
    const start = Math.min(this.cursor, this.highlight), end = Math.max(this.cursor, this.highlight);
    const room = this.maxLength - this.value.length - (start - end);
    if (room <= 0) return;
    let text = TextField.filter(input); if (text.length > room) text = text.slice(0, room);
    this.value = this.value.slice(0, start) + text + this.value.slice(end);
    this.setCursor(start + text.length); this.highlight = this.cursor; this.onChange(this.value);
  }
  private wordPosition(dir: number, from = this.cursor): number {
    let r = from; const v = this.value;
    if (dir > 0) { r = v.indexOf(' ', r); if (r === -1) r = v.length; else while (r < v.length && v[r] === ' ') r++; }
    else { while (r > 0 && v[r - 1] === ' ') r--; while (r > 0 && v[r - 1] !== ' ') r--; }
    return r;
  }
  private deleteTo(pos: number) {
    if (!this.value || !this.editable) return;
    if (this.highlight !== this.cursor) { this.insertText(''); return; }
    const start = Math.min(pos, this.cursor), end = Math.max(pos, this.cursor);
    if (start !== end) { this.value = this.value.slice(0, start) + this.value.slice(end); this.setCursor(start); this.highlight = this.cursor; this.onChange(this.value); }
  }
  private setCursor(pos: number) { this.cursor = Math.min(Math.max(pos, 0), this.value.length); this.scrollTo(this.cursor); }
  private moveCursorTo(pos: number, extend: boolean) { this.setCursor(pos); if (!extend) this.highlight = this.cursor; }
  moveCursorToEnd(extend: boolean) { this.moveCursorTo(this.value.length, extend); }
  moveCursorToStart(extend = false) { this.moveCursorTo(0, extend); }
  setCursorPosition(pos: number) { this.setCursor(pos); }
  setHighlightPos(pos: number) { this.highlight = Math.min(Math.max(pos, 0), this.value.length); }
  private scrollTo(pos: number) {
    this.displayPos = Math.min(this.displayPos, this.value.length);
    const inner = this.innerWidth, shown = this.fit(this.value.slice(this.displayPos), inner), last = shown.length + this.displayPos;
    if (pos === this.displayPos) this.displayPos -= this.fit(this.value, inner, true).length;
    if (pos > last) this.displayPos += pos - last; else if (pos <= this.displayPos) this.displayPos = pos;
    this.displayPos = Math.min(Math.max(this.displayPos, 0), this.value.length);
  }
  private clicked(mx: number): number { const p = Math.min(Math.floor(mx) - this.textX, this.innerWidth); return this.displayPos + this.fit(this.value.slice(this.displayPos), p).length; }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.a = g.a;
    if (inside(this, mx, my)) g.requestCursor(this.active ? 'text' : 'not-allowed');
    if (this.bordered) g.sprite(this.focused ? 'widget/text_field_highlighted' : 'widget/text_field', this.x, this.y, this.w, this.h);
    const rel = this.cursor - this.displayPos, shown = this.fit(this.value.slice(this.displayPos), this.innerWidth), onScreen = rel >= 0 && rel <= shown.length;
    const showCursor = this.focused && Math.floor((now - this.focusT) / 300) % 2 === 0 && onScreen, ty = this.textY, fmt = (s: string, at: number) => (this.format ? this.format(s, at) ?? s : s);
    const color = this.editable ? this.textColor : 0x707070;
    let drawX = this.textX; const relHi = Math.min(Math.max(this.highlight - this.displayPos, 0), shown.length);
    if (shown) { const half = onScreen ? shown.slice(0, rel) : shown; g.formatted(fmt(half, this.displayPos), drawX, ty, color, this.shadow); drawX += this.width(half) + 1; }
    const insert = this.cursor < this.value.length || this.value.length >= this.maxLength;
    let cursorX = drawX;
    if (!onScreen) cursorX = rel > 0 ? this.textX + this.w : this.textX; else if (insert) { cursorX--; drawX--; }
    if (shown && onScreen && rel < shown.length) g.formatted(fmt(shown.slice(rel), this.cursor), drawX, ty, color, this.shadow);
    if (this.hint && !shown && !this.focused) g.formatted(this.hint, drawX, ty, 0x707070, this.shadow);
    if (!insert && this.suggestion !== null) g.text(this.suggestion, cursorX - 1, ty, 0x808080, this.shadow);
    if (relHi !== rel) {
      // GuiGraphics.textHighlight: the selection in inverted colours (here: a blue veil)
      const hx = this.textX + this.width(shown.slice(0, relHi)), x0 = Math.min(cursorX, this.x + this.w), x1 = Math.min(hx - 1, this.x + this.w);
      g.fill(Math.min(x0, x1), ty - 1, Math.abs(x1 - x0), 11, 0x800000ff);
    }
    if (showCursor) { if (insert) g.fill(cursorX, ty - 1, 1, 11, 0xff000000 | color); else g.text('_', cursorX, ty, color, this.shadow); }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false, shift = false) {
    const f = button === LEFT && this.visible && inside(this, mx, my);
    this.setFocused(f);
    if (f) {
      // EditBox.onClick: a double click selects the word
      if (dbl) { const p = this.clicked(mx); this.moveCursorTo(this.wordPosition(-1, p), false); this.moveCursorTo(this.wordPosition(1, p), true); }
      else this.moveCursorTo(this.clicked(mx), shift);
      this.selecting = true;
    }
    return f;
  }
  mouseDrag(mx: number) { if (this.selecting) this.moveCursorTo(this.clicked(mx), true); }
  mouseUp() { this.selecting = false; }
  keyDown(e: KeyboardEvent) {
    if (!this.focused || !this.active) return false;
    const mod = editModifier(e), shift = e.shiftKey;
    switch (e.key) {
      case 'Backspace': if (mod) this.deleteTo(this.wordPosition(-1)); else this.deleteTo(this.cursor - 1); return true;
      case 'Delete': if (mod) this.deleteTo(this.wordPosition(1)); else this.deleteTo(this.cursor + 1); return true;
      case 'Home': this.moveCursorTo(0, shift); return true;
      case 'End': this.moveCursorToEnd(shift); return true;
      case 'ArrowRight': this.moveCursorTo(mod ? this.wordPosition(1) : this.cursor + 1, shift); return true;
      case 'ArrowLeft': this.moveCursorTo(mod ? this.wordPosition(-1) : this.cursor - 1, shift); return true;
    }
    if (mod && !shift && !e.altKey && e.key.toLowerCase() === 'a') { this.moveCursorToEnd(false); this.highlight = 0; return true; }
    return false;
  }
  charTyped(ch: string) { if (!this.focused || !this.active) return false; this.insertText(ch); return true; }
  /** the clipboard: what a copy takes, what a cut removes, what a paste inserts */
  copy(): string | null { return this.focused ? this.highlighted : null; }
  cut(): string | null { if (!this.focused) return null; const s = this.highlighted; this.insertText(''); return s; }
  paste(text: string): boolean { if (!this.focused) return false; this.insertText(text.replace(/[\r\n]+/g, ' ')); return true; }
}

export abstract class Screen {
  widgets: Widget[] = []; width = 0; height = 0; ui!: UiManager;
  /** whether the game simulation pauses while this screen is open */
  pauses = true;
  /** Screen.isInGameUi: drawn over the game with a plain dark veil, never a blurred world (books, containers, signs) */
  inGameUi = false;
  /** Screen.isAllowedInPortal: stays open while the player stands in a nether portal (the chat, the death screen) */
  allowedInPortal = false;
  /** what is drawn behind: 'world' dims the game view, 'panorama' leaves the title backdrop visible, 'none' draws nothing */
  backdrop: 'world' | 'panorama' | 'none' = 'world';
  /** the pause key and the debug keys still work behind this screen (a pause without its menu, the game mode switcher) */
  handlesGlobalInput = false;
  /** KeyBindsScreen.lastKeySelection: when a key was last bound, so that key does not act at once */
  rebindTime = 0;
  /** whether the HUD is drawn behind this screen; null: behind screens that leave the game running or dim the world */
  showsHud: boolean | null = null;
  /** the view is not covered: the crosshair stays (the chat, the screen of a sleeper) */
  keepsCrosshair = false;
  /** the pointer may stay locked under this screen (the loading screen: the game takes it over without a new click) */
  holdsPointer = false;
  /** Screen.getNarrationMessage: the screen's title, said as it opens */
  narrationTitle(): string { const t = (this as { title?: unknown }).title; return typeof t === 'string' ? t.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, '') : ''; }
  /** Screen.isInputCaptured: a focused text field takes the keys */
  inputCaptured(): boolean { return this.widgets.some((w) => w instanceof TextField && w.focused && w.active && w.visible); }
  abstract init(): void;
  add<T extends Widget>(w: T): T { this.widgets.push(w); return w; }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') g.gradient(0, 0, this.width, this.height, 0xc0101010, 0xd0101010);
    else if (this.backdrop === 'panorama') g.fill(0, 0, this.width, this.height, 0x40000000);
    // Screen.extractBackground: the closed captions the HUD left for later go over the background, under the rest
    this.ui?.drawDeferred(g);
  }
  render(g: Gfx, mx: number, my: number, now: number) { this.renderBackground(g); this.renderContent(g, mx, my, now); for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now); this.renderOver(g, mx, my, now); this.renderTooltips(g, mx, my); }
  /** the tooltip of the button under the pointer (Tooltip, wrapped at 170 units, under the widget: MenuTooltipPositioner) */
  protected renderTooltips(g: Gfx, mx: number, my: number) {
    for (const w of this.widgets) if ((w instanceof Button || w instanceof Slider) && w.visible && w.tooltip && inside(w, mx, my)) { g.widgetTooltip(g.split(w.tooltip, 170), mx, my, w.x, w.y, w.w, w.h); return; }
  }
  renderContent(_g: Gfx, _mx: number, _my: number, _now: number) {}
  renderOver(_g: Gfx, _mx: number, _my: number, _now: number) {}
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    let hit = false;
    for (const w of this.widgets) {
      if (!w.visible) continue;
      if (w.mouseDown && w.mouseDown(mx, my, button, dbl, this.ui.shift)) hit = true;
      // a click takes the keyboard focus away from the other widgets
      else if (w.focused && !(w instanceof TextField)) w.focused = false;
    }
    return hit;
  }
  mouseUp(mx: number, my: number, _button = 0): boolean { for (const w of this.widgets) w.mouseUp?.(mx, my); return false; }
  mouseMove(mx: number, my: number) { for (const w of this.widgets) w.mouseDrag?.(mx, my); }
  /** scrollY: wheel notches, positive away from the user (up) */
  mouseScrolled(_mx: number, _my: number, _scrollX: number, _scrollY: number): boolean { return false; }
  private focusables(): Widget[] { return this.widgets.filter((w) => w.visible && w.active && w.focusable !== false && (w instanceof Button || w instanceof Slider || w instanceof TextField)); }
  /** Tab and the arrow keys move the keyboard focus (Screen.keyPressed) */
  private navigate(e: KeyboardEvent): boolean {
    const list = this.focusables(); if (!list.length) return false;
    const cur = list.findIndex((w) => w.focused); let next = -1;
    if (e.code === 'Tab') next = cur < 0 ? (e.shiftKey ? list.length - 1 : 0) : (cur + (e.shiftKey ? list.length - 1 : 1)) % list.length;
    else {
      const dx = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0, dy = e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0;
      if (!dx && !dy) return false;
      if (cur < 0) next = dy < 0 || dx < 0 ? list.length - 1 : 0;
      else {
        // the nearest widget in that direction
        const c = list[cur], cx = c.x + c.w / 2, cy = c.y + c.h / 2; let best = Infinity;
        list.forEach((w, i) => {
          if (i === cur) return;
          const ox = w.x + w.w / 2 - cx, oy = w.y + w.h / 2 - cy, along = ox * dx + oy * dy, across = Math.abs(ox * dy) + Math.abs(oy * dx);
          if (along <= 0) return;
          const d = along + across * 3; if (d < best) { best = d; next = i; }
        });
      }
    }
    if (next < 0) return false;
    list.forEach((w, i) => { if (w instanceof TextField) w.setFocused(i === next); else w.focused = i === next; });
    return true;
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.onEscape(); return true; }
    for (const w of this.widgets) if (w.visible && w.keyDown && w.keyDown(e)) return true;
    return this.navigate(e);
  }
  keyUp(_e: KeyboardEvent): boolean { return false; }
  charTyped(ch: string): boolean { for (const w of this.widgets) if (w.visible && w.charTyped && w.charTyped(ch)) return true; return false; }
  copy(): string | null { for (const w of this.widgets) if (w instanceof TextField) { const s = w.copy(); if (s !== null) return s; } return null; }
  cut(): string | null { for (const w of this.widgets) if (w instanceof TextField) { const s = w.cut(); if (s !== null) return s; } return null; }
  paste(text: string): boolean { for (const w of this.widgets) if (w instanceof TextField && w.paste(text)) return true; return false; }
  onEscape() { this.ui.close(); }
  onClose() {}
  tick() {}
  /** Screen.onFilesDrop: files and folders dropped on the window (screens without it take none) */
  filesDropped?(entries: FileSystemEntry[]): void;
}

export class UiManager {
  g: Gfx; screen: Screen | null = null; mx = 0; my = 0; guiScaleOption = 0; scale = 2; /** a shift, control or alt (option) key is down */ shift = false; ctrl = false; alt = false;
  /** Options.allowCursorChanges: the pointer changes its shape over buttons, text fields and scroll bars */
  allowCursorChanges = true;
  hud: ((g: Gfx, partial: number) => void) | null = null;
  /** drawn over everything (the debug overlay shows over screens too) */
  overlay: ((g: Gfx) => void) | null = null;
  /** drawn last of all (the toasts) */
  top: ((g: Gfx) => void) | null = null;
  onScreenChange: (s: Screen | null) => void = () => {};
  /** the narrator: what a screen says as it opens (now) and what the widget under the pointer or the focus says (queued) */
  narrate: ((text: string, now: boolean) => void) | null = null;
  /** Screen.handleDelayedNarration: the widget last narrated, the one waiting, and when it will be */
  private narrated: Widget | null = null; private narrationPending: Widget | null = null; private narrateAt = 0;
  constructor(public canvas: HTMLCanvasElement, public a: UiAssets) { this.g = new Gfx(canvas.getContext('2d')!, a); }
  dpr() { return Math.min(window.devicePixelRatio || 1, 2); }
  /** the pointer in GUI units */
  setMouse(clientX: number, clientY: number) { const dpr = this.dpr(); this.mx = (clientX * dpr) / this.scale; this.my = (clientY * dpr) / this.scale; }
  /** Window.calculateScale */
  private calcScale(w: number, h: number, option = this.guiScaleOption) { let s = 1; while (s !== option && s < w && s < h && w / (s + 1) >= 320 && h / (s + 1) >= 240) s++; return s; }
  /** Window.calculateScale for another option (the debug screen's own scale) */
  scaleFor(option: number): number { const c = this.canvas, dpr = this.dpr(); return this.calcScale(Math.floor(c.clientWidth * dpr), Math.floor(c.clientHeight * dpr), option); }
  /** the largest GUI scale the window has room for (what Auto picks) */
  maxScale(): number { const c = this.canvas, dpr = this.dpr(); return this.calcScale(Math.floor(c.clientWidth * dpr), Math.floor(c.clientHeight * dpr), 0); }
  open(s: Screen | null) {
    this.screen?.onClose();
    this.screen = s;
    if (s) { s.ui = this; this.layout(); }
    this.onScreenChange(s);
    // Screen.triggerImmediateNarration: the new screen's title, and how to get about it
    this.narrated = null; this.narrationPending = null;
    if (s && this.narrate) {
      const t = s.narrationTitle(), parts = t ? [t] : [];
      if (s.widgets.some((w) => w instanceof Button || w instanceof Slider || w instanceof TextField)) parts.push(this.a.tr('narrator.screen.usage'));
      if (parts.length) this.narrate(parts.join('. '), true);
    }
  }
  /** the narration of a widget (AbstractButton, AbstractSliderButton and EditBox updateWidgetNarration) */
  private widgetNarration(w: Widget): string {
    const tr = this.a.tr.bind(this.a), plain = (t: string) => t.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, '');
    if (w instanceof Button) { const t = tr('gui.narrate.button', plain(w.label)); return w.active ? t + '. ' + tr(w.focused ? 'narration.button.usage.focused' : 'narration.button.usage.hovered') : t; }
    if (w instanceof Slider) return tr('gui.narrate.slider', plain(w.text(w.value))) + '. ' + tr(w.focused ? 'narration.slider.usage.focused' : 'narration.slider.usage.hovered');
    if (w instanceof TextField) return tr('gui.narrate.editBox', plain(w.hint), w.value);
    return '';
  }
  /** what the pointer rests on (three quarters of a second) or the keyboard moved to (a fifth) is narrated once */
  private updateNarration(now: number) {
    const s = this.screen; if (!s || !this.narrate) return;
    const inside = (w: Widget) => this.mx >= w.x && this.my >= w.y && this.mx < w.x + w.w && this.my < w.y + w.h;
    const focused = s.widgets.find((w) => w.visible && w.focused && (w instanceof Button || w instanceof Slider || w instanceof TextField)) ?? null;
    const hovered = [...s.widgets].reverse().find((w) => w.visible && inside(w) && (w instanceof Button || w instanceof Slider || w instanceof TextField)) ?? null;
    const target = hovered ?? focused;
    if (target !== this.narrationPending) { this.narrationPending = target; this.narrateAt = now + (target === focused && target !== hovered ? 200 : 750); }
    if (target && target !== this.narrated && now >= this.narrateAt) { this.narrated = target; const t = this.widgetNarration(target); if (t) this.narrate(t, false); }
  }
  close() { this.open(null); }
  private layout() { const s = this.screen; if (!s) return; s.width = this.g.width; s.height = this.g.height; s.widgets = []; s.init(); }
  /** the screen laid out again (Screen.init after the resources were loaded again) */
  relayout() { this.layout(); }
  keyDown(e: KeyboardEvent): boolean { return this.screen ? this.screen.keyDown(e) : false; }
  tick() { this.screen?.tick(); }
  /** Hud.deferredSubtitles: the closed captions, drawn after the background of a screen that is part of the game, or last */
  deferred: ((g: Gfx) => void) | null = null;
  /** Hud.extractDeferredSubtitles */
  drawDeferred(g: Gfx) { const d = this.deferred; this.deferred = null; d?.(g); }
  render(partial: number, now: number) {
    this.deferred = null;
    const c = this.canvas, dpr = this.dpr(), w = Math.floor(c.clientWidth * dpr), h = Math.floor(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const sc = this.calcScale(w, h), g = this.g, ow = g.width, oh = g.height, os = this.scale;
    this.scale = sc; g.begin(w, h, sc);
    if (this.screen && (ow !== g.width || oh !== g.height || os !== sc)) this.layout();
    const sc0 = this.screen;
    if (this.hud && (!sc0 || (sc0.showsHud ?? (!sc0.pauses || sc0.backdrop === 'world')))) this.hud(g, partial);
    g.cursor = '';
    this.screen?.render(g, this.mx, this.my, now);
    this.updateNarration(now);
    // (Gui.extractRenderState: the saving indicator and the toasts, then the debug screen, then the captions left for last)
    this.top?.(g);
    this.overlay?.(g);
    this.drawDeferred(g);
    const want = this.screen && this.allowCursorChanges && g.cursor ? g.cursor : 'default';
    if (c.style.cursor !== want) c.style.cursor = want;
  }
}
