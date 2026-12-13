// ComputeCommand: a number provider (by id, or written out) worked out in a context (LootContextSources: the source's own,
// with a block's state, or with a target entity), and what it gave told; the same contexts serve data modify ... compute.
import { command, type Cmd } from '../engine';
import { getEntity, type Selector } from '../selector';
import type { ResourceOrId } from '../../brigadier';
import { loadedBlockPos } from './data';
import { ArithmeticError } from '../../advancements';
import { javaFloat } from '../javanum';

export type ContextKind = 'default' | 'block' | 'entity';
/** the context's path in the command, after the provider's own literal */
export const CONTEXT_PATHS: [ContextKind, string][] = [['default', 'default'], ['block', 'block computePos'], ['entity', 'entity computeTarget']];
/** LootContextSources.ContextDecorator.createContext: the source's entity and position, and the block or the target */
function contextOf(c: Cmd, kind: ContextKind) {
  const g = c.g, e = c.src.entity, holder = e ? g.scoreboard.holderOf(e, g.playerName) : null;
  const base = { ent: e?.ref ?? null, origin: [c.src.pos[0], c.src.pos[1], c.src.pos[2]] as [number, number, number], holder };
  if (kind === 'block') { const p = loadedBlockPos(c, 'computePos'); return { ...base, state: g.world.getState(p[0], p[1], p[2]) }; }
  if (kind === 'entity') { const t = getEntity(c.get<Selector>('computeTarget'), c.src); return { ...base, targetHolder: g.scoreboard.holderOf(t, g.playerName) }; }
  return base;
}
/** the provider of the argument: by id from the named numbers, or as written */
function providerOf(c: Cmd): { def: unknown; id: string | null } {
  const arg = c.get<ResourceOrId>('provider');
  return arg.id ? { def: c.g.survival.gameData.numbers?.[arg.id.replace(/^minecraft:/, '')] ?? 0, id: arg.id } : { def: arg.inline, id: null };
}
/** the value a provider gives in a context (getInt or getFloat: what cannot be worked out is 0) */
export function computeValue(c: Cmd, kind: ContextKind, int: boolean): number {
  const { def } = providerOf(c);
  try { return c.g.advancements.compute(def, int, contextOf(c, kind)); } catch (e) { if (e instanceof ArithmeticError) return 0; throw e; }
}
const invalid = (c: Cmd, id: string | null, what: string) => (id ? c.fail('commands.compute.result.named.invalid', id, what) : c.fail('commands.compute.result.unnamed.invalid', what));
for (const [kind, path] of CONTEXT_PATHS) {
  command(`compute ${path} integer provider`, (c) => {
    const { def, id } = providerOf(c);
    let v: number;
    try { v = c.g.advancements.compute(def, true, contextOf(c, kind)); } catch (e) { if (e instanceof ArithmeticError) throw invalid(c, id, e.message); throw e; }
    c.src.sendSuccess(() => (id ? c.tr('commands.compute.result.named.exact', id, v) : c.tr('commands.compute.result.unnamed.exact', v)), false);
    return v;
  });
  // (a float: floored after the scale; told as it was when that changed it)
  const float = (c: Cmd, scale: number) => {
    const { def, id } = providerOf(c);
    const v = c.g.advancements.compute(def, false, contextOf(c, kind));
    if (!Number.isFinite(v)) throw invalid(c, id, Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity');
    const r = Math.floor(Math.fround(v * scale));
    if (r === v) c.src.sendSuccess(() => (id ? c.tr('commands.compute.result.named.exact', id, r) : c.tr('commands.compute.result.unnamed.exact', r)), false);
    else c.src.sendSuccess(() => (id ? c.tr('commands.compute.result.named.rounded', id, javaFloat(v), r) : c.tr('commands.compute.result.unnamed.rounded', javaFloat(v), r)), false);
    return r;
  };
  command(`compute ${path} float provider`, (c) => float(c, 1));
  command(`compute ${path} float provider scale`, (c) => float(c, c.get<number>('scale')));
}
