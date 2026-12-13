// Options sub screens laid out like the game's (OptionsSubScreen with its OptionsList): Controls, Mouse Settings,
// Key Binds and Video Settings. A header with the title, a scrolling list of rows, a footer with the Done button.
import { Button, Screen, Slider, TextField, LEFT, uiSound, type Widget } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import type { Options } from '../engine/options';
import { UNKNOWN, ON_MAC, keyDisplay, keyName, mouseName, type KeyMapping } from '../engine/keys';
import { SOUND_SOURCES } from '../engine/sound';
import { NARRATOR_STATUS } from '../engine/narrator';
import { chatHeight, chatWidth } from '../game/chat';
import { GAME_RULES, RULE_CATEGORIES, parseRule, ruleValues, serializeRule, setRule, type GameRuleDef, type RuleValue } from '../game/gamerules';
import { YesNoScreen } from './screens';

/**
 * OptionInstance.IntRange as a slider: the handle moves freely, the value is the whole number under it; a stored value
 * sits in the middle of its stretch (and the two ends at the ends).
 */
export const intRange = (min: number, max: number) => ({
  to: (v: number) => (v <= min ? 0 : v >= max ? 1 : (v + 0.5 - min) / (max + 1 - min)),
  from: (s: number) => Math.min(max, Math.floor(min + Math.min(s, 0.99999) * (max + 1 - min))),
});

