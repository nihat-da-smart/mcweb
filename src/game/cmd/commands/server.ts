// The server's own commands that a browser can run (or fail as a server without the feature would): /stopwatch
// (StopwatchCommand), /debug start and stop (DebugCommand's tick profiler), /jfr (JfrCommand, with no flight recorder),
// /publish (PublishCommand: no local game can be hosted from a page) and /fetchprofile (FetchProfileCommand: offline).
import { command, javaDouble, javaFixed, type Cmd } from '../engine';
import { getEntity, type Selector } from '../selector';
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

// ---------------- /jfr: there is no flight recorder (JvmProfiler.NoOpProfiler)
command('jfr start', (c) => { throw c.fail('commands.jfr.start.failed'); });
command('jfr stop', (c) => { throw c.fail('commands.jfr.dump.failed', "Attempted to stop Flight Recorder, but it's not supported on this JVM"); });

// ---------------- /publish: a page cannot open a port to the local network (MinecraftServer.publishServer fails)
command(['publish', 'publish allowCommands', 'publish allowCommands port'], (c) => { throw c.fail('commands.publish.failed'); });
// /unpublish (UnpublishCommand): nothing was ever published
command('unpublish', (c) => { throw c.fail('commands.unpublish.notPublished'); });

// ---------------- /fetchprofile: no profile service can be reached; the player and mannequins have their own profiles
command('fetchprofile name name', (c) => {
  const src = c.src, name = c.get<string>('name');
  // (resolved off the server thread; the answer comes later)
  setTimeout(() => src.sendFailure(c.tr('commands.fetchprofile.name.failure', name)), 0);
  return 1;
});
command('fetchprofile id id', (c) => {
  // (UUID.toString: each part as long as it should be)
  const src = c.src, id = c.get<string>('id').split('-').map((p, i) => p.padStart([8, 4, 4, 4, 12][i], '0')).join('-');
  setTimeout(() => src.sendFailure(c.tr('commands.fetchprofile.id.failure', id)), 0);
  return 1;
});
command('fetchprofile entity entity', (c) => {
  const e = getEntity(c.get<Selector>('entity'), c.src);
  if (!e.isPlayer && e.type !== 'mannequin') throw c.fail('commands.fetchprofile.no_profile', e.display());
  // the actions (copying the profile, a head, a mannequin, the head as text), as the labels they show
  const label = (k: string, ...a: string[]) => '§a[' + c.tr(k, ...a) + '§a]§r';
  const actions = [label('commands.fetchprofile.copy_component'), label('commands.fetchprofile.give_item'), label('commands.fetchprofile.summon_mannequin'), label('commands.fetchprofile.copy_text', '§f' + e.name())].join(' ');
  c.ok('commands.fetchprofile.entity.success', false, e.display(), actions);
  return 1;
});
