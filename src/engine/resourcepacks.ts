// Resource packs (ClientPackSource, FolderRepositorySource and PackRepository for the client's resources): the game's own
// ("vanilla", always in use, at the bottom), the game's built-in ones from the launcher's assets (Programmer Art, High
// Contrast) and those the player adds, kept in the browser's storage as the zip files they came in. The packs in use, from
// the bottom up, lay their files over the game's (ResourceOverrides): the textures of blocks, items, entities, particles,
// paintings, maps and the interface, models, block states and item definitions, sounds, the language strings, the
// splashes, the fonts, the equipment assets, the post effects and the terrain's shaders.
import { unzipSync, zipSync, strFromU8 } from 'fflate';
import { packCompatibility, overlaysFor, type Compat } from '../game/datapacks';
import { Store } from './storage';

/** the resource pack format of the game (version.json pack_version resource_major and resource_minor) */
let FORMAT: [number, number] = [97, 1];
export const setResourceFormat = (major: number, minor = 0) => { FORMAT = [major, minor]; };
/** the format as PackFormat.toString gives it ("97.1") */
export const resourceFormatName = () => FORMAT.join('.');

/** a pack read from its zip: its assets (with the overlays for this version laid over), its pack.mcmeta and its picture */
interface RPack { files: Map<string, Uint8Array>; meta: Record<string, unknown> | null; icon: Uint8Array | null }
function readPack(zip: Uint8Array): RPack {
  let raw: Record<string, Uint8Array>;
  try { raw = unzipSync(zip); } catch { return { files: new Map(), meta: null, icon: null }; }
  let names = Object.keys(raw).filter((n) => !n.endsWith('/'));
  // (a zip of the pack's folder rather than of what is in it: the folder is left out)
  if (!names.includes('pack.mcmeta')) {
    const top = names.find((n) => /^[^/]+\/pack\.mcmeta$/.test(n));
    if (top) { const dir = top.slice(0, top.indexOf('/') + 1); const r2: Record<string, Uint8Array> = {}; for (const n of names) if (n.startsWith(dir)) r2[n.slice(dir.length)] = raw[n]; raw = r2; names = Object.keys(raw); }
  }
  let meta: Record<string, unknown> | null = null;
  try { const j = raw['pack.mcmeta'] ? JSON.parse(strFromU8(raw['pack.mcmeta']).replace(/^﻿/, '')) : null; meta = j && typeof j === 'object' ? j : null; } catch { meta = null; }
  const files = new Map<string, Uint8Array>();
  for (const n of names) if (n.startsWith('assets/')) files.set(n, raw[n]);
  // the overlays for this version, each over what came before
  if (meta) for (const o of overlaysFor(meta, FORMAT)) { const dir = o + '/'; for (const n of names) if (n.startsWith(dir + 'assets/')) files.set(n.slice(dir.length), raw[n]); }
  return { files, meta, icon: raw['pack.png'] ?? null };
}

/** what the pack selection screen needs of a repository of packs (data packs' or resource packs') */
export interface PackRepository {
  enabled: string[];
  ids(): string[];
  info(id: string): { title: string; description: unknown; compat: Compat };
  icon(id: string): Uint8Array | null;
  /** PackSource.decorate: where the pack comes from, shown after its description ('' for nothing) */
  source(id: string): string;
  add(name: string, data: Uint8Array | Map<string, Uint8Array>): Promise<unknown>;
  /** PackSelectionConfig.fixedPosition and required (without them: the default pack held at the bottom and always in use) */
  fixed?(id: string): boolean;
  required?(id: string): boolean;
}

