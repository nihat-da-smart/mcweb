// DialogScreen and its kinds (SimpleDialogScreen, MultiButtonDialogScreen, DialogListDialogScreen, ServerLinksDialogScreen),
// DialogControlSet, the input and body handlers, WaitingForResponseScreen and the warning screen: a dialog's title with the
// warning button beside it, its body (messages and items) and inputs in a column that scrolls, and its buttons, along the
// bottom or in columns in the body. A button does its action, then the dialog closes, stays, or waits for an answer.
import { Screen, Button, Slider, TextField, LEFT, uiSound, type Widget } from './ui';
import { MultiLineEditBox } from './book';
import { splitStyled } from './hover';
import { clickAtX, type ClickAction } from './click';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import type { Dialog, DialogAction, DialogButton, DialogInput } from '../game/dialogs';
import { renderText } from '../game/cmd/text';
import type { ItemStack } from '../game/items';
import { javaFloat } from '../game/cmd/javanum';

const inside = (w: { x: number; y: number; w: number; h: number }, mx: number, my: number) => mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h;
/** HeaderAndFooterLayout.DEFAULT_HEADER_AND_FOOTER_HEIGHT */
const BAR = 33;

/** Checkbox: a box that ticks, and its label */
class Checkbox implements Widget {
  visible = true; active = true; focused = false; w: number; h = 17;
  constructor(private g: Gfx, public x: number, public y: number, private label: string, public selected: boolean) { this.w = 17 + 4 + g.formattedWidth(label); }
  render(g: Gfx, mx: number, my: number) {
    const hov = inside(this, mx, my) || this.focused;
    g.sprite(this.selected ? (hov ? 'widget/checkbox_selected_highlighted' : 'widget/checkbox_selected') : hov ? 'widget/checkbox_highlighted' : 'widget/checkbox', this.x, this.y, 17, 17);
    g.formatted(this.label, this.x + 17 + 4, this.y + Math.floor((17 - 9) / 2) + 1, 0xe0e0e0);
    if (inside(this, mx, my)) g.requestCursor('pointer');
  }
  mouseDown(mx: number, my: number, button: number) { if (button === LEFT && inside(this, mx, my)) { uiSound.click(); this.selected = !this.selected; return true; } return false; }
  keyDown(e: KeyboardEvent) { if (this.focused && (e.code === 'Enter' || e.code === 'Space')) { uiSound.click(); this.selected = !this.selected; return true; } return false; }
}
/** CycleButton: "label: value" (or the value alone), on to the next value with a click, back with shift */
class CycleButton extends Button {
  constructor(x: number, y: number, w: number, private name: string | null, private values: string[], public index: number, private shift: () => boolean) {
    super(x, y, w, 20, '', () => { this.index = (this.index + (this.shift() ? this.values.length - 1 : 1)) % this.values.length; this.update(); });
    this.update();
  }
  private update() { const v = this.values[this.index] ?? ''; this.label = this.name !== null ? this.name + ': ' + v : v; }
}
/** a part of the column: where it is, its widgets, and what it draws itself */
interface Part { w: number; h: number; widgets: Widget[]; place(x: number, y: number): void; draw?(g: Gfx, mx: number, my: number): void; click?(g: Gfx, mx: number, my: number): ClickAction | null; tip?(mx: number, my: number): string[] | null }

