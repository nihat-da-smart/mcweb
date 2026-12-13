// The unicode font (UnihexProvider, from the launcher's assets): whatever the bitmap fonts do not have is drawn from
// unifont, 16 pixels high at half size (eight units), each glyph as wide as its columns from the first set to the last.
// The setup cut it into pages of 256 code points; a page's picture loads the first time one of its glyphs is drawn.
export interface UniGlyph { variant: 'base' | 'jp'; page: number; cell: number; w: number }
interface Page { cell: number; widths: Uint8Array }

export class Unifont {
  private base = new Map<number, Page>(); private jp = new Map<number, Page>();
  private images = new Map<string, HTMLImageElement | null>();
  /** a page's picture has arrived (for the text drawn in the world, which needs it as a texture) */
  onPage: ((name: string, img: HTMLImageElement) => void) | null = null;
  constructor(meta: { base?: Record<string, [number, string]>; jp?: Record<string, [number, string]> }, private root = 'font/') {
    const read = (m: Record<string, [number, string]> | undefined, into: Map<number, Page>) => {
      for (const [k, [cell, b64]] of Object.entries(m ?? {})) {
        const bin = atob(b64), widths = new Uint8Array(256); for (let i = 0; i < 256 && i < bin.length; i++) widths[i] = bin.charCodeAt(i);
        into.set(parseInt(k, 16), { cell, widths });
      }
    };
    read(meta.base, this.base); read(meta.jp, this.jp);
  }
  /** the glyph of a code point (the Japanese variants first when they are on), or null when the font has none */
  glyph(cp: number, jp: boolean): UniGlyph | null {
    const page = cp >> 8, i = cp & 255;
    if (jp) { const p = this.jp.get(page); if (p && p.widths[i]) return { variant: 'jp', page, cell: p.cell, w: p.widths[i] }; }
    const p = this.base.get(page); if (p && p.widths[i]) return { variant: 'base', page, cell: p.cell, w: p.widths[i] };
    return null;
  }
  /** every code point the font has (with the Japanese variants or without) and its width */
  forEach(jp: boolean, cb: (cp: number, w: number) => void) {
    const pages = new Set([...this.base.keys(), ...(jp ? this.jp.keys() : [])]);
    for (const page of pages) for (let i = 0; i < 256; i++) { const g = this.glyph((page << 8) | i, jp); if (g) cb((page << 8) | i, g.w); }
  }
  /** UnihexProvider.Glyph.getAdvance: half its width (rounded down) and one more */
  static advance(g: UniGlyph): number { return Math.trunc(g.w / 2) + 1; }
  /** the name a page's picture goes by (as a texture of the world's text too) */
  static key(g: UniGlyph): string { return '@uni_' + g.variant + '_' + g.page.toString(16); }
  /** the picture of a glyph's page (null while it loads) */
  image(g: UniGlyph): HTMLImageElement | null {
    const key = Unifont.key(g);
    if (!this.images.has(key)) {
      this.images.set(key, null);
      const im = new Image();
      im.onload = () => { this.images.set(key, im); this.onPage?.(key, im); };
      im.src = this.root + g.variant + '_' + g.page.toString(16) + '.png';
    }
    return this.images.get(key) ?? null;
  }
  /** where a glyph is on its page's picture */
  static cellOf(g: UniGlyph, cp: number): [number, number] { return [(cp & 15) * g.cell, ((cp >> 4) & 15) * 16]; }
}
/** the strong right-to-left letters (Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms) */
export const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
/**
 * FormattedBidiReorder, much simplified: the runs of right-to-left letters (with the spaces and marks between them) are
 * turned round, the rest stays in order
 */
export function reorderRtl(s: string): string {
  if (!RTL.test(s)) return s;
  const chars = Array.from(s), out: string[] = [];
  let i = 0;
  while (i < chars.length) {
    if (!RTL.test(chars[i])) { out.push(chars[i++]); continue; }
    let j = i; while (j < chars.length && (RTL.test(chars[j]) || (/[\sً-ٟ]/.test(chars[j]) && j + 1 < chars.length && RTL.test(chars[j + 1])))) j++;
    out.push(...chars.slice(i, j).reverse()); i = j;
  }
  return out.join('');
}
