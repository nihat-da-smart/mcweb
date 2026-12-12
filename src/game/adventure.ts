// AdventureModePredicate: the can_break and can_place_on components of an item, which let a player in adventure mode break
// the blocks it names, or use the item on them (put blocks on them, empty buckets into them), and their tooltip lines.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import { readTag, readCompound, plain, compareNbt } from './cmd/tag';
import { blockEntityData } from './cmd/bedata';

type Key = 'can_break' | 'can_place_on';
const cache = new WeakMap<ItemStack, Map<string, { raw: string; list: any[] | null }>>();
const short = (id: string) => id.replace(/^minecraft:/, '');
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

/** the component's block predicates (one, or a list of them), or null without it */
function predicates(st: ItemStack, key: Key): any[] | null {
  const raw = st.extra?.['minecraft:' + key]; if (!raw) return null;
  let m = cache.get(st); if (!m) cache.set(st, (m = new Map()));
  const c = m.get(key); if (c && c.raw === raw) return c.list;
  let list: any[] | null = null;
  try { const v = plain(readTag(raw, 0).tag); list = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : null; } catch { list = null; }
  m.set(key, { raw, list });
  return list;
}
/** the block ids of a predicate's blocks (an id, a #tag or a list of ids), or null for any block */
function blocksOf(g: Game, p: any): string[] | null {
  if (p.blocks === undefined) return null;
  return ids(p.blocks).flatMap((x) => (x.startsWith('#') ? (g.worldgen.blockTags?.[x.includes(':') ? x.slice(1) : 'minecraft:' + x.slice(1)] ?? []).map(short) : [short(x)]));
}
/** BlockPredicate.matches: the kind of block, its properties (a value or a range), and its block entity's data */
function matches(g: Game, p: any, x: number, y: number, z: number): boolean {
  const b = g.blocks, s = g.world.getState(x, y, z), name = b.name(s);
  const list = blocksOf(g, p); if (list && !list.includes(name)) return false;
  if (p.state && typeof p.state === 'object') for (const k of Object.keys(p.state)) {
    const want = p.state[k], have = b.get(s, k); if (have === undefined) return false;
    const num = (v: string) => (/^-?\d+$/.test(v) ? +v : v);
    if (want && typeof want === 'object') { if (want.min !== undefined && num(have) < num(String(want.min))) return false; if (want.max !== undefined && num(have) > num(String(want.max))) return false; }
    else if (String(want) !== have) return false;
  }
  if (p.nbt !== undefined) {
    const be = g.survival.blockEntities.get(x, y, z); if (!be) return false;
    try { if (!compareNbt(readCompound(String(p.nbt), 0).tag, blockEntityData(g, be), true)) return false; } catch { return false; }
  }
  return true;
}
/** ItemStack.canBreakBlockInAdventureMode and canPlaceOnBlockInAdventureMode */
export function adventureAllows(g: Game, st: ItemStack | null | undefined, key: Key, x: number, y: number, z: number): boolean {
  const list = st ? predicates(st, key) : null;
  return !!list && list.some((p) => p && typeof p === 'object' && matches(g, p, x, y, z));
}
/** AdventureModePredicate.addToTooltip under its header: the blocks it names, once each (or "Unknown" where one names none) */
export function adventureTooltip(g: Game, st: ItemStack, out: string[]) {
  for (const [key, header] of [['can_break', 'item.canBreak'], ['can_place_on', 'item.canPlace']] as [Key, string][]) {
    const list = predicates(st, key); if (!list || st.hidden?.includes(key)) continue;
    out.push('', '§7' + g.uiAssets.tr(header));
    if (list.some((p) => !p || blocksOf(g, p) === null)) { out.push('§7' + g.uiAssets.tr('item.canUse.unknown')); continue; }
    for (const id of [...new Set(list.flatMap((p) => blocksOf(g, p) ?? []))]) out.push('§8' + g.uiAssets.tr('block.minecraft.' + id));
  }
}
