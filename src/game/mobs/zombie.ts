// What every kind of zombie shares beyond its goals (Zombie.finalizeSpawn, handleAttributes, hurtServer, setCanBreakDoors):
// the chance to call for help when hurt on Hard, the rare leader with much more health, and breaking doors on Hard.
import type { Mob, HurtSource } from './entity';
import { BreakDoorGoal, woodenDoor } from './illager';
import { Goal, MOVE, landRandomPosScored, defaultRandomPosTowards } from './goals';
import type { Path } from './path';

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
/**
 * MoveThroughVillageGoal (Zombie.addBehaviourGoals, priority 6, at night only): near a village, to a claimed point of interest
 * of it not visited lately (the last fifteen are skipped), picked from a random spot on land that is in the village (the
 * one nearest the zombie of those near the spots); a path that goes through a wooden door ends at the door (for one that
 * breaks doors to break it). Done within four blocks of the point, or when the path ends.
 */
export class MoveThroughVillageGoal extends Goal {
  private poi: number[] | null = null; private visited: number[][] = []; private path: Path | null = null;
  constructor(private m: Mob, private speed: number, private distance: number, private doors: () => boolean) { super(); this.flags = MOVE; }
  private notVisited = (p: number[]) => !this.visited.some((v) => v[0] === p[0] && v[1] === p[1] && v[2] === p[2]);
  canUse() {
    const m = this.m, h = m.world.raids; if (!h?.villagePoi || !h.sectionsToVillage) return false;
    if (this.visited.length > 15) this.visited.shift();
    if (m.world.brightOutside()) return false;
    const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    if (h.sectionsToVillage(bx, by, bz, 6) > 6) return false;
    // (LandRandomPos.getPos scored by how near the zombie the point of interest found from the spot is)
    const at = landRandomPosScored(m, 15, 7, (p) => {
      if (!h.isVillage(p[0], p[1], p[2])) return -Infinity;
      const q = h.villagePoi!(p[0], p[1], p[2], 10, this.notVisited);
      return q ? -((q[0] - bx) ** 2 + (q[1] - by) ** 2 + (q[2] - bz) ** 2) : -Infinity;
    });
    if (!at) return false;
    const poi = h.villagePoi(Math.floor(at[0]), Math.floor(at[1]), Math.floor(at[2]), 10, this.notVisited);
    if (!poi) return false;
    this.poi = poi;
    const nav = m.nav, was = nav.canOpenDoors; nav.canOpenDoors = this.doors();
    let path = nav.createPath(poi[0], poi[1], poi[2], 0);
    nav.canOpenDoors = was;
    if (!path) {
      const t = defaultRandomPosTowards(m, 10, 7, poi[0] + 0.5, poi[1], poi[2] + 0.5, Math.PI / 2);
      if (!t) return false;
      nav.canOpenDoors = this.doors(); path = nav.createPath(t[0], t[1], t[2], 0); nav.canOpenDoors = was;
      if (!path) return false;
    }
    // (up to the first wooden door on the way)
    for (const n of path.nodes) if (woodenDoor(m.world, n.x, n.y + 1, n.z)) { path = nav.createPath(n.x, n.y, n.z, 0); break; }
    this.path = path;
    return path !== null;
  }
  private near(d: number) { const m = this.m, p = this.poi!; return (p[0] + 0.5 - m.x) ** 2 + (p[1] + 0.5 - m.y) ** 2 + (p[2] + 0.5 - m.z) ** 2 < d * d; }
  canContinue() { const m = this.m; return !m.nav.isDone() && !this.near(m.width + this.distance); }
  start() { this.m.nav.moveToPath(this.path, this.speed); }
  stop() { if (this.poi && (this.m.nav.isDone() || this.near(this.distance))) this.visited.push(this.poi); }
}
/** (the path finder learns about doors from the saved flag as well) */
export function zombieTick(m: Mob) { if (m.data.breakDoors && !m.nav.canOpenDoors) m.nav.canOpenDoors = true; }
