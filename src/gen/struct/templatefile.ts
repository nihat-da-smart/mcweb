// A structure template's file (StructureTemplate.save: its palettes, blocks with their data, entities and size) turned into
// what the generator places it from, here and on the workers: the palettes as this game's states (NbtUtils.readBlockState),
// the blocks packed (x, y, z, palette index), their data plain with the tags it is kept as (under `__t`), the entities.
import type { Blocks } from '../../shared/blocks';
import { type Compound, type Tag, getList, getInt, getCompound, getString, toJson, plain, isNumeric, intValue, doubleValue } from '../../game/cmd/tag';

/** what the generator places a template from */
export interface TemplateJson { size: number[]; paletteStates: number[][]; packed: Int32Array; nbt: Record<number, unknown>; entities: { pos: number[]; blockPos: number[]; nbt: unknown }[] }

const ints = (l: Tag[] | undefined, n: number) => Array.from({ length: n }, (_, i) => { const v = l?.[i]; return isNumeric(v) ? intValue(v) : 0; });
const doubles = (l: Tag[] | undefined, n: number) => Array.from({ length: n }, (_, i) => { const v = l?.[i]; return isNumeric(v) ? doubleValue(v) : 0; });

/** NbtUtils.readBlockState: the block's default state with the properties it knows (air for a block there is not) */
export function stateFromTag(b: Blocks, t: Tag | undefined): number {
  if (t?.t !== 'compound') return 0;
  const name = (getString(t, 'id') ?? getString(t, 'Name') ?? '').replace(/^minecraft:/, '');
  if (!name || !b.has(name)) return 0;
  let s = b.id(name);
  const props = getCompound(t, 'properties') ?? getCompound(t, 'Properties');
  if (props) for (const [k, v] of props.v) {
    if (v.t !== 'string' || !b.hasProp(s, k)) continue;
    try { s = b.with(s, k, v.v); } catch { /* a value the property does not have: left as it is */ }
  }
  return s;
}
/** the size a template's file gives */
export const templateSize = (tag: Compound): [number, number, number] => ints(getList(tag, 'size'), 3) as [number, number, number];

/** StructureTemplate.load, for the generator: palettes, packed blocks with their data, entities with theirs */
export function templateFromNbt(tag: Compound, b: Blocks): TemplateJson {
  const pl = getList(tag, 'palettes'), pals = pl ? pl.map((p) => (p.t === 'list' ? p.v : [])) : [getList(tag, 'palette') ?? []];
  const paletteStates = pals.map((p) => p.map((e) => stateFromTag(b, e)));
  const blocks = (getList(tag, 'blocks') ?? []).filter((x): x is Compound => x.t === 'compound');
  const packed = new Int32Array(blocks.length * 4), nbt: Record<number, unknown> = {};
  blocks.forEach((x, i) => {
    const p = ints(getList(x, 'pos'), 3); packed[i * 4] = p[0]; packed[i * 4 + 1] = p[1]; packed[i * 4 + 2] = p[2]; packed[i * 4 + 3] = getInt(x, 'state', 0);
    const n = getCompound(x, 'nbt'); if (n) nbt[i] = { ...(plain(n) as object), __t: toJson(n) };
  });
  const entities = (getList(tag, 'entities') ?? []).flatMap((e) => {
    if (e.t !== 'compound') return [];
    const n = getCompound(e, 'nbt'); if (!n) return [];
    return [{ pos: doubles(getList(e, 'pos'), 3), blockPos: ints(getList(e, 'blockPos'), 3), nbt: { ...(plain(n) as object), __t: toJson(n) } }];
  });
  return { size: templateSize(tag), paletteStates, packed, nbt, entities };
}
