// TestBlockEditScreen and TestInstanceBlockEditScreen. A test block has a mode (start, log, fail, accept) and, unless it is
// a start block, a message. A test instance block has the id of its test (the screen describes it, or says it is not
// there), the size of its structure (filled in from the test's structure as the id is typed), a turn and whether entities
// go with the structure; Reset and Load places the structure anew, Save Structure saves what is there as the test's
// structure, Load and Run runs the test where it is.
import { Screen, TextField, Button, type Widget } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { Cycle } from './structureblock';
import { parseId } from '../game/templates';
import { TEST_MODES, trc, type TestMode, type Comp, type P3 } from '../game/gametests';

/** a section sign's colour and formats, carried over to the next line of wrapped text (Font.split keeps the style) */
function carryStyles(lines: string[]): string[] {
  let carry = '';
  return lines.map((l) => {
    const out = carry + l;
    for (let i = 0; i < l.length - 1; i++) {
      if (l[i] !== '§') continue;
      const k = l[i + 1].toLowerCase();
      if (k === '#') { carry = l.slice(i, i + 8); i += 7; } else if ('0123456789abcdefr'.includes(k)) carry = k === 'r' ? '' : '§' + k; else if ('klmno'.includes(k)) carry += '§' + k;
    }
    return out;
  });
}

/**
 * FittingMultiLineTextWidget: text wrapped to the width inside a text field's border, scrolled by the wheel (a line a
 * notch) when it is taller than the box, with a scroll bar to its right
 */
class InfoArea implements Widget {
  visible = true; active = true; focused = false; message = ''; private scroll = 0; private lines: string[] = []; private wrappedFor = '';
  constructor(public x: number, public y: number, public w: number, public h: number) {}
  private layout(g: Gfx) { if (this.wrappedFor !== this.message) { this.lines = carryStyles(g.wrap(this.message, this.w - 8)); this.wrappedFor = this.message; } }
  private get contentH() { return this.lines.length * 9 + 8; }
  private get maxScroll() { return Math.max(0, this.contentH - this.h); }
  render(g: Gfx) {
    this.layout(g);
    this.scroll = Math.min(Math.max(this.scroll, 0), this.maxScroll);
    g.sprite(this.focused ? 'widget/text_field_highlighted' : 'widget/text_field', this.x, this.y, this.w, this.h);
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(this.x + 1, this.y + 1, this.w - 2, this.h - 2); g.ctx.clip();
    this.lines.forEach((l, i) => { const ly = this.y + 4 + i * 9 - this.scroll; if (ly + 9 > this.y && ly < this.y + this.h) g.formatted(l, this.x + 4, ly, 0xffffff); });
    g.ctx.restore();
    if (this.maxScroll > 0) {
      const bh = Math.min(Math.max(Math.trunc((this.h * this.h) / this.contentH), 32), this.h - 8), by = Math.max(this.y, Math.trunc((Math.trunc(this.scroll) * (this.h - bh)) / this.maxScroll) + this.y);
      g.sprite('widget/scroller_background', this.x + this.w, this.y, 6, this.h); g.sprite('widget/scroller', this.x + this.w, by, 6, bh);
    }
  }
  mouseDown(mx: number, my: number) { const hit = mx >= this.x && my >= this.y && mx < this.x + this.w + 6 && my < this.y + this.h; this.focused = hit; return hit; }
  scrolled(sy: number) { this.scroll = Math.min(Math.max(this.scroll - sy * 9, 0), this.maxScroll); }
  over(mx: number, my: number) { return mx >= this.x && my >= this.y && mx < this.x + this.w + 6 && my < this.y + this.h; }
}

