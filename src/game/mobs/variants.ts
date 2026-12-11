// The mob variant registries (wolf_variant, cat_variant, pig_variant, cow_variant, chicken_variant, frog_variant,
// zombie_nautilus_variant) and the sound variant registries (wolf, cat, pig, cow and chicken sound variants): the game's
// own entries with the data packs' laid over them. A mob that spawns takes a variant by the entries' spawn conditions
// (VariantUtils.selectVariantToSpawn: of every entry's conditions that hold, those of the highest priority, one of them at
// random) and a sound variant at random; its pictures, model and sounds are the entry's.

let source: () => Record<string, Record<string, any>> = () => ({});
/** where the registries are (the game's data, with the packs' entries once a world's packs are read) */
export function useVariants(get: () => Record<string, Record<string, any>>) { source = get; }
const full = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** a registry's ids in its order (RegistryDataLoader registers the entries by id) */
export function variantIds(registry: string): string[] {
  return Object.keys(source()[registry] ?? {}).sort((a, b) => { const x = full(a), y = full(b); return x < y ? -1 : x > y ? 1 : 0; });
}
/** an entry of a registry (an id with or without its namespace), or null */
export function variant(registry: string, id: string | undefined | null): any {
  if (!id) return null;
  const r = source()[registry] ?? {}; return r[short(id)] ?? r[full(id)] ?? null;
}
/** what a spawn condition asks of the place (SpawnContext) */
export interface VariantPlace {
  biome: string;
  biomeHas(biome: string, tag: string): boolean;
  /** Level.getMoonBrightness at the place */
  moon(): number;
  /** the place is in a piece of a structure (of a tag, or of an id) */
  inStructure(id: string, tag: boolean): boolean;
}
let biomeTags: (biome: string, tag: string) => boolean = () => false;
/** how a biome's tags are known (the game's worldgen data) */
export function useBiomeTags(has: (biome: string, tag: string) => boolean) { biomeTags = has; }
/** the place a mob spawns at (SpawnContext.create), with its world's moon and structures */
export function placeOf(m: { x: number; y: number; z: number; world: { moonBrightness?(): number; inStructure?(x: number, y: number, z: number, id: string, byId?: boolean): boolean } }, biome: string): VariantPlace {
  return {
    biome, biomeHas: biomeTags, moon: () => m.world.moonBrightness?.() ?? 0,
    inStructure: (id, tag) => !!m.world.inStructure?.(m.x, m.y, m.z, id, !tag),
  };
}
/** a holder set (an id, a #tag or a list of ids) holds something, by `test(id, isTag)` */
function holds(set: unknown, test: (id: string, tag: boolean) => boolean): boolean {
  if (typeof set === 'string') return set.startsWith('#') ? test(set.slice(1), true) : test(set, false);
  return Array.isArray(set) && set.some((s) => typeof s === 'string' && test(s, false));
}
/** SpawnCondition: BiomeCheck, MoonBrightnessCheck (a range of brightness), StructureCheck */
function holdsAt(c: any, at: VariantPlace): boolean {
  switch (short(String(c?.type ?? ''))) {
    case 'biome': return holds(c.biomes, (id, tag) => (tag ? at.biomeHas(at.biome, short(id)) : full(id) === full(at.biome)));
    case 'moon_brightness': {
      const v = at.moon(), r = c.range;
      if (typeof r === 'number') return v === r;
      return (typeof r?.min !== 'number' || v >= r.min) && (typeof r?.max !== 'number' || v <= r.max);
    }
    case 'structure': return holds(c.structures, (id, tag) => at.inStructure(short(id), tag));
    default: return false;
  }
}
/** PriorityProvider.pick over a registry's entries: null when none holds (the mob keeps its default) */
export function pickVariant(registry: string, at: VariantPlace, nextInt: (n: number) => number): string | null {
  const unpacked: { id: string; priority: number; condition: unknown }[] = [];
  for (const id of variantIds(registry)) for (const s of variant(registry, id)?.spawn_conditions ?? []) unpacked.push({ id, priority: Number(s?.priority ?? 0), condition: s?.condition });
  // (HIGHEST_PRIORITY_FIRST, a stable sort: the registry's order among equals)
  unpacked.sort((a, b) => b.priority - a.priority);
  let top = -Infinity; const picked: string[] = [];
  for (const e of unpacked) { if (e.priority < top) continue; if (!e.condition || holdsAt(e.condition, at)) { top = e.priority; picked.push(e.id); } }
  return picked.length ? picked[nextInt(picked.length)] : null;
}
/** Registry.getRandom: any entry (a sound variant), or null when the registry is empty */
export function randomVariant(registry: string, nextInt: (n: number) => number): string | null { const ids = variantIds(registry); return ids.length ? ids[nextInt(ids.length)] : null; }
/**
 * a sound of a sound variant (WolfSoundSet, CatSoundSet, PigSoundSet...): the event of a kind ('ambient', 'hurt', 'growl'...)
 * for a grown or a young mob (a variant without young sounds uses its others), from the classic one when the mob's is not there
 */
export function variantSound(registry: string, id: string | undefined, kind: string, baby: boolean): string | null {
  const v = variant(registry, id ?? 'classic') ?? variant(registry, 'classic'); if (!v) return null;
  const set = v.adult_sounds || v.baby_sounds ? ((baby ? v.baby_sounds : v.adult_sounds) ?? v.adult_sounds) : v;
  const e = set?.[kind + '_sound'], s = typeof e === 'string' ? e : e?.sound_id;
  return typeof s === 'string' ? short(s) : null;
}
/**
 * the renderer's name of a variant's picture (ClientAsset: textures/<path>.png): a picture of the game's entities by its
 * path under entity/, any other by its whole id (only a resource pack has it)
 */
export function assetTexture(asset: unknown): string | null {
  if (typeof asset !== 'string' || !asset) return null;
  const id = full(asset);
  return id.startsWith('minecraft:entity/') ? id.slice('minecraft:entity/'.length) : id;
}
