// Data packs (PackRepository, FolderRepositorySource, Pack.readPackMetadata, PackFormat, ServerFunctionLibrary's file
// listing): the packs of a world, kept in its store as the zip files they came in ("file/" and the name), and "vanilla"
// (the game's own, always in use, at the bottom). The enabled ones in order (a later one's file takes the place of an
// earlier one's) give the functions and the function tags; pack.mcmeta gives the description and the versions it was
// made for, and overlays the files for this version of the game.
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';

/** PackCompatibility */
export type Compat = 'compatible' | 'old' | 'new' | 'unknown';
export interface PackInfo { id: string; title: string; description: unknown; compat: Compat }
/** a tag file as read */
export interface TagFile { replace: boolean; values: { id: string; tag: boolean; required: boolean }[] }
/** what the enabled packs give the function library */
export interface PackFunctions { functions: Map<string, string>; tags: Map<string, TagFile[]> }
/** the tag registries a pack's tags are read for */
export type TagRegistry = 'item' | 'block' | 'entity_type';
/**
 * what the enabled packs give besides (ReloadableServerResources): loot tables, predicates, item modifiers, recipes and
 * advancements by id (the minecraft namespace left off), the layers of each tag, and what did not read
 */
export interface PackData {
  loot: Map<string, unknown>; predicates: Map<string, unknown>; itemModifiers: Map<string, unknown>; recipes: Map<string, unknown>; advancements: Map<string, unknown>;
  tags: Record<TagRegistry, Map<string, TagFile[]>>; errors: string[];
  /**
   * the registries of the world (RegistryDataLoader: read when the world opens, not with /reload) by folder, and the tags
   * of those registries: dialogs, enchantments, jukebox songs, trims, paintings, banner patterns, instruments, villager
   * trades and trade sets, trial spawners, sulfur cube archetypes
   */
  registries: Map<string, Map<string, unknown>>; registryTags: Map<string, Map<string, TagFile[]>>;
}
/** the folders of the world's registries a pack can add to, and those of their tags */
export const WORLD_REGISTRIES = ['dialog', 'enchantment', 'jukebox_song', 'trim_material', 'trim_pattern', 'painting_variant', 'banner_pattern', 'instrument', 'villager_trade', 'trade_set', 'trial_spawner', 'sulfur_cube_archetype', 'damage_type', 'chat_type',
  'wolf_variant', 'wolf_sound_variant', 'cat_variant', 'cat_sound_variant', 'pig_variant', 'pig_sound_variant', 'cow_variant', 'cow_sound_variant', 'chicken_variant', 'chicken_sound_variant', 'frog_variant', 'zombie_nautilus_variant',
  'test_instance', 'test_environment'];
export const WORLD_TAGS = ['dialog', 'enchantment', 'painting_variant', 'banner_pattern', 'instrument', 'villager_trade', 'damage_type', 'mob_effect'];
const WORLD_PATTERN = [...WORLD_REGISTRIES, ...WORLD_TAGS.map((t) => 'tags\\/' + t)].join('|');
/** the world generation files of a pack (read as a world opens: the registries of its generator) */
const WORLDGEN_FILE = /^data\/([^/]+)\/(worldgen\/(?:biome|block_state_provider|carver|density_function|feature|material_condition|material_rule|multi_noise_biome_source_parameter_list|noise|noise_settings|placed_feature|processor_list|structure|structure_set|template_pool)|dimension|dimension_type|tags\/worldgen\/biome|tags\/worldgen\/structure|tags\/worldgen\/feature)\/(.+)\.json$/;
/** the world generation of the packs: each folder's files by their whole id, and the biome and structure tags in layers */
export interface PackWorldgen { files: Map<string, Map<string, any>>; tags: Map<string, Map<string, TagFile[]>>; errors: string[] }
/** the data files of a pack this port reads besides functions */
const DATA_FILE = new RegExp('^data\\/([^/]+)\\/(loot_table|predicate|item_modifier|recipe|advancement|tags\\/item|tags\\/block|tags\\/entity_type|' + WORLD_PATTERN + ')\\/(.+)\\.json$');
/** a tag file's entries: an id or a tag, required unless it says not */
function readTagFile(text: string): TagFile {
  const j = JSON.parse(text.replace(/^\uFEFF/, '')) as { replace?: boolean; values?: unknown[] };
  const values = (j.values ?? []).map((v) => {
    const o = typeof v === 'string' ? { id: v, required: true } : { id: String((v as { id?: unknown }).id ?? ''), required: (v as { required?: unknown }).required !== false };
    const tag = o.id.startsWith('#'), id = tag ? o.id.slice(1) : o.id;
    return { id: id.includes(':') ? id : 'minecraft:' + id, tag, required: o.required };
  });
  return { replace: !!j.replace, values };
}
const shortKey = (ns: string, path: string) => (ns === 'minecraft' ? path : ns + ':' + path);
interface StoreLike { getMeta<T>(k: string): Promise<T | undefined>; setMeta(k: string, v: unknown): Promise<unknown> }

