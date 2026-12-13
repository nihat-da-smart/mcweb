// ToastManager: the notices that slide in from the right at the top of the screen, five slots of 32 units, the next one
// waiting for room. TutorialToast (the hints of the tutorial, with a progress bar), NowPlayingToast (the name of the song
// that started, from the left, also shown on the pause screen).
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';

export type Visibility = 'show' | 'hide';
/** Toast */
export interface Toast {
  /** getWantedVisibility */
  wanted(): Visibility;
  /** update: with how long the toast has been fully in view, in milliseconds */
  update(manager: ToastManager, fullyVisibleFor: number): void;
  render(g: Gfx, fullyVisibleFor: number): void;
  /** getSoundEvent: played when it comes in (once per update for toasts of the same sound) */
  sound?(): string | null;
  /** getToken: toasts of a kind with the same token are one (ToastManager.getToast) */
  token?: unknown;
  width(): number; height(): number;
  xPos?(screenWidth: number, visiblePortion: number): number;
  yPos?(firstSlot: number): number;
  onFinishedRendering?(): void;
}
const SLOTS = 5, SLIDE = 600;
const now = () => performance.now();

/** ToastManager.ToastInstance: a toast on screen, sliding in, staying, sliding out */
class ToastInstance<T extends Toast> {
  private animationStart = -1; private fullyVisibleAt = -1; visibility: Visibility = 'hide'; private fullyVisibleFor = 0; private portion = 0;
  finished = false;
  constructor(readonly toast: T, readonly firstSlot: number, readonly slots: number) { this.reset(); }
  reset() { this.animationStart = -1; this.fullyVisibleAt = -1; this.visibility = 'hide'; this.fullyVisibleFor = 0; this.portion = 0; this.finished = false; }
  private calculatePortion(t: number) {
    let p = Math.min(Math.max(Math.fround((t - this.animationStart) / SLIDE), 0), 1); p *= p;
    this.portion = this.visibility === 'hide' ? 1 - p : p;
  }
  update(manager: ToastManager) {
    const t = now();
    if (this.animationStart === -1) { this.animationStart = t; this.visibility = 'show'; }
    if (this.visibility === 'show' && t - this.animationStart <= SLIDE) this.fullyVisibleAt = t;
    this.fullyVisibleFor = t - this.fullyVisibleAt;
    this.calculatePortion(t);
    this.toast.update(manager, this.fullyVisibleFor);
    const wanted = this.toast.wanted();
    if (wanted !== this.visibility) { this.animationStart = t - Math.trunc((1 - this.portion) * SLIDE); this.visibility = wanted; }
    const was = this.finished;
    this.finished = this.visibility === 'hide' && t - this.animationStart > SLIDE;
    if (this.finished && !was) this.toast.onFinishedRendering?.();
  }
  render(g: Gfx, screenWidth: number) {
    if (this.finished) return;
    const x = this.toast.xPos ? this.toast.xPos(screenWidth, this.portion) : screenWidth - this.toast.width() * this.portion;
    const y = this.toast.yPos ? this.toast.yPos(this.firstSlot) : this.firstSlot * this.toast.height();
    const c = g.ctx; c.save(); c.translate(x, y); this.toast.render(g, this.fullyVisibleFor); c.restore();
  }
}

