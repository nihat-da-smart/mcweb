// LoadingOverlay: the Mojang Studios logo on red (black with the Monochrome Logo option) while the game loads, with the
// progress bar under it; once loaded the bar fades for a second, then the overlay itself fades over the title screen.
// When the resources are loaded again (the resource packs changed) it fades in over the screen first.
import type { Options } from '../engine/options';

const RED = 0xef323d;
export class LoadingOverlay {
  private progress = 0; private actual = 0; private fadeOutStart = -1; private logo: HTMLImageElement | null = null; private raf = 0;
  /** gone: faded out completely (Minecraft.setOverlay(null)) */
  done = false;
  /** fadeIn: over a screen, the overlay fades in first (a reload of the resources), and stays at least a second */
  private fadeInStart = -1; private loaded = false; private onLoaded: (() => void) | null = null;
  constructor(private canvas: HTMLCanvasElement, private options: Options, private fadeIn = false) {}
  /** the logo alone, for an overlay the game's frames draw from the start (a reload) */
  async prepare() { try { const i = new Image(); i.src = 'ui/mojangstudios.png'; await i.decode(); this.logo = i; } catch { /* the colour and the bar alone */ } }
  /** registerTextures: the logo comes first of all, so that it shows while the rest loads */
  async start() {
    try { const i = new Image(); i.src = 'ui/mojangstudios.png'; await i.decode(); this.logo = i; } catch { /* no logo: the colour and the bar alone */ }
    const loop = () => { if (this.fadeOutStart >= 0) return; this.drawAlone(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  /** ReloadInstance.getActualProgress */
  setProgress(p: number) { this.actual = Math.min(1, Math.max(0, p)); }
  /** tick: the loading is done, the fade begins (from now on the game's frames draw the overlay over the title); `then` once it does */
  finish(then?: () => void) {
    this.actual = 1; this.loaded = true; if (then) this.onLoaded = then;
    if (this.fadeOutStart < 0 && this.readyToFadeOut()) this.beginFadeOut();
  }
  /** isReadyToFadeOut: one that faded in stays at least a second */
  private readyToFadeOut() { return !this.fadeIn || (this.fadeInStart >= 0 && performance.now() - this.fadeInStart >= 1000); }
  private beginFadeOut() { this.fadeOutStart = performance.now(); cancelAnimationFrame(this.raf); const f = this.onLoaded; this.onLoaded = null; f?.(); }
  private get brand() { return this.options.darkMojangStudiosBackground ? 0x000000 : RED; }
  /** the GUI scale the game will use (Window.calculateScale) */
  private scale(w: number, h: number) { let s = 1; const o = this.options.guiScale; while (s !== o && s < w && s < h && w / (s + 1) >= 320 && h / (s + 1) >= 240) s++; return s; }
  /** before the game draws anything: the whole window in the brand colour */
  private drawAlone() {
    const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.floor(c.clientWidth * dpr), h = Math.floor(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d')!, sc = this.scale(w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); ctx.setTransform(sc, 0, 0, sc, 0, 0);
    this.draw(ctx, Math.floor(w / sc), Math.floor(h / sc));
  }
  /** extractRenderState over what the game drew (in GUI units, the context already scaled) */
  draw(ctx: CanvasRenderingContext2D, width: number, height: number) {
    let now = performance.now();
    if (this.fadeIn && this.fadeInStart < 0) this.fadeInStart = now;
    // (tick: the reload done and the overlay up long enough, the fade out begins)
    if (this.loaded && this.fadeOutStart < 0 && this.readyToFadeOut()) { this.beginFadeOut(); now = performance.now(); }
    const fadeOut = this.fadeOutStart >= 0 ? (now - this.fadeOutStart) / 1000 : -1, fadeIn = this.fadeInStart >= 0 ? (now - this.fadeInStart) / 500 : -1;
    const rgb = (a: number) => `rgba(${(this.brand >> 16) & 255},${(this.brand >> 8) & 255},${this.brand & 255},${a})`;
    let logoAlpha = 1;
    if (fadeOut >= 1) {
      const a = Math.ceil((1 - Math.min(Math.max(fadeOut - 1, 0), 1)) * 255) / 255;
      ctx.fillStyle = rgb(a); ctx.fillRect(0, 0, width, height);
      logoAlpha = 1 - Math.min(Math.max(fadeOut - 1, 0), 1);
    } else if (this.fadeIn) {
      ctx.fillStyle = rgb(Math.ceil(Math.min(Math.max(fadeIn, 0.15), 1) * 255) / 255); ctx.fillRect(0, 0, width, height);
      logoAlpha = Math.min(Math.max(fadeIn, 0), 1);
    } else { ctx.fillStyle = rgb(1); ctx.fillRect(0, 0, width, height); }
    // the logo: its left half is the top of the texture, its right half the bottom, overlapping by an eighth of a pixel
    const cx = Math.trunc(width * 0.5), cy = Math.trunc(height * 0.5), lh = Math.min(width * 0.75, height) * 0.25, half = Math.trunc(lh * 0.5), lw = Math.trunc(lh * 4 * 0.5);
    const im = this.logo;
    if (im && logoAlpha > 0) {
      const k = im.width / 120, old = ctx.globalAlpha; ctx.globalAlpha = old * logoAlpha; ctx.imageSmoothingEnabled = true;
      ctx.drawImage(im, 0, 0, 120 * k, 60 * k, cx - lw + 0.0625 * (lw / 120), cy - half, lw, Math.trunc(lh));
      ctx.drawImage(im, 0, 60 * k, 120 * k, 60 * k, cx - 0.0625 * (lw / 120), cy - half, lw, Math.trunc(lh));
      ctx.globalAlpha = old; ctx.imageSmoothingEnabled = false;
    }
    // the bar: its progress smoothed a little every frame, fading in the first second after the loading
    const barY = Math.trunc(height * 0.8325);
    this.progress = Math.min(Math.max(this.progress * 0.95 + this.actual * 0.050000012, 0), 1);
    if (fadeOut < 1) this.bar(ctx, Math.trunc(width / 2) - lw, barY - 5, Math.trunc(width / 2) + lw, barY + 5, 1 - Math.min(Math.max(fadeOut, 0), 1));
    if (fadeOut >= 2) this.done = true;
  }
  /** extractProgressBar: the filling and the white frame */
  private bar(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, fade: number) {
    const w = Math.ceil((x1 - x0 - 2) * this.progress);
    ctx.fillStyle = `rgba(255,255,255,${Math.round(fade * 255) / 255})`;
    ctx.fillRect(x0 + 2, y0 + 2, w - 2, y1 - y0 - 4);
    ctx.fillRect(x0 + 1, y0, x1 - x0 - 2, 1); ctx.fillRect(x0 + 1, y1, x1 - x0 - 2, -1);
    ctx.fillRect(x0, y0, 1, y1 - y0); ctx.fillRect(x1, y0, -1, y1 - y0);
  }
}
