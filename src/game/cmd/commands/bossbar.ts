// /bossbar, as BossBarCommands runs it: the world's custom boss bars.
import { command, formatList, type Cmd } from '../engine';
import { getOptionalPlayers, type Selector } from '../selector';
import { withHover } from '../../../ui/hover';
import { BAR_COLORS, BAR_STYLES, BAR_TEXT, type CustomBar } from '../../bossbars';
import type { Ent } from '../ents';

/** CustomBossEvent.getDisplayName: the name in brackets, all in the bar's colour, its id shown when pointed at */
function shown(b: CustomBar): string {
  const col = '§' + BAR_TEXT[b.color];
  return col + '[' + withHover('bossbar:' + b.id, b.id, b.name + '§r' + col) + ']§r';
}
/** getBossBar: the bar the id names */
function barOf(c: Cmd): CustomBar {
  const id = c.get<string>('id'), b = c.g.customBars.get(id);
  if (!b) throw c.fail('commands.bossbar.unknown', id);
  return b;
}
/** the players a bar is shown to, as they are online (the one player, if listed) */
function online(c: Cmd, b: CustomBar): Ent[] { const me = c.g.cmdEntities.player(); return b.players.has(me.uuid) ? [me] : []; }

command('bossbar add id name', (c) => {
  const bars = c.g.customBars, id = c.get<string>('id');
  if (bars.get(id)) throw c.fail('commands.bossbar.create.failed', id);
  const b = bars.create(id, c.text('name'));
  c.ok('commands.bossbar.create.success', true, shown(b));
  return bars.size;
});
command('bossbar remove id', (c) => {
  const bars = c.g.customBars, b = barOf(c);
  b.players.clear(); bars.remove(b);
  c.ok('commands.bossbar.remove.success', true, shown(b));
  return bars.size;
});
command('bossbar list', (c) => {
  const list = c.g.customBars.list();
  if (!list.length) c.ok('commands.bossbar.list.bars.none', false);
  else c.ok('commands.bossbar.list.bars.some', false, list.length, formatList(list.map(shown)));
  return list.length;
});

command('bossbar get id value', (c) => { const b = barOf(c); c.ok('commands.bossbar.get.value', true, shown(b), b.value); return b.value; });
command('bossbar get id max', (c) => { const b = barOf(c); c.ok('commands.bossbar.get.max', true, shown(b), b.max); return b.max; });
command('bossbar get id visible', (c) => {
  const b = barOf(c);
  c.ok(b.visible ? 'commands.bossbar.get.visible.visible' : 'commands.bossbar.get.visible.hidden', true, shown(b));
  return b.visible ? 1 : 0;
});
command('bossbar get id players', (c) => {
  const b = barOf(c), on = online(c, b);
  if (!on.length) c.ok('commands.bossbar.get.players.none', true, shown(b));
  else c.ok('commands.bossbar.get.players.some', true, shown(b), on.length, formatList(on.map((e) => e.display())));
  return on.length;
});

command('bossbar set id name name', (c) => {
  const b = barOf(c), name = c.text('name');
  if (b.name === name) throw c.fail('commands.bossbar.set.name.unchanged');
  b.name = name; c.g.customBars.dirty = true;
  c.ok('commands.bossbar.set.name.success', true, shown(b));
  return 0;
});
for (const color of BAR_COLORS) command(`bossbar set id color ${color}`, (c) => {
  const b = barOf(c);
  if (b.color === color) throw c.fail('commands.bossbar.set.color.unchanged');
  b.color = color; c.g.customBars.dirty = true;
  c.ok('commands.bossbar.set.color.success', true, shown(b));
  return 0;
});
for (const style of BAR_STYLES) command(`bossbar set id style ${style}`, (c) => {
  const b = barOf(c);
  if (b.style === style) throw c.fail('commands.bossbar.set.style.unchanged');
  b.style = style; c.g.customBars.dirty = true;
  c.ok('commands.bossbar.set.style.success', true, shown(b));
  return 0;
});
command('bossbar set id value value', (c) => {
  const b = barOf(c), v = c.get<number>('value');
  if (b.value === v) throw c.fail('commands.bossbar.set.value.unchanged');
  c.g.customBars.setValue(b, v);
  c.ok('commands.bossbar.set.value.success', true, shown(b), v);
  return v;
});
command('bossbar set id max max', (c) => {
  const b = barOf(c), v = c.get<number>('max');
  if (b.max === v) throw c.fail('commands.bossbar.set.max.unchanged');
  c.g.customBars.setMax(b, v);
  c.ok('commands.bossbar.set.max.success', true, shown(b), v);
  return v;
});
command('bossbar set id visible visible', (c) => {
  const b = barOf(c), v = c.get<boolean>('visible');
  if (b.visible === v) throw c.fail(v ? 'commands.bossbar.set.visibility.unchanged.visible' : 'commands.bossbar.set.visibility.unchanged.hidden');
  b.visible = v; c.g.customBars.dirty = true;
  c.ok(v ? 'commands.bossbar.set.visible.success.visible' : 'commands.bossbar.set.visible.success.hidden', true, shown(b));
  return 0;
});
/** setPlayers: the bar is shown to these players and no others (no change is an error) */
function setPlayers(c: Cmd, targets: Ent[]): number {
  const b = barOf(c), want = new Set(targets.map((e) => e.uuid));
  const changed = [...b.players].some((u) => !want.has(u)) || [...want].some((u) => !b.players.has(u));
  if (!changed) throw c.fail('commands.bossbar.set.players.unchanged');
  b.players = want; c.g.customBars.dirty = true;
  if (!b.players.size) c.ok('commands.bossbar.set.players.success.none', true, shown(b));
  else c.ok('commands.bossbar.set.players.success.some', true, shown(b), targets.length, formatList(targets.map((e) => e.display())));
  return online(c, b).length;
}
command('bossbar set id players', (c) => setPlayers(c, []));
command('bossbar set id players targets', (c) => setPlayers(c, getOptionalPlayers(c.get<Selector>('targets'), c.src)));