export interface Row { height: number; widgets: { w: Widget; dx: number; dy?: number }[]; draw?: (g: Gfx, y: number, mx: number, my: number) => void; }
/** OptionsSubScreen: header and footer of 33 units, rows in between */
export abstract class OptionsSubScreen extends Screen {
  title = ''; protected rows: Row[] = []; protected scroll = 0; private listed = new Set<Widget>(); private dragBar = false;
  protected itemHeight = 25;
  constructor(protected game: Game, protected parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  protected get top() { return 33; }
  /** where the title is (the header of 33 has it at 12) */
  protected get titleY() { return 12; }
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
  /** OptionsList.addBig: one widget of 310 units */
  protected big(w: Widget) { this.addRow({ height: this.itemHeight, widgets: [{ w, dx: -155 }] }); }
  /**
   * OptionsList.addHeader: a heading in the middle, underlined and bold (HeaderEntry's FocusableTextWidget, four units of
   * padding), two lines high and two lines further down unless it is the first row
   */
  protected header(text: string) {
    const pad = this.rows.length ? 18 : 0, t = '\u00a7n\u00a7l' + text;
    this.addRow({ height: pad + 18, widgets: [], draw: (g, y) => g.centeredFormatted(t, this.width / 2, y + 2 + pad + 4, 0xffffff) });
  }
  /** a button that cycles through values (CycleButton): "caption: value" */
  protected cycle(caption: string, value: () => string, press: () => void): Button {
    const b: Button = new Button(0, 0, 150, 20, '', () => { press(); b.label = caption + ': ' + value(); });
    b.label = caption + ': ' + value();
    return b;
  }
  protected onOff(captionKey: string, get: () => boolean, set: (v: boolean) => void, tooltipKey: string | null = null): Button {
    const b = this.cycle(this.tr(captionKey), () => this.tr(get() ? 'options.on' : 'options.off'), () => { set(!get()); this.game.applyOptions(); });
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
    g.centered(this.title, this.width / 2, this.titleY, 0xffffff);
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
    for (const w of this.widgets) if (w.visible && (inList || !this.listed.has(w)) && (w instanceof Button || w instanceof Slider) && w.tooltip && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h) { g.widgetTooltip(g.split(w.tooltip, 170), mx, my, w.x, w.y, w.w, w.h); break; }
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
/** GraphicsPreset: the settings of quality each preset sets (Custom sets none) */
export const GRAPHICS_PRESETS = ['fast', 'fancy', 'fabulous', 'custom'];
export function applyGraphicsPreset(o: Options, preset: string) {
  const sets: Record<string, Partial<Options>> = {
    fast: { biomeBlendRadius: 1, renderDistance: 8, prioritizeChunkUpdates: 'none', simulationDistance: 6, ao: false, cloudStatus: 'fast', particles: 'decreased', mipmapLevels: 2, entityShadows: false, entityDistanceScaling: 0.75, menuBackgroundBlurriness: 2, cloudRange: 32, cutoutLeaves: false, improvedFog: false, improvedTransparency: false, weatherRadius: 5, maxAnisotropyBit: 1, textureFiltering: 'none' },
    fancy: { biomeBlendRadius: 2, renderDistance: 16, prioritizeChunkUpdates: 'byPlayer', simulationDistance: 12, ao: true, cloudStatus: 'fancy', particles: 'all', mipmapLevels: 4, entityShadows: true, entityDistanceScaling: 1, menuBackgroundBlurriness: 5, cloudRange: 64, cutoutLeaves: true, improvedFog: true, improvedTransparency: false, weatherRadius: 10, maxAnisotropyBit: 1, textureFiltering: 'rgss' },
    // (anisotropic filtering, unless the device is known to do it badly: then RGSS)
    fabulous: { biomeBlendRadius: 2, renderDistance: 32, prioritizeChunkUpdates: 'byPlayer', simulationDistance: 12, ao: true, cloudStatus: 'fancy', particles: 'all', mipmapLevels: 4, entityShadows: true, entityDistanceScaling: 1.25, menuBackgroundBlurriness: 5, cloudRange: 128, cutoutLeaves: true, improvedFog: true, improvedTransparency: true, weatherRadius: 10, maxAnisotropyBit: 2, textureFiltering: 'anisotropic' },
  };
  o.graphicsPreset = preset;
  Object.assign(o, sets[preset] ?? {});
}

/**
 * VideoSettingsScreen: Display (the fullscreen resolution, the framerate limit, VSync, the limit when inactive, the GUI
 * scale, fullscreen, exclusive fullscreen, brightness and the graphics API), Quality & Performance (the preset, then the
 * settings it sets: changing one by hand makes the preset Custom) and Preferences (the autosave indicator, the vignette,
 * the attack indicator and the chunk fade). Settings that have nothing to change in a browser (the resolution, exclusive
 * fullscreen, VSync, the graphics API) are kept as the game keeps them
 */
export class VideoSettingsScreen extends OptionsSubScreen {
  /** the graphics API as the game started with it (Options.isRestartRequiredToApplyVideoSettings) */
  private static apiAtStart: string | null = null;
  private presetSlider: Slider | null = null; private aniso: Slider | null = null;
  addRows() {
    const g = this.game, o = g.options, a = g.uiAssets, L = labels(this as unknown as OptionsSubScreen & { tr(key: string, ...a: (string | number)[]): string }); this.title = this.tr('options.videoTitle');
    VideoSettingsScreen.apiAtStart ??= o.graphicsApi;
    const apply = () => g.applyOptions();
    const gv = (caption: string, v: string | number) => this.tr('options.generic_value', caption, v);
    // Options.setGraphicsPresetToCustom: a setting of quality changed by hand
    const custom = () => { if (o.graphicsPreset !== 'custom') { o.graphicsPreset = 'custom'; if (this.presetSlider) this.presetSlider.value = 1; } };
    /** an OptionInstance.IntRange (mapped: `scale`) slider */
    const range = (min: number, max: number, get: () => number, set: (v: number) => void, text: (v: number) => string, scale = 1, quality = true) => {
      const r = intRange(min, max);
      return new Slider(0, 0, 150, 20, r.to(Math.round(get() / scale)), (s) => text(r.from(s) * scale), (s) => { set(r.from(s) * scale); if (quality) custom(); apply(); });
    };
    /** an OptionInstance.Enum as a CycleButton: "Caption: Value", with a tooltip for each value */
    const choice = (key: string, values: string[], valueKey: (v: string) => string, get: () => string, set: (v: string) => void, tip: ((v: string) => string | null) | null = null, quality = true) => {
      const b: Button = this.cycle(this.tr(key), () => this.tr(valueKey(get())), () => { set(values[(values.indexOf(get()) + 1) % values.length]); if (quality) custom(); apply(); b.tooltip = tip?.(get()) ?? null; });
      b.tooltip = tip?.(get()) ?? null;
      return b;
    };
    const toggle = (key: string, get: () => boolean, set: (v: boolean) => void, tip: string | null = null, quality = true) => this.onOff(key, get, (v) => { set(v); if (quality) custom(); }, tip);

    // ---- Display
    this.header(this.tr('options.video.display.header'));
    // (no monitor's video modes here: Window.findBestMonitor finds none)
    const mode = new Slider(0, 0, 310, 20, 0, () => this.tr('options.fullscreen.unavailable'), () => {});
    mode.tooltip = this.tr('options.fullscreen.exclusive.mode.tooltip');
    this.big(mode);
    const fps = range(1, 26, () => o.framerateLimit, (v) => { o.framerateLimit = v; }, (v) => gv(this.tr('options.framerateLimit'), v >= 260 ? this.tr('options.framerateLimit.max') : this.tr('options.framerate', v)), 10, false);
    this.small(fps, toggle('options.vsync', () => o.enableVsync, (v) => { o.enableVsync = v; }, null, false));
    const gsText = () => (o.guiScale === 0 ? a.tr('options.guiScale.auto') : String(o.guiScale));
    this.small(choice('options.inactivityFpsLimit', ['minimized', 'afk'], (v) => 'options.inactivityFpsLimit.' + v, () => o.inactivityFpsLimit, (v) => { o.inactivityFpsLimit = v; }, (v) => this.tr('options.inactivityFpsLimit.' + v + '.tooltip'), false),
      // the scales go up to the largest that fits the window (Window.calculateScale)
      this.cycle(a.tr('options.guiScale'), gsText, () => { o.guiScale = (o.guiScale + 1) % (g.ui.maxScale() + 1); apply(); }));
    const exclusive = toggle('options.exclusiveFullscreen', () => o.exclusiveFullscreen, (v) => { o.exclusiveFullscreen = v; exclusive.tooltip = this.tr(v ? 'options.exclusiveFullscreen.on.tooltip' : 'options.exclusiveFullscreen.off.tooltip'); }, null, false);
    exclusive.tooltip = this.tr(o.exclusiveFullscreen ? 'options.exclusiveFullscreen.on.tooltip' : 'options.exclusiveFullscreen.off.tooltip');
    this.small(this.cycle(a.tr('options.fullscreen'), () => a.tr(o.fullscreen ? 'options.on' : 'options.off'), () => { o.fullscreen = !o.fullscreen; g.controls.toggleFullscreen(); }), exclusive);
    const gammaText = (v: number) => { const p = Math.trunc(v * 100); return a.tr('options.gamma') + ': ' + (p === 0 ? a.tr('options.gamma.min') : p === 50 ? a.tr('options.gamma.default') : p === 100 ? a.tr('options.gamma.max') : p); };
    const apiTip = (v: string) => [...(v !== VideoSettingsScreen.apiAtStart ? [this.tr('options.graphicsApi.restart'), ''] : []), this.tr('options.graphicsApi.tooltip'), ...(v === 'vulkan' ? ['', this.tr('options.graphicsApi.tooltip.vulkan')] : [])].join('\n');
    this.small(new Slider(0, 0, 150, 20, o.gamma, gammaText, (v) => { o.gamma = v; apply(); }),
      choice('options.graphicsApi', ['default', 'opengl', 'vulkan'], (v) => 'options.graphicsApi.' + v, () => o.graphicsApi, (v) => { o.graphicsApi = v; this.restartNote(); }, apiTip, false));

    // ---- Quality & Performance
    this.header(this.tr('options.video.quality.header'));
    // (OptionInstance.SliderableEnum: the presets along the slider, Custom at its very end)
    const presetText = (s: number) => gv(this.tr('options.graphics.preset'), this.tr('options.graphics.' + GRAPHICS_PRESETS[Math.min(3, Math.floor(s * 3))]));
    const preset = new Slider(0, 0, 310, 20, GRAPHICS_PRESETS.indexOf(o.graphicsPreset) / 3, presetText, (s) => {
      const p = GRAPHICS_PRESETS[Math.min(3, Math.floor(s * 3))];
      if (p === o.graphicsPreset) return;
      if (p === 'custom') o.graphicsPreset = 'custom'; else { applyGraphicsPreset(o, p); apply(); this.refresh(); }
    });
    preset.tooltip = this.tr('options.graphics.preset.tooltip');
    this.presetSlider = preset; this.big(preset);
    const blendText = (v: number) => gv(this.tr('options.biomeBlendRadius'), this.tr('options.biomeBlendRadius.' + (v * 2 + 1)));
    const chunks = (key: string) => (v: number) => gv(this.tr(key), this.tr('options.chunks', v));
    this.small(range(0, 7, () => o.biomeBlendRadius, (v) => { o.biomeBlendRadius = v; }, blendText), range(2, 32, () => o.renderDistance, (v) => { o.renderDistance = v; }, chunks('options.renderDistance')));
    this.small(choice('options.prioritizeChunkUpdates', ['none', 'byPlayer', 'nearby'], (v) => 'options.prioritizeChunkUpdates.' + v, () => o.prioritizeChunkUpdates, (v) => { o.prioritizeChunkUpdates = v; }, (v) => this.tr('options.prioritizeChunkUpdates.' + v + '.tooltip')),
      range(5, 32, () => o.simulationDistance, (v) => { o.simulationDistance = v; }, chunks('options.simulationDistance')));
    this.small(toggle('options.ao', () => o.ao, (v) => { o.ao = v; }),
      choice('options.renderClouds', ['off', 'fast', 'fancy'], (v) => (v === 'off' ? 'options.off' : 'options.clouds.' + v), () => o.cloudStatus, (v) => { o.cloudStatus = v; }));
    this.small(choice('options.particles', ['all', 'decreased', 'minimal'], (v) => 'options.particles.' + v, () => o.particles, (v) => { o.particles = v; }),
      range(0, 4, () => o.mipmapLevels, (v) => { o.mipmapLevels = v; }, (v) => (v === 0 ? L.off(this.tr('options.mipmapLevels')) : gv(this.tr('options.mipmapLevels'), v))));
    this.small(toggle('options.entityShadows', () => o.entityShadows, (v) => { o.entityShadows = v; }),
      range(2, 20, () => o.entityDistanceScaling, (v) => { o.entityDistanceScaling = v; }, (v) => L.percent(this.tr('options.entityDistanceScaling'), v), 0.25));
    const blur = range(0, 10, () => o.menuBackgroundBlurriness, (v) => { o.menuBackgroundBlurriness = v; }, (v) => (v === 0 ? L.off(this.tr('options.accessibility.menu_background_blurriness')) : gv(this.tr('options.accessibility.menu_background_blurriness'), v)));
    blur.tooltip = this.tr('options.accessibility.menu_background_blurriness.tooltip');
    this.small(blur, range(2, 128, () => o.cloudRange, (v) => { o.cloudRange = v; }, chunks('options.renderCloudsDistance')));
    // (26.4 VideoSettingsScreen.qualityOptions: the cutout leaves, the weather radius, the filtering, improved fog and
    // improved transparency, whose tooltip now speaks of the clouds in the fog)
    const weather = range(3, 10, () => o.weatherRadius, (v) => { o.weatherRadius = v; }, (v) => gv(this.tr('options.weatherRadius'), this.tr('options.blocks', v)));
    weather.tooltip = this.tr('options.weatherRadius.tooltip');
    this.small(toggle('options.cutoutLeaves', () => o.cutoutLeaves, (v) => { o.cutoutLeaves = v; }, 'options.cutoutLeaves.tooltip'), weather);
    const aniso = range(1, 3, () => o.maxAnisotropyBit, (v) => { o.maxAnisotropyBit = v; }, (v) => gv(this.tr('options.maxAnisotropy'), this.tr('options.multiplier', String(1 << v))));
    aniso.tooltip = this.tr('options.maxAnisotropy.tooltip'); this.aniso = aniso;
    this.small(choice('options.textureFiltering', ['none', 'rgss', 'anisotropic'], (v) => 'options.textureFiltering.' + v, () => o.textureFiltering, (v) => { o.textureFiltering = v; }, (v) => this.tr('options.textureFiltering.' + v + '.tooltip')), aniso);
    this.small(toggle('options.improvedFog', () => o.improvedFog, (v) => { o.improvedFog = v; }, 'options.improvedFog.tooltip'),
      toggle('options.improvedTransparency', () => o.improvedTransparency, (v) => { o.improvedTransparency = v; }, 'options.improvedTransparency.oitWithCloudsInFog.tooltip'));

    // ---- Preferences
    this.header(this.tr('options.video.preferences.header'));
    this.small(toggle('options.autosaveIndicator', () => o.showAutosaveIndicator, (v) => { o.showAutosaveIndicator = v; }, null, false),
      toggle('options.vignette', () => o.vignette, (v) => { o.vignette = v; }, 'options.vignette.tooltip', false));
    const fade = range(0, 40, () => o.chunkSectionFadeInTime, (v) => { o.chunkSectionFadeInTime = v; }, (v) => (v <= 0 ? this.tr('options.chunkFade.none') : this.tr('options.chunkFade.seconds', v.toFixed(2))), 0.05, false);
    fade.tooltip = this.tr('options.chunkFade.tooltip');
    this.small(this.cycle(a.tr('options.attackIndicator'), () => a.tr(['options.off', 'options.attack.crosshair', 'options.attack.hotbar'][o.attackIndicator] ?? 'options.off'), () => { o.attackIndicator = (o.attackIndicator + 1) % 3; o.save(); }), fade);
    this.restartNote();
  }
  /** the restart warning under the title, while the graphics API is not the one the game started with */
  private restart = false;
  private restartNote() { this.restart = this.game.options.graphicsApi !== VideoSettingsScreen.apiAtStart; }
  /** OptionsSubScreen.resetOption: the widgets show the settings a preset set */
  private refresh() { const s = this.scroll; this.widgets = []; this.init(); this.scroll = s; }
  tick() {
    super.tick();
    // (the anisotropy applies to anisotropic filtering only)
    if (this.aniso) this.aniso.active = this.game.options.textureFiltering === 'anisotropic';
  }
  /** the mipmaps and the filtering as the screen opened (the atlas is built again when they changed) */
  private oldTextures = (() => { const o = this.game.options; return [o.mipmapLevels, o.maxAnisotropyBit, o.textureFiltering].join(); })();
  /** VideoSettingsScreen.removed: Minecraft.delayTextureReload when the mipmaps or the texture filtering changed */
  onClose() {
    super.onClose();
    const o = this.game.options;
    if ([o.mipmapLevels, o.maxAnisotropyBit, o.textureFiltering].join() !== this.oldTextures) void this.game.reloadResourcePacks();
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    super.render(g, mx, my, now);
    // (VideoSettingsScreen.addTitle: the warning in red under the title)
    if (this.restart) g.centered(this.tr('options.restartRequired'), this.width / 2, this.titleY + 11, 0xdf5050);
  }
}

/**
 * SoundOptionsScreen: the master volume across the top, then a slider for each sound category, the audio device, closed
 * captions and directional audio, how often music plays and the music toast (the device is not there yet)
 */
export class SoundOptionsScreen extends OptionsSubScreen {
  addRows() {
    const g = this.game, o = g.options; this.title = this.tr('options.sounds.title');
    // Options.createSoundSliderOptionInstance: "Name: 75%", or "Name: OFF" at nothing
    const slider = (cat: string, w: number) => new Slider(0, 0, w, 20, o.soundVolumes[cat] ?? 1,
      (v) => { const c = this.tr('soundCategory.' + cat), p = Math.trunc(v * 100); return p === 0 ? c + ': ' + this.tr('options.off') : this.tr('options.percent_value', c, p); },
      (v) => {
        o.soundVolumes = { ...o.soundVolumes, [cat]: v }; g.applyOptions();
        // Options.createSoundSliderOptionInstance: music turned up shows the toast of a song that started silently
        if ((cat === 'master' || cat === 'music') && g.sounds.musicVolume * g.sounds.masterVolume > 0) g.sounds.showNowPlayingIfNeeded();
      });
    this.big(slider('master', 310));
    const rest = SOUND_SOURCES.filter((c) => c !== 'master');
    for (let i = 0; i < rest.length; i += 2) this.small(slider(rest[i], 150), rest[i + 1] ? slider(rest[i + 1], 150) : null);
    const off = (b: Button) => { b.active = false; return b; };
    this.big(off(new Button(0, 0, 310, 20, this.tr('options.audioDevice') + ': ' + this.tr('options.audioDevice.default'), () => {})));
    // Options.directionalAudio: its tooltip says what the current value does
    const dir = this.onOff('options.directionalAudio', () => o.directionalAudio, (v) => { o.directionalAudio = v; dir.tooltip = this.tr(v ? 'options.directionalAudio.on.tooltip' : 'options.directionalAudio.off.tooltip'); g.applyOptions(); });
    dir.tooltip = this.tr(o.directionalAudio ? 'options.directionalAudio.on.tooltip' : 'options.directionalAudio.off.tooltip');
    this.small(this.onOff('options.showSubtitles', () => o.showSubtitles, (v) => { o.showSubtitles = v; }, 'options.showSubtitles.tooltip'), dir);
    const freqs = ['DEFAULT', 'FREQUENT', 'CONSTANT'], freq = this.cycle(this.tr('options.music_frequency'), () => this.tr('options.music_frequency.' + o.musicFrequency.toLowerCase()), () => { o.musicFrequency = freqs[(freqs.indexOf(o.musicFrequency) + 1) % 3]; g.applyOptions(); });
    freq.tooltip = this.tr('options.music_frequency.tooltip');
    // MusicToastDisplayState: never, the pause menu, the pause menu and a toast (each with its tooltip)
    const states = ['never', 'pause', 'pause_and_toast'], keyOf = (v: string) => 'options.musicToast.' + (v === 'pause' ? 'pauseMenu' : v === 'pause_and_toast' ? 'pauseMenuAndToast' : 'never');
    const toast = this.cycle(this.tr('options.musicToast'), () => this.tr(keyOf(o.musicToast)), () => {
      o.musicToast = states[(states.indexOf(o.musicToast) + 1) % 3]; o.save(); g.toasts.setMusicToastState(o.musicToast); toast.tooltip = this.tr(keyOf(o.musicToast) + '.tooltip');
    });
    toast.tooltip = this.tr(keyOf(o.musicToast) + '.tooltip');
    this.small(freq, toast);
  }
  /** OptionsList.addBig: one widget across the row */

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
            // (the change button's Tooltip.create: under the button)
            if (mx >= change.x && mx < change.x + change.w && my >= change.y && my < change.y + change.h) { this.tip = entry.collision; this.tipRect = [change.x, change.y, change.w, change.h]; }
          }
        },
      });
    }
    this.refresh();
  }
  private tip: string | null = null; private tipRect: [number, number, number, number] = [0, 0, 0, 0];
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
    if (tip) g.widgetTooltip(g.split(tip, 170), mx, my, ...this.tipRect);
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

