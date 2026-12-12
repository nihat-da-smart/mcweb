// The block models, block states and item model definitions of the game's assets, as the setup reads them from the client
// jar (build-assets.mjs) and as the game reads them again from resource packs that change them.
export const strip = (s) => s.replace(/^minecraft:/, '');

// ---- models: merge parent chains (`load(name)` gives the JSON of a model, or null)
export function resolveModel(name, load) {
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


// ---- block states: the variants with the models they name, or the multipart (the model names go in `modelNames`)
export function blockstateOf(bs, modelNames) {
  const norm = (v) => (Array.isArray(v) ? v : [v]).map((m) => { modelNames.add(strip(m.model)); return { model: strip(m.model), x: m.x || 0, y: m.y || 0, uvlock: !!m.uvlock, weight: m.weight || 1 }; });
  if (bs.variants) return { variants: Object.entries(bs.variants).map(([k, v]) => [k, norm(v)]) };
  if (bs.multipart) return { multipart: bs.multipart.map((p) => ({ when: p.when || null, apply: norm(p.apply) })) };
  return null;
}

// ---- items: the models an item definition (items/<id>.json) shows and how they are picked; `d` is the item's
// [block, stack size, name] from the registry, `tintColor(tint)` the colour of a constant tint source, and the model names
// go in `modelNames`
export function itemOf(def, d, tintColor, modelNames) {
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
  const parts = pick(def.model, null);
  for (const p of parts) modelNames.add(p.model);
  const item = { parts, block: d[0], stack: d[1], name: d[2] };
  // the model of the icon when it is not the one a hand holds (tridents, spears, spyglasses)
  const gui = pick(def.model, null, 'gui');
  if (JSON.stringify(gui) !== JSON.stringify(parts)) { item.gui = gui; for (const p of gui) modelNames.add(p.model); }
  const using = usingOf(def.model, null);
  if (using) { item.using = using; for (const u of using) for (const p of u.parts) modelNames.add(p.model); }
  // SelectItemModel on minecraft:trim_material: trimmed armour shows its trim over the item
  if (strip(def.model.type) === 'select' && strip(def.model.property) === 'trim_material') {
    const trims = {};
    for (const c of def.model.cases) for (const w of Array.isArray(c.when) ? c.when : [c.when]) { trims[strip(w)] = pick(c.model, null); for (const p of trims[strip(w)]) modelNames.add(p.model); }
    item.trims = trims;
  }
  // SelectItemModel on minecraft:block_state: a test block's mode, a light block's level, a nest's honey (models only: a
  // statue's poses are drawn by its special renderer)
  if (strip(def.model.type) === 'select' && strip(def.model.property) === 'block_state' && def.model.cases.every((c) => strip(c.model.type) === 'model')) {
    const cases = {};
    for (const c of def.model.cases) for (const w of Array.isArray(c.when) ? c.when : [c.when]) { cases[String(w)] = pick(c.model, null); for (const p of cases[String(w)]) modelNames.add(p.model); }
    item.blockStates = { prop: def.model.block_state_property, cases };
  }
  // ConditionalItemModel on minecraft:fishing_rod/cast: the rod whose line is out
  if (strip(def.model.type) === 'condition' && strip(def.model.property) === 'fishing_rod/cast') {
    item.cast = pick(def.model.on_true, null); for (const p of item.cast) modelNames.add(p.model);
  }
  // SelectItemModel on minecraft:charge_type: a loaded crossbow shows its arrow or rocket
  if (strip(def.model.type) === 'select' && strip(def.model.property) === 'charge_type') {
    const charged = {};
    for (const c of def.model.cases) for (const w of Array.isArray(c.when) ? c.when : [c.when]) { charged[w] = pick(c.model, null); for (const p of charged[w]) modelNames.add(p.model); }
    item.charged = charged;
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
    if (nd) { item.needle = nd; item.frames = frames; }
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
      item.bundleOpen = { back, front }; for (const p of [...back, ...front]) modelNames.add(p.model);
    }
  }
  // ClientItem.Properties: first person swap animation settings
  if (def.hand_animation_on_swap === false) item.noSwap = true;
  if (typeof def.swap_animation_scale === 'number' && def.swap_animation_scale !== 1) item.swapScale = def.swap_animation_scale;
  return item;
}
