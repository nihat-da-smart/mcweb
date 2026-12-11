// Functions (ServerFunctionLibrary, CommandFunction, MacroFunction, FunctionCommand's queueing, ServerFunctionManager) and
// scheduled functions (TimerQueue with FunctionCallback and FunctionTagCallback): the .mcfunction files of the enabled
// data packs read into commands once, their tags, a call that runs a function's lines one after another in a frame of its
// own (a /return ends it with a value), the tick and load tags run by the server each tick and after a reload.
import type { Game } from '../../engine/game';
import { compileCommand, parseSource, executeInContext, callFunction, isolatedCall, fallthrough, chainCallbacks, buildContexts, handleError, type Compiled, type ExecContext, type Frame, type ChainState } from './engine';
import type { Source as ParseSource } from '../brigadier';
import { CSE } from '../brigadier';
import { CmdError, Source, type Output, type ResultCallback } from './source';
import { StringTemplate } from '../dialogs';
import { snbt, type Compound, type Tag } from './tag';
import type { PackFunctions } from '../datapacks';

type Entry = { kind: 'cmd'; c: Compiled } | { kind: 'macro'; template: StringTemplate; vars: number[] };
/** CommandFunction: its lines read once (a macro line waits for its values: then MacroFunction reads it, the last eight kept) */
export interface McFunction { id: string; entries: Entry[]; params: string[] | null; cache?: Map<string, Compiled[]> }
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