// ---------------- PackFormat: a version of the format, as a major number and a minor one
type PF = [number, number];
/** the data pack format of the game (version.json pack_version data_major and data_minor) */
let FORMAT: PF = [121, 0];
export const setDataFormat = (major: number, minor = 0) => { FORMAT = [major, minor]; };
const MAXI = 2147483647;
const cmp = (a: PF, b: PF) => a[0] - b[0] || a[1] - b[1];
const nonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** PackFormat's codec: a number, or a list of one or two (the minor one when left out: 0 at the bottom of a range, any at the top) */
function readPF(v: unknown, defMinor: number): PF | undefined | null {
  if (v === undefined) return undefined;
  if (nonNeg(v)) return [v, defMinor];
  if (Array.isArray(v) && v.length >= 1 && v.length <= 256 && v.every(nonNeg)) return v.length > 1 ? [v[0], v[1]] : [v[0], defMinor];
  return null;
}
/** InclusiveRange of numbers: one number, a list of two, or min_inclusive and max_inclusive */
function readRange(v: unknown): [number, number] | undefined | null {
  if (v === undefined) return undefined;
  if (typeof v === 'number' && Number.isInteger(v)) return [v, v];
  if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isInteger(x))) return v[0] <= v[1] ? [v[0], v[1]] : null;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (typeof o.min_inclusive === 'number' && typeof o.max_inclusive === 'number' && o.min_inclusive <= o.max_inclusive) return [o.min_inclusive, o.max_inclusive];
  }
  return null;
}
/** the last data pack format without minor versions (PackFormat.lastPreMinorVersion) */
const LAST_PRE_MINOR = 81;
const formatFits = (f: number, lo: number, hi: number) => f >= lo && f <= hi && f >= 15;
/**
 * PackFormat.IntermediaryFormat.validate for a pack: min_format and max_format (newer packs), supported_formats with
 * pack_format (older ones), or pack_format alone (oldest); null when the declaration does not hold together
 */
