// Villager trades (VillagerTrade, TradeSet, MerchantOffer): the offers a villager draws from the data at each level,
// with the item modifiers of a trade (enchantments, dyes, potions) and the prices as demand and reputation move them.
import type { Items, ItemStack } from './items';
import type { Enchantments } from './enchant';
import { applySetStewEffect } from './stew';

export interface Rnd { nextInt(n: number): number; nextFloat(): number }
/** MerchantOffer */
export interface Offer {
  /** the base cost, the second cost, the result */
  a: ItemStack; b: ItemStack | null; result: ItemStack;
  uses: number; maxUses: number; xp: number; mult: number; demand: number; special: number;
}
export interface TradeData { villagerTrades?: Record<string, any>; tradeSets?: Record<string, any>; tradeTags?: Record<string, string[]>; itemTags: Record<string, string[]> }
const short = (id: string) => String(id).replace(/^minecraft:/, '');

/** MerchantOffer.getModifiedCostCount: demand raises the price, special prices (reputation, hero of the village) lower it */
export function costA(o: Offer, items: Items): number {
  const base = o.a.count, demandDiff = Math.max(0, Math.floor(base * o.demand * o.mult));
  return Math.min(Math.max(base + demandDiff + o.special, 1), items.maxStack(o.a.id));
}
/** MerchantOffer.satisfiedBy */
export function satisfiedBy(o: Offer, a: ItemStack | null, b: ItemStack | null, items: Items): boolean {
  if (!a || a.id !== o.a.id || a.count < costA(o, items) || (o.a.potion !== undefined && a.potion !== o.a.potion)) return false;
  return !o.b ? !b : !!b && b.id === o.b.id && b.count >= o.b.count;
}

