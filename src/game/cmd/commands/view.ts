// /spectate (SpectateCommand) and /posteffect (PostEffectCommand): what the player sees through, and over its view.
import { command, Tracker, type Cmd } from '../engine';
import { getEntity, getPlayers, type Selector } from '../selector';
import type { Ent } from '../ents';

const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

// ---------------- /spectate
function spectate(c: Cmd, target: Ent | null, player: Ent): number {
  const g = c.g;
  if (target && target.ref === player.ref) throw c.fail('commands.spectate.self');
  if (!g.survival.spectator) throw c.fail('commands.spectate.not_spectator', player.display());
  // (EntityType.clientTrackingRange 0: a marker is never sent to anyone)
  if (target && target.type === 'marker') throw c.fail('commands.spectate.cannot_spectate', target.display());
  g.setCamera(target);
  if (target) c.ok('commands.spectate.success.started', false, target.display());
  else c.ok('commands.spectate.success.stopped', false);
  return 1;
}
const self = (c: Cmd): Ent => { const e = c.src.entity; if (!e?.isPlayer) throw c.fail('permissions.requires.player'); return e; };
command('spectate', (c) => spectate(c, null, self(c)));
command('spectate target', (c) => spectate(c, getEntity(c.get<Selector>('target'), c.src), self(c)));
command('spectate target player', (c) => spectate(c, getEntity(c.get<Selector>('target'), c.src), getEntity(c.get<Selector>('player'), c.src)));

// ---------------- /posteffect (ServerPlayer.addPostEffect, clearPostEffects, removePostEffect: kept with the player)
command('posteffect add targets posteffect', (c) => {
  const id = ns(c.get<string>('posteffect')), list = c.g.survival.postEffects, t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { const added = !list.includes(id); if (added) list.push(id); t.track(p, added); }
  return t.send(c, true, (p) => c.tr('commands.posteffect.add.success.single', id, p.display()), (n) => c.tr('commands.posteffect.add.success.multiple', id, n), () => c.fail('commands.posteffect.add.failed'));
});
command('posteffect clear targets', (c) => {
  const sv = c.g.survival, t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { const had = sv.postEffects.length > 0; sv.postEffects = []; t.track(p, had); }
  return t.send(c, true, (p) => c.tr('commands.posteffect.clear.success.single', p.display()), (n) => c.tr('commands.posteffect.clear.success.multiple', n), () => c.fail('commands.posteffect.clear.failed'));
});
command('posteffect list target', (c) => {
  const p = getEntity(c.get<Selector>('target'), c.src), list = c.g.survival.postEffects;
  if (!list.length) c.ok('commands.posteffect.list.empty', false, p.display());
  else c.ok('commands.posteffect.list.success', false, p.display(), list.length, list.join(', '));
  return list.length;
});
command('posteffect remove targets posteffect', (c) => {
  const id = ns(c.get<string>('posteffect')), sv = c.g.survival, t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { const i = sv.postEffects.indexOf(id); if (i >= 0) sv.postEffects.splice(i, 1); t.track(p, i >= 0); }
  return t.send(c, true, (p) => c.tr('commands.posteffect.remove.success.single', id, p.display()), (n) => c.tr('commands.posteffect.remove.success.multiple', id, n), () => c.fail('commands.posteffect.remove.failed'));
});
