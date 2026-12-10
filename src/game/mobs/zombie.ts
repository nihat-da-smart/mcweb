// What every kind of zombie shares beyond its goals (Zombie.finalizeSpawn, handleAttributes, hurtServer, setCanBreakDoors):
// the chance to call for help when hurt on Hard, the rare leader with much more health, and breaking doors on Hard.
import type { Mob, HurtSource } from './entity';
import { BreakDoorGoal } from './illager';

const f = Math.fround;
/**
 * Zombie.finalizeSpawn (whether it can break doors) and handleAttributes: its chance to call for help (up to a tenth; none
 * for a zombified piglin), now and then a longer follow range, and where the regional difficulty is high a leader once in
 * a while, with two to five times the health, much more help and doors to break
 */
export function zombieAttributes(m: Mob, ownChance = true) {
  const sp = m.specialMultiplier(), d = m.data;
  if (m.rnd.float() < sp * 0.1) d.breakDoors = true;
  d.reinf = ownChance ? m.rnd.double() * f(0.1) : 0;
  const fr = m.rnd.double() * 1.5 * sp; if (fr > 1) d.followMul = 1 + fr;
  if (m.rnd.float() < sp * 0.05) {
    d.reinfLeader = m.rnd.double() * 0.25 + 0.5; d.healthMul = 1 + m.rnd.double() * 3 + 1;
    m.health = m.maxHealth;
    d.breakDoors = true;
  }
}
/** Attributes.SPAWN_REINFORCEMENTS_CHANCE: its own, a leader's bonus and what calling (or being called) took off it */
const reinforcementChance = (m: Mob) => Math.min(Math.max((m.data.reinf ?? 0) + (m.data.reinfLeader ?? 0) + (m.data.reinfCharge ?? 0), 0), 1);
/** Zombie.hurtServer: on Hard, with a target (or whoever hurt it), now and then another of its kind turns up to help */
export function zombieOnHurt(m: Mob, _type: string, _amount: number, src: HurtSource | null) {
  const w = m.world, by = src?.by, t = m.target ?? (by && by.alive ? by : null);
  if (!t || w.difficultyId() !== 3 || !w.spawningMonsters() || !(m.rnd.float() < reinforcementChance(m))) return;
  w.reinforce?.(m, t);
}
/** Zombie.setCanBreakDoors: the door goal (it does nothing for one that cannot), and paths that go through wooden doors */
export function zombieDoorGoal(m: Mob) {
  m.goals.add(1, new BreakDoorGoal(m, () => !!m.data.breakDoors && m.world.difficultyId() === 3));
}
/** (the path finder learns about doors from the saved flag as well) */
export function zombieTick(m: Mob) { if (m.data.breakDoors && !m.nav.canOpenDoors) m.nav.canOpenDoors = true; }
