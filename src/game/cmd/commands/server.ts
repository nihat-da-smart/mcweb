// The server's own commands that a browser can run (or fail as a server without the feature would): /stopwatch
// (StopwatchCommand), /debug start and stop (DebugCommand's tick profiler), /jfr (JfrCommand, with no flight recorder),
// /publish (PublishCommand: no local game can be hosted from a page) and /fetchprofile (FetchProfileCommand: offline).
import { command, customCommand, callFunction, handleError, javaDouble, javaFixed, Tracker, type Cmd, type Compiled, type Tracer } from '../engine';
import { resolveFunctions, instantiate, InstantiationError } from '../functions';
import { CmdError, type Output } from '../source';
import { CSE, type FunctionArg } from '../../brigadier';
import { getEntity, type Selector } from '../selector';
import { profileResolver } from '../../../net/profiles';
import { now } from '../../stopwatches';

// ---------------- /stopwatch: real time, kept with the world as the milliseconds run so far (Stopwatches)
const stopwatchOf = (c: Cmd) => { const id = c.get<string>('id'), s = c.g.stopwatches.map.get(id); if (!s) throw c.fail('commands.stopwatch.does_not_exist', id); return { id, s }; };
command('stopwatch create id', (c) => {
  const id = c.get<string>('id'), m = c.g.stopwatches.map;
  if (m.has(id)) throw c.fail('commands.stopwatch.already_exists', id);
  m.set(id, { created: now(), accumulated: 0 });
  c.ok('commands.stopwatch.create.success', true, id);
  return 1;
});
function query(c: Cmd, scale: number): number {
  const { id, s } = stopwatchOf(c), secs = c.g.stopwatches.elapsed(s) / 1000;
  c.ok('commands.stopwatch.query', true, id, javaDouble(secs));
  const v = secs * scale;
  return v !== v ? 0 : v >= 2147483647 ? 2147483647 : v <= -2147483648 ? -2147483648 : Math.trunc(v);
}
command('stopwatch query id', (c) => query(c, 1));
command('stopwatch query id scale', (c) => query(c, c.get<number>('scale')));
command('stopwatch restart id', (c) => {
  const { id } = stopwatchOf(c);
  c.g.stopwatches.map.set(id, { created: now(), accumulated: 0 });
  c.ok('commands.stopwatch.restart.success', true, id);
  return 1;
});
command('stopwatch remove id', (c) => {
  const { id } = stopwatchOf(c);
  c.g.stopwatches.map.delete(id);
  c.ok('commands.stopwatch.remove.success', true, id);
  return 1;
});

// ---------------- /debug: the tick profiler (how long it ran, how many ticks, how many a second)
command('debug start', (c) => {
  const g = c.g;
  if (g.profiling) throw c.fail('commands.debug.alreadyRunning');
  g.profiling = { start: performance.now(), ticks: g.serverTicks };
  c.ok('commands.debug.started', true);
  return 0;
});
command('debug stop', (c) => {
  const g = c.g, p = g.profiling;
  if (!p) throw c.fail('commands.debug.notRunning');
  g.profiling = null;
  const seconds = (performance.now() - p.start) / 1000, ticks = g.serverTicks - p.ticks, tps = ticks / seconds;
  c.ok('commands.debug.stopped', true, javaFixed(seconds, 2), ticks, javaFixed(tps, 2));
  return Math.trunc(tps);
});

