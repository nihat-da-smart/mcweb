// Options sub screens laid out like the game's (OptionsSubScreen with its OptionsList): Controls, Mouse Settings,
// Key Binds and Video Settings. A header with the title, a scrolling list of rows, a footer with the Done button.
import { Button, Screen, Slider, LEFT, uiSound, type Widget } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { UNKNOWN, ON_MAC, keyDisplay, keyName, mouseName, type KeyMapping } from '../engine/keys';

/**
 * OptionInstance.IntRange as a slider: the handle moves freely, the value is the whole number under it; a stored value
 * sits in the middle of its stretch (and the two ends at the ends).
 */
export const intRange = (min: number, max: number) => ({
  to: (v: number) => (v <= min ? 0 : v >= max ? 1 : (v + 0.5 - min) / (max + 1 - min)),
  from: (s: number) => Math.min(max, Math.floor(min + Math.min(s, 0.99999) * (max + 1 - min))),
});

interface Row { height: number; widgets: { w: Widget; dx: number; dy?: number }[]; draw?: (g: Gfx, y: number, mx: number, my: number) => void; }
/** OptionsSubScreen: header and footer of 33 units, rows in between */
export abstract class OptionsSubScreen extends Screen {
  title = ''; protected rows: Row[] = []; protected scroll = 0; private listed = new Set<Widget>(); private dragBar = false;
  protected itemHeight = 25;
  constructor(protected game: Game, protected parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  protected get top() { return 33; }
  protected get bottom() { return this.height - 33; }
  protected tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  /** the Done button of the footer (and what else a screen puts beside it) */
  protected addFooter() { this.add(new Button(this.width / 2 - 100, this.height - 27, 200, 20, this.tr('gui.done'), () => this.onEscape())); }
  abstract addRows(): void;
  init() { this.rows = []; this.listed.clear(); this.addRows(); this.addFooter(); this.scroll = Math.min(this.scroll, this.maxScroll()); }
  /** OptionsList.addSmall: one or two widgets of 150 units side by side */
  protected small(a: Widget, b: Widget | null = null) {
    const row: Row = { height: this.itemHeight, widgets: [{ w: a, dx: -155 }] };
    if (b) row.widgets.push({ w: b, dx: 5 });
    this.addRow(row);
  }
  protected addRow(row: Row) { this.rows.push(row); for (const e of row.widgets) { this.listed.add(e.w); this.add(e.w); } }
  /** a button that cycles through values (CycleButton): "caption: value" */
  protected cycle(caption: string, value: () => string, press: () => void): Button {
    const b: Button = new Button(0, 0, 150, 20, '', () => { press(); b.label = caption + ': ' + value(); });
    b.label = caption + ': ' + value();
    return b;
  }
  protected onOff(captionKey: string, get: () => boolean, set: (v: boolean) => void, tooltipKey: string | null = null): Button {
    const b = this.cycle(this.tr(captionKey), () => this.tr(get() ? 'options.on' : 'options.off'), () => { set(!get()); this.game.options.save(); });
    if (tooltipKey) b.tooltip = this.tr(tooltipKey);
    return b;
  }
  protected contentHeight() { let h = 4; for (const r of this.rows) h += r.height; return h; }
  protected maxScroll() { return Math.max(0, this.contentHeight() - (this.bottom - this.top)); }
  /** AbstractSelectionList.scrollBarX for the row width of the list */
  protected get rowWidth() { return 310; }
  private get barX() { return Math.floor(this.width / 2) + this.rowWidth / 2 + 6 + 2; }
  private place() {
    let y = this.top + 2 - Math.trunc(this.scroll);
    for (const r of this.rows) {
      for (const e of r.widgets) { e.w.x = Math.floor(this.width / 2) + e.dx; e.w.y = y + 2 + (e.dy ?? 0); e.w.visible = y + r.height > this.top && y < this.bottom; }
      y += r.height;
    }
  }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g); this.place();
    const f = g.a.files, top = this.top, bottom = this.bottom;
    g.centered(this.title, this.width / 2, 12, 0xffffff);
    g.fill(0, top, this.width, bottom - top, 0x70000000);
    if (f.header_separator) g.tiled(f.header_separator, 0, top - 2, this.width, 2, 32); if (f.footer_separator) g.tiled(f.footer_separator, 0, bottom, this.width, 2, 32);
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top, this.width, bottom - top); g.ctx.clip();
    const inList = my >= top && my < bottom;
    let y = top + 2 - Math.trunc(this.scroll);
    for (const r of this.rows) {
      if (y + r.height > top && y < bottom) { r.draw?.(g, y, inList ? mx : -1, inList ? my : -1); for (const e of r.widgets) e.w.render(g, inList ? mx : -1, inList ? my : -1, now); }
      y += r.height;
    }
    g.ctx.restore();
    // AbstractScrollArea.extractScrollbar
    const max = this.maxScroll();
    if (max > 0) {
      const h = bottom - top, sh = Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8), sy = Math.max(top, Math.trunc((Math.trunc(this.scroll) * (h - sh)) / max) + top);
      g.sprite('widget/scroller_background', this.barX, top, 6, h); g.sprite('widget/scroller', this.barX, sy, 6, sh);
    }
    if (max > 0 && mx >= this.barX && mx <= this.barX + 6 && inList) g.requestCursor(this.dragBar ? 'ns-resize' : 'pointer');
    for (const w of this.widgets) if (w.visible && !this.listed.has(w)) w.render(g, mx, my, now);
    this.renderOver(g, mx, my, now);
    // tooltips of the rows only while the pointer is over the list
    for (const w of this.widgets) if (w.visible && (inList || !this.listed.has(w)) && (w instanceof Button || w instanceof Slider) && w.tooltip && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h) { g.tooltip(g.wrap(w.tooltip, 170), mx, my); break; }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    this.place();
    if (button === LEFT && this.maxScroll() > 0 && mx >= this.barX && mx <= this.barX + 6 && my >= this.top && my < this.bottom) { this.dragBar = true; this.dragTo(my); return true; }
    const inList = my >= this.top && my < this.bottom;
    let hit = false;
    for (const w of this.widgets) {
      if (!w.visible || (this.listed.has(w) && !inList)) continue;
      if (w.mouseDown && w.mouseDown(mx, my, button, dbl, this.ui.shift)) hit = true; else if (w.focused) w.focused = false;
    }
    return hit;
  }
  private dragTo(my: number) {
    const h = this.bottom - this.top, sh = Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8);
    this.scroll = Math.min(Math.max(((my - this.top - sh / 2) / Math.max(1, h - sh)) * this.maxScroll(), 0), this.maxScroll());
  }
  mouseMove(mx: number, my: number) { if (this.dragBar) this.dragTo(my); else super.mouseMove(mx, my); }
  mouseUp(mx: number, my: number, button = 0): boolean { this.dragBar = false; return super.mouseUp(mx, my, button); }
  /** AbstractScrollArea.mouseScrolled: half a row for every notch */
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.scroll = Math.min(Math.max(this.scroll - sy * (this.itemHeight / 2), 0), this.maxScroll()); return true; }
  keyDown(e: KeyboardEvent): boolean {
    const r = super.keyDown(e);
    // the focused widget stays in view
    const f = this.widgets.find((w) => w.focused && this.listed.has(w));
    if (f) { this.place(); if (f.y < this.top + 4) this.scroll = Math.max(0, this.scroll - (this.top + 4 - f.y)); else if (f.y + f.h > this.bottom - 4) this.scroll = Math.min(this.maxScroll(), this.scroll + (f.y + f.h - this.bottom + 4)); }
    return r;
  }
  onEscape() { this.game.options.save(); this.ui.open(this.parent); }
  onClose() { this.game.options.save(); }
}