export class Trading {
  constructor(private data: TradeData, private items: Items, private ench: Enchantments) {}
  /** ExplorationMapFunction for a cartographer's maps (the game's maps do it), and where the merchant stands (the loot origin) */
  explore: ((s: ItemStack, destination: string, decoration: string, zoom: number, radius: number, x: number, y: number, z: number) => ItemStack) | null = null;
  origin: [number, number, number] = [0, 0, 0];
  /** ContextIntProvider (numbers, uniform, binomial, sums) */
  private int(p: any, r: Rnd): number {
    if (p === undefined || p === null) return 0;
    if (typeof p === 'number') return Math.floor(p);
    const t = short(p.type ?? 'constant');
    if (t === 'constant') return Math.floor(p.value);
    if (t === 'uniform') { const lo = this.int(p.min ?? p.min_inclusive, r), hi = this.int(p.max ?? p.max_inclusive, r); return lo >= hi ? lo : lo + r.nextInt(hi - lo + 1); }
    if (t === 'binomial') { const n = this.int(p.n, r), pr = typeof p.p === 'number' ? p.p : p.p?.value ?? 0; let k = 0; for (let i = 0; i < n; i++) if (r.nextFloat() < pr) k++; return k; }
    if (t === 'add' || t === 'sum') { let s = 0; for (const q of p.inputs ?? p.summands ?? []) s += this.int(q, r); return s; }
    return 0;
  }
  private float(p: any, r: Rnd): number { if (typeof p === 'number') return Math.fround(p); if (p && short(p.type ?? '') === 'uniform') return Math.fround(p.min + r.nextFloat() * (p.max - p.min)); return Math.fround(p?.value ?? 0); }
  private idsOf(def: any, tags: Record<string, string[]>): string[] {
    if (def === undefined) return [];
    if (typeof def === 'string') return def.startsWith('#') ? (tags[short(def.slice(1))] ?? []).map(short) : [short(def)];
    return (def as string[]).map(short);
  }
  /** a villager's trades from one trade set, without duplicates (AbstractVillager.addOffersFromTradeSet) */
  addFromSet(offers: Offer[], setId: string, villagerType: string, r: Rnd) {
    const set = this.data.tradeSets?.[setId]; if (!set) return;
    const ids = this.idsOf(set.trades, this.data.tradeTags ?? {}), n = this.int(set.amount, r);
    if (set.allow_duplicates) {
      // addOffersFromItemListings: a trade that does not fit is taken off the list, the others may come up again
      const list = ids.slice(); let found = 0;
      while (found < n && list.length) { const i = r.nextInt(list.length), o = this.offer(list[i], villagerType, r); if (!o) list.splice(i, 1); else { offers.push(o); found++; } }
      return;
    }
    const left = ids.slice(); let found = 0;
    while (found < n && left.length) { const o = this.offer(left.splice(r.nextInt(left.length), 1)[0], villagerType, r); if (o) { offers.push(o); found++; } }
  }
  /** VillagerTrade.getOffer: null when the merchant does not fit or a modifier throws the item away */
  offer(id: string, villagerType: string, r: Rnd): Offer | null {
    const t = this.data.villagerTrades?.[id]; if (!t) return null;
    if (t.merchant_predicate && !this.merchantFits(t.merchant_predicate, villagerType)) return null;
    let result: ItemStack | null = this.stack(t.gives);
    let extra = 0;
    const mods = t.given_item_modifier === undefined ? [] : Array.isArray(t.given_item_modifier) ? t.given_item_modifier : [t.given_item_modifier];
    const ctx = { additional: 0 };
    for (const f of mods) { if (!result) break; result = this.apply(f, result, r, ctx); }
    if (!result || result.count <= 0) return null;
    extra += ctx.additional;
    // double_trade_price_enchantments: treasure on a book costs twice the extra
    if (t.double_trade_price_enchantments && result.stored) {
      const set = this.idsOf(t.double_trade_price_enchantments, this.ench.tags);
      if (Object.keys(result.stored).some((e) => set.includes(e))) extra *= 2;
    }
    const want = this.cost(t.wants, r, extra); if (want.count < 1) return null;
    const add = t.additional_wants ? this.cost(t.additional_wants, r, 0) : null; if (add && add.count < 1) return null;
    return { a: want, b: add, result, uses: 0, maxUses: Math.max(this.int(t.max_uses ?? 4, r), 1), xp: Math.max(this.int(t.xp ?? 1, r), 0), mult: Math.max(this.float(t.reputation_discount ?? 0, r), 0), demand: 0, special: 0 };
  }
  /** TradeCost.toItemCost */
  private cost(c: any, r: Rnd, extra: number): ItemStack {
    const id = short(c.id), n = Math.min(Math.max(this.int(c.count ?? 1, r) + extra, 0), this.items.maxStack(id));
    // ItemCost components: the potion a bottle must hold (the wandering trader buys water bottles)
    const pc = c.components?.['minecraft:potion_contents'];
    return pc ? { id, count: n, potion: short(typeof pc === 'string' ? pc : pc.potion ?? 'water') } : { id, count: n };
  }
  private stack(g: any): ItemStack {
    const s: ItemStack = { id: short(g.id), count: g.count ?? 1 };
    const pc = g.components?.['minecraft:potion_contents']; if (pc) s.potion = short(typeof pc === 'string' ? pc : pc.potion ?? 'water');
    return s;
  }
  /** the villager type a trade asks for (entity_properties with minecraft:villager/variant) */
  private merchantFits(c: any, villagerType: string): boolean {
    const list = c?.predicate?.['minecraft:predicates']?.['minecraft:villager/variant'];
    if (list === undefined) return true;
    return this.idsOf(list, {}).includes(villagerType);
  }
  /** the item modifiers trades use (LootItemFunction) */
  private apply(f: any, s: ItemStack, r: Rnd, ctx: { additional: number }): ItemStack | null {
    const type = short(f.type ?? f.function);
    switch (type) {
      case 'discard': return null;
      case 'filtered': {
        const ok = this.filter(f.item_filter ?? {}, s);
        const next = ok ? f.on_pass : f.on_fail;
        return next ? this.apply(next, s, r, ctx) : s;
      }
      case 'enchant_with_levels': {
        const levels = this.int(f.levels, r), out = this.ench.enchantItem({ nextInt: (n: number) => r.nextInt(n), nextFloat: () => r.nextFloat() } as any, s, levels, this.ench.source(f.options));
        if (f.include_additional_cost_component && levels > 0) ctx.additional = levels;
        return out;
      }
      case 'enchant_randomly': {
        const book = s.id === 'book', options = this.idsOf(f.options, this.ench.tags).filter((e) => book || !f.only_compatible || this.ench.supports(e, s.id));
        if (!options.length) return s;
        const e = options[r.nextInt(options.length)], min = 1, max = this.ench.maxLevel(e), level = min >= max ? min : min + r.nextInt(max - min + 1);
        const out: ItemStack = book ? { id: 'enchanted_book', count: s.count } : { ...s };
        if (out.id === 'enchanted_book') out.stored = { ...(out.stored ?? {}), [e]: level }; else out.ench = { ...(out.ench ?? {}), [e]: level };
        if (f.include_additional_cost_component) ctx.additional = 2 + r.nextInt(5 + level * 10) + 3 * level;
        return out;
      }
      case 'set_random_dyes': {
        // SetRandomDyesFunction: the mix of a few random dyes
        const n = this.int(f.number_of_dyes, r), dyes = this.data.itemTags['dyes'] ?? [];
        if (!dyes.length || n <= 0) return s;
        const picked: string[] = []; for (let i = 0; i < n; i++) picked.push(dyes[r.nextInt(dyes.length)]);
        return { ...s, color: mixDyes(picked) };
      }
      case 'set_potion': return { ...s, potion: short(f.id) };
      case 'set_stew_effect': return applySetStewEffect(s, f, (n) => r.nextInt(n), (p) => this.int(p, r));
      case 'exploration_map': return this.explore ? this.explore({ ...s }, String(f.destination ?? '#minecraft:on_treasure_maps'), short(String(f.decoration ?? 'mansion')), f.zoom ?? 2, f.search_radius ?? 50, this.origin[0], this.origin[1], this.origin[2]) : s;
      case 'set_random_potion': { const opts = this.idsOf(f.options, this.data.itemTags); return opts.length ? { ...s, potion: opts[r.nextInt(opts.length)] } : s; }
      default: return s;
    }
  }
  /** an item predicate of a filter: items and the component sub-predicates trades use */
  private filter(p: any, s: ItemStack): boolean {
    if (p.items !== undefined && !this.idsOf(p.items, this.data.itemTags).includes(s.id)) return false;
    const pr = p.predicates ?? {};
    if (pr['minecraft:enchantments'] && !(s.ench && Object.keys(s.ench).length)) return false;
    if (pr['minecraft:stored_enchantments'] && !(s.stored && Object.keys(s.stored).length)) return false;
    if (pr['minecraft:dyed_color'] && s.color === undefined) return false;
    if (pr['minecraft:map_id'] && (s as any).map === undefined) return false;
    return true;
  }
}

