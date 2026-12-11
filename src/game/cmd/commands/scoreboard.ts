// ScoreboardCommand and TriggerCommand: objectives (added, removed, shown in a display slot, renamed), scores of holders
// (set, added, removed, reset, read, listed, combined by an operation) and triggers a player may set on their own.
import { command, Tracker, formatList, type Cmd } from '../engine';
import type { Ent } from '../ents';
import { findEntities, type Selector } from '../selector';
import { CmdError } from '../source';
import type { Objective } from '../../scoreboard';
import { withHover } from '../../../ui/hover';

/** ScoreHolderArgument.Result: what a holder argument names */
type HolderArg = { all?: boolean; selector?: Selector; name?: string };
/** a score holder: its scoreboard name, and the name messages give it (ScoreHolder.getFeedbackDisplayName) */
export interface Holder { id: string; name: string }
/** UUID.fromString: five groups of hex digits (each short enough), as the uuid they make; null when it is not one */
function javaUuid(text: string): string | null {
  if (text.length > 36) return null;
  const parts = text.split('-'), max = [8, 4, 4, 4, 12];
  if (parts.length !== 5 || parts.some((p, i) => !/^[0-9a-fA-F]+$/.test(p) || p.length > max[i])) return null;
  return parts.map((p, i) => p.toLowerCase().padStart(max[i], '0')).join('-');
}
/**
 * ScoreHolderArgument.getNames: what a selector finds, every tracked name for * (with the default wildcard; none otherwise),
 * a #name as it is, the entity a uuid names (or the uuid as a name), the player of that name (or the name as it is)
 */