export class ToastManager {
  private visible: ToastInstance<Toast>[] = [];
  private occupied: boolean[] = new Array(SLOTS).fill(false);
  private queued: Toast[] = [];
  private nowPlaying: ToastInstance<NowPlayingToast> | null = null;
  constructor(readonly game: Game) {}
  /** NotificationDisplayTimeMultiplier: the notification time option */
  get displayTime(): number { return this.game.options.notificationDisplayTime; }
  private playUi(event: string) { this.game.sounds.play(event, 1, 1); }
  /** ToastManager.update, every frame */
  update() {
    let changedSound = false;
    this.visible = this.visible.filter((t) => {
      const before = t.visibility;
      t.update(this);
      // Toast.Visibility.playSound: the toast whooshes in or out (one sound for all that change together)
      if (t.visibility !== before && !changedSound) { changedSound = true; this.playUi(t.visibility === 'show' ? 'ui.toast.in' : 'ui.toast.out'); }
      if (t.finished) { for (let i = t.firstSlot; i < t.firstSlot + t.slots; i++) this.occupied[i] = false; return false; }
      return true;
    });
    if (this.queued.length && this.freeSlots() > 0) {
      const played = new Set<string>();
      this.queued = this.queued.filter((toast) => {
        const n = Math.max(1, Math.ceil(toast.height() / 32)), first = this.findFree(n);
        if (first === -1) return true;
        this.visible.push(new ToastInstance(toast, first, n));
        for (let i = first; i < first + n; i++) this.occupied[i] = true;
        const s = toast.sound?.();
        if (s && !played.has(s)) { played.add(s); this.playUi(s); }
        return false;
      });
    }
    this.nowPlaying?.update(this);
  }
  /** ToastManager.extractRenderState: on top of everything, unless the interface is hidden */
  render(g: Gfx) {
    if (this.game.options.hideGui) return;
    for (const t of this.visible) t.render(g, g.width);
    // the music toast shows except over the pause screen (which shows it itself)
    const scr = this.game.ui.screen as { isPause?: boolean } | null;
    if (this.game.options.musicToast === 'pause_and_toast' && this.nowPlaying && !scr?.isPause) this.nowPlaying.render(g, g.width);
  }
  private freeSlots() { return this.occupied.filter((o) => !o).length; }
  /** findFreeSlotsIndex: the first run of free slots that is long enough */
  private findFree(n: number): number {
    if (this.freeSlots() < n) return -1;
    let run = 0;
    for (let i = 0; i < SLOTS; i++) { if (this.occupied[i]) run = 0; else if (++run === n) return i + 1 - run; }
    return -1;
  }
  /** getToast: a toast of a kind with a token, on screen or waiting */
  get<T extends Toast>(kind: new (...a: never[]) => T, token: unknown): T | null {
    for (const t of this.visible) if (t.toast instanceof kind && t.toast.token === token) return t.toast;
    for (const t of this.queued) if (t instanceof kind && t.token === token) return t;
    return null;
  }
  add(t: Toast) { this.queued.push(t); }
  clear() { this.occupied.fill(false); this.visible = []; this.queued = []; }
  /** setMusicToastDisplayState and initializeMusicToast */
  setMusicToastState(state: string) {
    if (state === 'never') { this.nowPlaying = null; return; }
    this.nowPlaying = new ToastInstance(new NowPlayingToast(this.game), 0, 0);
    if (state === 'pause_and_toast' && this.game.sounds.musicVolume * this.game.sounds.masterVolume > 0) this.nowPlaying.toast.show(this.displayTime);
  }
  /** showNowPlayingToast: a song started */
  showNowPlaying() { if (this.nowPlaying) { this.nowPlaying.reset(); this.nowPlaying.toast.show(this.displayTime); } }
  /** hideNowPlayingToast: the song was stopped */
  hideNowPlaying() { if (this.nowPlaying) this.nowPlaying.toast.wantedVisibility = 'hide'; }
}

/**
 * SystemToast: a yellow title and a white message (each broken at 200 units) on the system background, at least 160
 * units of text wide; it goes after its time (five seconds by default) since it was last changed. Toasts of one id are one.
 */
