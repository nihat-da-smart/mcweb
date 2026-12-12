// The world generation of a world's data packs, read as the world opens (RegistryDataLoader with the worldgen registries):
// the packs' density functions, noises, material rules and conditions, carvers, biomes (and biome and structure tags),
// features, placed features, block state providers and processor lists over the game's; the noise settings and dimension
// types of the game's dimensions where a pack changes them; and a pack's dimension (LevelStem) for one of the game's three:
// its noise settings and dimension type, and its biome source (multi noise with the pack's own list of biomes and
// parameters or a preset, a fixed biome, the End's), which takes the place of the world type's (WorldDimensions.bake).
// The feature order (FeatureSorter) is worked out again for a dimension whose biomes changed. The packs' structures,
// structure sets, template pools and processor lists go to the generator's structure data.
import { featureOrder, biomeFeatures } from '../gen/featureorder';
import { buildTags } from './packdata';
import type { PackWorldgen } from './datapacks';

const full = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short = (id: unknown) => String(id ?? '').replace(/^minecraft:/, '');
/** TheEndBiomeSource.possibleBiomes, in its order */
const END_BIOMES = ['minecraft:the_end', 'minecraft:end_highlands', 'minecraft:end_midlands', 'minecraft:small_end_islands', 'minecraft:end_barrens'];
/** the registries kept by id in the game's worldgen data: the field and the folder of a pack */
const FIELDS: [string, string][] = [
  ['density', 'worldgen/density_function'], ['noise', 'worldgen/noise'], ['materialRules', 'worldgen/material_rule'], ['materialConditions', 'worldgen/material_condition'],
  ['carvers', 'worldgen/carver'], ['biomes', 'worldgen/biome'], ['features', 'worldgen/feature'], ['placed', 'worldgen/placed_feature'],
  ['stateProviders', 'worldgen/block_state_provider'], ['processors', 'worldgen/processor_list'],
];

/**
 * what the packs change of the game's worldgen data (the fields to lay over it, in this thread and in the generator's
 * workers): null when they change nothing. `overworldStem` says a pack's dimension took the place of the world type's.
 */
