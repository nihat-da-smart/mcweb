// AdvancementsScreen: a window with a tab for each tree the player has started, the tree drawn over the tree's own
// background (AdvancementTab, AdvancementWidget), dragged or scrolled about; a hovered advancement opens its title, its
// progress and its description. AdvancementToast: the notice of an advancement made.
import { Button, Screen, LEFT } from './ui';
import { keyName } from '../engine/keys';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import type { ItemStack } from '../game/items';
import type { AdvNode, Frame } from '../game/advancements';
import type { Toast, ToastManager, Visibility } from './toasts';

const WINDOW_W = 252, WINDOW_H = 140, INSIDE_X = 9, INSIDE_Y = 18, INSIDE_W = 234, INSIDE_H = 113;
/** ChatFormatting colours of the frames: green, dark purple */
const FRAME_RGB: Record<Frame, number> = { task: 0x55ff55, challenge: 0xaa00aa, goal: 0x55ff55 };
/** AdvancementTabType: where the tabs go round the window (above, below, left, right), their size and how many fit */
const TAB_TYPES = [
  { name: 'above', w: 28, h: 32, max: 8, parts: ['left', 'middle', 'right'] },
  { name: 'below', w: 28, h: 32, max: 8, parts: ['left', 'middle', 'right'] },
  { name: 'left', w: 32, h: 28, max: 5, parts: ['top', 'middle', 'bottom'] },
  { name: 'right', w: 32, h: 28, max: 5, parts: ['top', 'middle', 'bottom'] },
] as const;
type TabType = (typeof TAB_TYPES)[number];
const tabX = (t: TabType, i: number) => (t.name === 'above' || t.name === 'below' ? (t.w + 4) * i : t.name === 'left' ? -t.w + 4 : 248);
const tabY = (t: TabType, i: number) => (t.name === 'above' ? -t.h + 4 : t.name === 'below' ? 136 : t.h * i);
/** AdvancementTabType.extractIcon: the icon's place in the tab */
const ICON_OFF: Record<string, [number, number]> = { above: [6, 9], below: [6, 6], left: [10, 5], right: [6, 5] };

/** the item of an icon, drawn without a count (GuiGraphics.fakeItem) */
export function drawIcon(game: Game, g: Gfx, st: ItemStack, x: number, y: number) {
  game.icons.draw(g.ctx, st.id, x, y, 16, -1, st);
  if (game.survival.ench.glint(st)) game.icons.drawGlint(g.ctx, st.id, x, y, 16, -1, st);
}

