// JigsawBlockEditScreen: a jigsaw block's target pool, name, target name, what it turns into, its selection and placement
// priorities and (facing up or down) its joint type; Generate grows that many levels of pieces from it, keeping the
// jigsaws or not. Done and Generate need the three identifiers to be readable.
import { Screen, TextField, Button, Slider } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { parseId } from '../game/templates';
import type { JointType } from '../game/jigsaws';

/** Integer.parseInt, 0 when the text is not a number */
const parseInt32 = (s: string) => (/^[+-]?\d+$/.test(s) && Number(s) >= -2147483648 && Number(s) <= 2147483647 ? Number(s) : 0);

export class JigsawBlockEditScreen extends Screen {
  inGameUi = true;
  private poolEdit!: TextField; private nameEdit!: TextField; private targetEdit!: TextField; private finalStateEdit!: TextField;
  private selectionEdit!: TextField; private placementEdit!: TextField;
  private jointButton!: Button; private doneButton!: Button; private generateButton!: Button;
  private levels = 0; private keepJigsaws = true; private joint: JointType = 'rollable';
  constructor(private game: Game, private bx: number, private by: number, private bz: number) { super(); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  /** (no title: GameNarrator.NO_TITLE) */
  get title() { return ''; }
  private get vertical() { const f = this.game.jigsaws.orientation(this.bx, this.by, this.bz).split('_')[0]; return f === 'up' || f === 'down'; }
  init() {
    const d = this.game.jigsaws.data(this.bx, this.by, this.bz); if (!d) return;
    // (a resize keeps what was typed and chosen)
    const kept = this.poolEdit ? [this.nameEdit, this.targetEdit, this.poolEdit, this.finalStateEdit, this.selectionEdit, this.placementEdit].map((f) => f.value) : null;
    const w2 = Math.trunc(this.width / 2), valid = () => this.updateValidity();
    if (!kept) this.joint = d.joint;
    this.widgets = [];
    const field = (x: number, y: number, w: number, max: number, v: string, change?: () => void) => { const f = this.add(new TextField(x, y, w, 20, change)); f.maxLength = max; f.setValue(v); return f; };
    this.poolEdit = field(w2 - 153, 20, 300, 128, d.pool, valid);
    this.nameEdit = field(w2 - 153, 55, 300, 128, d.name, valid);
    this.targetEdit = field(w2 - 153, 90, 300, 128, d.target, valid);
    this.finalStateEdit = field(w2 - 153, 125, 300, 256, d.finalState);
    this.selectionEdit = field(w2 - 153, 160, 98, 3, String(d.selection));
    this.placementEdit = field(w2 - 50, 160, 98, 3, String(d.placement));
    // CycleButton by its value: the joint type, for a jigsaw facing up or down only
    this.jointButton = this.add(new Button(w2 + 54, 160, 100, 20, '', () => { this.joint = this.joint === 'rollable' ? 'aligned' : 'rollable'; this.labels(); }));
    this.jointButton.visible = this.jointButton.active = this.vertical;
    this.add(new Slider(w2 - 154, 185, 100, 20, this.levels / 20, (v) => this.tr('jigsaw_block.levels', Math.floor(Math.min(1, Math.max(0, v)) * 20)), (v) => { this.levels = Math.floor(Math.min(1, Math.max(0, v)) * 20); }));
    const keep: Button = this.add(new Button(w2 - 50, 185, 100, 20, '', () => { this.keepJigsaws = !this.keepJigsaws; keep.label = this.keepLabel(); }));
    keep.label = this.keepLabel();
    this.generateButton = this.add(new Button(w2 + 54, 185, 100, 20, this.tr('jigsaw_block.generate'), () => { this.onDone(); this.game.jigsaws.generate(this.bx, this.by, this.bz, this.levels, this.keepJigsaws); }));
    this.doneButton = this.add(new Button(w2 - 4 - 150, 210, 150, 20, this.tr('gui.done'), () => this.onDone()));
    this.add(new Button(w2 + 4, 210, 150, 20, this.tr('gui.cancel'), () => this.ui.close()));
    if (kept) [this.nameEdit, this.targetEdit, this.poolEdit, this.finalStateEdit, this.selectionEdit, this.placementEdit].forEach((f, i) => f.setValue(kept[i]));
    this.labels(); this.updateValidity();
    // (setInitialFocus: the pool)
    this.poolEdit.setFocused(true);
  }
  private keepLabel() { return this.tr('jigsaw_block.keep_jigsaws') + ': ' + this.tr(this.keepJigsaws ? 'options.on' : 'options.off'); }
  private labels() { this.jointButton.label = this.tr('jigsaw_block.joint.' + this.joint); }
  /** updateValidity: Done and Generate only with a readable name, target and pool */
  private updateValidity() {
    if (!this.doneButton) return;
    const ok = parseId(this.nameEdit.value) !== null && parseId(this.targetEdit.value) !== null && parseId(this.poolEdit.value) !== null;
    this.doneButton.active = this.generateButton.active = ok;
  }
  /** sendToServer (ServerboundSetJigsawBlockPacket) */
  private onDone() {
    const id = (f: TextField) => parseId(f.value) ?? 'minecraft:empty';
    this.game.jigsaws.apply(this.bx, this.by, this.bz, {
      name: id(this.nameEdit), target: id(this.targetEdit), pool: id(this.poolEdit), finalState: this.finalStateEdit.value, joint: this.joint,
      selection: parseInt32(this.selectionEdit.value), placement: parseInt32(this.placementEdit.value),
    });
    this.ui.close();
  }
  /** the screen goes when its block does */
  tick() { if (!this.game.jigsaws.data(this.bx, this.by, this.bz)) this.ui.close(); }
  keyDown(e: KeyboardEvent): boolean {
    if (super.keyDown(e)) return true;
    if (this.doneButton.active && (e.code === 'Enter' || e.code === 'NumpadEnter')) { this.onDone(); return true; }
    return false;
  }
  renderContent(g: Gfx) {
    const w2 = Math.trunc(this.width / 2), gray = 0xa0a0a0;
    g.text(this.tr('jigsaw_block.pool'), w2 - 153, 10, gray);
    g.text(this.tr('jigsaw_block.name'), w2 - 153, 45, gray);
    g.text(this.tr('jigsaw_block.target'), w2 - 153, 80, gray);
    g.text(this.tr('jigsaw_block.final_state'), w2 - 153, 115, gray);
    g.text(this.tr('jigsaw_block.selection_priority'), w2 - 153, 150, gray);
    g.text(this.tr('jigsaw_block.placement_priority'), w2 - 50, 150, gray);
    if (this.vertical) g.text(this.tr('jigsaw_block.joint_label'), w2 + 53, 150, gray);
  }
  /** the priorities' tooltips (EditBox.setTooltip) */
  renderOver(g: Gfx, mx: number, my: number) {
    for (const [f, k] of [[this.selectionEdit, 'jigsaw_block.selection_priority.tooltip'], [this.placementEdit, 'jigsaw_block.placement_priority.tooltip']] as [TextField, string][]) {
      if (mx >= f.x && my >= f.y && mx < f.x + f.w && my < f.y + f.h) { g.widgetTooltip(g.split(this.tr(k), 170), mx, my, f.x, f.y, f.w, f.h); return; }
    }
  }
}