export class DialogScreen extends Screen {
  private values = new Map<string, { text: () => string; tag: () => unknown }>();
  private parts: Part[] = []; private footer: Widget[] = []; private scroll = 0; private contentH = 0; private titleText = '';
  private warning!: Button; private footerH = BAR;
  constructor(private game: Game, public previous: Screen | null, readonly dialog: Dialog) {
    super(); this.pauses = dialog.pause; this.backdrop = game.mode === 'play' ? 'world' : 'panorama';
  }
  private text(v: unknown): string { const a = this.game.uiAssets; return renderText(v, { source: null, tr: a.tr.bind(a) }); }
  narrationTitle() { return this.titleText.replace(/§#[0-9a-fA-F]{6}|§./g, ''); }
  init() {
    const g = this.ui.g, d = this.dialog;
    this.widgets = []; this.parts = []; this.footer = []; this.values.clear();
    this.titleText = this.text(d.title);
    // the warning button beside the title (DialogScreen.WarningScreen)
    this.warning = new WarningButton(this.game, this);
    // the body: messages and items, then the inputs, then (a list dialog) its buttons in columns
    for (const b of d.body) this.parts.push(b.kind === 'message' ? this.message(g, b.contents, b.width) : this.item(g, b));
    for (const i of d.inputs) this.parts.push(this.input(g, i));
    if (d.type === 'multi_action' || d.type === 'dialog_list' || d.type === 'server_links') this.parts.push(this.columns(d.list.map((b) => this.button(b)), d.columns));
    // the footer: the main buttons eight apart, or the exit button, or nothing (five high)
    const foot = d.type === 'notice' || d.type === 'confirmation' ? d.main.map((b) => this.button(b)) : d.exit ? [this.button(d.exit)] : [];
    this.footerH = foot.length ? BAR : 5;
    const fw = foot.reduce((s, b) => s + b.w, 0) + 8 * Math.max(0, foot.length - 1);
    let fx = Math.floor((this.width - fw) / 2);
    for (const b of foot) { b.x = fx; b.y = this.height - this.footerH + Math.floor((this.footerH - 20) / 2); fx += b.w + 8; this.footer.push(b); }
    this.contentH = this.parts.reduce((s, p) => s + p.h, 0) + 10 * Math.max(0, this.parts.length - 1);
    for (const p of this.parts) this.widgets.push(...p.widgets);
    this.widgets.push(...this.footer, this.warning);
    this.layout();
  }
  /** HeaderAndFooterLayout with a ScrollableLayout: the column in the middle of the room between the bars, or scrolled */
  private layout() {
    const top = BAR, room = this.height - BAR - this.footerH, max = Math.max(0, this.contentH - room);
    this.scroll = Math.min(Math.max(this.scroll, 0), max);
    let y = top + (this.contentH < room ? Math.floor((room - this.contentH) / 2) : 0) - this.scroll;
    for (const p of this.parts) { p.place(Math.floor((this.width - p.w) / 2), y); y += p.h + 10; }
    // the title and the warning button ten to its right, the pair in the middle of the header
    const tw = this.ui.g.formattedWidth(this.titleText), pair = tw + 10 + 20;
    this.warning.x = Math.floor((this.width - pair) / 2) + tw + 10; this.warning.y = Math.floor((BAR - 20) / 2);
    // (DialogScreen.makeSureWarningButtonIsInBounds)
    if (this.warning.x < 0 || this.warning.y < 0 || this.warning.x > this.width - 20 || this.warning.y > this.height - 20) { this.warning.x = Math.max(0, this.width - 40); this.warning.y = Math.min(5, this.height); }
    // what scrolled out of the room is hidden
    for (const p of this.parts) for (const w of p.widgets) w.visible = w.y + w.h > top && w.y < this.height - this.footerH;
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean {
    const room = this.height - BAR - this.footerH; if (this.contentH <= room) return false;
    this.scroll -= sy * 10; this.layout(); return true;
  }
  // ---------------- the parts
  /** PlainMessage: FocusableTextWidget, the lines centred, no wider than its width (four of padding) */
  private message(g: Gfx, contents: unknown, width: number): Part {
    const lines = splitStyled(g, this.text(contents), width - 8), w = Math.min(width, Math.max(...lines.map((l) => g.formattedWidth(l)), 0) + 8), h = lines.length * 9 + 8;
    let x0 = 0, y0 = 0;
    return {
      w, h, widgets: [], place(x, y) { x0 = x; y0 = y; },
      draw(g) { lines.forEach((l, i) => g.centeredFormatted(l, x0 + w / 2, y0 + 4 + i * 9, 0xffffff)); },
      click(g, mx, my) {
        const i = Math.floor((my - y0 - 4) / 9); if (mx < x0 || mx >= x0 + w || i < 0 || i >= lines.length) return null;
        return clickAtX(g, lines[i], mx - (Math.floor(x0 + w / 2) - Math.floor(g.formattedWidth(lines[i]) / 2)));
      },
    };
  }
  /** ItemBody: the item drawn at its size (its count and bar if shown, its tooltip if shown), with its description beside it */
  private item(g: Gfx, b: Extract<Dialog['body'][number], { kind: 'item' }>): Part {
    const game = this.game, st = this.stack(b.item), desc = b.description ? this.message(g, b.description.contents, b.description.width) : null;
    const w = b.width + (desc ? 2 + desc.w : 0), h = Math.max(b.height, desc ? desc.h : 0);
    let x0 = 0, y0 = 0;
    const iy = () => y0 + Math.floor((h - b.height) / 2);
    return {
      w, h, widgets: [], place(x, y) { x0 = x; y0 = y; desc?.place(x + b.width + 2, y + Math.floor((h - desc.h) / 2)); },
      draw(g, mx, my) {
        if (!st) return;
        const s = Math.min(b.width, b.height) / 16, c = g.ctx;
        c.save(); c.translate(x0 + (b.width - 16 * s) / 2, iy() + (b.height - 16 * s) / 2); c.scale(s, s);
        if (b.decorations) game.hud.stack(g, st, 0, 0); else game.icons.draw(c, st.id, 0, 0, 16, -1, st);
        c.restore();
        desc?.draw?.(g, mx, my);
      },
      click: desc ? (g, mx, my) => desc.click!(g, mx, my) : undefined,
      tip: b.tooltip && st ? (mx, my) => (mx >= x0 && mx < x0 + b.width && my >= iy() && my < iy() + b.height ? game.stackTooltip(st) : null) : undefined,
    };
  }
  /** ItemStackTemplate: the item, its count and components */
  private stack(o: Record<string, unknown>): ItemStack | null {
    const id = String(o.id ?? '').replace(/^minecraft:/, '');
    if (!id || !this.game.assets.items?.[id]) return null;
    return this.game.stackFromNbt({ id: 'minecraft:' + id, count: typeof o.count === 'number' ? o.count : 1, components: o.components });
  }
  /** the input handlers: a text box (one line or many, its label above), a check box, a cycling button, a slider */
  private input(g: Gfx, i: DialogInput): Part {
    const label = i.kind === 'single_option' || i.label !== undefined ? this.text(i.label) : '';
    switch (i.kind) {
      case 'text': {
        let get: () => string; let widget: Widget;
        if (i.multiline) {
          const lines = i.multiline.maxLines ?? 4, h = i.multiline.height ?? Math.min(9 * lines + 8, 512);
          const box = new MultiLineEditBox(this.game.uiAssets, 0, 0, i.width, h); box.characterLimit = i.maxLength; if (i.multiline.maxLines) box.lineLimit = i.multiline.maxLines; box.setValue(i.initial);
          get = () => box.value; widget = box;
        } else {
          const box = new TextField(0, 0, i.width, 20); box.maxLength = i.maxLength; box.setValue(i.initial);
          get = () => box.value; widget = box;
        }
        // (StringTag.escapeWithoutQuotes for a template; the text as it is for a tag)
        this.values.set(i.key, { text: () => escapeText(get()), tag: () => get() });
        // (CommonLayouts.labeledElement: the label above, four apart)
        const lh = i.labelVisible ? 9 + 4 : 0; let lx = 0, ly = 0;
        return { w: Math.max(widget.w, i.labelVisible ? g.formattedWidth(label) : 0), h: lh + widget.h, widgets: [widget], place(x, y) { widget.x = x; widget.y = y + lh; lx = x; ly = y; }, draw(g) { if (i.labelVisible) g.formatted(label, lx, ly, 0xffffff); } };
      }
      case 'boolean': {
        const box = new Checkbox(g, 0, 0, label, i.initial);
        this.values.set(i.key, { text: () => (box.selected ? i.onTrue : i.onFalse), tag: () => box.selected });
        return { w: box.w, h: box.h, widgets: [box], place(x, y) { box.x = x; box.y = y; } };
      }
      case 'single_option': {
        const start = Math.max(0, i.options.findIndex((o) => o.initial));
        const names = i.options.map((o) => (o.display !== undefined ? this.text(o.display) : o.id));
        const btn = new CycleButton(0, 0, i.width, i.labelVisible ? label : null, names, start, () => this.ui.shift);
        this.values.set(i.key, { text: () => i.options[btn.index].id, tag: () => i.options[btn.index].id });
        return { w: btn.w, h: 20, widgets: [btn], place(x, y) { btn.x = x; btn.y = y; } };
      }
      case 'number_range': {
        const r = rangeOf(i), a = this.game.uiAssets;
        const slider = new Slider(0, 0, i.width, 20, r.initialSlider(), (v) => a.tr(i.labelFormat, label, valueText(r.scaled(v))), () => {});
        this.values.set(i.key, { text: () => valueText(r.scaled(slider.value)), tag: () => r.scaled(slider.value) });
        return { w: slider.w, h: 20, widgets: [slider], place(x, y) { slider.x = x; slider.y = y; } };
      }
    }
  }
  /** DialogScreen.packControlsIntoColumns: rows of so many, two apart, the last one centred */
  private columns(buttons: Button[], cols: number): Part {
    const rows: Button[][] = [];
    for (let k = 0; k < buttons.length; k += cols) rows.push(buttons.slice(k, k + cols));
    const full = Math.floor(buttons.length / cols), colW: number[] = [];
    for (let c = 0; c < cols; c++) colW[c] = Math.max(0, ...rows.slice(0, full).map((r) => r[c]?.w ?? 0));
    const gridW = full ? colW.reduce((s, x) => s + x, 0) + 2 * (cols - 1) : 0;
    const lastW = rows.length > full ? rows[full].reduce((s, b) => s + b.w, 0) + 2 * (rows[full].length - 1) : 0;
    const w = Math.max(gridW, lastW), h = rows.length * 20 + 2 * Math.max(0, rows.length - 1);
    return {
      w, h, widgets: buttons,
      place(x, y) {
        rows.forEach((r, ri) => {
          const by = y + ri * 22;
          if (ri < full) { let cx = x + Math.floor((w - gridW) / 2); r.forEach((b, c) => { b.x = cx + Math.floor((colW[c] - b.w) / 2); b.y = by; cx += colW[c] + 2; }); }
          else { let cx = x + Math.floor((w - lastW) / 2); for (const b of r) { b.x = cx; b.y = by; cx += b.w + 2; } }
        });
      },
    };
  }
  /** DialogControlSet.createActionButton: the label, its width, its tooltip; pressed, the action with the inputs as they are */
  private button(b: DialogButton): Button {
    const btn = new Button(0, 0, b.width, 20, this.text(b.label), () => this.runAction(this.actionOf(b.action)));
    if (b.tooltip !== undefined) btn.tooltip = this.text(b.tooltip);
    return btn;
  }
  /** Action.createAction: a click event as it is, a command from its template, a custom payload with the inputs */
  private actionOf(a: DialogAction | null): ClickAction | null {
    if (!a) return null;
    if (a.kind === 'static') return a.click;
    if (a.kind === 'command') { const vals: Record<string, string> = {}; for (const [k, v] of this.values) vals[k] = v.text(); return { action: 'run_command', command: a.template.instantiate(vals) }; }
    const payload: Record<string, unknown> = { ...(a.additions ?? {}) }; for (const [k, v] of this.values) payload[k] = v.tag();
    return { action: 'custom', id: a.id, payload };
  }
  /** DialogScreen.runAction: the action, then the screen its after action says: this one, the one before, or waiting */
  runAction(click: ClickAction | null, after: Dialog['afterAction'] = this.dialog.afterAction) {
    const next: Screen | null = after === 'none' ? this : after === 'close' ? this.previous : new WaitingForResponseScreen(this.game, this.previous);
    if (!click) { this.ui.open(next); return; }
    // (handleDialogClickEvent: run_command, show_dialog and custom go to the server; the rest as anywhere)
    this.game.handleClick(click, next);
  }
  onEscape() { if (this.dialog.canCloseWithEscape) this.runAction(this.actionOf(this.dialog.onCancel), 'close'); }
  keyDown(e: KeyboardEvent): boolean { if (e.key === 'Escape') { this.onEscape(); return true; } return super.keyDown(e); }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (super.mouseDown(mx, my, button, dbl)) return true;
    // (DialogBodyHandlers.runActionOnParent: a click event in the text)
    if (button === LEFT) for (const p of this.parts) { const ev = p.click?.(this.ui.g, mx, my); if (ev) { this.runAction(ev); return true; } }
    return false;
  }
  renderContent(g: Gfx, mx: number, my: number) {
    const top = BAR, bottom = this.height - this.footerH;
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top, this.width, bottom - top); g.ctx.clip();
    for (const p of this.parts) p.draw?.(g, mx, my);
    g.ctx.restore();
    // the bars: the header and footer lines (Screen.renderMenuBackground leaves them to the list) and the title
    g.centeredFormatted(this.titleText, Math.floor((this.width - (this.ui.g.formattedWidth(this.titleText) + 30)) / 2) + Math.floor(this.ui.g.formattedWidth(this.titleText) / 2), Math.floor((BAR - 9) / 2) + 1, 0xffffff);
    // a scroll bar when the column does not fit
    const room = bottom - top;
    if (this.contentH > room) {
      const bh = Math.max(32, Math.floor((room * room) / this.contentH)), by = top + Math.floor(((room - bh) * this.scroll) / (this.contentH - room)), bx = Math.floor((this.width + Math.max(...this.parts.map((p) => p.w))) / 2) + 6;
      g.sprite('widget/scroller_background', bx, top, 6, room); g.sprite('widget/scroller', bx, by, 6, bh);
    }
  }
  renderOver(g: Gfx, mx: number, my: number) { for (const p of this.parts) { const t = p.tip?.(mx, my); if (t) { g.tooltip(t, mx, my); return; } } }
}
/** the warning button: what the screen is, with the way out of the world */
class WarningButton extends Button {
  constructor(private game: Game, private screen: DialogScreen) {
    super(0, 0, 20, 20, '', () => this.game.ui.open(new DialogWarningScreen(this.game, this.screen)));
    this.tooltip = game.uiAssets.tr('menu.custom_screen_info.tooltip');
  }
  render(g: Gfx, mx: number, my: number) {
    const over = inside(this, mx, my);
    g.sprite(over || this.focused ? 'dialog/warning_button_highlighted' : 'dialog/warning_button', this.x, this.y, 20, 20);
    if (over) g.requestCursor('pointer');
  }
}
/** DialogScreen.WarningScreen: who made the screen, and the way out (saving and quitting to the title, here) */
class DialogWarningScreen extends Screen {
  private lines: string[] = [];
  constructor(private game: Game, private back: Screen) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  init() {
    const a = this.game.uiAssets, g = this.ui.g;
    this.lines = g.wrap(a.tr('menu.custom_screen_info.contents'), this.width - 50);
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), by = top + h - 20, cx = Math.trunc(this.width / 2);
    this.add(new Button(cx - 152, by, 150, 20, a.tr('menu.returnToMenu'), () => { this.ui.open(null); void this.game.quitToTitle(); }));
    this.add(new Button(cx + 2, by, 150, 20, a.tr('gui.back'), () => this.ui.open(this.back)));
  }
  renderContent(g: Gfx) {
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), cx = Math.trunc(this.width / 2);
    g.centered(this.game.uiAssets.tr('menu.custom_screen_info.title'), cx, top, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, cx, top + 17 + i * 9, 0xffffff));
  }
  onEscape() { this.ui.open(this.back); }
}
/** WaitingForResponseScreen: waiting for the answer to an action, the way back open after five seconds */
export class WaitingForResponseScreen extends Screen {
  private back!: Button; private ticks = 0;
  constructor(private game: Game, public previous: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  init() {
    const a = this.game.uiAssets;
    this.back = this.add(new Button(Math.floor(this.width / 2) - 100, Math.floor(this.height / 2) + 20, 200, 20, a.tr('gui.back'), () => this.ui.open(this.previous)));
    this.update();
  }
  private update() { const left = Math.max(0, 5 - Math.floor(this.ticks / 20)), a = this.game.uiAssets; this.back.active = left === 0; this.back.label = left ? a.tr('gui.waitingForResponse.button.inactive', left) : a.tr('gui.back'); }
  tick() { this.ticks++; this.update(); }
  renderContent(g: Gfx) { g.centered(this.game.uiAssets.tr('gui.waitingForResponse.title'), this.width / 2, Math.floor(this.height / 2) - 10, 0xffffff); }
  onEscape() { if (this.back.active) this.ui.open(this.previous); }
}

/** StringTag.escapeWithoutQuotes: quotes and backslashes behind a backslash, and the control characters as SNBT writes them */
function escapeText(s: string): string {
  let out = '';
  for (const c of s) {
    if (c === '"' || c === "'" || c === '\\') out += '\\' + c;
    else if (c === '\n') out += '\\n'; else if (c === '\t') out += '\\t'; else if (c === '\r') out += '\\r'; else if (c === '\b') out += '\\b'; else if (c === '\f') out += '\\f';
    else out += c;
  }
  return out;
}
/** NumberRangeInput.RangeInfo: the slider's place for a value and back, keeping to the steps from the initial value */
function rangeOf(i: Extract<DialogInput, { kind: 'number_range' }>) {
  const f = Math.fround, start = f(i.start), end = f(i.end), init = i.initial !== undefined ? f(i.initial) : f(f(start + end) / 2);
  const toSlider = (v: number) => (start === end ? 0.5 : f(f(v - start) / f(end - start)));
  return {
    initialSlider: () => toSlider(init),
    scaled(slider: number): number {
      const v = f(start + f(f(slider) * f(end - start)));
      if (i.step === undefined) return v;
      const step = f(i.step), k = Math.round(f(v - init) / step), r = f(init + f(k * step)), sp = toSlider(r);
      if (!(sp < 0 || sp > 1)) return r;
      return f(init + f((k - Math.sign(k)) * step));
    },
  };
}
/** NumberRangeHandler.valueToString: a whole number without its point, else as Java writes a float */
function valueText(v: number): string { const i = Math.trunc(v); return i === v ? String(i) : javaFloat(v); }
