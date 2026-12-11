// /tick, as TickCommand runs it: the world's tick rate, freezing it, stepping it on and sprinting.
import { command, javaFixed, type Cmd } from '../engine';

const f = Math.fround;
/** nanosToMilisString: a time in nanoseconds as milliseconds to one place */
const ms1 = (nanos: number) => javaFixed(f(f(nanos) / f(1e6)), 1);

command('tick rate rate', (c) => {
  const rate = c.get<number>('rate');
  c.g.tickRate.setRate(rate);
  c.ok('commands.tick.rate.success', true, javaFixed(rate, 1));
  return Math.trunc(rate);
});
command('tick query', (c) => {
  const tr = c.g.tickRate, busy = ms1(tr.averageNanos()), rate = javaFixed(tr.rate, 1);
  if (tr.isSprinting()) {
    c.ok('commands.tick.status.sprinting', false);
    c.ok('commands.tick.query.rate.sprinting', false, rate, busy);
  } else {
    if (tr.frozen) c.ok('commands.tick.status.frozen', false);
    else if (tr.nanosPerTick < tr.averageNanos()) c.ok('commands.tick.status.lagging', false);
    else c.ok('commands.tick.status.running', false);
    c.ok('commands.tick.query.rate.running', false, rate, busy, ms1(tr.nanosPerTick));
  }
  const s = tr.sortedNanos();
  c.ok('commands.tick.query.percentiles', false, ms1(s[s.length >> 1]), ms1(s[Math.trunc(s.length * 0.95)]), ms1(s[Math.trunc(s.length * 0.99)]), s.length);
  return Math.trunc(tr.rate);
});
function sprint(c: Cmd, time: number): number {
  if (c.g.tickRate.sprint(time)) c.ok('commands.tick.sprint.stop.success', true);
  c.ok('commands.tick.status.sprinting', true);
  return 1;
}
command('tick sprint time', (c) => sprint(c, c.get<number>('time')));
command('tick sprint stop', (c) => {
  if (!c.g.tickRate.stopSprinting()) throw c.fail('commands.tick.sprint.stop.fail');
  c.ok('commands.tick.sprint.stop.success', true);
  return 1;
});
/** setFreeze: freezing ends a sprint or a step first */
function setFreeze(c: Cmd, freeze: boolean): number {
  const tr = c.g.tickRate;
  if (freeze) { if (tr.isSprinting()) tr.stopSprinting(); if (tr.stepTicks > 0) tr.stopStepping(); }
  tr.frozen = freeze;
  c.ok(freeze ? 'commands.tick.status.frozen' : 'commands.tick.status.running', true);
  return freeze ? 1 : 0;
}
command('tick freeze', (c) => setFreeze(c, true));
command('tick unfreeze', (c) => setFreeze(c, false));
function step(c: Cmd, ticks: number): number {
  if (!c.g.tickRate.stepIfFrozen(ticks)) throw c.fail('commands.tick.step.fail');
  c.ok('commands.tick.step.success', true, ticks);
  return 1;
}
command('tick step', (c) => step(c, 1));
command('tick step time', (c) => step(c, c.get<number>('time')));
command('tick step stop', (c) => {
  if (!c.g.tickRate.stopStepping()) throw c.fail('commands.tick.step.stop.fail');
  c.ok('commands.tick.step.stop.success', true);
  return 1;
});
