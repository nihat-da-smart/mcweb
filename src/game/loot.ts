// Block loot tables (LootTable, LootPool, the entries, conditions and functions that block tables use).
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';
import type { GameData, Items, ItemStack, FireworkExplosion } from './items';
import type { Enchantments } from './enchant';
import { LegacyRandom } from '../gen/random';
import { applySetStewEffect } from './stew';
import { fromPlain, plain, merge, compound, readTag, snbt, type Compound } from './cmd/tag';
import { componentsTag, setComponent } from './cmd/itemnbt';
import { applyDyes } from './recipes';

export interface Rng { nextFloat(): number; nextInt(n: number): number; }
export interface LootCtx {
  state: number; x: number; y: number; z: number; tool: ItemStack | null; /** a player or mob broke the block */ entity: boolean;
  /** entity loot tables: the mob the table is rolled for and whether a player killed it */
  mob?: { type?: string; onFire: boolean; baby: boolean; sheared?: boolean; size?: number; components: Record<string, string>; captain?: boolean; inRaid?: boolean }; byPlayer?: boolean;
  /** LootContext.getLuck: the fishing rod's luck of the sea and the player's luck; the fishing bobber (FishingHookPredicate) */
  luck?: number; hook?: { openWater: boolean };
  /** what killed the mob: an entity type, 'player', or null when nothing did (fire, a fall); and the data components of a mob that did */
  killer?: string | null; killerComponents?: Record<string, string>;
  /** set when an explosion broke the block: drops survive one time in `radius` */
  explosionRadius?: number;
  /** the level of an enchantment on the attacker's equipment (looting), when a living attacker is behind the kill */
  attacker?: (id: string) => number;
  /** the damage type that killed the mob (LootContextParams.DAMAGE_SOURCE) */
  damageType?: string;
  /** the block entity of the broken block, taken before the block went (LootContextParams.BLOCK_ENTITY) */
  be?: { items?: (ItemStack | null)[]; customName?: string; patterns?: { pattern: string; color: string }[]; itemName?: string; rarity?: string; bees?: unknown[]; sherds?: string[]; profile?: string; noteSound?: string; lock?: Record<string, unknown> } | null;
  /** the score holders and custom names of THIS_ENTITY and of the killer (a player's name, a mob's uuid), for scores and copy_name */
  holder?: string | null; name?: string; killerHolder?: string | null; killerName?: string; killerIsPlayer?: boolean;
}
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** Util.shuffle */
function shuffle<T>(l: T[], r: LegacyRandom) { for (let i = l.length; i > 1; i--) { const j = r.nextIntB(i), t = l[i - 1]; l[i - 1] = l[j]; l[j] = t; } }

