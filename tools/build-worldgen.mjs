// Bundles worldgen data from the extracted client jar (+ data generator reports) into public/worldgen.json
// usage: node tools/build-worldgen.mjs <extracted-jar-dir> <reports-dir>
import fs from 'node:fs';
import path from 'node:path';
import { readNbt } from './nbt.mjs';
const [root, reports] = process.argv.slice(2);
const data = path.join(root, 'data/minecraft');
const wg = path.join(data, 'worldgen');
const out = path.resolve('public');
fs.mkdirSync(out, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const walk = (dir, base = '') => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base + e.name + '/') : [base + e.name])) : []);
const registry = (dir) => { const o = {}; for (const f of walk(dir)) if (f.endsWith('.json')) o['minecraft:' + f.slice(0, -5)] = readJson(path.join(dir, f)); return o; };
// tags: resolve nested "#tag" references into flat id lists
function tags(dir) {
  const raw = registry(dir), res = {};
  const resolve = (k, seen = new Set()) => {
    if (res[k]) return res[k];
    if (seen.has(k) || !raw[k]) return [];
    seen.add(k);
    const outl = [];
    for (let v of raw[k].values) { if (typeof v === 'object') v = v.id; if (v.startsWith('#')) { for (const x of resolve(v.slice(1), seen)) if (!outl.includes(x)) outl.push(x); } else if (!outl.includes(v)) outl.push(v); }
    return (res[k] = outl);
  };
  for (const k of Object.keys(raw)) resolve(k);
  return res;
}
const bundle = {
  density: registry(path.join(wg, 'density_function')),
  noise: registry(path.join(wg, 'noise')),
  settings: readJson(path.join(wg, 'noise_settings/overworld.json')),
  // every noise settings and dimension type by id (what a data pack's dimension may name)
  noiseSettings: registry(path.join(wg, 'noise_settings')),
  dimensionTypes: registry(path.join(data, 'dimension_type')),
  // the multi noise parameter lists (their presets: the game's own biome lists of the overworld and the nether)
  parameterLists: registry(path.join(wg, 'multi_noise_biome_source_parameter_list')),
  // the overworld's other noise settings (the Large Biomes and Amplified world types)
  settingsVariants: Object.fromEntries(['large_biomes', 'amplified'].map((k) => [k, readJson(path.join(wg, 'noise_settings', k + '.json'))])),
  // the world types (WorldPresetTags.NORMAL) and their overworld generators; the superflat presets (FlatLevelGeneratorPreset)
  worldPresets: (() => {
    const tag = path.join(data, 'tags/worldgen/world_preset/normal.json'), ids = fs.existsSync(tag) ? readJson(tag).values : ['minecraft:normal'];
    return ids.map((id) => ({ id, overworld: readJson(path.join(wg, 'world_preset', id.replace('minecraft:', '') + '.json')).dimensions['minecraft:overworld'].generator }));
  })(),
  flatPresets: (() => {
    const tag = path.join(data, 'tags/worldgen/flat_level_generator_preset/visible.json'), ids = fs.existsSync(tag) ? readJson(tag).values : [];
    return ids.map((id) => ({ id, ...readJson(path.join(wg, 'flat_level_generator_preset', id.replace('minecraft:', '') + '.json')) }));
  })(),
  materialRules: registry(path.join(wg, 'material_rule')),
  materialConditions: registry(path.join(wg, 'material_condition')),
  carvers: registry(path.join(wg, 'carver')),
  biomes: registry(path.join(wg, 'biome')),
  biomeTags: tags(path.join(data, 'tags/worldgen/biome')),
  blockTags: tags(path.join(data, 'tags/block')),
  biomeParams: null,
  features: registry(path.join(wg, 'feature')),
  placed: registry(path.join(wg, 'placed_feature')),
  stateProviders: registry(path.join(wg, 'block_state_provider')),
  fluidTags: tags(path.join(data, 'tags/fluid')),
  structureTags: tags(path.join(data, 'tags/worldgen/structure')),
  // (FeatureTags: the flowers bone meal may grow on grass)
  featureTags: tags(path.join(data, 'tags/worldgen/feature')),
  dimension: readJson(path.join(data, 'dimension_type/overworld.json')),
  timelines: registry(path.join(data, 'timeline')),
  featureOrder: null,
};
// structure templates and processor lists referenced by features (desert wells, fossils, sulfur springs)
{
  const wantStruct = new Set(), wantProc = new Set();
  const scan = (o) => {
    if (Array.isArray(o)) { o.forEach(scan); return; }
    if (!o || typeof o !== 'object') return;
    if (o.type === 'minecraft:template') { for (const t of o.templates ?? []) wantStruct.add(t.data.id); if (typeof o.processors === 'string') wantProc.add(o.processors); }
    if (o.type === 'minecraft:fossil') { for (const k of [...o.fossil_structures, ...o.overlay_structures]) wantStruct.add(k); wantProc.add(o.fossil_processors); wantProc.add(o.overlay_processors); }
    for (const v of Object.values(o)) scan(v);
  };
  scan(bundle.features);
  const structures = {}, processors = {};
  for (const id of [...wantStruct].sort()) {
    const p = path.join(data, 'structure', id.replace('minecraft:', '') + '.nbt');
    if (!fs.existsSync(p)) { console.warn('missing structure', id); continue; }
    const n = readNbt(fs.readFileSync(p));
    const nbt = {}; n.blocks.forEach((b, i) => { if (b.nbt) nbt[i] = b.nbt; });
    structures[id] = { size: n.size, palettes: n.palettes ?? [n.palette], blocks: n.blocks.flatMap((b) => [b.pos[0], b.pos[1], b.pos[2], b.state]), nbt };
  }
  for (const id of [...wantProc].sort()) { const p = path.join(wg, 'processor_list', id.replace('minecraft:', '') + '.json'); if (fs.existsSync(p)) processors[id] = readJson(p); }
  bundle.structures = structures; bundle.processors = processors;
}
const fo = path.join(out, 'feature_order.json');
if (fs.existsSync(fo)) bundle.featureOrder = readJson(fo);
const bp = reports && path.join(reports, 'biome_parameters/minecraft/overworld.json');
if (bp && fs.existsSync(bp)) bundle.biomeParams = readJson(bp).biomes;
// the other dimensions: their noise settings, dimension type, biome parameters (the nether) and feature order
bundle.dims = {};
for (const [dim, settings] of [['the_nether', 'nether'], ['the_end', 'end']]) {
  const d = { settings: readJson(path.join(wg, 'noise_settings', settings + '.json')), dimension: readJson(path.join(data, 'dimension_type', dim + '.json')), biomeParams: null, featureOrder: null };
  const p = reports && path.join(reports, 'biome_parameters/minecraft/' + settings + '.json');
  if (p && fs.existsSync(p)) d.biomeParams = readJson(p).biomes;
  const f = path.join(out, 'feature_order_' + dim + '.json');
  if (fs.existsSync(f)) d.featureOrder = readJson(f);
  bundle.dims['minecraft:' + dim] = d;
}
fs.writeFileSync(path.join(out, 'worldgen.json'), JSON.stringify(bundle, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
console.log('worldgen bundle:', Object.entries(bundle).map(([k, v]) => k + '=' + (v ? (Array.isArray(v) ? v.length : Object.keys(v).length) : 0)).join(' '));
