// FontManager and FontSet: every font of the game and of the resource packs in use (font/<path>.json of any namespace),
// each a stack of glyph providers, the top pack's file first and each file's providers in its order, the game's file last
// (FontManager.loadResourceStack). A character takes the glyph of the first provider in use that has one; the providers
// a filter leaves out (FontOption: "uniform" for Force Unicode Font, "jp" for Japanese Glyph Variants) are skipped. A
// reference brings in the providers of another font (with both filters). Providers: bitmap sheets (measured as
// BitmapProvider measures them), spaces, TrueType fonts (drawn by the browser from the pack's .ttf at the size and
// oversampling asked, as FreeType draws them), unifont .hex files in a zip, and the game's unifont as the setup cut it.
// Formatted text names a font with a section sign and a private use character (fontMark), as a style of its own.
import { unzipSync } from 'fflate';
import { Unifont, type UniGlyph } from './unifont';

/**
 * A glyph as the drawing code takes it: a glyph of the game's unifont (UniGlyph), or an array: [sheet (-1: nothing to
 * draw), x, y, width, height (in pixels of the sheet), advance, bearing top (the top of the picture lies 7 less this below
 * the top of the line), scale (units to a pixel: one over the oversampling), bearing left, whole (1: the whole picture is
 * drawn; else only the columns of its advance, as a cell of a bitmap sheet), shadow and bold offset (1 when left out)]
 */
export type Glyph = number[] | UniGlyph;
export const DEFAULT_FONT = 'minecraft:default';
/** Identifier.parse: a font's id with its namespace */
export const normFont = (id: string): string => { const s = String(id).trim().toLowerCase(); return s.includes(':') ? s : 'minecraft:' + s; };

// ---- the font marks of formatted text: the first private use characters after the tooltips' (hover.ts) and before the
// click events' (click.ts). The fonts are numbered in the order they are first named, the list kept in the browser so
// that a number names the same font later.
export const FONT_MARK = 0xef00;
export const isFontMark = (code: number): boolean => code >= FONT_MARK && code <= FONT_MARK + 0xff;
const STORE = 'mcweb.fontIds';
const ids: string[] = (() => {
  try {
    const v = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(STORE) ?? 'null') : null;
    if (Array.isArray(v) && v[0] === DEFAULT_FONT && v.length <= 256 && v.every((s) => typeof s === 'string')) return v as string[];
  } catch { /* storage blocked */ }
  return [DEFAULT_FONT];
})();
/** the mark that starts text in a font (the default font's when there is no room for another) */
export function fontMark(id: string): string {
  const k = normFont(id); let i = ids.indexOf(k);
  if (i < 0) {
    if (ids.length > 0xff) i = 0;
    else { ids.push(k); i = ids.length - 1; try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORE, JSON.stringify(ids)); } catch { /* storage blocked */ } }
  }
  return '§' + String.fromCharCode(FONT_MARK + i);
}
/** the font a mark names */
export const fontOfMark = (code: number): string => ids[code - FONT_MARK] ?? DEFAULT_FONT;

/** what the fonts need of the interface: the sheets the glyphs are drawn from (bitmap pictures and the drawn glyphs) */
export interface FontEnv {
  sheets: (HTMLImageElement | HTMLCanvasElement)[];
  /** a sheet of drawn glyphs changed (a glyph was added) */
  changed(sheet: number): void;
  unifont: Unifont | null;
}
/** what the fonts need of the resource packs in use */
export interface FontPacks {
  /** the ids of the fonts the packs define */
  ids(): string[];
  /** FontManager's stack of a font's definition files in the packs, the top pack's first */
  defs(id: string): any[];
  /** a file of the packs by its whole path (assets/<namespace>/...) */
  file(path: string): Uint8Array | undefined;
}
interface Provider {
  /** the glyph of a code point, or null when the provider has none */
  glyph(cp: number): Glyph | null;
  /** every code point it has (for the random glyphs of obfuscated text) */
  codepoints(): Iterable<number>;
}
type Filter = Record<string, boolean>;
interface Conditional { p: Provider; filter: Filter }
/** FontOption.Filter.apply: each option the filter names as the options have it */
const passes = (f: Filter, opts: Set<string>) => Object.entries(f).every(([k, v]) => opts.has(k) === v);