/** ControlsScreen */
export class ControlsScreen extends OptionsSubScreen {
  addRows() {
    const o = this.game.options, g = this.game; this.title = this.tr('controls.title');
    this.small(new Button(0, 0, 150, 20, this.tr('options.mouse_settings'), () => this.ui.open(new MouseSettingsScreen(g, this))), new Button(0, 0, 150, 20, this.tr('controls.keybinds'), () => this.ui.open(new KeyBindsScreen(g, this))));
    const hold = (key: string, get: () => boolean, set: (v: boolean) => void) => this.cycle(this.tr(key), () => this.tr(get() ? 'options.key.toggle' : 'options.key.hold'), () => { set(!get()); o.keys.resetToggleKeys(); o.save(); });
    this.small(hold('key.sneak', () => o.toggleCrouch, (v) => { o.toggleCrouch = v; }), hold('key.sprint', () => o.toggleSprint, (v) => { o.toggleSprint = v; }));
    this.small(hold('key.attack', () => o.toggleAttack, (v) => { o.toggleAttack = v; }), hold('key.use', () => o.toggleUse, (v) => { o.toggleUse = v; }));
    const win = intRange(0, 10), label = (v: number) => { const n = win.from(v); return this.tr('options.sprintWindow') + ': ' + (n === 0 ? this.tr('options.off') : n); };
    const sprintWindow = new Slider(0, 0, 150, 20, win.to(o.sprintWindow), label, (v) => { o.sprintWindow = win.from(v); o.save(); });
    sprintWindow.tooltip = this.tr('options.sprintWindow.tooltip');
    this.small(this.onOff('options.autoJump', () => o.autoJump, (v) => { o.autoJump = v; }), sprintWindow);
    const rest: Button[] = [this.onOff('options.quitShortcuts', () => o.quitShortcuts, (v) => { o.quitShortcuts = v; }, 'options.quitShortcuts.tooltip')];
    // InputQuirks.EMULATE_RIGHT_CLICK_WITH_CTRL_KEY: only a Mac has this one
    if (ON_MAC) rest.push(this.onOff('options.ctrlClickEmulatesRightClick', () => o.ctrlClickEmulatesRightClick, (v) => { o.ctrlClickEmulatesRightClick = v; }, 'options.ctrlClickEmulatesRightClick.tooltip'));
    rest.push(this.onOff('options.operatorItemsTab', () => o.operatorItemsTab, (v) => { o.operatorItemsTab = v; }));
    for (let i = 0; i < rest.length; i += 2) this.small(rest[i], rest[i + 1] ?? null);
  }
}
/** MouseSettingsScreen */
export class MouseSettingsScreen extends OptionsSubScreen {
  addRows() {
    const o = this.game.options; this.title = this.tr('options.mouse_settings.title');
    const sens = (v: number) => this.tr('options.sensitivity') + ': ' + (v === 0 ? this.tr('options.sensitivity.min') : v === 1 ? this.tr('options.sensitivity.max') : Math.trunc(2 * v * 100) + '%');
    // Options.logMouse: the slider runs over -200..100, the value is ten to the power of a hundredth of that
    const range = intRange(-200, 100), log = (i: number) => Math.pow(10, i / 100), unlog = (v: number) => Math.floor(Math.log10(v) * 100 + 1e-9);
    const wheel = (v: number) => this.tr('options.mouseWheelSensitivity') + ': ' + log(range.from(v)).toFixed(2);
    this.small(new Slider(0, 0, 150, 20, o.sensitivity, sens, (v) => { o.sensitivity = v; o.save(); }),
      new Slider(0, 0, 150, 20, range.to(unlog(o.mouseWheelSensitivity)), wheel, (v) => { o.mouseWheelSensitivity = log(range.from(v)); o.save(); }));
    this.small(this.onOff('options.discrete_mouse_scroll', () => o.discreteMouseScroll, (v) => { o.discreteMouseScroll = v; }), this.onOff('options.invertMouseX', () => o.invertMouseX, (v) => { o.invertMouseX = v; }));
    this.small(this.onOff('options.invertMouseY', () => o.invertMouseY, (v) => { o.invertMouseY = v; }),
      this.onOff('options.allowCursorChanges', () => o.allowCursorChanges, (v) => { o.allowCursorChanges = v; this.game.applyOptions(); }, 'options.allowCursorChanges.tooltip'));
  }
}
/** VideoSettingsScreen with the settings the port has */
export class VideoSettingsScreen extends OptionsSubScreen {
  addRows() {
    const g = this.game, o = g.options, a = g.uiAssets; this.title = this.tr('options.videoTitle');
    const apply = () => g.applyOptions();
    const gsText = () => (o.guiScale === 0 ? a.tr('options.guiScale.auto') : String(o.guiScale));
    const gammaText = (v: number) => { const p = Math.trunc(v * 100); return a.tr('options.gamma') + ': ' + (p === 0 ? a.tr('options.gamma.min') : p === 50 ? a.tr('options.gamma.default') : p === 100 ? a.tr('options.gamma.max') : p); };
    const rd = intRange(2, 32);
    this.small(new Slider(0, 0, 150, 20, rd.to(o.renderDistance), (v) => a.tr('options.renderDistance') + ': ' + a.tr('options.chunks', rd.from(v)), (v) => { o.renderDistance = rd.from(v); apply(); }),
      // the scales go up to the largest that fits the window (Window.calculateScale)
      this.cycle(a.tr('options.guiScale'), gsText, () => { o.guiScale = (o.guiScale + 1) % (g.ui.maxScale() + 1); apply(); }));
    this.small(new Slider(0, 0, 150, 20, o.gamma, gammaText, (v) => { o.gamma = v; apply(); }), this.onOff('options.viewBobbing', () => o.viewBobbing, (v) => { o.viewBobbing = v; }));
    this.small(this.cycle(a.tr('options.fullscreen'), () => a.tr(o.fullscreen ? 'options.on' : 'options.off'), () => { o.fullscreen = !o.fullscreen; g.controls.toggleFullscreen(); }),
      this.cycle(a.tr('options.attackIndicator'), () => a.tr(['options.off', 'options.attack.crosshair', 'options.attack.hotbar'][o.attackIndicator] ?? 'options.off'), () => { o.attackIndicator = (o.attackIndicator + 1) % 3; o.save(); }));
  }
}

