// ChatScreen: the input line at the bottom, the open chat above it, the history on the arrow keys. An unsent line can be
// kept as a draft for the next time (Save Unsent Chats), and a chat restricted by the options says so and points to the
// restrictions.
import { splitStyled } from './hover';
import { Screen, TextField, LEFT } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { RestrictionsScreen } from './controls';
import { CommandSuggestions } from './cmdsuggest';

/** ChatScreen.ExitReason: closed on purpose (Escape), sent, or taken away by something else */
type ExitReason = 'intentional' | 'done' | 'interrupted';
export class ChatScreen extends Screen {
  pauses = false; backdrop = 'none' as const; keepsCrosshair = true; allowedInPortal = true; private input!: TextField; private historyPos = -1; private historyBuffer = '';
  private exitReason: ExitReason = 'interrupted';
  /** a restricted chat shows the line that leads to the restrictions (DisplayMode.FOREGROUND_RESTRICTED) */
  private restricted = false;
  private suggestions!: CommandSuggestions;
  constructor(private game: Game, private initial: string, private isDraft = false) { super(); }
  /** ChatComponent.createScreen: a kept draft comes back (a command draft only for the command key), else the prefix */
  static open(game: Game, prefix: string): ChatScreen {
    const d = game.chatHud.draft;
    return d !== null && (prefix === '' || d.startsWith('/')) ? new ChatScreen(game, d, true) : new ChatScreen(game, prefix, false);
  }
  get title() { return this.game.uiAssets.tr('chat_screen.title'); }
  init() {
    const chat = this.game.chatHud;
    chat.focused = true;
    this.historyPos = chat.recent.length;
    this.input = this.add(new TextField(4, this.height - 12, this.width - 4, 12));
    this.input.maxLength = 256; this.input.bordered = false; this.input.canLoseFocus = false; this.input.setFocused(true);
    this.input.setValue(this.initial);
    // formatChat: a draft is grey and in italics until it is edited; otherwise a command's colours
    this.input.format = (s, at) => (this.isDraft ? '§7§o' + s : this.suggestions.format(s, at));
    // onEdited
    this.input.onChange = (v) => { this.initial = v; this.isDraft = false; this.suggestions.setAllowSuggestions(true); this.suggestions.updateCommandInfo(); };
    const a = chat.abilities();
    this.restricted = a.restricted;
    this.suggestions = new CommandSuggestions(this.game, this, this.input);
    this.suggestions.allowHiding = false; this.suggestions.setAllowSuggestions(false);
    this.suggestions.messagesAllowed = a.sendMessages; this.suggestions.commandsAllowed = a.sendCommands;
    this.suggestions.updateCommandInfo();
  }
  renderBackground() { /* the world stays as it is */ }
  render(g: Gfx, mx: number, my: number, now: number) {
    // Options.getBackgroundColor: half black, or the text background opacity when the background is everywhere
    const o = this.game.options;
    g.fill(2, this.height - 14, this.width - 4, 12, o.backgroundForChatOnly ? 0x80000000 : (Math.round(o.textBackgroundOpacity * 255) << 24) >>> 0);
    this.game.chatHud.render(g, this.restricted);
    super.render(g, mx, my, now);
    this.suggestions.render(g, mx, my);
    // the pending lines and the restriction line answer a click (with a pointer over them)
    const chat = this.game.chatHud, over = (r: { x0: number; y0: number; x1: number; y1: number } | null) => !!r && mx >= r.x0 && mx < r.x1 && my >= r.y0 && my < r.y1;
    if (over(chat.queueAt) || over(chat.restrictedAt)) g.requestCursor('pointer');
    if (over(chat.queueAt)) g.tooltip([this.game.uiAssets.tr('chat.queue.tooltip')], mx, my);
    // HoverEvent.ShowText: the tooltip of the part of a message under the pointer, broken at half the screen (200 at least)
    else { const tip = chat.hoverAt(g, mx, my); if (tip) g.tooltip(splitStyled(g, tip, Math.max(Math.trunc(this.width / 2), 200)), mx, my, null, false); }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    const chat = this.game.chatHud, over = (r: { x0: number; y0: number; x1: number; y1: number } | null) => !!r && mx >= r.x0 && mx < r.x1 && my >= r.y0 && my < r.y1;
    if (this.suggestions.mouseClicked(mx, my)) return true;
    if (button === LEFT && over(chat.queueAt)) { if (chat.queueSize) chat.acceptNext(); return true; }
    if (button === LEFT && over(chat.restrictedAt)) { this.ui.open(new RestrictionsScreen(this.game, this)); return true; }
    // ChatScreen.handleComponentClicked: the click event of the text clicked
    if (button === LEFT) { const ev = chat.clickAt(this.ui.g, mx, my); if (ev) { this.game.handleClick(ev, this); this.initial = this.input.value; return true; } }
    return super.mouseDown(mx, my, button, dbl);
  }
  /** ChatScreen.insertText: a suggested command takes the place of what was typed */
  insertText(text: string, replace: boolean) { if (replace) this.input.setValue(text); else this.input.insertText(text); }
  /** ChatScreen.moveInHistory */
  private moveInHistory(dir: number) {
    const recent = this.game.chatHud.recent, max = recent.length, pos = Math.min(Math.max(this.historyPos + dir, 0), max);
    if (pos === this.historyPos) return;
    if (pos === max) { this.historyPos = max; this.input.setValue(this.historyBuffer); return; }
    if (this.historyPos === max) this.historyBuffer = this.input.value;
    this.input.setValue(recent[pos]); this.suggestions.setAllowSuggestions(false); this.historyPos = pos;
  }
  keyDown(e: KeyboardEvent): boolean {
    const chat = this.game.chatHud;
    // the suggestions' keys first (the list's arrows, Tab, and Escape to hide it)
    if (this.suggestions.keyPressed(e)) return true;
    if (e.code === 'Escape') { this.exitReason = 'intentional'; this.ui.close(); return true; }
    // Backspace on a draft clears it at once
    if (this.isDraft && e.code === 'Backspace') { this.input.setValue(''); this.isDraft = false; return true; }
    if (this.input.keyDown(e)) return true;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // CommandSuggestions.hasAllowedInput: what the restrictions forbid is not sent
      if (!this.suggestions.hasAllowedInput()) return true;
      const v = this.input.value; this.exitReason = 'done'; this.ui.close(); chat.send(v); return true;
    }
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
    if (this.suggestions.mouseScrolled(y)) return true;
    if (!this.ui.shift) y *= 7;
    this.game.chatHud.scrollBy(Math.trunc(y));
    return true;
  }
  /** ChatScreen.removed: the draft is kept when the chat was taken away, or closed on purpose with Save Unsent Chats on */
  onClose() {
    const chat = this.game.chatHud; chat.focused = false; chat.resetScroll();
    const text = this.input?.value ?? this.initial;
    const discard = this.exitReason !== 'interrupted' && (this.exitReason !== 'intentional' || !this.game.options.saveChatDrafts);
    if (discard || !text.trim()) chat.draft = null;
    else if (!this.isDraft) chat.draft = text;
  }
}
