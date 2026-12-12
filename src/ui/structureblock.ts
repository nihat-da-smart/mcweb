// StructureBlockEditScreen: a structure block's settings by mode. Save: the name, the box's corner and size (Detect finds
// them from corner blocks), whether entities go along and whether invisible blocks show; Load: the name, the corner, the
// integrity and seed, strict placement, entities, mirror and rotation, whether the box shows; Corner: the name; Data:
// the word for the generator. The mode, mirror, rotation and toggles show at once and go back on Cancel; the rest is sent
// with Done (or Save, Load, Detect, which close the screen as well).
import { Screen, TextField, Button } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { STRUCT_MODES, type StructMode, type StructAction, type StructureData } from '../game/structureblocks';

/** CycleButton shown by its value only: clicking (shift goes back, the wheel either way) goes through its values, and through the second list while alt is held */
export class Cycle<T> extends Button {
  private index: number;
  constructor(x: number, y: number, w: number, h: number, private values: T[], private alt: T[] | null, public value: T, private show: (v: T) => string, private change: (v: T) => void, private mods: () => { shift: boolean; alt: boolean }) {
    super(x, y, w, h, show(value), () => this.cycle(this.mods().shift ? -1 : 1));
    this.index = values.indexOf(value);
  }
  cycle(delta: number) {
    const l = this.alt && this.mods().alt ? this.alt : this.values, n = l.length;
    this.index = (((this.index + delta) % n) + n) % n; this.value = l[this.index]; this.label = this.show(this.value); this.change(this.value);
  }
}
/** Screen.isValidCharacterForName: one colon before any slash, slashes after it, otherwise what an identifier's path may have */
function validNameChar(cur: string, ch: string, at: number): boolean {
  const colon = cur.indexOf(':'), slash = cur.indexOf('/');
  if (ch === ':') return (slash === -1 || at <= slash) && colon === -1;
  if (ch === '/') return at > colon;
  return /^[_\-a-z0-9.]$/.test(ch);
}
/** Integer.parseInt, Long.valueOf and Float.valueOf, with what the screen takes when they cannot read the text */
const parseCoord = (s: string) => (/^[+-]?\d+$/.test(s) && Math.abs(Number(s)) <= 2147483648 && Number(s) >= -2147483648 && Number(s) <= 2147483647 ? Number(s) : 0);
function parseSeed(s: string): bigint { if (!/^[+-]?\d+$/.test(s)) return 0n; const v = BigInt(s); return v >= -(2n ** 63n) && v < 2n ** 63n ? v : 0n; }
function parseIntegrity(s: string): number {
  const t = s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
  if (!/^[+-]?(NaN|Infinity|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[fFdD]?)$/.test(t)) return 1;
  return Math.fround(Number(t.replace(/[fFdD]$/, '').replace(/^\+/, '')));
}
/** DecimalFormat("0.0###"): at least one decimal, at most four */
function formatIntegrity(v: number): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NaN' : v > 0 ? '∞' : '-∞';
  let s = (Math.round(v * 10000) / 10000).toFixed(4).replace(/0+$/, '');
  if (s.endsWith('.')) s += '0';
  return s;
}