/** AdvancementWidget: a frame with the icon in the tree; its title box and description when hovered */
class Widget {
  parent: Widget | null = null; children: Widget[] = [];
  readonly x: number; readonly y: number; readonly width: number;
  readonly titleLines: string[]; readonly description: string[];
  constructor(private game: Game, g: Gfx, readonly node: AdvNode) {
    const adv = game.advancements, d = node.display!, a = g.a;
    this.titleLines = g.wrap(adv.text(d.title), 163);
    this.x = Math.floor(f(node.x * 28)); this.y = Math.floor(f(node.y * 27));
    const titleWidth = Math.max(Math.max(0, ...this.titleLines.map((l) => a.textWidth(l))), 80);
    // getMaxProgressWidth: room for the widest "n/n" there could be
    const n = node.requirements.length, progressWidth = n <= 1 ? 0 : a.textWidth(game.uiAssets.tr('advancements.progress', n, n)) + 8;
    let longest = 29 + titleWidth + progressWidth;
    this.description = Widget.optimalLines(g, adv.text(d.description), longest);
    for (const l of this.description) longest = Math.max(longest, a.textWidth(l));
    this.width = longest + 3 + 5;
  }
  /** findOptimalLines: the split whose widest line comes nearest the width wanted, trying a few margins */
  private static optimalLines(g: Gfx, text: string, preferred: number): string[] {
    let best: string[] = [], bestDist = Infinity;
    for (const margin of [0, 10, -10, 25, -25]) {
      const split = g.wrap(text, preferred - margin), dist = Math.abs(Math.max(0, ...split.map((l) => g.a.textWidth(l))) - preferred);
      if (dist <= 10) return split;
      if (dist < bestDist) { bestDist = dist; best = split; }
    }
    return best;
  }
  private get progress() { return this.game.advancements.progressOf(this.node); }
  /** a hidden one shows once made */
  private get shown(): boolean { return !this.node.display!.hidden || this.progress.isDone(); }
  /** extractConnectivity: the lines to the parent, black behind and white over */
  connect(g: Gfx, xo: number, yo: number, background: boolean) {
    if (this.parent) {
      const depX = xo + this.parent.x + 13, splitX = xo + this.parent.x + 26 + 4, depY = yo + this.parent.y + 13, myX = xo + this.x + 13, myY = yo + this.y + 13;
      const col = background ? 0xff000000 : 0xffffffff;
      if (background) {
        hLine(g, splitX, depX, depY - 1, col); hLine(g, splitX + 1, depX, depY, col); hLine(g, splitX, depX, depY + 1, col);
        hLine(g, myX, splitX - 1, myY - 1, col); hLine(g, myX, splitX - 1, myY, col); hLine(g, myX, splitX - 1, myY + 1, col);
        vLine(g, splitX - 1, myY, depY, col); vLine(g, splitX + 1, myY, depY, col);
      } else { hLine(g, splitX, depX, depY, col); hLine(g, myX, splitX, myY, col); vLine(g, splitX, myY, depY, col); }
    }
    for (const c of this.children) c.connect(g, xo, yo, background);
  }
  /** extractRenderState: the frame (obtained or not) and the icon, then the children */
  draw(g: Gfx, xo: number, yo: number) {
    if (this.shown) {
      const done = this.progress.percent() >= 1;
      g.sprite(`advancements/${this.node.display!.frame}_frame_${done ? 'obtained' : 'unobtained'}`, xo + this.x + 3, yo + this.y, 26, 26);
      drawIcon(this.game, g, this.node.display!.icon, xo + this.x + 8, yo + this.y + 5);
    }
    for (const c of this.children) c.draw(g, xo, yo);
  }
  isMouseOver(xo: number, yo: number, mx: number, my: number): boolean {
    if (!this.shown) return false;
    const x0 = xo + this.x, y0 = yo + this.y;
    return mx >= x0 && mx <= x0 + 26 && my >= y0 && my <= y0 + 26;
  }
  /** extractHover: the title bar (filled as far as the progress goes), the description above or below, the frame on top */
  hover(g: Gfx, xo: number, yo: number, screenXo: number, screenWidth: number) {
    const d = this.node.display!, p = this.progress, a = g.a;
    const titleBarHeight = 9 * this.titleLines.length + 9 + 8, titleTop = yo + this.y + Math.trunc((26 - titleBarHeight) / 2), titleBarBottom = titleTop + titleBarHeight;
    const descTextHeight = this.description.length * 9, descHeight = 6 + descTextHeight;
    const leftSide = screenXo + xo + this.x + this.width + 26 >= screenWidth;
    const progressText = p.text((k, ...x) => this.game.uiAssets.tr(k, ...x)), progressWidth = progressText === null ? 0 : a.textWidth(progressText);
    const topSide = titleBarBottom + descHeight >= INSIDE_H;
    const amount = p.percent();
    let firstHalfWidth = Math.floor(amount * this.width), first: string, second: string, frame: string;
    if (amount >= 1) { firstHalfWidth = Math.trunc(this.width / 2); first = second = frame = 'obtained'; }
    else if (firstHalfWidth < 2) { firstHalfWidth = Math.trunc(this.width / 2); first = second = frame = 'unobtained'; }
    else if (firstHalfWidth > this.width - 2) { firstHalfWidth = Math.trunc(this.width / 2); first = second = 'obtained'; frame = 'unobtained'; }
    else { first = 'obtained'; second = 'unobtained'; frame = 'unobtained'; }
    const secondWidth = this.width - firstHalfWidth;
    const titleLeft = leftSide ? xo + this.x - this.width + 26 + 6 : xo + this.x;
    const bgHeight = titleBarHeight + descHeight;
    if (this.description.length) g.sprite('advancements/title_box', titleLeft, topSide ? titleBarBottom - bgHeight : titleTop, this.width, bgHeight);
    if (first !== second) {
      // the two halves of the bar, each a slice of a box 200 wide
      clipSprite(g, `advancements/box_${first}`, titleLeft, titleTop, 0, firstHalfWidth, titleBarHeight);
      clipSprite(g, `advancements/box_${second}`, titleLeft + firstHalfWidth, titleTop, 200 - secondWidth, secondWidth, titleBarHeight);
    } else g.sprite(`advancements/box_${first}`, titleLeft, titleTop, this.width, titleBarHeight);
    g.sprite(`advancements/${d.frame}_frame_${frame}`, xo + this.x + 3, yo + this.y, 26, 26);
    const descLeft = titleLeft + 5;
    if (leftSide) {
      this.titleLines.forEach((l, i) => g.text(l, descLeft, titleTop + 9 + i * 9, 0xffffff));
      if (progressText !== null) g.text(progressText, xo + this.x - progressWidth, titleTop + 9, 0xffffff);
    } else {
      this.titleLines.forEach((l, i) => g.text(l, xo + this.x + 32, titleTop + 9 + i * 9, 0xffffff));
      if (progressText !== null) g.text(progressText, xo + this.x + this.width - progressWidth - 5, titleTop + 9, 0xffffff);
    }
    const dy = topSide ? titleTop - descTextHeight + 1 : titleBarBottom;
    this.description.forEach((l, i) => g.text(l, descLeft, dy + i * 9, FRAME_RGB[d.frame]));
    drawIcon(this.game, g, d.icon, xo + this.x + 8, yo + this.y + 5);
  }
}
const f = Math.fround;
function hLine(g: Gfx, x0: number, x1: number, y: number, argb: number) { if (x1 < x0) [x0, x1] = [x1, x0]; g.fill(x0, y, x1 - x0 + 1, 1, argb); }
function vLine(g: Gfx, x: number, y0: number, y1: number, argb: number) { if (y1 < y0) [y0, y1] = [y1, y0]; g.fill(x, y0 + 1, 1, y1 - y0 - 1, argb); }
/** GuiGraphics.blitSprite of a part of a nine-sliced sprite: the sprite at 200 wide, cut to the part asked for */
function clipSprite(g: Gfx, name: string, x: number, y: number, u: number, w: number, h: number) {
  if (w <= 0) return;
  const c = g.ctx; c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  g.sprite(name, x - u, y, 200, h);
  c.restore();
}

