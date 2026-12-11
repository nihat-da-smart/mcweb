// GUI assets extracted from the client jar by tools/build-ui.mjs: sprite atlas, bitmap font, language strings.
export interface SpriteRect { x: number; y: number; w: number; h: number; gw: number; gh: number; nine: number[] | null; }
async function img(url: string): Promise<HTMLImageElement> { const i = new Image(); i.src = url; await i.decode(); return i; }
export class UiAssets {
  atlas!: HTMLImageElement; sprites: Record<string, SpriteRect> = {}; files: Record<string, HTMLImageElement> = {};
  sheets: HTMLImageElement[] = []; glyphs: Record<string, number[]> = {}; space = 4;
  /** the minecraft:alt font (the enchanting table's standard galactic alphabet) */
  altGlyphs: Record<string, number[]> = {};
  lang: Record<string, string> = {}; splashes: string[] = []; panorama: HTMLImageElement[] = [];
  /** version.json of the client jar (id, name, world_version, protocol_version, pack_version, build_time, ...) */
  version: Record<string, any> | null = null;
  /** the waypoint styles of the locator bar (waypoint_style): sprites by distance */
  waypointStyles: Record<string, { near_distance?: number; far_distance?: number; sprites: string[] }> = {};
  private tinted = new Map<number, HTMLCanvasElement[]>();
  static async load(base = 'ui/'): Promise<UiAssets> {
    const a = new UiAssets();
    const [ui, font, lang, splash] = await Promise.all([fetch(base + 'ui.json').then((r) => r.json()), fetch(base + 'font.json').then((r) => r.json()), fetch(base + 'lang.json').then((r) => r.json()), fetch(base + 'splashes.txt').then((r) => r.text())]);
    a.sprites = ui.sprites; a.glyphs = font.glyphs; a.altGlyphs = font.alt ?? {}; a.space = font.space; a.lang = lang; a.version = ui.version ?? null; a.waypointStyles = ui.waypointStyles ?? {};
    a.splashes = splash.split('\n').map((s: string) => s.trim()).filter((s: string) => s.length > 0);
    const jobs: Promise<void>[] = [img(base + 'ui.png').then((i) => { a.atlas = i; })];
    for (const f of ui.files as string[]) jobs.push(img(base + f).then((i) => { a.files[f.replace('.png', '')] = i; }));
    font.sheets.forEach((s: string, k: number) => jobs.push(img(base + s).then((i) => { a.sheets[k] = i; })));
    ((ui.panorama ?? []) as number[]).forEach((k) => jobs.push(img(`${base}panorama_${k}.png`).then((i) => { a.panorama[k] = i; })));
    if (ui.panoramaOverlay) jobs.push(img(base + 'panorama_overlay.png').then((i) => { a.files.panorama_overlay = i; }).catch(() => {}));
    await Promise.all(jobs);
    return a;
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
        const g = c.getContext('2d')!; g.drawImage(s, 0, 0); g.globalCompositeOperation = 'source-in';
        g.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`; g.fillRect(0, 0, c.width, c.height);
        return c;
      });
      this.tinted.set(rgb, t);
    }
    return t;
  }
  altWidth(s: string): number { let w = 0; for (const ch of s) { const g = this.altGlyphs[ch]; w += ch === ' ' ? this.space : g ? g[5] : 6; } return w; }
  textWidth(s: string): number { let w = 0; for (const ch of s) { const g = this.glyphs[ch]; w += ch === ' ' ? this.space : g ? g[5] : 6; } return w; }
}