export class StructureBlockEditScreen extends Screen {
  inGameUi = true;
  private nameEdit!: TextField; private posEdit!: TextField[]; private sizeEdit!: TextField[]; private integrityEdit!: TextField; private seedEdit!: TextField; private dataEdit!: TextField;
  private saveButton!: Button; private loadButton!: Button; private detectButton!: Button; private rotButtons!: Button[];
  private entitiesButton!: Cycle<boolean>; private strictButton!: Cycle<boolean>; private mirrorButton!: Cycle<number>; private airButton!: Cycle<boolean>; private boxButton!: Cycle<boolean>;
  private initial: Pick<StructureData, 'mirror' | 'rot' | 'mode' | 'ignoreEntities' | 'strict' | 'showAir' | 'showBox'> | null = null;
  constructor(private game: Game, private bx: number, private by: number, private bz: number) { super(); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  get title() { return this.tr('block.minecraft.structure_block'); }
  /** the block entity (the client's own: the toggles change it as they are clicked) */
  private get sb(): StructureData | null { return this.game.structureBlocks.data(this.bx, this.by, this.bz); }
  init() {
    const d = this.sb; if (!d) return;
    // (a resize keeps what was typed: StructureBlockEditScreen.resize)
    const kept = this.nameEdit ? [this.nameEdit, ...this.posEdit, ...this.sizeEdit, this.integrityEdit, this.seedEdit, this.dataEdit].map((f) => f.value) : null;
    const w2 = Math.trunc(this.width / 2), mods = () => ({ shift: this.ui.shift, alt: this.ui.alt }), onOff = (v: boolean) => this.tr(v ? 'options.on' : 'options.off');
    this.widgets = [];
    this.add(new Button(w2 - 4 - 150, 210, 150, 20, this.tr('gui.done'), () => this.onDone()));
    this.add(new Button(w2 + 4, 210, 150, 20, this.tr('gui.cancel'), () => this.onCancel()));
    // (each init takes them anew, a resize among them)
    this.initial = { mirror: d.mirror, rot: d.rot, mode: d.mode, ignoreEntities: d.ignoreEntities, strict: d.strict, showAir: d.showAir, showBox: d.showBox };
    const act = (mode: StructMode, action: StructAction) => () => { if (this.sb?.mode === mode) { this.send(action); this.ui.close(); } };
    this.saveButton = this.add(new Button(w2 + 4 + 100, 185, 50, 20, this.tr('structure_block.button.save'), act('save', 'save')));
    this.loadButton = this.add(new Button(w2 + 4 + 100, 185, 50, 20, this.tr('structure_block.button.load'), act('load', 'load')));
    // (the data mode is only reached with alt held)
    this.add(new Cycle<StructMode>(w2 - 4 - 150, 185, 50, 20, STRUCT_MODES.filter((m) => m !== 'data'), STRUCT_MODES, d.mode, (m) => this.tr('structure_block.mode.' + m), (m) => { this.game.structureBlocks.setMode(this.bx, this.by, this.bz, m); this.updateMode(m); }, mods));
    this.detectButton = this.add(new Button(w2 + 4 + 100, 120, 50, 20, this.tr('structure_block.button.detect_size'), act('save', 'scan')));
    this.entitiesButton = this.add(new Cycle(w2 + 4 + 100, 160, 50, 20, [true, false], null, !d.ignoreEntities, onOff, (v) => { const s = this.sb; if (s) s.ignoreEntities = !v; }, mods));
    this.strictButton = this.add(new Cycle(w2 + 4 + 100, 120, 50, 20, [true, false], null, d.strict, onOff, (v) => { const s = this.sb; if (s) s.strict = v; }, mods));
    this.mirrorButton = this.add(new Cycle(w2 - 20, 185, 40, 20, [0, 1, 2], null, d.mirror, (m) => this.tr('mirror.' + ['none', 'left_right', 'front_back'][m]), (m) => { const s = this.sb; if (s) s.mirror = m; }, mods));
    this.airButton = this.add(new Cycle(w2 + 4 + 100, 80, 50, 20, [true, false], null, d.showAir, onOff, (v) => { const s = this.sb; if (s) s.showAir = v; }, mods));
    this.boxButton = this.add(new Cycle(w2 + 4 + 100, 80, 50, 20, [true, false], null, d.showBox, onOff, (v) => { const s = this.sb; if (s) s.showBox = v; }, mods));
    const rot = (r: number) => () => { const s = this.sb; if (s) s.rot = r; this.updateDirectionButtons(); };
    this.rotButtons = [
      this.add(new Button(w2 - 1 - 40 - 1 - 40 - 20, 185, 40, 20, '0', rot(0))), this.add(new Button(w2 - 1 - 40 - 20, 185, 40, 20, '90', rot(1))),
      this.add(new Button(w2 + 1 + 20, 185, 40, 20, '180', rot(2))), this.add(new Button(w2 + 1 + 40 + 1 + 20, 185, 40, 20, '270', rot(3))),
    ];
    const field = (x: number, y: number, w: number, max: number, v: string) => { const f = this.add(new TextField(x, y, w, 20)); f.maxLength = max; f.setValue(v); return f; };
    this.nameEdit = this.add(new (class extends TextField {
      charTyped(ch: string) { return validNameChar(this.value, ch, this.cursorPos) ? super.charTyped(ch) : false; }
    })(w2 - 152, 40, 300, 20));
    this.nameEdit.maxLength = 128; this.nameEdit.setValue(d.name ?? '');
    this.posEdit = [field(w2 - 152, 80, 80, 15, String(d.pos[0])), field(w2 - 72, 80, 80, 15, String(d.pos[1])), field(w2 + 8, 80, 80, 15, String(d.pos[2]))];
    this.sizeEdit = [field(w2 - 152, 120, 80, 15, String(d.size[0])), field(w2 - 72, 120, 80, 15, String(d.size[1])), field(w2 + 8, 120, 80, 15, String(d.size[2]))];
    this.integrityEdit = field(w2 - 152, 120, 80, 15, formatIntegrity(d.integrity));
    this.seedEdit = field(w2 - 72, 120, 80, 31, d.seed);
    this.dataEdit = field(w2 - 152, 120, 240, 128, d.meta);
    if (kept) [this.nameEdit, ...this.posEdit, ...this.sizeEdit, this.integrityEdit, this.seedEdit, this.dataEdit].forEach((f, i) => f.setValue(kept[i]));
    this.updateDirectionButtons();
    this.updateMode(d.mode);
    // (setInitialFocus: the name)
    this.nameEdit.setFocused(true);
  }
  /** updateDirectionButtons: the button of the rotation it has cannot be pressed */
  private updateDirectionButtons() { const r = this.sb?.rot ?? 0; this.rotButtons.forEach((b, i) => { b.active = i !== r; }); }
  /** updateMode: what each mode shows */
  private updateMode(mode: StructMode) {
    const save = mode === 'save', load = mode === 'load';
    this.nameEdit.visible = save || load || mode === 'corner';
    for (const f of this.posEdit) f.visible = save || load;
    for (const f of this.sizeEdit) f.visible = save;
    this.integrityEdit.visible = this.seedEdit.visible = load;
    this.dataEdit.visible = mode === 'data';
    this.saveButton.visible = save; this.loadButton.visible = load; this.detectButton.visible = save;
    this.entitiesButton.visible = save || load; this.strictButton.visible = load; this.mirrorButton.visible = load;
    for (const b of this.rotButtons) b.visible = load;
    this.airButton.visible = save; this.boxButton.visible = load;
    if (load) this.updateDirectionButtons();
  }
  /** sendToServer: what the screen holds, with what the toggles set on the block entity */
  private send(action: StructAction) {
    const d = this.sb; if (!d) return;
    this.game.structureBlocks.apply(this.bx, this.by, this.bz, {
      mode: d.mode, name: this.nameEdit.value, pos: this.posEdit.map((f) => parseCoord(f.value)), size: this.sizeEdit.map((f) => parseCoord(f.value)),
      mirror: d.mirror, rot: d.rot, meta: this.dataEdit.value, ignoreEntities: d.ignoreEntities, strict: d.strict, showAir: d.showAir, showBox: d.showBox,
      integrity: parseIntegrity(this.integrityEdit.value), seed: parseSeed(this.seedEdit.value),
    }, action);
  }
  private onDone() { this.send('update'); this.ui.close(); }
  /** onCancel (and Escape): the mode and toggles as they were */
  private onCancel() {
    const d = this.sb, i = this.initial;
    if (d && i) { d.mirror = i.mirror; d.rot = i.rot; this.game.structureBlocks.setMode(this.bx, this.by, this.bz, i.mode); d.ignoreEntities = i.ignoreEntities; d.strict = i.strict; d.showAir = i.showAir; d.showBox = i.showBox; }
    this.ui.close();
  }
  onEscape() { this.onCancel(); }
  /** the screen goes when its block does */
  tick() { if (!this.sb) this.ui.close(); }
  keyDown(e: KeyboardEvent): boolean {
    if (super.keyDown(e)) return true;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { this.onDone(); return true; }
    return false;
  }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    for (const w of this.widgets) if (w instanceof Cycle && w.visible && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h && sy !== 0) { w.cycle(sy > 0 ? -1 : 1); return true; }
    return super.mouseScrolled(mx, my, sx, sy);
  }
  renderContent(g: Gfx) {
    const d = this.sb; if (!d) return;
    const w2 = Math.trunc(this.width / 2), mode = d.mode, gray = 0xa0a0a0, right = (k: string, y: number) => { const s = this.tr(k); g.text(s, w2 + 154 - g.a.textWidth(s), y, gray); };
    g.centered(this.title, w2, 10, 0xffffff);
    if (mode !== 'data') g.text(this.tr('structure_block.structure_name'), w2 - 153, 30, gray);
    if (mode === 'load' || mode === 'save') { g.text(this.tr('structure_block.position'), w2 - 153, 70, gray); right('structure_block.include_entities', 150); }
    if (mode === 'save') { g.text(this.tr('structure_block.size'), w2 - 153, 110, gray); right('structure_block.detect_size', 110); right('structure_block.show_air', 70); }
    if (mode === 'load') { g.text(this.tr('structure_block.integrity'), w2 - 153, 110, gray); right('structure_block.strict', 110); right('structure_block.show_boundingbox', 70); }
    if (mode === 'data') g.text(this.tr('structure_block.custom_data'), w2 - 153, 110, gray);
    g.text(this.tr('structure_block.mode_info.' + mode), w2 - 153, 174, gray);
  }
}
