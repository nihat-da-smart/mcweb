// 2D drawing helper in GUI units (GuiGraphics equivalent) on top of a canvas scaled by the GUI scale.
import { Unifont, reorderRtl } from './unifont';
import type { UiAssets } from './assets';
/** an item's tooltip_style component (the sprites of its tooltip), if it has one */
export const tooltipStyle = (st: { extra?: Record<string, string> } | null | undefined): string | null => st?.extra?.['minecraft:tooltip_style'] ?? null;

/** ChatFormatting colours by their code */
export const FORMAT_COLORS: Record<string, number> = {
  '0': 0x000000, '1': 0x0000aa, '2': 0x00aa00, '3': 0x00aaaa, '4': 0xaa0000, '5': 0xaa00aa, '6': 0xffaa00, '7': 0xaaaaaa,
  '8': 0x555555, '9': 0x5555ff, a: 0x55ff55, b: 0x55ffff, c: 0xff5555, d: 0xff55ff, e: 0xffff55, f: 0xffffff,
};

/** a picture in a tooltip (the ClientTooltipComponent of a TooltipComponent: what a bundle holds) */
export interface TooltipImage { width: number; height: number; draw(g: Gfx, x: number, y: number, w: number, h: number): void; }
export class Gfx {
  scale = 2; width = 0; height = 0;
  /** the pointer shape asked for while drawing this frame (GuiGraphics.requestCursor), as a CSS cursor name */
  cursor = '';
  requestCursor(c: string) { this.cursor = c; }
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
  private tintCanvas: HTMLCanvasElement | null = null;
  /** blitSprite with a colour: the picture multiplied by it (its transparency kept) */
  tinted(im: CanvasImageSource, x: number, y: number, w: number, h: number, sx: number, sy: number, sw: number, sh: number, rgb: number) {
    const cv = (this.tintCanvas ??= document.createElement('canvas')), pw = Math.max(1, Math.ceil(sw)), ph = Math.max(1, Math.ceil(sh));
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const t = cv.getContext('2d')!; t.imageSmoothingEnabled = false;
    t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, pw, ph); t.drawImage(im, sx, sy, sw, sh, 0, 0, pw, ph);
    t.globalCompositeOperation = 'multiply'; t.fillStyle = '#' + (rgb & 0xffffff).toString(16).padStart(6, '0'); t.fillRect(0, 0, pw, ph);
    t.globalCompositeOperation = 'destination-in'; t.drawImage(im, sx, sy, sw, sh, 0, 0, pw, ph);
    t.globalCompositeOperation = 'source-over';
    this.ctx.drawImage(cv, 0, 0, pw, ph, x, y, w, h);
  }
  /** tile a texture over an area (texture pixels map to tile x tile GUI units) */
  tiled(im: HTMLImageElement, x: number, y: number, w: number, h: number, tile = 32) {
    for (let yy = 0; yy < h; yy += tile) for (let xx = 0; xx < w; xx += tile) { const tw = Math.min(tile, w - xx), th = Math.min(tile, h - yy); this.ctx.drawImage(im, 0, 0, (im.width * tw) / tile, (im.height * th) / tile, x + xx, y + yy, tw, th); }
  }
  /**
   * The position on the device pixel grid nearest to a GUI position. The game only ever draws at whole GUI pixels; a
   * texture drawn between device pixels would pick up a sliver of whatever lies next to it on its sheet (at the odd GUI
   * scales, where half a GUI pixel is not a whole device pixel). Positions under a rotated or skewed transform stay as they are.
   */
  private snap(x: number, y: number): [number, number] {
    const t = this.ctx.getTransform();
    if (t.b !== 0 || t.c !== 0 || t.a === 0 || t.d === 0) return [x, y];
    return [(Math.round(t.a * x + t.e) - t.e) / t.a, (Math.round(t.d * y + t.f) - t.f) / t.d];
  }
  sprite(name: string, x: number, y: number, w?: number, h?: number) {
    const r = this.a.sprites[name]; if (!r) return;
    [x, y] = this.snap(x, y);
    const dw = w ?? r.gw, dh = h ?? r.gh, c = this.ctx, im = this.a.atlas;
    if (!r.nine) { c.drawImage(im, r.x, r.y, r.w, r.h, x, y, dw, dh); return; }
    // nine-slice: corners fixed, edges and centre tiled (the game tiles, it does not stretch); a border is at most half of
    // what is drawn (blitNineSlicedSprite)
    const hw = Math.trunc(dw / 2), hh = Math.trunc(dh / 2), bl = Math.min(r.nine[0], hw), bt = Math.min(r.nine[1], hh), br = Math.min(r.nine[2], hw), bb = Math.min(r.nine[3], hh), kx = r.w / r.gw, ky = r.h / r.gh;
    const cols = [[0, bl, x, bl], [bl, r.gw - bl - br, x + bl, dw - bl - br], [r.gw - br, br, x + dw - br, br]], rows = [[0, bt, y, bt], [bt, r.gh - bt - bb, y + bt, dh - bt - bb], [r.gh - bb, bb, y + dh - bb, bb]];
    for (const [sy, sh, dy, dhh] of rows) for (const [sx, sw, dx, dww] of cols) {
      if (dww <= 0 || dhh <= 0 || sw <= 0 || sh <= 0) continue;
      for (let oy = 0; oy < dhh; oy += sh) for (let ox = 0; ox < dww; ox += sw) {
        const pw = Math.min(sw, dww - ox), ph = Math.min(sh, dhh - oy);
        c.drawImage(im, r.x + sx * kx, r.y + sy * ky, pw * kx, ph * ky, dx + ox, dy + oy, pw, ph);
      }
    }
  }
  /** text in the minecraft:alt font (no shadow), as the enchanting table writes its offers */
  textAlt(s: string, x: number, y: number, rgb: number) { this.run(s, x, y, rgb, this.a.altGlyphs); }
  private run(s: string, x: number, y: number, rgb: number, glyphs = this.a.glyphs, shadow = false) {
    const sheets = this.a.fontSheets(rgb), c = this.ctx, main = glyphs === this.a.glyphs;
    [x, y] = this.snap(x, y);
    if (main && this.a.rtl) s = reorderRtl(s);
    for (const ch of s) {
      if (ch === ' ') { x += this.a.space; continue; }
      if (ch === '\u200c' && main) continue;
      const g = main ? this.a.glyph(ch) : glyphs[ch] ?? null;
      if (!g) {
        // SpecialGlyphs.MISSING: a box five wide and eight high, six to the next
        c.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`;
        c.fillRect(x, y, 5, 1); c.fillRect(x, y + 7, 5, 1); c.fillRect(x, y + 1, 1, 6); c.fillRect(x + 4, y + 1, 1, 6);
        x += 6; continue;
      }
      if (!Array.isArray(g)) {
        // a unifont glyph: its columns at half size, eight high; its shadow and its bold are half a unit off
        const sheet = this.a.uniSheet(g, rgb), cp = ch.codePointAt(0)!, [sx, sy] = Unifont.cellOf(g, cp), o = shadow ? -0.5 : 0;
        if (sheet) c.drawImage(sheet, sx, sy, g.w, 16, x + o, y + o, g.w / 2, 8);
        x += Unifont.advance(g); continue;
      }
      // (a space of a resource pack's font: only its advance)
      if (g[0] < 0) { x += g[5]; continue; }
      // only the columns the glyph fills (its advance less the gap, and one spare): the rest of its cell is empty, and the
      // cell next to it on the sheet belongs to another character
      const sw = Math.min(g[3], Math.ceil((g[5] - 0.5) / g[7]));
      c.drawImage(sheets[g[0]], g[1], g[2], sw, g[4], x, y + 7 - g[6], sw * g[7], g[4] * g[7]);
      x += g[5];
    }
  }
  /** draws text; returns its width. color is 0xRRGGBB, alpha 0..1 */
  text(s: string, x: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1): number {
    const c = this.ctx, old = c.globalAlpha; c.globalAlpha = old * alpha;
    if (shadow) this.run(s, x + 1, y + 1, ((((rgb >> 16) & 255) >> 2) << 16) | ((((rgb >> 8) & 255) >> 2) << 8) | ((rgb & 255) >> 2), this.a.glyphs, true);
    this.run(s, x, y, rgb); c.globalAlpha = old;
    return this.a.textWidth(s);
  }
  /** GuiGraphics.centeredText: the centre less half the width, both in whole pixels */
  centered(s: string, cx: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1) { this.text(s, Math.floor(cx) - Math.floor(this.a.textWidth(s) / 2), y, rgb, shadow, alpha); }
  /** the same for text with formatting codes */
  centeredFormatted(s: string, cx: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1) { this.formatted(s, Math.floor(cx) - Math.floor(this.formattedWidth(s) / 2), y, rgb, shadow, alpha); }
  /**
   * ActiveTextCollector.acceptScrolling: text in the middle of a box between left and right (kept inside it); one too
   * wide for it slides from its start to its end and back, eased, half a second for every unit it is over (three at the
   * least), cut at the box
   */
  scrolling(s: string, left: number, right: number, top: number, bottom: number, rgb = 0xffffff) {
    const w = this.formattedWidth(s), y = Math.trunc((top + bottom - 9) / 2) + 1, avail = right - left;
    if (w > avail) {
      const over = w - avail, t = performance.now() / 1000, period = Math.max(over * 0.5, 3);
      const alpha = Math.sin((Math.PI / 2) * Math.cos((Math.PI * 2 * t) / period)) / 2 + 0.5, off = alpha * over;
      const c = this.ctx; c.save(); c.beginPath(); c.rect(left, top, right - left, bottom - top); c.clip();
      this.formatted(s, left - Math.trunc(off), y, rgb); c.restore();
      return;
    }
    const cx = Math.min(Math.max(Math.trunc((left + right) / 2), left + Math.trunc(w / 2)), right - Math.trunc(w / 2));
    this.formatted(s, cx - Math.trunc(w / 2), y, rgb);
  }
  /** the text without its formatting codes */
  plain(s: string): string { return s.indexOf('\u00a7') < 0 ? s : s.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, ''); }
  /** width of text with formatting codes (bold glyphs are one unit wider) */
  formattedWidth(s: string): number {
    if (s.indexOf('\u00a7') < 0) return this.a.textWidth(s);
    let w = 0, bold = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\u00a7' && i + 1 < s.length) { const c = s[++i].toLowerCase(); if (c === '#') { i += 6; bold = false; } else if (c === 'l') bold = true; else if (c === 'r' || FORMAT_COLORS[c] !== undefined) bold = false; continue; }
      const cp = s.codePointAt(i)!, ch = String.fromCodePoint(cp); if (cp > 0xffff) i++;
      w += this.a.textWidth(ch) + (bold ? 1 : 0);
    }
    return w;
  }
  /**
   * Text with the legacy formatting codes: section sign plus 0-9a-f for a colour (which also ends the styles), l bold,
   * o italic, n underlined, m struck through, r reset; and section sign, # and six hex digits for any other colour (a
   * text component's TextColor). Returns the width.
   */
  formatted(s: string, x: number, y: number, rgb = 0xffffff, shadow = true, alpha = 1): number {
    if (s.indexOf('\u00a7') < 0) return this.text(s, x, y, rgb, shadow, alpha);
    const c = this.ctx, old = c.globalAlpha, x0 = x; c.globalAlpha = old * alpha;
    let color = rgb, bold = false, italic = false, under = false, strike = false, obf = false, run = '';
    const dark = (v: number) => ((((v >> 16) & 255) >> 2) << 16) | ((((v >> 8) & 255) >> 2) << 8) | ((v & 255) >> 2);
    const flush = () => {
      if (!run) return;
      // ChatFormatting.OBFUSCATED: every character becomes a random one of the same width, anew every frame
      if (obf) run = this.scramble(run);
      const w = this.a.textWidth(run) + (bold ? Array.from(run).length : 0);
      const draw = (dx: number, dy: number, col: number) => {
        if (italic) { c.save(); c.transform(1, 0, -0.25, 1, (y + dy + 7) * 0.25, 0); }
        if (bold) this.runSpaced(run, x + dx, y + dy, col, true, dx !== 0); else this.run(run, x + dx, y + dy, col, this.a.glyphs, dx !== 0);
        if (italic) c.restore();
        if (under) this.fill(x + dx - 1, y + dy + 8, w + 1, 1, 0xff000000 | col);
        if (strike) this.fill(x + dx - 1, y + dy + 3.5, w + 1, 1, 0xff000000 | col);
      };
      if (shadow) draw(1, 1, dark(color));
      draw(0, 0, color);
      x += w; run = '';
    };
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\u00a7' && i + 1 < s.length) {
        const k = s[++i].toLowerCase(), col = k === '#' ? parseInt(s.slice(i + 1, i + 7), 16) : FORMAT_COLORS[k];
        flush();
        if (k === '#') i += 6;
        if (col !== undefined) { color = col; bold = italic = under = strike = obf = false; }
        else if (k === 'l') bold = true; else if (k === 'o') italic = true; else if (k === 'n') under = true; else if (k === 'm') strike = true; else if (k === 'k') obf = true;
        else if (k === 'r') { color = rgb; bold = italic = under = strike = obf = false; }
        continue;
      }
      run += s[i];
    }
    flush(); c.globalAlpha = old;
    return x - x0;
  }
  /** the printable characters by their width (for obfuscated text) */
  private byWidth: Map<number, string[]> | null = null;
  private scramble(s: string): string {
    if (!this.byWidth) {
      this.byWidth = new Map();
      for (let c = 33; c < 127; c++) { const ch = String.fromCharCode(c), w = this.a.textWidth(ch); let l = this.byWidth.get(w); if (!l) this.byWidth.set(w, (l = [])); l.push(ch); }
    }
    let out = '';
    for (const ch of s) { const l = ch === ' ' ? null : this.byWidth.get(this.a.textWidth(ch)); out += l ? l[Math.floor(Math.random() * l.length)] : ch; }
    return out;
  }
  /** bold text: every glyph twice, one unit apart, and one unit wider */
  private runSpaced(s: string, x: number, y: number, rgb: number, bold: boolean, shadow = false) {
    for (const ch of s) {
      this.run(ch, x, y, rgb, this.a.glyphs, shadow);
      // (GlyphInfo.getBoldOffset: one unit, half a unit for unifont)
      if (bold) { const g = this.a.glyph(ch); this.run(ch, x + (g && !Array.isArray(g) ? 0.5 : 1), y, rgb, this.a.glyphs, shadow); }
      x += this.a.textWidth(ch) + (bold ? 1 : 0);
    }
  }
  right(s: string, rx: number, y: number, rgb = 0xffffff, shadow = true) { this.text(s, rx - this.a.textWidth(s), y, rgb, shadow); }
  /** Font.split for plain text: lines no wider than maxWidth, broken at spaces */
  wrap(text: string, maxWidth: number): string[] {
    const out: string[] = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && this.formattedWidth(next) > maxWidth) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  }
  /**
   * A tooltip beside the pointer (GuiGraphics.renderTooltip with the DefaultTooltipPositioner): twelve units to the right
   * and above, moved to the left of the pointer or up when it would leave the screen.
   */
  /**
   * TooltipRenderUtil.getBackgroundSprite and getFrameSprite: those of a tooltip style (an item's tooltip_style, a pack's
   * tooltip/<name>_background and _frame), else the plain ones (also when no pack has the style's)
   */
  private tooltipSprites(style: string | null): [string, string] {
    if (style) {
      const s = style.replace(/^"|"$/g, ''), i = s.indexOf(':'), ns = i < 0 ? 'minecraft' : s.slice(0, i), p = i < 0 ? s : s.slice(i + 1);
      const pre = (ns === 'minecraft' ? '' : ns + ':') + 'tooltip/' + p;
      if (this.a.sprites[pre + '_background'] || this.a.sprites[pre + '_frame']) return [pre + '_background', pre + '_frame'];
    }
    return ['tooltip/background', 'tooltip/frame'];
  }
  tooltip(lines: string[], mx: number, my: number, image: TooltipImage | null = null, firstGap = true, style: string | null = null) {
    // the picture of a tooltip (a bundle's contents) comes after the first line (setTooltipForNextFrame)
    const rows: (string | TooltipImage)[] = [...lines]; if (image) rows.splice(lines.length ? 1 : 0, 0, image);
    if (!rows.length) return;
    const high = (r: string | TooltipImage) => (typeof r === 'string' ? 10 : r.height);
    // (an item's tooltip keeps its first line a little apart, extraSpaceAfterFirstLine; other tooltips do not)
    const gap = (i: number) => (firstGap && i === 0 ? 2 : 0);
    const w = Math.max(...rows.map((r) => (typeof r === 'string' ? this.formattedWidth(r) : r.width))), h = rows.reduce((t, r) => t + high(r), firstGap && rows.length !== 1 ? 0 : -2);
    let x = mx + 12, y = my - 12;
    if (x + w > this.width) x = Math.max(x - 24 - w, 4);
    if (y + h + 3 > this.height) y = this.height - h - 3;
    x = Math.floor(x); y = Math.floor(y);
    const [bg, frame] = this.tooltipSprites(style);
    this.sprite(bg, x - 12, y - 12, w + 24, h + 24); this.sprite(frame, x - 12, y - 12, w + 24, h + 24);
    // the text first, then the pictures, each row a little apart from the first
    let ly = y; rows.forEach((r, i) => { if (typeof r === 'string') this.formatted(r, x, ly, 0xffffff); ly += high(r) + gap(i); });
    ly = y; rows.forEach((r, i) => { if (typeof r !== 'string') r.draw(this, x, ly, w, h); ly += high(r) + gap(i); });
  }
}
