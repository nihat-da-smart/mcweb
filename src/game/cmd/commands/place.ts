// PlaceCommand: a configured feature placed in the live world (worked out on a generator worker over the chunks around it,
// so its message comes when the worker answers).
import { command, type Cmd } from '../engine';
import type { ResourceOrId } from '../../brigadier';
import { loadedBlockPos } from './data';

command(['place feature feature', 'place feature feature pos'], (c: Cmd) => {
  const g = c.g, arg = c.get<ResourceOrId>('feature');
  const p = c.has('pos') ? loadedBlockPos(c, 'pos') : c.src.pos.map(Math.floor);
  // (the chunks around it must be there: the feature may reach into them)
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (!g.world.isLoaded(((p[0] >> 4) + dx) << 4, ((p[2] >> 4) + dz) << 4)) throw c.fail('argument.pos.unloaded');
  const job = g.world.placeFeature((arg.id ?? arg.inline) as string, p[0], p[1], p[2], []);
  if (!job) throw c.fail('argument.pos.unloaded');
  const w0 = g.world, src = c.src;
  void job.then((res) => {
    if (g.world !== w0) return;
    if (!res.ok) { src.sendFailure(c.tr('commands.place.feature.failed')); return; }
    for (let k = 0; k < res.writes.length; k += 4) g.sim.setBlock(res.writes[k], res.writes[k + 1], res.writes[k + 2], res.writes[k + 3], 3);
    if (res.bes?.length) g.survival.blockEntities.fromStructure(res.bes);
    src.sendSuccess(() => (arg.id ? c.tr('commands.place.feature.success', arg.id, p[0], p[1], p[2]) : c.tr('commands.place.feature.success.inline', p[0], p[1], p[2])), true);
  });
  return 1;
});
