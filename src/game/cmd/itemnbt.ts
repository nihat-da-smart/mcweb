// Item stacks as NBT: ItemStack.CODEC ({id, count, components}) and ItemStackTemplate.CODEC (count left out when 1), with
// the components a stack of this port carries written as the game writes them (DataComponentPatch: only what differs).
import type { ItemStack, FireworkExplosion } from '../items';
import {
  type Tag, type Compound, compound, put, str, int, byte, float, double, list, intArray, isNumeric, intValue, floatValue, doubleValue,
  getString, getCompound, getList, getInt, getBool, getNum, getDouble, getFloat, readTag, snbt, toJson, fromJson,
} from './tag';

const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short = (id: string) => id.replace(/^minecraft:/, '');
/** a text component as its codec writes one: plain text as a string */
const textTag = (s: string): Tag => str(s);
/** the plain text of a text component tag (a string, or the text and extra of a compound, or a list of parts) */
export function textOf(t: Tag | undefined): string {
  if (!t) return '';
  if (t.t === 'string') return t.v;
  if (isNumeric(t)) return String(doubleValue(t));
  if (t.t === 'list') return t.v.map(textOf).join('');
  if (t.t === 'compound') {
    const tx = getString(t, 'text') ?? getString(t, '') ?? (getString(t, 'translate') !== undefined ? getString(t, 'fallback') ?? getString(t, 'translate')! : '');
    return tx + (getList(t, 'extra') ?? []).map(textOf).join('');
  }
  return '';
}
function explosionTag(e: FireworkExplosion): Compound {
  const c = compound({ shape: str(e.shape) });
  if (e.colors.length) put(c, 'colors', list(e.colors.map(int)));
  if (e.fade.length) put(c, 'fade_colors', list(e.fade.map(int)));
  if (e.trail) put(c, 'has_trail', byte(1));
  if (e.twinkle) put(c, 'has_twinkle', byte(1));
  return c;
}
function explosionOf(t: Tag | undefined): FireworkExplosion | null {
  if (t?.t !== 'compound') return null;
  const shape = (getString(t, 'shape') ?? 'small_ball') as FireworkExplosion['shape'];
  // (a list of ints, or an int array: the codec reads either)
  const ints = (k: string) => { const v = t.v.get(k); return v?.t === 'int_array' || v?.t === 'byte_array' ? v.v.slice() : (getList(t, k) ?? []).filter(isNumeric).map((x) => intValue(x)); };
  const e: FireworkExplosion = { shape, colors: ints('colors'), fade: ints('fade_colors') };
  if (getBool(t, 'has_trail', false)) e.trail = true; if (getBool(t, 'has_twinkle', false)) e.twinkle = true;
  return e;
}
/** the patch of components of a stack (what it carries besides its item's own) */
export function componentsTag(st: ItemStack): Compound | null {
  const c = compound();
  const p = (k: string, v: Tag) => put(c, 'minecraft:' + k, v);
  if (st.damage) p('damage', int(st.damage));
  if (st.name !== undefined) p('custom_name', textTag(st.name));
  if (st.itemName) p('item_name', compound({ translate: str(st.itemName) }));
  if (st.rarity) p('rarity', str(st.rarity));
  if (st.ench && Object.keys(st.ench).length) p('enchantments', compound(Object.entries(st.ench).map(([k, v]): [string, Tag] => [ns(k), int(v)])));
  if (st.stored && Object.keys(st.stored).length) p('stored_enchantments', compound(Object.entries(st.stored).map(([k, v]): [string, Tag] => [ns(k), int(v)])));
  if (st.repairCost) p('repair_cost', int(st.repairCost));
  if (st.potion) p('potion_contents', compound({ potion: str(ns(st.potion)) }));
  if (st.color !== undefined) p('dyed_color', int(st.color));
  if (st.container) p('container', list(st.container.flatMap((s, i) => (s ? [compound({ slot: int(i), item: templateTag(s) })] : []))));
  if (st.charged?.length) p('charged_projectiles', list(st.charged.map(templateTag)));
  if (st.bundle) p('bundle_contents', list(st.bundle.map(templateTag)));
  if (st.fireworks) { const f = compound(); if (st.fireworks.flight) put(f, 'flight_duration', byte(st.fireworks.flight)); if (st.fireworks.explosions.length) put(f, 'explosions', list(st.fireworks.explosions.map(explosionTag))); p('fireworks', f); }
  if (st.explosion) p('firework_explosion', explosionTag(st.explosion));
  if (st.intangible) p('intangible_projectile', compound());
  if (st.trim) p('trim', compound({ material: str(ns(st.trim.material)), pattern: str(ns(st.trim.pattern)) }));
  if (st.instrument) p('instrument', str(ns(st.instrument)));
  if (st.variant) p('painting/variant', str(ns(st.variant)));
  if (st.patterns?.length) p('banner_patterns', list(st.patterns.map((l) => compound({ pattern: str(ns(l.pattern)), color: str(l.color) }))));
  if (st.baseColor) p('base_color', str(st.baseColor));
  if (st.hidden?.length || st.hideTooltip || st.noSplit) {
    // (TooltipDisplay.CODEC: what is as the default is left out)
    const d = compound();
    if (st.noSplit) put(d, 'split_lines', byte(0));
    if (st.hideTooltip) put(d, 'hide_tooltip', byte(1));
    if (st.hidden?.length) put(d, 'hidden_components', list(st.hidden.map((h) => str(ns(h)))));
    p('tooltip_display', d);
  }
  if (st.omen !== undefined) p('ominous_bottle_amplifier', int(st.omen));
  if (st.blockState) p('block_state', compound(Object.entries(st.blockState).map(([k, v]): [string, Tag] => [k, str(v)])));
  if (st.pot) { const d = compound(); ['back', 'left', 'right', 'front'].forEach((side, i) => { const id = st.pot![i]; if (id) put(d, side, compound({ id: str(ns(id)) })); }); p('pot_decorations', d); }
  if (st.map !== undefined) p('map_id', int(st.map));
  if (st.mapDecorations) p('map_decorations', compound(Object.entries(st.mapDecorations).map(([k, d]): [string, Tag] => [k, compound({ type: str(ns(d.type)), x: double(d.x), z: double(d.z), rotation: float(d.rotation) })])));
  if (st.book) {
    if (st.id === 'written_book') {
      const b = compound({ title: compound({ raw: str(st.book.title ?? '') }), author: str(st.book.author ?? '') });
      if (st.book.generation) put(b, 'generation', int(st.book.generation));
      if (st.book.pages.length) put(b, 'pages', list(st.book.pages.map((pg, i) => { const r = st.book!.raw?.[i]; return compound({ raw: (r !== undefined ? fromJson(r) : null) ?? textTag(pg) }); })));
      p('written_book_content', b);
    } else if (st.book.pages.length) p('writable_book_content', compound({ pages: list(st.book.pages.map((pg) => compound({ raw: str(pg) }))) }));
    else p('writable_book_content', compound());
  }
  if (st.lodestone) {
    const l = compound();
    if (st.lodestone.pos) put(l, 'target', compound({ dimension: str(ns(st.lodestone.dim)), pos: intArray(st.lodestone.pos) }));
    if (!st.lodestone.tracked) put(l, 'tracked', byte(0));
    p('lodestone_tracker', l);
  }
  if (st.bees) p('bees', list(st.bees.map((b) => compound({ entity_data: compound({ id: str('minecraft:bee') }), ticks_in_hive: int(b.ticks), min_ticks_in_hive: int(b.min) }))));
  if (st.mob) {
    const m = st.mob, d = compound();
    if (typeof m.health === 'number') put(d, 'Health', float(m.health));
    if (typeof m.age === 'number') put(d, 'Age', int(m.age));
    if (m.ageLocked) put(d, 'AgeLocked', byte(1));
    if (typeof m.variant === 'string') put(d, 'variant', str(ns(m.variant)));
    p('bucket_entity_data', d);
  }
  for (const [k, s] of Object.entries(st.extra ?? {})) { try { put(c, k, readTag(s, 0).tag); } catch { /* kept as it came */ } }
  return c.v.size ? c : null;
}
/** ItemStack.CODEC: the id, the count (always there) and the components that differ */
export function stackTag(st: ItemStack): Compound {
  const c = compound({ id: str(ns(st.id)), count: int(st.count) }), comps = componentsTag(st);
  if (comps) put(c, 'components', comps);
  return c;
}
/** ItemStackTemplate.CODEC: as a stack, the count left out when it is one */
export function templateTag(st: ItemStack): Compound {
  const c = compound({ id: str(ns(st.id)) }), comps = componentsTag(st);
  if (st.count !== 1) put(c, 'count', int(st.count));
  if (comps) put(c, 'components', comps);
  return c;
}
/** a stack read back from its tag (null for air, nothing, or what is no item) */
export function stackOf(t: Tag | undefined, items?: (id: string) => boolean): ItemStack | null {
  if (!t) return null;
  if (t.t === 'string') { const id = short(t.v); return id && id !== 'air' && (!items || items(id)) ? { id, count: 1 } : null; }
  if (t.t !== 'compound') return null;
  const id = short(getString(t, 'id') ?? '');
  if (!id || id === 'air' || (items && !items(id))) return null;
  const st: ItemStack = { id, count: Math.max(1, Math.min(99, getInt(t, 'count', 1))) };
  const c = getCompound(t, 'components');
  if (c) for (const [k, v] of c.v) if (!applyComponent(st, short(k), v, items) && !k.startsWith('!')) (st.extra ??= {})[ns(k)] = snbt(v);
  return st;
}
/**
 * a component set on a stack: into the stack's own fields where the port keeps it, else kept as its SNBT under its id; a
 * key with ! (or a null value) takes the component away
 */
