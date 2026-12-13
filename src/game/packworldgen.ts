// The world generation of a world's data packs, read as the world opens (RegistryDataLoader with the worldgen registries):
// the packs' density functions, noises, material rules and conditions, carvers, biomes (and biome and structure tags),
// features, placed features, block state providers and processor lists over the game's; the noise settings and dimension
// types of the game's dimensions where a pack changes them; and a pack's dimensions (LevelStem), one of the game's three
// or one of its own: the dimension type, and the generator: the noise (its settings and its biome source: multi noise
// with the pack's own list of biomes and parameters or a preset, a fixed biome, a checkerboard of biomes, the End's),
// superflat (FlatLevelSource with the pack's layers) or the debug world (DebugLevelSource). For the overworld it takes
// the place of the world type's (WorldDimensions.bake). The feature order (FeatureSorter) is worked out again for a
// dimension whose biomes changed. The packs' structures, structure sets, template pools and processor lists go to the
// generator's structure data, and the packs' block tags to the generator with the game's.
// (A world here holds blocks from y -64 to 320: a dimension type that reaches further is cut to that.)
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

/** the game's own dimensions */
const isBuiltIn = (id: string) => id === 'minecraft:overworld' || id === 'minecraft:the_nether' || id === 'minecraft:the_end';
/** a world here holds blocks from y -64 to 320 */
const LOW = -64, HIGH = 320;
/** a dimension type within what a world here holds (DimensionType's min_y and height, its logical height), cut with a word to the log */
function fitType(id: string, t: any, errors: string[]): any {
  const lo = Math.trunc(Number(t.min_y ?? 0)), hi = lo + Math.trunc(Number(t.height ?? 256));
  if (lo >= LOW && hi <= HIGH) return t;
  let nlo = Math.max(lo, LOW), nhi = Math.min(hi, HIGH);
  if (nhi - nlo < 16) { nlo = Math.min(Math.max(nlo, LOW), HIGH - 16); nhi = nlo + 16; }
  errors.push(`Dimension ${id}: blocks from y ${lo} to ${hi} are kept here from ${nlo} to ${nhi} only`);
  return { ...t, min_y: nlo, height: nhi - nlo, logical_height: Math.min(Math.trunc(Number(t.logical_height ?? nhi - nlo)), nhi - nlo) };
}
/** noise settings within the dimension's height (NoiseSettings.clampToHeightAccessor) */
function fitNoise(s: any, t: any): any {
  const lo = Math.max(s.noise.min_y, t.min_y), hi = Math.min(s.noise.min_y + s.noise.height, t.min_y + t.height);
  if (lo === s.noise.min_y && hi === s.noise.min_y + s.noise.height) return s;
  const cell = (s.noise.size_vertical ?? 2) * 4, nlo = Math.ceil(lo / cell) * cell, nh = Math.max(cell, Math.floor((hi - nlo) / cell) * cell);
  return { ...s, noise: { ...s.noise, min_y: nlo, height: nh } };
}

/**
 * what the packs change of the game's worldgen data (the fields to lay over it, in this thread and in the generator's
 * workers): null when they change nothing. `overworldStem` says a pack's dimension took the place of the world type's.
 */