/** LockIconButton: a small square that shows a padlock, open or shut */
class LockButton extends Button {
  locked = false;
  constructor(onPress: () => void) { super(0, 0, 20, 20, '', onPress); }
  render(g: Gfx, mx: number, my: number) {
    const over = mx >= this.x && my >= this.y && mx < this.x + this.w && my < this.y + this.h, hov = this.active && (over || this.focused), k = this.locked ? 'locked' : 'unlocked';
    g.sprite(`widget/${k}_button${!this.active ? '_disabled' : hov ? '_highlighted' : ''}`, this.x, this.y, this.w, this.h);
    if (over) g.requestCursor(this.active ? 'pointer' : 'not-allowed');
  }
}
type Mode = 'survival' | 'creative' | 'adventure' | 'spectator';
const MODES: Mode[] = ['survival', 'creative', 'adventure', 'spectator'];
const DIFFICULTY_NAMES = ['peaceful', 'easy', 'normal', 'hard'];
/**
 * WorldOptionsScreen ("World Options..." in the pause menu), its General part: the world's default game mode and the
 * player's own (both only while commands are allowed), whether commands are allowed, the difficulty with its lock, and
 * the game rules and restrictions (screens the port does not have). Nothing changes before Apply Changes, and locking
 * the difficulty asks first.
 */