export class ResourcePacks implements PackRepository {
  /** the packs in use, from the bottom up ("vanilla", always in use, at the bottom unless moved up) */
  enabled: string[] = ['vanilla'];
  /** the game's built-in packs (BuiltInPackSource), by id */
  private builtin = new Map<string, Uint8Array>();
  /** the player's packs, by file name (the pack is "file/" and the name) */
  private zips = new Map<string, Uint8Array>();
  private cache = new Map<string, RPack>();
  private store: Store | null = null;
  /** the strings of the language, for the names of the game's packs */
  tr: (k: string) => string = (k) => k;
  /** the built-in packs and the player's: read once, when the game starts */
  async load() {
    try {
      const names = await fetch('resourcepacks/index.json').then((r) => (r.ok ? r.json() : [])) as string[];
      await Promise.all(names.map(async (n) => { const r = await fetch('resourcepacks/' + n + '.zip'); if (r.ok) this.builtin.set(n, new Uint8Array(await r.arrayBuffer())); }));
    } catch { /* the setup found none */ }
    const store = new Store('resourcepacks'); await store.open(); this.store = store;
    for (const n of (await store.getMeta<string[]>('names')) ?? []) { const z = await store.getMeta<Uint8Array>('pack:' + n); if (z instanceof Uint8Array) this.zips.set(n, z); }
  }
  /** whether the game has a built-in pack (High Contrast for the accessibility option) */
  hasBuiltin(id: string) { return this.builtin.has(id); }
  /** PackRepository.getAvailableIds: every pack there is, in order of id (one without pack.mcmeta is not a pack) */
  ids(): string[] { return ['vanilla', ...this.builtin.keys(), ...[...this.zips.keys()].map((n) => 'file/' + n)].filter((id) => this.exists(id)).sort(); }
  exists(id: string): boolean { return id === 'vanilla' || !!this.pack(id)?.meta?.pack; }
  private pack(id: string): RPack | null {
    if (id === 'vanilla') return null;
    let p = this.cache.get(id); if (p) return p;
    const z = id.startsWith('file/') ? this.zips.get(id.slice(5)) : this.builtin.get(id); if (!z) return null;
    p = readPack(z); this.cache.set(id, p); return p;
  }
  /** Pack.getTitle, getDescription and getCompatibility */
  info(id: string) {
    if (id === 'vanilla') return { title: this.tr('resourcePack.vanilla.name'), description: { translate: 'resourcePack.vanilla.description' } as unknown, compat: 'compatible' as Compat };
    const pk = this.pack(id)?.meta?.pack as Record<string, unknown> | undefined;
    // (ClientPackSource.SPECIAL_PACK_NAMES: the two built-in packs' names in the language; the others go by their id, the
    // player's by their file name)
    const title = id.startsWith('file/') ? id.slice(5) : id === 'programmer_art' || id === 'high_contrast' ? this.tr('resourcePack.' + id + '.name') : id;
    return { title, description: pk?.description ?? '', compat: packCompatibility(pk, FORMAT) };
  }
  icon(id: string): Uint8Array | null { return this.pack(id)?.icon ?? null; }
  /** the game's packs say they are built in; the player's say nothing (PackSource.DEFAULT) */
  source(id: string): string { return id.startsWith('file/') ? '' : 'builtin'; }
  /** a pack added to the player's (a zip as it came, or the files of a folder put in one) */
  async add(name: string, data: Uint8Array | Map<string, Uint8Array>) {
    const zip = data instanceof Uint8Array ? data : zipSync(Object.fromEntries(data));
    const file = data instanceof Uint8Array ? name : name + '.zip';
    this.zips.set(file, zip); this.cache.delete('file/' + file);
    await this.store?.setMeta('pack:' + file, zip);
    await this.store?.setMeta('names', [...this.zips.keys()]);
  }
  /** ClientPackSource's selection configs: no pack is held in place, and the default one is always in use */
  fixed(_id: string) { return false; }
  required(id: string) { return id === 'vanilla'; }
  /** PackRepository.setSelected (rebuildSelected): what is there, in its order, with "vanilla" put at the bottom when left out */
  select(list: string[]) {
    const sel = [...new Set(list.filter((id) => this.exists(id)))];
    if (!sel.includes('vanilla')) sel.unshift('vanilla');
    this.enabled = sel;
  }
  /** PackRepository.addPack and removePack: a pack put in use on top, or taken out (whether that changed anything) */
  addPack(id: string): boolean { if (!this.exists(id) || this.enabled.includes(id)) return false; this.enabled = [...this.enabled, id]; return true; }
  removePack(id: string): boolean { if (this.required(id) || !this.enabled.includes(id)) return false; this.enabled = this.enabled.filter((p) => p !== id); return true; }
  /** Options.resourcePacks: the packs in use that are not held in place (all of them, the default one too), from the bottom up */
  get chosen(): string[] { return [...this.enabled]; }
  /**
   * the files the packs in use lay over the game's, one map per pack from the bottom up: those above the default pack (the
   * game's own files, over any pack moved below it)
   */
  layers(): Map<string, Uint8Array>[] { return [...this.enabled.slice(this.enabled.indexOf('vanilla') + 1).map((id) => this.pack(id)?.files ?? new Map()), ...[...this.server.values()].map((p) => p.files)]; }
  /** DownloadedPackSource: a server's packs, over the player's, in the order the server pushed them (by their ids) */
  private server = new Map<string, RPack>();
  /** a server's pack put in use (whether it is a pack at all) */
  addServer(id: string, zip: Uint8Array): boolean { const p = readPack(zip); if (!p.meta?.pack) return false; this.server.set(id, p); return true; }
  /** ClientboundResourcePackPopPacket: one of a server's packs (or all, null) taken out; whether that changed anything */
  removeServer(id: string | null): boolean { if (id === null) { const had = this.server.size > 0; this.server.clear(); return had; } return this.server.delete(id); }
}