function supportedFormats(p: Record<string, unknown>): [PF, PF] | null {
  const min = readPF(p.min_format, 0), max = readPF(p.max_format, MAXI), supported = readRange(p.supported_formats);
  if (min === null || max === null || supported === null) return null;
  if (p.pack_format !== undefined && typeof p.pack_format !== 'number') return null;
  const format = typeof p.pack_format === 'number' ? Math.trunc(p.pack_format) : undefined;
  if ((min === undefined) !== (max === undefined)) return null;
  if (min && max) {
    if (cmp(min, max) > 0) return null;
    if (min[0] > LAST_PRE_MINOR) {
      if (supported) return null;
      if (format !== undefined && !formatFits(format, min[0], max[0])) return null;
    } else {
      if (!supported || supported[0] !== min[0] || (supported[1] !== max[0] && supported[1] !== LAST_PRE_MINOR)) return null;
      if (format === undefined || !formatFits(format, min[0], max[0])) return null;
    }
    return [min, max];
  }
  if (supported) { if (supported[1] > LAST_PRE_MINOR || format === undefined || !formatFits(format, supported[0], supported[1])) return null; return [[supported[0], 0], [supported[1], 0]]; }
  if (format !== undefined) return format > LAST_PRE_MINOR ? null : [[format, 0], [format, 0]];
  return null;
}
/** PackCompatibility.forVersion */
function compatOf(range: [PF, PF] | null, format: PF = FORMAT): Compat {
  if (!range || range[0][0] === MAXI) return 'unknown';
  if (cmp(range[1], format) < 0) return 'old';
  return cmp(format, range[0]) < 0 ? 'new' : 'compatible';
}
/** a pack's compatibility (from the "pack" section of its pack.mcmeta) with a version of the format: a resource pack's */
export const packCompatibility = (pack: unknown, format: [number, number]): Compat => (pack && typeof pack === 'object' ? compatOf(supportedFormats(pack as Record<string, unknown>), format) : 'unknown');
/** OverlayMetadataSection.overlaysForVersion: the directories of the overlays made for this version, in order */
export function overlaysFor(meta: Record<string, unknown>, format: PF = FORMAT): string[] {
  const entries = (meta.overlays as { entries?: unknown } | undefined)?.entries;
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const e of entries as Record<string, unknown>[]) {
    if (!e || typeof e.directory !== 'string' || !/^[-_a-zA-Z0-9.]+$/.test(e.directory)) continue;
    const min = readPF(e.min_format, 0), max = readPF(e.max_format, MAXI), formats = readRange(e.formats);
    let range: [PF, PF] | null = null;
    if (min && max) range = [min, max];
    else if (formats) range = [[formats[0], 0], [formats[1], MAXI]];
    if (range && cmp(range[0], format) <= 0 && cmp(format, range[1]) <= 0) out.push(e.directory);
  }
  return out;
}

/** a pack read from its zip: its files (with the overlays for this version laid over), its pack.mcmeta and its picture */
interface Pack { files: Map<string, Uint8Array>; meta: Record<string, unknown> | null; icon: Uint8Array | null }
function readPack(zip: Uint8Array): Pack {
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
  for (const n of names) if (n.startsWith('data/')) files.set(n, raw[n]);
  // the overlays for this version, each over what came before
  if (meta) for (const o of overlaysFor(meta)) { const dir = o + '/'; for (const n of names) if (n.startsWith(dir + 'data/')) files.set(n.slice(dir.length), raw[n]); }
  return { files, meta, icon: raw['pack.png'] ?? null };
}

/** the game's feature packs (ServerPacksSource: data/minecraft/datapacks/<id>, the experiments), by id, read with the game */
export const featurePacks = new Map<string, Uint8Array>();
export async function loadFeaturePacks() {
  try {
    const names = await fetch('datapacks/index.json').then((r) => (r.ok ? r.json() : [])) as string[];
    await Promise.all(names.map(async (n) => { const r = await fetch('datapacks/' + n + '.zip'); if (r.ok) featurePacks.set(n, new Uint8Array(await r.arrayBuffer())); }));
  } catch { /* the setup made none */ }
}
/** FeatureFlags: the flags that are experiments (every flag a pack can ask for here) */
export const isExperimental = (features: readonly string[]) => features.length > 0;
/** where a pack comes from (PackSource): the game, its features, or the world */
export type PackSourceKind = 'builtin' | 'feature' | 'world';
/**
 * The packs of a world (in its store), or of a world being made (in memory until it is). The packs in use go from the
 * bottom up; the ones there were at the last reload that were left out are remembered as turned off.
 */