export function holdersOf(c: Cmd, arg: string, wildcard: boolean): Holder[] {
  const h = c.get<HolderArg>(arg), sb = c.g.scoreboard, g = c.g;
  const ent = (e: Ent): Holder => ({ id: sb.holderOf(e, g.playerName), name: e.display() });
  if (h.all) { const all = wildcard ? sb.holders() : []; if (!all.length) throw c.fail('argument.scoreHolder.empty'); return all.map((id) => ({ id, name: id })); }
  if (h.selector) {
    const found = findEntities(h.selector, c.src);
    if (!found.length) throw c.fail('argument.entity.notfound.entity');
    return found.map(ent);
  }
  const text = h.name!;
  if (text.startsWith('#')) return [{ id: text, name: text }];
  const uuid = javaUuid(text);
  if (uuid !== null) { const e = g.cmdEntities.byUuid(uuid); return [e ? ent(e) : { id: text, name: text }]; }
  return [text === g.playerName ? ent(g.cmdEntities.player()) : { id: text, name: text }];
}
export const holderNames = (c: Cmd, arg: string, wildcard: boolean): string[] => holdersOf(c, arg, wildcard).map((h) => h.id);
/** ScoreHolderArgument.getName: the one holder of a single holder argument */
export function holderOf(c: Cmd, arg: string): Holder { return holdersOf(c, arg, false)[0]; }
export const holderName = (c: Cmd, arg: string): string => holderOf(c, arg).id;
/** ObjectiveArgument.getObjective (and getWritableObjective: the criteria the game keeps itself are read only) */
const READ_ONLY = new Set(['health', 'food', 'air', 'armor', 'xp', 'level', 'deathCount', 'playerKillCount', 'totalKillCount']);
export function objectiveOf(c: Cmd, name: string, writable = false): Objective {
  const o = c.g.scoreboard.objectives.get(name);
  if (!o) throw c.fail('arguments.objective.notFound', name);
  if (writable && (READ_ONLY.has(o.criteria) || o.criteria.startsWith('minecraft.') || o.criteria.startsWith('teamkill.') || o.criteria.startsWith('killedByTeam.'))) throw c.fail('arguments.objective.readonly', name);
  return o;
}
/** Objective.getFormattedDisplayName: the display name in brackets, the objective's name shown when pointed at */
const shown = (o: Objective) => '[' + withHover('objective:' + o.name, o.name, o.display + '§r') + ']';
// ---------------- objectives
command('scoreboard objectives list', (c) => {
  const list = [...c.g.scoreboard.objectives.values()];
  if (!list.length) c.ok('commands.scoreboard.objectives.list.empty', false);
  else c.ok('commands.scoreboard.objectives.list.success', false, list.length, formatList(list.map(shown)));
  return list.length;
});
command(['scoreboard objectives add objective criteria', 'scoreboard objectives add objective criteria displayName'], (c) => {
  const name = c.get<string>('objective'), sb = c.g.scoreboard;
  if (sb.objectives.has(name)) throw c.fail('commands.scoreboard.objectives.add.duplicate');
  const criteria = c.get<string>('criteria');
  const o: Objective = { name, criteria, display: c.has('displayName') ? c.text('displayName') : name, render: criteria === 'health' ? 'hearts' : 'integer', autoUpdate: false };
  sb.addObjective(o);
  c.ok('commands.scoreboard.objectives.add.success', true, shown(o));
  return sb.objectives.size;
});
command('scoreboard objectives remove objective', (c) => {
  const o = objectiveOf(c, c.get<string>('objective')), sb = c.g.scoreboard;
  sb.removeObjective(o.name);
  c.ok('commands.scoreboard.objectives.remove.success', true, shown(o));
  return sb.objectives.size;
});
command('scoreboard objectives setdisplay slot', (c) => {
  const slot = c.get<string>('slot'), sb = c.g.scoreboard;
  if (!sb.slots.has(slot)) throw c.fail('commands.scoreboard.objectives.display.alreadyEmpty');
  sb.slots.delete(slot); sb.onChange();
  c.ok('commands.scoreboard.objectives.display.cleared', true, slot); return 0;
});
command('scoreboard objectives setdisplay slot objective', (c) => {
  const slot = c.get<string>('slot'), o = objectiveOf(c, c.get<string>('objective')), sb = c.g.scoreboard;
  if (sb.slots.get(slot) === o.name) throw c.fail('commands.scoreboard.objectives.display.alreadySet');
  sb.slots.set(slot, o.name); sb.onChange();
  c.ok('commands.scoreboard.objectives.display.set', true, slot, o.display); return 0;
});
command('scoreboard objectives modify objective displayname displayName', (c) => {
  const o = objectiveOf(c, c.get<string>('objective')), d = c.text('displayName');
  if (o.display !== d) { o.display = d; c.g.scoreboard.onChange(); c.ok('commands.scoreboard.objectives.modify.displayname', true, o.name, shown(o)); }
  return 0;
});
command('scoreboard objectives modify objective displayautoupdate value', (c) => {
  const o = objectiveOf(c, c.get<string>('objective')), v = c.get<boolean>('value');
  if (o.autoUpdate !== v) { o.autoUpdate = v; c.ok(v ? 'commands.scoreboard.objectives.modify.displayAutoUpdate.enable' : 'commands.scoreboard.objectives.modify.displayAutoUpdate.disable', true, shown(o)); }
  return 0;
});
for (const r of ['hearts', 'integer'] as const) command('scoreboard objectives modify objective rendertype ' + r, (c) => {
  const o = objectiveOf(c, c.get<string>('objective'));
  if (o.render !== r) { o.render = r; c.g.scoreboard.onChange(); c.ok('commands.scoreboard.objectives.modify.rendertype', true, shown(o)); }
  return 0;
});
// NumberFormat: blank, a fixed text, or a style; none for the default
const numberFormat = (c: Cmd, kind: string): unknown => (kind === 'blank' ? { type: 'blank' } : kind === 'fixed' ? { type: 'fixed', text: c.text('contents') } : kind === 'styled' ? { type: 'styled', style: c.get('style') } : undefined);
for (const kind of ['', 'blank', 'fixed contents', 'styled style']) command('scoreboard objectives modify objective numberformat' + (kind ? ' ' + kind : ''), (c) => {
  const o = objectiveOf(c, c.get<string>('objective')), f = numberFormat(c, kind.split(' ')[0]);
  o.format = f; c.g.scoreboard.onChange();
  c.ok(f ? 'commands.scoreboard.objectives.modify.objectiveFormat.set' : 'commands.scoreboard.objectives.modify.objectiveFormat.clear', true, o.name);
  return 0;
});