/** KeyBindsScreen with its KeyBindsList: every binding with the key it is on, a click to change it, a button to reset it */
export class KeyBindsScreen extends OptionsSubScreen {
  private selected: KeyMapping | null = null; private entries: { key: KeyMapping; change: Button; reset: Button; collision: string | null }[] = [];
  protected itemHeight = 20;
  private resetAll!: Button;
  protected get rowWidth() { return 340; }
  private label(k: KeyMapping) { return keyDisplay(k.key, (key, ...a) => this.tr(key, ...a)); }
  addRows() {
    const g = this.game, keys = g.options.keys; this.title = this.tr('controls.keybinds.title'); this.entries = [];
    let prev: string | null = null;
    for (const k of keys.sorted((n) => this.tr(n))) {
      if (k.category !== prev) {
        prev = k.category; const name = '§l§n' + this.tr('key.category.minecraft.' + k.category);
        this.addRow({ height: 20, widgets: [], draw: (gf, y) => gf.formatted(name, Math.floor(this.width / 2 - gf.formattedWidth(name) / 2), y + 5, 0xffffff) });
      }
      const change = new Button(0, 0, 75, 20, '', () => { this.selected = k; this.refresh(); });
      const reset = new Button(0, 0, 50, 20, this.tr('controls.reset'), () => { k.key = k.defaultKey; this.rebound(); });
      const entry = { key: k, change, reset, collision: null as string | null }; this.entries.push(entry);
      const title = this.tr(k.name);
      this.addRow({
        height: 20, widgets: [{ w: change, dx: 38, dy: -2 }, { w: reset, dx: 118, dy: -2 }],
        draw: (gf, y, mx, my) => {
          gf.text(title, this.width / 2 - 170 + 2, y + 6, 0xffffff);
          if (entry.collision !== null) {
            gf.fill(this.width / 2 + 38 - 6, y + 1, 3, 17, 0xffffff00);
            if (mx >= change.x && mx < change.x + 75 && my >= y && my < y + 20) this.tip = entry.collision;
          }
        },
      });
    }
    this.refresh();
  }
  private tip: string | null = null;
  protected addFooter() {
    const keys = this.game.options.keys;
    this.resetAll = this.add(new Button(this.width / 2 - 154, this.height - 27, 150, 20, this.tr('controls.resetAll'), () => { for (const k of keys.all) k.key = k.defaultKey; this.rebound(); }));
    this.add(new Button(this.width / 2 + 4, this.height - 27, 150, 20, this.tr('gui.done'), () => this.onEscape()));
  }
  /** KeyBindsList.resetMappingAndUpdateButtons */
  private rebound() { const o = this.game.options; o.keys.resetMapping(); o.save(); this.refresh(); }
  /** KeyEntry.refreshEntry: the label, the reset button and the keys that share this one */
  private refresh() {
    const keys = this.game.options.keys;
    for (const e of this.entries) {
      const k = e.key; e.reset.active = !k.isDefault; e.collision = null;
      if (!k.unbound) {
        const others = keys.all.filter((o) => o !== k && o.key === k.key && (!o.isDefault || !k.isDefault));
        if (others.length) e.collision = this.tr('controls.keybinds.duplicateKeybinds', others.map((o) => this.tr(o.name)).join(', '));
      }
      let msg = this.label(k);
      if (this.selected === k) msg = '§e> §f§n' + (e.collision !== null ? '[ ' + msg + ' ]' : msg) + '§r§e <';
      else if (e.collision !== null) msg = '§e[ §f' + msg + '§e ]';
      e.change.label = msg;
    }
    if (this.resetAll) this.resetAll.active = keys.all.some((k) => !k.isDefault);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.tip = null;
    super.render(g, mx, my, now);
    const tip = this.tip as string | null;
    if (tip) g.tooltip(tip.split('\n'), mx, my);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    // a mouse button pressed while a binding waits becomes its key
    if (this.selected) { this.selected.key = mouseName(button); this.selected = null; uiSound.click(); this.rebound(); return true; }
    return super.mouseDown(mx, my, button, dbl);
  }
  keyDown(e: KeyboardEvent): boolean {
    if (this.selected) {
      // Escape unbinds; any other key is taken as it is
      this.selected.key = e.code === 'Escape' ? UNKNOWN : keyName(e.code);
      this.selected = null; this.rebindTime = performance.now(); this.rebound();
      return true;
    }
    return super.keyDown(e);
  }
}
