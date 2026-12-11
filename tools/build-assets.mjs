// Builds public/atlas.png and public/assets.json (texture atlas index, resolved block models, blockstates)
// from an extracted client jar directory. usage: node tools/build-assets.mjs <extracted-jar-dir>
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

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
const strip = (s) => s.replace(/^minecraft:/, '');

// ---- models: merge parent chains
const raw = new Map();
function load(name) {
  name = strip(name);
  if (!raw.has(name)) { const p = path.join(mc, 'models', name + '.json'); raw.set(name, fs.existsSync(p) ? readJson(p) : null); }
  return raw.get(name);
}
function resolve(name) {
  const chain = []; let cur = strip(name), generated = false;
  while (cur) { if (cur.startsWith('builtin/')) { generated = cur === 'builtin/generated'; break; } const m = load(cur); if (!m) break; chain.push(m); cur = m.parent ? strip(m.parent) : null; }
  let elements = null, ao = true, guiLight = null; const textures = {}, display = {};
  for (const m of chain) {
    if (!elements && m.elements) elements = m.elements;
    if (m.ambientocclusion === false) ao = false;
    if (!guiLight && m.gui_light) guiLight = m.gui_light;
    for (const [k, v] of Object.entries(m.display || {})) if (!(k in display)) display[k] = v;
    for (const [k, v] of Object.entries(m.textures || {})) if (!(k in textures)) textures[k] = typeof v === 'string' ? v : v.sprite;
  }
  const tex = (v) => { let g = 0; while (typeof v === 'string' && v.startsWith('#') && g++ < 16) v = textures[v.slice(1)]; return typeof v === 'string' && !v.startsWith('#') ? strip(v) : null; };
  const tr = (d) => (d ? { r: d.rotation || [0, 0, 0], t: d.translation || [0, 0, 0], s: d.scale || [1, 1, 1] } : null);
  const out = { ao, particle: tex('#particle'), elements: [], gui: tr(display.gui), fp: tr(display.firstperson_righthand), gnd: tr(display.ground), side: (guiLight || 'side') === 'side' };
  // the left hand transform when the model has its own (the right one mirrored otherwise), and the third person ones
  if (display.firstperson_lefthand) out.fpl = tr(display.firstperson_lefthand);
  if (display.thirdperson_righthand) out.tp = tr(display.thirdperson_righthand);
  if (display.thirdperson_lefthand) out.tpl = tr(display.thirdperson_lefthand);
  // the transform of an item in a frame (ItemDisplayContext.FIXED)
  if (display.fixed) out.fixed = tr(display.fixed);
  // the transform of an item worn on the head (ItemDisplayContext.HEAD: a banner on an illager captain)
  if (display.head) out.head = tr(display.head);
  // the transform of an item on a shelf (ItemDisplayContext.ON_SHELF)
  if (display.on_shelf) out.shelf = tr(display.on_shelf);
  if (generated && !elements) { out.layers = []; for (let i = 0; i < 8; i++) { const t = tex('#layer' + i); if (!t) break; out.layers.push(t); } }
  if (elements) out.elements = elements.map((e) => ({
    from: e.from, to: e.to, rotation: e.rotation || null, shade: e.shade !== false, shadeDir: e.shade_direction_override || null, emission: e.light_emission || 0,
    faces: Object.fromEntries(Object.entries(e.faces || {}).map(([f, d]) => [f, { tex: tex(d.texture), uv: d.uv || null, cull: d.cullface || null, rot: d.rotation || 0, tint: d.tintindex ?? -1 }])),
  }));
  return out;
}