/** ListOperation: replace_all (the default), replace_section (from an offset, so many), insert (at an offset), append */
function listOp<T>(cur: T[], add: T[], op: any, max: number): T[] {
  const mode = String(op?.mode ?? 'replace_all').replace('minecraft:', ''), off = Math.max(0, op?.offset | 0);
  let out: T[];
  if (mode === 'append') out = [...cur, ...add];
  else if (mode === 'insert') { if (off > cur.length) return cur; out = [...cur.slice(0, off), ...add, ...cur.slice(off)]; }
  else if (mode === 'replace_section') { if (off > cur.length) return cur; const n = op?.size !== undefined ? op.size | 0 : add.length; out = [...cur.slice(0, off), ...add, ...cur.slice(off + n)]; }
  else out = add;
  return out.length > max ? cur : out;
}
/** the text of a component given as JSON (a string, an object's text, or its parts) */
function textOf(t: any): string { if (typeof t === 'string') return t; if (Array.isArray(t)) return t.map(textOf).join(''); if (!t || typeof t !== 'object') return ''; return String(t.text ?? t.translate ?? '') + (Array.isArray(t.extra) ? t.extra.map(textOf).join('') : ''); }
/** FireworkExplosion from its JSON form */
function explosionOfJson(e: any): FireworkExplosion { return { shape: String(e?.shape ?? 'small_ball').replace('minecraft:', '') as FireworkExplosion['shape'], colors: [...(e?.colors ?? [])], fade: [...(e?.fade_colors ?? [])], trail: !!e?.has_trail, twinkle: !!e?.has_twinkle }; }
/** DyeColor.VALUES */
const DYE_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
export class Loot {
  /** the furnace result of an item (furnace_smelt), set once recipes are known */
  smelt: ((id: string) => string | null) | null = null;
  /** the enchantments, for fortune, silk touch, looting and enchanted loot */
  ench: Enchantments | null = null;
  constructor(private data: GameData, private blocks: Blocks, private info: StateInfo, private items: Items, private rng: Rng, private blockAt: (x: number, y: number, z: number) => number, private blockTags: Record<string, string[]>) {}
  /** ExplorationMapFunction: the map of the nearest structure of a kind (the game's maps do it) */
  explore: ((s: ItemStack, destination: string, decoration: string, zoom: number, radius: number, x: number, y: number, z: number) => ItemStack) | null = null;
  /**
   * what the game's predicates and number providers know beyond this file (weather, time, scores, storage, environment
   * attributes, the value checks): asked for any condition or number provider not worked out here
   */
  predicate: ((cond: unknown, c: LootCtx) => boolean) | null = null;
  number: ((p: unknown, c: LootCtx, int: boolean) => number) | null = null;
  /** the context being rolled, for the number providers that need it */
  private cur: LootCtx | null = null;
  /** the block entity a block's loot reads (set by the game) */
  blockEntityAt: ((x: number, y: number, z: number) => { items?: (ItemStack | null)[]; customName?: string; patterns?: { pattern: string; color: string }[]; itemName?: string; rarity?: string; bees?: unknown[]; sherds?: string[]; profile?: string; noteSound?: string; lock?: Record<string, unknown> } | null) | null = null;
  /** the loot table a block uses: its own, the one of the block it drops like, or none */
  tableOf(block: string): any | null {
    const e = this.info.extras[block];
    if (e?.noLoot) return null;
    return this.data.loot['blocks/' + (e?.loot ?? block)] ?? null;
  }
  /** Block.getDrops */
  blockDrops(c: LootCtx): ItemStack[] { return this.roll_(this.tableOf(this.blocks.name(c.state)), c); }
  /**
   * LootTable.fill (RandomizableContainer.unpackLootTable): a container's slots filled from a table with the seed it
   * got when it was placed: the items rolled, then spread over shuffled free slots, some stacks split up on the way
   */
  fill(id: string, seed: bigint, size: number, c: LootCtx): (ItemStack | null)[] {
    const r = new LegacyRandom(seed !== 0n ? seed : BigInt(Math.floor(Math.random() * 281474976710656))), keep = this.rng;
    this.rng = { nextFloat: () => r.nextFloat(), nextInt: (n: number) => r.nextIntB(n) };
    try {
      const items = this.table(id, c), slots: number[] = [];
      for (let i = 0; i < size; i++) slots.push(i);
      shuffle(slots, r);
      // shuffleAndSplitItems
      const result: ItemStack[] = [], splittable: ItemStack[] = [];
      for (const s of items) { if (s.count <= 0) continue; if (s.count > 1) splittable.push(s); else result.push(s); }
      const nextInt = (lo: number, hi: number) => (lo >= hi ? lo : r.nextIntB(hi - lo + 1) + lo);
      while (slots.length - result.length - splittable.length > 0 && splittable.length) {
        const s = splittable.splice(nextInt(0, splittable.length - 1), 1)[0], n = nextInt(1, Math.trunc(s.count / 2));
        const part = { ...s, count: n }; s.count -= n;
        if (s.count > 1 && r.nextBoolean()) splittable.push(s); else result.push(s);
        if (part.count > 1 && r.nextBoolean()) splittable.push(part); else result.push(part);
      }
      result.push(...splittable);
      shuffle(result, r);
      const out: (ItemStack | null)[] = new Array(size).fill(null);
      for (const s of result) { if (!slots.length) break; out[slots.pop()!] = s; }
      return out;
    } finally { this.rng = keep; }
  }
  /** LootTable.getRandomItems with a seed (0: any): the items of a table rolled by its own random (archaeology) */
  seeded(id: string, seed: bigint, c: LootCtx): ItemStack[] {
    const r = new LegacyRandom(seed !== 0n ? seed : BigInt(Math.floor(Math.random() * 281474976710656))), keep = this.rng;
    this.rng = { nextFloat: () => r.nextFloat(), nextInt: (n: number) => r.nextIntB(n) };
    try { return this.table(id, c); } finally { this.rng = keep; }
  }
  /** any loot table by its path (till/rooted_dirt, harvest/sweet_berry_bush, ...) */
  table(id: string, c: LootCtx): ItemStack[] { return this.roll_(this.data.loot[short(id)] ?? null, c); }
  /** whether a loot table of this id is there */
  has(id: string): boolean { return !!this.data.loot[short(id)]; }
  /** LootTable.getRandomItems of a table given as it is written (a command's inline table) */
  rollTable(table: unknown, c: LootCtx): ItemStack[] { return this.roll_(table ?? null, c); }
  /** LootItemFunction.apply for a modifier given as it is written: one, or a list applied in turn */
  modify(f: unknown, s: ItemStack, c: LootCtx): ItemStack {
    this.cur = c;
    if (Array.isArray(f)) { for (const x of f) s = this.modify(x, s, c); return s; }
    return f && typeof f === 'object' ? this.apply(f, s, c) : s;
  }
  private roll_(table: any, c: LootCtx): ItemStack[] {
    const out: ItemStack[] = [];
    if (!table) return out;
    this.cur = c;
    for (const pool of table.pools ?? []) {
      if (pool.condition && !this.test(pool.condition, c)) continue;
      const rolls = this.int(pool.rolls ?? 1); // bonus rolls scale with luck, which is 0 without the effect
      for (let i = 0; i < rolls; i++) this.roll(pool, c, out);
    }
    // LootTable.createStackSplitter: stacks larger than the item allows are split up
    const split: ItemStack[] = [];
    for (const s of out) { const max = this.items.maxStack(s.id); while (s.count > max) { split.push({ ...s, count: max }); s.count -= max; } if (s.count > 0) split.push(s); }
    return split;
  }
  private roll(pool: any, c: LootCtx, out: ItemStack[]) {
    const valid: any[] = []; let total = 0;
    const expand = (e: any): boolean => {
      if (e.condition && !this.test(e.condition, c)) return false;
      const type = short(e.type);
      if (type === 'alternatives') { for (const ch of e.children ?? []) if (expand(ch)) return true; return false; }
      if (type === 'group') { for (const ch of e.children ?? []) expand(ch); return true; }
      if (type === 'sequence') { for (const ch of e.children ?? []) if (!expand(ch)) break; return true; }
      // LootPoolSingletonContainer.getWeight: the quality moves the weight with the luck (junk down, treasure up)
      const w = Math.max(Math.floor((e.weight ?? 1) + (e.quality ?? 0) * (c.luck ?? 0)), 0);
      // TagEntry with expand: every item of the tag is an entry of its own (a creeper drops one of the music discs)
      if (type === 'tag' && e.expand) {
        const tag = String(e.items ?? e.name ?? '').replace(/^#/, ''), ids = this.data.itemTags[short(tag)] ?? [];
        if (w > 0) for (const id of ids) { valid.push({ type: 'item', name: id, weight: w, modifier: e.modifier }); total += w; }
        return ids.length > 0;
      }
      if (w > 0) { valid.push(e); total += w; }
      return true;
    };
    for (const e of pool.entries ?? []) expand(e);
    if (total === 0 || !valid.length) return;
    let pick = valid[0];
    const weight = (e: any) => Math.max(Math.floor((e.weight ?? 1) + (e.quality ?? 0) * (c.luck ?? 0)), 0);
    if (valid.length > 1) { let i = this.rng.nextInt(total); for (const e of valid) { i -= weight(e); if (i < 0) { pick = e; break; } } }
    // a nested table (sheep drop their wool through one table per colour)
    const list = (m: any): any[] => (m === undefined ? [] : Array.isArray(m) ? m : [m]);
    // (or one written out in the entry: the armour sets of a trial chamber's mobs); the entry's and the pool's functions apply to what it gives
    if (short(pick.type) === 'loot_table') {
      const v = pick.value, fns = [...list(pick.modifier), ...list(pool.modifier)];
      for (let st of this.roll_(typeof v === 'string' ? this.data.loot[short(v)] ?? null : v && typeof v === 'object' ? v : null, c)) { for (const f of fns) st = this.apply(f, st, c); if (st.count > 0) out.push(st); }
      return;
    }
    // a tag that is not expanded gives one of each of its items
    const names: string[] = short(pick.type) === 'tag' ? this.data.itemTags[short(String(pick.items ?? pick.name ?? '').replace(/^#/, ''))] ?? [] : short(pick.type) === 'item' ? [pick.name] : [];
    // DecoratedPotBlock.getDrops: the dynamic drop "sherds" is what is on a pot's sides (left, back, front, right)
    if (short(pick.type) === 'dynamic' && short(String(pick.name)) === 'sherds') {
      const sh = (c.be ?? this.blockEntityAt?.(c.x, c.y, c.z))?.sherds;
      if (sh) for (const k of [1, 0, 3, 2]) if (sh[k]) out.push({ id: sh[k], count: 1 });
      return;
    }
    for (const name of names) {
      let stack: ItemStack | null = { id: short(name), count: 1 };
      for (const f of [...list(pick.modifier), ...list(pool.modifier)]) { stack = this.apply(f, stack, c); }
      if (stack.count > 0) out.push(stack);
    }
  }
  /** a number provider read as an int */
  private int(p: any): number {
    if (typeof p === 'number') return Math.round(p);
    const t = short(p.type ?? 'constant');
    if (t === 'constant') return Math.round(p.value);
    if (t === 'uniform') { const lo = this.int(p.min), hi = this.int(p.max); return lo >= hi ? lo : lo + this.rng.nextInt(hi - lo + 1); }
    if (t === 'binomial') { const n = this.int(p.n), pr = typeof p.p === 'number' ? p.p : p.p.value; let k = 0; for (let i = 0; i < n; i++) if (this.rng.nextFloat() < pr) k++; return k; }
    return this.number && this.cur ? this.number(p, this.cur, true) : 0;
  }
  /** a number provider read as a float */
  private float(p: any): number {
    if (typeof p === 'number') return p;
    const t = short(p.type ?? 'constant');
    if (t === 'constant') return p.value;
    if (t === 'uniform') { const lo = this.float(p.min), hi = this.float(p.max); return lo + this.rng.nextFloat() * (hi - lo); }
    if (t === 'binomial') return this.int(p);
    return this.number && this.cur ? this.number(p, this.cur, false) : 0;
  }
  /** EnchantRandomlyFunction: one enchantment out of the options (that suits the item, unless it is a book) at a random level */
  private enchantRandomly(s: ItemStack, f: any): ItemStack {
    const E = this.ench!, book = s.id === 'book', check = !book && f.only_compatible !== false;
    const list = E.source(f.options).filter((id) => E.defs[id] && (!check || E.supports(id, s.id)));
    if (!list.length) return s;
    const id = list[Math.floor(this.rng.nextFloat() * list.length)], max = E.maxLevel(id), l = 1 + Math.floor(this.rng.nextFloat() * max);
    if (book || s.id === 'enchanted_book') { const b: ItemStack = { id: 'enchanted_book', count: s.count, stored: { ...(s.stored ?? {}) } }; b.stored![id] = Math.max(b.stored![id] ?? 0, l); return b; }
    E.enchant(s, id, l); return s;
  }
  private apply(f: any, s: ItemStack, c: LootCtx): ItemStack {
    if (f.condition && !this.test(f.condition, c)) return s;
    if (f.conditions && !this.test(f.conditions, c)) return s;
    switch (short(f.type ?? f.function ?? '')) {
      // FunctionReference: an item modifier of a data pack, by id; SequenceFunction: several in turn
      case 'reference': { const m = (this.data as { itemModifiers?: Record<string, unknown> }).itemModifiers?.[short(String(f.name ?? ''))]; if (m) s = this.modify(m, s, c); break; }
      case 'sequence': for (const x of f.functions ?? []) s = this.modify(x, s, c); break;
      case 'set_count': s.count = (f.add ? s.count : 0) + this.int(f.count); break;
      case 'limit_count': { const l = f.limit; if (typeof l === 'number') s.count = l; else { if (l.min !== undefined) s.count = Math.max(s.count, this.int(l.min)); if (l.max !== undefined) s.count = Math.min(s.count, this.int(l.max)); } break; }
      case 'apply_bonus': {
        // ApplyBonusCount: the level of the enchantment (fortune) on the tool
        if (!c.tool) break;
        const L = this.ench?.level(c.tool, short(f.enchantment)) ?? 0, form = short(f.formula), p = f.parameters ?? {};
        if (form === 'binomial_with_bonus_count') { for (let i = 0; i < L + (p.extra ?? 0); i++) if (this.rng.nextFloat() < p.probability) s.count++; }
        else if (form === 'uniform_bonus_count') s.count += Math.floor(this.rng.nextFloat() * ((p.bonusMultiplier ?? 1) * L + 1));
        else if (form === 'ore_drops' && L > 0) { const b = Math.max(Math.floor(this.rng.nextFloat() * (L + 2)) - 1, 0); s.count *= b + 1; }
        break;
      }
      // EnchantedCountIncreaseFunction (looting): a level's worth more per level of the attacker's enchantment
      case 'enchanted_count_increase': {
        const L = c.attacker?.(short(f.enchantment)) ?? 0; if (L <= 0) break;
        s.count += Math.round(L * this.float(f.count));
        if (f.limit) s.count = Math.min(s.count, f.limit);
        break;
      }
      // EnchantRandomlyFunction, EnchantWithLevelsFunction, SetEnchantmentsFunction
      case 'enchant_randomly': if (this.ench) s = this.enchantRandomly(s, f); break;
      case 'enchant_with_levels': if (this.ench) s = this.ench.enchantItem({ nextInt: (n: number) => Math.floor(this.rng.nextFloat() * n), nextFloat: () => this.rng.nextFloat() }, s, this.int(f.levels), this.ench.source(f.options)); break;
      case 'set_enchantments': if (this.ench) {
        const book = s.id === 'book' || s.id === 'enchanted_book';
        if (s.id === 'book') s = { id: 'enchanted_book', count: s.count };
        const m: Record<string, number> = f.add ? { ...((book ? s.stored : s.ench) ?? {}) } : {};
        for (const k in f.enchantments ?? {}) { const id = short(k), l = this.int(f.enchantments[k]); m[id] = f.add ? (m[id] ?? 0) + l : l; if (m[id] <= 0) delete m[id]; }
        if (book) s.stored = m; else s.ench = m;
        break;
      }
      case 'furnace_smelt': { const r = this.smelt?.(s.id); if (r) s.id = r; break; }
      // ApplyExplosionDecay: every item of the stack survives one time in `radius`
      case 'explosion_decay': if (c.explosionRadius !== undefined) { let n = 0; for (let i = 0; i < s.count; i++) if (this.rng.nextFloat() <= 1 / c.explosionRadius) n++; s.count = n; } break;
      // CopyComponentsFunction from the block entity: the name given in an anvil, and what a shulker box holds
      case 'set_ominous_bottle_amplifier': { s.omen = Math.max(0, Math.min(4, this.int(f.amplifier))); break; }
      // SetPotionFunction: the potion of a potion, a tipped arrow (or a plain arrow, which then flies as one)
      case 'set_potion': s.potion = short(String(f.id)); break;
      // SetStewEffectFunction: one more effect for a suspicious stew
      case 'set_stew_effect': s = applySetStewEffect(s, f, (n) => this.rng.nextInt(n), (p) => this.int(p)); break;
      // SetItemDamageFunction: worn down to a share of its durability left (or by so much more)
      case 'set_damage': {
        const max = this.items.data.get(s.id, 'max_damage') ?? 0; if (max <= 0) break;
        const base = f.add ? 1 - (s.damage ?? 0) / max : 0, frac = Math.min(Math.max(Math.fround(this.float(f.damage) + base), 0), 1), d = Math.floor(Math.fround(1 - frac) * max);
        if (d > 0) s.damage = d; else delete s.damage;
        break;
      }
      // SetNameFunction: the name the item goes by, or a custom name
      case 'set_name': {
        const n = f.name, key = typeof n === 'object' && n ? n.translate : undefined, text = typeof n === 'string' ? n : typeof n === 'object' && n ? n.text : undefined;
        if (f.target === 'item_name') { if (key) s.itemName = key; } else if (text !== undefined) s.name = String(text); else if (key) s.name = key;
        break;
      }
      // SetComponentsFunction: the components that this game keeps on a stack (the armour trims of a trial chamber's mobs)
      case 'set_components': {
        const c = f.components ?? {};
        for (const k in c) {
          const v = c[k], id = short(k);
          if (id === 'trim' && v) s.trim = { material: short(String(v.material)), pattern: short(String(v.pattern)) };
          else if (id === 'potion_contents') s.potion = short(String(typeof v === 'string' ? v : v?.potion ?? 'water'));
          else if (id === 'item_name' && v?.translate) s.itemName = v.translate;
          else if (id === 'rarity' && typeof v === 'string') s.rarity = v;
          else if (id === 'dyed_color') s.color = typeof v === 'number' ? v : v?.rgb;
          else if (id === 'damage' && typeof v === 'number') s.damage = v;
        }
        break;
      }
      // FilteredFunction: one modifier for items that match a predicate, another for the rest (no map here has an id: the
      // explorer maps that come of nothing are thrown away)
      // ExplorationMapFunction: a map of the nearest of the structures (zoom 2, fifty cells out, a mansion's mark by default)
      case 'exploration_map': if (this.explore) s = this.explore(s, String(f.destination ?? '#minecraft:on_treasure_maps'), short(String(f.decoration ?? 'mansion')), f.zoom ?? 2, f.search_radius ?? 50, c.x, c.y, c.z); break;
      case 'filtered': {
        const pred = f.item_filter ?? {}, comps = pred.predicates ?? {}, ok = (!pred.items || [].concat(pred.items).some((i: string) => short(i) === s.id)) && (!('minecraft:map_id' in comps) || s.map !== undefined);
        const m = ok ? f.on_pass : f.on_fail;
        if (m) for (const g of Array.isArray(m) ? m : [m]) { if (short(g.type ?? g.function ?? '') === 'discard') { s.count = 0; break; } s = this.apply(g, s, c); }
        break;
      }
      case 'discard': s.count = 0; break;
      // SetInstrumentFunction: one of the instruments of a tag (or the one named), at random; the item's own is not kept
      case 'set_instrument': {
        const o = String(f.options ?? ''), list = o.startsWith('#') ? this.data.instrumentTags?.[short(o.slice(1))] ?? [] : [short(o)];
        if (!list.length) break;
        const ins = list[this.rng.nextInt(list.length)];
        if (ins === this.items.data.get(s.id, 'instrument')) delete s.instrument; else s.instrument = ins;
        break;
      }
      case 'copy_components': {
        if (short(f.source ?? '') !== 'block_entity') break;
        const be = c.be ?? this.blockEntityAt?.(c.x, c.y, c.z); if (!be) break;
        const inc: string[] = (f.include ?? []).map((n: string) => short(n));
        if (inc.includes('container') && be.items?.some((i) => i)) s.container = be.items.map((i) => (i ? this.items.copy(i) : null));
        if (inc.includes('custom_name') && be.customName !== undefined) s.name = be.customName;
        // (BaseContainerBlockEntity.collectImplicitComponents: the lock, kept by a shulker box)
        if (inc.includes('lock') && be.lock !== undefined) (s.extra ??= {})['minecraft:lock'] = snbt(fromPlain(be.lock));
        if (inc.includes('banner_patterns') && be.patterns?.length) s.patterns = be.patterns.map((l) => ({ ...l }));
        if (inc.includes('item_name') && be.itemName) s.itemName = be.itemName;
        if (inc.includes('rarity') && be.rarity) s.rarity = be.rarity;
        // SkullBlockEntity.collectImplicitComponents: the owner's profile and the note block sound
        if (inc.includes('profile') && be.profile) (s.extra ??= {})['minecraft:profile'] = be.profile;
        if (inc.includes('note_block_sound') && be.noteSound) (s.extra ??= {})['minecraft:note_block_sound'] = JSON.stringify(be.noteSound);
        // BeehiveBlockEntity.collectImplicitComponents: the bees (an empty list too)
        if (inc.includes('bees') && 'bees' in be) s.bees = JSON.parse(JSON.stringify(be.bees ?? []));
        // DecoratedPotBlockEntity.collectImplicitComponents: the pot's sides (none set: the plain pot of the item's default)
        if (inc.includes('pot_decorations')) { const sh = be.sherds ?? ['', '', '', ''], d = this.items.data.get(s.id, 'pot_decorations') ?? {}, def = ['back', 'left', 'right', 'front'].map((k) => short(String(d[k]?.id ?? ''))); if (sh.join(',') !== def.join(',')) s.pot = [...sh] as [string, string, string, string]; }
        break;
      }
      // SetItemFunction: the stack becomes another item, its count and components kept
      case 'set_item': if (f.item) s = { ...s, id: short(String(f.item)) }; break;
      // SetCustomDataFunction: the tag (SNBT or an object) merged into the custom data
      case 'set_custom_data': {
        const add = typeof f.tag === 'string' ? (() => { try { const t = readTag(f.tag, 0).tag; return t.t === 'compound' ? t : null; } catch { return null; } })() : fromPlain(f.tag ?? {});
        if (!add || add.t !== 'compound') break;
        // (the item's own data kept as it is typed)
        const base = componentsTag(s)?.v.get('minecraft:custom_data');
        setComponent(s, 'custom_data', merge(base && base.t === 'compound' ? base : compound(), add as Compound));
        break;
      }
      // SetLoreFunction: lines of lore by a list operation (replace_all, replace_section, insert, append), at most 256
      case 'set_lore': this.listComponent(s, 'lore', f.lore ?? [], f, 256); break;
      // SetCustomModelDataFunction: the floats, flags, strings and colours, each by its own list operation
      case 'set_custom_model_data': {
        const cur = (this.component(s, 'custom_model_data') ?? {}) as Record<string, unknown[]>, out: Record<string, unknown> = { ...cur };
        for (const k of ['floats', 'flags', 'strings', 'colors']) {
          const op = f[k]; if (!op) continue;
          const vals = (op.values ?? []).map((v: unknown) => (k === 'floats' ? this.float(v) : k === 'colors' ? (typeof v === 'number' ? v : this.int(v)) : k === 'flags' ? !!v : String(v)));
          out[k] = listOp(Array.isArray(cur[k]) ? cur[k] : [], vals, op, Infinity);
        }
        setComponent(s, 'custom_model_data', fromPlain(out));
        break;
      }
      // ToggleTooltips: the components whose tooltip is shown or hidden (tooltip_display's hidden components)
      case 'toggle_tooltips': {
        const hidden = new Set(s.hidden ?? []);
        for (const [k, show] of Object.entries(f.toggles ?? {})) { if (show) hidden.delete(short(k)); else hidden.add(short(k)); }
        if (hidden.size) s.hidden = [...hidden]; else delete s.hidden;
        break;
      }
      // SetAttributesFunction: attribute modifiers (an amount from a provider, slots given as a list chosen among at random),
      // replacing the item's or added to them
      case 'set_attributes': {
        const cur = f.replace === false ? ((this.component(s, 'attribute_modifiers') as unknown[] | undefined) ?? []) : [];
        const add = (f.modifiers ?? []).map((m: any) => {
          const slots = Array.isArray(m.slot) ? m.slot : [m.slot ?? 'any'];
          return { type: m.attribute, id: m.id, amount: this.float(m.amount), operation: m.operation, slot: slots[this.rng.nextInt(slots.length)] };
        });
        setComponent(s, 'attribute_modifiers', fromPlain([...(Array.isArray(cur) ? cur : []), ...add]));
        break;
      }
      // SetBannerPatternFunction: the patterns, after the item's own or in their place
      case 'set_banner_pattern': {
        const add = (f.patterns ?? []).map((p: any) => ({ pattern: short(String(p.pattern)), color: String(p.color ?? 'white') }));
        s.patterns = [...(f.append ? s.patterns ?? [] : []), ...add];
        if (!s.patterns.length) delete s.patterns;
        break;
      }
      // SetBookCoverFunction: the title, author and generation of a written book
      case 'set_book_cover': {
        const b = s.book ?? { title: '', author: '', generation: 0, pages: [] };
        if (f.title !== undefined) b.title = typeof f.title === 'string' ? f.title : String(f.title?.raw ?? f.title?.text ?? '');
        if (f.author !== undefined) b.author = String(f.author); if (f.generation !== undefined) b.generation = Math.max(0, Math.min(3, f.generation | 0));
        s.book = b; break;
      }
      // SetWrittenBookPagesFunction and SetWritableBookPagesFunction: the pages by a list operation (100 at most)
      case 'set_written_book_pages': case 'set_writable_book_pages': {
        const b = s.book ?? (short(f.type ?? f.function ?? '') === 'set_written_book_pages' ? { title: '', author: '', generation: 0, pages: [] } : { pages: [] });
        const pages = (f.pages ?? []).map((p: any) => (typeof p === 'string' ? p : typeof p?.raw === 'string' ? p.raw : textOf(p?.raw ?? p)));
        b.pages = listOp(b.pages ?? [], pages, f, 100) as string[]; s.book = b; break;
      }
      // SetFireworksFunction: the explosions by a list operation, and the flight duration
      case 'set_fireworks': {
        const fw = s.fireworks ?? { flight: 0, explosions: [] };
        if (f.explosions) fw.explosions = listOp(fw.explosions, (f.explosions.values ?? []).map(explosionOfJson), f.explosions, 256) as typeof fw.explosions;
        if (f.flight_duration !== undefined) fw.flight = f.flight_duration | 0;
        s.fireworks = fw; break;
      }
      // SetFireworkExplosionFunction: what is given of the explosion over the item's own
      case 'set_firework_explosion': {
        const e: FireworkExplosion = s.explosion ? { ...s.explosion } : { shape: 'small_ball', colors: [], fade: [], trail: false, twinkle: false };
        if (f.shape) e.shape = short(String(f.shape)) as FireworkExplosion['shape']; if (f.colors) e.colors = [...f.colors]; if (f.fade_colors) e.fade = [...f.fade_colors];
        if (f.trail !== undefined) e.trail = !!f.trail; if (f.twinkle !== undefined) e.twinkle = !!f.twinkle;
        s.explosion = e; break;
      }
      // SetContainerContents: the entries rolled into a container component (container, bundle_contents, charged_projectiles)
      case 'set_contents': {
        const items: ItemStack[] = []; const pool = { entries: f.entries ?? [], rolls: 1 };
        for (const e of pool.entries) this.roll({ entries: [e], rolls: 1 }, c, items);
        const kind = short(String(f.component ?? 'container'));
        if (kind === 'container') { const slots: (ItemStack | null)[] = new Array(27).fill(null); items.slice(0, 27).forEach((it, i) => { slots[i] = it; }); s.container = slots; }
        else if (kind === 'bundle_contents') s.bundle = items; else if (kind === 'charged_projectiles') s.charged = items;
        break;
      }
      // SetContainerLootTable: the loot table (and seed) the container will be filled from when it is placed and opened
      case 'set_loot_table': setComponent(s, 'container_loot', fromPlain(f.seed ? { loot_table: f.name, seed: f.seed } : { loot_table: f.name })); break;
      // ModifyContainerContents: a modifier applied to each item of a container component
      case 'modify_contents': {
        const kind = short(String(f.component ?? 'container')), m = (x: ItemStack | null) => (x ? this.modify(f.modifier, { ...x }, c) : x);
        if (kind === 'container' && s.container) s.container = s.container.map(m).map((x) => (x && x.count > 0 ? x : null));
        else if (kind === 'bundle_contents' && s.bundle) s.bundle = s.bundle.map((x) => m(x)!).filter((x) => x && x.count > 0);
        else if (kind === 'charged_projectiles' && s.charged) s.charged = s.charged.map((x) => m(x)!).filter((x) => x && x.count > 0);
        break;
      }
      // FillPlayerHead: the profile of a player of the context (this one, the killer, the direct killer) on a player head
      case 'fill_player_head': {
        if (s.id !== 'player_head') break;
        const who = String(f.entity ?? 'this'), name = who === 'this' ? (c.holder && !c.mob ? c.holder : null) : c.killerIsPlayer ? c.killerName ?? null : null;
        if (name) setComponent(s, 'profile', fromPlain({ name }));
        break;
      }
      // CopyNameFunction: the custom name of the block entity, the entity or its killer
      case 'copy_name': {
        const src = String(f.source ?? 'block_entity'), n = src === 'block_entity' ? (c.be ?? this.blockEntityAt?.(c.x, c.y, c.z))?.customName : src === 'this' ? c.name : c.killerName;
        if (n !== undefined) s.name = n;
        break;
      }
      // SetRandomDyesFunction: so many of the sixteen dye colours at random mixed into the item's colour (DyedItemColor.applyDyes,
      // which leaves one item)
      case 'set_random_dyes': {
        const n = this.int(f.number_of_dyes ?? 1); if (n <= 0) break;
        const dyes: string[] = []; for (let i = 0; i < n; i++) dyes.push(DYE_COLORS[this.rng.nextInt(16)]);
        s = { ...s, count: 1, color: applyDyes(s.color, dyes) };
        break;
      }
      // SetRandomPotionFunction: one of the potions of a list or tag
      case 'set_random_potion': {
        const o = f.options, list = typeof o === 'string' && o.startsWith('#') ? (this.data as { potionTags?: Record<string, string[]> }).potionTags?.[short(o.slice(1))] ?? [] : Array.isArray(o) ? o : o ? [o] : [];
        if (list.length) s.potion = short(String(list[this.rng.nextInt(list.length)]));
        break;
      }
      // CopyBlockState: the block's properties go on the item (a hive's honey level)
      case 'copy_state': {
        const props: string[] = f.properties ?? [], out: Record<string, string> = { ...(s.blockState ?? {}) };
        for (const pr of props) { const v = this.blocks.get(c.state, pr); if (v !== undefined) out[pr] = v; }
        if (Object.keys(out).length) s.blockState = out;
        break;
      }
      // enchanted_count_increase adds nothing without looting; explosion_decay only matters in explosions;
      // copy_state needs item components
    }
    return s;
  }
  /** a component of the stack as a plain value (its own field or its SNBT), undefined without it */
  private component(s: ItemStack, id: string): unknown { const t = componentsTag(s)?.v.get('minecraft:' + id); return t ? plain(t) : undefined; }
  /** a list component changed by a list operation */
  private listComponent(s: ItemStack, id: string, values: unknown[], op: any, max: number) {
    const cur = this.component(s, id); setComponent(s, id, fromPlain(listOp(Array.isArray(cur) ? cur : [], values, op, max)));
  }
  private stateMatches(state: number, pred: any): boolean {
    if (pred.blocks !== undefined) {
      const name = this.blocks.name(state), list: string[] = Array.isArray(pred.blocks) ? pred.blocks : [pred.blocks];
      if (!list.some((b) => (b.startsWith('#') ? (this.blockTags['minecraft:' + short(b.slice(1))] ?? []).some((n) => short(n) === name) : short(b) === name))) return false;
    }
    if (pred.state) for (const k in pred.state) { const want = pred.state[k], have = this.blocks.get(state, k); if (have === undefined) return false; if (typeof want === 'object') { if (want.min !== undefined && +have < +want.min) return false; if (want.max !== undefined && +have > +want.max) return false; } else if (String(want) !== have) return false; }
    return true;
  }
  test(cond: any, c: LootCtx): boolean {
    if (typeof cond === 'string') { const p = this.data.predicates[short(cond)]; return p ? this.test(p, c) : false; }
    if (Array.isArray(cond)) return cond.every((x) => this.test(x, c));
    switch (short(cond.type ?? cond.condition ?? '')) {
      case 'survives_explosion': return c.explosionRadius === undefined || this.rng.nextFloat() <= 1 / c.explosionRadius;
      case 'match_block': return this.stateMatches(c.state, cond);
      case 'any_of': return (cond.terms ?? []).some((t: any) => this.test(t, c));
      case 'all_of': return (cond.terms ?? []).every((t: any) => this.test(t, c));
      case 'inverted': return !this.test(cond.term, c);
      case 'random_chance': return this.rng.nextFloat() < this.float(cond.chance);
      case 'table_bonus': { const L = this.ench?.level(c.tool, short(cond.enchantment)) ?? 0; return this.rng.nextFloat() < cond.chances[Math.min(L, cond.chances.length - 1)]; }
      case 'match_tool': {
        const p = cond.predicate ?? {};
        if (!c.tool) return false;
        if (p.items !== undefined && !this.items.matches(c.tool.id, p.items)) return false;
        // the enchantments the tool must have, at a level in range
        for (const e of p.predicates?.['minecraft:enchantments'] ?? []) {
          const ids = e.enchantments === undefined ? Object.keys(c.tool.ench ?? {}) : (Array.isArray(e.enchantments) ? e.enchantments : [e.enchantments]).flatMap((x: string) => (x.startsWith('#') ? this.ench?.source(x) ?? [] : [short(x)]));
          const lv = ids.map((id: string) => this.ench?.level(c.tool, id) ?? 0), lo = e.levels?.min ?? (typeof e.levels === 'number' ? e.levels : 1), hi = e.levels?.max ?? (typeof e.levels === 'number' ? e.levels : 255);
          if (!lv.some((l: number) => l > 0 && l >= lo && l <= hi)) return false;
        }
        return true;
      }
      case 'location_check': {
        const b = cond.predicate?.block; if (!b) return true;
        return this.stateMatches(this.blockAt(c.x + (cond.offsetX ?? 0), c.y + (cond.offsetY ?? 0), c.z + (cond.offsetZ ?? 0)), b);
      }
      case 'entity_properties': {
        // FishingHookPredicate: the bobber of the catch, in open water or not
        if (c.hook && (cond.entity ?? 'this') === 'this') {
          for (const k in cond.predicate ?? {}) { const v = cond.predicate[k]; if (short(k) === 'type_specific/fishing_hook') { if (v.in_open_water !== undefined && v.in_open_water !== c.hook.openWater) return false; } else return false; }
          return true;
        }
        if (!c.mob) return c.entity;
        const p = cond.predicate ?? {}, who = cond.entity ?? 'this';
        // an entity type or a tag of them
        const isType = (spec: unknown, type: string): boolean => (Array.isArray(spec) ? spec : [spec]).some((e) => { const id = String(e); return id.startsWith('#') ? !!this.data.entityTags?.[short(id.slice(1))]?.includes(type) : short(id) === type; });
        if (who !== 'this') {
          // what killed it (the skeleton behind the arrow counts as the attacker)
          const killer = who === 'attacking_player' ? (c.byPlayer ? 'player' : null) : c.killer ?? null;
          if (!killer) return false;
          for (const k in p) { if (short(k) === 'entity_type') { if (!isType(p[k], killer)) return false; } else return false; }
          return true;
        }
        // every part of the predicate has to hold; one this port knows nothing about (a mount, worn equipment) does not
        for (const k in p) {
          const v = p[k], name = short(k);
          if (name === 'flags') { if (v.is_on_fire !== undefined && v.is_on_fire !== c.mob.onFire) return false; if (v.is_baby !== undefined && v.is_baby !== c.mob.baby) return false; }
          else if (name === 'components') { for (const q in v) if (c.mob.components[short(q)] !== short(String(v[q]))) return false; }
          else if (name === 'type_specific/cube_mob') { const sz = v.size; if (typeof sz === 'number' ? c.mob.size !== sz : sz && ((sz.min !== undefined && (c.mob.size ?? 1) < sz.min) || (sz.max !== undefined && (c.mob.size ?? 1) > sz.max))) return false; }
          // RaiderPredicate: a captain (a patrol leader wearing the ominous banner), one in a raid
          else if (name === 'type_specific/raider') { if ((v.is_captain !== undefined && v.is_captain !== !!c.mob.captain) || (v.has_raid !== undefined && v.has_raid !== !!c.mob.inRaid)) return false; }
          else if (name.startsWith('type_specific')) { if (v.sheared === undefined || v.sheared !== !!c.mob.sheared) return false; }
          else if (name === 'entity_type') { if (!c.mob.type || !isType(v, c.mob.type)) return false; }
          else return false;
        }
        return true;
      }
      case 'killed_by_player': return !!c.byPlayer;
      // DamageSourcePredicate: the tags of the damage that killed (is_lightning for a turtle's bowl); anything else it asks is not known here
      case 'damage_source_properties': {
        const p = cond.predicate ?? {}; if (!c.damageType) return false;
        for (const k in p) {
          if (k === 'tags') {
            for (const t of p.tags as { id: string; expected: boolean }[]) { const has = !!this.data.damageTags?.[short(t.id.replace(/^#/, ''))]?.includes(c.damageType); if (has !== t.expected) return false; }
          } else if (k === 'source_entity') {
            // the entity behind the blow: its type and data components (a frog of a colour)
            const e = p[k], killer = c.killer; if (!killer) return false;
            for (const q in e) {
              const n = short(q), v = e[q];
              if (n === 'entity_type') { const ids = Array.isArray(v) ? v : [v]; if (!ids.some((id: string) => (String(id).startsWith('#') ? !!this.data.entityTags?.[short(String(id).slice(1))]?.includes(killer) : short(String(id)) === killer))) return false; }
              else if (n === 'components') { for (const cc in v) if (c.killerComponents?.[short(cc)] !== short(String(v[cc]))) return false; }
              else return false;
            }
          } else return false;
        }
        return true;
      }
      case 'random_chance_with_enchanted_bonus': { const L = c.attacker?.(short(cond.enchantment)) ?? 0; return this.rng.nextFloat() < (L > 0 && this.ench ? this.ench.value(cond.enchanted_chance, L) : cond.unenchanted_chance ?? 0); }
      // the rest (entity_scores, weather_check, time_check, int_value_check, float_value_check, environment_attribute_check,
      // enchantment_active_check) as the game's predicates have them
      default: return this.predicate ? this.predicate(cond, c) : false;
    }
    return false;
  }
}