export class WorldOptionsScreen extends OptionsSubScreen {
  private init0 = { diff: 2, lock: false, cmd: true, mode: 'survival' as Mode, def: 'survival' as Mode };
  private want = { ...this.init0 };
  private apply: Button | null = null; private captured = false;
  private modeButtons: [Button, string][] = [];
  private get hardcore(): boolean { return !!this.game.save_?.hardcore; }
  private refreshers: (() => void)[] = [];
  protected itemHeight = 24;
  addRows() {
    const g = this.game, s = g.save_; this.title = this.tr('options.worldOptions.title');
    if (!this.captured) {
      this.captured = true;
      this.init0 = { diff: g.difficulty, lock: g.difficultyLocked, cmd: g.cheats, mode: g.survival.mode as Mode, def: (s?.defaultMode ?? s?.mode ?? g.survival.mode) as Mode };
      this.want = { ...this.init0 };
    }
    this.modeButtons = []; this.refreshers = [];
    const header = '§l§n' + this.tr('options.worldOptions.general.title');
    this.addRow({ height: 20, widgets: [], draw: (gf, y) => gf.formatted(header, Math.floor(this.width / 2 - gf.formattedWidth(header) / 2), y + 6, 0xffffff) });
    // the two game modes (CycleButton over GameType.values() by their short names)
    const modeButton = (key: string, tip: string, get: () => Mode, set: (m: Mode) => void) => {
      const b = new Button(0, 0, 308, 20, '', () => { set(MODES[(MODES.indexOf(get()) + 1) % 4]); label(); this.changed(); });
      const label = () => { b.label = this.tr(key) + ': ' + this.tr('selectWorld.gameMode.' + get()); };
      label(); this.modeButtons.push([b, this.tr(tip)]); this.refreshers.push(label);
      this.addRow({ height: 24, widgets: [{ w: b, dx: -154 }] });
    };
    modeButton('options.worldOptions.game_mode', 'options.worldOptions.game_mode.tooltip', () => this.want.def, (m) => { this.want.def = m; });
    modeButton('options.worldOptions.personal_game_mode', 'options.worldOptions.personal_game_mode.tooltip', () => this.want.mode, (m) => { this.want.mode = m; });
    // Allow Cheats, and the difficulty (130 wide) with its lock beside it
    const cmd: Button = new Button(0, 0, 150, 20, '', () => { this.want.cmd = !this.want.cmd; cmdLabel(); this.changed(); });
    const cmdLabel = () => { cmd.label = this.tr('selectWorld.allowCommands') + ': ' + this.tr(this.want.cmd ? 'options.on' : 'options.off'); };
    cmdLabel(); cmd.tooltip = this.tr('options.worldOptions.allow_commands.tooltip');
    const diff: Button = new Button(0, 0, 130, 20, '', () => { this.want.diff = (this.want.diff + 1) % 4; diffLabel(); this.changed(); });
    const diffLabel = () => { diff.label = this.tr('options.difficulty') + ': ' + this.tr('options.difficulty.' + DIFFICULTY_NAMES[this.want.diff]); };
    diffLabel();
    const lock = new LockButton(() => { this.want.lock = !this.want.lock; lock.locked = this.want.lock; this.changed(); });
    lock.locked = this.want.lock || this.hardcore;
    // DifficultyButtons.updateDifficultyButtonsState: a world whose difficulty is locked keeps it, a hardcore world too
    if (g.difficultyLocked) { diff.active = false; lock.active = false; diff.tooltip = this.tr('options.worldOptions.difficulty.disabled.locked.tooltip'); }
    else if (this.hardcore) { diff.active = false; lock.active = false; diff.tooltip = this.tr('options.worldOptions.difficulty.disabled.hardcore.tooltip'); }
    // (createAllowCommandsButton: not in a hardcore world)
    if (this.hardcore) { cmd.active = false; cmd.tooltip = this.tr('options.worldOptions.allow_commands.disabled.tooltip'); }
    this.addRow({ height: 24, widgets: [{ w: cmd, dx: -154 }, { w: diff, dx: 4 }, { w: lock, dx: 134 }] });
    // Edit Game Rules... (createGameRulesButton: with commands allowed as the screen opened) and Restrictions...
    const rules = new Button(0, 0, 150, 20, this.tr('editGamerule.inGame.button'), () => {
      const values = ruleValues(g), initial = { ...values };
      this.ui.open(new GameRulesScreen(g, this, values, initial, (v) => {
        // ServerGamePacketListenerImpl.handleSetGameRule: the rules that changed
        if (v) { for (const k of Object.keys(initial)) if (v[k] !== initial[k]) setRule(g, k, v[k]); g.saveRules(); }
        this.ui.open(this);
      }));
    });
    // (updateButton: never in a hardcore world)
    rules.active = this.init0.cmd && !this.hardcore;
    if (this.hardcore) rules.tooltip = this.tr('editGamerule.inGame.disabled.hardcore.tooltip'); else if (!rules.active) rules.tooltip = this.tr('editGamerule.inGame.disabled.tooltip');
    const restr = new Button(0, 0, 150, 20, this.tr('restrictions_screen.button'), () => this.ui.open(new RestrictionsScreen(this.game, this)));
    this.addRow({ height: 24, widgets: [{ w: rules, dx: -154 }, { w: restr, dx: 4 }] });
    this.changed();
  }
  protected addFooter() {
    const cx = Math.floor(this.width / 2), y = this.height - 27;
    this.apply = this.add(new Button(cx - 154, y, 150, 20, this.tr('menu.multiplayerOptions.applyChanges'), () => this.applyPressed()));
    this.add(new Button(cx + 4, y, 150, 20, this.tr('gui.cancel'), () => this.onEscape()));
    this.changed();
  }
  /** updateApplyChangesActiveState, and the game mode buttons go with Allow Cheats (updatePermissionDependentButtons) */
  private changed() {
    const w = this.want, i = this.init0;
    if (!w.cmd) { w.def = i.def; w.mode = i.def; }
    // (updateButton: a hardcore world's game modes stay as they are)
    for (const [b, tip] of this.modeButtons) { b.active = w.cmd && !this.hardcore; b.tooltip = this.hardcore ? this.tr('options.worldOptions.game_mode.disabled.tooltip') : w.cmd ? tip : this.tr('options.worldOptions.game_mode.disabled.operator.tooltip'); }
    for (const r of this.refreshers) r();
    if (this.apply) this.apply.active = w.diff !== i.diff || w.lock !== i.lock || w.cmd !== i.cmd || w.mode !== i.mode || w.def !== i.def;
  }
  private applyPressed() {
    const g = this.game, w = this.want, i = this.init0;
    const doApply = () => {
      if (w.diff !== i.diff) g.setDifficulty(w.diff);
      if (w.lock !== i.lock && w.lock) g.lockDifficulty();
      if (g.save_) {
        if (w.cmd !== i.cmd) g.save_.commands = w.cmd;
        if (w.def !== i.def) g.save_.defaultMode = w.def;
        g.saves.persist();
      }
      if (w.mode !== i.mode) g.setGameMode(w.mode, true);
      this.ui.open(this.parent);
    };
    // locking asks first, with the difficulty it will be held at
    if (w.lock !== i.lock) this.ui.open(new LockDifficultyScreen(g, this, this.tr('options.difficulty.' + DIFFICULTY_NAMES[w.diff]), doApply));
    else doApply();
  }
  onEscape() { this.ui.open(this.parent); }
}
/** the PopupScreen of WorldOptionsScreen that asks before the difficulty is locked for ever */
class LockDifficultyScreen extends Screen {
  constructor(private game: Game, private parent: Screen, private diffName: string, private yes: () => void) { super(); this.backdrop = 'world'; }
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  init() {
    const cx = Math.floor(this.width / 2), y = Math.floor(this.height / 2) + 30;
    this.add(new Button(cx - 154, y, 150, 20, this.tr('gui.yes'), () => this.yes()));
    this.add(new Button(cx + 4, y, 150, 20, this.tr('gui.no'), () => this.ui.open(this.parent)));
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g);
    const cx = Math.floor(this.width / 2), lines = g.wrap(this.tr('difficulty.lock.question', this.diffName), 300);
    let y = Math.floor(this.height / 2) - 20 - lines.length * 9;
    g.centered(this.tr('difficulty.lock.title'), cx, y - 16, 0xffffff);
    for (const l of lines) { g.centered(l, cx, y, 0xffffff); y += 9; }
    for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
  }
  onEscape() { this.ui.open(this.parent); }
}

