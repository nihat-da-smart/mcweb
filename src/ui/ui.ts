// GUI toolkit: widgets (button, slider, text field), screens and the manager that routes input and draws.
import { Gfx } from './gfx';
import type { UiAssets } from './assets';

export interface Widget {
  x: number; y: number; w: number; h: number; visible: boolean; active: boolean;
  render(g: Gfx, mx: number, my: number, now: number): void;
  mouseDown?(mx: number, my: number, button: number): boolean;
  mouseUp?(mx: number, my: number): void;
  mouseDrag?(mx: number, my: number): void;
  keyDown?(e: KeyboardEvent): boolean;
  focused?: boolean;
}
const inside = (w: Widget, mx: number, my: number) => mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h;

/** set by the game: plays the UI click sound */
export const uiSound = { click: () => {} };
export class Button implements Widget {
  visible = true; active = true; tooltip: string | null = null;
  constructor(public x: number, public y: number, public w: number, public h: number, public label: string, public onPress: () => void) {}
  render(g: Gfx, mx: number, my: number) {
    const hov = this.active && inside(this, mx, my);
    g.sprite(!this.active ? 'widget/button_disabled' : hov ? 'widget/button_highlighted' : 'widget/button', this.x, this.y, this.w, this.h);
    g.centered(this.label, this.x + this.w / 2, this.y + (this.h - 8) / 2, this.active ? 0xffffff : 0xa0a0a0);
  }
  mouseDown(mx: number, my: number, button: number) { if (button === 0 && this.active && inside(this, mx, my)) { uiSound.click(); this.onPress(); return true; } return false; }
}
export class Slider implements Widget {
  visible = true; active = true; private dragging = false;
  /** value in 0..1 */
  constructor(public x: number, public y: number, public w: number, public h: number, public value: number, public text: (v: number) => string, public onChange: (v: number) => void) {}
  render(g: Gfx, mx: number, my: number) {
    g.sprite('widget/slider', this.x, this.y, this.w, this.h);
    g.sprite(inside(this, mx, my) || this.dragging ? 'widget/slider_handle_highlighted' : 'widget/slider_handle', this.x + Math.trunc(this.value * (this.w - 8)), this.y, 8, this.h);
    g.centered(this.text(this.value), this.x + this.w / 2, this.y + (this.h - 8) / 2, 0xffffff);
  }
  private set(mx: number) { const v = Math.min(1, Math.max(0, (mx - (this.x + 4)) / (this.w - 8))); if (v !== this.value) { this.value = v; this.onChange(v); } }
  mouseDown(mx: number, my: number, button: number) { if (button === 0 && inside(this, mx, my)) { this.dragging = true; this.set(mx); return true; } return false; }
  mouseDrag(mx: number) { if (this.dragging) this.set(mx); }
  mouseUp() { if (this.dragging) uiSound.click(); this.dragging = false; }
}
export class TextField implements Widget {
  visible = true; active = true; focused = false; value = ''; maxLength = 64; hint = ''; private focusT = 0;
  constructor(public x: number, public y: number, public w: number, public h: number, public onChange: (v: string) => void = () => {}) {}
  render(g: Gfx, _mx: number, _my: number, now: number) {
    g.sprite(this.focused ? 'widget/text_field_highlighted' : 'widget/text_field', this.x, this.y, this.w, this.h);
    let s = this.value; while (g.a.textWidth(s) > this.w - 12 && s.length) s = s.slice(1);
    const ty = this.y + (this.h - 8) / 2;
    if (!this.value && !this.focused && this.hint) g.text(this.hint, this.x + 4, ty, 0x707070, true);
    const tw = g.text(s, this.x + 4, ty, 0xe0e0e0);
    if (this.focused && Math.floor((now - this.focusT) / 300) % 2 === 0) g.text('_', this.x + 4 + tw, ty, 0xd0d0d0);
  }
  mouseDown(mx: number, my: number, button: number) { const f = button === 0 && inside(this, mx, my); if (f && !this.focused) this.focusT = performance.now(); this.focused = f; return f; }
  keyDown(e: KeyboardEvent) {
    if (!this.focused) return false;
    if (e.key === 'Backspace') { this.value = this.value.slice(0, -1); this.onChange(this.value); return true; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && this.value.length < this.maxLength) { this.value += e.key; this.onChange(this.value); return true; }
    if ((e.ctrlKey || e.metaKey) && e.key === 'v') { void navigator.clipboard?.readText().then((t) => { this.value = (this.value + t.replace(/[\r\n]/g, '')).slice(0, this.maxLength); this.onChange(this.value); }).catch(() => {}); return true; }
    return e.key !== 'Escape' && e.key !== 'Enter' && e.key !== 'Tab';
  }
}

