// Resource packs (ClientPackSource, FolderRepositorySource and PackRepository for the client's resources): the game's own
// ("vanilla", always in use, at the bottom), the game's built-in ones from the launcher's assets (Programmer Art, High
// Contrast) and those the player adds, kept in the browser's storage as the zip files they came in. The packs in use, from
// the bottom up, lay their files over the game's (ResourceOverrides): the textures of blocks, items, entities, particles,
// paintings, maps and the interface, the language strings, the splashes. Models, block states, sounds, shaders and the
// measures of the font stay the game's.
import { unzipSync, zipSync, strFromU8 } from 'fflate';
import { packCompatibility, overlaysFor, type Compat } from '../game/datapacks';
import { Store } from './storage';

/** the resource pack format of the game (version.json pack_version resource_major and resource_minor) */
let FORMAT: [number, number] = [97, 1];
export const setResourceFormat = (major: number, minor = 0) => { FORMAT = [major, minor]; };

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
  layers(): Map<string, Uint8Array>[] { return this.enabled.slice(this.enabled.indexOf('vanilla') + 1).map((id) => this.pack(id)?.files ?? new Map()); }
}

/** a sprite of an atlas whose picture a pack changed: its pixels at the cell's size, and its frames if it moves */
interface Anim { sprite: number; size: number; count: number; interpolate: boolean; frames: { index: number; time: number }[]; y: number }
export interface AtlasInfo { width: number; height: number; names: string[]; x: number[]; y: number[]; size: number[]; alpha: number[]; avg: number[]; mip: string[]; bias: number[]; anims: Anim[] }

