// Item stacks on the wire (ItemStack.OPTIONAL_STREAM_CODEC, ItemStackTemplate.STREAM_CODEC): the item, the count and the
// patch of data components, each component in its own stream codec (DataComponents' networkSynchronized ones; the rest as
// NBT). What this port models of a stack is taken from them; the rest is read past.
import type { Reader, Writer } from './buf';
import { readTag, writeTag } from './nbt';
import { nbtJson } from './proto';
import type { ItemStack, FireworkExplosion, BannerLayer } from '../game/items';
import { toJson, type Tag } from '../game/cmd/tag';

/** the names behind the ids a stack's components use: synced registries first, then the game's built-in ones */
export interface IdNames { name(registry: string, id: number): string; id(registry: string, name: string): number }

const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const SHAPES: FireworkExplosion['shape'][] = ['small_ball', 'large_ball', 'star', 'creeper', 'burst'];
const RARITY = ['common', 'uncommon', 'rare', 'epic'];

export class StackReader {
  constructor(private ids: IdNames, private text: (c: unknown) => string) {}
  /** ItemStack.OPTIONAL_STREAM_CODEC: the count (0: empty), the item, the patch */
  optional(r: Reader): ItemStack | null {
    const count = r.varInt(); if (count <= 0) return null;
    const item = this.ids.name('item', r.varInt());
    return this.patch(r, { id: item, count });
  }
  /** ItemStackTemplate.STREAM_CODEC: the item, the count, the patch */
  template(r: Reader): ItemStack {
    const item = this.ids.name('item', r.varInt()), count = r.varInt();
    return this.patch(r, { id: item, count });
  }
  /** ItemCost.STREAM_CODEC: the item, the count, the components it must have exactly (DataComponentExactPredicate) */
  cost(r: Reader): ItemStack {
    const st: ItemStack = { id: this.ids.name('item', r.varInt()), count: r.varInt() };
    const n = r.varInt();
    for (let i = 0; i < n; i++) { const type = this.ids.name('data_component_type', r.varInt()); this.component(r, type, st); }
    return st;
  }
  /** DataComponentPatch.STREAM_CODEC: the components set, then those removed */
  private patch(r: Reader, st: ItemStack): ItemStack {
    const added = r.varInt(), removed = r.varInt();
    for (let i = 0; i < added; i++) { const type = this.ids.name('data_component_type', r.varInt()); this.component(r, type, st); }
    for (let i = 0; i < removed; i++) r.varInt();
    return st;
  }
  private holderName(r: Reader, reg: string, direct: () => string): string { const id = r.varInt(); return id === 0 ? direct() : this.ids.name(reg, id - 1); }
  private sound(r: Reader): string { return this.holderName(r, 'sound_event', () => { const n = r.id(); r.opt(() => r.f32()); return n; }); }
  private holderSet(r: Reader, reg: string): string[] { const n = r.varInt() - 1; if (n === -1) return ['#' + r.id()]; const out: string[] = []; for (let i = 0; i < n; i++) out.push(this.ids.name(reg, r.varInt())); return out; }
  private comp(r: Reader): unknown { return nbtJson(readTag(r)); }
  private effectInstance(r: Reader): void { r.varInt(); this.effectDetails(r); }
  private effectDetails(r: Reader): void { r.varInt(); r.varInt(); r.bool(); r.bool(); r.bool(); if (r.bool()) this.effectDetails(r); }
  private consumeEffects(r: Reader) {
    const n = r.varInt();
    for (let i = 0; i < n; i++) {
      const t = this.ids.name('consume_effect_type', r.varInt());
      if (t === 'apply_effects') { r.list(() => this.effectInstance(r)); r.f32(); }
      else if (t === 'remove_effects') this.holderSet(r, 'mob_effect');
      else if (t === 'teleport_randomly') { r.f32(); r.bool(); }
      else if (t === 'play_sound') this.sound(r);
    }
  }
  private resolvable(r: Reader, float: boolean) { if (r.bool()) { if (float) r.f32(); else r.i32(); } else r.id(); }
  private blockPredicate(r: Reader) {
    if (r.bool()) this.holderSet(r, 'block');
    if (r.bool()) r.list(() => { r.str(); if (r.bool()) r.str(); else { r.opt(() => r.str()); r.opt(() => r.str()); } });
    if (r.bool()) readTag(r);
    // DataComponentMatchers: the exact components, then partial predicates (not read: none of the game's own items has them)
    const exact = r.varInt();
    for (let i = 0; i < exact; i++) { const type = this.ids.name('data_component_type', r.varInt()); this.component(r, type, { id: 'air', count: 1 }); }
    if (r.varInt() !== 0) throw new Error('component predicates in a block predicate are not supported');
  }
  private explosion(r: Reader): FireworkExplosion {
    const shape = SHAPES[r.varInt()] ?? 'small_ball', colors = r.list(() => r.i32()), fade = r.list(() => r.i32()), trail = r.bool(), twinkle = r.bool();
    return { shape, colors, fade, ...(trail ? { trail } : {}), ...(twinkle ? { twinkle } : {}) };
  }
  private enchantments(r: Reader): Record<string, number> { const out: Record<string, number> = {}, n = r.varInt(); for (let i = 0; i < n; i++) { const e = this.ids.name('enchantment', r.varInt()); out[e] = r.varInt(); } return out; }
  private gameProfile(r: Reader) { r.uuid(); r.str(16); this.properties(r); }
  private properties(r: Reader) { const n = r.varInt(); for (let i = 0; i < n; i++) { r.str(64); r.str(32767); r.opt(() => r.str(1024)); } }