// ---- blockstates
const blockstates = {}; const modelNames = new Set();
const norm = (v) => (Array.isArray(v) ? v : [v]).map((m) => { modelNames.add(strip(m.model)); return { model: strip(m.model), x: m.x || 0, y: m.y || 0, uvlock: !!m.uvlock, weight: m.weight || 1 }; });
for (const f of fs.readdirSync(path.join(mc, 'blockstates'))) {
  if (!f.endsWith('.json')) continue;
  const bs = readJson(path.join(mc, 'blockstates', f));
  if (bs.variants) blockstates[f.slice(0, -5)] = { variants: Object.entries(bs.variants).map(([k, v]) => [k, norm(v)]) };
  else if (bs.multipart) blockstates[f.slice(0, -5)] = { multipart: bs.multipart.map((p) => ({ when: p.when || null, apply: norm(p.apply) })) };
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
  // `ctx` is the display context a model is picked for: 'gui' (icons, dropped items) or 'hand'
  const pick = (node, shift, ctx = 'hand') => {
    if (!node) return [];
    const tr = node.transformation && node.transformation.translation ? node.transformation.translation : shift;
    switch (strip(node.type)) {
      case 'model': {
        // the tints that depend on the stack (potion contents, a dyed colour, a firework star's colours) keep their kind
        const tints = node.tints || [], kinds = tints.map((t) => (['potion', 'dye', 'firework'].includes(strip(t.type)) ? strip(t.type) : ''));
        return [{ model: strip(node.model), tints: tints.map(tintColor), shift: tr || null, ...(kinds.some(Boolean) ? { kinds } : {}) }];
      }
      case 'composite': return node.models.flatMap((m) => pick(m, tr, ctx));
      case 'condition': return pick(node.on_false, tr, ctx);
      case 'select': {
        // SelectItemModel on the display context: the case that lists it, else the fallback
        if (strip(node.property) === 'display_context') {
          const want = ctx === 'gui' ? 'gui' : 'firstperson_righthand';
          const c = node.cases.find((k) => (Array.isArray(k.when) ? k.when : [k.when]).includes(want));
          return pick(c ? c.model : node.fallback, tr, ctx);
        }
        return pick(node.fallback ?? (node.cases[0] && node.cases[0].model), tr, ctx);
      }
      case 'range_dispatch': return pick(node.fallback ?? (node.entries[0] && node.entries[0].model), tr, ctx);
      case 'special': return [{ model: strip(node.base), tints: [], shift: null, special: strip(node.model.type) }];
      default: return [];
    }
  };
  // ConditionalItemModel on minecraft:using_item: what the item shows while it is being used, as a list of
  // { min: ticks of use from which the entry applies (null: from the start), parts }
  const usingOf = (node, shift) => {
    if (!node) return null;
    const tr = node.transformation && node.transformation.translation ? node.transformation.translation : shift;
    switch (strip(node.type)) {
      case 'condition': {
        if (strip(node.property) !== 'using_item') return usingOf(node.on_false, tr);
        const t = node.on_true;
        if (strip(t.type) === 'range_dispatch' && strip(t.property) === 'use_duration' && !t.remaining) {
          const scale = t.scale ?? 1, entries = [...t.entries].sort((a, b) => a.threshold - b.threshold);
          return [{ min: null, parts: pick(t.fallback, tr) }, ...entries.map((e) => ({ min: e.threshold / scale, parts: pick(e.model, tr) }))];
        }
        // CrossbowPull: the ticks of use over the charge time (CrossbowItem.getChargeDuration, 25 ticks without quick charge)
        if (strip(t.type) === 'range_dispatch' && strip(t.property) === 'crossbow/pull') {
          const entries = [...t.entries].sort((a, b) => a.threshold - b.threshold);
          return [{ min: null, parts: pick(t.fallback, tr) }, ...entries.map((e) => ({ min: e.threshold * 25, parts: pick(e.model, tr) }))];
        }
        return [{ min: null, parts: pick(t, tr) }];
      }
      case 'select': {
        if (strip(node.property) === 'display_context') { const c = node.cases.find((k) => (Array.isArray(k.when) ? k.when : [k.when]).includes('firstperson_righthand')); return usingOf(c ? c.model : node.fallback, tr); }
        return usingOf(node.fallback ?? (node.cases[0] && node.cases[0].model), tr);
      }
      default: return null;
    }
  };
  const dir = path.join(mc, 'items');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.json')) continue;
    const def = readJson(path.join(dir, f));
    const id = f.slice(0, -5), parts = pick(def.model, null), d = dump.items[id] || [null, 64, id];
    for (const p of parts) modelNames.add(p.model);
    items[id] = { parts, block: d[0], stack: d[1], name: d[2] };
    // the model of the icon when it is not the one a hand holds (tridents, spears, spyglasses)
    const gui = pick(def.model, null, 'gui');
    if (JSON.stringify(gui) !== JSON.stringify(parts)) { items[id].gui = gui; for (const p of gui) modelNames.add(p.model); }
    const using = usingOf(def.model, null);
    if (using) { items[id].using = using; for (const u of using) for (const p of u.parts) modelNames.add(p.model); }
    // SelectItemModel on minecraft:trim_material: trimmed armour shows its trim over the item
    if (strip(def.model.type) === 'select' && strip(def.model.property) === 'trim_material') {
      const trims = {};
      for (const c of def.model.cases) for (const w of Array.isArray(c.when) ? c.when : [c.when]) { trims[strip(w)] = pick(c.model, null); for (const p of trims[strip(w)]) modelNames.add(p.model); }
      items[id].trims = trims;
    }
    // ConditionalItemModel on minecraft:fishing_rod/cast: the rod whose line is out
    if (strip(def.model.type) === 'condition' && strip(def.model.property) === 'fishing_rod/cast') {
      items[id].cast = pick(def.model.on_true, null); for (const p of items[id].cast) modelNames.add(p.model);
    }
    // SelectItemModel on minecraft:charge_type: a loaded crossbow shows its arrow or rocket
    if (strip(def.model.type) === 'select' && strip(def.model.property) === 'charge_type') {
      const charged = {};
      for (const c of def.model.cases) for (const w of Array.isArray(c.when) ? c.when : [c.when]) { charged[w] = pick(c.model, null); for (const p of charged[w]) modelNames.add(p.model); }
      items[id].charged = charged;
    }
    // RangeSelectItemModel on compass and time (compasses, the clock): each frame's models and the tree that picks the frame
    {
      const frames = [], keys = new Map();
      const frame = (parts) => { const k = JSON.stringify(parts); let i = keys.get(k); if (i === undefined) { i = frames.length; frames.push(parts); keys.set(k, i); for (const p of parts) modelNames.add(p.model); } return i; };
      const needle = (node, shift) => {
        if (!node) return null;
        const tr = node.transformation && node.transformation.translation ? node.transformation.translation : shift, t = strip(node.type);
        if (t === 'range_dispatch' && ['compass', 'time'].includes(strip(node.property))) {
          const e = [...node.entries].sort((a, b) => a.threshold - b.threshold);
          return { range: strip(node.property), target: node.target, source: node.source, wobble: node.wobble ?? true, scale: node.scale ?? 1, thresholds: e.map((x) => x.threshold), frames: e.map((x) => frame(pick(x.model, tr))), fallback: frame(pick(node.fallback, tr)) };
        }
        if (t === 'condition' && strip(node.property) === 'has_component') {
          const a = needle(node.on_true, tr), b = needle(node.on_false, tr);
          return a || b ? { component: strip(node.component), on_true: a ?? { frame: frame(pick(node.on_true, tr)) }, on_false: b ?? { frame: frame(pick(node.on_false, tr)) } } : null;
        }
        if (t === 'select' && strip(node.property) === 'context_dimension') {
          const cases = {}; let any = false;
          for (const c of node.cases) { const n = needle(c.model, tr); any = any || !!n; for (const w of [c.when].flat()) cases[w] = n ?? { frame: frame(pick(c.model, tr)) }; }
          const fb = needle(node.fallback, tr); any = any || !!fb;
          return any ? { dimension: cases, fallback: fb ?? { frame: frame(pick(node.fallback, tr)) } } : null;
        }
        return null;
      };
      const nd = needle(def.model, null);
      if (nd) { items[id].needle = nd; items[id].frames = frames; }
    }
    // ConditionalItemModel on bundle/has_selected_item (in the GUI): the open bundle's back and front, with the selected
    // item (BundleSelectedItemSpecialRenderer) drawn between them
    {
      const find = (node) => {
        if (!node) return null;
        if (strip(node.type) === 'condition' && strip(node.property) === 'bundle/has_selected_item') return node.on_true;
        if (strip(node.type) === 'select') { for (const c of node.cases ?? []) { const r = find(c.model); if (r) return r; } return find(node.fallback); }
        return null;
      };
      const open = find(def.model);
      if (open && strip(open.type) === 'composite') {
        const i = open.models.findIndex((m) => strip(m.type) === 'bundle/selected_item');
        const back = open.models.slice(0, i < 0 ? open.models.length : i).flatMap((m) => pick(m, null, 'gui')), front = i < 0 ? [] : open.models.slice(i + 1).flatMap((m) => pick(m, null, 'gui'));
        items[id].bundleOpen = { back, front }; for (const p of [...back, ...front]) modelNames.add(p.model);
      }
    }
    // ClientItem.Properties: first person swap animation settings
    if (def.hand_animation_on_swap === false) items[id].noSwap = true;
    if (typeof def.swap_animation_scale === 'number' && def.swap_animation_scale !== 1) items[id].swapScale = def.swap_animation_scale;
  }
}
for (const n of modelNames) { const r = resolve(n); models[n] = r; for (const e of r.elements) for (const f of Object.values(e.faces)) if (f.tex) texNames.add(f.tex); if (r.particle) texNames.add(r.particle); for (const l of r.layers || []) texNames.add(l); }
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
    for (const type of Object.keys(layers).sort()) e[type] = layers[type].map((l) => ({ texture: strip(l.texture), ...(l.dyeable ? { dye: (l.dyeable.color_when_undyed ?? 0) & 0xffffff, dyeable: true } : {}) }));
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
// the post effects (post_effect/*.json) with the shaders of their passes (shaders/post) and what those include
{
  const effects = {}, shaders = {}, includes = {};
  const pe = path.join(mc, 'post_effect'), sp = path.join(mc, 'shaders/post'), inc = path.join(mc, 'shaders/include');
  if (fs.existsSync(pe)) for (const f of fs.readdirSync(pe)) if (f.endsWith('.json')) effects['minecraft:' + f.slice(0, -5)] = readJson(path.join(pe, f));
  if (fs.existsSync(sp)) for (const f of fs.readdirSync(sp)) if (/\.(fsh|vsh)$/.test(f)) shaders['minecraft:post/' + f] = fs.readFileSync(path.join(sp, f), 'utf8');
  if (fs.existsSync(inc)) for (const f of fs.readdirSync(inc)) if (f.endsWith('.glsl')) includes['minecraft:' + f] = fs.readFileSync(path.join(inc, f), 'utf8');
  fs.writeFileSync(path.join(out, 'post_effects.json'), JSON.stringify({ effects, shaders, includes }));
}
console.log(`assets: blockstates=${Object.keys(blockstates).length} models=${Object.keys(models).length} textures=${list.length} atlas=${atlas.width}x${atlas.height} animated=${anims.length}`);
