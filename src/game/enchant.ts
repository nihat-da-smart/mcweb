// Enchantments (Enchantment, EnchantmentHelper): the definitions from the game's data with their effects on damage,
// protection, knockback, durability, attributes and experience, the names they show, and the random picks of the
// enchanting table and of enchanted loot.
import type { Items, ItemStack } from './items';
import { slotInGroup } from '../shared/itemdata';

export interface Cost { base: number; per_level_above_first: number }
export interface EnchDef {
  description?: { translate?: string } | string; supported_items: string | string[]; primary_items?: string | string[]; exclusive_set?: string | string[];
  weight: number; max_level: number; min_cost: Cost; max_cost: Cost; anvil_cost: number; slots: string[]; effects?: Record<string, any>;
}
/** a random source with the calls the enchantment rolls use */
export interface ERandom { nextInt(n: number): number; nextFloat(): number }
/** what a condition may ask about: the damage, the entity it is about, the attacker and the item */
export interface ECtx { damage?: string; direct?: boolean; entity?: string; attacker?: string; directAttacker?: string; tool?: ItemStack | null; onFire?: boolean; /** the attacker's fall so far and whether it flies or glides (EntityFlagsPredicate.isFlying) */ attackerFall?: number; attackerFlying?: boolean;
  /**
   * the wearer itself (entity 'this') where the location and tick effects look at it: on the ground, riding, flying, the
   * block that holds its movement (movement_affected_by), its horizontal speed and its age (periodic_tick)
   */
  self?: { onGround: boolean; vehicle: boolean; flying: boolean; movedBy: string; hSpeed: number; tick: number };
  /** EnchantmentActiveCheck: whether the location effect being tested is on */
  active?: boolean }
/** our damage type names where they differ from the game's ids */
const DAMAGE_ID: Record<string, string> = { player: 'player_attack', mob: 'mob_attack' };
const short = (s: string) => (s.startsWith('minecraft:') ? s.slice(10) : s);