export class TestBlockEditScreen extends Screen {
  inGameUi = true;
  private mode: TestMode = 'start'; private message = ''; private messageEdit!: TextField;
  constructor(private game: Game, private bx: number, private by: number, private bz: number) {
    super();
    const e = game.gameTests.testBlockAt(bx, by, bz), d = e ? game.gameTests.tbData(e) : null;
    if (d) { this.mode = d.mode; this.message = d.message; }
  }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  get title() { return this.tr('block.minecraft.test_block'); }
  init() {
    const w2 = Math.trunc(this.width / 2), mods = () => ({ shift: this.ui.shift, alt: false });
    this.widgets = [];
    this.messageEdit = this.add(new TextField(w2 - 152, 80, 240, 20));
    this.messageEdit.maxLength = 128; this.messageEdit.setValue(this.message);
    this.updateMode(this.mode);
    this.add(new Cycle<TestMode>(w2 - 4 - 150, 185, 50, 20, TEST_MODES, null, this.mode, (m) => this.tr('test_block.mode.' + m), (m) => this.updateMode(m), mods));
    this.add(new Button(w2 - 4 - 150, 210, 150, 20, this.tr('gui.done'), () => this.onDone()));
    this.add(new Button(w2 + 4, 210, 150, 20, this.tr('gui.cancel'), () => this.ui.close()));
    // (setInitialFocus: the message)
    this.messageEdit.setFocused(true);
  }
  private updateMode(m: TestMode) { this.mode = m; this.messageEdit.visible = m !== 'start'; }
  /** onDone: ServerboundSetTestBlockPacket with the mode and the message */
  private onDone() { this.message = this.messageEdit.value; this.game.gameTests.setTestBlock(this.bx, this.by, this.bz, this.mode, this.message); this.ui.close(); }
  /** the screen goes when its block does */
  tick() { if (!this.game.gameTests.testBlockAt(this.bx, this.by, this.bz)) this.ui.close(); }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    for (const w of this.widgets) if (w instanceof Cycle && w.visible && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h && sy !== 0) { w.cycle(sy > 0 ? -1 : 1); return true; }
    return super.mouseScrolled(mx, my, sx, sy);
  }
  renderContent(g: Gfx) {
    const w2 = Math.trunc(this.width / 2), gray = 0xa0a0a0;
    g.centered(this.title, w2, 10, 0xffffff);
    if (this.mode !== 'start') g.text(this.tr('test_block.message'), w2 - 153, 70, gray);
    g.text(this.tr('test_block.mode_info.' + this.mode), w2 - 153, 174, gray);
  }
}

/** TestInstanceBlockEditScreen's layout: so many widgets across its 316 units, eight apart */
const exactSize = (count: number) => Math.fround((316 - (count - 1) * 8) / count);
const widgetSize = (count: number) => Math.trunc(exactSize(count));
/** Integer.parseInt clamped to 1..48, 1 when it does not read */
const parseSize = (s: string) => (/^[+-]?\d+$/.test(s) && Number(s) >= -2147483648 && Number(s) <= 2147483647 ? Math.min(Math.max(Number(s), 1), 48) : 1);