  /** one component's value, what the port models of it put on the stack */
  private component(r: Reader, type: string, st: ItemStack) {
    const extra = (v: string) => { (st.extra ??= {})['minecraft:' + type] = v; };
    switch (type) {
      // NBT (components that are not synchronized go as their codec's NBT)
      case 'custom_data': case 'intangible_projectile': case 'map_decorations': case 'debug_stick_state': case 'recipes': case 'lock': case 'container_loot': {
        const t = readTag(r);
        if (type === 'intangible_projectile') st.intangible = true;
        else if (t) extra(snbt(t));
        return;
      }
      case 'max_stack_size': case 'max_damage': case 'additional_trade_cost': case 'enchantable': case 'villager_food': r.varInt(); return;
      case 'damage': st.damage = r.varInt(); return;
      case 'repair_cost': st.repairCost = r.varInt(); return;
      case 'map_id': st.map = r.varInt(); return;
      case 'ominous_bottle_amplifier': st.omen = r.varInt(); return;
      case 'map_post_processing': { const v = r.varInt(); st.mapPost = v === 0 ? 'lock' : 'scale'; return; }
      case 'unbreakable': case 'creative_slot_lock': case 'glider': case 'waxed': return;
      case 'use_effects': r.bool(); r.bool(); r.f32(); return;
      case 'custom_name': st.name = this.text(this.comp(r)); return;
      case 'item_name': st.itemName = this.text(this.comp(r)); return;
      case 'minimum_attack_charge': case 'potion_duration_scale': r.f32(); return;
      case 'damage_type': case 'block_transformer': case 'provides_pottery_pattern': r.varInt(); return;
      case 'item_model': case 'tooltip_style': case 'note_block_sound': extra(JSON.stringify(r.id())); return;
      // (the lines as NBT, as the port keeps the components it has nothing of its own for)
      case 'lore': { const lines = r.list(() => readTag(r), 256).filter((t): t is Tag => !!t); if (lines.length) extra(snbt({ t: 'list', v: lines } as Tag)); return; }
      case 'rarity': st.rarity = RARITY[r.varInt()] ?? 'common'; return;
      case 'enchantments': st.ench = this.enchantments(r); return;
      case 'stored_enchantments': st.stored = this.enchantments(r); return;
      case 'can_place_on': case 'can_break': r.list(() => this.blockPredicate(r)); return;
      case 'attribute_modifiers': r.list(() => { r.varInt(); r.id(); r.f64(); r.varInt(); r.varInt(); const d = r.varInt(); if (d === 2) this.comp(r); }); return;
      case 'custom_model_data': r.list(() => r.f32()); r.list(() => r.bool()); r.list(() => r.str()); r.list(() => r.i32()); return;
      // (26.4: whether long lines wrap, then whether it has a tooltip at all)
      case 'tooltip_display': { if (!r.bool()) st.noSplit = true; if (r.bool()) st.hideTooltip = true; const hidden = r.list(() => this.ids.name('data_component_type', r.varInt())); if (hidden.length) st.hidden = hidden.map((h) => 'minecraft:' + h); return; }
      case 'enchantment_glint_override': r.bool(); return;
      case 'food': r.varInt(); r.f32(); r.bool(); return;
      // (26.4: the sound may be left out)
      case 'consumable': r.f32(); r.varInt(); r.opt(() => this.sound(r)); r.bool(); this.consumeEffects(r); return;
      case 'use_remainder': case 'sulfur_cube_content': this.template(r); return;
      case 'use_cooldown': r.f32(); r.opt(() => r.id()); return;
      case 'damage_resistant': this.holderSet(r, 'damage_type'); return;
      case 'tool': r.list(() => { this.holderSet(r, 'block'); r.opt(() => r.f32()); r.opt(() => r.bool()); }); r.f32(); r.varInt(); r.bool(); return;
      case 'weapon': r.varInt(); r.f32(); return;
      case 'attack_range': for (let i = 0; i < 6; i++) r.f32(); return;
      case 'equippable': {
        // (kept as the component's NBT: the slot it goes in and the equipment asset it shows as, EquipmentSlot by its id)
        // (26.4: the equip and shearing sounds may be left out)
        const slot = ['mainhand', 'feet', 'legs', 'chest', 'head', 'offhand', 'body', 'saddle'][r.varInt()] ?? 'mainhand'; r.opt(() => this.sound(r));
        const asset = r.opt(() => r.id()), overlay = r.opt(() => r.id()); r.opt(() => this.holderSet(r, 'entity_type')); for (let i = 0; i < 5; i++) r.bool(); r.opt(() => this.sound(r));
        if (asset !== undefined && asset !== null) extra('{slot:' + JSON.stringify(slot) + ',asset_id:' + JSON.stringify(asset) + (overlay ? ',camera_overlay:' + JSON.stringify(overlay) : '') + '}');
        return;
      }
      case 'repairable': this.holderSet(r, 'item'); return;
      case 'death_protection': this.consumeEffects(r); return;
      case 'blocks_attacks':
        r.f32(); r.f32();
        r.list(() => { r.f32(); r.opt(() => this.holderSet(r, 'damage_type')); r.f32(); r.f32(); });
        r.f32(); r.f32(); r.f32();
        r.opt(() => this.holderSet(r, 'damage_type')); r.opt(() => this.sound(r)); r.opt(() => this.sound(r));
        return;
      case 'piercing_weapon': r.bool(); r.bool(); r.opt(() => this.sound(r)); r.opt(() => this.sound(r)); return;
      case 'kinetic_weapon': {
        r.varInt(); r.varInt();
        for (let i = 0; i < 3; i++) r.opt(() => { r.varInt(); r.f32(); r.f32(); });
        r.f32(); r.f32(); r.opt(() => this.sound(r)); r.opt(() => this.sound(r));
        return;
      }
      case 'attack_animation': case 'interact_animation': r.varInt(); r.varInt(); return;
      case 'dye': case 'base_color': case 'wolf/collar': case 'cat/collar': case 'sheep/color': case 'shulker/color': case 'cushion/color': case 'tropical_fish/base_color': case 'tropical_fish/pattern_color': {
        const c = DYES[r.varInt()] ?? 'white';
        if (type === 'base_color') st.baseColor = c; else extra(JSON.stringify(c));
        return;
      }
      case 'dyed_color': st.color = r.i32() & 0xffffff; return;
      case 'charged_projectiles': st.charged = r.list(() => this.template(r), 1024); return;
      case 'bundle_contents': st.bundle = r.list(() => this.template(r)); return;
      case 'potion_contents': {
        const p = r.opt(() => r.varInt()); r.opt(() => r.i32()); r.list(() => this.effectInstance(r)); r.opt(() => r.str());
        if (p !== null) st.potion = this.ids.name('potion', p);
        return;
      }
      case 'suspicious_stew_effects': r.list(() => { r.varInt(); r.varInt(); }); return;
      case 'writable_book_content': { const pages = r.list(() => { const p = r.str(1024); r.opt(() => r.str(1024)); return p; }, 100); st.book = { pages }; return; }
      // (the raw text of each page, as the text filter is off; the pages' components kept for their styles and events)
      case 'written_book_content': {
        const title = r.str(32); r.opt(() => r.str(32));
        // (the port keeps a page's component as its tag: toJson, as an item's NBT gives it)
        const author = r.str(), generation = r.varInt(), tags = r.list(() => { const c = readTag(r); r.opt(() => this.comp(r)); return c; }); r.bool();
        st.book = { pages: tags.map((t) => this.text(t ? nbtJson(t) : '')), title, author, ...(generation ? { generation } : {}), raw: tags.map((t) => (t ? toJson(t) : ['string', ''])) };
        return;
      }
      case 'trim': {
        const material = this.holderName(r, 'trim_material', () => { const n = r.id(); this.comp(r); return n; });
        const pattern = this.holderName(r, 'trim_pattern', () => { const n = r.id(); this.comp(r); r.bool(); return n; });
        st.trim = { material, pattern };
        return;
      }
      case 'entity_data': case 'block_entity_data': { r.varInt(); const t = readTag(r); if (t) extra(snbt(t)); return; }
      case 'bucket_entity_data': readTag(r); return;
      case 'instrument': st.instrument = this.holderName(r, 'instrument', () => { this.sound(r); r.f32(); r.f32(); r.varInt(); this.comp(r); return 'custom'; }); return;
      case 'provides_trim_material': this.holderName(r, 'trim_material', () => { const n = r.id(); this.comp(r); return n; }); return;
      case 'jukebox_playable': this.holderName(r, 'jukebox_song', () => { this.sound(r); this.comp(r); r.f32(); r.varInt(); return 'custom'; }); return;
      case 'provides_banner_patterns': this.holderSet(r, 'banner_pattern'); return;
      case 'lodestone_tracker': {
        const target = r.opt(() => ({ dim: r.id(), pos: r.pos() })), tracked = r.bool();
        st.lodestone = { dim: target?.dim ?? 'minecraft:overworld', pos: target ? target.pos : null, tracked };
        return;
      }
      case 'firework_explosion': st.explosion = this.explosion(r); return;
      case 'fireworks': { const flight = r.varInt(); st.fireworks = { flight, explosions: r.list(() => this.explosion(r), 256) }; return; }
      case 'profile': {
        if (r.bool()) this.gameProfile(r); else { r.opt(() => r.str(16)); r.opt(() => r.uuid()); this.properties(r); }
        r.opt(() => r.id()); r.opt(() => r.id()); r.opt(() => r.id()); r.opt(() => r.bool());
        return;
      }
      case 'banner_patterns': {
        st.patterns = r.list((): BannerLayer => ({ pattern: this.holderName(r, 'banner_pattern', () => { const n = r.id(); r.str(); return n; }), color: DYES[r.varInt()] ?? 'white' }));
        return;
      }
      case 'pot_decorations': {
        const four = [0, 1, 2, 3].map(() => r.opt(() => this.template(r))?.id ?? '');
        st.pot = four as [string, string, string, string];
        return;
      }
      case 'container': st.container = r.list(() => r.opt(() => this.template(r)), 256); return;
      case 'block_state': { const n = r.varInt(), props: Record<string, string> = {}; for (let i = 0; i < n; i++) { const k = r.str(); props[k] = r.str(); } st.blockState = props; return; }
      case 'bees': r.list(() => { r.varInt(); readTag(r); r.varInt(); r.varInt(); }); return;
      case 'break_sound': this.sound(r); return;
      case 'compostable': this.resolvable(r, false); return;
      case 'cooking_fuel': case 'brewing_fuel': this.resolvable(r, false); this.resolvable(r, true); return;
      case 'mob_visibility': this.holderSet(r, 'entity_type'); r.f32(); return;
      case 'painting/variant': st.variant = this.holderName(r, 'painting_variant', () => { r.varInt(); r.varInt(); const n = r.id(); r.opt(() => this.comp(r)); r.opt(() => this.comp(r)); return n; }); return;
      case 'sign_text_front': case 'sign_text_back': {
        for (let i = 0; i < 4; i++) this.comp(r);
        r.opt(() => { for (let i = 0; i < 4; i++) this.comp(r); });
        r.varInt(); r.bool();
        return;
      }
      default:
        // the mobs' variants: an enum's id or a registry's
        if (type.includes('/')) { r.varInt(); return; }
        throw new Error('unknown item component ' + type);
    }
  }
}

