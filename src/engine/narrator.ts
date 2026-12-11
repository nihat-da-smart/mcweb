// GameNarrator and the Narrator it speaks through, here the browser's speech synthesis. It reads the chat (what players
// say when it narrates the chat, the system's messages as well when it narrates anything) and what the interface says
// (a screen's title as it opens, the button the pointer rests on or the keyboard moves to) when it narrates the system.
import type { Game } from './game';
import { SystemToast } from '../ui/toasts';

/** NarratorStatus in the order the option cycles through */
export const NARRATOR_STATUS = ['off', 'all', 'chat', 'system'];

export class Narrator {
  constructor(private game: Game) {}
  /** Narrator.active: whether this browser can speak */
  get active(): boolean { return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined'; }
  private get status() { return this.game.options.narrator; }
  private chatOn() { return this.status === 'all' || this.status === 'chat'; }
  private systemOn() { return this.status === 'all' || this.status === 'system'; }
  /** sayChatQueued: a player's message */
  sayChat(text: string) { if (this.chatOn()) this.say(text, false); }
  /** saySystemChatQueued: a message of the system in the chat */
  saySystemChat(text: string) { if (this.status !== 'off') this.say(text, false); }
  /** saySystemQueued */
  saySystem(text: string) { if (this.systemOn()) this.say(text, false); }
  /** saySystemNow: what was being said stops */
  saySystemNow(text: string) { if (this.systemOn() && text && this.active) { speechSynthesis.cancel(); this.say(text, true); } }
  /** Narrator.say at the voice volume (Options.getFinalSoundSourceVolume(VOICE)) */
  private say(text: string, interrupt: boolean) {
    if (!this.active) return;
    const plain = text.replace(/§#[0-9a-fA-F]{6}|§./g, '').trim();
    if (!plain) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(plain), v = this.game.options.soundVolumes;
    u.volume = Math.min(1, Math.max(0, (v.master ?? 1) * (v.voice ?? 1)));
    speechSynthesis.speak(u);
  }
  clear() { if (this.status !== 'off' && this.active) speechSynthesis.cancel(); }
  /** updateNarratorStatus: the new status is said, and shown in a toast */
  updateStatus() {
    const tr = this.game.uiAssets.tr.bind(this.game.uiAssets), name = tr('options.narrator.' + this.status);
    this.clear();
    this.say(tr('options.narrator') + ' : ' + name, true);
    if (!this.active) SystemToast.addOrUpdate(this.game, 'narrator_toggle', tr('narrator.toast.disabled'), tr('options.narrator.notavailable'));
    else if (this.status === 'off') SystemToast.addOrUpdate(this.game, 'narrator_toggle', tr('narrator.toast.disabled'), null);
    else SystemToast.addOrUpdate(this.game, 'narrator_toggle', tr('narrator.toast.enabled'), name);
  }
  /** KeyboardHandler: Control (Command on a Mac) and B steps through the statuses when the hotkey option allows it */
  cycle() {
    const o = this.game.options;
    o.narrator = NARRATOR_STATUS[(NARRATOR_STATUS.indexOf(o.narrator) + 1) % NARRATOR_STATUS.length];
    o.save();
    this.updateStatus();
  }
}