// ---------------- /debug function: the run of functions written down, line by line, to a file (DebugCommand.Tracer)
class TraceFile implements Tracer {
  private text = ''; private lastIndent = 0; private waiting = false;
  constructor(readonly name: string) {}
  raw(s: string) { this.text += s; }
  private indentAndSave(v: number) { this.printIndent(v); this.lastIndent = v; }
  private printIndent(v: number) { for (let i = 0; i < v + 1; i++) this.text += '    '; }
  private newLine() { if (this.waiting) { this.text += '\n'; this.waiting = false; } }
  onCommand(depth: number, command: string) { this.newLine(); this.indentAndSave(depth); this.text += '[C] ' + command; this.waiting = true; }
  onReturn(depth: number, command: string, result: number) {
    if (this.waiting) { this.text += ' -> ' + result + '\n'; this.waiting = false; }
    else { this.indentAndSave(depth); this.text += '[R = ' + result + '] ' + command + '\n'; }
  }
  onCall(depth: number, id: string, size: number) { this.newLine(); this.indentAndSave(depth); this.text += '[F] ' + id + ' size=' + size + '\n'; }
  // (as in the game, no line ends after an error: what comes next goes on the same line)
  onError(message: string) { this.newLine(); this.indentAndSave(this.lastIndent + 1); this.text += '[E] ' + plain(message); }
  message(m: string) { this.newLine(); this.printIndent(this.lastIndent + 1); this.text += '[M] ' + plain(m) + '\n'; }
  /** the file is done: it is saved as a download (the game's debug folder) */
  close() {
    const url = URL.createObjectURL(new Blob([this.text], { type: 'text/plain' })), a = document.createElement('a');
    a.href = url; a.download = this.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
const plain = (s: string) => s.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, '');
/** Util.getFilenameFormattedDateTime */
function fileDateTime(): string {
  const d = new Date(), z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`;
}
/**
 * DebugCommand.TraceCustomExecutor: not under /return run nor inside a trace; the functions made ready and each called
 * from a source whose messages go to the trace (with no more than a game master's rights), then how many commands were
 * traced to which file
 */
customCommand('debug function name', (c, ctx, frame) => {
  try {
    if (c.isReturn) throw c.fail('commands.debug.function.noReturnRun');
    if (ctx.tracer) throw c.fail('commands.debug.function.noRecursion');
    const fns = resolveFunctions(c.g, c.get<FunctionArg>('name')), name = 'debug-trace-' + fileDateTime() + '.txt', t = new TraceFile(name), tracker = new Tracker<string>();
    ctx.tracer = t;
    const out: Output = { acceptsSuccess: () => true, acceptsFailure: () => true, informAdmins: () => false, send: (m) => t.message(m) };
    const fsrc = c.src.withOutput(out).withPermission(Math.min(c.src.perm, 2));
    for (const f of fns) {
      let lines: Compiled[];
      try { lines = instantiate(c.g, f, null); } catch (e) { if (!(e instanceof InstantiationError)) throw e; c.src.sendFailure(e.message); continue; }
      const call = callFunction(lines, null, false, fsrc, f.id);
      ctx.next(frame, (cx, fr) => { t.raw(f.id + '\n'); call(cx, fr); });
      tracker.track(f.id, lines.length);
    }
    const src = c.src;
    ctx.next(frame, () => src.sendSuccess(() => tracker.dispatch(true, (id) => c.tr('commands.debug.function.success.single', tracker.total, id, name), (n) => c.tr('commands.debug.function.success.multiple', tracker.total, n, name)), true));
  } catch (e) {
    if (!(e instanceof CmdError || e instanceof CSE)) throw e;
    handleError(c.src, e.message, c.forked);
    c.src.callback?.(false, 0);
  }
});

// ---------------- /jfr: there is no flight recorder (JvmProfiler.NoOpProfiler)
command('jfr start', (c) => { throw c.fail('commands.jfr.start.failed'); });
command('jfr stop', (c) => { throw c.fail('commands.jfr.dump.failed', "Attempted to stop Flight Recorder, but it's not supported on this JVM"); });

// ---------------- /publish: a page cannot open a port to the local network (MinecraftServer.publishServer fails)
command(['publish', 'publish allowCommands', 'publish allowCommands port'], (c) => { throw c.fail('commands.publish.failed'); });
// /unpublish (UnpublishCommand): nothing was ever published
command('unpublish', (c) => { throw c.fail('commands.unpublish.notPublished'); });

// ---------------- /fetchprofile: a profile looked up by name or id (Mojang's services, through the page's bridge), or an
// entity's; the actions that follow it (copying the profile, a head, a mannequin, the head as text) as the labels they show
const profileActions = (c: Cmd, name: string) => {
  const label = (k: string, ...a: string[]) => '§a[' + c.tr(k, ...a) + '§a]§r';
  return [label('commands.fetchprofile.copy_component'), label('commands.fetchprofile.give_item'), label('commands.fetchprofile.summon_mannequin'), label('commands.fetchprofile.copy_text', '§f' + name)].join(' ');
};
command('fetchprofile name name', (c) => {
  const src = c.src, name = c.get<string>('name');
  // (resolved off the server thread; the answer comes later)
  void profileResolver.fetchByName(name).then((p) => {
    if (p) src.sendSuccess(() => c.tr('commands.fetchprofile.name.success', name, profileActions(c, p.name)), false);
    else src.sendFailure(c.tr('commands.fetchprofile.name.failure', name));
  });
  return 1;
});
command('fetchprofile id id', (c) => {
  // (UUID.toString: each part as long as it should be)
  const src = c.src, id = c.get<string>('id').split('-').map((p, i) => p.padStart([8, 4, 4, 4, 12][i], '0')).join('-');
  void profileResolver.fetchById(id).then((p) => {
    if (p) src.sendSuccess(() => c.tr('commands.fetchprofile.id.success', id, profileActions(c, p.name)), false);
    else src.sendFailure(c.tr('commands.fetchprofile.id.failure', id));
  });
  return 1;
});
command('fetchprofile entity entity', (c) => {
  const e = getEntity(c.get<Selector>('entity'), c.src);
  if (!e.isPlayer && e.type !== 'mannequin') throw c.fail('commands.fetchprofile.no_profile', e.display());
  c.ok('commands.fetchprofile.entity.success', false, e.display(), profileActions(c, e.name()));
  return 1;
});