export class FunctionLibrary {
  readonly functions = new Map<string, McFunction>();
  readonly tags = new Map<string, McFunction[]>();
  /** what would not load (the server's log) */
  readonly errors: string[] = [];
  /**
   * ServerFunctionLibrary.reload: every function of the packs (a later pack's taking the place of an earlier one's), read
   * with the rights functions have; one that does not read is left out. Then the tags, each pack's entries added to the
   * earlier packs' unless it replaces them; a tag that names what is not there is left out.
   */
  load(g: Game, files: PackFunctions) {
    const ps = parseSource(g, 2);
    for (const [id, text] of files.functions) {
      try { this.functions.set(id, compile(g, id, text.split(/\r?\n/), ps)); }
      catch (e) { this.errors.push(`Failed to load function ${id}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    const done = new Map<string, McFunction[] | null>();
    const resolve = (id: string, seen: Set<string>): McFunction[] | null => {
      if (done.has(id)) return done.get(id)!;
      const layers = files.tags.get(id); if (!layers) return null;
      if (seen.has(id)) { this.errors.push(`Tag ${id} refers to itself`); return null; }
      seen.add(id);
      let out: McFunction[] = [];
      for (const l of layers) {
        if (l.replace) out = [];
        for (const v of l.values) {
          const got = v.tag ? resolve(v.id, seen) : this.functions.has(v.id) ? [this.functions.get(v.id)!] : null;
          if (!got) { if (v.required) { this.errors.push(`Couldn't load tag ${id} as it is missing following references: ${v.tag ? '#' : ''}${v.id}`); done.set(id, null); seen.delete(id); return null; } continue; }
          for (const f of got) if (!out.includes(f)) out.push(f);
        }
      }
      seen.delete(id); done.set(id, out); return out;
    };
    for (const id of files.tags.keys()) { const r = resolve(id, new Set()); if (r) this.tags.set(id, r); }
  }
}
/** CommandFunction.fromLines: lines trimmed, joined where one ends in a backslash; # starts a comment, $ a macro line */
function compile(g: Game, id: string, lines: string[], ps: ParseSource): McFunction {
  const entries: Entry[] = [], params: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    let line = lines[i].trim();
    while (line.endsWith('\\')) {
      if (++i === lines.length) throw new Error('Line continuation at end of file');
      line = line.slice(0, -1) + lines[i].trim();
    }
    if (!line || line[0] === '#') continue;
    if (line[0] === '/') {
      if (line[1] === '/') throw new Error(`Unknown or invalid command '${line}' on line ${n} (if you intended to make a comment, use '#' not '//')`);
      throw new Error(`Unknown or invalid command '${line}' on line ${n} (did you mean '${/^[0-9A-Za-z_\-.+]*/.exec(line.slice(1))![0]}'? Do not use a preceding forwards slash.)`);
    }
    if (line[0] === '$') {
      // (FunctionBuilder.addMacro: the variables of the line, each a parameter of the function)
      let t: StringTemplate;
      try { t = StringTemplate.parse(line.slice(1)); } catch { throw new Error(`Can't parse function line ${n}: '${line.slice(1)}'`); }
      const vars = t.variables.map((v) => { let k = params.indexOf(v); if (k < 0) { k = params.length; params.push(v); } return k; });
      entries.push({ kind: 'macro', template: t, vars });
      continue;
    }
    try { entries.push({ kind: 'cmd', c: compileCommand(g, line, 2, ps) }); }
    catch (e) { throw new Error(`Whilst parsing command on line ${n}: ${e instanceof CSE ? e.full() : e instanceof Error ? e.message : String(e)}`); }
  }
  return { id, entries, params: entries.some((e) => e.kind === 'macro') ? params : null };
}
/** MacroFunction.stringify: numbers as plain decimals (floats and doubles to fifteen places), strings as they are, the rest as SNBT */
function stringify(t: Tag): string {
  switch (t.t) {
    case 'float': case 'double': {
      const v = t.v;
      if (!Number.isFinite(v)) return v !== v ? 'NaN' : v > 0 ? '∞' : '-∞';
      if (Math.abs(v) >= 1e21) return BigInt(Math.round(v)).toString();
      let s = v.toFixed(15); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
      return s === '-0' ? '-0' : s;
    }
    case 'byte': case 'short': case 'long': return String(t.v);
    case 'string': return t.v;
  }
  return snbt(t);
}
/** what failed while a function was made ready (FunctionInstantiationException) */
export class InstantiationError extends Error {}
/** MacroFunction.instantiate: each macro line with the values given, read now (a plain function is as it is) */
export function instantiate(g: Game, f: McFunction, args: Compound | null): Compiled[] {
  const tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  if (!f.params) return f.entries.map((e) => (e as { c: Compiled }).c);
  if (!args) throw new InstantiationError(tr('commands.function.error.missing_arguments', f.id));
  const values = f.params.map((p) => { const v = args.v.get(p); if (!v) throw new InstantiationError(tr('commands.function.error.missing_argument', f.id, p)); return stringify(v); });
  const key = JSON.stringify(values), cache = (f.cache ??= new Map()), had = cache.get(key);
  if (had) { cache.delete(key); cache.set(key, had); return had; }
  let ps: ParseSource | null = null;
  const out = f.entries.map((e) => {
    if (e.kind === 'cmd') return e.c;
    const cmd = e.template.substitute(e.vars.map((k) => values[k]));
    try { return compileCommand(g, cmd, 2, (ps ??= parseSource(g, 2))); } catch (x) { throw new InstantiationError(tr('commands.function.error.parse', f.id, cmd, x instanceof CSE ? x.full() : x instanceof Error ? x.message : String(x))); }
  });
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
/** FunctionCommand.modifySenderForExecution: silent, with no more than the rights of a game master */
export const functionSource = (s: Source): Source => s.withSuppressedOutput().withPermission(Math.min(s.perm, 2));
/** FunctionArgument.getFunctionCollection: a function, or a tag's (an unknown one is an error) */
export function resolveFunctions(g: Game, arg: { tag: boolean; id: string }): McFunction[] {
  const lib = g.functionLib, tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  if (arg.tag) { const t = lib?.tags.get(arg.id); if (!t) throw new CmdError(tr('arguments.function.tag.unknown', arg.id)); return t; }
  const f = lib?.functions.get(arg.id); if (!f) throw new CmdError(tr('arguments.function.unknown', arg.id));
  return [f];
}
/** FunctionCommand.instantiateAndQueueFunctions: the function made ready with the arguments, its call queued */
function instantiateAndQueue(g: Game, args: Compound | null, ctx: ExecContext, frame: Frame, src: Source, f: McFunction, collector: ResultCallback | null, returnParent: boolean) {
  let lines: Compiled[];
  try { lines = instantiate(g, f, args); }
  catch (e) { if (e instanceof InstantiationError) throw new CmdError(g.uiAssets.tr('commands.function.instantiationFailure', f.id, e.message)); throw e; }
  ctx.next(frame, callFunction(lines, collector, returnParent, src, f.id));
}
/** FunctionCommand.decorateOutputIfNeeded: "Function x returned n" to a source that is not silent, then the callback */
const decorate = (original: Source, f: McFunction, cb: ResultCallback | null): ResultCallback | null => (original.silent ? cb : (ok, v) => {
  original.sendSuccess(() => original.game.uiAssets.tr('commands.function.result', f.id, v), true); cb?.(ok, v);
});
/**
 * FunctionCommand.queueFunctions: the calls of the functions (one, or a tag's), from the source made for them, each made
 * ready in turn (one that cannot be stops there with its error; those before it are queued already). One function: what
 * it returns goes to the source's callback; several: the sum of those that returned, when the source keeps results. Under
 * /return run the first that returns ends the caller's frame with it, and the frame ends in failure when none does.
 */
export function queueFunctions(fns: McFunction[], args: Compound | null, original: Source, fsrc: Source, ctx: ExecContext, frame: Frame, isReturn: boolean) {
  const g = original.game, noCb = fsrc.withCallback(null);
  if (isReturn) {
    const out = chainCallbacks(original.callback, frame.result);
    for (const f of fns) instantiateAndQueue(g, args, ctx, frame, noCb, f, decorate(original, f, out), true);
    ctx.next(frame, fallthrough);
    return;
  }
  const cb = original.callback;
  if (!fns.length) return;
  if (fns.length === 1 || !cb) { for (const f of fns) instantiateAndQueue(g, args, ctx, frame, noCb, f, decorate(original, f, cb), false); return; }
  let any = false, sum = 0;
  const partial: ResultCallback = (_ok, v) => { any = true; sum += v; };
  for (const f of fns) instantiateAndQueue(g, args, ctx, frame, noCb, f, decorate(original, f, partial), false);
  ctx.next(frame, () => { if (any) cb(true, sum); });
}
/**
 * ExecuteCommand.scheduleFunctionConditionsAndTest: for each source the functions in a call of their own, the first that
 * returns ending it with its value (none: a failure, value 0); a source goes on when that value passes the test. The rest
 * of the chain runs once they all have.
 */
export function functionConditions(st: ChainState, ctx: ExecContext, frame: Frame, fns: McFunction[], test: (v: number) => boolean) {
  const g = st.original.game, filtered: Source[] = [];
  if (!fns.length) return;
  const ready: [Compiled[], string][] = [];
  try {
    for (const f of fns) {
      try { ready.push([instantiate(g, f, null), f.id]); }
      catch (e) { if (e instanceof InstantiationError) throw new CmdError(g.uiAssets.tr('commands.execute.function.instantiationFailure', f.id, e.message)); throw e; }
    }
  } catch (e) { if (!(e instanceof CmdError)) throw e; handleError(st.original, e.message, st.mods.forked); }
  for (const s of st.sources) {
    const fsrc = functionSource(s.withCallback(null));
    ctx.next(frame, isolatedCall((c, f) => {
      for (const [lines, id] of ready) c.next(f, callFunction(lines, f.result, true, fsrc, id));
      c.next(f, fallthrough);
    }, (_ok, v) => { if (test(v)) filtered.push(s); }));
  }
  ctx.next(frame, (c, f) => buildContexts(st.input, st.chain, st.at + 1, st.original, filtered, c, f, st.mods));
}
/** ServerFunctionManager.getGameLoopSender: the server at the world spawn, with a game master's rights, silent */
export function serverSource(g: Game): Source {
  const out: Output = { acceptsSuccess: () => false, acceptsFailure: () => false, informAdmins: () => false, send: () => {} };
  const s = g.worldSpawn ?? [0, 0, 0];
  return new Source(g, out, [s[0], s[1], s[2]], [0, 0], 'minecraft:overworld', 2, 'Server', 'Server', null, true);
}
/**
 * ServerFunctionManager.execute: a function run by the server (made ready with no arguments: a macro does not run), as a
 * run of its own (ExecutionContext.queueInitialFunctionCall)
 */
export function runAsServer(g: Game, f: McFunction, src: Source = serverSource(g)) {
  let lines: Compiled[];
  try { lines = instantiate(g, f, null); } catch (e) { if (e instanceof InstantiationError) return; throw e; }
  try { executeInContext(g, (ctx) => ctx.queueNext({ frame: ctx.topFrame(null), act: callFunction(lines, src.callback, false, src, f.id) })); }
  catch (e) { console.warn('Failed to execute function ' + f.id, e); }
}

// ---------------- the schedule (TimerQueue: by time, then in the order they were put in)
export interface Scheduled { name: string; time: number; seq: number }
export class Schedule {
  events: Scheduled[] = []; private seq = 0;
  schedule(name: string, time: number) { this.events.push({ name, time, seq: this.seq++ }); }
  /** TimerQueue.remove: every event of that name; how many there were */
  remove(name: string): number { const n = this.events.length; this.events = this.events.filter((e) => e.name !== name); return n - this.events.length; }
  /** TimerQueue.tick: those due, earliest first */
  due(now: number): Scheduled[] {
    const out = this.events.filter((e) => e.time <= now).sort((a, b) => a.time - b.time || a.seq - b.seq);
    if (out.length) this.events = this.events.filter((e) => e.time > now);
    return out;
  }
  save(): unknown { return this.events.map((e) => [e.name, e.time]); }
  load(d: unknown) { this.events = []; this.seq = 0; if (Array.isArray(d)) for (const e of d) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number') this.schedule(e[0], e[1]); }
}
export { ns as functionNs };
