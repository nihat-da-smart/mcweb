// Block loot tables (LootTable, LootPool, the entries, conditions and functions that block tables use).
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';
import type { GameData, Items, ItemStack } from './items';

export interface Rng { nextFloat(): number; nextInt(n: number): number; }
export interface LootCtx {
  state: number; x: number; y: number; z: number; tool: ItemStack | null; /** a player or mob broke the block */ entity: boolean;
  /** entity loot tables: the mob the table is rolled for and whether a player killed it */
  mob?: { onFire: boolean; baby: boolean; sheared?: boolean; components: Record<string, string> }; byPlayer?: boolean;
  /** set when an explosion broke the block: drops survive one time in `radius` */
  explosionRadius?: number;
}
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);

export class Loot {
  /** the furnace result of an item (furnace_smelt), set once recipes are known */
  smelt: ((id: string) => string | null) | null = null;
  constructor(private data: GameData, private blocks: Blocks, private info: StateInfo, private items: Items, private rng: Rng, private blockAt: (x: number, y: number, z: number) => number, private blockTags: Record<string, string[]>) {}
  /** the loot table a block uses: its own, the one of the block it drops like, or none */
  tableOf(block: string): any | null {
    const e = this.info.extras[block];
    if (e?.noLoot) return null;
    return this.data.loot['blocks/' + (e?.loot ?? block)] ?? null;
  }
  /** Block.getDrops */
  blockDrops(c: LootCtx): ItemStack[] { return this.roll_(this.tableOf(this.blocks.name(c.state)), c); }
  /** any loot table by its path (till/rooted_dirt, harvest/sweet_berry_bush, ...) */
  table(id: string, c: LootCtx): ItemStack[] { return this.roll_(this.data.loot[short(id)] ?? null, c); }
  private roll_(table: any, c: LootCtx): ItemStack[] {
    const out: ItemStack[] = [];
    if (!table) return out;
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
      const w = e.weight ?? 1; if (w > 0) { valid.push(e); total += w; }
      return true;
    };
    for (const e of pool.entries ?? []) expand(e);
    if (total === 0 || !valid.length) return;
    let pick = valid[0];
    if (valid.length > 1) { let i = this.rng.nextInt(total); for (const e of valid) { i -= e.weight ?? 1; if (i < 0) { pick = e; break; } } }
    // a nested table (sheep drop their wool through one table per colour)
    if (short(pick.type) === 'loot_table') { if (typeof pick.value === 'string') out.push(...this.roll_(this.data.loot[short(pick.value)] ?? null, c)); return; }
    if (short(pick.type) !== 'item') return; // dynamic contents (shulker boxes, sherds) need block entities
    let stack: ItemStack | null = { id: short(pick.name), count: 1 };
    const list = (m: any): any[] => (m === undefined ? [] : Array.isArray(m) ? m : [m]);
    for (const f of [...list(pick.modifier), ...list(pool.modifier)]) { stack = this.apply(f, stack, c); }
    if (stack.count > 0) out.push(stack);
  }
  /** a number provider read as an int */
  private int(p: any): number {
    if (typeof p === 'number') return Math.round(p);
    const t = short(p.type ?? 'constant');
    if (t === 'constant') return Math.round(p.value);
    if (t === 'uniform') { const lo = this.int(p.min), hi = this.int(p.max); return lo >= hi ? lo : lo + this.rng.nextInt(hi - lo + 1); }
    if (t === 'binomial') { const n = this.int(p.n), pr = typeof p.p === 'number' ? p.p : p.p.value; let k = 0; for (let i = 0; i < n; i++) if (this.rng.nextFloat() < pr) k++; return k; }
    return 0;
  }
  private apply(f: any, s: ItemStack, c: LootCtx): ItemStack {
    if (f.condition && !this.test(f.condition, c)) return s;
    switch (short(f.type)) {
      case 'set_count': s.count = (f.add ? s.count : 0) + this.int(f.count); break;
      case 'limit_count': { const l = f.limit; if (typeof l === 'number') s.count = l; else { if (l.min !== undefined) s.count = Math.max(s.count, this.int(l.min)); if (l.max !== undefined) s.count = Math.min(s.count, this.int(l.max)); } break; }
      case 'apply_bonus': {
        // enchantment level 0 (no enchantments yet): ore drops and uniform bonuses stay as they are, the binomial formula still rolls its extra rounds
        if (!c.tool) break;
        if (short(f.formula) === 'binomial_with_bonus_count') { const p = f.parameters ?? {}; for (let i = 0; i < (p.extra ?? 0); i++) if (this.rng.nextFloat() < p.probability) s.count++; }
        break;
      }
      case 'furnace_smelt': { const r = this.smelt?.(s.id); if (r) s.id = r; break; }
      // ApplyExplosionDecay: every item of the stack survives one time in `radius`
      case 'explosion_decay': if (c.explosionRadius !== undefined) { let n = 0; for (let i = 0; i < s.count; i++) if (this.rng.nextFloat() <= 1 / c.explosionRadius) n++; s.count = n; } break;
      // enchanted_count_increase adds nothing without looting; explosion_decay only matters in explosions;
      // copy_components and copy_state need block entities and item components
    }
    return s;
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
      case 'random_chance': return this.rng.nextFloat() < (typeof cond.chance === 'number' ? cond.chance : cond.chance.value);
      case 'table_bonus': return this.rng.nextFloat() < cond.chances[0]; // enchantment level 0
      case 'match_tool': {
        const p = cond.predicate ?? {};
        if (!c.tool) return false;
        if (p.items !== undefined && !this.items.matches(c.tool.id, p.items)) return false;
        if (p.predicates?.['minecraft:enchantments']) return false; // no enchanted tools yet
        return true;
      }
      case 'location_check': {
        const b = cond.predicate?.block; if (!b) return true;
        return this.stateMatches(this.blockAt(c.x + (cond.offsetX ?? 0), c.y + (cond.offsetY ?? 0), c.z + (cond.offsetZ ?? 0)), b);
      }
      case 'entity_properties': {
        if (!c.mob) return c.entity;
        const p = cond.predicate ?? {}, fl = p['minecraft:flags'] ?? p.flags;
        if (fl) { if (fl.is_on_fire !== undefined && fl.is_on_fire !== c.mob.onFire) return false; if (fl.is_baby !== undefined && fl.is_baby !== c.mob.baby) return false; }
        const comps = p['minecraft:components'] ?? p.components;
        if (comps) for (const k in comps) if (c.mob.components[short(k)] !== short(String(comps[k]))) return false;
        for (const k in p) if (k.includes('type_specific')) { const ts = p[k]; if (ts.sheared !== undefined && ts.sheared !== !!c.mob.sheared) return false; }
        if (p['minecraft:equipment'] ?? p.equipment) return false;
        return true;
      }
      case 'killed_by_player': return !!c.byPlayer;
      case 'random_chance_with_enchanted_bonus': return this.rng.nextFloat() < (cond.unenchanted_chance ?? 0);
    }
    return false;
  }
}