export class SystemToast implements Toast {
  private titleLines: string[] = []; private messageLines: string[] = []; private w = 190;
  private lastChanged = 0; private changed = false; private forceHidden = false; private visibility: Visibility = 'hide';
  constructor(private game: Game, readonly token: string, title: string, message: string | null, private displayTime = 5000) { this.set(title, message); }
  private set(title: string, message: string | null) {
    const g = this.game.ui.g;
    this.titleLines = g.wrap(title, 200); this.messageLines = message === null ? [] : g.wrap(message, 200);
    // recalculateWidth: the widest line, at least 160, and 30 more
    this.w = Math.max(160, ...[...this.titleLines, ...this.messageLines].map((l) => g.formattedWidth(l))) + 30;
  }
  /** SystemToast.addOrUpdate: the toast of the id on screen takes the new text, else a new one comes */
  static addOrUpdate(game: Game, id: string, title: string, message: string | null) {
    const t = game.toasts.get(SystemToast, id);
    if (t) { t.set(title, message); t.changed = true; } else game.toasts.add(new SystemToast(game, id, title, message));
  }
  forceHide() { this.forceHidden = true; }
  /** SystemToast.forceHide: the toast of the id goes now */
  static forceHide(game: Game, id: string) { game.toasts.get(SystemToast, id)?.forceHide(); }
  wanted() { return this.visibility; }
  update(m: ToastManager, visibleFor: number) {
    if (this.changed) { this.lastChanged = visibleFor; this.changed = false; }
    this.visibility = !this.forceHidden && visibleFor - this.lastChanged < this.displayTime * m.displayTime ? 'show' : 'hide';
  }
  width() { return this.w; }
  height() { return 20 + (this.titleLines.length - 1) * 12 + Math.max(this.messageLines.length, 1) * 12; }
  render(g: Gfx) {
    g.sprite('toast/system', 0, 0, this.width(), this.height());
    const lines = (list: string[], y: number, color: number) => list.forEach((l, i) => g.formatted(l, 18, y + i * 12, color, false));
    if (!this.messageLines.length) lines(this.titleLines, 12, 0xffff00);
    else { lines(this.titleLines, 7, 0xffff00); lines(this.messageLines, 7 + this.titleLines.length * 12, 0xffffff); }
  }
}

/** TutorialToast.Icons */
export type TutorialIcon = 'movement_keys' | 'mouse' | 'tree' | 'recipe_book' | 'wooden_planks' | 'social_interactions' | 'right_click';
/** TutorialToast: an icon, a purple title and a black message, and a progress bar that catches up smoothly */
export class TutorialToast implements Toast {
  private lines: { text: string; color: number }[] = [];
  private visibility: Visibility = 'show'; private lastSmoothing = 0; private smoothed = 0; private progress = 0;
  constructor(g: Gfx, private icon: TutorialIcon, title: string, message: string | null, private progressable: boolean, private timeToDisplay = 0) {
    for (const l of g.wrap(title, 126)) this.lines.push({ text: l, color: 0x500050 });
    if (message !== null) for (const l of g.wrap(message, 126)) this.lines.push({ text: l, color: 0x000000 });
  }
  wanted() { return this.visibility; }
  update(_m: ToastManager, visibleFor: number) {
    if (this.timeToDisplay > 0) {
      this.progress = Math.min(visibleFor / this.timeToDisplay, 1); this.smoothed = this.progress; this.lastSmoothing = visibleFor;
      if (visibleFor > this.timeToDisplay) this.hide();
    } else if (this.progressable) {
      // Mth.clampedLerp over a tenth of a second
      const f = (visibleFor - this.lastSmoothing) / 100;
      this.smoothed = f < 0 ? this.smoothed : f > 1 ? this.progress : this.smoothed + f * (this.progress - this.smoothed);
      this.lastSmoothing = visibleFor;
    }
  }
  width() { return 160; }
  private contentHeight() { return Math.max(this.lines.length, 2) * 11; }
  height() { return 7 + this.contentHeight() + 3; }
  render(g: Gfx) {
    const h = this.height();
    g.sprite('toast/tutorial', 0, 0, this.width(), h);
    // (Icons.SOCIAL_INTERACTIONS: 26.4 shows the pause menu's Other Players icon)
    g.sprite(this.icon === 'social_interactions' ? 'pause_menu/other_players' : 'toast/' + this.icon, 6, 6, 20, 20);
    const top = 7 + Math.trunc((this.contentHeight() - this.lines.length * 11) / 2);
    this.lines.forEach((l, i) => g.formatted(l.text, 30, top + i * 11, l.color, false));
    if (this.progressable) {
      const y = h - 4;
      g.fill(3, y, 154, 1, 0xffffffff);
      g.fill(3, y, Math.trunc(154 * this.smoothed), 1, this.progress >= this.smoothed ? 0xff005500 : 0xff550000);
    }
  }
  hide() { this.visibility = 'hide'; }
  updateProgress(p: number) { this.progress = p; }
}