export function worldgenOverlay(base: any, wg: PackWorldgen, errors: string[], blockTags?: (files: Map<string, import('./datapacks').TagFile[]>) => Record<string, string[]>): Record<string, any> | null {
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
  // the packs' dimensions (LevelStem): the game's or their own
  const checkers: [Record<string, any>, unknown][] = [];
  for (const [id, stem] of wg.files.get('dimension') ?? []) {
    const gen = stem?.generator, gt = short(gen?.type);
    const t0 = typeof stem?.type === 'string' ? types[full(stem.type)] : stem?.type;
    if (!t0 || typeof t0 !== 'object') { errors.push(`Dimension ${id}: unknown dimension type ${stem?.type}`); continue; }
    const t = fitType(id, t0, errors);
    // (the generators that are no noise still keep the overworld's settings for what is worked out from them)
    const d: Record<string, any> = { dimension: t, generator: gt, settings: settings['minecraft:overworld'] ?? base.settings };
    if (gt === 'noise') {
      const s = typeof gen.settings === 'string' ? settings[full(gen.settings)] : gen.settings;
      if (!s || typeof s !== 'object' || !s.noise) { errors.push(`Dimension ${id}: unknown noise settings ${gen.settings}`); continue; }
      d.settings = fitNoise(s, t);
      const src = gen.biome_source ?? {}, st = short(src.type);
      if (st === 'multi_noise') {
        const params = Array.isArray(src.biomes) ? src.biomes.map((b: any) => ({ biome: full(String(b.biome)), parameters: b.parameters })) : typeof src.preset === 'string' ? preset(src.preset) : null;
        if (!params) { errors.push(`Dimension ${id}: unknown biome parameter list ${src.preset}`); continue; }
        d.biomeParams = params;
      } else if (st === 'fixed' && typeof src.biome === 'string') d.fixedBiome = full(src.biome);
      else if (st === 'the_end') d.end = true;
      else if (st === 'checkerboard') { d.checkerboard = { biomes: [], scale: typeof src.scale === 'number' ? src.scale : 2 }; checkers.push([d, src.biomes]); }
      else { errors.push(`Dimension ${id}: a ${st || 'missing'} biome source is not supported here; the game's is kept`); continue; }
    } else if (gt === 'flat') {
      // FlatLevelGeneratorSettings: the layers from the bottom, the biome, lakes, features and the structure sets
      const f = gen.settings ?? {};
      d.flat = { layers: Array.isArray(f.layers) ? f.layers.map((l: any) => ({ block: String(l?.block ?? 'minecraft:air'), height: Math.max(0, Math.trunc(Number(l?.height ?? 0))) })) : [], biome: full(String(f.biome ?? 'minecraft:plains')), lakes: !!f.lakes, features: !!f.features, ...(f.structure_overrides !== undefined ? { structure_overrides: f.structure_overrides } : {}) };
    } else if (gt === 'debug') d.fixedBiome = 'minecraft:plains';
    else { errors.push(`Dimension ${id}: a ${gt || 'missing'} generator is not supported here; the game's is kept`); continue; }
    if (id === 'minecraft:overworld') { Object.assign(out, d); out.overworldStem = true; }
    else {
      // (another generator leaves nothing of the game's dimension's)
      const keep = dims[id] && gt === 'noise' ? dims[id] : {};
      dims[id] = { ...keep, biomeParams: undefined, fixedBiome: undefined, end: undefined, checkerboard: undefined, flat: undefined, ...d, ...(isBuiltIn(id) ? {} : { custom: true }) };
      for (const k of Object.keys(dims[id])) if (dims[id][k] === undefined) delete dims[id][k];
      dimsChanged = true;
    }
  }
  // the biome, structure and feature tags of the packs over the game's
  const biomes = out.biomes ?? base.biomes ?? {}, fullTags = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.map(full)]));
  for (const [reg, field, exists] of [['worldgen/biome', 'biomeTags', (i: string) => full(i) in biomes], ['worldgen/structure', 'structureTags', () => true], ['worldgen/feature', 'featureTags', () => true]] as [string, string, (i: string) => boolean][]) {
    const files = wg.tags.get(reg); if (!files?.size) continue;
    out[field] = buildTags(reg, fullTags(base[field]), files, exists, full, full, errors);
  }
  // the block tags of the packs over the game's: what the generator tests blocks against (ores' targets, what a
  // feature may replace, what carvers leave, the heightmaps)
  const blockFiles = wg.tags.get('block');
  if (blockFiles?.size && blockTags) out.blockTags = blockTags(blockFiles);
  // a checkerboard's biomes: a list, a tag (#) or one biome (HolderSet), those there are
  const biomeTagsNow: Record<string, string[]> = out.biomeTags ?? fullTags(base.biomeTags);
  for (const [d, list] of checkers) {
    const ids = (Array.isArray(list) ? list : [list]).flatMap((v): string[] => typeof v !== 'string' ? [] : v.startsWith('#') ? biomeTagsNow[full(v.slice(1))] ?? [] : [full(v)]);
    d.checkerboard.biomes = ids.filter((b) => b in biomes);
    if (!d.checkerboard.biomes.length) { errors.push('A checkerboard biome source names no biome there is: plains is used'); d.checkerboard.biomes = ['minecraft:plains']; }
  }
  // FeatureSorter for each dimension whose biomes or biome list changed
  const order = (list: string[]) => { try { return featureOrder(list, (b) => biomeFeatures(biomes[b])); } catch (e) { errors.push(`${e instanceof Error ? e.message : e}: the game's order is kept`); return null; } };
  const listOf = (params: any[] | null | undefined) => [...new Set((params ?? []).map((p) => full(String(p.biome))))];
  // (the biomes a dimension's source gives: superflat's and the debug world's one, a checkerboard's, a list's, the End's)
  const sourceBiomes = (d: Record<string, any>, end: boolean): string[] => (d.flat ? [d.flat.biome] : d.fixedBiome ? [d.fixedBiome] : d.checkerboard ? d.checkerboard.biomes : end && !d.biomeParams?.length ? END_BIOMES : listOf(d.biomeParams));
  if (out.biomes || out.biomeParams || out.fixedBiome || out.flat || out.checkerboard) {
    const fo = order(out.overworldStem ? sourceBiomes(out, !!out.end) : out.fixedBiome ? [out.fixedBiome] : listOf(out.biomeParams ?? base.biomeParams)); if (fo) out.featureOrder = fo;
  }
  for (const id of Object.keys(dims)) {
    const d = dims[id], own = !!d.custom || !!d.generator;
    if (!own && (!out.biomes && !(d.biomeParams !== base.dims?.[id]?.biomeParams) && !d.fixedBiome)) continue;
    const fo = order(sourceBiomes(d, id === 'minecraft:the_end' || !!d.end));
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