/** DyedItemColor.applyDyes on an undyed item: the average of the dye colours */
const DYE_RGB: Record<string, number> = {
  white_dye: 0xf9fffe, orange_dye: 0xf9801d, magenta_dye: 0xc74ebd, light_blue_dye: 0x3ab3da, yellow_dye: 0xfed83d, lime_dye: 0x80c71f, pink_dye: 0xf38baa, gray_dye: 0x474f52,
  light_gray_dye: 0x9d9d97, cyan_dye: 0x169c9c, purple_dye: 0x8932b8, blue_dye: 0x3c44aa, brown_dye: 0x835432, green_dye: 0x5e7c16, red_dye: 0xb02e26, black_dye: 0x1d1d21,
};
function mixDyes(dyes: string[]): number {
  let r = 0, g = 0, b = 0, max = 0;
  for (const d of dyes) { const c = DYE_RGB[short(d)] ?? 0xffffff, cr = (c >> 16) & 255, cg = (c >> 8) & 255, cb = c & 255; max += Math.max(cr, cg, cb); r += cr; g += cg; b += cb; }
  const n = dyes.length; let ar = r / n, ag = g / n, ab = b / n;
  const avgMax = max / n, curMax = Math.max(ar, ag, ab);
  ar = (ar * avgMax) / curMax; ag = (ag * avgMax) / curMax; ab = (ab * avgMax) / curMax;
  return (Math.trunc(ar) << 16) | (Math.trunc(ag) << 8) | Math.trunc(ab);
}
