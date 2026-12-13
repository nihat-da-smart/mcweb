// What the data packs change besides functions, laid over the game's own data on every reload (ReloadableServerResources:
// TagLoader, the loot tables, predicates and item modifiers of ReloadableServerRegistries, RecipeManager,
// ServerAdvancementManager). A pack's file takes the place of the game's (or an earlier pack's) of the same id; a tag's
// entries add to what came before unless it replaces them, and a tag that names what is not there (and not as optional)
// is left out, as is any tag that names it.
import type { Game } from '../engine/game';
import type { PackData, TagFile, TagRegistry } from './datapacks';
import { registryIds } from './cmd/engine';

const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** what the game's own data was, before any pack (taken the first time packs are laid over it) */
interface Base {
  loot: Record<string, unknown>; predicates: Record<string, unknown>; recipes: Record<string, unknown>;
  itemTags: Record<string, string[]>; entityTags: Record<string, string[]>; blockTags: Record<string, string[]>;
}
let base: Base | null = null;
/** whether pack tags or advancements are laid over the game's (then the game's own come back when they go) */
let tagsLaid = false, advLaid = false;
/** the object's own keys replaced by those of `next` (those who hold the object see the change) */
function replaceAll<T>(target: Record<string, T>, next: Record<string, T>) {
  for (const k of Object.keys(target)) if (!(k in next)) delete target[k];
  Object.assign(target, next);
}
const merged = <T>(b: Record<string, T>, over: Map<string, T>): Record<string, T> => { const out = { ...b }; for (const [k, v] of over) out[k] = v; return out; };

/**
 * TagLoader.build: each tag's entries, the game's own first and then each pack's (a replacing one drops what came before),
 * references to other tags followed; an element that is not there, or a tag that cannot be built, fails the tag unless the
 * entry is optional. Keys and values in the form the game's data keeps them (`key` and `value`).
 */
export function buildTags(reg: TagRegistry | string, own: Record<string, unknown[]>, packs: Map<string, TagFile[]>, exists: (id: string) => boolean, key: (k: string) => string, value: (id: string) => string, errors: string[]): Record<string, string[]> {
  const layers = new Map<string, TagFile[]>();
  // (the game's own entries are taken as optional: what this port lacks of them is left out rather than the tag)
  const ownEntry = (v: unknown) => { const id = typeof v === 'string' ? v : String((v as { id?: unknown }).id ?? ''), tag = id.startsWith('#'), raw = tag ? id.slice(1) : id; return { id: raw.includes(':') ? raw : 'minecraft:' + raw, tag, required: false }; };
  for (const [k, vals] of Object.entries(own)) layers.set(short(k), [{ replace: false, values: (vals ?? []).map(ownEntry) }]);
  for (const [k, files] of packs) layers.set(k, [...(layers.get(k) ?? []), ...files]);
  const done = new Map<string, string[] | null>(), out: Record<string, string[]> = {};
  const build = (k: string, seen: Set<string>): string[] | null => {
    if (done.has(k)) return done.get(k)!;
    const ls = layers.get(k); if (!ls) return null;
    if (seen.has(k)) { errors.push(`Tag cycle in ${reg} tag ${k}`); return null; }
    seen.add(k);
    let ids: string[] = []; const missing: string[] = [];
    for (const l of ls) {
      if (l.replace) ids = [];
      for (const e of l.values) {
        const got = e.tag ? build(short(e.id), seen) : exists(e.id) ? [value(e.id)] : null;
        if (!got) { if (e.required) missing.push((e.tag ? '#' : '') + e.id); continue; }
        for (const x of got) if (!ids.includes(x)) ids.push(x);
      }
    }
    seen.delete(k);
    if (missing.length) { errors.push(`Couldn't load tag ${k.includes(':') ? k : 'minecraft:' + k} as it is missing following references: ${missing.join(', ')}`); done.set(k, null); return null; }
    done.set(k, ids); return ids;
  };
  for (const k of layers.keys()) { const r = build(k, new Set()); if (r) out[key(k)] = r; }
  return out;
}