/** SpaceProvider: characters that only move on (a space, the zero width non-joiner) */
class SpaceProvider implements Provider {
  private m = new Map<number, number>();
  constructor(advances: Record<string, unknown>) {
    for (const [k, v] of Object.entries(advances ?? {})) { const cps = Array.from(k); if (cps.length === 1 && typeof v === 'number') this.m.set(cps[0].codePointAt(0)!, v); }
  }
  glyph(cp: number): Glyph | null { const a = this.m.get(cp); return a === undefined ? null : [-1, 0, 0, 0, 0, a, 0, 1]; }
  codepoints() { return this.m.keys(); }
}
/** a provider of glyphs worked out already (the setup's measures of the game's bitmap sheets, from an older setup) */
class TableProvider implements Provider {
  private m = new Map<number, number[]>();
  constructor(table: Record<string, number[]>, sheet: (k: number) => number) { for (const [ch, g] of Object.entries(table)) { const cp = ch.codePointAt(0); if (cp !== undefined) this.m.set(cp, [sheet(g[0]), ...g.slice(1)]); } }
  glyph(cp: number): Glyph | null { return this.m.get(cp) ?? null; }
  codepoints() { return this.m.keys(); }
}
/**
 * BitmapProvider: a sheet in a grid of cells, a character to each (none for \0); a glyph's advance is the rightmost column
 * with anything in it, scaled to the height asked for, and one more
 */
class BitmapProvider implements Provider {
  private m = new Map<number, number[]>();
  constructor(sheet: number, px: Uint8ClampedArray, W: number, H: number, def: { chars: unknown; height?: unknown; ascent?: unknown }) {
    const rows = (def.chars as unknown[]).map((r) => Array.from(String(r))), cols = rows[0]?.length ?? 0;
    if (!cols || rows.some((r) => r.length !== cols)) throw new Error('lines in the codepoint grid differ in length');
    const cw = Math.floor(W / cols), chh = Math.floor(H / rows.length), height = typeof def.height === 'number' ? def.height : 8, ascent = Number(def.ascent ?? 0), scale = height / chh;
    if (ascent > height) throw new Error('ascent ' + ascent + ' higher than height ' + height);
    rows.forEach((row, gy) => row.forEach((ch, gx) => {
      const cp = ch.codePointAt(0)!; if (cp === 0) return;
      let aw = 0;
      outer: for (let w = cw - 1; w >= 0; w--) for (let y = 0; y < chh; y++) if (px[((gy * chh + y) * W + gx * cw + w) * 4 + 3] !== 0) { aw = w + 1; break outer; }
      this.m.set(cp, [sheet, gx * cw, gy * chh, cw, chh, Math.trunc(0.5 + aw * scale) + 1, ascent, scale]);
    }));
  }
  glyph(cp: number): Glyph | null { return this.m.get(cp) ?? null; }
  codepoints() { return this.m.keys(); }
}
/** UnihexProvider as the setup cut the game's unifont (both the plain glyphs and the Japanese variants) */
class UnifontProvider implements Provider {
  constructor(private u: Unifont, private opts: Set<string>) {}
  glyph(cp: number): Glyph | null { return this.u.glyph(cp, this.opts.has('jp')); }
  codepoints() { const out: number[] = []; this.u.forEach(this.opts.has('jp'), (cp) => out.push(cp)); return out; }
}

