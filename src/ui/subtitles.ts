// SubtitleOverlay: the closed captions of the sounds that are heard, stacked in the bottom right corner, each fading from
// white to grey and with an arrow towards a sound that is not in view.
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';

/** SubtitleOverlay.DISPLAY_TIME and LOOPING_DISPLAY_FULL_BRIGHTNESS_TIME, in milliseconds */
const DISPLAY_TIME = 3000, LOOPING_FULL_TIME = 500;
/** SubtitleOverlay.SoundPlayedAt: where and when (Util.getMillis) the sound was last heard */
interface PlayedAt { x: number; y: number; z: number; time: number; }

/** SubtitleOverlay.Subtitle: one caption, with the places its sound was heard at lately */
class Subtitle {
  readonly playedAt: PlayedAt[] = [];
  constructor(readonly key: string, readonly range: number, x: number, y: number, z: number, readonly looping: boolean, now: number) {
    this.playedAt.push({ x, y, z, time: now });
  }
  /** getBrightness: full at first (half a second longer for a looping sound), then down to 75 over the display time */
  brightness(c: PlayedAt, mult: number, now: number): number {
    const full = this.looping ? LOOPING_FULL_TIME : 0;
    const f = Math.fround(Math.fround(Math.max(0, now - c.time - full)) / Math.fround((DISPLAY_TIME - full) * mult));
    // Mth.clampedLerp(f, 255, 75)
    return Math.floor(f < 0 ? 255 : f > 1 ? 75 : Math.fround(255 + f * (75 - 255)));
  }
  /** getBestSubtitleCandidate: the only place, or the latest of those in range (the farthest of the latest) */
  best(px: number, py: number, pz: number): PlayedAt | null {
    if (!this.playedAt.length) return null;
    if (this.playedAt.length === 1) return this.playedAt[0];
    let out: PlayedAt | null = null, outD = 0;
    for (const p of this.playedAt) {
      const d = Math.hypot(p.x - px, p.y - py, p.z - pz);
      if (!(d * d < this.range * this.range)) continue;
      // Stream.max with comparingLong(time).thenComparingDouble(distance): the first of equal ones stays
      if (!out || p.time > out.time || (p.time === out.time && d > outD)) { out = p; outD = d; }
    }
    return out;
  }
  /** refresh: heard again, here (an older entry at the very same place goes) */
  refresh(x: number, y: number, z: number, now: number) {
    for (let i = this.playedAt.length - 1; i >= 0; i--) { const p = this.playedAt[i]; if (p.x === x && p.y === y && p.z === z) this.playedAt.splice(i, 1); }
    this.playedAt.push({ x, y, z, time: now });
  }
  /** isAudibleFrom: a sound heard everywhere always is, others when the camera is within range of where they were */
  audibleFrom(px: number, py: number, pz: number): boolean {
    if (!Number.isFinite(this.range)) return true;
    const c = this.best(px, py, pz); if (!c) return false;
    const dx = c.x - px, dy = c.y - py, dz = c.z - pz;
    return dx * dx + dy * dy + dz * dz < this.range * this.range;
  }
  /** purgeOldInstances */
  purge(maxAge: number, now: number) { for (let i = this.playedAt.length - 1; i >= 0; i--) if (now - this.playedAt[i].time > maxAge) this.playedAt.splice(i, 1); }
}

export class SubtitleOverlay {
  private readonly subtitles: Subtitle[] = [];
  private readonly audible: Subtitle[] = [];
  private listening = false;
  constructor(private game: Game) {}
  /** Util.getMillis */
  private now(): number { return performance.now(); }
  /** onPlaySound: a sound with a caption started; the same caption is refreshed instead of shown twice */
  private readonly hear = (key: string, range: number, x: number, y: number, z: number, looping: boolean) => {
    const now = this.now();
    for (const s of this.subtitles) if (s.key === key) { s.refresh(x, y, z, now); return; }
    this.subtitles.push(new Subtitle(key, range, x, y, z, looping, now));
  };
  /** the captions on screen now (tests) */
  get shown(): string[] {
    const t = this.game.sounds.listenerTransform();
    return this.subtitles.filter((s) => s.playedAt.length && s.audibleFrom(t.x, t.y, t.z)).map((s) => s.key);
  }
  /** extractRenderState: listens while closed captions are on, then draws the captions that are still heard */
  render(g: Gfx) {
    const game = this.game, o = game.options, sounds = game.sounds;
    if (!this.listening && o.showSubtitles) { sounds.captionListener = this.hear; this.listening = true; }
    else if (this.listening && !o.showSubtitles) { if (sounds.captionListener === this.hear) sounds.captionListener = null; this.listening = false; }
    if (!this.listening) return;
    const t = sounds.listenerTransform(), mult = o.notificationDisplayTime, now = this.now(), a = g.a;
    const tr = (key: string) => game.uiAssets.tr(key);
    this.audible.length = 0;
    let width = 0;
    for (const s of this.subtitles) {
      if (s.playedAt.length) s.purge(DISPLAY_TIME * mult, now);
      if (s.audibleFrom(t.x, t.y, t.z) && s.playedAt.length) { this.audible.push(s); width = Math.max(width, a.textWidth(tr(s.key))); }
    }
    if (!this.audible.length) return;
    width += a.textWidth('<') + a.textWidth(' ') + a.textWidth('>') + a.textWidth(' ');
    // Options.getBackgroundColor(0.8): black, at 0.8 or the text background opacity when that is set for all text
    const alpha = Math.floor(Math.fround(o.backgroundForChatOnly ? 0.8 : o.textBackgroundOpacity) * 255), bg = ((alpha << 24) >>> 0);
    const halfWidth = Math.trunc(width / 2), height = 9, halfHeight = Math.trunc(height / 2);
    let row = 0;
    for (const s of this.audible) {
      const text = tr(s.key), c = s.best(t.x, t.y, t.z);
      if (!c) continue;
      // Vec3.normalize: no direction at all when the sound is right at the camera
      let dx = c.x - t.x, dy = c.y - t.y, dz = c.z - t.z; const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l < 1.0e-5) dx = dy = dz = 0; else { dx /= l; dy /= l; dz /= l; }
      const rightness = t.rx * dx + t.ry * dy + t.rz * dz, forwardness = t.fx * dx + t.fy * dy + t.fz * dz, inView = forwardness > 0.5;
      const textWidth = a.textWidth(text), b = s.brightness(c, mult, now), color = (b << 16) | (b << 8) | b;
      const ox = g.width - halfWidth - 2, oy = g.height - 35 - row * (height + 1);
      g.fill(ox - halfWidth - 1, oy - halfHeight - 1, 2 * halfWidth + 2, 2 * halfHeight + 2, bg);
      if (!inView) {
        if (rightness > 0) g.text('>', ox + halfWidth - a.textWidth('>'), oy - halfHeight, color);
        else if (rightness < 0) g.text('<', ox - halfWidth, oy - halfHeight, color);
      }
      g.text(text, ox + Math.trunc(-textWidth / 2), oy - halfHeight, color);
      row++;
    }
  }
}
