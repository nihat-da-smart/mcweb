// Font.drawInBatch in the world: the glyphs of the bitmap font as quads in the units of the pose (a pixel of the font
// each), coloured and lit like the rest of what is drawn there, with the depth bias of Font.DisplayMode.POLYGON_OFFSET so
// that they lie on a surface without fighting it. Font.drawInBatch8xOutline draws the outline of glowing sign text.
import { Unifont } from '../ui/unifont';
import type { UiAssets } from '../ui/assets';
import { isFontMark } from '../ui/fonts';
import { EntityBatches, SHADOW, SEE_THROUGH, NAME } from './geom';
import { lightWord } from './dynamic';
import type { Pose } from './pose';
import { FORMAT_COLORS } from '../ui/gfx';

const QUAD = [0, 1, 2, 0, 2, 3];
/** the name the renderer knows a sheet of the font by */
export const fontSheet = (k: number) => '@font' + k;

export class WorldText {
  constructor(private a: UiAssets) {}
  /** Font.width (of what is drawn: not the formatting codes; each part in its font) */
  width(s: string): number {
    if (s.indexOf('\u00a7') < 0) return this.a.textWidth(s);
    let w = 0, font = this.a.font;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\u00a7' && i + 1 < s.length) {
        const raw = s.charCodeAt(++i), k = s[i].toLowerCase();
        if (isFontMark(raw)) font = this.a.fonts.ofMark(raw); else if (k === '#') i += 6; else if (k === 'r') font = this.a.font;
        continue;
      }
      const cp = s.codePointAt(i)!; if (cp > 0xffff) i++;
      w += font.advanceAt(cp);
    }
    return w;
  }
  /** the longest start of the text that fits the width (Font.split, first line, for a single word line), its codes kept */
  fit(s: string, max: number): string {
    if (s.indexOf('\u00a7') < 0) { let w = 0, out = ''; for (const ch of s) { w += this.a.font.advance(ch); if (w > max) break; out += ch; } return out; }
    let w = 0, font = this.a.font, i = 0;
    for (; i < s.length; i++) {
      if (s[i] === '\u00a7' && i + 1 < s.length) {
        const raw = s.charCodeAt(i + 1), k = s[i + 1].toLowerCase();
        if (isFontMark(raw)) font = this.a.fonts.ofMark(raw); else if (k === 'r') font = this.a.font; else if (k === '#') i += 6;
        i++; continue;
      }
      const cp = s.codePointAt(i)!; w += font.advanceAt(cp); if (w > max) break; if (cp > 0xffff) i++;
    }
    return s.slice(0, i);
  }
  /**
   * The text from x, y (the top of the line): argb as the game passes it, made opaque when it has no alpha (Font.adjustColor);
   * `outline` (also argb) goes around the text a unit out in the eight directions first. With `dropShadow` a copy a unit down
   * and to the right in a quarter of the colour goes behind it, and the text itself a little in front (PlainTextRenderable).
   */
  draw(out: EntityBatches, P: Pose, s: string, x: number, y: number, argb: number, lw: number, outline = 0, mode = SHADOW, dropShadow = false) {
    // (Font.drawInBatch8xOutline: the outline all in its one colour, whatever colours the text's parts have)
    if (outline) for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) if (ox || oy) this.run(out, P, s, x + ox, y + oy, outline, lw, mode, 0, 1, true);
    if (dropShadow) { this.run(out, P, s, x + 1, y + 1, argb, lw, mode, 0, 0.25); this.run(out, P, s, x, y, argb, lw, mode, 0.03); return; }
    this.run(out, P, s, x, y, argb, lw, mode);
  }
  /**
   * NameTagFeatureRenderer: a name over a camera-facing pose (already in text units, y down). Through whatever is in the
   * way it shows faint on a dark plate (Font.DisplayMode.SEE_THROUGH); where nothing is, in white (NORMAL), at a little light
   * at the least (LightTexture.lightCoordsWithEmission). A sneaking mob's name is only drawn the plain way.
   */
  nameTag(out: EntityBatches, P: Pose, name: string, light: number, discrete = false) {
    const w = this.width(name), x = -w / 2, m = P.m, plate = out.get('#white', discrete ? NAME : SEE_THROUGH), lw = lightWord(light);
    // Options.getBackgroundOpacity(0.25): a quarter black behind the text, a unit round it
    const col = 0x3f000000 >>> 0, q = [[x - 1, -1], [x - 1, 9], [x + w, 9], [x + w, -1]];
    for (const k of QUAD) { const [px, py] = q[k]; plate.vert(m[0] * px + m[4] * py + m[12], m[1] * px + m[5] * py + m[13], m[2] * px + m[6] * py + m[14], 0, 0, col, lw); }
    this.run(out, P, name, x, 0, 0x7fffffff, lw, discrete ? NAME : SEE_THROUGH);
    if (!discrete) this.run(out, P, name, x, 0, 0xffffffff, lightWord((light & 0xf0) | Math.max(light & 15, 2)), NAME);
  }
  private run(out: EntityBatches, P: Pose, s: string, x: number, y: number, argb: number, lw: number, mode = SHADOW, z = 0, shade = 1, oneColour = false) {
    const a = this.a, m = P.m;
    if (((argb >>> 24) & 0xfc) === 0) argb = (argb | 0xff000000) >>> 0;
    // the vertex colour: alpha, blue, green, red from the top byte down (ARGB.scaleRGB for a shadow)
    const sc = (v: number) => (shade === 1 ? v & 255 : Math.min(255, Math.trunc((v & 255) * shade)));
    const word = (c: number) => ((((argb >>> 24) & 255) << 24) | (sc(c) << 16) | (sc(c >>> 8) << 8) | sc(c >>> 16)) >>> 0;
    let col = word(argb), font = a.font;
    // (a colour code of the text gives its colour, with the alpha asked for; a font mark its font; the other codes and
    // marks draw nothing)
    for (let i = 0; i < s.length; i++) {
      let ch = s[i];
      if (ch === '\u00a7' && i + 1 < s.length) {
        const raw = s.charCodeAt(i + 1), k = s[i + 1].toLowerCase();
        if (isFontMark(raw)) font = a.fonts.ofMark(raw);
        else if (k === '#') { if (!oneColour) col = word(parseInt(s.slice(i + 2, i + 8), 16)); i += 7; }
        else if (FORMAT_COLORS[k] !== undefined) { if (!oneColour) col = word(FORMAT_COLORS[k]); }
        else if (k === 'r') { col = word(argb); font = a.font; }
        i++; continue;
      }
      const cp = s.codePointAt(i)!; if (cp > 0xffff) { ch = String.fromCodePoint(cp); i++; }
      const ug = font.glyphAt(cp);
      if (ug && !Array.isArray(ug)) {
        // a unifont glyph, from its page once that has come (half size, eight high, its shadow half a unit off)
        const im = a.unifont?.image(ug);
        if (im) {
          const [sx, sy] = Unifont.cellOf(ug, ch.codePointAt(0)!), W = im.width, H = im.height, o = shade !== 1 ? -0.5 : 0;
          const x0 = x + o, x1 = x0 + ug.w / 2, y0 = y + o, y1 = y0 + 8, u0 = sx / W, u1 = (sx + ug.w) / W, v0 = sy / H, v1 = (sy + 16) / H;
          const b = out.get(Unifont.key(ug), mode), q = [[x0, y0, u0, v0], [x0, y1, u0, v1], [x1, y1, u1, v1], [x1, y0, u1, v0]];
          for (const k of QUAD) { const [px, py, u, v] = q[k]; b.vert(m[0] * px + m[4] * py + m[8] * z + m[12], m[1] * px + m[5] * py + m[9] * z + m[13], m[2] * px + m[6] * py + m[10] * z + m[14], u, v, col, lw); }
        }
        x += Unifont.advance(ug); continue;
      }
      const g = ug; if (g && g[0] < 0) { x += g[5]; continue; }
      if (!g) {
        // SpecialGlyphs.MISSING: a box five wide and eight high, six to the next
        const w = out.get('#white', mode);
        for (const [bx, by, bw, bh] of [[0, 0, 5, 1], [0, 7, 5, 1], [0, 1, 1, 6], [4, 1, 1, 6]]) {
          const q = [[x + bx, y + by], [x + bx, y + by + bh], [x + bx + bw, y + by + bh], [x + bx + bw, y + by]];
          for (const k of QUAD) { const [px, py] = q[k]; w.vert(m[0] * px + m[4] * py + m[8] * z + m[12], m[1] * px + m[5] * py + m[9] * z + m[13], m[2] * px + m[6] * py + m[10] * z + m[14], 0, 0, col, lw); }
        }
        x += 6; continue;
      }
      const sheet = a.sheets[g[0]]; if (!sheet) { x += g[5]; continue; }
      // the columns the glyph fills (as the GUI draws it): the rest of a cell of a bitmap sheet is empty; a drawn glyph
      // whole, from its bearings, its shadow its own offset back
      const sw = g[9] ? g[3] : Math.min(g[3], Math.ceil((g[5] - 0.5) / g[7])), W = sheet.width, H = sheet.height, o = shade !== 1 ? (g[10] ?? 1) - 1 : 0;
      const x0 = x + (g[8] ?? 0) + o, x1 = x0 + sw * g[7], y0 = y + 7 - g[6] + o, y1 = y0 + g[4] * g[7], u0 = g[1] / W, u1 = (g[1] + sw) / W, v0 = g[2] / H, v1 = (g[2] + g[4]) / H;
      const b = out.get(fontSheet(g[0]), mode), q = [[x0, y0, u0, v0], [x0, y1, u0, v1], [x1, y1, u1, v1], [x1, y0, u1, v0]];
      for (const k of QUAD) { const [px, py, u, v] = q[k]; b.vert(m[0] * px + m[4] * py + m[8] * z + m[12], m[1] * px + m[5] * py + m[9] * z + m[13], m[2] * px + m[6] * py + m[10] * z + m[14], u, v, col, lw); }
      x += g[5];
    }
  }
}