/** FontTexture and GlyphStitcher: the sheets the drawn glyphs go on, filled a row at a time, a pixel apart */
class GlyphSheets {
  private cur = -1; private x = 0; private y = 0; private rowH = 0;
  constructor(private env: FontEnv, private size = 512) {}
  /** a glyph's picture on a sheet: [sheet, x, y], or null when it is too big for one */
  put(src: CanvasImageSource, sx: number, sy: number, w: number, h: number): [number, number, number] | null {
    const S = this.size; if (w > S || h > S) return null;
    if (this.cur >= 0 && this.x + w > S) { this.x = 0; this.y += this.rowH + 1; this.rowH = 0; }
    if (this.cur < 0 || this.y + h > S) {
      const c = document.createElement('canvas'); c.width = c.height = S;
      this.env.sheets.push(c); this.cur = this.env.sheets.length - 1; this.x = this.y = this.rowH = 0;
    }
    const sheet = this.env.sheets[this.cur] as HTMLCanvasElement, at: [number, number, number] = [this.cur, this.x, this.y];
    sheet.getContext('2d')!.drawImage(src, sx, sy, w, h, this.x, this.y, w, h);
    this.x += w + 1; this.rowH = Math.max(this.rowH, h);
    this.env.changed(this.cur);
    return at;
  }
}

// ---- TrueType
/**
 * FT_Select_Charmap(FT_ENCODING_UNICODE) and FT_Get_First_Char/FT_Get_Next_Char: the code points of a TrueType font's
 * Unicode character map (the full repertoire's table before the basic plane's), each with a glyph; null when the font
 * is not TrueType (TrueTypeGlyphProviderDefinition: "Font is not in TTF format") or has no such map
 */
export function trueTypeCodepoints(b: Uint8Array): Set<number> | null {
  if (b.length < 12) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), u16 = (o: number) => dv.getUint16(o), u32 = (o: number) => dv.getUint32(o);
  try {
    let base = 0;
    // (a collection: its first font)
    if (u32(0) === 0x74746366) base = u32(12);
    const ver = u32(base); if (ver !== 0x00010000 && ver !== 0x74727565) return null;
    const n = u16(base + 4); let cmap = -1;
    for (let i = 0; i < n; i++) { const r = base + 12 + i * 16; if (u32(r) === 0x636d6170) { cmap = u32(r + 8); break; } }
    if (cmap < 0) return null;
    let best = -1, rank = -1;
    for (let i = 0, count = u16(cmap + 2); i < count; i++) {
      const r = cmap + 4 + i * 8, pid = u16(r), eid = u16(r + 2), off = cmap + u32(r + 4), fmt = u16(off);
      if (!(pid === 0 || (pid === 3 && (eid === 1 || eid === 10)))) continue;
      const k = fmt === 12 ? 2 : fmt === 4 ? 1 : 0; if (k > rank) { rank = k; best = off; }
    }
    if (rank <= 0) return null;
    const out = new Set<number>(), fmt = u16(best);
    if (fmt === 4) {
      const segX2 = u16(best + 6), ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = u16(ends + 2 * s), start = u16(starts + 2 * s), delta = dv.getInt16(deltas + 2 * s), ro = u16(ranges + 2 * s);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let gid: number;
          if (ro === 0) gid = (c + delta) & 0xffff;
          else { const at = ranges + 2 * s + ro + 2 * (c - start); gid = at + 2 <= b.length ? u16(at) : 0; if (gid) gid = (gid + delta) & 0xffff; }
          if (gid) out.add(c);
        }
      }
    } else {
      for (let g = 0, groups = u32(best + 12); g < groups; g++) {
        const r = best + 16 + g * 12, start = u32(r), end = Math.min(u32(r + 4), 0x10ffff, start + 0x30000), gid0 = u32(r + 8);
        for (let c = start; c <= end; c++) if (gid0 + (c - start) !== 0) out.add(c);
      }
    }
    return out;
  } catch { return null; }
}
let faces = 0;
/**
 * TrueTypeGlyphProvider: the glyphs of a TrueType font, each drawn (when first asked for) at `size` times `oversample`
 * pixels to the em, moved by `shift` (in units), and shown at one over the oversampling: its advance rounded to whole
 * pixels as hinting rounds it, its picture where FreeType's bitmap would lie (bitmap_left and bitmap_top), grey shades of
 * white. The characters of `skip` are left to the providers after it.
 */
