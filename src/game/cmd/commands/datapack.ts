// Functions and data packs: FunctionCommand, ReturnCommand, ScheduleCommand, ReloadCommand, DataPackCommand, and
// ExecuteCommand's function conditions.
import { renderText } from '../text';
import { command, customCommand, customModifier, buildContexts, fallthrough, formatList, handleError, Cmd } from '../engine';
import { queueFunctions, resolveFunctions, functionConditions, functionSource, type McFunction } from '../functions';
import { CmdError } from '../source';
import { CSE } from '../../brigadier';
import type { FunctionArg } from '../../brigadier';
import type { Compound, Tag, NbtPath } from '../tag';
import { accessorFor, singleTag, typedCompound } from './data';
import { withHover } from '../../../ui/hover';
import type { Game } from '../../../engine/game';
import type { ExecContext, Frame } from '../engine';

// ---------------- /function
/** Tag.getType().getName() */
const TYPE_NAMES: Record<Tag['t'], string> = {
  byte: 'BYTE', short: 'SHORT', int: 'INT', long: 'LONG', float: 'FLOAT', double: 'DOUBLE', byte_array: 'BYTE[]', string: 'STRING',
  list: 'LIST', compound: 'COMPOUND', int_array: 'INT[]', long_array: 'LONG[]',
};
/**
 * FunctionCommand.FunctionCustomExecutor (WithErrorHandling): the functions (an empty tag is an error), the arguments,
 * "Running function", then the calls queued (from a silent source with no more than a game master's rights). A failure
 * is told (not after a fork) and is the result.
 */
const runFunctions = (argsOf: (c: Cmd) => Compound | null) => (c: Cmd, ctx: ExecContext, frame: Frame) => {
  try {
    const fa = c.get<FunctionArg>('name'), fns = resolveFunctions(c.g, fa);
    if (!fns.length) throw c.fail('commands.function.scheduled.no_functions', fa.id);
    const args = argsOf(c), fsrc = functionSource(c.src);
    if (fns.length === 1) c.ok('commands.function.scheduled.single', true, fns[0].id);
    else c.src.sendSuccess(() => c.tr('commands.function.scheduled.multiple', formatList(fns.map((f) => f.id))), true);
    queueFunctions(fns, args, c.src, fsrc, ctx, frame, c.isReturn);
  } catch (e) {
    if (!(e instanceof CmdError || e instanceof CSE)) throw e;
    handleError(c.src, e.message, c.forked);
    c.src.callback?.(false, 0);
  }
};
customCommand('function name', runFunctions(() => null));
customCommand('function name arguments', runFunctions((c) => typedCompound(c, 'arguments')));
for (const kind of ['block', 'entity', 'storage'] as const) {
  customCommand(`function name with ${kind} source`, runFunctions((c) => accessorFor(c, kind, 'source').get()));
  // FunctionCommand.getArgumentTag: the one tag at the path, which must be a compound
  customCommand(`function name with ${kind} source path`, runFunctions((c) => {
    const t = singleTag(c, c.get<NbtPath>('path'), accessorFor(c, kind, 'source'));
    if (t.t !== 'compound') throw c.fail('commands.function.error.argument_not_compound', TYPE_NAMES[t.t]);
    return t;
  }));
}

// ---------------- /return: the frame it is run in ends, with a value or in failure, and what is left of it is let go
customCommand('return value', (c, _ctx, frame) => { const v = c.get<number>('value'); c.src.callback?.(true, v); frame.returnSuccess(v); frame.discard(); });
customCommand('return fail', (c, _ctx, frame) => { c.src.callback?.(false, 0); frame.returnFailure(); frame.discard(); });
/**
 * ReturnCommand.ReturnFromCommandCustomModifier: with sources left, the rest of the frame is let go and the rest of the
 * chain runs under return (what the command gives back ends the frame); with none, the frame goes on (in failure when
 * already under return)
 */
customModifier('return run', (st, ctx, frame) => {
  if (!st.sources.length) { if (st.mods.isReturn) ctx.next(frame, fallthrough); return; }
  frame.discard();
  ctx.next(frame, (c, f) => buildContexts(st.input, st.chain, st.at + 1, st.original, st.sources, c, f, { ...st.mods, isReturn: true }));
});

// ---------------- execute if|unless function: a source goes on when what the functions returned is (not) zero
for (const [word, expected] of [['if', true], ['unless', false]] as const) {
  customModifier(`execute ${word} function name`, (st, ctx, frame) => {
    let fns: McFunction[];
    try { fns = resolveFunctions(st.original.game, new Cmd(st.original, st.chain[st.at].args, st.input).get<FunctionArg>('name')); }
    catch (e) { if (!(e instanceof CmdError)) throw e; handleError(st.original, e.message, st.mods.forked); return; }
    functionConditions(st, ctx, frame, fns, (v) => (v !== 0) === expected);
  }, true);
}

// ---------------- /schedule
/** ScheduleCommand.schedule: a function or a tag in so many ticks (not this one), in place of those of its name or with them */
const schedule = (replace: boolean) => (c: Cmd) => {
  const time = c.get<number>('time'); if (time === 0) throw c.fail('commands.schedule.same_tick');
  const fa = c.get<FunctionArg>('function'), fns = resolveFunctions(c.g, fa), at = c.g.gameTime + time, q = c.g.schedule;
  if (!fa.tag) {
    if ((fns[0] as McFunction).params) throw c.fail('commands.schedule.macro');
    if (replace) q.remove(fa.id);
    q.schedule(fa.id, at);
    c.ok('commands.schedule.created.function', true, fa.id, time, at);
  } else {
    const id = '#' + fa.id;
    if (replace) q.remove(id);
    q.schedule(id, at);
    c.ok('commands.schedule.created.tag', true, fa.id, time, at);
  }
  return ((at % 2147483647) + 2147483647) % 2147483647;
};
command(['schedule function function time', 'schedule function function time replace'], schedule(true));
command('schedule function function time append', schedule(false));
command('schedule clear function', (c) => {
  const id = c.get<string>('function'), n = c.g.schedule.remove(id);
  if (!n) throw c.fail('commands.schedule.cleared.failure', id);
  c.ok('commands.schedule.cleared.success', true, n, id);
  return n;
});

