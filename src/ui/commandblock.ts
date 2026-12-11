// AbstractCommandBlockEditScreen: the command with the game's suggestions under it, the last output with the button that
// tracks it (O) or not (X). CommandBlockEditScreen adds the mode (Impulse, Chain, Repeat), whether the block is conditional
// and whether it needs redstone or is always active; MinecartCommandBlockEditScreen has the command and output only.
import { Screen, TextField, Button } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { CommandSuggestions, COMMAND_BLOCK_SUGGEST } from './cmdsuggest';
import type { CommandBlockData, CommandBlockMode } from '../game/commandblocks';
import type { Cart } from '../game/carts';

const MODES: CommandBlockMode[] = ['sequence', 'auto', 'redstone'];
const MODE_KEY: Record<CommandBlockMode, string> = { sequence: 'advMode.mode.sequence', auto: 'advMode.mode.auto', redstone: 'advMode.mode.redstone' };
const plain = (s: string) => s.replace(/§#[0-9a-fA-F]{6}|§./g, '');
/** what the screen edits: a command block where it is, or a command block minecart */
export type CommandTarget = { x: number; y: number; z: number } | { cart: Cart };

export class CommandBlockEditScreen extends Screen {
  inGameUi = true;
  private command!: TextField; private previous!: TextField; private suggestions!: CommandSuggestions;
  private output!: Button; private modeButton: Button | null = null; private condButton: Button | null = null; private autoButton: Button | null = null;
  private mode: CommandBlockMode = 'redstone'; private conditional = false; private auto = false; private track = true;
  constructor(private game: Game, private target: CommandTarget) { super(); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  get title() { return this.tr('advMode.setCommand'); }
  private get cart(): Cart | null { return 'cart' in this.target ? this.target.cart : null; }
  private get data(): CommandBlockData | null {
    const t = this.target;
    if ('cart' in t) return t.cart.dead ? null : t.cart.cb ?? null;
    return this.game.commandBlocks.data(t.x, t.y, t.z);
  }
  /** getPreviousY: 135 for a block, 150 for a cart */
  private get previousY() { return this.cart ? 150 : 135; }
  init() {
    const w2 = Math.trunc(this.width / 2), d = this.data, keep = this.command?.value;
    this.widgets = [];
    this.track = d?.track ?? true;
    this.command = this.add(new TextField(w2 - 150, 50, 300, 20, () => this.suggestions?.updateCommandInfo()));
    this.command.maxLength = 32500;
    this.previous = this.add(new TextField(w2 - 150, this.previousY, 276, 20));
    this.previous.maxLength = 32500; this.previous.editable = false; this.previous.setValue('-');
    // CycleButton.booleanBuilder("O", "X").displayOnlyValue(): Track Output
    this.output = this.add(new Button(w2 + 150 - 20, this.previousY, 20, 20, '', () => { this.track = !this.track; this.updatePrevious(); this.labels(); }));
    if (!this.cart) {
      // CommandBlockEditScreen.addExtraControls: the mode, conditional and always active buttons (shift goes back a value)
      this.modeButton = this.add(new Button(w2 - 50 - 100 - 4, 165, 100, 20, '', () => { const i = MODES.indexOf(this.mode); this.mode = MODES[(i + (this.ui.shift ? MODES.length - 1 : 1)) % MODES.length]; this.labels(); }));
      this.condButton = this.add(new Button(w2 - 50, 165, 100, 20, '', () => { this.conditional = !this.conditional; this.labels(); }));
      this.autoButton = this.add(new Button(w2 + 50 + 4, 165, 100, 20, '', () => { this.auto = !this.auto; this.labels(); }));
    }
    this.add(new Button(w2 - 4 - 150, Math.trunc(this.height / 4) + 120 + 12, 150, 20, this.tr('gui.done'), () => this.onDone()));
    this.add(new Button(w2 + 4, Math.trunc(this.height / 4) + 120 + 12, 150, 20, this.tr('gui.cancel'), () => this.ui.close()));
    this.suggestions = new CommandSuggestions(this.game, this, this.command, COMMAND_BLOCK_SUGGEST);
    this.command.format = (s, at) => this.suggestions.format(s, at);
    this.suggestions.setAllowSuggestions(true);
    // updateGui: what the block holds (a resize keeps what was typed)
    if (d) {
      this.command.setValue(keep ?? d.command);
      const t = this.target;
      if (!('cart' in t)) {
        const s = this.game.world.getState(t.x, t.y, t.z);
        this.mode = this.game.commandBlocks.mode(s); this.conditional = this.game.blocks.get(s, 'conditional') === 'true'; this.auto = d.auto;
      }
    }
    this.command.setFocused(true);
    this.suggestions.updateCommandInfo();
    this.updatePrevious(); this.labels();
  }
  private labels() {
    this.output.label = this.track ? 'O' : 'X';
    if (this.modeButton) this.modeButton.label = this.tr(MODE_KEY[this.mode]);
    if (this.condButton) this.condButton.label = this.tr(this.conditional ? 'advMode.mode.conditional' : 'advMode.mode.unconditional');
    if (this.autoButton) this.autoButton.label = this.tr(this.auto ? 'advMode.mode.autoexec.bat' : 'advMode.mode.redstoneTriggered');
  }
  /** updatePreviousOutput: the last output as plain text while it is tracked, "-" otherwise (hidden when there is none) */
  private updatePrevious() {
    this.previous.setValue(this.track ? plain(this.data?.output ?? '') : '-');
    this.previous.visible = this.previous.value !== '';
  }
  private onDone() {
    // populateAndSendPacket: what the screen holds goes to the block or the cart
    const t = this.target;
    if ('cart' in t) this.game.carts.applyCommand(t.cart, this.command.value, this.track);
    else this.game.commandBlocks.apply(t.x, t.y, t.z, this.command.value, this.mode, this.track, this.conditional, this.auto);
    const d = this.data; if (d && !d.track) d.output = null;
    this.ui.close();
  }
  /** tick: the screen closes when its block or cart is gone */
  tick() { if (!this.data) this.ui.close(); }
  keyDown(e: KeyboardEvent): boolean {
    if (this.suggestions.keyPressed(e)) return true;
    if (super.keyDown(e)) return true;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { this.onDone(); return true; }
    return false;
  }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean { return this.suggestions.mouseScrolled(sy) || super.mouseScrolled(mx, my, sx, sy); }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean { return this.suggestions.mouseClicked(mx, my) || super.mouseDown(mx, my, button, dbl); }
  renderContent(g: Gfx) {
    const w2 = Math.trunc(this.width / 2);
    g.centered(this.title, w2, 20, 0xffffff);
    g.text(this.tr('advMode.command'), w2 - 150 + 1, 40, 0xa0a0a0);
    if (this.previous.value !== '') g.text(this.tr('advMode.previousOutput'), w2 - 150 + 1, 75 + 5 * 9 + 1 + this.previousY - 135 + 4, 0xa0a0a0);
  }
  renderOver(g: Gfx, mx: number, my: number) { this.suggestions.render(g, mx, my); }
}