/** ColorLerper.Type.MUSIC_NOTE: the dyes the notes run through, a second and a half each, brightened a quarter */
const NOTE_DYES = [0xf9fffe, 0x9d9d97, 0x3ab3da, 0x3c44aa, 0x169c9c, 0x5e7c16, 0x80c71f, 0xfed83d, 0xf9801d, 0xf38baa, 0xb02e26, 0xc74ebd];
const noteColor = (dye: number, i: number) => {
  if (i === 0) return 0xe6e6e6;
  const ch = (s: number) => Math.min(Math.max(Math.floor(((dye >> s) & 255) * 1.25), 0), 255);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
/** NowPlayingToast: the notes in changing colours and "Now Playing" with the song's name, five seconds from the left */
export class NowPlayingToast implements Toast {
  wantedVisibility: Visibility = 'hide';
  private updating = false; private mult = 1;
  private static colorTick = 0; private static lastColorChange = 0; private static color = 0xffffff;
  constructor(private game: Game) {}
  /** getCurrentSongName: the translation key of the music playing (music/game/x becomes music.game.x) */
  static songKey(game: Game): string | null { const k = game.sounds.currentMusicKey; return k ? k.replace(/\//g, '.') : null; }
  /** tickMusicNotes: the colour moves on every 25 milliseconds while a song plays */
  static tickNotes(game: Game) {
    if (!NowPlayingToast.songKey(game)) return;
    const t = Date.now();
    if (t > NowPlayingToast.lastColorChange + 25) {
      const n = ++NowPlayingToast.colorTick, v = Math.trunc(n / 30), c1 = v % 12, c2 = (v + 1) % 12, sub = (n % 30) / 30;
      const a = noteColor(NOTE_DYES[c1], c1), b = noteColor(NOTE_DYES[c2], c2), li = (s: number) => { const x = (a >> s) & 255; return x + Math.floor(sub * (((b >> s) & 255) - x)); };
      NowPlayingToast.color = (li(16) << 16) | (li(8) << 8) | li(0); NowPlayingToast.lastColorChange = t;
    }
  }
  private static text(game: Game): string { const k = NowPlayingToast.songKey(game); return k ? game.uiAssets.tr(k) : ''; }
  /** getWidth */
  static widthOf(g: Gfx, game: Game): number { return 30 + g.a.textWidth(NowPlayingToast.text(game)) + 7; }
  /** extractToast: also drawn at the top left of the pause screen */
  static draw(g: Gfx, game: Game) {
    if (!NowPlayingToast.songKey(game)) return;
    g.sprite('toast/now_playing', 0, 0, NowPlayingToast.widthOf(g, game), 30);
    // the music notes icon is a strip of eight frames, two ticks each, tinted
    const sp = g.a.sprites['icon/music_notes'];
    if (sp) {
      const frames = Math.max(1, Math.round(sp.h / (sp.w || 16))), f = Math.floor(game.uiTicks / 2) % frames, fh = sp.h / frames;
      g.tinted(g.a.atlas, 7, 7, 16, 16, sp.x, sp.y + f * fh, sp.w, fh, NowPlayingToast.color);
    }
    g.text(NowPlayingToast.text(game), 30, 15 - 4, 0xd3d3d3);
  }
  show(mult: number) { this.updating = true; this.mult = mult; this.wantedVisibility = 'show'; }
  wanted() { return this.wantedVisibility; }
  update(_m: ToastManager, visibleFor: number) {
    if (!this.updating) return;
    this.wantedVisibility = visibleFor < 5000 * this.mult ? 'show' : 'hide';
    NowPlayingToast.tickNotes(this.game);
  }
  render(g: Gfx) { NowPlayingToast.draw(g, this.game); }
  onFinishedRendering() { this.updating = false; }
  width() { return 30 + this.game.ui.g.a.textWidth(NowPlayingToast.text(this.game)) + 7; }
  height() { return 30; }
  xPos(_w: number, portion: number) { return this.width() * portion - this.width(); }
  yPos() { return 0; }
}