/** a tag as SNBT (what the port keeps of components it has nothing of its own for) */
export function snbt(t: Tag): string {
  switch (t.t) {
    case 'byte': return t.v + 'b';
    case 'short': return t.v + 's';
    case 'int': return String(t.v);
    case 'long': return t.v + 'L';
    case 'float': return t.v + 'f';
    case 'double': return t.v + 'd';
    case 'string': return JSON.stringify(t.v);
    case 'byte_array': return '[B;' + t.v.map((x) => x + 'b').join(',') + ']';
    case 'int_array': return '[I;' + t.v.join(',') + ']';
    case 'long_array': return '[L;' + t.v.map((x) => x + 'L').join(',') + ']';
    case 'list': return '[' + t.v.map(snbt).join(',') + ']';
    case 'compound': return '{' + [...t.v].map(([k, v]) => (/^[A-Za-z0-9_.+-]+$/.test(k) ? k : JSON.stringify(k)) + ':' + snbt(v)).join(',') + '}';
  }
}

/**
 * ItemStack.OPTIONAL_UNTRUSTED_STREAM_CODEC, for what this side sends (the creative inventory): the count, the item and
 * the patch, each component in a length-prefixed block. Only the components this port can write are sent.
 */
export function writeOptionalStack(w: Writer, st: ItemStack | null, ids: IdNames) {
  if (!st || st.count <= 0) { w.varInt(0); return; }
  w.varInt(st.count); w.varInt(ids.id('item', st.id));
  const parts: [number, (x: Writer) => void][] = [];
  const add = (type: string, f: (x: Writer) => void) => { const id = ids.id('data_component_type', type); if (id >= 0) parts.push([id, f]); };
  if (st.damage) add('damage', (x) => x.varInt(st.damage!));
  if (st.repairCost) add('repair_cost', (x) => x.varInt(st.repairCost!));
  if (st.name) add('custom_name', (x) => writeTag(x, { t: 'string', v: st.name!.replace(/§./g, '') }));
  if (st.color !== undefined) add('dyed_color', (x) => x.i32(st.color!));
  if (st.ench) add('enchantments', (x) => { const e = Object.entries(st.ench!).filter(([k]) => ids.id('enchantment', k) >= 0); x.varInt(e.length); for (const [k, v] of e) { x.varInt(ids.id('enchantment', k)); x.varInt(v); } });
  if (st.potion) add('potion_contents', (x) => { const p = ids.id('potion', st.potion!); x.bool(p >= 0); if (p >= 0) x.varInt(p); x.bool(false); x.varInt(0); x.bool(false); });
  w.varInt(parts.length); w.varInt(0);
  for (const [id, f] of parts) {
    w.varInt(id);
    const inner = new (w.constructor as new () => Writer)(); f(inner); w.byteArray(inner.done());
  }
}