/** AdvancementTab: one tree, its widgets, where it is scrolled to and how dark the hover makes it */
class Tab {
  widgets = new Map<string, Widget>(); root: Widget;
  scrollX = 0; scrollY = 0; minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity; fade = 0; centered = false; hovered: Widget | null = null;
  constructor(readonly type: TabType, readonly index: number, root: Widget, readonly title: string, readonly background: string) { this.root = root; this.add(root); }
  add(w: Widget) {
    this.widgets.set(w.node.id, w);
    this.minX = Math.min(this.minX, w.x); this.maxX = Math.max(this.maxX, w.x + 28); this.minY = Math.min(this.minY, w.y); this.maxY = Math.max(this.maxY, w.y + 27);
  }
  /** AdvancementWidget.attachToParent: the nearest ancestor with a display */
  link() {
    for (const w of this.widgets.values()) {
      if (w.parent) continue;
      let n = w.node.parent; while (n && !n.display) n = n.parent;
      const p = n ? this.widgets.get(n.id) : undefined;
      if (p) { w.parent = p; p.children.push(w); }
    }
  }
  copy(o: Tab) { this.scrollX = o.scrollX; this.scrollY = o.scrollY; this.minX = o.minX; this.minY = o.minY; this.maxX = o.maxX; this.maxY = o.maxY; this.centered = o.centered; }
  /** tick: what is under the pointer; the dark veil comes in slowly and goes quickly */
  tick(rx: number, ry: number) {
    let hovering = false;
    if (rx > 0 && rx < INSIDE_W && ry > 0 && ry < INSIDE_H) {
      const sx = Math.floor(this.scrollX), sy = Math.floor(this.scrollY);
      for (const w of this.widgets.values()) if (w.isMouseOver(sx, sy, rx, ry)) { hovering = true; this.hovered = w; break; }
    }
    if (hovering) this.fade = Math.min(Math.max(f(this.fade + 0.06), 0), 0.3);
    else { this.fade = Math.min(Math.max(f(this.fade - 0.12), 0), 1); this.hovered = null; }
  }
  scroll(dx: number, dy: number) {
    if (this.canScrollX) this.scrollX = Math.min(Math.max(this.scrollX + dx, -(this.maxX - INSIDE_W)), 0);
    if (this.canScrollY) this.scrollY = Math.min(Math.max(this.scrollY + dy, -(this.maxY - INSIDE_H)), 0);
  }
  get canScrollX() { return this.maxX - this.minX > INSIDE_W; }
  get canScrollY() { return this.maxY - this.minY > INSIDE_H; }
}