export class Enchantments {
  defs: Record<string, EnchDef>; tags: Record<string, string[]>; damageTags: Record<string, string[]>;
  constructor(data: { enchantments?: Record<string, EnchDef>; enchantmentTags?: Record<string, string[]>; damageTags?: Record<string, string[]>; entityTags?: Record<string, string[]> }, private items: Items) {
    this.defs = data.enchantments ?? {}; this.tags = data.enchantmentTags ?? {}; this.damageTags = data.damageTags ?? {}; this.entityTags = data.entityTags ?? {};
  }
  private entityTags: Record<string, string[]>;
  // ---------------- stacks
  /** the enchantments component (or the stored ones of a book) as [id, level] pairs */
  of(s: ItemStack | null | undefined, stored = false): [string, number][] { const m = s ? (stored ? s.stored : s.ench) : undefined; return m ? Object.entries(m) : []; }
  level(s: ItemStack | null | undefined, id: string): number { return s?.ench?.[id] ?? 0; }
  /** an item shows the glint with any enchantment, or when its data says so (enchanted books, golden apples, stars) */
  glint(s: ItemStack | null | undefined): boolean {
    if (!s) return false;
    const o = this.items.data.get(s.id, 'enchantment_glint_override');
    if (o !== undefined) return !!o;
    // CompassItem.isFoil: a compass bound to a lodestone
    if (s.lodestone) return true;
    return !!s.ench && Object.keys(s.ench).length > 0;
  }
  /** ItemStack.enchant: a higher level replaces a lower one */
  enchant(s: ItemStack, id: string, lvl: number) { const m = (s.ench ??= {}); m[id] = Math.max(m[id] ?? 0, Math.min(lvl, 255)); }
  // ---------------- sets and tags
  /** a holder set: "#minecraft:tag", an id, or a list of either */
  inSet(id: string, set: string | string[] | undefined): boolean {
    if (!set) return false;
    if (Array.isArray(set)) return set.some((x) => this.inSet(id, x));
    if (set.startsWith('#')) return (this.tags[short(set.slice(1))] ?? []).includes(id);
    return short(set) === id;
  }
  inTag(id: string, tag: string): boolean { return (this.tags[tag] ?? []).includes(id); }
  private itemIn(item: string, set: string | string[] | undefined): boolean {
    if (!set) return false;
    if (Array.isArray(set)) return set.some((x) => this.itemIn(item, x));
    return set.startsWith('#') ? this.items.inTag(item, short(set.slice(1))) : short(set) === item;
  }
  damageIs(type: string, tag: string): boolean { return (this.damageTags[short(tag)] ?? []).includes(DAMAGE_ID[type] ?? type); }
  // ---------------- definitions
  name(id: string): string { const d = this.defs[id]?.description; return typeof d === 'string' ? d : d?.translate ?? 'enchantment.minecraft.' + id; }
  maxLevel(id: string): number { return this.defs[id]?.max_level ?? 1; }
  minCost(id: string, l: number): number { const c = this.defs[id].min_cost; return c.base + c.per_level_above_first * (l - 1); }
  maxCost(id: string, l: number): number { const c = this.defs[id].max_cost; return c.base + c.per_level_above_first * (l - 1); }
  supports(id: string, item: string): boolean { return this.itemIn(item, this.defs[id]?.supported_items); }
  /** Enchantment.isPrimaryItem: supported, and among the primary items where there are any */
  primary(id: string, item: string): boolean { const d = this.defs[id]; return !!d && this.supports(id, item) && (!d.primary_items || this.itemIn(item, d.primary_items)); }
  /** Enchantment.areCompatible */
  compatible(a: string, b: string): boolean { return a !== b && !this.inSet(b, this.defs[a]?.exclusive_set) && !this.inSet(a, this.defs[b]?.exclusive_set); }
  // ---------------- level based values and value effects
  /** LevelBasedValue */
  value(v: any, l: number): number {
    if (typeof v === 'number') return v;
    if (!v) return 0;
    switch (short(v.type ?? '')) {
      case 'linear': return v.base + v.per_level_above_first * (l - 1);
      case 'clamped': return Math.min(Math.max(this.value(v.value, l), v.min), v.max);
      case 'fraction': return this.value(v.numerator, l) / this.value(v.denominator, l);
      case 'levels_squared': return l * l + (v.added ?? 0);
      case 'exponent': return Math.pow(this.value(v.base, l), this.value(v.power, l));
      case 'lookup': return l <= v.values.length ? v.values[l - 1] : this.value(v.fallback, l);
      default: return 0;
    }
  }
  /** EnchantmentValueEffect.process */
  effect(e: any, l: number, rnd: ERandom, x: number): number {
    switch (short(e.type ?? '')) {
      case 'add': return x + this.value(e.value, l);
      case 'multiply': return x * this.value(e.factor, l);
      case 'set': return this.value(e.value, l);
      case 'remove_binomial': { const ch = this.value(e.chance, l); let n = 0; for (let i = 0; i < x; i++) if (rnd.nextFloat() < ch) n++; return x - n; }
      case 'all_of': { for (const q of e.effects ?? []) x = this.effect(q, l, rnd, x); return x; }
      default: return x;
    }
  }
  // ---------------- conditions (the loot predicates the definitions use)
  cond(c: any, l: number, ctx: ECtx, rnd: ERandom): boolean {
    if (!c) return true;
    if (Array.isArray(c)) return c.every((q) => this.cond(q, l, ctx, rnd));
    switch (short(c.type ?? '')) {
      case 'inverted': return !this.cond(c.term, l, ctx, rnd);
      case 'any_of': return (c.terms ?? []).some((q: any) => this.cond(q, l, ctx, rnd));
      case 'all_of': return (c.terms ?? []).every((q: any) => this.cond(q, l, ctx, rnd));
      case 'random_chance': { const ch = typeof c.chance === 'number' ? c.chance : short(c.chance?.type ?? '') === 'enchantment_level' ? this.value(c.chance.amount, l) : this.value(c.chance, l); return rnd.nextFloat() < ch; }
      case 'enchantment_active_check': return !!ctx.active === !!c.active;
      case 'damage_source_properties': {
        const p = c.predicate ?? {}, t = ctx.damage;
        if (!t) return false;
        for (const tg of p.tags ?? []) if (this.damageIs(t, String(tg.id).replace(/^#/, '')) !== !!tg.expected) return false;
        if (p.is_direct !== undefined && !!ctx.direct !== p.is_direct) return false;
        return true;
      }
      case 'match_tool': {
        const s = ctx.tool, p = c.predicate ?? {};
        if (!s) return false;
        if (p.items && !this.itemIn(s.id, p.items)) return false;
        return true;
      }
      case 'entity_properties': {
        if (c.entity === 'this' && ctx.self) return this.selfIs(c.predicate ?? {}, ctx.self);
        const who = c.entity === 'direct_attacker' ? ctx.directAttacker ?? ctx.attacker : c.entity === 'attacker' ? ctx.attacker : ctx.entity, p = c.predicate ?? {};
        if (!who) return false;
        const type = p['minecraft:entity_type'] ?? p.type;
        if (type) { const list = Array.isArray(type) ? type : [type]; if (!list.some((t: string) => (t.startsWith('#') ? (this.entityTags[short(t.slice(1))] ?? []).includes(who) : short(t) === who))) return false; }
        const ofAttacker = c.entity === 'direct_attacker' || c.entity === 'attacker';
        if (p.flags?.is_on_fire !== undefined && !!ctx.onFire !== p.flags.is_on_fire) return false;
        // (what is known of the attacker: whether it flies, how far it has fallen: MovementPredicate.fall_distance)
        if (p.flags?.is_flying !== undefined && (!ofAttacker || !!ctx.attackerFlying !== p.flags.is_flying)) return false;
        if (p.movement) {
          const fd = p.movement.fall_distance, keys = Object.keys(p.movement);
          if (!ofAttacker || keys.some((k) => k !== 'fall_distance') || ctx.attackerFall === undefined) return false;
          const lo = typeof fd === 'number' ? fd : fd?.min, hi = typeof fd === 'number' ? fd : fd?.max;
          if ((lo !== undefined && ctx.attackerFall < lo) || (hi !== undefined && ctx.attackerFall > hi)) return false;
        }
        if (p.location || p.periodic_tick || p.vehicle || p.stepping_on) return false;
        if (p.flags && Object.keys(p.flags).some((k) => k !== 'is_on_fire' && k !== 'is_flying')) return false;
        return true;
      }
      default: return false;
    }
  }
  /** EntityPredicate for the wearer of the location and tick effects: flags, vehicle, movement_affected_by, movement, periodic_tick */
  private selfIs(p: any, s: NonNullable<ECtx['self']>): boolean {
    const fl = p['minecraft:flags'] ?? p.flags;
    if (fl) {
      if (fl.is_on_ground !== undefined && s.onGround !== fl.is_on_ground) return false;
      if (fl.is_flying !== undefined && s.flying !== fl.is_flying) return false;
    }
    if ((p['minecraft:vehicle'] ?? p.vehicle) !== undefined && !s.vehicle) return false;
    const by = p['minecraft:movement_affected_by'] ?? p.movement_affected_by;
    if (by?.block?.blocks !== undefined) { const list = by.block.blocks; if (!(typeof list === 'string' && list.startsWith('#') ? (this.blockTags[short(list.slice(1))] ?? []).map(short).includes(s.movedBy) : [].concat(list).map(short).includes(s.movedBy))) return false; }
    const mv = p['minecraft:movement'] ?? p.movement;
    if (mv?.horizontal_speed?.min !== undefined && !(s.hSpeed >= mv.horizontal_speed.min)) return false;
    const per = p['minecraft:periodic_tick'] ?? p.periodic_tick;
    if (per !== undefined && s.tick % per !== 0) return false;
    return true;
  }
  /** blocks tags for movement_affected_by, set by the game */
  blockTags: Record<string, string[]> = {};
  /** the location_changed or tick effects of a stack's enchantments that count in a slot: [enchantment, level, effects] */
  *slotEffects(s: ItemStack | null | undefined, slot: string, comp: string): Iterable<[string, number, any[]]> {
    for (const [id, l, list] of this.effects(s, comp)) if (this.defs[id].slots.some((g) => slotInGroup(slot, g))) yield [id, l, list];
  }
  /** Enchantment.DAMAGE_IMMUNITY over the worn items: true when one of them keeps this damage off (frost walker on magma) */
  immune(worn: [ItemStack | null, string][], damage: string, rnd: ERandom): boolean {
    for (const [s, slot] of worn) for (const [, l, list] of this.slotEffects(s, slot, 'damage_immunity')) for (const e of list) if (this.cond(e.requirements, l, { damage }, rnd)) return true;
    return false;
  }
  // ---------------- effects over the items in use
  /** every [enchantment, level, effects] of a component on a stack (Enchantment.getEffects) */
  private *effects(s: ItemStack | null | undefined, comp: string): Iterable<[string, number, any[]]> {
    for (const [id, l] of this.of(s)) { const list = this.defs[id]?.effects?.['minecraft:' + comp]; if (list) yield [id, l, list]; }
  }
  /** a value component (damage, knockback, damage_protection, item_damage, block_experience, ...) applied in order */
  modify(s: ItemStack | null | undefined, comp: string, x: number, ctx: ECtx, rnd: ERandom): number {
    for (const [, l, list] of this.effects(s, comp)) for (const e of list) if (this.cond(e.requirements, l, ctx, rnd)) x = this.effect(e.effect, l, rnd, x);
    return x;
  }
  /** EnchantmentHelper.getDamageProtection: summed over the armour and what else is worn, each in the slots its enchantment counts in */
  protection(worn: [ItemStack | null, string][], damage: string, entity: string, rnd: ERandom): number {
    let p = 0;
    for (const [s, slot] of worn) for (const [id, l, list] of this.effects(s, 'damage_protection')) {
      if (!this.defs[id].slots.some((g) => slotInGroup(slot, g))) continue;
      for (const e of list) if (this.cond(e.requirements, l, { damage, entity }, rnd)) p = this.effect(e.effect, l, rnd, p);
    }
    return p;
  }
  /** the attribute modifiers an item's enchantments give in a slot (EnchantmentHelper.forEachModifier) */
  attributeMods(s: ItemStack | null | undefined, slot: string, type: string): { type: string; amount: number; operation: string }[] {
    const out: { type: string; amount: number; operation: string }[] = [];
    for (const [id, l, list] of this.effects(s, 'attributes')) {
      if (!this.defs[id].slots.some((g) => slotInGroup(slot, g))) continue;
      for (const m of list) if (short(m.attribute) === type) out.push({ type, amount: this.value(m.amount, l), operation: m.operation });
    }
    return out;
  }
  /** the post_attack effects of one side of a fight: what fires (ignite, damage_entity, change_item_damage...) and on whom */
  postAttack(s: ItemStack | null | undefined, slot: string, enchanted: 'attacker' | 'victim', ctx: ECtx, rnd: ERandom, run: (affected: string, effect: any, level: number) => void) {
    for (const [id, l, list] of this.effects(s, 'post_attack')) {
      if (!this.defs[id].slots.some((g) => slotInGroup(slot, g))) continue;
      for (const e of list) if (e.enchanted === enchanted && this.cond(e.requirements, l, ctx, rnd)) run(e.affected, e.effect, l);
    }
  }
  /** Enchantment.modifyUnfilteredValue: a component that is one value effect with no conditions (crossbow_charge_time) */
  unfiltered(s: ItemStack | null | undefined, comp: string, x: number, rnd: ERandom): number {
    for (const [, l, e] of this.effects(s, comp)) x = this.effect(e, l, rnd, x);
    return x;
  }
  /** EnchantmentHelper.pickHighestLevel: of a list component, the entry for the level of the highest enchantment that has it */
  pickHighest(s: ItemStack | null | undefined, comp: string): any {
    let best: any[] | null = null, lv = 0;
    for (const [, l, list] of this.effects(s, comp)) if (!best || l > lv) { best = list; lv = l; }
    return best ? best[Math.min(lv, best.length) - 1] : null;
  }
  has(s: ItemStack | null | undefined, comp: string): boolean { for (const _ of this.effects(s, comp)) return true; return false; }
  /**
   * EnchantmentHelper.processEquipmentDropChance for the attacker's side: the equipment_drops effects (Looting's) of what the
   * attacker wears and holds, each in a slot its enchantment acts from, on a chance that a piece of a mob's gear drops
   */
  equipmentDrops(gear: [ItemStack | null | undefined, string][], ctx: ECtx, rnd: ERandom, chance: number): number {
    for (const [s, slot] of gear) for (const [id, l, list] of this.effects(s, 'equipment_drops')) {
      if (!this.defs[id].slots.some((g) => slotInGroup(slot, g))) continue;
      for (const e of list) if ((e.enchanted ?? 'attacker') === 'attacker' && this.cond(e.requirements, l, ctx, rnd)) chance = this.effect(e.effect, l, rnd, chance);
    }
    return chance;
  }
  /** the highest level of an enchantment with an effect component (repair_with_xp, prevent_equipment_drop...) */
  highest(s: ItemStack | null | undefined, comp: string): number { let m = 0; for (const [, l] of this.effects(s, comp)) m = Math.max(m, l); return m; }
  // ---------------- the enchanting table and enchanted loot
  /** EnchantmentHelper.getEnchantmentCost: the level an offer costs, from the number of bookshelves */
  cost(rnd: ERandom, slot: number, shelves: number, item: ItemStack): number {
    if (!this.items.data.get(item.id, 'enchantable')) return 0;
    if (shelves > 15) shelves = 15;
    const sel = rnd.nextInt(8) + 1 + (shelves >> 1) + rnd.nextInt(shelves + 1);
    return slot === 0 ? Math.max(Math.trunc(sel / 3), 1) : slot === 1 ? Math.trunc((sel * 2) / 3) + 1 : Math.max(sel, shelves * 2);
  }
  /** EnchantmentHelper.getAvailableEnchantmentResults: the highest level of each enchantment whose cost range takes the value */
  available(value: number, item: ItemStack, source: string[]): [string, number][] {
    const out: [string, number][] = [], book = item.id === 'book';
    for (const id of source) {
      if (!this.defs[id] || !(book || this.primary(id, item.id))) continue;
      for (let l = this.defs[id].max_level; l >= 1; l--) if (value >= this.minCost(id, l) && value <= this.maxCost(id, l)) { out.push([id, l]); break; }
    }
    return out;
  }
  private pick(rnd: ERandom, list: [string, number][]): [string, number] | null {
    const total = list.reduce((a, [id]) => a + this.defs[id].weight, 0);
    if (total <= 0) return null;
    let r = rnd.nextInt(total);
    for (const e of list) { r -= this.defs[e[0]].weight; if (r < 0) return e; }
    return null;
  }
  /** EnchantmentHelper.selectEnchantment */
  select(rnd: ERandom, item: ItemStack, cost: number, source: string[]): [string, number][] {
    const res: [string, number][] = [], ev = this.items.data.get(item.id, 'enchantable')?.value;
    if (!ev) return res;
    cost += 1 + rnd.nextInt(Math.trunc(ev / 4) + 1) + rnd.nextInt(Math.trunc(ev / 4) + 1);
    const span = (rnd.nextFloat() + rnd.nextFloat() - 1) * 0.15;
    cost = Math.max(Math.round(cost + cost * span), 1);
    let list = this.available(cost, item, source);
    if (list.length) {
      const first = this.pick(rnd, list); if (first) res.push(first);
      while (rnd.nextInt(50) <= cost) {
        if (res.length) { const last = res[res.length - 1][0]; list = list.filter(([id]) => this.compatible(last, id)); }
        if (!list.length) break;
        const e = this.pick(rnd, list); if (e) res.push(e);
        cost = Math.trunc(cost / 2);
      }
    }
    return res;
  }
  /** EnchantmentHelper.enchantItem: a book becomes an enchanted book that stores them */
  enchantItem(rnd: ERandom, item: ItemStack, cost: number, source: string[]): ItemStack {
    const list = this.select(rnd, item, cost, source);
    if (item.id === 'book') { const b: ItemStack = { id: 'enchanted_book', count: item.count, stored: {} }; for (const [id, l] of list) b.stored![id] = Math.max(b.stored![id] ?? 0, l); return b; }
    for (const [id, l] of list) this.enchant(item, id, l);
    return item;
  }
  /** the ids of an enchantment tag, or every enchantment for none */
  source(tag?: string | string[]): string[] {
    if (!tag) return Object.keys(this.defs);
    if (Array.isArray(tag)) return tag.map(short);
    return tag.startsWith('#') ? this.tags[short(tag.slice(1))] ?? [] : [short(tag)];
  }
}
/** the roman numerals of enchantment.level.N */
export const levelKey = (l: number) => 'enchantment.level.' + l;
