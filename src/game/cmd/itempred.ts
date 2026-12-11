// ItemPredicateArgument's test (execute if items, /clear): the item, one of a tag's or any, then the tests in brackets,
// each list of alternatives holding when one of them does: a component there, a component equal to a value, a component
// predicate (custom_data, damage, enchantments, ...), the count, or the opposite of any of those.
import type { Game } from '../../engine/game';
import type { ItemStack } from '../items';
import type { ItemPredArg, ItemTest } from '../brigadier';
import { componentsTag } from './itemnbt';
import { equals, compareNbt, plain, readCompound, isNumeric, intValue, type Tag, type Compound } from './tag';

export function itemPredicateTest(g: Game, p: ItemPredArg, st: ItemStack | null): boolean {
  if (!st || st.count <= 0) return false;
  if (!p.any) { const id = (p.id ?? '').replace(/^minecraft:/, ''); if (p.tag ? !g.survival.items.inTag(st.id, id) : id !== st.id) return false; }
  if (!p.tests?.length) return true;
  const comps = componentsTag(st);
  return p.tests.every((alts) => alts.some((a) => test(g, a, st, comps) !== a.neg));
}
/** MinMaxBounds.Ints: a number, or a minimum and a maximum */
function inRange(v: Tag | null, n: number): boolean {
  if (!v) return true;
  if (isNumeric(v)) return n === intValue(v);
  if (v.t !== 'compound') return false;
  const lo = v.v.get('min'), hi = v.v.get('max');
  return (!lo || !isNumeric(lo) || n >= intValue(lo)) && (!hi || !isNumeric(hi) || n <= intValue(hi));
}
function test(g: Game, a: ItemTest, st: ItemStack, comps: Compound | null): boolean {
  // (count: the pseudo-component, there for every stack)
  if (a.name === 'count') return a.op === '' ? true : inRange(a.value, st.count);
  const key = a.name.includes(':') ? a.name : 'minecraft:' + a.name;
  const have = comps?.v.get(key), def = a.name.includes(':') ? undefined : g.itemData.get(st.id, a.name);
  if (a.op === '') return have !== undefined || def !== undefined;
  if (a.op === '=') {
    if (!a.value) return false;
    if (have !== undefined) return equals(a.value, have);
    return def !== undefined && JSON.stringify(plain(a.value)) === JSON.stringify(def);
  }
  // ~ : DataComponentPredicates
  switch (a.name) {
    case 'custom_data': {
      // NbtPredicate: a compound (or SNBT of one) that the stack's custom data holds
      let want = a.value; if (want?.t === 'string') { try { want = readCompound(want.v, 0).tag; } catch { return false; } }
      return have !== undefined && compareNbt(want, have, true);
    }
    case 'damage': case 'enchantments': case 'stored_enchantments': case 'potion_contents': case 'jukebox_playable':
      return g.advancements.componentTest(a.name, a.value ? plain(a.value) : undefined, st);
  }
  // (a component's id with a predicate of nothing: whether it is there)
  return have !== undefined || def !== undefined;
}