async function decode(bytes: Uint8Array): Promise<ImageBitmap | null> { try { return await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' })); } catch { return null; } }
async function toImage(c: HTMLCanvasElement): Promise<HTMLImageElement> {
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
  const img = new Image(); img.src = URL.createObjectURL(blob!); await img.decode(); return img;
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
  /** SplashManager: the top pack's splashes */
  splashes(): string[] | null { const d = this.get('texts/splashes.txt'); return d ? strFromU8(d).split('\n').map((s) => s.trim()).filter((s) => s.length > 0) : null; }
  dispose() { for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); }

  /**
   * The block atlas with the packs' sprites in the cells of the game's (each scaled to its cell), the moving ones on a
   * sheet of their own: a pack's picture of a sprite that moves is taken with its frames, one that the pack made still
   * stops moving, and one the pack made move starts.
   */
  async patchAtlas(info: AtlasInfo, atlasImg: HTMLImageElement, animImg: HTMLImageElement | null): Promise<{ atlas: HTMLImageElement; anim: HTMLImageElement | null; info: AtlasInfo }> {
    const hits: [number, ImageBitmap, any][] = [];
    await Promise.all(info.names.map(async (n, i) => { const d = this.get('textures/' + n + '.png'); if (!d) return; const b = await decode(d); if (b) hits.push([i, b, json(this.get('textures/' + n + '.png.mcmeta'))]); }));
    if (!hits.length) return { atlas: atlasImg, anim: animImg, info };
    const c = document.createElement('canvas'); c.width = info.width; c.height = info.height;
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.drawImage(atlasImg, 0, 0);
    const mip = info.mip.slice(), bias = info.bias.slice(), alpha = info.alpha.slice(), avg = info.avg.slice(), changed = new Map<number, [ImageBitmap, any]>();
    for (const [i, b, meta] of hits) {
      const S = info.size[i], w = b.width, frames = Math.max(1, Math.floor(b.height / Math.max(1, w)));
      g.clearRect(info.x[i], info.y[i], S, S);
      g.drawImage(b, 0, 0, w, frames > 1 && meta?.animation ? w : b.height, info.x[i], info.y[i], S, S);
      const tm = meta?.texture; if (tm?.mipmap_strategy) mip[i] = tm.mipmap_strategy; if (typeof tm?.alpha_cutoff_bias === 'number') bias[i] = tm.alpha_cutoff_bias;
      // (the sprite's transparency, which decides the layer its faces are drawn in, and its average colour, as the setup works them out)
      const px = g.getImageData(info.x[i], info.y[i], S, S).data;
      let zero = false, partial = false, r = 0, gg = 0, bb = 0, n = 0;
      for (let k = 0; k < px.length; k += 4) { const a = px[k + 3]; if (a === 0) zero = true; else { if (a < 255) partial = true; r += px[k]; gg += px[k + 1]; bb += px[k + 2]; n++; } }
      alpha[i] = partial ? 2 : zero ? 1 : 0;
      avg[i] = n ? (Math.round(r / n) << 16) | (Math.round(gg / n) << 8) | Math.round(bb / n) : 0;
      changed.set(i, [b, meta]);
    }
    // the moving sprites: the game's (where no pack changed them) and the packs'
    const anims: Anim[] = [], rows: ([ImageBitmap | HTMLImageElement, number, number, number] | null)[] = [];
    let y = 0, w = 0;
    for (const a of info.anims) {
      if (changed.has(a.sprite)) continue;
      anims.push({ ...a, y }); rows.push(animImg ? [animImg, 0, a.y, a.count * a.size] : null); y += a.size; w = Math.max(w, a.count * a.size);
    }
    for (const [i, [b, meta]] of changed) {
      const am = meta?.animation, fw = b.width, count = Math.floor(b.height / Math.max(1, fw));
      if (!am || count < 2) continue;
      const S = info.size[i];
      const frames = (Array.isArray(am.frames) ? am.frames : Array.from({ length: count }, (_, k) => k)).map((f: any) => (typeof f === 'number' ? { index: f, time: am.frametime || 1 } : { index: f.index, time: f.time || am.frametime || 1 })).filter((f: { index: number }) => f.index >= 0 && f.index < count);
      if (!frames.length) continue;
      anims.push({ sprite: i, size: S, count, interpolate: !!am.interpolate, frames, y }); rows.push([b, -1, fw, count]); y += S; w = Math.max(w, count * S);
    }
    let anim: HTMLImageElement | null = null;
    if (anims.length) {
      const s = document.createElement('canvas'); s.width = Math.max(1, w); s.height = Math.max(1, y);
      const sg = s.getContext('2d')!; sg.imageSmoothingEnabled = false;
      anims.forEach((a, k) => {
        const r = rows[k]; if (!r) return;
        // (the game's rows as they were; a pack's picture cut into its frames, each to the cell's size)
        if (r[1] === 0) sg.drawImage(r[0], 0, r[2], r[3], a.size, 0, a.y, r[3], a.size);
        else for (let f = 0; f < a.count; f++) sg.drawImage(r[0], 0, f * r[2], r[2], r[2], f * a.size, a.y, a.size, a.size);
      });
      anim = await toImage(s);
    }
    return { atlas: await toImage(c), anim, info: { ...info, mip, bias, alpha, avg, anims } };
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
  /** the interface's sprite atlas with the packs' sprites in their places (each scaled to the game's size) */
  async patchUiAtlas(sprites: Record<string, { x: number; y: number; w: number; h: number }>, atlas: HTMLImageElement): Promise<HTMLImageElement> {
    const hits: [{ x: number; y: number; w: number; h: number }, ImageBitmap][] = [];
    await Promise.all(Object.entries(sprites).map(async ([name, r]) => {
      // (the mob effect icons sit beside the GUI sprites, under their own folder)
      const d = this.get(name.startsWith('mob_effect/') ? 'textures/' + name + '.png' : 'textures/gui/sprites/' + name + '.png'); if (!d) return;
      const b = await decode(d); if (b) hits.push([r, b]);
    }));
    if (!hits.length) return atlas;
    const c = document.createElement('canvas'); c.width = atlas.width; c.height = atlas.height;
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.drawImage(atlas, 0, 0);
    for (const [r, b] of hits) { g.clearRect(r.x, r.y, r.w, r.h); g.drawImage(b, 0, 0, b.width, Math.min(b.height, b.width * (r.h / r.w) || b.height), r.x, r.y, r.w, r.h); }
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