export class AdvancementsScreen extends Screen {
  private tabs: Tab[] = []; private selected: Tab | null = null; private seen = -1; private scrolling = false; private dragging = false; private lastX = 0; private lastY = 0;
  constructor(private game: Game, private parent: Screen | null) { super(); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  private get left() { return Math.trunc((this.width - WINDOW_W) / 2); }
  private get top() { return Math.trunc((this.height - WINDOW_H) / 2); }
  init() {
    // HeaderAndFooterLayout: the title above, Done below
    this.add(new Button(Math.floor(this.width / 2) - 100, this.height - 27, 200, 20, this.tr('gui.done'), () => this.onEscape()));
    this.rebuild();
    // (AdvancementsScreen.init: the tab shown is told to a server)
    const t = this.game.advancements.selectedTab; if (t) this.game.remote?.seenAdvancements(t);
  }
  /** onAdvancementsUpdated: the tabs of the roots that show, the widgets of what shows, each with its progress */
  private rebuild() {
    const adv = this.game.advancements, old = new Map(this.tabs.map((t) => [t.root.node.id, t]));
    this.tabs = [];
    for (const r of adv.roots) {
      if (!adv.visible.has(r.id) || !r.display || !r.display.background) continue;
      // AdvancementTab.create: the next free place round the window
      let i = this.tabs.length, type: TabType | null = null;
      for (const t of TAB_TYPES) { if (i < t.max) { type = t; break; } i -= t.max; }
      if (!type) continue;
      const tab = new Tab(type, i, new Widget(this.game, this.ui.g, r), adv.text(r.display.title), r.display.background);
      const o = old.get(r.id); if (o) tab.copy(o);
      this.tabs.push(tab);
    }
    for (const id of [...adv.visible].sort()) {
      const n = adv.nodes.get(id);
      if (!n || !n.parent || !n.display) continue;
      const tab = this.tabs.find((t) => t.root.node.id === n.root.id);
      if (tab) tab.add(new Widget(this.game, this.ui.g, n));
    }
    for (const t of this.tabs) t.link();
    this.selected = this.tabs.find((t) => t.root.node.id === adv.selectedTab) ?? null;
    if (!this.selected && this.tabs.length) { this.selected = this.tabs[0]; adv.selectedTab = this.selected.root.node.id; }
    this.seen = adv.version;
  }
  tick() {
    if (this.seen !== this.game.advancements.version) this.rebuild();
    if (this.selected) this.selected.tick(this.ui.mx - this.left - INSIDE_X, this.ui.my - this.top - INSIDE_Y);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    if (this.seen !== this.game.advancements.version) this.rebuild();
    this.renderBackground(g);
    g.centered(this.tr('gui.advancements'), this.width / 2, 12, 0xffffff);
    for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
    const left = this.left, top = this.top, tab = this.selected;
    // extractInside: the tree, or a sad face when there is none yet
    if (!tab) {
      g.fill(left + INSIDE_X, top + INSIDE_Y, INSIDE_W, INSIDE_H, 0xff000000);
      const mid = left + INSIDE_X + 117;
      g.centered(this.tr('advancements.empty'), mid, top + INSIDE_Y + 56 - 4, 0xffffff);
      g.centered(this.tr('advancements.sad_label'), mid, top + INSIDE_Y + INSIDE_H - 9, 0xffffff);
    } else this.drawContents(g, tab, left + INSIDE_X, top + INSIDE_Y);
    // extractWindow: the frame, the tabs and their icons, the title of the tab
    const win = g.a.files.advancements_window;
    if (win) g.image(win, left, top, WINDOW_W, WINDOW_H, 0, 0, (win.width * WINDOW_W) / 256, (win.height * WINDOW_H) / 256);
    if (this.tabs.length > 1) {
      for (const t of this.tabs) {
        const tx = left + tabX(t.type, t.index), ty = top + tabY(t.type, t.index), part = t.index === 0 ? t.type.parts[0] : t.index === t.type.max - 1 ? t.type.parts[2] : t.type.parts[1];
        g.sprite(`advancements/tab_${t.type.name}_${part}${t === tab ? '_selected' : ''}`, tx, ty, t.type.w, t.type.h);
        if (t !== tab && mx > tx && my > ty && mx < tx + t.type.w && my < ty + t.type.h) g.requestCursor('pointer');
      }
      for (const t of this.tabs) { const o = ICON_OFF[t.type.name]; drawIcon(this.game, g, t.root.node.display!.icon, left + tabX(t.type, t.index) + o[0], top + tabY(t.type, t.index) + o[1]); }
    }
    g.text(tab ? tab.title : this.tr('gui.advancements'), left + 8, top + 6, 0x404040, false);
    if (this.scrolling && tab) g.requestCursor(tab.canScrollX && tab.canScrollY ? 'move' : tab.canScrollX ? 'ew-resize' : tab.canScrollY ? 'ns-resize' : '');
    // extractTooltips: the veil and the hovered advancement over everything, then the name of a tab
    if (tab) {
      const c = g.ctx; c.save(); c.translate(left + INSIDE_X, top + INSIDE_Y);
      g.fill(0, 0, INSIDE_W, INSIDE_H, (Math.floor(tab.fade * 255) << 24) >>> 0);
      if (tab.hovered) tab.hovered.hover(g, Math.floor(tab.scrollX), Math.floor(tab.scrollY), left, this.width);
      c.restore();
    }
    if (this.tabs.length > 1) for (const t of this.tabs) if (this.overTab(t, mx, my)) g.tooltip([t.title], mx, my);
  }
  /** AdvancementTab.extractContents: centred the first time; the background in tiles; the lines; the frames */
  private drawContents(g: Gfx, tab: Tab, wl: number, wt: number) {
    if (!tab.centered) { tab.scrollX = 117 - Math.trunc((tab.maxX + tab.minX) / 2); tab.scrollY = 56 - Math.trunc((tab.maxY + tab.minY) / 2); tab.centered = true; }
    const c = g.ctx; c.save(); c.beginPath(); c.rect(wl, wt, INSIDE_W, INSIDE_H); c.clip(); c.translate(wl, wt);
    const sx = Math.floor(tab.scrollX), sy = Math.floor(tab.scrollY), l = sx % 16, t = sy % 16;
    const bg = g.a.files['advancements_bg_' + tab.background.split('/').pop()];
    for (let x = -1; x <= 15; x++) for (let y = -1; y <= 8; y++) { if (bg) g.image(bg, l + 16 * x, t + 16 * y, 16, 16, 0, 0, bg.width, bg.height); else g.fill(l + 16 * x, t + 16 * y, 16, 16, 0xff000000); }
    tab.root.connect(g, sx, sy, true); tab.root.connect(g, sx, sy, false);
    tab.root.draw(g, sx, sy);
    c.restore();
  }
  private overTab(t: Tab, mx: number, my: number): boolean { const x = this.left + tabX(t.type, t.index), y = this.top + tabY(t.type, t.index); return mx > x && mx < x + t.type.w && my > y && my < y + t.type.h; }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (button === LEFT) {
      // (ClientAdvancements.setSelectedTab: a server hears of it)
      for (const t of this.tabs) if (this.overTab(t, mx, my)) { this.selected = t; this.game.advancements.selectedTab = t.root.node.id; this.game.remote?.seenAdvancements(t.root.node.id); break; }
      this.dragging = true; this.scrolling = false; this.lastX = mx; this.lastY = my;
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  /** mouseDragged: the first move only starts the scroll, the rest moves the tree */
  mouseMove(mx: number, my: number) {
    if (this.dragging && (mx !== this.lastX || my !== this.lastY)) {
      if (!this.scrolling) this.scrolling = true;
      else this.selected?.scroll(mx - this.lastX, my - this.lastY);
      this.lastX = mx; this.lastY = my;
    }
    super.mouseMove(mx, my);
  }
  mouseUp(mx: number, my: number, button = 0): boolean { if (button === LEFT) { this.dragging = false; this.scrolling = false; } return super.mouseUp(mx, my, button); }
  mouseScrolled(_mx: number, _my: number, sx: number, sy: number): boolean { if (!this.selected) return false; this.selected.scroll(sx * 16, sy * 16); return true; }
  keyDown(e: KeyboardEvent): boolean {
    // the advancements key closes it again (back to where it came from)
    if (this.game.options.keys.advancements.matches(keyName(e.code))) { this.ui.open(this.parent); return true; }
    return super.keyDown(e);
  }
  onEscape() { this.ui.open(this.parent); }
  /** AdvancementsScreen.removed: ServerboundSeenAdvancementsPacket.closedScreen */
  onClose() { this.game.remote?.seenAdvancements(null); }
}

/** AdvancementToast: "Advancement Made!" (or the challenge's or goal's words) with the title, five seconds */
export class AdvancementToast implements Toast {
  private visibility: Visibility = 'hide'; private lines: string[];
  constructor(private game: Game, private node: AdvNode) { this.lines = game.ui.g.wrap(game.advancements.text(node.display!.title), 125); }
  wanted() { return this.visibility; }
  update(m: ToastManager, visibleFor: number) { this.visibility = visibleFor >= 5000 * m.displayTime ? 'hide' : 'show'; }
  sound() { return this.node.display!.frame === 'challenge' ? 'ui.toast.challenge_complete' : null; }
  width() { return 160; } height() { return 32; }
  render(g: Gfx, visibleFor: number) {
    const d = this.node.display!;
    g.sprite('toast/advancement', 0, 0, 160, 32);
    const titleColor = d.frame === 'challenge' ? 0xff88ff : 0xffff00, name = this.game.uiAssets.tr('advancements.toast.' + d.frame);
    if (this.lines.length === 1) { g.text(name, 30, 7, titleColor, false); g.text(this.lines[0], 30, 18, 0xffffff, false); }
    else if (visibleFor < 1500) {
      // the kind fades out, then the title fades in
      const alpha = Math.floor(Math.min(Math.max((1500 - visibleFor) / 300, 0), 1) * 255);
      if (alpha > 0) g.text(name, 30, 11, titleColor, false, alpha / 255);
    } else {
      const alpha = Math.floor(Math.min(Math.max((visibleFor - 1500) / 300, 0), 1) * 252);
      let y = Math.trunc(32 / 2) - Math.trunc((this.lines.length * 9) / 2);
      if (alpha > 0) for (const l of this.lines) { g.text(l, 30, y, 0xffffff, false, alpha / 255); y += 9; }
    }
    drawIcon(this.game, g, d.icon, 8, 8);
  }
}