class TrueTypeProvider implements Provider {
  private cache = new Map<number, number[]>();
  private constructor(private family: string, private cps: Set<number>, private size: number, private ov: number, private shift: [number, number], private sheets: GlyphSheets) {}
  static async load(data: Uint8Array, def: Record<string, unknown>, sheets: GlyphSheets): Promise<TrueTypeProvider> {
    const cps = trueTypeCodepoints(data); if (!cps) throw new Error('font is not in TTF format');
    const skip = Array.isArray(def.skip) ? def.skip.map(String).join('') : typeof def.skip === 'string' ? def.skip : '';
    for (const ch of skip) cps.delete(ch.codePointAt(0)!);
    const family = 'mcweb-ttf-' + ++faces, face = new FontFace(family, data.slice().buffer);
    await face.load(); (document.fonts as unknown as { add(f: FontFace): void }).add(face);
    const sh = Array.isArray(def.shift) ? def.shift : [0, 0];
    return new TrueTypeProvider(family, cps, typeof def.size === 'number' ? def.size : 11, typeof def.oversample === 'number' && def.oversample > 0 ? def.oversample : 1, [Number(sh[0]) || 0, Number(sh[1]) || 0], sheets);
  }
  codepoints() { return this.cps; }
  glyph(cp: number): Glyph | null {
    if (!this.cps.has(cp)) return null;
    let g = this.cache.get(cp); if (!g) { g = this.draw(cp); this.cache.set(cp, g); }
    return g;
  }
  private static scratch: HTMLCanvasElement | null = null;
  private draw(cp: number): number[] {
    const ov = this.ov, px = Math.max(1, Math.round(this.size * ov)), ch = String.fromCodePoint(cp);
    const S = Math.min(2048, px * 4 + 16);
    let c = TrueTypeProvider.scratch; if (!c) c = TrueTypeProvider.scratch = document.createElement('canvas');
    if (c.width < S) c.width = c.height = S;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, S, S);
    x.font = `${px}px "${this.family}"`; x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.fillStyle = '#ffffff';
    const m = x.measureText(ch), advance = Math.round(m.width) / ov;
    // the pen and the baseline at whole pixels; the shift (FT_Set_Transform) moves the outline, not the pen
    const penX = Math.round(S / 4), base = Math.round(S / 2), dx = this.shift[0] * ov, dy = this.shift[1] * ov;
    x.fillText(ch, penX + dx, base + dy);
    const x0 = Math.max(0, Math.floor(penX + dx - m.actualBoundingBoxLeft) - 1), x1 = Math.min(S, Math.ceil(penX + dx + m.actualBoundingBoxRight) + 1);
    const y0 = Math.max(0, Math.floor(base + dy - m.actualBoundingBoxAscent) - 1), y1 = Math.min(S, Math.ceil(base + dy + m.actualBoundingBoxDescent) + 1);
    if (x1 <= x0 || y1 <= y0) return [-1, 0, 0, 0, 0, advance, 0, 1];
    const d = x.getImageData(x0, y0, x1 - x0, y1 - y0).data, w = x1 - x0;
    let l = w, r = -1, t = y1 - y0, b = -1;
    for (let yy = 0; yy < y1 - y0; yy++) for (let xx = 0; xx < w; xx++) if (d[(yy * w + xx) * 4 + 3] !== 0) { if (xx < l) l = xx; if (xx > r) r = xx; if (yy < t) t = yy; if (yy > b) b = yy; }
    // (EmptyGlyph: nothing drawn, only the advance)
    if (r < 0) return [-1, 0, 0, 0, 0, advance, 0, 1];
    const gw = r - l + 1, gh = b - t + 1, at = this.sheets.put(c, x0 + l, y0 + t, gw, gh);
    if (!at) return [-1, 0, 0, 0, 0, advance, 0, 1];
    return [at[0], at[1], at[2], gw, gh, advance, (base - (y0 + t)) / ov, 1 / ov, (x0 + l - penX) / ov, 1, 1];
  }
}

