// /forceload (ForceLoadCommand): chunks of the dimension the source is in kept loaded and ticking, 256 at a time at most.
import { command, Tracker, type Cmd } from '../engine';
import type { WC } from '../selector';

/** ChunkPos.toString */
const chunkText = (x: number, z: number) => `[${x}, ${z}]`;
/** ColumnPosArgument.getColumnPos: the block column the coordinates fall in */
function column(c: Cmd, name: string): [number, number] {
  const [wx, wz] = c.get<[WC, WC]>(name), p = c.src.pos;
  return [Math.floor(wx.rel ? p[0] + wx.v : wx.v), Math.floor(wz.rel ? p[2] + wz.v : wz.v)];
}
function change(c: Cmd, from: [number, number], to: [number, number], add: boolean): number {
  const x0 = Math.min(from[0], to[0]), z0 = Math.min(from[1], to[1]), x1 = Math.max(from[0], to[0]), z1 = Math.max(from[1], to[1]);
  if (x0 < -30000000 || z0 < -30000000 || x1 >= 30000000 || z1 >= 30000000) throw c.fail('argument.pos.outofworld');
  const cx0 = x0 >> 4, cz0 = z0 >> 4, cx1 = x1 >> 4, cz1 = z1 >> 4, n = (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
  if (n > 256) throw c.fail('commands.forceload.toobig', 256, n);
  const w = c.g.world, dim = c.g.dim, t = new Tracker<[number, number]>();
  for (let x = cx0; x <= cx1; x++) for (let z = cz0; z <= cz1; z++) t.track([x, z], w.setForced(x, z, add));
  const min = chunkText(cx0, cz0), max = chunkText(cx1, cz1);
  return add
    ? t.send(c, true, (p) => c.tr('commands.forceload.added.single', chunkText(p[0], p[1]), dim), (k) => c.tr('commands.forceload.added.multiple', k, dim, min, max), () => c.fail('commands.forceload.added.failure'))
    : t.send(c, true, (p) => c.tr('commands.forceload.removed.single', chunkText(p[0], p[1]), dim), (k) => c.tr('commands.forceload.removed.multiple', k, dim, min, max), () => c.fail('commands.forceload.removed.failure'));
}
command('forceload add from', (c) => { const f = column(c, 'from'); return change(c, f, f, true); });
command('forceload add from to', (c) => change(c, column(c, 'from'), column(c, 'to'), true));
command('forceload remove from', (c) => { const f = column(c, 'from'); return change(c, f, f, false); });
command('forceload remove from to', (c) => change(c, column(c, 'from'), column(c, 'to'), false));
command('forceload remove all', (c) => {
  const w = c.g.world;
  for (const k of [...w.forced]) { const [x, z] = k.split(',').map(Number); w.setForced(x, z, false); }
  c.ok('commands.forceload.removed.all', true, c.g.dim);
  return 0;
});
// (the list in the order of ChunkPos.pack: by z, then by x as an unsigned number)
command('forceload query', (c) => {
  const w = c.g.world, dim = c.g.dim, n = w.forced.size;
  if (!n) { c.src.sendFailure(c.tr('commands.forceload.added.none', dim)); return 0; }
  const list = [...w.forced].map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || (a[0] >>> 0) - (b[0] >>> 0)).map(([x, z]) => chunkText(x, z)).join(', ');
  if (n === 1) c.ok('commands.forceload.list.single', false, dim, list);
  else c.ok('commands.forceload.list.multiple', false, n, dim, list);
  return n;
});
command('forceload query pos', (c) => {
  const [x, z] = column(c, 'pos'), cx = x >> 4, cz = z >> 4, dim = c.g.dim;
  if (!c.g.world.forced.has(cx + ',' + cz)) throw c.fail('commands.forceload.query.failure', chunkText(cx, cz), dim);
  c.ok('commands.forceload.query.success', false, chunkText(cx, cz), dim);
  return 1;
});
