// Font.drawInBatch in the world: the glyphs of the bitmap font as quads in the units of the pose (a pixel of the font
// each), coloured and lit like the rest of what is drawn there, with the depth bias of Font.DisplayMode.POLYGON_OFFSET so
// that they lie on a surface without fighting it. Font.drawInBatch8xOutline draws the outline of glowing sign text.
import type { UiAssets } from '../ui/assets';
import { EntityBatches, SHADOW } from './geom';
import type { Pose } from './pose';

const QUAD = [0, 1, 2, 0, 2, 3];
/** the name the renderer knows a sheet of the font by */
export const fontSheet = (k: number) => '@font' + k;

export class WorldText {
  constructor(private a: UiAssets) {}
  /** Font.width */
  width(s: string): number { return this.a.textWidth(s); }
  /** the longest start of the text that fits the width (Font.split, first line, for a single word line) */
  fit(s: string, max: number): string { let w = 0, out = ''; for (const ch of s) { w += this.width(ch); if (w > max) break; out += ch; } return out; }
  /**
   * The text from x, y (the top of the line): argb as the game passes it, made opaque when it has no alpha (Font.adjustColor);
   * `outline` (also argb) goes around the text a unit out in the eight directions first.
   */
  draw(out: EntityBatches, P: Pose, s: string, x: number, y: number, argb: number, lw: number, outline = 0) {
    if (outline) for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) if (ox || oy) this.run(out, P, s, x + ox, y + oy, outline, lw);
    this.run(out, P, s, x, y, argb, lw);
  }
  private run(out: EntityBatches, P: Pose, s: string, x: number, y: number, argb: number, lw: number) {
    const a = this.a, m = P.m;
    if (((argb >>> 24) & 0xfc) === 0) argb = (argb | 0xff000000) >>> 0;
    // the vertex colour: alpha, blue, green, red from the top byte down
    const col = ((((argb >>> 24) & 255) << 24) | ((argb & 255) << 16) | (argb & 0xff00) | ((argb >>> 16) & 255)) >>> 0;
    for (const ch of s) {
      if (ch === ' ') { x += a.space; continue; }
      const g = a.glyphs[ch], sheet = g ? a.sheets[g[0]] : null; if (!g || !sheet) { x += 6; continue; }
      // the columns the glyph fills (as the GUI draws it): the rest of its cell on the sheet is empty
      const sw = Math.min(g[3], Math.ceil((g[5] - 0.5) / g[7])), W = sheet.width, H = sheet.height;
      const x0 = x, x1 = x + sw * g[7], y0 = y + 7 - g[6], y1 = y0 + g[4] * g[7], u0 = g[1] / W, u1 = (g[1] + sw) / W, v0 = g[2] / H, v1 = (g[2] + g[4]) / H;
      const b = out.get(fontSheet(g[0]), SHADOW), q = [[x0, y0, u0, v0], [x0, y1, u0, v1], [x1, y1, u1, v1], [x1, y0, u1, v0]];
      for (const k of QUAD) { const [px, py, u, v] = q[k]; b.vert(m[0] * px + m[4] * py + m[12], m[1] * px + m[5] * py + m[13], m[2] * px + m[6] * py + m[14], u, v, col, lw); }
      x += g[5];
    }
  }
}