export class TestInstanceBlockEditScreen extends Screen {
  inGameUi = true;
  private idEdit!: TextField; private sizeEdit!: TextField[]; private info!: InfoArea; private saveButton!: Button;
  private rotationButton!: Cycle<number>; private entitiesButton!: Cycle<boolean>;
  /** the server's answer to Init and Query (ClientboundTestInstanceBlockStatus), which comes a tick later */
  private pending: { status: Comp; size: P3 | null } | null = null;
  constructor(private game: Game, private bx: number, private by: number, private bz: number) { super(); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  get title() { return this.tr('block.minecraft.test_instance_block'); }
  private widgetX(index: number, count: number) { return Math.trunc(Math.trunc(this.width / 2) - 158 + index * (8 + exactSize(count))); }
  init() {
    const T = this.game.gameTests, e = T.instanceAt(this.bx, this.by, this.bz); if (!e) return;
    const d = T.data(e), left = Math.trunc(this.width / 2) - 158, mods = () => ({ shift: this.ui.shift, alt: false });
    this.widgets = [];
    this.idEdit = this.add(new TextField(left, 40, 316, 20)); this.idEdit.maxLength = 128;
    if (d.test) this.idEdit.setValue(d.test);
    this.idEdit.onChange = () => this.updateTestInfo(false);
    this.info = this.add(new InfoArea(left, 70, 316, 8 * 9));
    this.sizeEdit = [0, 1, 2].map((i) => { const f = this.add(new TextField(this.widgetX(i, 5), 160, widgetSize(5), 20)); f.maxLength = 15; return f; });
    this.setSize(d.size);
    this.rotationButton = this.add(new Cycle<number>(this.widgetX(3, 5), 160, widgetSize(5), 20, [0, 1, 2, 3], null, T.rotation(e), (r) => ['0', '90', '180', '270'][r], () => this.updateSaveState(), mods));
    this.entitiesButton = this.add(new Cycle<boolean>(this.widgetX(4, 5), 160, widgetSize(5), 20, [true, false], null, !d.ignoreEntities, (v) => this.tr(v ? 'options.on' : 'options.off'), () => {}, mods));
    this.add(new Button(this.widgetX(0, 2), 185, widgetSize(2), 20, this.tr('test_instance.action.reset'), () => { this.send('reset'); this.ui.close(); }));
    this.saveButton = this.add(new Button(this.widgetX(1, 2), 185, widgetSize(2), 20, this.tr('test_instance.action.save'), () => { this.send('save'); this.ui.close(); }));
    this.add(new Button(this.widgetX(0, 3), 210, widgetSize(3), 20, this.tr('test_instance.action.run'), () => { this.send('run'); this.ui.close(); }));
    this.add(new Button(this.widgetX(1, 3), 210, widgetSize(3), 20, this.tr('gui.done'), () => { this.send('set'); this.ui.close(); }));
    this.add(new Button(this.widgetX(2, 3), 210, widgetSize(3), 20, this.tr('gui.cancel'), () => this.ui.close()));
    this.updateTestInfo(true);
  }
  /** updateSaveState: a structure is saved only unturned, with an id that reads */
  private updateSaveState() { this.saveButton.active = this.rotationButton.value === 0 && parseId(this.idEdit.value) !== null; }
  private setSize(s: P3) { this.sizeEdit.forEach((f, i) => f.setValue(String(s[i]))); }
  /** updateTestInfo: Init or Query; an id that does not read says so at once */
  private updateTestInfo(init: boolean) {
    if (!this.send(init ? 'init' : 'query')) this.info.message = this.game.gameTests.text({ translate: 'test_instance.description.invalid_id', color: 'red' });
    this.updateSaveState();
  }
  /** sendToServer: ServerboundTestInstanceBlockActionPacket with what the screen holds; whether the id reads */
  private send(action: 'init' | 'query' | 'set' | 'reset' | 'save' | 'run'): boolean {
    const id = parseId(this.idEdit.value), size = this.sizeEdit.map((f) => parseSize(f.value)) as P3;
    const res = this.game.gameTests.instanceAction(this.bx, this.by, this.bz, action, { test: id, size, rotation: this.rotationButton.value, ignoreEntities: !this.entitiesButton.value });
    if (res) this.pending = res;
    return id !== null;
  }
  /** setStatus: the error the block failed with, then what the server says of the test; its size when it gave one */
  private setStatus(status: Comp, size: P3 | null) {
    const T = this.game.gameTests, e = T.instanceAt(this.bx, this.by, this.bz), err = e ? T.data(e).error : null;
    const parts: unknown[] = [''];
    if (err !== null) parts.push(trc('test_instance.description.failed', { text: '', color: 'red', extra: [err] }), '\n\n');
    parts.push(status);
    this.info.message = T.text(parts);
    if (size) this.setSize(size);
  }
  tick() {
    if (!this.game.gameTests.instanceAt(this.bx, this.by, this.bz)) { this.ui.close(); return; }
    if (this.pending) { const p = this.pending; this.pending = null; this.setStatus(p.status, p.size); }
  }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    if (this.info.over(mx, my)) { this.info.scrolled(sy); return true; }
    for (const w of this.widgets) if (w instanceof Cycle && w.visible && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h && sy !== 0) { w.cycle(sy > 0 ? -1 : 1); return true; }
    return super.mouseScrolled(mx, my, sx, sy);
  }
  renderContent(g: Gfx) {
    const w2 = Math.trunc(this.width / 2), left = w2 - 158, gray = 0xa0a0a0;
    g.centered(this.title, w2, 10, 0xffffff);
    g.text(this.tr('test_instance_block.test_id'), left, 30, gray);
    g.text(this.tr('test_instance_block.size'), left, 150, gray);
    g.text(this.tr('test_instance_block.rotation'), this.rotationButton.x, 150, gray);
    g.text(this.tr('test_instance_block.entities'), this.entitiesButton.x, 150, gray);
  }
}
