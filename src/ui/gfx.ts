// 2D drawing helper in GUI units (GuiGraphics equivalent) on top of a canvas scaled by the GUI scale.
import type { UiAssets } from './assets';

export class Gfx {
  scale = 2; width = 0; height = 0;
  constructor(public ctx: CanvasRenderingContext2D, public a: UiAssets) {}
  a_dpr() { return Math.min(window.devicePixelRatio || 1, 2); }
  begin(pxW: number, pxH: number, scale: number) {
    this.scale = scale; this.width = Math.floor(pxW / scale); this.height = Math.floor(pxH / scale);
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pxW, pxH); c.imageSmoothingEnabled = false; c.globalAlpha = 1;
    c.setTransform(scale, 0, 0, scale, 0, 0);
  }
  fill(x: number, y: number, w: number, h: number, argb: number) {
    const c = this.ctx; c.fillStyle = `rgba(${(argb >> 16) & 255},${(argb >> 8) & 255},${argb & 255},${((argb >>> 24) & 255) / 255})`; c.fillRect(x, y, w, h);
  }
  gradient(x: number, y: number, w: number, h: number, top: number, bottom: number) {
    const c = this.ctx, g = c.createLinearGradient(0, y, 0, y + h), col = (v: number) => `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${((v >>> 24) & 255) / 255})`;
    g.addColorStop(0, col(top)); g.addColorStop(1, col(bottom)); c.fillStyle = g; c.fillRect(x, y, w, h);
  }
  image(im: CanvasImageSource, x: number, y: number, w: number, h: number, sx: number, sy: number, sw: number, sh: number) { this.ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h); }
  /** tile a texture over an area (texture pixels map to tile x tile GUI units) */
  tiled(im: HTMLImageElement, x: number, y: number, w: number, h: number, tile = 32) {
    for (let yy = 0; yy < h; yy += tile) for (let xx = 0; xx < w; xx += tile) { const tw = Math.min(tile, w - xx), th = Math.min(tile, h - yy); this.ctx.drawImage(im, 0, 0, (im.width * tw) / tile, (im.height * th) / tile, x + xx, y + yy, tw, th); }
  }
  sprite(name: string, x: number, y: number, w?: number, h?: number) {
    const r = this.a.sprites[name]; if (!r) return;
    const dw = w ?? r.gw, dh = h ?? r.gh, c = this.ctx, im = this.a.atlas;
    if (!r.nine) { c.drawImage(im, r.x, r.y, r.w, r.h, x, y, dw, dh); return; }
    // nine-slice: corners fixed, edges and centre tiled (the game tiles, it does not stretch)
    const [bl, bt, br, bb] = r.nine, kx = r.w / r.gw, ky = r.h / r.gh;
    const cols = [[0, bl, x, bl], [bl, r.gw - bl - br, x + bl, dw - bl - br], [r.gw - br, br, x + dw - br, br]], rows = [[0, bt, y, bt], [bt, r.gh - bt - bb, y + bt, dh - bt - bb], [r.gh - bb, bb, y + dh - bb, bb]];
    for (const [sy, sh, dy, dhh] of rows) for (const [sx, sw, dx, dww] of cols) {
      if (dww <= 0 || dhh <= 0 || sw <= 0 || sh <= 0) continue;
      for (let oy = 0; oy < dhh; oy += sh) for (let ox = 0; ox < dww; ox += sw) {
        const pw = Math.min(sw, dww - ox), ph = Math.min(sh, dhh - oy);
        c.drawImage(im, r.x + sx * kx, r.y + sy * ky, pw * kx, ph * ky, dx + ox, dy + oy, pw, ph);
      }
    }
  }
  private run(s: string, x: number, y: number, rgb: number) {
    const sheets = this.a.fontSheets(rgb), c = this.ctx;
    for (const ch of s) {
      if (ch === ' ') { x += this.a.space; continue; }
      const g = this.a.glyphs[ch]; if (!g) { x += 6; continue; }
      c.drawImage(sheets[g[0]], g[1], g[2], g[3], g[4], x, y + 7 - g[6], g[3] * g[7], g[4] * g[7]);
      x += g[5];
    }
  }
  /** draws text; returns its width. color is 0xRRGGBB, alpha 0..1 */
  text(s: string, x: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1): number {
    const c = this.ctx, old = c.globalAlpha; c.globalAlpha = old * alpha;
    if (shadow) this.run(s, x + 1, y + 1, ((((rgb >> 16) & 255) >> 2) << 16) | ((((rgb >> 8) & 255) >> 2) << 8) | ((rgb & 255) >> 2));
    this.run(s, x, y, rgb); c.globalAlpha = old;
    return this.a.textWidth(s);
  }
  centered(s: string, cx: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1) { this.text(s, cx - this.a.textWidth(s) / 2, y, rgb, shadow, alpha); }
  right(s: string, rx: number, y: number, rgb = 0xffffff, shadow = true) { this.text(s, rx - this.a.textWidth(s), y, rgb, shadow); }
}