// ---------------- players
command('scoreboard players list', (c) => {
  // (getTrackedPlayers: the names only, an entity's uuid as it is)
  const list = c.g.scoreboard.holders();
  if (!list.length) c.ok('commands.scoreboard.players.list.empty', false);
  else c.ok('commands.scoreboard.players.list.success', false, list.length, formatList(list));
  return list.length;
});
command('scoreboard players list target', (c) => {
  const h = holderOf(c, 'target'), sb = c.g.scoreboard, scores = sb.scoresOf(h.id).filter(([o]) => sb.objectives.has(o));
  if (!scores.length) c.ok('commands.scoreboard.players.list.entity.empty', false, h.name);
  else {
    c.ok('commands.scoreboard.players.list.entity.success', false, h.name, scores.length);
    for (const [o, s] of scores) c.ok('commands.scoreboard.players.list.entity.entry', false, shown(sb.objectives.get(o)!), s.value);
  }
  return scores.length;
});
command('scoreboard players get target objective', (c) => {
  const h = holderOf(c, 'target'), o = objectiveOf(c, c.get<string>('objective')), s = c.g.scoreboard.get(h.id, o.name);
  if (!s) throw c.fail('commands.scoreboard.players.get.null', o.name, h.name);
  c.ok('commands.scoreboard.players.get.success', false, h.name, s.value, shown(o));
  return s.value;
});
command('scoreboard players set targets objective score', (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective'), true), v = c.get<number>('score'), sb = c.g.scoreboard, t = new Tracker<Holder>();
  for (const h of hs) { sb.set(h.id, o.name, v); t.track(h, v); }
  return t.send(c, true, (h) => c.tr('commands.scoreboard.players.set.success.single', shown(o), h.name, v), (n) => c.tr('commands.scoreboard.players.set.success.multiple', shown(o), n, v), null, true);
});
for (const [word, sign] of [['add', 1], ['remove', -1]] as const) command(`scoreboard players ${word} targets objective score`, (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective'), true), v = c.get<number>('score'), sb = c.g.scoreboard, t = new Tracker<Holder>();
  for (const h of hs) { const s = sb.getOrCreate(h.id, o.name); sb.set(h.id, o.name, (s.value + sign * v) | 0); t.track(h, sb.get(h.id, o.name)!.value); }
  return t.send(c, true, (h, total) => c.tr(`commands.scoreboard.players.${word}.success.single`, v, shown(o), h.name, total), (n) => c.tr(`commands.scoreboard.players.${word}.success.multiple`, v, shown(o), n), null, true);
});
command('scoreboard players reset targets', (c) => {
  const hs = holdersOf(c, 'targets', true), t = new Tracker<Holder>();
  for (const h of hs) { c.g.scoreboard.reset(h.id); t.track(h); }
  return t.send(c, true, (h) => c.tr('commands.scoreboard.players.reset.all.single', h.name), (n) => c.tr('commands.scoreboard.players.reset.all.multiple', n));
});
command('scoreboard players reset targets objective', (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective')), t = new Tracker<Holder>();
  for (const h of hs) { c.g.scoreboard.reset(h.id, o.name); t.track(h); }
  return t.send(c, true, (h) => c.tr('commands.scoreboard.players.reset.specific.single', shown(o), h.name), (n) => c.tr('commands.scoreboard.players.reset.specific.multiple', shown(o), n));
});
command('scoreboard players enable targets objective', (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective'));
  if (o.criteria !== 'trigger') throw c.fail('commands.scoreboard.players.enable.invalid');
  const t = new Tracker<Holder>(), sb = c.g.scoreboard;
  for (const h of hs) { const s = sb.getOrCreate(h.id, o.name); if (s.locked) { s.locked = false; t.track(h); } }
  return t.send(c, true, (h) => c.tr('commands.scoreboard.players.enable.success.single', shown(o), h.name), (n) => c.tr('commands.scoreboard.players.enable.success.multiple', shown(o), n), () => c.fail('commands.scoreboard.players.enable.failed'));
});
// ScoreboardOperations: each source's score worked into each target's
const floorDiv = (a: number, b: number) => Math.floor(a / b) | 0, floorMod = (a: number, b: number) => (((a % b) + b) % b) | 0;
command('scoreboard players operation targets targetObjective operation source sourceObjective', (c) => {
  const targets = holdersOf(c, 'targets', true), to = objectiveOf(c, c.get<string>('targetObjective'), true), op = c.get<string>('operation');
  const sources = holdersOf(c, 'source', true), so = objectiveOf(c, c.get<string>('sourceObjective')), sb = c.g.scoreboard, t = new Tracker<Holder>();
  for (const h of targets) {
    const a = sb.getOrCreate(h.id, to.name);
    for (const src of sources) {
      const b = sb.getOrCreate(src.id, so.name);
      switch (op) {
        case '=': a.value = b.value; break; case '+=': a.value = (a.value + b.value) | 0; break; case '-=': a.value = (a.value - b.value) | 0; break;
        case '*=': a.value = Math.imul(a.value, b.value); break;
        case '/=': if (b.value === 0) throw new CmdError(c.tr('arguments.operation.div0')); a.value = floorDiv(a.value, b.value); break;
        case '%=': if (b.value === 0) throw new CmdError(c.tr('arguments.operation.div0')); a.value = floorMod(a.value, b.value); break;
        case '<': a.value = Math.min(a.value, b.value); break; case '>': a.value = Math.max(a.value, b.value); break;
        case '><': { const x = a.value; a.value = b.value; b.value = x; break; }
      }
    }
    sb.onChange(); t.track(h, a.value);
  }
  return t.send(c, true, (h, total) => c.tr('commands.scoreboard.players.operation.success.single', shown(to), h.name, total), (n) => c.tr('commands.scoreboard.players.operation.success.multiple', shown(to), n), null, true);
});
// display name and number format of a holder's score
command(['scoreboard players display name targets objective', 'scoreboard players display name targets objective name'], (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective')), d = c.has('name') ? c.text('name') : undefined, sb = c.g.scoreboard, t = new Tracker<Holder>();
  for (const h of hs) { sb.getOrCreate(h.id, o.name).display = d; t.track(h); }
  sb.onChange();
  if (d === undefined) return t.send(c, true, (h) => c.tr('commands.scoreboard.players.display.name.clear.success.single', h.name, shown(o)), (n) => c.tr('commands.scoreboard.players.display.name.clear.success.multiple', n, shown(o)));
  return t.send(c, true, (h) => c.tr('commands.scoreboard.players.display.name.set.success.single', d, h.name, shown(o)), (n) => c.tr('commands.scoreboard.players.display.name.set.success.multiple', d, n, shown(o)));
});
for (const kind of ['', 'blank', 'fixed contents', 'styled style']) command('scoreboard players display numberformat targets objective' + (kind ? ' ' + kind : ''), (c) => {
  const hs = holdersOf(c, 'targets', true), o = objectiveOf(c, c.get<string>('objective')), f = numberFormat(c, kind.split(' ')[0]), sb = c.g.scoreboard, t = new Tracker<Holder>();
  for (const h of hs) { sb.getOrCreate(h.id, o.name).format = f; t.track(h); }
  sb.onChange();
  const k = f ? 'set' : 'clear';
  return t.send(c, true, (h) => c.tr(`commands.scoreboard.players.display.numberFormat.${k}.success.single`, h.name, shown(o)), (n) => c.tr(`commands.scoreboard.players.display.numberFormat.${k}.success.multiple`, n, shown(o)));
});

// ---------------- TriggerCommand: a player sets, adds to or counts up a trigger enabled for them, which then locks again
function trigger(c: Cmd, change: (v: number) => number, word: string, amount: number | null) {
  const e = c.src.entity; if (!e?.isPlayer) throw c.fail('permissions.requires.player');
  const o = c.g.scoreboard.objectives.get(c.get<string>('objective'));
  if (!o || o.criteria !== 'trigger') throw c.fail('commands.trigger.failed.invalid');
  const s = c.g.scoreboard.get(c.g.playerName, o.name);
  if (!s || s.locked) throw c.fail('commands.trigger.failed.unprimed');
  s.value = change(s.value) | 0; s.locked = true; c.g.scoreboard.onChange();
  c.ok(amount === null ? 'commands.trigger.simple.success' : `commands.trigger.${word}.success`, true, shown(o), ...(amount === null ? [] : [amount]));
  return s.value;
}
command('trigger objective', (c) => trigger(c, (v) => v + 1, 'add', null));
command('trigger objective add value', (c) => trigger(c, (v) => v + c.get<number>('value'), 'add', c.get<number>('value')));
command('trigger objective set value', (c) => trigger(c, () => c.get<number>('value'), 'set', c.get<number>('value')));
