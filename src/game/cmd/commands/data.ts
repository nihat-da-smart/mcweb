// DataCommands: the data of a block entity, an entity or a storage, read (get), merged, taken out (remove) and changed at
// a path (modify: insert, prepend, append, set, merge, from another's data, as text, or a value), through the accessors
// EntityDataAccessor, BlockDataAccessor and StorageDataAccessor. The same accessors serve execute store and execute if data.
import { command, type Cmd } from '../engine';
import { getEntity, type Coords, type Selector } from '../selector';
import { blockPosOf } from '../selector';
import type { Ent } from '../ents';
import {
  type Tag, type Compound, NbtPath, PathError, compound, copy, merge, equals, tooDeep, snbt, pretty, str, isNumeric, isCollection,
  doubleValue, readCompound, readTag, javaInt, int, float,
} from '../tag';
import { entityData, loadEntityData } from '../entitydata';
import { CONTEXT_PATHS, computeValue } from './compute';
import { blockEntityData, loadBlockEntityData } from '../bedata';

/** DataAccessor: where the data comes from and goes back to, and how it is told */
export interface DataAccessor {
  get(): Compound;
  set(c: Compound): void;
  modified(): string;
  query(t: Tag): string;
  got(path: NbtPath, scale: number, v: number): string;
}
/** String.format("%.2f") */
const fixed2 = (x: number) => (x < 0 || Object.is(x, -0) ? '-' : '') + Math.abs(x).toFixed(2);
/** BlockPosArgument.getLoadedBlockPos */
export function loadedBlockPos(c: Cmd, name: string): [number, number, number] {
  const p = blockPosOf(c.get<Coords>(name), c.src);
  if (!c.g.world.isLoaded(p[0], p[2])) throw c.fail('argument.pos.unloaded');
  if (p[1] < c.g.world.minY || p[1] >= c.g.world.buildTop) throw c.fail('argument.pos.outofworld');
  return p as [number, number, number];
}
/** the accessor of an argument: a block entity at a position, an entity, a storage id */
export function accessorFor(c: Cmd, kind: 'block' | 'entity' | 'storage', arg: string): DataAccessor {
  const g = c.g;
  if (kind === 'entity') {
    const e: Ent = getEntity(c.get<Selector>(arg), c.src);
    return {
      get: () => entityData(g, e),
      set: (t) => { if (e.isPlayer) throw c.fail('commands.data.entity.invalid'); loadEntityData(g, e, t); },
      modified: () => c.tr('commands.data.entity.modified', e.display()),
      query: (t) => c.tr('commands.data.entity.query', e.display(), pretty(t)),
      got: (p, s, v) => c.tr('commands.data.entity.get', p.text, e.display(), fixed2(s), v),
    };
  }
  if (kind === 'block') {
    const [x, y, z] = loadedBlockPos(c, arg), be = g.survival.blockEntities.ensureRaw(x, y, z);
    if (!be) throw c.fail('commands.data.block.invalid');
    return {
      get: () => blockEntityData(g, be),
      set: (t) => { loadBlockEntityData(g, be, t); g.survival.blockEntities.changed(be); },
      modified: () => c.tr('commands.data.block.modified', x, y, z),
      query: (t) => c.tr('commands.data.block.query', x, y, z, pretty(t)),
      got: (p, s, v) => c.tr('commands.data.block.get', p.text, x, y, z, fixed2(s), v),
    };
  }
  const id = c.get<string>(arg), st = g.commandStorage;
  return {
    get: () => st.get(id),
    set: (t) => st.set(id, t),
    modified: () => c.tr('commands.data.storage.modified', id),
    query: (t) => c.tr('commands.data.storage.query', id, pretty(t)),
    got: (p, s, v) => c.tr('commands.data.storage.get', p.text, id, fixed2(s), v),
  };
}
/** a path's errors as command errors */
export function guard<T>(c: Cmd, f: () => T): T {
  try { return f(); } catch (e) { if (e instanceof PathError) throw c.fail(e.key, ...e.args); throw e; }
}
/** the typed tag of an SNBT argument (read again from its text: the argument itself keeps plain values) */
const typed = (c: Cmd, name: string): Tag => readTag(c.raw(name), 0).tag;
export const typedCompound = (c: Cmd, name: string): Compound => readCompound(c.raw(name), 0).tag;
/** DataCommands.getSingleTag */
export function singleTag(c: Cmd, path: NbtPath, a: DataAccessor): Tag {
  const tags = guard(c, () => path.get(a.get()));
  if (tags.length > 1) throw c.fail('commands.data.get.multiple');
  return tags[0];
}
const KINDS = ['block', 'entity', 'storage'] as const;
for (const kind of KINDS) {
  // merge: the compound given over the data (its compounds merged in theirs)
  command(`data merge ${kind} target nbt`, (c) => {
    const a = accessorFor(c, kind, 'target'), nbt = typedCompound(c, 'nbt'), old = a.get();
    if (tooDeep(nbt, 0)) throw c.fail('arguments.nbtpath.too_deep');
    const result = merge(copy(old), nbt);
    if (equals(old, result)) throw c.fail('commands.data.merge.failed');
    a.set(result);
    c.src.sendSuccess(() => a.modified(), true);
    return 1;
  });
  // get: all of it, what a path names (a number, or the size of what it is), or a number scaled
  command(`data get ${kind} target`, (c) => { const a = accessorFor(c, kind, 'target'), d = a.get(); c.src.sendSuccess(() => a.query(d), false); return 1; });
  command(`data get ${kind} target path`, (c) => {
    const a = accessorFor(c, kind, 'target'), path = c.get<NbtPath>('path'), t = singleTag(c, path, a);
    const r = isNumeric(t) ? javaInt(Math.floor(doubleValue(t))) : isCollection(t) ? t.v.length : t.t === 'compound' ? t.v.size : t.t === 'string' ? t.v.length : 0;
    c.src.sendSuccess(() => a.query(t), false);
    return r;
  });
  command(`data get ${kind} target path scale`, (c) => {
    const a = accessorFor(c, kind, 'target'), path = c.get<NbtPath>('path'), scale = c.get<number>('scale'), t = singleTag(c, path, a);
    if (!isNumeric(t)) throw c.fail('commands.data.get.invalid', path.text);
    const r = javaInt(Math.floor(doubleValue(t) * scale));
    c.src.sendSuccess(() => a.got(path, scale, r), false);
    return r;
  });
  command(`data remove ${kind} target path`, (c) => {
    const a = accessorFor(c, kind, 'target'), path = c.get<NbtPath>('path'), d = a.get(), n = path.remove(d);
    if (n === 0) throw c.fail('commands.data.merge.failed');
    a.set(d);
    c.src.sendSuccess(() => a.modified(), true);
    return n;
  });
  // modify: the operation at the target path, with what the source gives
  type Op = (c: Cmd, target: Compound, path: NbtPath, source: Tag[]) => number;
  const ops: [string, Op][] = [
    ['insert index', (c, t, p, s) => p.insert(c.get<number>('index'), t, s)],
    ['prepend', (_c, t, p, s) => p.insert(0, t, s)],
    ['append', (_c, t, p, s) => p.insert(-1, t, s)],
    ['set', (_c, t, p, s) => p.set(t, s[s.length - 1])],
    ['merge', (c, t, p, s) => {
      const combined = compound();
      for (const tag of s) {
        if (tooDeep(tag, 0)) throw c.fail('arguments.nbtpath.too_deep');
        if (tag.t !== 'compound') throw c.fail('commands.data.modify.expected_object', snbt(tag));
        merge(combined, tag);
      }
      let n = 0;
      for (const target of p.getOrCreate(t, () => compound())) {
        if (target.t !== 'compound') throw c.fail('commands.data.modify.expected_object', snbt(target));
        const before = copy(target); merge(target, combined); if (!equals(before, target)) n++;
      }
      return n;
    }],
  ];
  for (const [opPath, op] of ops) {
    const base = `data modify ${kind} target targetPath ${opPath}`;
    /** DataCommands.manipulateData: the source first, then the target's data changed and written back */
    const manipulate = (c: Cmd, source: Tag[]) => {
      const a = accessorFor(c, kind, 'target'), path = c.get<NbtPath>('targetPath'), d = a.get();
      const n = guard(c, () => op(c, d, path, source));
      if (n === 0) throw c.fail('commands.data.merge.failed');
      a.set(d);
      c.src.sendSuccess(() => a.modified(), true);
      return n;
    };
    for (const sk of KINDS) {
      const whole = (c: Cmd) => [accessorFor(c, sk, 'source').get()];
      const at = (c: Cmd) => { const s = accessorFor(c, sk, 'source'); return guard(c, () => c.get<NbtPath>('sourcePath').get(s.get())); };
      command(`${base} from ${sk} source`, (c) => manipulate(c, whole(c)));
      command(`${base} from ${sk} source sourcePath`, (c) => manipulate(c, at(c)));
      command(`${base} string ${sk} source`, (c) => manipulate(c, strings(c, whole(c), (x) => x)));
      command(`${base} string ${sk} source sourcePath`, (c) => manipulate(c, strings(c, at(c), (x) => x)));
      command(`${base} string ${sk} source sourcePath start`, (c) => manipulate(c, strings(c, at(c), (x) => substring(c, x, c.get<number>('start'), x.length, false))));
      command(`${base} string ${sk} source sourcePath start end`, (c) => manipulate(c, strings(c, at(c), (x) => substring(c, x, c.get<number>('start'), c.get<number>('end'), true))));
    }
    command(`${base} value value`, (c) => manipulate(c, [typed(c, 'value')]));
    // compute: a number provider's value in a context, as a float or an int tag
    for (const [ck, cp] of CONTEXT_PATHS) {
      command(`${base} compute ${cp} float provider`, (c) => manipulate(c, [float(computeValue(c, ck, false))]));
      command(`${base} compute ${cp} integer provider`, (c) => manipulate(c, [int(computeValue(c, ck, true))]));
    }
  }
}
/** DataCommands.getAsText: a string as it is, a number as its SNBT; anything else is no value */
function asText(c: Cmd, t: Tag): string {
  if (t.t === 'string') return t.v;
  if (isNumeric(t)) return snbt(t);
  throw c.fail('commands.data.modify.expected_value', snbt(t));
}
function strings(c: Cmd, source: Tag[], f: (s: string) => string): Tag[] { return source.map((t) => str(f(asText(c, t)))); }
/** DataCommands.substring: offsets from the end when negative, and an error for a range that is not inside */
function substring(c: Cmd, s: string, start: number, end: number, endGiven: boolean): string {
  const len = s.length, off = (i: number) => (i >= 0 ? i : len + i), a = off(start), b = endGiven ? off(end) : len;
  if (a >= 0 && b <= len && a <= b) return s.slice(a, b);
  throw c.fail('commands.data.modify.invalid_substring', a, b);
}