export function setComponent(st: ItemStack, key: string, v: Tag | null) {
  const k = key.replace(/^!/, ''), id = k.includes(':') ? k : 'minecraft:' + k;
  if (key.startsWith('!') || !v) { removeComponent(st, short(id)); return; }
  if (!applyComponent(st, short(id), v)) (st.extra ??= {})[id] = snbt(v);
}
/** a component taken off a stack (its own field or its SNBT) */
function removeComponent(st: ItemStack, key: string) {
  const own: Record<string, (keyof ItemStack)[]> = { damage: ['damage'], custom_name: ['name'], item_name: ['itemName'], rarity: ['rarity'], enchantments: ['ench'], stored_enchantments: ['stored'], repair_cost: ['repairCost'], potion_contents: ['potion'], dyed_color: ['color'], container: ['container'], charged_projectiles: ['charged'], bundle_contents: ['bundle'], fireworks: ['fireworks'], firework_explosion: ['explosion'], intangible_projectile: ['intangible'], trim: ['trim'], instrument: ['instrument'], banner_patterns: ['patterns'], base_color: ['baseColor'], tooltip_display: ['hidden', 'hideTooltip', 'noSplit'], ominous_bottle_amplifier: ['omen'], block_state: ['blockState'], map_id: ['map'], written_book_content: ['book'], writable_book_content: ['book'], lodestone_tracker: ['lodestone'] };
  for (const f of own[key] ?? []) delete (st as unknown as Record<string, unknown>)[f as string];
  if (st.extra) { delete st.extra['minecraft:' + key]; if (!Object.keys(st.extra).length) delete st.extra; }
}
/** a component read into the stack; false for one this port has nothing of its own for */
function applyComponent(st: ItemStack, key: string, v: Tag, items?: (id: string) => boolean): boolean {
  const levels = (x: Tag): Record<string, number> | undefined => {
    if (x.t !== 'compound') return undefined;
    const m = getCompound(x, 'levels') ?? x, out: Record<string, number> = {};
    for (const [k, l] of m.v) if (isNumeric(l)) { const n = Math.min(255, intValue(l)); if (n > 0) out[short(k)] = n; }
    return out;
  };
  const stacks = (x: Tag) => (x.t === 'list' ? x.v.map((s) => stackOf(s, items)).filter((s): s is ItemStack => !!s) : []);
  switch (key) {
    case 'damage': if (isNumeric(v)) st.damage = Math.max(0, intValue(v)); break;
    case 'custom_name': st.name = textOf(v); break;
    case 'item_name': st.itemName = v.t === 'compound' ? getString(v, 'translate') ?? textOf(v) : textOf(v); break;
    case 'rarity': if (v.t === 'string') st.rarity = v.v; break;
    case 'enchantments': { const e = levels(v); if (e) st.ench = e; break; }
    case 'stored_enchantments': { const e = levels(v); if (e) st.stored = e; break; }
    case 'repair_cost': if (isNumeric(v)) st.repairCost = intValue(v); break;
    case 'potion_contents': { const pt = v.t === 'string' ? v.v : getString(v as Compound, 'potion'); if (pt) st.potion = short(pt); break; }
    case 'dyed_color': if (isNumeric(v)) st.color = intValue(v); else if (v.t === 'compound') { const n = getNum(v, 'rgb'); if (n) st.color = intValue(n); } break;
    case 'container': if (v.t === 'list') { const slots: (ItemStack | null)[] = new Array(27).fill(null); for (const e of v.v) if (e.t === 'compound') { const i = getInt(e, 'slot', -1), s = stackOf(getCompound(e, 'item') ?? e.v.get('item'), items); if (i >= 0 && i < 27 && s) slots[i] = s; } st.container = slots; } break;
    case 'charged_projectiles': st.charged = stacks(v); break;
    case 'bundle_contents': st.bundle = stacks(v); break;
    case 'fireworks': if (v.t === 'compound') st.fireworks = { flight: getInt(v, 'flight_duration', 0), explosions: (getList(v, 'explosions') ?? []).map(explosionOf).filter((e): e is FireworkExplosion => !!e) }; break;
    case 'firework_explosion': { const e = explosionOf(v); if (e) st.explosion = e; break; }
    case 'intangible_projectile': st.intangible = true; break;
    case 'trim': if (v.t === 'compound') { const m = getString(v, 'material'), pt = getString(v, 'pattern'); if (m && pt) st.trim = { material: short(m), pattern: short(pt) }; } break;
    case 'instrument': if (v.t === 'string') st.instrument = short(v.v); break;
    case 'painting/variant': if (v.t === 'string') st.variant = short(v.v); break;
    case 'banner_patterns': if (v.t === 'list') st.patterns = v.v.flatMap((l) => (l.t === 'compound' && getString(l, 'pattern') ? [{ pattern: short(getString(l, 'pattern')!), color: getString(l, 'color') ?? 'white' }] : [])); break;
    case 'base_color': if (v.t === 'string') st.baseColor = v.v; break;
    case 'tooltip_display': if (v.t === 'compound') {
      const h = (getList(v, 'hidden_components') ?? []).flatMap((x) => (x.t === 'string' ? [short(x.v)] : [])); if (h.length) st.hidden = h;
      if (getBool(v, 'hide_tooltip', false)) st.hideTooltip = true;
      if (!getBool(v, 'split_lines', true)) st.noSplit = true;
    } break;
    case 'ominous_bottle_amplifier': if (isNumeric(v)) st.omen = Math.max(0, Math.min(4, intValue(v))); break;
    case 'block_state': if (v.t === 'compound') st.blockState = Object.fromEntries([...v.v].flatMap(([k, x]) => (x.t === 'string' ? [[k, x.v]] : []))); break;
    case 'pot_decorations': if (v.t === 'compound') { const side = (k: string) => { const x = v.v.get(k); return x ? short((x.t === 'string' ? x.v : getString(x as Compound, 'id')) ?? '') : ''; }; st.pot = [side('back'), side('left'), side('right'), side('front')]; } break;
    case 'map_id': if (isNumeric(v)) st.map = intValue(v); break;
    case 'map_decorations': if (v.t === 'compound') st.mapDecorations = Object.fromEntries([...v.v].flatMap(([k, d]) => (d.t === 'compound' ? [[k, { type: short(getString(d, 'type') ?? ''), x: getDouble(d, 'x', 0), z: getDouble(d, 'z', 0), rotation: getFloat(d, 'rotation', 0) }]] : []))); break;
    case 'written_book_content': if (v.t === 'compound') {
      // (Filterable: a page is a component, or one under raw; the components are kept for the reader)
      const title = getCompound(v, 'title'), pages = (getList(v, 'pages') ?? []).map((pg) => (pg.t === 'compound' && pg.v.has('raw') ? pg.v.get('raw')! : pg));
      st.book = { title: title ? textOf(title.v.get('raw')) : getString(v, 'title') ?? '', author: getString(v, 'author') ?? '', generation: getInt(v, 'generation', 0), pages: pages.map(textOf), raw: pages.map(toJson) };
    } break;
    case 'writable_book_content': if (v.t === 'compound') st.book = { pages: (getList(v, 'pages') ?? []).map((pg) => (pg.t === 'compound' ? textOf(pg.v.get('raw')) : textOf(pg))) }; break;
    case 'lodestone_tracker': if (v.t === 'compound') { const tg = getCompound(v, 'target'), pos = tg?.v.get('pos'); st.lodestone = { dim: short(getString(tg, 'dimension') ?? 'overworld'), pos: pos?.t === 'int_array' && pos.v.length === 3 ? [pos.v[0], pos.v[1], pos.v[2]] : null, tracked: getBool(v, 'tracked', true) }; } break;
    case 'bucket_entity_data': if (v.t === 'compound') { const m: Record<string, unknown> = {}; const h = getNum(v, 'Health'); if (h) m.health = floatValue(h); const a = getNum(v, 'Age'); if (a) m.age = intValue(a); if (getBool(v, 'AgeLocked', false)) m.ageLocked = true; const va = getString(v, 'variant'); if (va) m.variant = short(va); st.mob = m; } break;
    default: return false;
  }
  return true;
}