export abstract class Screen {
  widgets: Widget[] = []; width = 0; height = 0; ui!: UiManager;
  /** whether the game simulation pauses while this screen is open */
  pauses = true;
  /** what is drawn behind: 'world' dims the game view, 'panorama' leaves the title backdrop visible, 'none' draws nothing */
  backdrop: 'world' | 'panorama' | 'none' = 'world';
  abstract init(): void;
  add<T extends Widget>(w: T): T { this.widgets.push(w); return w; }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') g.gradient(0, 0, this.width, this.height, 0xc0101010, 0xd0101010);
    else if (this.backdrop === 'panorama') g.fill(0, 0, this.width, this.height, 0x40000000);
  }
  render(g: Gfx, mx: number, my: number, now: number) { this.renderBackground(g); this.renderContent(g, mx, my, now); for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now); this.renderOver(g, mx, my, now); }
  renderContent(_g: Gfx, _mx: number, _my: number, _now: number) {}
  renderOver(_g: Gfx, _mx: number, _my: number, _now: number) {}
  mouseDown(mx: number, my: number, button: number): boolean { let hit = false; for (const w of this.widgets) if (w.visible && w.mouseDown) { if (w.mouseDown(mx, my, button)) hit = true; } return hit; }
  mouseUp(mx: number, my: number, _button = 0) { for (const w of this.widgets) w.mouseUp?.(mx, my); }
  mouseMove(mx: number, my: number) { for (const w of this.widgets) w.mouseDrag?.(mx, my); }
  wheel(_dy: number, _mx: number, _my: number) {}
  keyDown(e: KeyboardEvent): boolean { for (const w of this.widgets) if (w.keyDown && w.keyDown(e)) return true; if (e.key === 'Escape') { this.onEscape(); return true; } return false; }
  onEscape() { this.ui.close(); }
  onClose() {}
  tick() {}
}

export class UiManager {
  g: Gfx; screen: Screen | null = null; mx = 0; my = 0; guiScaleOption = 0; scale = 2; /** a shift key is down */ shift = false;
  hud: ((g: Gfx, partial: number) => void) | null = null;
  onScreenChange: (s: Screen | null) => void = () => {};
  constructor(public canvas: HTMLCanvasElement, public a: UiAssets) {
    this.g = new Gfx(canvas.getContext('2d')!, a);
    const pos = (e: MouseEvent) => { const dpr = this.dpr(); this.mx = (e.clientX * dpr) / this.scale; this.my = (e.clientY * dpr) / this.scale; };
    addEventListener('mousemove', (e) => { pos(e); this.screen?.mouseMove(this.mx, this.my); });
    addEventListener('mousedown', (e) => { this.shift = e.shiftKey; if (!this.screen) return; pos(e); this.screen.mouseDown(this.mx, this.my, e.button); e.preventDefault(); });
    addEventListener('mouseup', (e) => { this.shift = e.shiftKey; if (!this.screen) return; pos(e); this.screen.mouseUp(this.mx, this.my, e.button); });
    addEventListener('keydown', (e) => { this.shift = e.shiftKey; }, true); addEventListener('keyup', (e) => { this.shift = e.shiftKey; }, true);
    addEventListener('wheel', (e) => { this.screen?.wheel(e.deltaY, this.mx, this.my); }, { passive: true });
  }
  dpr() { return Math.min(window.devicePixelRatio || 1, 2); }
  /** Window.calculateScale */
  private calcScale(w: number, h: number) { let s = 1; while (s !== this.guiScaleOption && s < w && s < h && w / (s + 1) >= 320 && h / (s + 1) >= 240) s++; return s; }
  open(s: Screen | null) {
    this.screen?.onClose();
    this.screen = s;
    if (s) { s.ui = this; this.layout(); }
    this.onScreenChange(s);
  }
  close() { this.open(null); }
  private layout() { const s = this.screen; if (!s) return; s.width = this.g.width; s.height = this.g.height; s.widgets = []; s.init(); }
  keyDown(e: KeyboardEvent): boolean { return this.screen ? this.screen.keyDown(e) : false; }
  tick() { this.screen?.tick(); }
  render(partial: number, now: number) {
    const c = this.canvas, dpr = this.dpr(), w = Math.floor(c.clientWidth * dpr), h = Math.floor(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const sc = this.calcScale(w, h), g = this.g, ow = g.width, oh = g.height, os = this.scale;
    this.scale = sc; g.begin(w, h, sc);
    if (this.screen && (ow !== g.width || oh !== g.height || os !== sc)) this.layout();
    if (this.hud && (!this.screen || !this.screen.pauses || this.screen.backdrop === 'world')) this.hud(g, partial);
    this.screen?.render(g, this.mx, this.my, now);
  }
}
