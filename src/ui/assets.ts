// GUI assets extracted from the client jar by tools/build-ui.mjs: sprite atlas, fonts, language strings; and from the
// launcher's assets the other languages and the unicode font.
import { Unifont, type UniGlyph } from './unifont';
import { Fonts, type FontBundle, type FontSet } from './fonts';
import { res, overrides } from '../engine/resourcepacks';
export interface SpriteRect { x: number; y: number; w: number; h: number; gw: number; gh: number; nine: number[] | null; }
async function img(url: string): Promise<HTMLImageElement> { const i = new Image(); i.src = url; await i.decode(); return i; }
export class UiAssets {
  atlas!: HTMLImageElement; sprites: Record<string, SpriteRect> = {}; files: Record<string, HTMLImageElement> = {};
  /** the pictures the glyphs of every font are drawn from: the bitmap sheets, then the sheets of glyphs drawn as needed */
  sheets: (HTMLImageElement | HTMLCanvasElement)[] = [];
  /** how often each sheet has changed (a glyph drawn onto it) */
  private sheetVersion: number[] = [];
  /** a sheet of the fonts changed or came (for the text drawn in the world, which takes the sheets as textures) */
  onSheet: ((k: number, img: HTMLImageElement | HTMLCanvasElement) => void) | null = null;
  /** FontManager: every font of the game and of the resource packs in use */
  fonts: Fonts = new Fonts();
  /** the default font (Minecraft.DEFAULT_FONT) */
  get font(): FontSet { return this.fonts.default; }
  /** the advance of a space in the default font */
  get space(): number { return this.fonts.default.advance(' '); }
  lang: Record<string, string> = {}; splashes: string[] = []; panorama: HTMLImageElement[] = [];
  /** the strings of the jar (English): every other language goes over them (ClientLanguage.loadFrom with en_us first) */
  private english: Record<string, string> = {};
  /** LanguageManager.getLanguages: the languages there are (from the launcher's assets), by code */
  languages: Record<string, { name: string; region: string; bidirectional?: boolean }> = { en_us: { name: 'English', region: 'US', bidirectional: false } };
  /** the language in use, and whether it reads right to left */
  language = 'en_us'; rtl = false;
  /** the unicode font (none without the launcher's assets) */
  unifont: Unifont | null = null;
  /** Options.forceUnicodeFont (every character from the unicode font) and japaneseGlyphVariants (FontManager.updateOptions) */
  private uniform = false; private jp = false;
  get forceUnicode() { return this.uniform; }
  set forceUnicode(v: boolean) { this.uniform = v; this.fonts.setOptions(this.uniform, this.jp); }
  get jpVariants() { return this.jp; }
  set jpVariants(v: boolean) { this.jp = v; this.fonts.setOptions(this.uniform, this.jp); }
  /** version.json of the client jar (id, name, world_version, protocol_version, pack_version, build_time, ...) */
  version: Record<string, any> | null = null;
  /** the waypoint styles of the locator bar (waypoint_style): sprites by distance */
  waypointStyles: Record<string, { near_distance?: number; far_distance?: number; sprites: string[] }> = {};
  /** the interface's assets (`json`: ui.json when the game has read it already) */
  static async load(base = 'ui/', json?: any): Promise<UiAssets> { const a = new UiAssets(); await a.fill(base, json); return a; }
  /** Minecraft.reloadResourcePacks: what the resource packs in use change read again, in place (the language kept) */
  async reload(base = 'ui/', json?: any) {
    const code = this.language;
    await this.fill(base, json); this.tints.clear(); this.uniTinted.clear();
    await this.setLanguage(code);
  }
  private launcherRead = false;
  private async fill(base: string, json?: any) {
    const a = this;
    const [ui, font, lang, splash] = await Promise.all([json ? Promise.resolve(json) : fetch(base + 'ui.json').then((r) => r.json()), fetch(base + 'font.json').then((r) => r.json()), fetch(base + 'lang.json').then((r) => r.json()), fetch(base + 'splashes.txt').then((r) => r.text())]);
    // (the resource packs in use: their files in place of those the interface was built from, their strings over the game's)
    const ov = overrides(); ov?.setUiSources(ui.sources ?? {});
    const english = ov ? { ...lang, ...ov.lang('en_us') } : lang;
    a.sprites = { ...ui.sprites }; a.lang = english; a.english = english; a.version = ui.version ?? null; a.waypointStyles = ui.waypointStyles ?? {};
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
    ((ui.panorama ?? []) as number[]).forEach((k) => jobs.push(img(res(`${base}panorama_${k}.png`)).then((i) => { a.panorama[k] = i; })));
    if (ui.panoramaOverlay) jobs.push(img(res(base + 'panorama_overlay.png')).then((i) => { a.files.panorama_overlay = i; }).catch(() => {}));
    await Promise.all(jobs);
    // FontManager.reload: every font, the packs' definitions over the game's (the sheets begin anew)
    a.sheets = []; a.sheetVersion = []; a.tints.clear();
    const env = { sheets: a.sheets, unifont: a.unifont, changed: (k: number) => { a.sheetVersion[k] = (a.sheetVersion[k] ?? 0) + 1; a.onSheet?.(k, a.sheets[k]); } };
    const packs = ov ? { ids: () => ov.fontIds(), defs: (id: string) => ov.fontDefs(id), file: (p: string) => ov.file(p) } : null;
    a.fonts = await Fonts.build(env, font as FontBundle, base, packs, a.uniform, a.jp, img).catch((e) => { console.warn('fonts', e); return new Fonts(); });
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
  /** the glyph of a character in the default font (null: SpecialGlyphs.MISSING) */
  glyph(ch: string): number[] | UniGlyph | null { return this.fonts.default.glyph(ch); }
  /** how far a character moves the next (SpecialGlyphs.MISSING: 6 for one no font has) */
  advance(ch: string): number { return this.fonts.default.advance(ch); }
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
  /** a sheet of the fonts in a colour (the last few hundred kept; made again when the sheet changed) */
  private tints = new Map<string, { v: number; c: HTMLCanvasElement }>();
  tintedSheet(k: number, rgb: number): HTMLCanvasElement | null {
    const s = this.sheets[k]; if (!s) return null;
    const key = k + ':' + rgb, v = this.sheetVersion[k] ?? 0;
    let t = this.tints.get(key);
    if (t && t.v === v) { this.tints.delete(key); this.tints.set(key, t); return t.c; }
    const c = t?.c ?? document.createElement('canvas'); c.width = s.width; c.height = s.height;
    // (the glyphs' own colours times the colour, as the text shader multiplies them: the game's glyphs are white, a
    // resource pack's may not be)
    const g = c.getContext('2d')!; g.drawImage(s, 0, 0); g.globalCompositeOperation = 'multiply';
    g.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`; g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in'; g.drawImage(s, 0, 0); g.globalCompositeOperation = 'source-over';
    this.tints.delete(key); this.tints.set(key, { v, c });
    if (this.tints.size > 384) this.tints.delete(this.tints.keys().next().value!);
    return c;
  }
  altWidth(s: string): number { return this.fonts.get('minecraft:alt').width(s); }
  /** the width of text in a font (the default one unless given) */
  textWidth(s: string, font: FontSet = this.fonts.default): number { return font.width(s); }
}