/** OptionsSubScreen helpers shared by the chat and accessibility settings: Options.percentValueLabel and its kin */
function labels(s: OptionsSubScreen & { tr(key: string, ...a: (string | number)[]): string }) {
  const percent = (caption: string, v: number) => s.tr('options.percent_value', caption, Math.trunc(v * 100));
  const off = (caption: string) => s.tr('options.generic_value', caption, s.tr('options.off'));
  return { percent, off, percentOrOff: (caption: string, v: number) => (v === 0 ? off(caption) : percent(caption, v)), pixels: (caption: string, v: number) => s.tr('options.pixel_value', caption, v) };
}
/** the narrator option's button: the status, or that there is no narrator; a change is said and shown in a toast */
function narratorButton(game: Game, tr: (key: string) => string, cycle: (caption: string, value: () => string, press: () => void) => Button): Button {
  const o = game.options, b = cycle(tr('options.narrator'), () => tr(game.narrator.active ? 'options.narrator.' + o.narrator : 'options.narrator.notavailable'), () => { o.narrator = NARRATOR_STATUS[(NARRATOR_STATUS.indexOf(o.narrator) + 1) % 4]; o.save(); game.narrator.updateStatus(); });
  // OptionsSubScreen.addContents: no narrator, no button
  b.active = game.narrator.active;
  return b;
}

/**
 * ChatOptionsScreen: who may be heard (Shown, Commands Only, Hidden), the chat's colours and links, its text opacity,
 * background, size, line spacing, delay, width and heights, the narrator, command suggestions and the rest
 */
export class ChatOptionsScreen extends OptionsSubScreen {
  tr(key: string, ...a: (string | number)[]) { return super.tr(key, ...a); }
  addRows() {
    const g = this.game, o = g.options, L = labels(this); this.title = this.tr('options.chat.title');
    const rescale = () => { g.chatHud.rescale(); o.save(); };
    const unit = (caption: string, get: () => number, set: (v: number) => void, text: (v: number) => string) => new Slider(0, 0, 150, 20, get(), text, (v) => { set(v); rescale(); });
    const vis = ['full', 'system', 'hidden'];
    const visibility = this.cycle(this.tr('options.chat.visibility'), () => this.tr('options.chat.visibility.' + o.chatVisibility), () => { o.chatVisibility = vis[(vis.indexOf(o.chatVisibility) + 1) % 3]; rescale(); });
    this.small(visibility, this.onOff('options.chat.color', () => o.chatColors, (v) => { o.chatColors = v; }));
    this.small(this.onOff('options.chat.links', () => o.chatLinks, (v) => { o.chatLinks = v; }), this.onOff('options.chat.links.prompt', () => o.chatLinksPrompt, (v) => { o.chatLinksPrompt = v; }));
    const opacity = this.tr('options.chat.opacity'), bg = this.tr('options.accessibility.text_background_opacity');
    this.small(unit(opacity, () => o.chatOpacity, (v) => { o.chatOpacity = v; }, (v) => L.percent(opacity, v * 0.9 + 0.1)), unit(bg, () => o.textBackgroundOpacity, (v) => { o.textBackgroundOpacity = v; }, (v) => L.percent(bg, v)));
    const size = this.tr('options.chat.scale'), spacing = this.tr('options.chat.line_spacing');
    this.small(unit(size, () => o.chatScale, (v) => { o.chatScale = v; }, (v) => L.percentOrOff(size, v)), unit(spacing, () => o.chatLineSpacing, (v) => { o.chatLineSpacing = v; }, (v) => L.percent(spacing, v)));
    // the delay in tenths of a second (IntRange 0..60)
    const tenths = intRange(0, 60), delayText = (v: number) => { const d = tenths.from(v) / 10; return d <= 0 ? this.tr('options.chat.delay_none') : this.tr('options.chat.delay', d.toFixed(1)); };
    const delay = new Slider(0, 0, 150, 20, tenths.to(Math.round(o.chatDelay * 10)), delayText, (v) => { const d = tenths.from(v) / 10; if (d === 0 && o.chatDelay > 0) g.chatHud.flushQueue(); o.chatDelay = d; o.save(); });
    const width = this.tr('options.chat.width');
    this.small(delay, unit(width, () => o.chatWidth, (v) => { o.chatWidth = v; }, (v) => L.pixels(width, chatWidth(v))));
    const focused = this.tr('options.chat.height.focused'), unfocused = this.tr('options.chat.height.unfocused');
    this.small(unit(focused, () => o.chatHeightFocused, (v) => { o.chatHeightFocused = v; }, (v) => L.pixels(focused, chatHeight(v))), unit(unfocused, () => o.chatHeightUnfocused, (v) => { o.chatHeightUnfocused = v; }, (v) => L.pixels(unfocused, chatHeight(v))));
    this.small(narratorButton(g, (k) => this.tr(k), (c, v, p) => this.cycle(c, v, p)), this.onOff('options.autoSuggestCommands', () => o.autoSuggestions, (v) => { o.autoSuggestions = v; }));
    this.small(this.onOff('options.hideMatchedNames', () => o.hideMatchedNames, (v) => { o.hideMatchedNames = v; }, 'options.hideMatchedNames.tooltip'), this.onOff('options.reducedDebugInfo', () => o.reducedDebugInfo, (v) => { o.reducedDebugInfo = v; }));
    this.small(this.onOff('options.onlyShowSecureChat', () => o.onlyShowSecureChat, (v) => { o.onlyShowSecureChat = v; }, 'options.onlyShowSecureChat.tooltip'), this.onOff('options.chat.drafts', () => o.saveChatDrafts, (v) => { o.saveChatDrafts = v; }, 'options.chat.drafts.tooltip'));
  }
}

/**
 * AccessibilityOptionsScreen: the narrator beside a way to the controls, then closed captions, high contrast (there is no
 * such resource pack here), the blur behind menus, the text background and the chat's look, how long notifications stay,
 * view bobbing, the strength of distortion, field of view effects, darkness and the tilt when hurt, the glint, sky
 * flashes, the monochrome logo, the panorama's speed, splash texts, the narrator hotkey, minecart rotation (only with the
 * experiment the port does not have) and high contrast block outlines. Its footer has the Accessibility Guide.
 */