/** the game's own data, taken the first time packs come near it */
function takeBase(g: Game): Base {
  const sv = g.survival, data = sv.gameData as typeof sv.gameData & { itemModifiers?: Record<string, unknown> };
  const wg = g.worldgen as { blockTags?: Record<string, string[]> };
  return (base ??= {
    loot: { ...data.loot }, predicates: { ...data.predicates }, recipes: { ...data.recipes },
    itemTags: { ...data.itemTags }, entityTags: { ...(data.entityTags ?? {}) }, blockTags: { ...(wg.blockTags ?? {}) },
  });
}
/** the block tags of the game with the packs' over them, built as applyPackData builds them (for the world generator) */
export function packBlockTags(g: Game, files: Map<string, TagFile[]>, errors: string[]): Record<string, string[]> {
  const b = takeBase(g), src = (g.survival.gameData as { tagSources?: Record<TagRegistry, Record<string, unknown[]>> }).tagSources;
  const flat = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [short(k), v]));
  return buildTags('block', src?.block ?? flat(b.blockTags), files, (id) => id.startsWith('minecraft:') && g.blocks.has(short(id)), (k) => (k.includes(':') ? k : 'minecraft:' + k), (id) => id, errors);
}
/** the packs' data laid over the game's own (after a reload); what depends on it (recipes, advancements, tags) is built again */
export async function applyPackData(g: Game, d: PackData) {
  const sv = g.survival, data = sv.gameData as typeof sv.gameData & { itemModifiers?: Record<string, unknown>; tagSources?: Record<TagRegistry, Record<string, unknown[]>> };
  const wg = g.worldgen as { blockTags?: Record<string, string[]> };
  const base = takeBase(g);
  const errors = d.errors;
  // the tags first: what follows may name them (with no pack tag at all, the game's own as they were built)
  const src = data.tagSources, anyTags = d.tags.item.size + d.tags.block.size + d.tags.entity_type.size > 0;
  if (anyTags || tagsLaid) {
    const items = new Set(Object.keys(g.assets.items ?? {})), blocks = g.blocks, entityTypes = new Set(registryIds('minecraft:entity_type').map(short));
    const flat = (m: Record<string, string[]>, pre = '') => Object.fromEntries(Object.entries(m).map(([k, v]) => [short(k), v.map((x) => (x.includes(':') ? x : pre + x))]));
    const itemTags = anyTags ? buildTags('item', src?.item ?? flat(base.itemTags, 'minecraft:'), d.tags.item, (id) => id.startsWith('minecraft:') && items.has(short(id)), (k) => k, short, errors) : base.itemTags;
    const entityTags = anyTags ? buildTags('entity_type', src?.entity_type ?? flat(base.entityTags, 'minecraft:'), d.tags.entity_type, (id) => entityTypes.has(short(id)), (k) => k, short, errors) : base.entityTags;
    const blockTags = anyTags ? buildTags('block', src?.block ?? flat(base.blockTags), d.tags.block, (id) => id.startsWith('minecraft:') && blocks.has(short(id)), (k) => (k.includes(':') ? k : 'minecraft:' + k), (id) => id, errors) : base.blockTags;
    replaceAll(data.itemTags, itemTags);
    if (data.entityTags) replaceAll(data.entityTags, entityTags);
    if (wg.blockTags) {
      // (the world's generator follows them: a /reload changes what the chunks made from now on test blocks against)
      const changed = JSON.stringify(wg.blockTags) !== JSON.stringify(blockTags);
      replaceAll(wg.blockTags, blockTags);
      if (changed && g.world && !g.world.disposed && !g.remote) g.world.setBlockTags(wg.blockTags);
    }
    sv.items.tagsChanged();
    tagsLaid = anyTags;
  }
  // loot tables, predicates and item modifiers: by id, a pack's in place of the game's
  replaceAll(data.loot, merged(base.loot, d.loot));
  replaceAll(data.predicates, merged(base.predicates, d.predicates));
  data.itemModifiers = Object.fromEntries(d.itemModifiers);
  // the recipes, and what is built of them (the crafting, cooking and brewing lists, the recipe book)
  const recipes = merged(base.recipes, d.recipes);
  const sameRecipes = Object.keys(recipes).length === Object.keys(data.recipes).length && Object.keys(recipes).every((k) => recipes[k] === data.recipes[k]);
  if (!sameRecipes) { replaceAll(data.recipes, recipes); sv.recipesChanged(); }
  // the advancements, and the player's progress in them read again
  if (d.advancements.size || advLaid) await g.advancements.reloadWith(d.advancements);
  advLaid = d.advancements.size > 0;
  for (const e of errors) console.warn(e);
}

