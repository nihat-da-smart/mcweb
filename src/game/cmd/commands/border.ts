// /worldborder, as WorldBorderCommand runs it: on the border of the dimension the command runs in.
import { command, javaFixed, javaFloat, javaDouble, type Cmd } from '../engine';
import type { WC } from '../selector';
import { MAX_SIZE, MAX_CENTER, type WorldBorder } from '../../worldborder';

const f = Math.fround;
const borderOf = (c: Cmd): WorldBorder => c.g.borderOf(c.src.dim);
/** formatTicksToSeconds */
const secs = (ticks: number) => javaFixed(ticks / 20, 2);
/** (int) of a double or a float: towards zero, held to the int's range */
const toInt = (v: number) => (v !== v ? 0 : v >= 2147483647 ? 2147483647 : v <= -2147483648 ? -2147483648 : Math.trunc(v));

/** setSize: a new width at once, or over a time (from the width it has now) */
function setSize(c: Cmd, distance: number, ticks: number): number {
  const wb = borderOf(c), current = wb.getSize();
  if (current === distance) throw c.fail('commands.worldborder.set.failed.nochange');
  if (distance < 1) throw c.fail('commands.worldborder.set.failed.small');
  if (distance > MAX_SIZE) throw c.fail('commands.worldborder.set.failed.big', javaFloat(MAX_SIZE));
  const formatted = javaFixed(distance, 1);
  if (ticks > 0) {
    wb.lerpSizeBetween(current, distance, ticks, c.g.gameTime);
    c.ok(distance > current ? 'commands.worldborder.set.grow' : 'commands.worldborder.set.shrink', true, formatted, secs(ticks));
  } else {
    wb.setSize(distance);
    c.ok('commands.worldborder.set.immediate', true, formatted);
  }
  return toInt(distance - current);
}
command('worldborder set distance', (c) => setSize(c, c.get<number>('distance'), 0));
command('worldborder set distance time', (c) => setSize(c, c.get<number>('distance'), c.get<number>('time')));
// (add: the width it has now and the distance; with a time, the time a move under way has left and the time)
command('worldborder add distance', (c) => setSize(c, borderOf(c).getSize() + c.get<number>('distance'), 0));
command('worldborder add distance time', (c) => setSize(c, borderOf(c).getSize() + c.get<number>('distance'), borderOf(c).getLerpTime() + c.get<number>('time')));

// setCenter: the position as floats (Vec2Argument.getVec2), no further out than the largest centre
command('worldborder center pos', (c) => {
  const wb = borderOf(c), [wx, wz] = c.get<[WC, WC]>('pos'), p = c.src.pos;
  const x = f(wx.rel ? p[0] + wx.v : wx.v), z = f(wz.rel ? p[2] + wz.v : wz.v);
  if (wb.centerX === x && wb.centerZ === z) throw c.fail('commands.worldborder.center.failed');
  if (Math.abs(x) > MAX_CENTER || Math.abs(z) > MAX_CENTER) throw c.fail('commands.worldborder.set.failed.far', javaDouble(MAX_CENTER));
  wb.setCenter(x, z);
  c.ok('commands.worldborder.center.success', true, javaFixed(x, 2), javaFixed(z, 2));
  return 0;
});

command('worldborder damage amount damagePerBlock', (c) => {
  const wb = borderOf(c), v = c.get<number>('damagePerBlock');
  if (wb.damagePerBlock === v) throw c.fail('commands.worldborder.damage.amount.failed');
  wb.setDamagePerBlock(v);
  c.ok('commands.worldborder.damage.amount.success', true, javaFixed(v, 2));
  return toInt(v);
});
command('worldborder damage buffer distance', (c) => {
  const wb = borderOf(c), v = c.get<number>('distance');
  if (wb.safeZone === v) throw c.fail('commands.worldborder.damage.buffer.failed');
  wb.setSafeZone(v);
  c.ok('commands.worldborder.damage.buffer.success', true, javaFixed(v, 2));
  return toInt(v);
});

command('worldborder warning time time', (c) => {
  const wb = borderOf(c), t = c.get<number>('time');
  if (wb.warningTime === t) throw c.fail('commands.worldborder.warning.time.failed');
  wb.setWarningTime(t);
  c.ok('commands.worldborder.warning.time.success', true, secs(t));
  return t;
});
command('worldborder warning distance distance', (c) => {
  const wb = borderOf(c), d = c.get<number>('distance');
  if (wb.warningBlocks === d) throw c.fail('commands.worldborder.warning.distance.failed');
  wb.setWarningBlocks(d);
  c.ok('commands.worldborder.warning.distance.success', true, d);
  return d;
});

// getSize: the width to whole blocks; the result is the width rounded
command('worldborder get', (c) => {
  const size = borderOf(c).getSize();
  c.ok('commands.worldborder.get', false, javaFixed(size, 0));
  return Math.floor(size + 0.5);
});
