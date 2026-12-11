// /waypoint (WaypointCommand): the waypoints of the dimension, and the icon a living thing shows on the locator bar.
import { command, type Cmd } from '../engine';
import { getEntity, type Selector } from '../selector';
import type { Ent } from '../ents';
import { Mob } from '../../mobs/entity';
import { kindBase } from '../../attributes';
import { TEAM_RGB, type WaypointIcon } from '../../waypoints';

const CODES: Record<string, string> = { black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5', gold: '6', gray: '7', dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c', light_purple: 'd', yellow: 'e', white: 'f' };
/** WaypointArgument.getWaypoint: a living thing (the player, a mob, an armour stand) */
function waypoint(c: Cmd): { e: Ent; icon: () => WaypointIcon; set: (i: WaypointIcon) => void } {
  const e = getEntity(c.get<Selector>('waypoint'), c.src), g = c.g;
  if (e.isPlayer) return { e, icon: () => g.survival.waypointIcon, set: (i) => { g.survival.waypointIcon = i; } };
  if (e.ref instanceof Mob) {
    const m = e.ref;
    return { e, icon: () => (m.data.waypoint ?? {}) as WaypointIcon, set: (i) => { if (i.style === undefined && i.color === undefined) delete m.data.waypoint; else m.data.waypoint = i; } };
  }
  throw c.fail('argument.waypoint.invalid');
}
command('waypoint modify waypoint color color', (c) => {
  const w = waypoint(c), name = c.get<string>('color'), rgb = TEAM_RGB[name] ?? 0xffffff;
  w.set({ ...w.icon(), color: rgb });
  c.ok('commands.waypoint.modify.color', false, '§' + (CODES[name] ?? 'f') + name + '§r');
  return 0;
});
command('waypoint modify waypoint color hex color', (c) => {
  const w = waypoint(c), rgb = c.get<number>('color') & 0xffffff;
  w.set({ ...w.icon(), color: rgb });
  c.ok('commands.waypoint.modify.color', false, rgb.toString(16).toUpperCase().padStart(6, '0'));
  return 0;
});
command('waypoint modify waypoint color reset', (c) => {
  const w = waypoint(c), { color: _drop, ...rest } = w.icon(); w.set(rest);
  c.ok('commands.waypoint.modify.color.reset', false);
  return 0;
});
command('waypoint modify waypoint style reset', (c) => {
  const w = waypoint(c), { style: _drop, ...rest } = w.icon(); w.set(rest);
  c.ok('commands.waypoint.modify.style', false);
  return 0;
});
command('waypoint modify waypoint style set style', (c) => {
  const w = waypoint(c), id = c.get<string>('style'), style = id.includes(':') ? id : 'minecraft:' + id;
  w.set({ ...w.icon(), style: style === 'minecraft:default' ? undefined : style });
  c.ok('commands.waypoint.modify.style', false);
  return 0;
});
// (ServerWaypointManager.transmitters: what transmits in this dimension, the player among them)
command('waypoint list', (c) => {
  const g = c.g, dim = g.dim, names: string[] = [];
  if (g.survival.attribute('waypoint_transmit_range', kindBase('player', 'waypoint_transmit_range') ?? 6.0e7) > 0) names.push(g.cmdEntities.player().display());
  for (const m of g.mobs.list) if (!m.removed && m.alive && m.hasOwnAttrs && m.attrValue('waypoint_transmit_range') > 0) names.push(g.cmdEntities.mob(m).display());
  if (!names.length) { c.ok('commands.waypoint.list.empty', false, dim); return 0; }
  c.ok('commands.waypoint.list.success', false, names.length, dim, names.join(', '));
  return names.length;
});