/** a sprite of an atlas whose picture a pack changed: its pixels at the cell's size, and its frames if it moves */
interface Anim { sprite: number; size: number; count: number; interpolate: boolean; frames: { index: number; time: number }[]; y: number }
export interface AtlasInfo { width: number; height: number; names: string[]; x: number[]; y: number[]; size: number[]; alpha: number[]; avg: number[]; mip: string[]; bias: number[]; anims: Anim[]; pad?: number[] }

async function decode(bytes: Uint8Array): Promise<ImageBitmap | null> { try { return await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' })); } catch { return null; } }
async function toImage(c: HTMLCanvasElement): Promise<HTMLImageElement> {
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
  const img = new Image(); img.src = URL.createObjectURL(blob!); await img.decode(); return img;
}
async function loadImg(url: string): Promise<HTMLImageElement | null> { try { const i = new Image(); i.src = url; await i.decode(); return i; } catch { return null; } }
/** MissingTextureAtlasSprite: magenta and black in quarters, black at the top left */
function missingTexture(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d')!;
  g.fillStyle = '#000000'; g.fillRect(0, 0, 16, 16); g.fillStyle = '#f800f8'; g.fillRect(8, 0, 8, 8); g.fillRect(0, 8, 8, 8);
  return c;
}
const json = (b: Uint8Array | undefined): any => { if (!b) return null; try { return JSON.parse(strFromU8(b).replace(/^﻿/, '')); } catch { return null; } };

/**
 * What the resource packs in use change: the file of a pack (the top one's when several have it) in place of the game's,
 * as the pages of the game ask for them (the public files built from the game's assets, by where they came from).
 */
export class ResourceOverrides {
  /** the top pack's file of each path (under assets/) */
  private top = new Map<string, Uint8Array>();
  private urls = new Map<string, string>();
  constructor(private packLayers: Map<string, Uint8Array>[] = [], private uiSources: Record<string, string> = {}) {
    for (const l of packLayers) for (const [k, v] of l) this.top.set(k, v);
  }
  /** where the interface's files came from (ui.json, written by the setup) */
  setUiSources(s: Record<string, string>) { this.uiSources = s; }
  get empty() { return this.top.size === 0; }
  /** a file of the packs under assets/minecraft/ */
  get(p: string): Uint8Array | undefined { return this.top.get('assets/minecraft/' + p); }
  /** the place under assets/minecraft/ a file of the page was made from (setup's build-ui and build-entities), if a pack can change it */
  private sourceOf(pub: string): string | null {
    if (pub.startsWith('entity/')) {
      const p = pub.slice(7);
      if (p.startsWith('_particle/')) return 'textures/particle/' + p.slice(10);
      if (p.startsWith('_painting/')) return 'textures/painting/' + p.slice(10);
      if (p.startsWith('_map/')) return 'textures/map/' + p.slice(5);
      if (p === '_env/forcefield.png') return 'textures/misc/forcefield.png';
      if (p.startsWith('_env/')) return 'textures/environment/' + p.slice(5);
      if (p === '_misc/shadow.png') return 'textures/misc/shadow.png';
      return p.startsWith('_') ? null : 'textures/entity/' + p;
    }
    if (pub.startsWith('ui/')) return this.uiSources[pub.slice(3)] ?? null;
    const own: Record<string, string> = {
      'clouds.png': 'textures/environment/clouds.png', 'enchanted_glint_item.png': 'textures/misc/enchanted_glint_item.png', 'enchanted_glint_armor.png': 'textures/misc/enchanted_glint_armor.png',
      'skin.png': 'textures/entity/player/wide/steve.png', 'grass_colormap.png': 'textures/colormap/grass.png', 'foliage_colormap.png': 'textures/colormap/foliage.png', 'dry_foliage_colormap.png': 'textures/colormap/dry_foliage.png',
    };
    return own[pub] ?? null;
  }
  /** the address of a file of the page: the pack's file in its place when a pack has one */
  url(pub: string): string {
    const src = this.sourceOf(pub), d = src ? this.get(src) : undefined; if (!d) return pub;
    let u = this.urls.get(pub);
    if (!u) { u = URL.createObjectURL(new Blob([d as BlobPart], { type: 'image/png' })); this.urls.set(pub, u); }
    return u;
  }
  /** ClientLanguage.loadFrom: every pack's strings of a language (of any namespace), each over those below it */
  lang(code: string): Record<string, string> {
    const out: Record<string, string> = {}, re = new RegExp('^assets/[^/]+/lang/' + code + '\\.json$');
    for (const l of this.packLayers) for (const [k, v] of l) if (re.test(k)) { const j = json(v); if (j && typeof j === 'object') for (const [key, s] of Object.entries(j)) if (typeof s === 'string') out[key] = s; }
    return out;
  }
  /** SoundManager.prepare: every pack's sounds.json of every namespace, from the bottom up */
  soundDefs(): [string, Record<string, any>][] {
    const out: [string, Record<string, any>][] = [];
    for (const l of this.packLayers) for (const [k, v] of l) { const m = /^assets\/([^/]+)\/sounds\.json$/.exec(k); if (!m) continue; const j = json(v); if (j && typeof j === 'object') out.push([m[1], j]); }
    return out;
  }
  /** the address of a sound file (sounds/<path>.ogg of a namespace) that the packs have, or null */
  soundUrl(ns: string, file: string): string | null {
    const key = 'assets/' + ns + '/sounds/' + file + '.ogg', d = this.top.get(key); if (!d) return null;
    let u = this.urls.get('#' + key);
    if (!u) { u = URL.createObjectURL(new Blob([d as BlobPart], { type: 'audio/ogg' })); this.urls.set('#' + key, u); }
    return u;
  }
  /** FontManager's stack of a font's definition files: every pack's that has one, the top pack's first */
  fontDefs(id: string): any[] {
    const i = id.indexOf(':'), key = 'assets/' + (i < 0 ? 'minecraft' : id.slice(0, i)) + '/font/' + (i < 0 ? id : id.slice(i + 1)) + '.json', out: any[] = [];
    for (let k = this.packLayers.length - 1; k >= 0; k--) { const d = this.packLayers[k].get(key); const j = d ? json(d) : null; if (j && Array.isArray(j.providers)) out.push(j); }
    return out;
  }
  /**
   * EquipmentAssetManager: the packs' equipment assets (equipment/<path>.json of any namespace, the top pack's), in the form
   * the setup gives the game's: each layer type's layers (a texture, dyeable with the colour it has undyed, or the player's
   * own elytra or cape) and the trim overrides
   */
  equipment(): { assets: Record<string, Record<string, { texture: string; dye?: number; dyeable?: boolean; player?: boolean }[]>>; trims: Record<string, { material: string | null; pattern: string | null; palette: string | null; texture: string | null }[]> } {
    const assets: ReturnType<ResourceOverrides['equipment']>['assets'] = {}, trims: ReturnType<ResourceOverrides['equipment']>['trims'] = {};
    const strip = (s: unknown) => String(s).replace(/^minecraft:/, '');
    for (const [k, v] of this.top) {
      const m = /^assets\/([^/]+)\/equipment\/(.+)\.json$/.exec(k); if (!m) continue;
      const j = json(v); if (!j || typeof j !== 'object') continue;
      const id = m[1] === 'minecraft' ? m[2] : m[1] + ':' + m[2], e: (typeof assets)[string] = {};
      for (const type of Object.keys(j.layers ?? {}).sort()) {
        const list = j.layers[type]; if (!Array.isArray(list)) continue;
        e[type] = list.filter((l: any) => l && typeof l.texture === 'string').map((l: any) => ({ texture: strip(l.texture), ...(l.dyeable ? { dye: (Number(l.dyeable.color_when_undyed ?? 0) | 0) & 0xffffff, dyeable: true } : {}), ...(l.use_player_texture ? { player: true } : {}) }));
      }
      assets[id] = e;
      trims[id] = Array.isArray(j.trim_overrides) ? j.trim_overrides.map((o: any) => ({ material: o?.when?.material ? strip(o.when.material) : null, pattern: o?.when?.pattern ? strip(o.when.pattern) : null, palette: o?.palette ? strip(o.palette) : null, texture: o?.texture ? strip(o.texture) : null })) : [];
    }
    return { assets, trims };
  }
  /**
   * ShaderManager and the post effects: the game's shaders, includes and post effects with the packs' in their places
   * (post_effect/<path>.json, shaders/<path>.vsh and .fsh, shaders/include/<path>.glsl), and which shaders a pack gave
   */
  shaderBundle<T extends { effects: Record<string, any>; shaders: Record<string, string>; includes: Record<string, string> }>(base: T): T & { fromPacks: string[] } {
    const b = { ...base, effects: { ...base.effects }, shaders: { ...base.shaders }, includes: { ...base.includes }, fromPacks: [] as string[] };
    for (const [k, v] of this.top) {
      let m = /^assets\/([^/]+)\/post_effect\/(.+)\.json$/.exec(k);
      if (m) { const j = json(v); if (j && typeof j === 'object') { b.effects[m[1] + ':' + m[2]] = j; b.fromPacks.push('effect:' + m[1] + ':' + m[2]); } continue; }
      m = /^assets\/([^/]+)\/shaders\/include\/(.+\.glsl)$/.exec(k);
      if (m) { b.includes[m[1] + ':' + m[2]] = strFromU8(v); b.fromPacks.push('include:' + m[1] + ':' + m[2]); continue; }
      m = /^assets\/([^/]+)\/shaders\/(.+\.(?:vsh|fsh))$/.exec(k);
      if (m) { b.shaders[m[1] + ':' + m[2]] = strFromU8(v); b.fromPacks.push(m[1] + ':' + m[2]); }
    }
    return b;
  }
  /** the fonts the packs define (FontManager.FONT_DEFINITIONS: font/<path>.json of any namespace) */
  fontIds(): string[] {
    const out = new Set<string>();
    for (const k of this.top.keys()) { const m = /^assets\/([^/]+)\/font\/(.+)\.json$/.exec(k); if (m) out.add(m[1] + ':' + m[2]); }
    return [...out];
  }
  /** a file of the packs by its whole path (assets/<namespace>/...), the top pack's */
  file(path: string): Uint8Array | undefined { return this.top.get(path); }
  /** the address of a picture of the packs (namespace, path under textures/), or null */
  textureUrl(ns: string, file: string): string | null {
    const key = 'assets/' + ns + '/textures/' + file + '.png', d = this.top.get(key); if (!d) return null;
    let u = this.urls.get('#' + key);
    if (!u) { u = URL.createObjectURL(new Blob([d as BlobPart], { type: 'image/png' })); this.urls.set('#' + key, u); }
    return u;
  }
  /** SplashManager: the top pack's splashes */
  splashes(): string[] | null { const d = this.get('texts/splashes.txt'); return d ? strFromU8(d).split('\n').map((s) => s.trim()).filter((s) => s.length > 0) : null; }
  dispose() { for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); }

  /** a sprite's picture in the packs and its .mcmeta (a path under textures/, with its namespace when not the game's) */
  private sprite(name: string): [Uint8Array, any] | null {
    const i = name.indexOf(':'), ns = i < 0 ? 'minecraft' : name.slice(0, i), p = 'assets/' + ns + '/textures/' + (i < 0 ? name : name.slice(i + 1)) + '.png';
    const d = this.top.get(p); return d ? [d, json(this.top.get(p + '.mcmeta'))] : null;
  }
  /** the files that change the block and item models: the top pack's models and item definitions, every pack's block states from the bottom up */
  modelFiles(): { models: Map<string, any>; blockstates: [string, any][]; items: Map<string, any> } {
    const models = new Map<string, any>(), items = new Map<string, any>(), blockstates: [string, any][] = [];
    for (const [k, v] of this.top) {
      let m = /^assets\/([^/]+)\/models\/(.+)\.json$/.exec(k);
      if (m) { const j = json(v); if (j && typeof j === 'object') models.set(m[1] === 'minecraft' ? m[2] : m[1] + ':' + m[2], j); continue; }
      m = /^assets\/minecraft\/items\/([^/]+)\.json$/.exec(k);
      if (m) { const j = json(v); if (j && typeof j === 'object') items.set(m[1], j); }
    }
    for (const l of this.packLayers) for (const [k, v] of l) { const m = /^assets\/minecraft\/blockstates\/([^/]+)\.json$/.exec(k); if (m) { const j = json(v); if (j && typeof j === 'object') blockstates.push([m[1], j]); } }
    return { models, blockstates, items };
  }

  /**
   * The block atlas with the packs' sprites (SpriteLoader and the stitcher): a pack's picture at its own size (in powers of
   * two from 16 to 256), the game's sprites where no pack has one, and the sprites the packs' models name that the game's
   * atlas does not have (an entity's picture of the game's when no pack has it, else the missing texture). Moving sprites
   * come with their frames on a sheet of their own: a pack's picture of a sprite that moves takes its frames, one that the
   * pack made still stops moving, and one the pack made move starts. When every sprite keeps its size and none is new, each
   * stays in its cell.
   */
  async patchAtlas(info: AtlasInfo, atlasImg: HTMLImageElement, animImg: HTMLImageElement | null, extra: string[] = []): Promise<{ atlas: HTMLImageElement; anim: HTMLImageElement | null; info: AtlasInfo }> {
    type Pic = [ImageBitmap | HTMLImageElement | HTMLCanvasElement, any];
    const names = [...info.names], base = names.length, pics = new Map<number, Pic>();
    await Promise.all(names.map(async (n, i) => { const s = this.sprite(n), b = s ? await decode(s[0]) : null; if (b) pics.set(i, [b, s![1]]); }));
    let missing = false;
    for (const n of extra) {
      if (names.includes(n)) continue;
      const s = this.sprite(n); let b: ImageBitmap | HTMLImageElement | null = s ? await decode(s[0]) : null;
      if (!b && n.startsWith('entity/')) b = await loadImg(res(n + '.png'));
      if (b) { pics.set(names.length, [b, s?.[1] ?? null]); names.push(n); } else missing = true;
    }
    if (missing && !names.includes('missingno')) { pics.set(names.length, [missingTexture(), null]); names.push('missingno'); }
    if (!pics.size) return { atlas: atlasImg, anim: animImg, info };
    const frames = (p: Pic) => Math.max(1, Math.floor(p[0].height / Math.max(1, p[0].width)));
    const moves = (i: number) => { const p = pics.get(i); return p ? !!p[1]?.animation && frames(p) > 1 : info.anims.some((a) => a.sprite === i); };
    const size = names.map((_, i) => { const p = pics.get(i); if (!p) return info.size[i]; let s = 16; while (s < p[0].width && s < 256) s *= 2; return s; });
    let W = info.width, H = info.height; const X = info.x.slice(), Y = info.y.slice();
    if (names.length > base || size.some((s, i) => s !== info.size[i])) {
      // laid out again as the setup lays out the game's: the moving sprites first (together), then the largest first, each on a grid of its own size
      const cells = size.reduce((a, s) => a + (s / 16) ** 2, 0);
      let cols = 8; while (cols * cols < cells * 1.02) cols += 4; cols = Math.ceil(cols / 4) * 4;
      const used = new Set<number>(); let rows = 0;
      const order = names.map((_, i) => i).sort((a, b) => (moves(b) ? 1 : 0) - (moves(a) ? 1 : 0) || size[b] - size[a] || a - b);
      for (const i of order) {
        const n = size[i] / 16; let placed = false;
        for (let y = 0; !placed; y += n) for (let x = 0; x + n <= cols && !placed; x += n) {
          let free = true;
          for (let dy = 0; dy < n && free; dy++) for (let dx = 0; dx < n; dx++) if (used.has((y + dy) * cols + x + dx)) { free = false; break; }
          if (!free) continue;
          for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) used.add((y + dy) * cols + x + dx);
          X[i] = x * 16; Y[i] = y * 16; rows = Math.max(rows, y + n); placed = true;
        }
      }
      W = cols * 16; H = Math.ceil(rows / 4) * 4 * 16;
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingEnabled = false;
    const mip = names.map((_, i) => info.mip[i] ?? 'auto'), bias = names.map((_, i) => info.bias[i] ?? 0), alpha = names.map((_, i) => info.alpha[i] ?? 0), avg = names.map((_, i) => info.avg[i] ?? 0);
    for (let i = 0; i < names.length; i++) {
      const p = pics.get(i), S = size[i];
      if (!p) { g.drawImage(atlasImg, info.x[i], info.y[i], info.size[i], info.size[i], X[i], Y[i], S, S); continue; }
      const [b, meta] = p, w = b.width;
      g.drawImage(b, 0, 0, w, moves(i) ? w : b.height, X[i], Y[i], S, S);
      const tm = meta?.texture; if (tm?.mipmap_strategy) mip[i] = tm.mipmap_strategy; if (typeof tm?.alpha_cutoff_bias === 'number') bias[i] = tm.alpha_cutoff_bias;
      // (the sprite's transparency, which decides the layer its faces are drawn in, and its average colour, as the setup works them out)
      const px = g.getImageData(X[i], Y[i], S, S).data;
      let zero = false, partial = false, r = 0, gg = 0, bb = 0, n = 0;
      for (let k = 0; k < px.length; k += 4) { const a = px[k + 3]; if (a === 0) zero = true; else { if (a < 255) partial = true; r += px[k]; gg += px[k + 1]; bb += px[k + 2]; n++; } }
      alpha[i] = partial ? 2 : zero ? 1 : 0;
      avg[i] = n ? (Math.round(r / n) << 16) | (Math.round(gg / n) << 8) | Math.round(bb / n) : 0;
    }
    // the moving sprites: the game's (where no pack changed them) and the packs'
    const anims: Anim[] = [], rows: ([CanvasImageSource, number, number, number] | null)[] = [];
    let y = 0, w = 0;
    for (const a of info.anims) {
      if (pics.has(a.sprite)) continue;
      anims.push({ ...a, y }); rows.push(animImg ? [animImg, 0, a.y, a.count * a.size] : null); y += a.size; w = Math.max(w, a.count * a.size);
    }
    for (const [i, p] of pics) {
      const am = p[1]?.animation, fw = p[0].width, count = frames(p);
      if (!am || count < 2) continue;
      const S = size[i];
      const fr = (Array.isArray(am.frames) ? am.frames : Array.from({ length: count }, (_, k) => k)).map((f: any) => (typeof f === 'number' ? { index: f, time: am.frametime || 1 } : { index: f.index, time: f.time || am.frametime || 1 })).filter((f: { index: number }) => f.index >= 0 && f.index < count);
      if (!fr.length) continue;
      anims.push({ sprite: i, size: S, count, interpolate: !!am.interpolate, frames: fr, y }); rows.push([p[0], -1, fw, count]); y += S; w = Math.max(w, count * S);
    }
    let anim: HTMLImageElement | null = null;
    if (anims.length) {
      const s = document.createElement('canvas'); s.width = Math.max(1, w); s.height = Math.max(1, y);
      const sg = s.getContext('2d')!; sg.imageSmoothingEnabled = false;
      anims.forEach((a, k) => {
        const r = rows[k]; if (!r) return;
        // (the game's rows as they were; a pack's picture cut into its frames, each to the sprite's size)
        if (r[1] === 0) sg.drawImage(r[0], 0, r[2], r[3], a.size, 0, a.y, r[3], a.size);
        else for (let f = 0; f < a.count; f++) sg.drawImage(r[0], 0, f * r[2], r[2], r[2], f * a.size, a.y, a.size, a.size);
      });
      anim = await toImage(s);
    }
    return { atlas: await toImage(c), anim, info: { width: W, height: H, names, x: X, y: Y, size, alpha, avg, mip, bias, anims } };
  }
  /** the sun and the phases of the moon in one strip, as the setup makes it, with the packs' pictures in their places */
  async patchCelestial(strip: HTMLImageElement | null): Promise<HTMLImageElement | null> {
    if (!strip) return strip;
    const names = ['sun', ...['full_moon', 'waning_gibbous', 'third_quarter', 'waning_crescent', 'new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous'].map((p) => 'moon/' + p)];
    const hits = (await Promise.all(names.map(async (n, k) => { const d = this.get('textures/environment/celestial/' + n + '.png'); const b = d ? await decode(d) : null; return b ? ([k, b] as const) : null; }))).filter((h) => !!h);
    if (!hits.length) return strip;
    const S = strip.height, c = document.createElement('canvas'); c.width = strip.width; c.height = S;
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.drawImage(strip, 0, 0);
    for (const [k, b] of hits) { g.clearRect(k * S, 0, S, S); g.drawImage(b, 0, 0, b.width, b.height, k * S, 0, S, S); }
    return toImage(c);
  }
  /**
   * the interface's sprite atlas with the packs' sprites in their places (each scaled to the game's size), and the sprites
   * a pack adds (a tooltip style's, say) below the game's, under their names (with the namespace when it is not minecraft)
   */
  async patchUiAtlas(sprites: Record<string, { x: number; y: number; w: number; h: number; gw: number; gh: number; nine: number[] | null }>, atlas: HTMLImageElement): Promise<HTMLImageElement> {
    const hits: [{ x: number; y: number; w: number; h: number }, ImageBitmap][] = [];
    await Promise.all(Object.entries(sprites).map(async ([name, r]) => {
      // (the mob effect icons sit beside the GUI sprites, under their own folder)
      const d = this.get(name.startsWith('mob_effect/') ? 'textures/' + name + '.png' : 'textures/gui/sprites/' + name + '.png'); if (!d) return;
      const b = await decode(d); if (b) hits.push([r, b]);
    }));
    const added: { name: string; b: ImageBitmap; gw: number; gh: number; nine: number[] | null }[] = [];
    const re = /^assets\/([^/]+)\/textures\/gui\/sprites\/(.+)\.png$/;
    await Promise.all([...this.top.keys()].map(async (k) => {
      const m = re.exec(k); if (!m) return;
      const name = (m[1] === 'minecraft' ? '' : m[1] + ':') + m[2]; if (sprites[name]) return;
      const b = await decode(this.top.get(k)!); if (!b || b.width > 512 || b.height > 512) return;
      // (GuiMetadataSection: stretched unless the sprite's .mcmeta says nine_slice, with its size and borders)
      let sc: { type?: string; width?: number; height?: number; border?: number | { left?: number; top?: number; right?: number; bottom?: number } } | undefined;
      const mm = this.top.get(k + '.mcmeta'); if (mm) { try { sc = JSON.parse(new TextDecoder().decode(mm))?.gui?.scaling; } catch { /* not JSON */ } }
      let nine: number[] | null = null;
      if (sc?.type === 'nine_slice') { const bd = sc.border ?? 0; nine = typeof bd === 'number' ? [bd, bd, bd, bd] : [bd.left ?? 0, bd.top ?? 0, bd.right ?? 0, bd.bottom ?? 0]; }
      added.push({ name, b, gw: sc?.width ?? b.width, gh: sc?.height ?? b.height, nine });
    }));
    if (!hits.length && !added.length) return atlas;
    added.sort((a, b) => (a.name < b.name ? -1 : 1));
    const c = document.createElement('canvas');
    c.width = Math.max(atlas.width, ...added.map((a) => a.b.width)); c.height = atlas.height + added.reduce((t, a) => t + a.b.height + 1, 0);
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.drawImage(atlas, 0, 0);
    for (const [r, b] of hits) { g.clearRect(r.x, r.y, r.w, r.h); g.drawImage(b, 0, 0, b.width, Math.min(b.height, b.width * (r.h / r.w) || b.height), r.x, r.y, r.w, r.h); }
    let y = atlas.height + 1;
    for (const a of added) { g.drawImage(a.b, 0, y); sprites[a.name] = { x: 0, y, w: a.b.width, h: a.b.height, gw: a.gw, gh: a.gh, nine: a.nine }; y += a.b.height + 1; }
    return toImage(c);
  }
}

/** the overrides in force (none until the game has read its packs) */
let current: ResourceOverrides | null = null;
/** the packs' overrides from now on (the old ones' addresses let go) */
export function useOverrides(ov: ResourceOverrides | null) { if (current && current !== ov) current.dispose(); current = ov; }
/** the address of a file of the page, the packs' file in its place when one of them has it */
export const res = (pub: string): string => (current ? current.url(pub) : pub);
/** the overrides in force */
export const overrides = (): ResourceOverrides | null => current;
/**
 * the address of an entity's picture by the renderers' name for it: a path under the game's entity/ pictures (the packs'
 * first), or a whole asset id (namespace:path under textures/) that only a resource pack has
 */
/** the textures made in the game itself ($ names: skins, capes, maps), as the renderer keeps them: for the other GL contexts */
export const dynamicTextures = { get: (_name: string): { w: number; h: number; data: Uint8Array } | null => null };
export function entityUrl(name: string): string {
  const i = name.indexOf(':'); if (i < 0) return res('entity/' + name + '.png');
  const ns = name.slice(0, i), p = name.slice(i + 1);
  if (ns === 'minecraft' && p.startsWith('entity/')) return res(p + '.png');
  return current?.textureUrl(ns, p) ?? '';
}
/** the address of a sound file (a name of sounds.json, with its namespace when not the game's): the packs' first */
export function soundUrl(name: string): string {
  const i = name.indexOf(':'), ns = i < 0 ? 'minecraft' : name.slice(0, i), file = i < 0 ? name : name.slice(i + 1);
  return current?.soundUrl(ns, file) ?? (ns === 'minecraft' ? `sounds/${file}.ogg` : '');
}