const shortOf = (v: unknown) => short(String(v ?? ''));
const tr = (v: unknown) => (v && typeof v === 'object' ? String((v as { translate?: unknown }).translate ?? '') : '');
/**
 * the world's registries a pack can add to: the folder, the field of the game's data that holds it, and the form that
 * field keeps an entry in (as tools/build-data.mjs makes it from the game's own)
 */
const REGISTRY_FIELDS: Record<string, [string, (j: any, n: string) => unknown]> = {
  dialog: ['dialogs', (j) => j],
  enchantment: ['enchantments', (j) => j],
  jukebox_song: ['jukeboxSongs', (j) => ({ sound: shortOf(typeof j.sound_event === 'string' ? j.sound_event : j.sound_event?.sound_id), length: j.length_in_seconds ?? 0, comparator: j.comparator_output ?? 0, name: tr(j.description) })],
  trim_material: ['trimMaterials', (j, n) => ({ palette: shortOf(j.palette_id ?? j.asset_name ?? n), color: j.description?.color ?? null, key: tr(j.description) })],
  trim_pattern: ['trimPatterns', (j, n) => ({ asset: shortOf(j.asset_id ?? n), decal: !!j.decal, key: tr(j.description) })],
  painting_variant: ['paintings', (j, n) => ({ asset: shortOf(j.asset_id ?? n), w: j.width ?? 1, h: j.height ?? 1, title: tr(j.title), author: tr(j.author) })],
  banner_pattern: ['bannerPatterns', (j, n) => ({ asset: shortOf(j.asset_id ?? n), key: j.translation_key ?? '' })],
  instrument: ['instruments', (j) => ({ sound: shortOf(typeof j.sound_event === 'string' ? j.sound_event : j.sound_event?.sound_id), range: j.range ?? 0, duration: j.use_duration ?? 0, key: tr(j.description) })],
  villager_trade: ['villagerTrades', (j) => j],
  trade_set: ['tradeSets', (j) => j],
  trial_spawner: ['trialSpawners', (j) => j],
  sulfur_cube_archetype: ['sulfurCubeArchetypes', (j) => j],
  dispense_behavior: ['dispenseBehaviors', (j) => j],
  damage_type: ['damageTypes', (j) => j],
  chat_type: ['chatTypes', (j) => j],
  test_instance: ['testInstances', (j) => j],
  test_environment: ['testEnvironments', (j) => j],
  ...Object.fromEntries(['wolf_variant', 'wolf_sound_variant', 'cat_variant', 'cat_sound_variant', 'pig_variant', 'pig_sound_variant', 'cow_variant', 'cow_sound_variant', 'chicken_variant', 'chicken_sound_variant', 'frog_variant', 'zombie_nautilus_variant'].map((r) => [r, ['variants.' + r, (j: any) => j] as [string, (j: any, n: string) => unknown]])),
};
/** the object a field of the game's data names (`variants.wolf_variant`: one inside another), made when it is not there */
function slot(data: Record<string, any>, field: string): Record<string, unknown> {
  const i = field.indexOf('.'); if (i < 0) return (data[field] ??= {});
  const outer = (data[field.slice(0, i)] ??= {}); return (outer[field.slice(i + 1)] ??= {});
}
const TAG_FIELDS: Record<string, string> = { dialog: 'dialogTags', enchantment: 'enchantmentTags', painting_variant: 'paintingTags', banner_pattern: 'bannerPatternTags', instrument: 'instrumentTags', villager_trade: 'tradeTags', damage_type: 'damageTags', mob_effect: 'mobEffectTags' };
/** the game's own entries of those registries and their tags (taken the first time a world's packs are laid over them) */
let baseRegistries: Record<string, Record<string, unknown>> | null = null;
/**
 * the registries of the world that packs can add to (RegistryDataLoader: read when the world opens, not again with
 * /reload), a pack's entry in place of the game's of the same id, and their tags built over the game's own
 */