export class AccessibilityOptionsScreen extends OptionsSubScreen {
  tr(key: string, ...a: (string | number)[]) { return super.tr(key, ...a); }
  addRows() {
    const g = this.game, o = g.options, L = labels(this); this.title = this.tr('options.accessibility.title');
    const save = () => { o.save(); g.applyOptions(); };
    const unit = (key: string, get: () => number, set: (v: number) => void, text: (caption: string, v: number) => string, tip: string | null = null, square = false) => {
      // UnitDouble, or its square (the field of view and darkness effects grow with the square of the handle's place)
      const caption = this.tr(key), s = new Slider(0, 0, 150, 20, square ? Math.sqrt(get()) : get(), (v) => text(caption, square ? v * v : v), (v) => { set(square ? v * v : v); save(); });
      if (tip) s.tooltip = this.tr(tip);
      return s;
    };
    const controls = new Button(0, 0, 150, 20, this.tr('options.controls'), () => this.ui.open(new ControlsScreen(g, this)));
    this.small(narratorButton(g, (k) => this.tr(k), (c, v, p) => this.cycle(c, v, p)), controls);
    const list: Widget[] = [];
    list.push(this.onOff('options.showSubtitles', () => o.showSubtitles, (v) => { o.showSubtitles = v; }, 'options.showSubtitles.tooltip'));
    // the High Contrast resource pack put in use or taken out (the resources then loaded again); not there to choose without it
    const contrast = this.onOff('options.accessibility.high_contrast', () => o.highContrast, (v) => {
      o.highContrast = v; const rp = g.resourcePacks, on = rp.enabled.includes('high_contrast');
      if ((!on && v && rp.addPack('high_contrast')) || (on && !v && rp.removePack('high_contrast'))) { if (o.updateResourcePacks(rp)) void g.reloadResourcePacks(); }
    }, 'options.accessibility.high_contrast.tooltip');
    if (!g.resourcePacks.ids().includes('high_contrast')) { contrast.active = false; contrast.tooltip = this.tr('options.accessibility.high_contrast.error.tooltip'); }
    list.push(contrast);
    const blur = intRange(0, 10), blurCaption = this.tr('options.accessibility.menu_background_blurriness');
    const blurSlider = new Slider(0, 0, 150, 20, blur.to(o.menuBackgroundBlurriness), (v) => { const n = blur.from(v); return n === 0 ? L.off(blurCaption) : this.tr('options.generic_value', blurCaption, n); }, (v) => { o.menuBackgroundBlurriness = blur.from(v); save(); });
    blurSlider.tooltip = this.tr('options.accessibility.menu_background_blurriness.tooltip'); list.push(blurSlider);
    list.push(unit('options.accessibility.text_background_opacity', () => o.textBackgroundOpacity, (v) => { o.textBackgroundOpacity = v; g.chatHud.rescale(); }, L.percent));
    list.push(this.cycle(this.tr('options.accessibility.text_background'), () => this.tr(o.backgroundForChatOnly ? 'options.accessibility.text_background.chat' : 'options.accessibility.text_background.everywhere'), () => { o.backgroundForChatOnly = !o.backgroundForChatOnly; o.save(); }));
    list.push(unit('options.chat.opacity', () => o.chatOpacity, (v) => { o.chatOpacity = v; g.chatHud.rescale(); }, (c, v) => L.percent(c, v * 0.9 + 0.1)));
    list.push(unit('options.chat.line_spacing', () => o.chatLineSpacing, (v) => { o.chatLineSpacing = v; g.chatHud.rescale(); }, L.percent));
    const tenths = intRange(0, 60), delayText = (v: number) => { const d = tenths.from(v) / 10; return d <= 0 ? this.tr('options.chat.delay_none') : this.tr('options.chat.delay', d.toFixed(1)); };
    list.push(new Slider(0, 0, 150, 20, tenths.to(Math.round(o.chatDelay * 10)), delayText, (v) => { const d = tenths.from(v) / 10; if (d === 0 && o.chatDelay > 0) g.chatHud.flushQueue(); o.chatDelay = d; o.save(); }));
    // the notification time in tenths (IntRange 5..100), as a multiplier
    const times = intRange(5, 100), timeCaption = this.tr('options.notifications.display_time');
    const time = new Slider(0, 0, 150, 20, times.to(Math.round(o.notificationDisplayTime * 10)), (v) => this.tr('options.generic_value', timeCaption, this.tr('options.multiplier', String(times.from(v) / 10))), (v) => { o.notificationDisplayTime = times.from(v) / 10; o.save(); });
    time.tooltip = this.tr('options.notifications.display_time.tooltip'); list.push(time);
    list.push(this.onOff('options.viewBobbing', () => o.viewBobbing, (v) => { o.viewBobbing = v; }));
    list.push(unit('options.screenEffectScale', () => o.screenEffectScale, (v) => { o.screenEffectScale = v; }, L.percentOrOff, 'options.screenEffectScale.tooltip'));
    list.push(unit('options.fovEffectScale', () => o.fovEffectScale, (v) => { o.fovEffectScale = v; }, L.percentOrOff, 'options.fovEffectScale.tooltip', true));
    list.push(unit('options.darknessEffectScale', () => o.darknessEffectScale, (v) => { o.darknessEffectScale = v; }, L.percentOrOff, 'options.darknessEffectScale.tooltip', true));
    list.push(unit('options.damageTiltStrength', () => o.damageTiltStrength, (v) => { o.damageTiltStrength = v; }, L.percentOrOff, 'options.damageTiltStrength.tooltip'));
    list.push(unit('options.glintSpeed', () => o.glintSpeed, (v) => { o.glintSpeed = v; }, L.percentOrOff, 'options.glintSpeed.tooltip'));
    list.push(unit('options.glintStrength', () => o.glintStrength, (v) => { o.glintStrength = v; }, L.percentOrOff, 'options.glintStrength.tooltip'));
    list.push(this.onOff('options.hideLightningFlashes', () => o.hideLightningFlash, (v) => { o.hideLightningFlash = v; }, 'options.hideLightningFlashes.tooltip'));
    list.push(this.onOff('options.darkMojangStudiosBackgroundColor', () => o.darkMojangStudiosBackground, (v) => { o.darkMojangStudiosBackground = v; }, 'options.darkMojangStudiosBackgroundColor.tooltip'));
    list.push(unit('options.accessibility.panorama_speed', () => o.panoramaSpeed, (v) => { o.panoramaSpeed = v; }, L.percent));
    list.push(this.onOff('options.hideSplashTexts', () => o.hideSplashTexts, (v) => { o.hideSplashTexts = v; }, 'options.hideSplashTexts.tooltip'));
    list.push(this.onOff('options.accessibility.narrator_hotkey', () => o.narratorHotkey, (v) => { o.narratorHotkey = v; }, ON_MAC ? 'options.accessibility.narrator_hotkey.mac.tooltip' : 'options.accessibility.narrator_hotkey.tooltip'));
    // (only in worlds with the Minecart Improvements experiment)
    // (isMinecartOptionEnabled: in a world with the minecart improvements)
    const cart = this.onOff('options.rotateWithMinecart', () => o.rotateWithMinecart, (v) => { o.rotateWithMinecart = v; }, 'options.rotateWithMinecart.tooltip'); cart.active = this.game.mode === 'play' && this.game.datapacks.features.includes('minecraft:minecart_improvements'); list.push(cart);
    list.push(this.onOff('options.accessibility.high_contrast_block_outline', () => o.highContrastBlockOutline, (v) => { o.highContrastBlockOutline = v; }, 'options.accessibility.high_contrast_block_outline.tooltip'));
    for (let i = 0; i < list.length; i += 2) this.small(list[i], list[i + 1] ?? null);
  }
  /** the Accessibility Guide (a link, asked about first) beside Done */
  protected addFooter() {
    const cx = Math.floor(this.width / 2), y = this.height - 27;
    this.add(new Button(cx - 154, y, 150, 20, this.tr('options.accessibility.link'), () => this.ui.open(new ConfirmLinkScreen(this.game, this, 'https://aka.ms/MinecraftJavaAccessibility'))));
    this.add(new Button(cx + 4, y, 150, 20, this.tr('gui.done'), () => this.onEscape()));
  }
}