// ---- unifont .hex files of a pack
/**
 * UnihexProvider: the .hex files in a zip, a code point and 16 rows of 8, 16, 24 or 32 columns on each line; a glyph is as
 * wide as its columns from the first set to the last (or as a size override says), drawn at half size, 8 high, half a
 * unit to its shadow and its bold copy, its advance half its width and one more
 */
class HexProvider implements Provider {
  private m = new Map<number, { rows: Int32Array; left: number; right: number }>();
  private cache = new Map<number, number[]>();
  constructor(zip: Uint8Array, overrides: unknown, private sheets: GlyphSheets) {
    const bits = new Map<number, { rows: Int32Array; bits: number }>();
    for (const [name, data] of Object.entries(unzipSync(zip))) {
      if (!name.endsWith('.hex')) continue;
      let text = ''; for (let i = 0; i < data.length; i++) text += String.fromCharCode(data[i]);
      for (const raw of text.split('\n')) {
        const line = raw.trim(), col = line.indexOf(':'); if (col < 4 || col > 6) continue;
        const cp = parseInt(line.slice(0, col), 16), hex = line.slice(col + 1), n = hex.length;
        if (!Number.isFinite(cp) || (n !== 32 && n !== 64 && n !== 96 && n !== 128)) continue;
        const per = n / 16, w = per * 4, rows = new Int32Array(16);
        for (let i = 0; i < 16; i++) rows[i] = (parseInt(hex.slice(i * per, (i + 1) * per), 16) << (32 - w)) | 0;
        bits.set(cp, { rows, bits: w });
      }
    }
    for (const o of Array.isArray(overrides) ? overrides : []) {
      const from = String(o?.from ?? '').codePointAt(0), to = String(o?.to ?? '').codePointAt(0); if (from === undefined || to === undefined) continue;
      for (let cp = from; cp <= to; cp++) { const g = bits.get(cp); if (g) { bits.delete(cp); this.m.set(cp, { rows: g.rows, left: Number(o.left) | 0, right: Number(o.right) | 0 }); } }
    }
    for (const [cp, g] of bits) {
      let mask = 0; for (const r of g.rows) mask |= r;
      // (LineData.calculateWidth: nothing set is the whole width and one more)
      if (mask === 0) this.m.set(cp, { rows: g.rows, left: 0, right: g.bits });
      // (from the first column set to the last: bit 31 is the first column)
      else this.m.set(cp, { rows: g.rows, left: Math.clz32(mask), right: Math.clz32(mask & -mask) });
    }
  }
  codepoints() { return this.m.keys(); }
  glyph(cp: number): Glyph | null {
    const d = this.m.get(cp); if (!d) return null;
    let g = this.cache.get(cp);
    if (!g) {
      const w = Math.max(1, d.right - d.left + 1), c = document.createElement('canvas'); c.width = w; c.height = 16;
      const x = c.getContext('2d')!, img = x.createImageData(w, 16);
      for (let y = 0; y < 16; y++) for (let j = 0; j < w; j++) {
        const bit = 31 - (d.left + j); if (bit < 0 || bit > 31 || ((d.rows[y] >>> bit) & 1) === 0) continue;
        const o = (y * w + j) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = img.data[o + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      const at = this.sheets.put(c, 0, 0, w, 16), adv = Math.trunc(w / 2) + 1;
      g = at ? [at[0], at[1], at[2], w, 16, adv, 7, 0.5, 0, 1, 0.5] : [-1, 0, 0, 0, 0, adv, 0, 1];
      this.cache.set(cp, g);
    }
    return g;
  }
}

/** FontSet: the providers of a font, those the options leave in, and the glyph each character takes */
export class FontSet {
  private active: Provider[] = [];
  private cache = new Map<number, Glyph | null>();
  private byWidth: Map<number, number[]> | null = null;
  constructor(readonly id: string, private all: Conditional[], private opts: Set<string>) { this.select(); }
  /** FontSet.reload: the providers the options leave in (after a change of the options) */
  select() { this.active = this.all.filter((c) => passes(c.filter, this.opts)).map((c) => c.p); this.cache.clear(); this.byWidth = null; }
  /** the glyph of a code point (null: SpecialGlyphs.MISSING, a box five wide and eight high, six to the next) */
  glyphAt(cp: number): Glyph | null {
    let g = this.cache.get(cp);
    if (g === undefined) { g = null; for (const p of this.active) { const x = p.glyph(cp); if (x) { g = x; break; } } this.cache.set(cp, g); }
    return g;
  }
  glyph(ch: string): Glyph | null { return this.glyphAt(ch.codePointAt(0)!); }
  advanceAt(cp: number): number { const g = this.glyphAt(cp); return !g ? 6 : Array.isArray(g) ? g[5] : Unifont.advance(g); }
  advance(ch: string): number { return this.advanceAt(ch.codePointAt(0)!); }
  width(s: string): number { let w = 0; for (const ch of s) w += this.advanceAt(ch.codePointAt(0)!); return w; }
  /** FontSet.getRandomGlyph: a character of the font with the same (rounded up) advance, for obfuscated text */
  random(width: number): number | null {
    if (!this.byWidth) {
      const m = new Map<number, number[]>(), seen = new Set<number>();
      for (const p of this.active) for (const cp of p.codepoints()) {
        if (seen.has(cp)) continue; seen.add(cp);
        const g = this.glyphAt(cp); if (!g) continue;
        const w = Math.ceil(Array.isArray(g) ? g[5] : Unifont.advance(g)); let l = m.get(w); if (!l) m.set(w, (l = [])); l.push(cp);
      }
      this.byWidth = m;
    }
    const l = this.byWidth.get(Math.ceil(width)); return l && l.length ? l[Math.floor(Math.random() * l.length)] : null;
  }
}

/** the setup's font bundle (ui/font.json) */
export interface FontBundle {
  sheets: string[]; glyphs: Record<string, number[]>; space: number; alt?: Record<string, number[]>;
  /** every font definition of the game (font/*.json, include/ too) */
  fonts?: Record<string, any>;
  /** the bitmap pictures they name, by file id, as files of the interface */
  fontSheets?: Record<string, string>;
}

/** FontManager: the font sets of a reload */
export class Fonts {
  sets = new Map<string, FontSet>();
  readonly opts = new Set<string>();
  private missing = new FontSet('minecraft:missing', [], this.opts);
  get default(): FontSet { return this.get(DEFAULT_FONT); }
  /** a font by its id (the missing font, every glyph missing, for one there is not) */
  get(id: string): FontSet { return this.sets.get(id) ?? this.sets.get(normFont(id)) ?? this.missing; }
  /** the font of a mark of formatted text */
  ofMark(code: number): FontSet { return this.get(fontOfMark(code)); }
  /** FontManager.updateOptions: Force Unicode Font and Japanese Glyph Variants */
  setOptions(uniform: boolean, jp: boolean) {
    if (this.opts.has('uniform') === uniform && this.opts.has('jp') === jp) return;
    this.opts.clear(); if (uniform) this.opts.add('uniform'); if (jp) this.opts.add('jp');
    for (const s of this.sets.values()) s.select();
  }

  /**
   * FontManager.prepare and apply: the definition files of every font (the packs' over the game's), their references
   * resolved (a reference in a loop, or to a font there is not, is left out), their providers loaded (one that fails is
   * left out, as the game warns and rejects it)
   */
  static async build(env: FontEnv, bundle: FontBundle, base: string, packs: FontPacks | null, uniform: boolean, jp: boolean, loadImage: (url: string) => Promise<HTMLImageElement>): Promise<Fonts> {
    const f = new Fonts(); f.setOptions(uniform, jp);
    const sheets = new GlyphSheets(env), sheetOf = new Map<string, Promise<number>>(), loaded = new Map<object, Promise<Provider | null>>();
    // the game's definitions: the setup's (with the unifont of the launcher's assets for include/unifont), or, from an
    // older setup, the default font and the enchanting table's as it measured them
    const game: Record<string, any> = {};
    if (bundle.fonts) Object.assign(game, bundle.fonts);
    else {
      game['minecraft:include/space'] = { providers: [{ type: 'space', advances: { ' ': bundle.space ?? 4, '‌': 0 } }] };
      game['minecraft:include/default'] = { providers: [{ type: 'mcweb:table', table: bundle.glyphs }] };
      game[DEFAULT_FONT] = { providers: [{ type: 'reference', id: 'minecraft:include/space' }, { type: 'reference', id: 'minecraft:include/default', filter: { uniform: false } }, { type: 'reference', id: 'minecraft:include/unifont' }] };
      game['minecraft:uniform'] = { providers: [{ type: 'reference', id: 'minecraft:include/space' }, { type: 'reference', id: 'minecraft:include/unifont' }] };
      if (bundle.alt) game['minecraft:alt'] = { providers: [{ type: 'reference', id: 'minecraft:include/space' }, { type: 'mcweb:table', table: bundle.alt }] };
    }
    game['minecraft:include/unifont'] = env.unifont ? { providers: [{ type: 'mcweb:unifont' }] } : game['minecraft:include/unifont'] ?? { providers: [] };
    const all = new Set<string>([...Object.keys(game), ...(packs?.ids() ?? []), DEFAULT_FONT]);
    const stack = (id: string): any[] => [...(packs?.defs(id) ?? []), ...(game[id] ? [game[id]] : [])];
    // (the setup's sheets: the old bundle numbers its sheets; the game's pictures by their file id)
    const oldSheets = new Map<number, number>();
    const pictureOf = async (file: string): Promise<number> => {
      const id = normFont(file); let p = sheetOf.get(id);
      if (!p) {
        p = (async () => {
          const i = id.indexOf(':'), ns = id.slice(0, i), path = id.slice(i + 1), data = packs?.file('assets/' + ns + '/textures/' + path);
          let img: HTMLImageElement | HTMLCanvasElement | null = null;
          if (data) img = await pictureFromBytes(data, loadImage);
          else if (ns === 'minecraft') { const name = bundle.fontSheets?.[id] ?? (path.startsWith('font/') && bundle.sheets.includes(path.slice(5)) ? path.slice(5) : null); if (name) img = await loadImage(base + name).catch(() => null); }
          if (!img) throw new Error('no picture ' + id);
          env.sheets.push(img); return env.sheets.length - 1;
        })();
        sheetOf.set(id, p);
      }
      return p;
    };
    const tableSheet = async (k: number): Promise<number> => {
      let s = oldSheets.get(k); if (s !== undefined) return s;
      s = await pictureOf('minecraft:font/' + bundle.sheets[k]).catch(() => -1); oldSheets.set(k, s); return s;
    };
    const load = (def: any): Promise<Provider | null> => {
      let p = loaded.get(def);
      if (!p) {
        p = (async (): Promise<Provider | null> => {
          const type = String(def.type ?? '').replace(/^minecraft:/, '');
          try {
            switch (type) {
              case 'space': return new SpaceProvider(def.advances ?? {});
              case 'mcweb:table': { const t = def.table as Record<string, number[]>, used = new Set(Object.values(t).map((g) => g[0])), map = new Map<number, number>(); for (const k of used) map.set(k, await tableSheet(k)); return new TableProvider(t, (k) => map.get(k) ?? -1); }
              case 'mcweb:unifont': return env.unifont ? new UnifontProvider(env.unifont, f.opts) : null;
              case 'bitmap': {
                if (typeof def.file !== 'string' || !Array.isArray(def.chars) || !def.chars.length) throw new Error('bitmap provider without file or chars');
                const sheet = await pictureOf(def.file), im = env.sheets[sheet], c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
                const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0);
                return new BitmapProvider(sheet, g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, def);
              }
              case 'ttf': {
                const id = normFont(String(def.file)), i = id.indexOf(':'), data = packs?.file('assets/' + id.slice(0, i) + '/font/' + id.slice(i + 1));
                if (!data) throw new Error('no font file ' + id);
                return await TrueTypeProvider.load(data, def, sheets);
              }
              case 'unihex': {
                const id = normFont(String(def.hex_file)), i = id.indexOf(':'), data = packs?.file('assets/' + id.slice(0, i) + '/' + id.slice(i + 1));
                // (a pack naming the game's own unifont zips: the game's unifont)
                if (!data) { if (id.startsWith('minecraft:font/unifont') && env.unifont) return new UnifontProvider(env.unifont, f.opts); throw new Error('no hex file ' + id); }
                return new HexProvider(data, def.size_overrides, sheets);
              }
            }
            throw new Error('unknown provider type ' + type);
          } catch (e) { console.warn('font provider', type, String((e as Error)?.message ?? e)); return null; }
        })();
        loaded.set(def, p);
      }
      return p;
    };
    // FontManager.resolveProviders: each font's providers, references followed (DependencySorter: a loop is left out)
    const resolved = new Map<string, Promise<Conditional[] | null>>();
    const resolve = (id: string, path: string[]): Promise<Conditional[] | null> => {
      if (path.includes(id)) { console.warn("font reference in a loop", [...path, id].join(' -> ')); return Promise.resolve(null); }
      let r = resolved.get(id);
      if (r && !path.length) return r;
      r = (async () => {
        const files = stack(id); if (!files.length) return null;
        const out: Conditional[] = [];
        for (const file of files) for (const pr of Array.isArray(file?.providers) ? file.providers : []) {
          if (!pr || typeof pr !== 'object') continue;
          const filter: Filter = pr.filter && typeof pr.filter === 'object' ? { ...pr.filter } : {};
          if (String(pr.type ?? '').replace(/^minecraft:/, '') === 'reference') {
            const ref = await resolve(normFont(String(pr.id)), [...path, id]);
            if (!ref) { console.warn("can't find font", pr.id, 'referenced by', id); continue; }
            // (BuilderResult.mergeFilters: the reference's filter over the one of each provider it brings)
            for (const c of ref) out.push({ p: c.p, filter: { ...c.filter, ...filter } });
            continue;
          }
          const p = await load(pr); if (p) out.push({ p, filter });
        }
        return out;
      })();
      if (!path.length) resolved.set(id, r);
      return r;
    };
    for (const id of all) { const list = await resolve(id, []); if (list) f.sets.set(id, new FontSet(id, list, f.opts)); }
    return f;
  }
}

/** a picture of a pack (a grey one without transparency as the game takes it: its brightness the glyph's coverage) */
async function pictureFromBytes(data: Uint8Array, loadImage: (url: string) => Promise<HTMLImageElement>): Promise<HTMLImageElement | HTMLCanvasElement | null> {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'image/png' }));
  try {
    const img = await loadImage(url);
    // (PNG colour type 0: NativeImage.Format.LUMINANCE, read by getLuminanceOrAlpha)
    if (data.length > 25 && data[25] === 0) {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i + 3] = d.data[i]; d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; }
      g.putImageData(d, 0, 0); return c;
    }
    return img;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