export function applyWorldRegistries(g: Game, d: PackData) {
  const data = g.survival.gameData as unknown as Record<string, Record<string, unknown> | undefined>;
  const fields = [...Object.values(REGISTRY_FIELDS).map((f) => f[0]), ...Object.values(TAG_FIELDS)];
  if (!baseRegistries) { baseRegistries = {}; for (const f of fields) baseRegistries[f] = { ...slot(data, f) }; }
  const entries: Record<string, Record<string, unknown>> = {};
  for (const [folder, [field, form]] of Object.entries(REGISTRY_FIELDS)) {
    const over = new Map<string, unknown>();
    for (const [k, j] of d.registries.get(folder) ?? []) { try { over.set(k, form(j, k.includes(':') ? k.slice(k.indexOf(':') + 1) : k)); } catch (e) { d.errors.push(`Couldn't read ${folder} ${k}: ${e}`); } }
    const next = merged(baseRegistries[field], over); entries[folder] = next;
    replaceAll(slot(data, field), next);
  }
  for (const [folder, field] of Object.entries(TAG_FIELDS)) {
    const files = d.registryTags.get(folder), own = baseRegistries[field] as Record<string, string[]>;
    const ownFull = Object.fromEntries(Object.entries(own).map(([k, v]) => [k, v.map((x) => (x.includes(':') ? x : 'minecraft:' + x))]));
    const exists = (id: string) => (entries[folder] ? short(id) in entries[folder] || id in entries[folder] : true);
    replaceAll(slot(data, field), files?.size ? buildTags(folder as TagRegistry, ownFull, files, exists, (k) => k, short, d.errors) : own);
  }
  g.gameTests?.registriesChanged();
}
/** the game's own data again, without any pack's (a world is left for another: its packs go with it) */
export function resetPackData(g: Game) {
  if (!base) return;
  const sv = g.survival, data = sv.gameData as typeof sv.gameData & { itemModifiers?: Record<string, unknown> };
  const wg = g.worldgen as { blockTags?: Record<string, string[]> };
  if (tagsLaid) {
    replaceAll(data.itemTags, base.itemTags);
    if (data.entityTags) replaceAll(data.entityTags, base.entityTags);
    if (wg.blockTags) replaceAll(wg.blockTags, base.blockTags);
    sv.items.tagsChanged(); tagsLaid = false;
  }
  replaceAll(data.loot, base.loot); replaceAll(data.predicates, base.predicates); data.itemModifiers = {};
  const same = Object.keys(base.recipes).length === Object.keys(data.recipes).length && Object.keys(base.recipes).every((k) => base!.recipes[k] === data.recipes[k]);
  if (!same) { replaceAll(data.recipes, base.recipes); sv.recipesChanged(); }
  if (advLaid) { g.advancements.resetTree(); advLaid = false; }
  const gd = g.survival.gameData as unknown as Record<string, Record<string, unknown> | undefined>;
  if (baseRegistries) for (const [f, own] of Object.entries(baseRegistries)) replaceAll(slot(gd, f), own);
  g.gameTests?.registriesChanged();
}