// ---------------- /reload and /datapack
/** Pack.getChatLink: the pack's name and where it comes from in brackets, green when enabled, its title and description on hover */
function chatLink(g: Game, id: string, enabled: boolean): string {
  const tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a), info = g.datapacks.info(id);
  const name = tr('pack.nameAndSource', id, tr('pack.source.' + g.datapacks.source(id)));
  const title = id === 'vanilla' ? tr('dataPack.vanilla.name') : info.title, desc = renderText(info.description, { source: null, tr });
  return withHover('pack:' + id, title + '\n' + desc, (enabled ? '§a' : '§c') + '[' + name + ']§r');
}
command('reload', (c) => {
  // ReloadCommand.discoverNewPacks: the packs found since that were never turned off come in at the top
  const g = c.g, selected = g.datapacks.discover();
  c.ok('commands.reload.success', true);
  void g.reloadPacks(selected);
  return 0;
});
/** DataPackCommand.getPack: a pack there is, enabled or not as the command needs */
function getPack(c: Cmd, name: string, enabling: boolean): string {
  const id = c.get<string>(name), dp = c.g.datapacks;
  if (!dp.exists(id)) throw c.fail('commands.datapack.unknown', id);
  const on = dp.enabled.includes(id);
  if (enabling && on) throw c.fail('commands.datapack.enable.failed', id);
  if (!enabling && !on) throw c.fail('commands.datapack.disable.failed', id);
  // (a feature pack stays while its flag is on; a pack that asks for flags the world lacks cannot be turned on)
  const requested = dp.requestedFeatures(id), missing = dp.missingFlags(id);
  if (!enabling && requested.length && dp.source(id) === 'feature') throw c.fail('commands.datapack.disable.failed.feature', id);
  if (missing.length) throw c.fail('commands.datapack.enable.failed.no_flags', id, missing.join(', '));
  return id;
}
const enable = (insert: (c: Cmd, l: string[], p: string) => void) => (c: Cmd) => {
  const p = getPack(c, 'name', true), l = [...c.g.datapacks.enabled];
  insert(c, l, p);
  c.src.sendSuccess(() => c.tr('commands.datapack.modify.enable', chatLink(c.g, p, true)), true);
  void c.g.reloadPacks(l);
  return l.length;
};
// (Pack.Position.TOP: above every pack that is not held at the top)
command('datapack enable name', enable((_c, l, p) => l.push(p)));
command('datapack enable name last', enable((_c, l, p) => l.push(p)));
command('datapack enable name first', enable((_c, l, p) => l.unshift(p)));
command('datapack enable name after existing', enable((c, l, p) => l.splice(l.indexOf(getPack(c, 'existing', false)) + 1, 0, p)));
command('datapack enable name before existing', enable((c, l, p) => { const i = l.indexOf(getPack(c, 'existing', false)); l.splice(i < 0 ? l.length : i, 0, p); }));
command('datapack disable name', (c) => {
  const p = getPack(c, 'name', false), l = c.g.datapacks.enabled.filter((e) => e !== p);
  c.src.sendSuccess(() => c.tr('commands.datapack.modify.disable', chatLink(c.g, p, true)), true);
  void c.g.reloadPacks(l);
  return l.length;
});
function listEnabled(c: Cmd): number {
  const l = c.g.datapacks.enabled;
  if (!l.length) c.ok('commands.datapack.list.enabled.none', false);
  else c.src.sendSuccess(() => c.tr('commands.datapack.list.enabled.success', l.length, formatList(l.map((p) => chatLink(c.g, p, true)))), false);
  return l.length;
}
function listAvailable(c: Cmd): number {
  // (those that ask for no flag the world lacks)
  const dp = c.g.datapacks, l = dp.ids().filter((p) => !dp.enabled.includes(p) && !dp.missingFlags(p).length);
  if (!l.length) c.ok('commands.datapack.list.available.none', false);
  else c.src.sendSuccess(() => c.tr('commands.datapack.list.available.success', l.length, formatList(l.map((p) => chatLink(c.g, p, false)))), false);
  return l.length;
}
command('datapack list', (c) => listEnabled(c) + listAvailable(c));
command('datapack list enabled', listEnabled);
command('datapack list available', listAvailable);
/** DataPackCommand.createPack: an empty pack of that name in the world (a name a path may have; not one Windows keeps) */
command('datapack create id description', (c) => {
  const id = c.get<string>('id');
  if (id === '.' || id === '..' || !/^[-._a-z0-9]+$/.test(id)) throw c.fail('commands.datapack.create.invalid_name', id);
  if (/^(?:.*\.|(?:COM|CLOCK\$|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?)$/i.test(id)) throw c.fail('commands.datapack.create.invalid_full_name', id);
  if (c.g.datapacks.exists('file/' + id)) throw c.fail('commands.datapack.create.already_exists', id);
  void c.g.datapacks.create(id, c.get<unknown>('description'));
  c.ok('commands.datapack.create.success', true, id);
  return 1;
});
