// Builds public/atlas.png and public/assets.json (texture atlas index, resolved block models, blockstates)
// from an extracted client jar directory. usage: node tools/build-assets.mjs <extracted-jar-dir>
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { strip, resolveModel, blockstateOf, itemOf } from './assetmodel.mjs';

const root = process.argv[2];
if (!root) throw new Error('usage: build-assets.mjs <extracted-jar-dir>');
const mc = path.join(root, 'assets/minecraft');
const out = path.resolve('public');
fs.mkdirSync(out, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
/**
 * PalettedPermutations.createPaletteMapping: a texture whose colours are those of the key palette, painted in the colours at
 * the same places of another palette (a colour that is not in the key keeps itself, every pixel keeps its alpha)
 */
const permute = (tex, key, pal) => {
  // (Palette.ID_CONVERTER: the palettes are pictures in textures/palettes, their colours read row by row)
  const f = (n) => path.join(mc, 'textures', n + '.png'), fp = (n) => path.join(mc, 'textures/palettes', n + '.png');
  if (!fs.existsSync(f(tex)) || !fs.existsSync(fp(key)) || !fs.existsSync(fp(pal))) return null;
  const src = PNG.sync.read(fs.readFileSync(f(tex))), k = PNG.sync.read(fs.readFileSync(fp(key))).data, v = PNG.sync.read(fs.readFileSync(fp(pal))).data;
  if (k.length !== v.length) return null;
  const map = new Map();
  for (let i = 0; i < k.length; i += 4) if (k[i + 3] !== 0) map.set((k[i] << 16) | (k[i + 1] << 8) | k[i + 2], [v[i], v[i + 1], v[i + 2], v[i + 3]]);
  const out = new PNG({ width: src.width, height: src.height }), d = src.data, o = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) { o[i] = d[i]; o[i + 1] = d[i + 1]; o[i + 2] = d[i + 2]; o[i + 3] = 0; continue; }
    const c = map.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    if (!c) { o[i] = d[i]; o[i + 1] = d[i + 1]; o[i + 2] = d[i + 2]; o[i + 3] = a; continue; }
    o[i] = c[0]; o[i + 1] = c[1]; o[i + 2] = c[2]; o[i + 3] = Math.trunc((a * c[3]) / 255);
  }
  return out;
};

// ---- models: merge parent chains
const raw = new Map();
function load(name) {
  name = strip(name);
  if (!raw.has(name)) { const p = path.join(mc, 'models', name + '.json'); raw.set(name, fs.existsSync(p) ? readJson(p) : null); }
  return raw.get(name);
}
// ---- blockstates
const blockstates = {}; const modelNames = new Set();
for (const f of fs.readdirSync(path.join(mc, 'blockstates'))) {
  if (!f.endsWith('.json')) continue;
  const r = blockstateOf(readJson(path.join(mc, 'blockstates', f)), modelNames);
  if (r) blockstates[f.slice(0, -5)] = r;
}
const models = {}; const texNames = new Set();
// ---- items: model references, tints and creative tab data (from the Java dump, when present)
const items = {}; let tabs = [], itemOrder = [];
{
  const dumpPath = path.join(out, 'items_dump.json'), dump = fs.existsSync(dumpPath) ? readJson(dumpPath) : { tabs: [], items: {} };
  tabs = dump.tabs;
  // the items in the order of their registry (Item.getId: the statistics screen sorts by it)
  itemOrder = Object.keys(dump.items).filter((id) => id !== 'air');
  const grassPng = (() => { const p = path.join(mc, 'textures/colormap/grass.png'); return fs.existsSync(p) ? PNG.sync.read(fs.readFileSync(p)) : null; })();
  const tintColor = (t) => {
    const type = strip(t.type);
    if (type === 'constant') return t.value & 0xffffff;
    if (type === 'grass' && grassPng) { const temp = Math.min(Math.max(t.temperature ?? 0.5, 0), 1), rain = Math.min(Math.max(t.downfall ?? 1, 0), 1) * temp; const x = Math.trunc((1 - temp) * 255), y = Math.trunc((1 - rain) * 255), i = (y * 256 + x) * 4; return (grassPng.data[i] << 16) | (grassPng.data[i + 1] << 8) | grassPng.data[i + 2]; }
    if (t.default !== undefined) return t.default & 0xffffff;
    return -1;
  };
  const dir = path.join(mc, 'items');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.json')) continue;
    const def = readJson(path.join(dir, f));
    const id = f.slice(0, -5), d = dump.items[id] || [null, 64, id];
    items[id] = itemOf(def, d, tintColor, modelNames);
  }
}
// the models as they are in the jar: the game resolves them again when resource packs change some of them
{
  const all = {};
  const walk = (dir, pre) => { for (const f of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) { if (f.isDirectory()) walk(path.join(dir, f.name), pre + f.name + '/'); else if (f.name.endsWith('.json')) all[pre + f.name.slice(0, -5)] = readJson(path.join(dir, f.name)); } };
  walk(path.join(mc, 'models'), '');
  fs.writeFileSync(path.join(out, 'models_raw.json'), JSON.stringify(all));
}
for (const n of modelNames) { const r = resolveModel(n, load); models[n] = r; for (const e of r.elements) for (const f of Object.values(e.faces)) if (f.tex) texNames.add(f.tex); if (r.particle) texNames.add(r.particle); for (const l of r.layers || []) texNames.add(l); }
for (const f of fs.readdirSync(path.join(mc, 'textures/block'))) if (f.endsWith('.png')) texNames.add('block/' + f.slice(0, -4));