/** SkinCustomizationScreen: each part of the skin's outer layer (and the cape) on or off, and the main hand */
export class SkinCustomizationScreen extends OptionsSubScreen {
  addRows() {
    const o = this.game.options; this.title = this.tr('options.skinCustomisation.title');
    const parts = ['cape', 'jacket', 'left_sleeve', 'right_sleeve', 'left_pants_leg', 'right_pants_leg', 'hat'];
    const list: Widget[] = parts.map((p) => this.onOff('options.modelPart.' + p, () => o.modelParts[p] !== false, (v) => { o.modelParts = { ...o.modelParts, [p]: v }; }));
    list.push(this.cycle(this.tr('options.mainHand'), () => this.tr('options.mainHand.' + o.mainHand), () => { o.mainHand = o.mainHand === 'right' ? 'left' : 'right'; o.save(); }));
    for (let i = 0; i < list.length; i += 2) this.small(list[i], list[i + 1] ?? null);
  }
}

/** RestrictionsScreen: what the chat may not do and why, with the way to the settings that change it */
export class RestrictionsScreen extends Screen {
  constructor(private game: Game, private parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  private blocks: { lines: string[]; y: number }[] = [];
  init() {
    const a = this.game.chatHud.abilities(), g = this.ui.g, cx = Math.floor(this.width / 2);
    const items: ({ text: string[] } | { button: Button })[] = [];
    if (a.restriction) {
      items.push({ text: g.wrap('§c§l' + this.tr(a.restriction), 250 - 8) });
      items.push({ button: new Button(0, 0, 200, 20, this.tr('chat_restriction.chat_disabled_by_options.action'), () => this.ui.open(new ChatOptionsScreen(this.game, this.parent))) });
    }
    const perm = (ok: boolean, id: string) => (ok ? '§a' : '§c') + this.tr('restrictions_screen.permission.' + id + (ok ? '.allowed' : '.denied'));
    const perms = [perm(a.sendMessages, 'send_messages'), perm(a.sendCommands, 'send_commands'), perm(a.receiveSystem, 'receive_system_messages'), perm(a.receivePlayer, 'receive_player_messages')];
    // (a spacer of ten between the restrictions and what is allowed)
    const lines = perms.flatMap((p) => g.wrap(p, 250 - 8));
    items.push({ text: lines });
    // the body (text blocks with a padding of four) centred in the contents between header and footer
    const height = items.reduce((h, it) => h + ('text' in it ? it.text.length * 9 + 8 : 20), 0) + (a.restriction ? 10 : 0);
    let y = 33 + Math.max(0, Math.floor((this.height - 66 - height) / 2));
    this.blocks = [];
    items.forEach((it, i) => {
      if ('text' in it) { this.blocks.push({ lines: it.text, y: y + 4 }); y += it.text.length * 9 + 8; }
      else { it.button.x = cx - 100; it.button.y = y; this.add(it.button); y += 20; }
      if (a.restriction && i === 1) y += 10;
    });
    this.add(new Button(cx - 100, this.height - 27, 200, 20, this.tr('gui.done'), () => this.onEscape()));
  }
  renderContent(g: Gfx) {
    g.centered(this.tr('restrictions_screen.title'), this.width / 2, 12, 0xffffff);
    for (const b of this.blocks) b.lines.forEach((l, i) => g.centeredFormatted(l, this.width / 2, b.y + i * 9, 0xffffff));
  }
  onEscape() { this.ui.open(this.parent); }
}

/** FontOptionsScreen: Force Unicode Font and Japanese Glyph Variants */
export class FontOptionsScreen extends OptionsSubScreen {
  addRows() {
    const o = this.game.options; this.title = this.tr('options.font.title');
    this.small(this.onOff('options.forceUnicodeFont', () => o.forceUnicodeFont, (v) => { o.forceUnicodeFont = v; }),
      this.onOff('options.japaneseGlyphVariants', () => o.japaneseGlyphVariants, (v) => { o.japaneseGlyphVariants = v; }, 'options.japaneseGlyphVariants.tooltip'));
  }
}

/**
 * ConfirmLinkScreen for a trusted link: open it, copy it, or go back. PrivacyConfirmLinkScreen (`privacy`): a warning in
 * yellow over what the link is for, and the link under it
 */
export class ConfirmLinkScreen extends Screen {
  constructor(private game: Game, private parent: Screen | null, private url: string, private privacy = false) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(key: string) { return this.game.uiAssets.tr(key); }
  private top = 0; private titleLines: string[] = []; private message: string[] = []; private extra: string[] = [];
  init() {
    // (ConfirmScreen: a column spaced by eight, centred on the screen: the title, the message (MultiLineTextWidget: as wide
    // as the screen less fifty, fifteen rows at most), what the screen adds, then the buttons sixteen lower, four apart)
    const g = this.ui.g, W = this.width - 50;
    if (this.privacy) { this.titleLines = g.wrap(this.tr('gui.privacy_link.title'), W).slice(0, 4); this.message = g.wrap(this.tr('gui.privacy_link.message'), W).slice(0, 15); this.extra = [this.url]; }
    else { this.titleLines = [this.tr('chat.link.confirmTrusted')]; this.message = g.wrap(this.url, W).slice(0, 15); this.extra = []; }
    const height = this.titleLines.length * 9 + 8 + this.message.length * 9 + 8 + this.extra.length * 17 + 16 + 20;
    this.top = Math.floor((this.height - height) / 2);
    const y = this.top + height - 20, cx = Math.floor(this.width / 2);
    this.add(new Button(cx - 154, y, 100, 20, this.tr('chat.link.open'), () => { window.open(this.url, '_blank', 'noopener'); this.ui.open(this.parent); }));
    this.add(new Button(cx - 50, y, 100, 20, this.tr('chat.copy'), () => { void navigator.clipboard?.writeText(this.url).catch(() => {}); this.ui.open(this.parent); }));
    this.add(new Button(cx + 54, y, 100, 20, this.tr('gui.cancel'), () => this.ui.open(this.parent)));
  }
  renderContent(g: Gfx) {
    const cx = this.width / 2;
    let y = this.top;
    // (the privacy screen's title: yellow and underlined, -256)
    for (const l of this.titleLines) { if (this.privacy) { if (l) g.centeredFormatted('\u00a7n' + l, cx, y, 0xffff00); } else g.centered(l, cx, y, 0xffffff); y += 9; }
    y += 8;
    for (const l of this.message) { g.centered(l, cx, y, 0xffffff); y += 9; }
    y += 8;
    for (const l of this.extra) { g.centered(l, cx, y, 0xffffff); y += 17; }
  }
  onEscape() { this.ui.open(this.parent); }
}

/**
 * OnlineOptionsScreen: the friends list and what goes with it (Microsoft's, which needs an account signed in: off here, as
 * in offline mode, its buttons inactive), the link to the Xbox settings, the server listings and the Realms news
 */
export class OnlineOptionsScreen extends OptionsSubScreen {
  addRows() {
    const g = this.game, o = g.options; this.title = this.tr('options.online.title');
    this.header(this.tr('options.online.friends.header'));
    // (PlayerSocialManager.isFriendListEnabled: false; the friends list itself waits for an account that is not offline)
    const friends = this.onOff('options.friendsList', () => false, () => {});
    const requests = this.onOff('options.allowFriendRequests', () => false, () => {}, 'options.allowFriendRequests.tooltip');
    friends.active = requests.active = false;
    this.small(friends, requests);
    const notify = this.onOff('options.inGameNotification', () => o.inGameNotification, (v) => { o.inGameNotification = v; }, 'options.inGameNotification.tooltip');
    const values = ['none', 'limited', 'all'];
    const presence: Button = this.cycle(this.tr('options.sharePresence'), () => this.tr('options.sharePresence.' + o.sharePresence), () => {
      o.sharePresence = values[(values.indexOf(o.sharePresence) + 1) % values.length]; presence.tooltip = this.tr('options.sharePresence.' + o.sharePresence + '.tooltip'); g.applyOptions();
    });
    presence.tooltip = this.tr('options.sharePresence.' + o.sharePresence + '.tooltip');
    notify.active = presence.active = false;
    this.small(notify, presence);
    // CommonLinks.PRIVACY_AND_ONLINE_SETTINGS through PrivacyConfirmLinkScreen
    this.big(new Button(0, 0, 310, 20, this.tr('options.online.xboxSettings'), () => this.ui.open(new ConfirmLinkScreen(g, this, 'https://aka.ms/MinecraftJavaXboxPrivacyAndSafety', true))));
    this.header(this.tr('options.online.servers.header'));
    const listing = this.onOff('options.allowServerListing', () => o.allowServerListing, (v) => { o.allowServerListing = v; }, 'options.allowServerListing.tooltip'); listing.w = 310;
    this.big(listing);
    this.header(this.tr('options.online.realms.header'));
    const realms = this.onOff('options.realmsNotifications.button', () => o.realmsNotifications, (v) => { o.realmsNotifications = v; }, 'options.realmsNotifications.tooltip'); realms.w = 310;
    this.big(realms);
  }
}

// ---------------- AbstractGameRulesScreen with InWorldGameRulesScreen and WorldCreationGameRulesScreen: the game rules by
// category, each a switch or a number box, with a search box over them; hovering a rule shows its id, what it does and its
// default.
type RuleRow = Row & { tip?: string[] };
export class GameRulesScreen extends OptionsSubScreen {
  protected itemHeight = 24;
  private search: TextField | null = null; private filter = ''; private rebuild = false; private done: Button | null = null;
  /** what is typed in the number boxes that is no valid value (Done waits for them) */
  private invalid = new Map<string, string>();
  /**
   * `values` are edited in place; `initial` (in a world) are the values the screen started from, to see what changed.
   * `exit` gets the values on Done, or null when the changes are thrown away.
   */
  constructor(game: Game, parent: Screen | null, private values: Record<string, RuleValue>, private initial: Record<string, RuleValue> | null, private exit: (values: Record<string, RuleValue> | null) => void) {
    super(game, parent);
  }
  /** HeaderAndFooterLayout(12 + 9 + 15, 33): the title and the search box above the list */
  protected get top() { return 12 + 9 + 15; }
  protected get titleY() { return 4; }
  protected get rowWidth() { return 220; }
  init() {
    this.title = this.tr('editGamerule.title');
    // (the search box is kept from one layout to the next, with its text and cursor)
    if (!this.search) {
      this.search = new TextField(0, 0, 200, 15, (v) => { if (v !== this.filter) { this.filter = v; this.scroll = 0; this.rebuild = true; } });
      this.search.hint = '§7§o' + this.tr('gui.game_rule.search'); this.search.maxLength = 32; this.search.setFocused(true);
    }
    this.search.x = Math.floor(this.width / 2) - 100; this.search.y = 17;
    super.init();
    this.add(this.search);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    // RuleList.populateChildren again after the search changed
    if (this.rebuild) { this.rebuild = false; this.widgets = []; this.init(); }
    super.render(g, mx, my, now);
  }
  addRows() {
    const tr = this.tr.bind(this), f = this.filter.toLowerCase(), lang = this.game.uiAssets.lang;
    // RuleList.populateChildren: the rules that match the search (in their id, name, category or description), by category
    // and then by name
    const byCat = new Map<string, GameRuleDef[]>();
    // (the rules of the world: those its feature flags allow, as the values given hold them)
    for (const r of GAME_RULES.filter((q) => q.id in this.values)) {
      const desc = lang['gamerule.minecraft.' + r.id + '.description'];
      const texts = [r.id, tr('gamerule.minecraft.' + r.id), tr('gamerule.category.minecraft.' + r.category)]; if (desc !== undefined) texts.push(desc);
      if (!texts.some((t) => t.toLowerCase().includes(f))) continue;
      if (!byCat.has(r.category)) byCat.set(r.category, []);
      byCat.get(r.category)!.push(r);
    }
    for (const cat of RULE_CATEGORIES) {
      const rules = byCat.get(cat); if (!rules) continue;
      // CategoryRuleEntry: the category's name, bold, yellow and underlined, in the middle of the row
      const label = '§e§l§n' + tr('gamerule.category.minecraft.' + cat);
      this.addRow({ height: 24, widgets: [], draw: (gf, y) => { const w = gf.formattedWidth(label) + 8; gf.formatted(label, Math.floor(this.width / 2) - Math.trunc(w / 2) + 4, y + 8, 0xffffff); } });
      rules.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const r of rules) this.addRule(r);
    }
  }
  /** BooleanRuleEntry and IntegerRuleEntry: the name (in at most two lines of 170) and the switch or box at the right */
  private addRule(r: GameRuleDef) {
    const tr = this.tr.bind(this), g = this.ui.g, name = tr('gamerule.minecraft.' + r.id), lines = g.wrap(name, 170);
    const desc = this.game.uiAssets.lang['gamerule.minecraft.' + r.id + '.description'];
    const tip = ['§e' + r.id, ...(desc !== undefined ? g.wrap(desc, 150) : []), '§7' + tr('editGamerule.default', serializeRule(r.def))];
    let w: Button | TextField;
    if (typeof r.def === 'boolean') {
      // CycleButton.onOffBuilder with only the value shown
      const b: Button = new Button(0, 0, 44, 20, '', () => { this.values[r.id] = !this.values[r.id]; b.label = tr(this.values[r.id] ? 'options.on' : 'options.off'); });
      b.label = tr(this.values[r.id] ? 'options.on' : 'options.off');
      w = b;
    } else {
      // an EditBox: red while what is typed is no valid value
      const t: TextField = new TextField(0, 0, 44, 20, (v) => {
        const p = parseRule(r, v, tr);
        if (p.value !== undefined) { t.textColor = 0xe0e0e0; this.invalid.delete(r.id); this.values[r.id] = p.value; }
        else { t.textColor = 0xff0000; this.invalid.set(r.id, v); }
        this.updateDone();
      });
      t.maxLength = 32; t.setValue(this.invalid.get(r.id) ?? serializeRule(this.values[r.id]));
      w = t;
    }
    const row: RuleRow = {
      height: 24, widgets: [{ w, dx: 63 }], tip,
      draw: (gf, y) => {
        const x = Math.floor(this.width / 2) - 108, cy = y + 2;
        if (lines.length === 1) gf.text(lines[0], x, cy + 5, 0xffffff);
        else { gf.text(lines[0], x, cy, 0xffffff); gf.text(lines[1], x, cy + 10, 0xffffff); }
      },
    };
    this.addRow(row);
  }
  protected addFooter() {
    const cx = Math.floor(this.width / 2), y = this.height - 27;
    this.done = this.add(new Button(cx - 154, y, 150, 20, this.tr('gui.done'), () => this.onDone()));
    this.add(new Button(cx + 4, y, 150, 20, this.tr('gui.cancel'), () => this.onEscape()));
    this.updateDone();
  }
  private updateDone() { if (this.done) this.done.active = this.invalid.size === 0; }
  /** RuleList: the tooltip of the rule whose row is under the pointer */
  renderOver(g: Gfx, mx: number, my: number) {
    if (my < this.top || my >= this.bottom) return;
    const left = Math.floor(this.width / 2) - 110; if (mx < left || mx >= left + 220) return;
    let y = this.top + 2 - Math.trunc(this.scroll);
    for (const r of this.rows as RuleRow[]) {
      if (r.tip && my >= y && my < y + r.height) { g.tooltip(r.tip, mx, my); return; }
      y += r.height;
    }
  }
  private changed(): boolean { const i = this.initial; return !!i && Object.keys(i).some((k) => i[k] !== this.values[k]); }
  private onDone() { if (!this.invalid.size) this.exit(this.values); }
  /** AbstractGameRulesScreen.onClose: in a world, changes made are only thrown away after asking */
  onEscape() {
    if (!this.changed()) { this.exit(null); return; }
    this.ui.open(new YesNoScreen(this.game, this.tr('editGamerule.inGame.discardChanges.title'), this.tr('editGamerule.inGame.discardChanges.message'), (yes) => { if (yes) this.exit(null); else this.ui.open(this); }));
  }
  onClose() {}
}
