// GUI assets extracted from the client jar by tools/build-ui.mjs: sprite atlas, bitmap font, language strings; and from the
// launcher's assets the other languages and the unicode font.
import { Unifont, type UniGlyph } from './unifont';
import { res, overrides } from '../engine/resourcepacks';
export interface SpriteRect { x: number; y: number; w: number; h: number; gw: number; gh: number; nine: number[] | null; }
async function img(url: string): Promise<HTMLImageElement> { const i = new Image(); i.src = url; await i.decode(); return i; }
export class UiAssets {
  atlas!: HTMLImageElement; sprites: Record<string, SpriteRect> = {}; files: Record<string, HTMLImageElement> = {};
  sheets: HTMLImageElement[] = []; glyphs: Record<string, number[]> = {}; space = 4;
  /** the minecraft:alt font (the enchanting table's standard galactic alphabet) */
  altGlyphs: Record<string, number[]> = {};
  lang: Record<string, string> = {}; splashes: string[] = []; panorama: HTMLImageElement[] = [];
  /** the strings of the jar (English): every other language goes over them (ClientLanguage.loadFrom with en_us first) */
  private english: Record<string, string> = {};
  /** LanguageManager.getLanguages: the languages there are (from the launcher's assets), by code */
  languages: Record<string, { name: string; region: string; bidirectional?: boolean }> = { en_us: { name: 'English', region: 'US', bidirectional: false } };
  /** the language in use, and whether it reads right to left */
  language = 'en_us'; rtl = false;
  /** the unicode font (none without the launcher's assets) */
  unifont: Unifont | null = null;
  /** Options.forceUnicodeFont (every character from the unicode font) and japaneseGlyphVariants */
  forceUnicode = false; jpVariants = false;
  /** version.json of the client jar (id, name, world_version, protocol_version, pack_version, build_time, ...) */
  version: Record<string, any> | null = null;
  /** the waypoint styles of the locator bar (waypoint_style): sprites by distance */
  waypointStyles: Record<string, { near_distance?: number; far_distance?: number; sprites: string[] }> = {};
  private tinted = new Map<number, HTMLCanvasElement[]>();
  /** the interface's assets (`json`: ui.json when the game has read it already) */
  static async load(base = 'ui/', json?: any): Promise<UiAssets> { const a = new UiAssets(); await a.fill(base, json); return a; }
  /** Minecraft.reloadResourcePacks: what the resource packs in use change read again, in place (the language kept) */
  async reload(base = 'ui/', json?: any) {
    const code = this.language;
    await this.fill(base, json); this.tinted.clear(); this.uniTinted.clear();
    await this.setLanguage(code);
  }
  private launcherRead = false;
  private async fill(base: string, json?: any) {
    const a = this;
    const [ui, font, lang, splash] = await Promise.all([json ? Promise.resolve(json) : fetch(base + 'ui.json').then((r) => r.json()), fetch(base + 'font.json').then((r) => r.json()), fetch(base + 'lang.json').then((r) => r.json()), fetch(base + 'splashes.txt').then((r) => r.text())]);
    // (the resource packs in use: their files in place of those the interface was built from, their strings over the game's)
    const ov = overrides(); ov?.setUiSources(ui.sources ?? {});
    const english = ov ? { ...lang, ...ov.lang('en_us') } : lang;
    a.sprites = { ...ui.sprites }; a.glyphs = font.glyphs; a.altGlyphs = font.alt ?? {}; a.space = font.space; a.lang = english; a.english = english; a.version = ui.version ?? null; a.waypointStyles = ui.waypointStyles ?? {};
    // (what the launcher's assets add: absent when the setup had none; read once)
    if (!a.launcherRead) {
      a.launcherRead = true;
      const [langs, uni] = await Promise.all([fetch('lang/languages.json').then((r) => (r.ok ? r.json() : null)).catch(() => null), fetch('font/unifont.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)]);
      if (langs && typeof langs === 'object') a.languages = { ...a.languages, ...langs };
      if (uni && typeof uni === 'object') a.unifont = new Unifont(uni);
    }
    a.splashes = ov?.splashes() ?? splash.split('\n').map((s: string) => s.trim()).filter((s: string) => s.length > 0);
    const jobs: Promise<void>[] = [img(base + 'ui.png').then(async (i) => { a.atlas = ov ? await ov.patchUiAtlas(a.sprites, i) : i; })];
    for (const f of ui.files as string[]) jobs.push(img(res(base + f)).then((i) => { a.files[f.replace('.png', '')] = i; }));
    a.sheets.length = font.sheets.length;
    font.sheets.forEach((s: string, k: number) => jobs.push((async () => {
      const url = res(base + s); a.sheets[k] = await img(url);
      // (a pack's sheet: its glyphs measured on it, as the game measures a bitmap font when it loads)
      if (url !== base + s) { const orig = await img(base + s); a.remeasure(k, orig.width, orig.height); }
    })()));
    ((ui.panorama ?? []) as number[]).forEach((k) => jobs.push(img(res(`${base}panorama_${k}.png`)).then((i) => { a.panorama[k] = i; })));
    if (ui.panoramaOverlay) jobs.push(img(res(base + 'panorama_overlay.png')).then((i) => { a.files.panorama_overlay = i; }).catch(() => {}));
    await Promise.all(jobs);
    await a.packFonts(font.sheets as string[]).catch((e) => console.warn('resource pack fonts', e));
  }
  /**
   * LanguageManager.onResourceManagerReload: English, with the language chosen over it (one with no strings to be had
   * stays English); a right-to-left language turns its runs round when drawn
   */
  async setLanguage(code: string): Promise<boolean> {
    if (code === 'en_us' || !this.languages[code]) { this.lang = this.english; this.language = 'en_us'; this.rtl = false; return code === 'en_us'; }
    try {
      const r = await fetch('lang/' + code + '.json'); if (!r.ok) throw new Error(String(r.status));
      const strings = await r.json() as Record<string, string>;
      this.lang = { ...this.english, ...strings, ...(overrides()?.lang(code) ?? {}) }; this.language = code; this.rtl = !!this.languages[code].bidirectional;
      return true;
    } catch (e) { console.warn('language ' + code, e); this.lang = this.english; this.language = 'en_us'; this.rtl = false; return false; }
  }
  /**
   * BitmapProvider.Definition.load for a font sheet a resource pack changed: each glyph's cell scaled to the pack's picture,
   * and its width taken from the pixels (the rightmost column that is not empty), its advance from that
   */
  private remeasure(sheet: number, baseW: number, baseH: number) {
    const im = this.sheets[sheet]; if (!im || !baseW || !baseH) return;
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0);
    const px = g.getImageData(0, 0, im.width, im.height).data, kx = im.width / baseW, ky = im.height / baseH;
    for (const map of [this.glyphs, this.altGlyphs]) for (const [ch, gl] of Object.entries(map)) {
      if (gl[0] !== sheet) continue;
      const x = Math.round(gl[1] * kx), y = Math.round(gl[2] * ky), cw = Math.max(1, Math.round(gl[3] * kx)), chh = Math.max(1, Math.round(gl[4] * ky)), scale = (gl[7] * gl[4]) / chh;
      let aw = 0;
      outer: for (let w = cw - 1; w >= 0; w--) for (let yy = 0; yy < chh; yy++) if (px[((y + yy) * im.width + x + w) * 4 + 3] !== 0) { aw = w + 1; break outer; }
      map[ch] = [sheet, x, y, cw, chh, Math.trunc(0.5 + aw * scale) + 1, gl[6], scale];
    }
  }
  /**
   * FontManager for the default font: the resource packs' glyph providers over the game's, the top pack's first and each
   * file's in its order (FontSet takes a character's first glyph): bitmap sheets (the pack's picture, or the game's sheet of
   * that name) measured as BitmapProvider does, spaces with their advances (a glyph of no picture, sheet -1), and references
   * to the packs' other fonts. A reference to one of the game's own fonts claims the characters the game's bitmap font has.
   */
  private async packFonts(ownSheets: string[]) {
    const ov = overrides(); if (!ov) return;
    const defs = ov.fontDefs('minecraft:default'); if (!defs.length) return;
    const providers: any[] = [];
    const expand = (list: any[], depth: number) => {
      for (const p of list) {
        if (!p || typeof p !== 'object') continue;
        if (String(p.type).replace(/^minecraft:/, '') !== 'reference') { providers.push(p); continue; }
        const inPacks = ov.fontDefs(String(p.id));
        if (inPacks.length && depth < 8) for (const d of inPacks) expand(d.providers, depth + 1);
        else providers.push({ type: 'game', id: String(p.id) });
      }
    };
    for (const d of defs) expand(d.providers, 0);
    const out: Record<string, number[]> = {}, taken = new Set<string>(), claim = (ch: string) => !taken.has(ch) && !(ch in out), packSheets = new Map<string, number>();
    for (const p of providers) {
      const t = String(p.type).replace(/^minecraft:/, '');
      if (t === 'game') { if (/include\/default$|^(minecraft:)?default$/.test(p.id)) for (const ch of Object.keys(this.glyphs)) taken.add(ch); continue; }
      if (t === 'space') { for (const [ch, adv] of Object.entries(p.advances ?? {})) if (typeof adv === 'number' && claim(ch)) out[ch] = [-1, 0, 0, 0, 0, adv, 0, 1]; continue; }
      if (t !== 'bitmap' || typeof p.file !== 'string' || !Array.isArray(p.chars) || !p.chars.length) continue;
      const i = p.file.indexOf(':'), ns = i < 0 ? 'minecraft' : p.file.slice(0, i), file = i < 0 ? p.file : p.file.slice(i + 1);
      const data = ov.file('assets/' + ns + '/textures/' + file), key = ns + ':' + file;
      let sheet = packSheets.get(key) ?? -1;
      if (sheet < 0 && data) {
        const im = await img(URL.createObjectURL(new Blob([data as BlobPart], { type: 'image/png' }))).catch(() => null);
        if (im) { sheet = this.sheets.length; this.sheets.push(im); packSheets.set(key, sheet); }
      } else if (sheet < 0 && ns === 'minecraft' && file.startsWith('font/')) sheet = ownSheets.indexOf(file.slice(5));
      const im = sheet >= 0 ? this.sheets[sheet] : null; if (!im) continue;
      const rows = (p.chars as string[]).map((r) => Array.from(String(r))), cols = rows[0].length; if (!cols) continue;
      const cw = Math.floor(im.width / cols), chh = Math.floor(im.height / rows.length), height = typeof p.height === 'number' ? p.height : 8, ascent = typeof p.ascent === 'number' ? p.ascent : 0, scale = height / chh;
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0); const px = g.getImageData(0, 0, im.width, im.height).data;
      rows.forEach((row, gy) => row.forEach((ch, gx) => {
        if (ch === '\u0000' || ch === ' ' || !claim(ch)) return;
        let aw = 0;
        outer: for (let w = cw - 1; w >= 0; w--) for (let yy = 0; yy < chh; yy++) if (px[((gy * chh + yy) * im.width + gx * cw + w) * 4 + 3] !== 0) { aw = w + 1; break outer; }
        out[ch] = [sheet, gx * cw, gy * chh, cw, chh, Math.trunc(0.5 + aw * scale) + 1, ascent, scale];
      }));
    }
    this.glyphs = { ...this.glyphs, ...out };
  }
  /** the glyph of a character: the bitmap font's (unless every character is to come from the unicode font), else unifont's */
  glyph(ch: string): number[] | UniGlyph | null {
    if (!this.forceUnicode) { const g = this.glyphs[ch]; if (g) return g; }
    return this.unifont?.glyph(ch.codePointAt(0)!, this.jpVariants) ?? null;
  }
  /** how far a character moves the next (SpecialGlyphs.MISSING: 6 for one no font has) */
  advance(ch: string): number {
    if (ch === ' ') return this.space;
    // (the space provider's zero width non-joiner)
    if (ch === '\u200c') return 0;
    const g = this.glyph(ch);
    return !g ? 6 : Array.isArray(g) ? g[5] : Unifont.advance(g);
  }
  /** a unifont page in a colour (the last few kept) */
  private uniTinted = new Map<string, HTMLCanvasElement>();
  uniSheet(g: UniGlyph, rgb: number): HTMLCanvasElement | null {
    const im = this.unifont?.image(g); if (!im) return null;
    const key = Unifont.key(g) + ':' + rgb;
    let c = this.uniTinted.get(key);
    if (c) { this.uniTinted.delete(key); this.uniTinted.set(key, c); return c; }
    c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const x = c.getContext('2d')!; x.drawImage(im, 0, 0); x.globalCompositeOperation = 'source-in';
    x.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`; x.fillRect(0, 0, c.width, c.height);
    this.uniTinted.set(key, c);
    if (this.uniTinted.size > 64) this.uniTinted.delete(this.uniTinted.keys().next().value!);
    return c;
  }
  /** Language.has */
  has(key: string): boolean { return key in this.lang; }
  tr(key: string, ...args: (string | number)[]): string {
    let s = this.lang[key] ?? key, i = 0;
    // (TranslatableContents.decomposeTemplate: %n$s is the n-th argument, and leaves the count of the others where it was)
    return s.replace(/%(?:(\d+)\$)?([sd%])/g, (_m, pos: string | undefined, t: string) => (t === '%' ? '%' : String(args[pos ? Number(pos) - 1 : i++] ?? '')));
  }
  /** font sheets tinted with a solid color (glyph pixels are white) */
  fontSheets(rgb: number): HTMLCanvasElement[] {
    let t = this.tinted.get(rgb);
    if (!t) {
      t = this.sheets.map((s) => {
        const c = document.createElement('canvas'); c.width = s.width; c.height = s.height;
        // (the glyphs' own colours times the colour, as the text shader multiplies them: the game's glyphs are white, a
        // resource pack's may not be)
        const g = c.getContext('2d')!; g.drawImage(s, 0, 0); g.globalCompositeOperation = 'multiply';
        g.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`; g.fillRect(0, 0, c.width, c.height);
        g.globalCompositeOperation = 'destination-in'; g.drawImage(s, 0, 0);
        return c;
      });
      this.tinted.set(rgb, t);
    }
    return t;
  }
  altWidth(s: string): number { let w = 0; for (const ch of s) { const g = this.altGlyphs[ch]; w += ch === ' ' ? this.space : g ? g[5] : 6; } return w; }
  textWidth(s: string): number {
    let w = 0;
    if (!this.forceUnicode && !this.unifont) { for (const ch of s) { const g = this.glyphs[ch]; w += ch === ' ' ? this.space : g ? g[5] : 6; } return w; }
    for (const ch of s) w += this.advance(ch);
    return w;
  }
}