// ---- sprites the items atlas makes from others (PalettedPermutations: the armour trims in each material's colours)
const generated = new Map();
{
  const p = path.join(mc, 'atlases/items.json');
  for (const src of fs.existsSync(p) ? readJson(p).sources ?? [] : []) {
    if (strip(src.type) !== 'paletted_permutations') continue;
    for (const t of src.textures) for (const [suffix, pal] of Object.entries(src.permutations)) {
      const name = strip(t) + '_' + suffix, img = permute(strip(t), strip(src.palette_key), strip(pal));
      if (img && texNames.has(name)) generated.set(name, img);
    }
  }
}
// ---- atlas: sprites of 16/32/64 px packed on a 16 px grid (first animation frame), plus an animation sheet
const list = [...texNames].filter((n) => generated.has(n) || fs.existsSync(path.join(mc, 'textures', n + '.png'))).sort();
const pngs = list.map((name) => generated.get(name) ?? PNG.sync.read(fs.readFileSync(path.join(mc, 'textures', name + '.png'))));
const metas = list.map((name) => { const p = path.join(mc, 'textures', name + '.png.mcmeta'); return fs.existsSync(p) ? readJson(p) : {}; });
const sizes = pngs.map((p) => { let s = 16; while (s < p.width && s < 64) s *= 2; return s; });
// placement: large sprites first, each aligned to its own size
const cellsNeeded = sizes.reduce((a, s) => a + (s / 16) ** 2, 0);
let cols = 8; while (cols * cols < cellsNeeded * 1.02) cols += 4;
cols = Math.ceil(cols / 4) * 4;
const used = new Set(); const sx = new Array(list.length), sy = new Array(list.length); let rows = 0;
// the animated sprites sit together in a block at the origin, so the game can refresh all of them with one upload per
// mip level every tick instead of one per sprite and level
const animated = list.map((_, i) => !!metas[i].animation && Math.floor(pngs[i].height / pngs[i].width) > 1);
const animCells = sizes.reduce((a, s, i) => a + (animated[i] ? (s / 16) ** 2 : 0), 0);
let animCols = 4; while (animCols * animCols < animCells) animCols += 4;
animCols = Math.min(animCols, cols);
const order = list.map((_, i) => i).sort((a, b) => (animated[b] ? 1 : 0) - (animated[a] ? 1 : 0) || sizes[b] - sizes[a] || a - b);
for (const i of order) {
  const n = sizes[i] / 16, width = animated[i] ? animCols : cols; let placed = false;
  for (let y = 0; !placed; y += n) for (let x = 0; x + n <= width && !placed; x += n) {
    let free = true;
    for (let dy = 0; dy < n && free; dy++) for (let dx = 0; dx < n; dx++) if (used.has((y + dy) * cols + x + dx)) { free = false; break; }
    if (!free) continue;
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) used.add((y + dy) * cols + x + dx);
    sx[i] = x * 16; sy[i] = y * 16; rows = Math.max(rows, y + n); placed = true;
  }
}
rows = Math.ceil(rows / 4) * 4;
const atlas = new PNG({ width: cols * 16, height: rows * 16 }); atlas.data.fill(0);
const alpha = [], avg = [], mip = [], bias = [], anims = [];
let animH = 0, animW = 0;
list.forEach((name, i) => {
  const png = pngs[i], S = sizes[i], scale = png.width / S;
  let zero = false, partial = false, r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const s = (Math.min(Math.floor(y * scale), png.height - 1) * png.width + Math.min(Math.floor(x * scale), png.width - 1)) * 4, d = ((sy[i] + y) * atlas.width + sx[i] + x) * 4;
    for (let k = 0; k < 4; k++) atlas.data[d + k] = png.data[s + k];
    const a = png.data[s + 3];
    if (a === 0) zero = true; else if (a < 255) partial = true;
    if (a > 0) { r += png.data[s]; g += png.data[s + 1]; b += png.data[s + 2]; n++; }
  }
  alpha.push(partial ? 2 : zero ? 1 : 0);
  avg.push(n ? ((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n)) : 0);
  const tm = metas[i].texture || {};
  mip.push(tm.mipmap_strategy || 'auto'); bias.push(tm.alpha_cutoff_bias || 0);
  const count = Math.floor(png.height / png.width), am = metas[i].animation;
  if (am && count > 1) {
    const frames = (am.frames || Array.from({ length: count }, (_, k) => k)).map((f) => (typeof f === 'number' ? { index: f, time: am.frametime || 1 } : { index: f.index, time: f.time || am.frametime || 1 }));
    anims.push({ sprite: i, size: S, count, interpolate: !!am.interpolate, frames, y: animH });
    animH += S; animW = Math.max(animW, count * S);
  }
});
fs.writeFileSync(path.join(out, 'atlas.png'), PNG.sync.write(atlas));
if (anims.length) {
  const sheet = new PNG({ width: animW, height: animH }); sheet.data.fill(0);
  for (const a of anims) {
    const png = pngs[a.sprite], S = a.size, scale = png.width / S;
    for (let f = 0; f < a.count; f++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const s = ((f * png.width + Math.floor(y * scale)) * png.width + Math.floor(x * scale)) * 4, d = ((a.y + y) * sheet.width + f * S + x) * 4;
      for (let k = 0; k < 4; k++) sheet.data[d + k] = png.data[s + k];
    }
  }
  fs.writeFileSync(path.join(out, 'anim.png'), PNG.sync.write(sheet));
}
// ---- equipment assets (EquipmentClientInfo): the texture layers armour shows on a humanoid model
const equipment = {}, equipmentTrims = {};
{
  const dir = path.join(mc, 'equipment');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    if (!f.endsWith('.json')) continue;
    const j = readJson(path.join(dir, f)), layers = j.layers || {}, e = {};
    // EquipmentClientInfo.TrimOverride: a trim of a given material (or pattern) drawn with another palette (a darker one on
    // armour of the same material) or texture
    if (Array.isArray(j.trim_overrides) && j.trim_overrides.length) equipmentTrims[f.slice(0, -5)] = j.trim_overrides.map((o) => ({ material: o.when?.material ? strip(o.when.material) : null, pattern: o.when?.pattern ? strip(o.when.pattern) : null, palette: o.palette ? strip(o.palette) : null, texture: o.texture ? strip(o.texture) : null }));
    // every layer type: armour on players (humanoid), on horses (horse_body), saddles (horse_saddle, donkey_saddle...)
    // (use_player_texture: a player's elytra or cape texture in place of the layer's, WingsLayer)
    for (const type of Object.keys(layers).sort()) e[type] = layers[type].map((l) => ({ texture: strip(l.texture), ...(l.dyeable ? { dye: (l.dyeable.color_when_undyed ?? 0) & 0xffffff, dyeable: true } : {}), ...(l.use_player_texture ? { player: true } : {}) }));
    if (Object.keys(e).length) equipment[f.slice(0, -5)] = e;
  }
}
fs.writeFileSync(path.join(out, 'assets.json'), JSON.stringify({ atlas: { width: atlas.width, height: atlas.height, names: list, x: sx, y: sy, size: sizes, alpha, avg, mip, bias, anims }, models, blockstates, items, order: itemOrder, tabs, equipment, equipmentTrims }));
for (const n of ['grass', 'foliage', 'dry_foliage']) { const p = path.join(mc, 'textures/colormap', n + '.png'); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, n + '_colormap.png')); }
// celestial textures: sun + 8 moon phases in one strip
{
  const phases = ['full_moon', 'waning_gibbous', 'third_quarter', 'waning_crescent', 'new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous'];
  const files = ['sun', ...phases.map((p) => 'moon/' + p)].map((n) => path.join(mc, 'textures/environment/celestial', n + '.png'));
  if (files.every((f) => fs.existsSync(f))) {
    const imgs = files.map((f) => PNG.sync.read(fs.readFileSync(f))), S = imgs[0].width;
    const strip = new PNG({ width: S * imgs.length, height: S }); strip.data.fill(0);
    imgs.forEach((im, k) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const s = (y * im.width + x) * 4, d = (y * strip.width + k * S + x) * 4; for (let q = 0; q < 4; q++) strip.data[d + q] = im.data[s + q]; } });
    fs.writeFileSync(path.join(out, 'celestial.png'), PNG.sync.write(strip));
  }
  const clouds = path.join(mc, 'textures/environment/clouds.png');
  if (fs.existsSync(clouds)) fs.copyFileSync(clouds, path.join(out, 'clouds.png'));
  // the shimmer of enchanted items and armour
  for (const n of ['enchanted_glint_item', 'enchanted_glint_armor']) { const p = path.join(mc, 'textures/misc', n + '.png'); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, n + '.png')); }
  // default player skin for the first person arm
  const skin = path.join(mc, 'textures/entity/player/wide/steve.png');
  if (fs.existsSync(skin)) fs.copyFileSync(skin, path.join(out, 'skin.png'));
}
// the post effects (post_effect/*.json) with the shaders of their passes (shaders/post) and what those include, and the
// core shaders (shaders/core: the terrain's is what a resource pack's terrain shader is laid over)
{
  const effects = {}, shaders = {}, includes = {};
  const pe = path.join(mc, 'post_effect'), sp = path.join(mc, 'shaders/post'), sc = path.join(mc, 'shaders/core'), inc = path.join(mc, 'shaders/include');
  if (fs.existsSync(pe)) for (const f of fs.readdirSync(pe)) if (f.endsWith('.json')) effects['minecraft:' + f.slice(0, -5)] = readJson(path.join(pe, f));
  if (fs.existsSync(sp)) for (const f of fs.readdirSync(sp)) if (/\.(fsh|vsh)$/.test(f)) shaders['minecraft:post/' + f] = fs.readFileSync(path.join(sp, f), 'utf8');
  if (fs.existsSync(sc)) for (const f of fs.readdirSync(sc)) if (/^terrain\.(fsh|vsh)$/.test(f)) shaders['minecraft:core/' + f] = fs.readFileSync(path.join(sc, f), 'utf8');
  if (fs.existsSync(inc)) for (const f of fs.readdirSync(inc)) if (f.endsWith('.glsl')) includes['minecraft:' + f] = fs.readFileSync(path.join(inc, f), 'utf8');
  fs.writeFileSync(path.join(out, 'post_effects.json'), JSON.stringify({ effects, shaders, includes }));
}
console.log(`assets: blockstates=${Object.keys(blockstates).length} models=${Object.keys(models).length} textures=${list.length} atlas=${atlas.width}x${atlas.height} animated=${anims.length}`);
