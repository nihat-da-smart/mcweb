// ChatScreen: the input line at the bottom, the open chat above it, the history on the arrow keys.
import { Screen, TextField } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';

export class ChatScreen extends Screen {
  pauses = false; backdrop = 'none' as const; keepsCrosshair = true; allowedInPortal = true; private input!: TextField; private historyPos = -1; private historyBuffer = '';
  constructor(private game: Game, private initial: string) { super(); }
  init() {
    const chat = this.game.chatHud;
    chat.focused = true;
    this.historyPos = chat.recent.length;
    this.input = this.add(new TextField(4, this.height - 12, this.width - 4, 12));
    this.input.maxLength = 256; this.input.bordered = false; this.input.canLoseFocus = false; this.input.setFocused(true);
    this.input.setValue(this.initial);
    this.input.onChange = (v) => { this.initial = v; };
  }
  renderBackground() { /* the world stays as it is */ }
  render(g: Gfx, mx: number, my: number, now: number) {
    g.fill(2, this.height - 14, this.width - 4, 12, 0x80000000);
    this.game.chatHud.render(g);
    super.render(g, mx, my, now);
  }
  /** ChatScreen.moveInHistory */
  private moveInHistory(dir: number) {
    const recent = this.game.chatHud.recent, max = recent.length, pos = Math.min(Math.max(this.historyPos + dir, 0), max);
    if (pos === this.historyPos) return;
    if (pos === max) { this.historyPos = max; this.input.setValue(this.historyBuffer); return; }
    if (this.historyPos === max) this.historyBuffer = this.input.value;
    this.input.setValue(recent[pos]); this.historyPos = pos;
  }
  keyDown(e: KeyboardEvent): boolean {
    const chat = this.game.chatHud;
    if (e.code === 'Escape') { this.ui.close(); return true; }
    if (this.input.keyDown(e)) return true;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { const v = this.input.value; this.ui.close(); chat.send(v); return true; }
    switch (e.key) {
      case 'PageUp': chat.scrollBy(chat.linesPerPage() - 1); return true;
      case 'PageDown': chat.scrollBy(-chat.linesPerPage() + 1); return true;
      case 'ArrowDown': this.moveInHistory(1); return true;
      case 'ArrowUp': this.moveInHistory(-1); return true;
    }
    return false;
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, scrollY: number): boolean {
    let y = Math.min(Math.max(scrollY, -1), 1);
    if (!this.ui.shift) y *= 7;
    this.game.chatHud.scrollBy(Math.trunc(y));
    return true;
  }
  onClose() { const chat = this.game.chatHud; chat.focused = false; chat.resetScroll(); }
}
