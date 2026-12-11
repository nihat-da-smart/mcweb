// ExecuteCommand: what each part of /execute does to the sources (as, at, positioned, rotated, facing, align, anchored,
// in, summon, on), the conditions that keep a source or drop it (and tell how a test went when nothing follows), and
// store, which writes what the command returns into scores.
import { command, modifier, type Cmd } from '../engine';
import { blockPosOf, getOptionalEntities, posOf, rotOf, inRange, type Coords, type Range, type Rot, type Selector } from '../selector';
import type { Source, Vec3 } from '../source';
import type { Ent } from '../ents';
import type { BlockArg, ResourceOrId, ItemPredArg } from '../../brigadier';
import { countItems, countSlots } from './items';
import { itemPredicateTest } from '../itempred';
import { blockTest } from './world';
import { holderNames, holderName, objectiveOf } from './scoreboard';
import { accessorFor, guard } from './data';
import { type NbtPath, type Tag, PathError, int, short, long, float, double, byte, javaInt, javaLong } from '../tag';
import { CmdError } from '../source';

// ---------------- what the sources become
modifier('execute as targets', (c) => getOptionalEntities(c.get<Selector>('targets'), c.src).map((e) => c.src.withEntity(e)), true);
modifier('execute at targets', (c) => getOptionalEntities(c.get<Selector>('targets'), c.src).map((e) => c.src.withDim(c.g.dim).withPosition([e.x, e.y, e.z]).withRotation([e.yaw, e.pitch])), true);
modifier('execute positioned pos', (c) => [c.src.withPosition(posOf(c.get<Coords>('pos'), c.src)).withAnchor('feet')]);
modifier('execute positioned as targets', (c) => getOptionalEntities(c.get<Selector>('targets'), c.src).map((e) => c.src.withPosition([e.x, e.y, e.z])), true);
// positioned over: the top of a heightmap where the source is
modifier('execute positioned over heightmap', (c) => {
  const [x, , z] = c.src.pos, g = c.g;
  if (!g.world.isLoaded(Math.floor(x), Math.floor(z))) throw c.fail('argument.pos.unloaded');
  return [c.src.withPosition([x, g.mobs.heightAt(c.get<string>('heightmap'), Math.floor(x), Math.floor(z)), z])];
});
modifier('execute rotated rot', (c) => [c.src.withRotation(rotOf(c.get<Rot>('rot'), c.src))]);
modifier('execute rotated as targets', (c) => getOptionalEntities(c.get<Selector>('targets'), c.src).map((e) => c.src.withRotation([e.yaw, e.pitch])), true);
modifier('execute facing pos', (c) => [c.src.facing(posOf(c.get<Coords>('pos'), c.src))]);
modifier('execute facing entity targets anchor', (c) => {
  const eyes = c.get<string>('anchor') === 'eyes';
  return getOptionalEntities(c.get<Selector>('targets'), c.src).map((e) => c.src.facing([e.x, e.y + (eyes ? e.eyeHeight : 0), e.z]));
}, true);
// Vec3.align: the axes named down to whole numbers
modifier('execute align axes', (c) => { const a = c.get<Set<string>>('axes'), p = c.src.pos; return [c.src.withPosition([a.has('x') ? Math.floor(p[0]) : p[0], a.has('y') ? Math.floor(p[1]) : p[1], a.has('z') ? Math.floor(p[2]) : p[2]])]; });
modifier('execute anchored anchor', (c) => [c.src.withAnchor(c.get<'feet' | 'eyes'>('anchor'))]);
modifier('execute in dimension', (c) => [c.src.withDim(c.get<string>('dimension'))]);
// spawnEntityAndRedirect: the new entity runs what follows
modifier('execute summon entity', (c) => {
  const g = c.g, type = c.get<string>('entity').replace(/^minecraft:/, ''), [x, y, z] = c.src.pos;
  if (!g.mobs.types().includes(type)) throw c.fail('commands.summon.failed');
  if (!g.mobs.canSpawnType(type)) throw c.fail('commands.summon.failed.peaceful');
  const m = g.mobs.spawn(type, x, y, z, false, 0, undefined, 'command', undefined, true);
  if (!m) throw c.fail('commands.summon.failed');
  return [c.src.withEntity(g.cmdEntities.mob(m))];
});
// createRelationOperations: the entity in that relation to the source's
const related = (c: Cmd, rel: (e: Ent) => Ent[]) => { const e = c.src.entity; return e ? rel(e).map((r) => c.src.withEntity(r)) : []; };
const mobOf = (e: Ent) => ('def' in e.ref ? (e.ref as import('../../mobs/entity').Mob) : null);
/** the entity behind one of the port's things (a mob, the player, a boat...), none when there is none */
const one = (c: Cmd, o: unknown): Ent[] => { const e = c.g.cmdEntities.of(o); return e && e.alive ? [e] : []; };
// Attackable.getLastAttacker (for 100 ticks), Targeting.getTarget
/** an interaction's last hit or use: the player who did it, while that player is here (Level.getPlayerByUUID) */
const actionPlayer = (c: Cmd, a: { player: string } | null): Ent[] => { const p = c.g.cmdEntities.player(); return a && a.player === p.uuid && p.alive ? [p] : []; };
modifier('execute on attacker', (c) => related(c, (e) => {
  const m = mobOf(e);
  if (m) return one(c, m.lastHurtByMob);
  if (e.type === 'interaction') return actionPlayer(c, (e.ref as import('../../displays').Display).attack);
  const sv = c.g.survival; return e.isPlayer && sv.lastHurtBy && c.g.gameTime - sv.lastHurtByStamp <= 100 ? one(c, sv.lastHurtBy) : [];
}), true);
modifier('execute on target', (c) => related(c, (e) => { const m = mobOf(e); return m ? one(c, m.target) : e.type === 'interaction' ? actionPlayer(c, (e.ref as import('../../displays').Display).interaction) : []; }), true);
// Entity.getVehicle, getPassengers and getControllingPassenger
const riders = (c: Cmd, e: Ent): unknown[] => {
  const r = e.ref as { riders?: unknown[]; rider?: unknown }, p = c.g.player, out: unknown[] = [];
  if (Array.isArray(r.riders)) out.push(...r.riders); else if (r.rider) out.push(r.rider);
  if (p.vehicle === e.ref && !out.includes(p)) out.unshift(p);
  // (display entities, interactions and markers riding it)
  for (const d of c.g.displays.list) if (!d.removed && d.vehicle === e.ref) out.push(d);
  return out;
};
modifier('execute on vehicle', (c) => related(c, (e) => one(c, e.isPlayer ? c.g.player.vehicle : (e.ref as { vehicle?: unknown }).vehicle)), true);
modifier('execute on passengers', (c) => related(c, (e) => riders(c, e).flatMap((r) => one(c, r))), true);
modifier('execute on controller', (c) => related(c, (e) => {
  const m = mobOf(e);
  // (a mount the player steers: a saddled horse, a pig or strider with its stick, a harnessed happy ghast; else a mob riding it)
  if (m) return c.g.player.vehicle === m ? ((m as { controlled?: boolean }).controlled ? one(c, c.g.player) : []) : one(c, m.controller);
  // (a boat is steered by whoever sits in front)
  if (e.type.endsWith('boat') || e.type.endsWith('raft')) return one(c, riders(c, e)[0]);
  return [];
}), true);
// Leashable.getLeashHolder, OwnableEntity.getOwner (a tamed animal's is the player), TraceableEntity.getOwner
modifier('execute on leasher', (c) => related(c, (e) => one(c, (e.ref as { leash?: unknown }).leash)), true);
modifier('execute on owner', (c) => related(c, (e) => { const m = mobOf(e); return m?.data.tame ? one(c, c.g.player) : []; }), true);
modifier('execute on origin', (c) => related(c, (e) => {
  const r = e.ref as { owner?: unknown; thrower?: boolean };
  if (e.type === 'item') return r.thrower ? one(c, c.g.player) : one(c, r.owner);
  return 'owner' in r ? one(c, r.owner) : [];
}), true);