export function worldgenOverlay(base: any, wg: PackWorldgen, errors: string[]): Record<string, any> | null {
  if (!wg.files.size && !wg.tags.size) return null;
  const out: Record<string, any> = {};
  for (const [field, folder] of FIELDS) { const m = wg.files.get(folder); if (m?.size) out[field] = { ...(base[field] ?? {}), ...Object.fromEntries(m) }; }
  const settingsFiles = wg.files.get('worldgen/noise_settings') ?? new Map<string, any>(), typeFiles = wg.files.get('dimension_type') ?? new Map<string, any>();
  const settings = { ...(base.noiseSettings ?? {}), ...Object.fromEntries(settingsFiles) }, types = { ...(base.dimensionTypes ?? {}), ...Object.fromEntries(typeFiles) };
  const lists = { ...(base.parameterLists ?? {}), ...Object.fromEntries(wg.files.get('worldgen/multi_noise_biome_source_parameter_list') ?? []) };
  const dims: Record<string, any> = { ...(base.dims ?? {}) }; let dimsChanged = false;
  // the noise settings and dimension types of the game's own dimensions and world types, where a pack has its own
  if (settingsFiles.has('minecraft:overworld')) out.settings = settingsFiles.get('minecraft:overworld');
  for (const k of ['large_biomes', 'amplified']) if (settingsFiles.has('minecraft:' + k)) out.settingsVariants = { ...(out.settingsVariants ?? base.settingsVariants ?? {}), [k]: settingsFiles.get('minecraft:' + k) };
  if (typeFiles.has('minecraft:overworld')) out.dimension = typeFiles.get('minecraft:overworld');
  for (const [id, sid] of [['minecraft:the_nether', 'minecraft:nether'], ['minecraft:the_end', 'minecraft:end']]) {
    if (!dims[id] || (!settingsFiles.has(sid) && !typeFiles.has(id))) continue;
    dims[id] = { ...dims[id], ...(settingsFiles.has(sid) ? { settings: settingsFiles.get(sid) } : {}), ...(typeFiles.has(id) ? { dimension: typeFiles.get(id) } : {}) }; dimsChanged = true;
  }
  // MultiNoiseBiomeSourceParameterList.Preset: the game's own lists of biomes and their parameters
  const preset = (id: string): any[] | null => {
    const p = full(String(lists[full(id)]?.preset ?? id));
    return p === 'minecraft:overworld' ? base.biomeParams : p === 'minecraft:nether' ? base.dims?.['minecraft:the_nether']?.biomeParams ?? null : null;
  };
  // the packs' dimensions (LevelStem) for the game's dimensions
  for (const [id, stem] of wg.files.get('dimension') ?? []) {
    if (id !== 'minecraft:overworld' && !dims[id]) { errors.push(`Dimension ${id} is not generated here: only the overworld, the Nether and the End are`); continue; }
    const gen = stem?.generator, gt = short(gen?.type);
    if (gt !== 'noise') { errors.push(`Dimension ${id}: a ${gt || 'missing'} generator is not supported here; the game's is kept`); continue; }
    const s = typeof gen.settings === 'string' ? settings[full(gen.settings)] : gen.settings, t = typeof stem.type === 'string' ? types[full(stem.type)] : stem.type;
    if (!s) { errors.push(`Dimension ${id}: unknown noise settings ${gen.settings}`); continue; }
    const src = gen.biome_source ?? {}, st = short(src.type);
    const d: Record<string, any> = { settings: s };
    if (t && typeof t === 'object') d.dimension = t;
    if (st === 'multi_noise') {
      const params = Array.isArray(src.biomes) ? src.biomes.map((b: any) => ({ biome: full(String(b.biome)), parameters: b.parameters })) : typeof src.preset === 'string' ? preset(src.preset) : null;
      if (!params) { errors.push(`Dimension ${id}: unknown biome parameter list ${src.preset}`); continue; }
      d.biomeParams = params;
    } else if (st === 'fixed' && typeof src.biome === 'string') d.fixedBiome = full(src.biome);
    else if (st === 'the_end') d.end = true;
    else { errors.push(`Dimension ${id}: a ${st || 'missing'} biome source is not supported here; the game's is kept`); continue; }
    if (id === 'minecraft:overworld') { Object.assign(out, d); out.overworldStem = true; }
    else { dims[id] = { ...dims[id], ...d }; dimsChanged = true; }
  }
  // the biome, structure and feature tags of the packs over the game's
  const biomes = out.biomes ?? base.biomes ?? {}, fullTags = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.map(full)]));
  for (const [reg, field, exists] of [['worldgen/biome', 'biomeTags', (i: string) => full(i) in biomes], ['worldgen/structure', 'structureTags', () => true], ['worldgen/feature', 'featureTags', () => true]] as [string, string, (i: string) => boolean][]) {
    const files = wg.tags.get(reg); if (!files?.size) continue;
    out[field] = buildTags(reg, fullTags(base[field]), files, exists, full, full, errors);
  }
  // FeatureSorter for each dimension whose biomes or biome list changed
  const order = (list: string[]) => { try { return featureOrder(list, (b) => biomeFeatures(biomes[b])); } catch (e) { errors.push(`${e instanceof Error ? e.message : e}: the game's order is kept`); return null; } };
  const listOf = (params: any[] | null | undefined) => [...new Set((params ?? []).map((p) => full(String(p.biome))))];
  if (out.biomes || out.biomeParams || out.fixedBiome) {
    const fo = order(out.fixedBiome ? [out.fixedBiome] : listOf(out.biomeParams ?? base.biomeParams)); if (fo) out.featureOrder = fo;
  }
  for (const id of ['minecraft:the_nether', 'minecraft:the_end']) {
    const d = dims[id]; if (!d || (!out.biomes && !(d.biomeParams !== base.dims?.[id]?.biomeParams) && !d.fixedBiome)) continue;
    const fo = order(d.fixedBiome ? [d.fixedBiome] : id === 'minecraft:the_end' && !d.biomeParams?.length ? END_BIOMES : listOf(d.biomeParams));
    if (fo) { dims[id] = { ...d, featureOrder: fo }; dimsChanged = true; }
  }
  if (dimsChanged) out.dims = dims;
  // the packs' structures, structure sets, template pools and processor lists, laid over the generator's structure data
  const sd: Record<string, Record<string, any>> = {};
  for (const [k, folder] of [['structures', 'worldgen/structure'], ['sets', 'worldgen/structure_set'], ['pools', 'worldgen/template_pool'], ['processors', 'worldgen/processor_list']]) {
    const m = wg.files.get(folder); if (m?.size) sd[k] = Object.fromEntries(m);
  }
  if (Object.keys(sd).length) out.structData = sd;
  return Object.keys(out).length ? out : null;
}

/** the game's own worldgen data as it was before a world's packs were laid over it (the fields they changed) */
let saved: Record<string, any> | null = null;
/** a world's packs' worldgen laid over the game's in this thread (what was there is kept to put back) */
export function useWorldgen(target: Record<string, any>, overlay: Record<string, any> | null) {
  resetWorldgen(target);
  if (!overlay) return;
  saved = {};
  for (const [k, v] of Object.entries(overlay)) { saved[k] = target[k]; target[k] = v; }
}
/** the game's own worldgen data again (another world opens) */
export function resetWorldgen(target: Record<string, any>) {
  if (!saved) return;
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete target[k]; else target[k] = v; }
  saved = null;
}