export class DataPacks {
  /**
   * WorldDataConfiguration.enabledFeatures: the feature flags of the world, set when it is made by the packs it is made
   * with (a pack that asks for a flag the world does not have cannot be used in it)
   */
  features: string[] = [];
  /** the world's own packs: their zip, by name (the pack is "file/" and the name) */
  private zips = new Map<string, Uint8Array>();
  private cache = new Map<string, Pack>();
  /** the packs in use, from the bottom up (a later one's files over an earlier one's): "vanilla" and those of the world */
  enabled: string[] = ['vanilla'];
  /** WorldDataConfiguration.dataPacks().getDisabled: the packs there were at the last reload that were not in use */
  private disabled: string[] = [];
  private store: StoreLike | null = null;
  private saving: Promise<unknown> = Promise.resolve();
  /** what is being written to the store, done */
  flush(): Promise<unknown> { return this.saving; }
  /** whether the world has any pack of its own */
  get hasOwn(): boolean { return this.zips.size > 0; }
  /**
   * MinecraftServer.configurePackRepository: the packs in use as saved (those still there), and any pack found since that
   * was never turned off, at the top
   */
  async open(store: StoreLike | null) { await this.read(store, store); }
  /**
   * CreateWorldScreen.createTempDataPackDirFromExistingWorld: the packs of another world and its choice of them, to make
   * a world like it with (kept here only)
   */
  async copyFrom(store: StoreLike) { await this.read(store, null); }
  private async read(from: StoreLike | null, keep: StoreLike | null) {
    const store = from;
    this.store = keep; this.zips.clear(); this.cache.clear();
    const d = store ? await store.getMeta<{ enabled?: string[]; disabled?: string[]; names?: string[]; features?: string[] }>('datapacks') : undefined;
    this.features = Array.isArray(d?.features) ? d!.features.filter((f): f is string => typeof f === 'string') : [];
    // (a world being made may have any flag: those of the packs chosen for it)
    this.creating = !keep;
    if (store) for (const n of d?.names ?? []) { const z = await store.getMeta<Uint8Array>('pack:' + n); if (z instanceof Uint8Array) this.zips.set(n, z); }
    this.disabled = d?.disabled ?? [];
    // MinecraftServer.configurePackRepository: the packs in use that are still there, the new ones that come in by
    // themselves (not the features), none that asks for a flag the world lacks
    const sel = [...new Set((d?.enabled ?? ['vanilla']).filter((id) => this.exists(id)))];
    for (const id of this.ids()) if (!this.disabled.includes(id) && !sel.includes(id) && this.source(id) !== 'feature') sel.push(id);
    this.select((sel.length ? sel : ['vanilla']).filter((id) => this.creating || this.missingFlags(id).length === 0));
  }
  /** a world being made (its flags follow its packs) */
  private creating = false;
  /** the flags a pack asks for (FeatureFlagsMetadataSection) */
  requestedFeatures(id: string): string[] {
    const f = (this.pack(id)?.meta?.features as { enabled?: unknown } | undefined)?.enabled;
    return Array.isArray(f) ? f.map(String).map((x) => (x.includes(':') ? x : 'minecraft:' + x)) : [];
  }
  /** FeatureFlags.printMissingFlags: those it asks for that the world does not have, in order */
  missingFlags(id: string): string[] { return this.requestedFeatures(id).filter((f) => !this.features.includes(f)).sort(); }
  /** the flags of the packs in use (WorldDataConfiguration of a world being made) */
  selectedFeatures(): string[] { return [...new Set(this.enabled.flatMap((id) => this.requestedFeatures(id)))].sort(); }
  source(id: string): PackSourceKind { return id === 'vanilla' ? 'builtin' : featurePacks.has(id) ? 'feature' : 'world'; }
  /** the packs of a world being made, put in the world's store (as they are kept for it) */
  async copyTo(store: StoreLike) {
    for (const [n, z] of this.zips) await store.setMeta('pack:' + n, z);
    // (the world is made with the flags of the packs it is made with)
    this.features = this.selectedFeatures();
    await store.setMeta('datapacks', { enabled: this.enabled, disabled: this.disabled, names: [...this.zips.keys()], features: this.features });
  }
  /** ReloadCommand.discoverNewPacks: those in use, and those found since that were never turned off */
  discover(): string[] { const sel = [...this.enabled]; for (const id of this.ids()) if (!this.disabled.includes(id) && !sel.includes(id) && this.source(id) !== 'feature' && !this.missingFlags(id).length) sel.push(id); return sel; }
  /** PackRepository.setSelected (rebuildSelected: what is there, the default pack at the bottom when left out); kept as the world's */
  select(list: string[]) {
    // (configurePackRepository: a pack that asks for a flag the world lacks is left out)
    const sel = [...new Set(list.filter((id) => this.exists(id) && (this.creating || !this.missingFlags(id).length)))];
    if (!sel.includes('vanilla')) sel.unshift('vanilla');
    this.enabled = sel; this.disabled = this.ids().filter((id) => !sel.includes(id));
    void this.persist();
  }
  private persist(): Promise<unknown> {
    const s = this.store, d = { enabled: this.enabled, disabled: this.disabled, names: [...this.zips.keys()], features: this.features };
    return (this.saving = this.saving.then(() => s?.setMeta('datapacks', d)).catch((e) => console.warn('data packs', e)));
  }
  exists(id: string): boolean { return id === 'vanilla' || ((featurePacks.has(id) || (id.startsWith('file/') && this.zips.has(id.slice(5)))) && !!this.pack(id)?.meta?.pack); }
  /** PackRepository.getAvailableIds: every pack there is, by id (one without its pack.mcmeta is not a pack) */
  ids(): string[] { return ['vanilla', ...featurePacks.keys(), ...[...this.zips.keys()].map((n) => 'file/' + n)].filter((id) => this.exists(id)).sort(); }
  private pack(id: string): Pack | null {
    if (!id.startsWith('file/') && !featurePacks.has(id)) return null;
    let p = this.cache.get(id); if (p) return p;
    const z = featurePacks.get(id) ?? this.zips.get(id.slice(5)); if (!z) return null;
    p = readPack(z); this.cache.set(id, p); return p;
  }
  /** the pack's title (its name), its description (a text component) and whether it was made for this version */
  info(id: string): PackInfo {
    if (id === 'vanilla') return { id, title: 'Default', description: { translate: 'dataPack.vanilla.description' }, compat: 'compatible' };
    const pk = this.pack(id)?.meta?.pack as Record<string, unknown> | undefined;
    // (a feature pack's title is its id: ServerPacksSource.getPackTitle)
    return { id, title: id.startsWith('file/') ? id.slice(5) : id, description: pk?.description ?? '', compat: pk && typeof pk === 'object' ? compatOf(supportedFormats(pk)) : 'unknown' };
  }
  /** the pack's pack.png, if it has one */
  icon(id: string): Uint8Array | null { return this.pack(id)?.icon ?? null; }
  /** a pack put in the world (a zip, or the files of a folder made into one), under a name not taken yet; not yet in use */
  async add(name: string, data: Uint8Array | Map<string, Uint8Array>): Promise<string> {
    const zip = data instanceof Uint8Array ? data : zipSync(Object.fromEntries(data));
    const base = name.replace(/[\\/:*?"<>|\n\r\t\0\f`]/g, '_') || 'pack'; let n = base, k = 1;
    while (this.zips.has(n)) n = base + ' (' + ++k + ')';
    this.zips.set(n, zip); this.cache.delete('file/' + n);
    const s = this.store;
    this.saving = this.saving.then(() => s?.setMeta('pack:' + n, zip));
    await this.persist();
    return 'file/' + n;
  }
  /** DataPackCommand create: an empty pack with its pack.mcmeta (PackMetadataSection of this version) */
  async create(name: string, description: unknown): Promise<string> {
    const meta = { pack: { description, min_format: FORMAT[0], max_format: FORMAT[0] } };
    return this.add(name, new Map([['pack.mcmeta', strToU8(JSON.stringify(meta, null, 2))]]));
  }
  /** the functions and function tags of the enabled packs, a later pack's over an earlier one's */
  functions(): PackFunctions {
    const functions = new Map<string, string>(), tags = new Map<string, TagFile[]>();
    for (const id of this.enabled) {
      const p = this.pack(id); if (!p) continue;
      for (const [path, bytes] of p.files) {
        let m = /^data\/([^/]+)\/function\/(.+)\.mcfunction$/.exec(path);
        if (m) { functions.set(m[1] + ':' + m[2], strFromU8(bytes)); continue; }
        m = /^data\/([^/]+)\/tags\/function\/(.+)\.json$/.exec(path);
        if (m) { try { const key = m[1] + ':' + m[2]; tags.set(key, [...(tags.get(key) ?? []), readTagFile(strFromU8(bytes))]); } catch { /* a tag that does not read is left out */ } }
      }
    }
    return { functions, tags };
  }
  /** the structure templates of the enabled packs (data/<namespace>/structure/<path>.nbt), a later pack's file over an earlier one's */
  structureFiles(): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    for (const id of this.enabled) {
      const p = this.pack(id); if (!p) continue;
      for (const [path, bytes] of p.files) { const m = /^data\/([a-z0-9_.-]+)\/structure\/([a-z0-9_./-]+)\.nbt$/.exec(path); if (m) out.set(m[1] + ':' + m[2], bytes); }
    }
    return out;
  }
  /** the world generation of the enabled packs, a later pack's file over an earlier one's (a tag's layers one over another) */
  worldgen(): PackWorldgen {
    const out: PackWorldgen = { files: new Map(), tags: new Map(), errors: [] };
    for (const id of this.enabled) {
      const p = this.pack(id); if (!p) continue;
      for (const [path, bytes] of p.files) {
        const m = WORLDGEN_FILE.exec(path); if (!m) continue;
        const key = m[1] + ':' + m[3], folder = m[2];
        try {
          if (folder.startsWith('tags/')) { const t = folder.slice(5); let tags = out.tags.get(t); if (!tags) out.tags.set(t, (tags = new Map())); tags.set(key, [...(tags.get(key) ?? []), readTagFile(strFromU8(bytes))]); }
          else { let files = out.files.get(folder); if (!files) out.files.set(folder, (files = new Map())); files.set(key, JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, ''))); }
        } catch (e) { out.errors.push(`Couldn't parse data file ${key} from ${folder}: ${e instanceof Error ? e.message : e}`); }
      }
    }
    return out;
  }
  /** the rest of what the enabled packs hold, a later pack's file over an earlier one's (a tag's layers one over another) */
  data(): PackData {
    const out: PackData = { loot: new Map(), predicates: new Map(), itemModifiers: new Map(), recipes: new Map(), advancements: new Map(), tags: { item: new Map(), block: new Map(), entity_type: new Map() }, errors: [], registries: new Map(), registryTags: new Map() };
    const kinds: Record<string, Map<string, unknown>> = { loot_table: out.loot, predicate: out.predicates, item_modifier: out.itemModifiers, recipe: out.recipes, advancement: out.advancements };
    for (const r of WORLD_REGISTRIES) out.registries.set(r, (kinds[r] = new Map()));
    for (const r of WORLD_TAGS) out.registryTags.set(r, new Map());
    for (const id of this.enabled) {
      const p = this.pack(id); if (!p) continue;
      for (const [path, bytes] of p.files) {
        const m = DATA_FILE.exec(path);
        if (!m) continue;
        const key = shortKey(m[1], m[3]);
        try {
          const wt = m[2].startsWith('tags/') ? out.registryTags.get(m[2].slice(5)) : undefined;
          if (wt) wt.set(key, [...(wt.get(key) ?? []), readTagFile(strFromU8(bytes))]);
          else if (m[2].startsWith('tags/')) { const reg = m[2].slice(5) as TagRegistry, map = out.tags[reg]; map.set(key, [...(map.get(key) ?? []), readTagFile(strFromU8(bytes))]); }
          else kinds[m[2]].set(key, JSON.parse(strFromU8(bytes).replace(/^﻿/, '')));
        } catch (e) { out.errors.push(`Couldn't parse data file ${m[1]}:${m[3]} from ${m[2]}: ${e instanceof Error ? e.message : e}`); }
      }
    }
    return out;
  }
}