// ---------------- conditions: each a fork that keeps the source or drops it, and a test of its own when nothing follows
type Test = (c: Cmd) => boolean;
function condition(path: string, test: Test) {
  for (const [word, expected] of [['if', true], ['unless', false]] as const) {
    const p = 'execute ' + word + ' ' + path;
    modifier(p, (c) => (test(c) === expected ? [c.src] : []), true);
    command(p, (c) => { if (test(c) !== expected) throw c.fail('commands.execute.conditional.fail'); c.ok('commands.execute.conditional.pass', false); return 1; });
  }
}
/** BlockPosArgument.getLoadedBlockPos */
function loadedPos(c: Cmd, name: string): Vec3 {
  const p = blockPosOf(c.get<Coords>(name), c.src);
  if (!c.g.world.isLoaded(p[0], p[2])) throw c.fail('argument.pos.unloaded');
  if (p[1] < c.g.world.minY || p[1] >= c.g.world.buildTop) throw c.fail('argument.pos.outofworld');
  return p;
}
condition('block pos block', (c) => { const p = loadedPos(c, 'pos'); return blockTest(c, c.get<BlockArg>('block'))(p[0], p[1], p[2]); });
condition('biome pos biome', (c) => {
  const p = loadedPos(c, 'pos'), b = c.get<{ tag: boolean; id: string }>('biome'), here = c.g.mobs.biomeAt(p[0], p[1], p[2]);
  return b.tag ? ((c.g.worldgen.biomeTags?.[b.id] as string[] | undefined) ?? []).some((n) => n.replace(/^minecraft:/, '') === here) : b.id === 'minecraft:' + here;
});
condition('loaded pos', (c) => { const p = blockPosOf(c.get<Coords>('pos'), c.src); return c.g.world.isLoaded(p[0], p[2]); });
condition('dimension dimension', (c) => c.get<string>('dimension') === c.src.dim);
// execute if|unless items: the items in the slots of entities or of a container that pass the predicate, counted
for (const [word, expected] of [['if', true], ['unless', false]] as const) for (const kind of ['entity', 'block'] as const) {
  const p = `execute ${word} items ${kind} source slots item_predicate`;
  const count = (c: Cmd) => countItems(c, kind, (s) => itemPredicateTest(c.g, c.get<ItemPredArg>('item_predicate'), s));
  modifier(p, (c) => ((count(c) > 0) === expected ? [c.src] : []), true);
  // (createNumericConditionalHandler: the count when it passes, or how many there were when unless fails)
  command(p, (c) => {
    const n = count(c);
    if (expected) { if (n <= 0) throw c.fail('commands.execute.conditional.fail'); c.ok('commands.execute.conditional.pass_count', false, n); return n; }
    if (n !== 0) throw c.fail('commands.execute.conditional.fail_count', n);
    c.ok('commands.execute.conditional.pass', false); return 1;
  });
}
// execute if|unless slots: how many slots of entities or of a container the slot source names
for (const [word, expected] of [['if', true], ['unless', false]] as const) for (const kind of ['entity', 'block'] as const) {
  const p = `execute ${word} slots ${kind} source slots`;
  modifier(p, (c) => ((countSlots(c, kind) > 0) === expected ? [c.src] : []), true);
  command(p, (c) => {
    const n = countSlots(c, kind);
    if (expected) { if (n <= 0) throw c.fail('commands.execute.conditional.fail'); c.ok('commands.execute.conditional.pass_count', false, n); return n; }
    if (n !== 0) throw c.fail('commands.execute.conditional.fail_count', n);
    c.ok('commands.execute.conditional.pass', false); return 1;
  });
}
// ExecuteCommand.checkStopwatch: the seconds a stopwatch has run, within a range
condition('stopwatch id range', (c) => {
  const id = c.get<string>('id'), s = c.g.stopwatches.map.get(id);
  if (!s) throw c.fail('commands.stopwatch.does_not_exist', id);
  return inRange(c.get<Range>('range'), c.g.stopwatches.elapsed(s) / 1000);
});
// ExecuteCommand.checkCustomPredicate: a predicate (by id, or written out) with the source's entity and position
condition('predicate predicate', (c) => {
  const arg = c.get<ResourceOrId>('predicate'), g = c.g, e = c.src.entity;
  const p = arg.id ? g.survival.gameData.predicates[arg.id.replace(/^minecraft:/, '')] : arg.inline;
  return g.advancements.testPredicate(p, e?.ref ?? null, [c.src.pos[0], c.src.pos[1], c.src.pos[2]], e ? g.scoreboard.holderOf(e, g.playerName) : null);
});
// score comparisons between two holders, or a holder's score in a range
const score = (c: Cmd, holder: string, obj: string) => c.g.scoreboard.get(holderName(c, holder), objectiveOf(c, c.get<string>(obj)).name)?.value;
for (const [op, f] of [['<', (a: number, b: number) => a < b], ['<=', (a: number, b: number) => a <= b], ['=', (a: number, b: number) => a === b], ['>', (a: number, b: number) => a > b], ['>=', (a: number, b: number) => a >= b]] as const) {
  condition(`score target targetObjective ${op} source sourceObjective`, (c) => { const a = score(c, 'target', 'targetObjective'), b = score(c, 'source', 'sourceObjective'); return a !== undefined && b !== undefined && f(a, b); });
}
condition('score target targetObjective matches range', (c) => { const a = score(c, 'target', 'targetObjective'); return a !== undefined && inRange(c.get<Range>('range'), a); });
// entity: a fork on whether any is found; the test alone tells how many
for (const [word, expected] of [['if', true], ['unless', false]] as const) {
  const p = `execute ${word} entity entities`;
  modifier(p, (c) => ((getOptionalEntities(c.get<Selector>('entities'), c.src).length > 0) === expected ? [c.src] : []), true);
  command(p, (c) => {
    const n = getOptionalEntities(c.get<Selector>('entities'), c.src).length;
    if (expected) { if (n > 0) { c.ok('commands.execute.conditional.pass_count', false, n); return n; } throw c.fail('commands.execute.conditional.fail'); }
    if (n === 0) { c.ok('commands.execute.conditional.pass', false); return 1; }
    throw c.fail('commands.execute.conditional.fail_count', n);
  });
}
// blocks: a box of the world compared with the same box elsewhere (masked leaves out the air of the first)
function regions(c: Cmd, masked: boolean): number | null {
  const a = loadedPos(c, 'start'), b = loadedPos(c, 'end'), d = loadedPos(c, 'destination'), g = c.g;
  const lo = [0, 1, 2].map((i) => Math.min(a[i], b[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], b[i]));
  const area = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1);
  if (area > 32768) throw c.fail('commands.execute.blocks.toobig', 32768, area);
  const air = g.blocks.id('air'); let n = 0;
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    const s = g.world.getState(x, y, z);
    if (masked && s === air) continue;
    if (s !== g.world.getState(x - lo[0] + d[0], y - lo[1] + d[1], z - lo[2] + d[2])) return null;
    n++;
  }
  return n;
}
for (const mode of ['all', 'masked'] as const) for (const [word, expected] of [['if', true], ['unless', false]] as const) {
  const p = `execute ${word} blocks start end destination ${mode}`;
  modifier(p, (c) => ((regions(c, mode === 'masked') !== null) === expected ? [c.src] : []), true);
  command(p, (c) => {
    const n = regions(c, mode === 'masked');
    if (expected) { if (n !== null) { c.ok('commands.execute.conditional.pass_count', false, n); return n; } throw c.fail('commands.execute.conditional.fail'); }
    if (n !== null) throw c.fail('commands.execute.conditional.fail_count', n);
    c.ok('commands.execute.conditional.pass', false); return 1;
  });
}

// ---------------- store: what the command returns (or whether it went through) into the scores of the holders
for (const [kind, result] of [['result', true], ['success', false]] as const) modifier(`execute store ${kind} score targets objective`, (c) => {
  const names = holderNames(c, 'targets', true), obj = objectiveOf(c, c.get<string>('objective')), sb = c.g.scoreboard;
  const prev = c.src.callback;
  return [c.src.withCallback((ok, r) => {
    const v = result ? r : ok ? 1 : 0;
    for (const n of names) sb.set(n, obj.name, v);
    prev?.(ok, r);
  })];
});
// ---------------- store into data: the value (or whether it went through) as the kind given, scaled, at the path
const STORE_TYPES: Record<string, (v: number) => Tag> = {
  int: (v) => int(javaInt(v)), float: (v) => float(v), short: (v) => short(javaInt(v)), long: (v) => long(javaLong(v)), double: (v) => double(v), byte: (v) => byte(javaInt(v)),
};
for (const [kind, result] of [['result', true], ['success', false]] as const) for (const target of ['block', 'entity', 'storage'] as const) for (const type of Object.keys(STORE_TYPES)) {
  modifier(`execute store ${kind} ${target} target path ${type} scale`, (c) => {
    const a = accessorFor(c, target, 'target'), path = c.get<NbtPath>('path'), scale = c.get<number>('scale'), make = STORE_TYPES[type], prev = c.src.callback;
    return [c.src.withCallback((ok, r) => {
      // (ExecuteCommand.storeData: a value that cannot go there is let go)
      try { const d = a.get(); path.set(d, make((result ? r : ok ? 1 : 0) * scale)); a.set(d); }
      catch (e) { if (!(e instanceof PathError || e instanceof CmdError)) throw e; }
      prev?.(ok, r);
    })];
  });
}
// ---------------- data: whether anything is at the path, and how many things
for (const [word, expected] of [['if', true], ['unless', false]] as const) for (const kind of ['block', 'entity', 'storage'] as const) {
  const p = `execute ${word} data ${kind} source path`, count = (c: Cmd) => { const a = accessorFor(c, kind, 'source'); return guard(c, () => c.get<NbtPath>('path').count(a.get())); };
  modifier(p, (c) => ((count(c) > 0) === expected ? [c.src] : []), true);
  command(p, (c) => {
    const n = count(c);
    if (expected) { if (n > 0) { c.ok('commands.execute.conditional.pass_count', false, n); return n; } throw c.fail('commands.execute.conditional.fail'); }
    if (n === 0) { c.ok('commands.execute.conditional.pass', false); return 1; }
    throw c.fail('commands.execute.conditional.fail_count', n);
  });
}
void ({} as Source);
