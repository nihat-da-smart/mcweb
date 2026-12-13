// GoalSelector and the goals of the farm animals: Float, Panic, Breed, Tempt, FollowParent, WaterAvoidingRandomStroll,
// LookAtPlayer, RandomLookAround, with the position pickers of RandomPos / LandRandomPos / DefaultRandomPos.
import { F } from '../../shared/stateinfo';
import type { Mob, Target, PlayerRef } from './entity';
import { bowPower, triangle } from '../combat';
import { pathTypeAt } from './path';

export const MOVE = 1, LOOK = 2, JUMP = 4, TARGET = 8;
export abstract class Goal {
  flags = 0; running = false; priority = 0;
  abstract canUse(): boolean;
  canContinue(): boolean { return this.canUse(); }
  interruptable(): boolean { return true; }
  start() {}
  stop() {}
  everyTick(): boolean { return false; }
  tick() {}
  /** Goal.adjustedTickDelay: goals tick every other tick unless they ask for every tick */
  protected delay(ticks: number): number { return this.everyTick() ? ticks : Math.ceil(ticks / 2); }
}
/** Goal.reducedTickDelay */
export const reduced = (ticks: number) => Math.ceil(ticks / 2);

export class GoalSelector {
  private goals: Goal[] = []; private locked = new Map<number, Goal>();
  /** GoalSelector.disabledFlags: the controls no goal may hold (a mob pulled on its lead may not walk) */
  disabled = 0;
  add(priority: number, goal: Goal) { goal.priority = priority; this.goals.push(goal); }
  /** GoalSelector.removeAllGoals: every goal stopped and gone */
  clear() { for (const g of this.goals) this.stopGoal(g); this.goals = []; this.locked.clear(); }
  private stopGoal(g: Goal) { if (g.running) { g.running = false; g.stop(); } }
  tick() {
    for (const g of this.goals) if (g.running && ((g.flags & this.disabled) !== 0 || !g.canContinue())) this.stopGoal(g);
    for (const [flag, g] of this.locked) if (!g.running) this.locked.delete(flag);
    for (const g of this.goals) {
      if (g.running || (g.flags & this.disabled) !== 0) continue;
      let free = true;
      for (let flag = 1; flag <= 8 && free; flag <<= 1) if (g.flags & flag) { const cur = this.locked.get(flag); if (cur && cur.running && !(cur.interruptable() && g.priority < cur.priority)) free = false; }
      if (!free || !g.canUse()) continue;
      for (let flag = 1; flag <= 8; flag <<= 1) if (g.flags & flag) { const cur = this.locked.get(flag); if (cur) this.stopGoal(cur); this.locked.set(flag, g); }
      g.running = true; g.start();
    }
    this.tickRunning(true);
  }
  tickRunning(all: boolean) { for (const g of this.goals) if (g.running && (all || g.everyTick())) g.tick(); }
}

// ---------------- random positions
type P3 = [number, number, number];
/** RandomPos.generateRandomPos: the best of ten tries */
function bestOfTen(mob: Mob, pick: () => P3 | null, score?: (p: P3) => number): P3 | null {
  let best: P3 | null = null, bestW = -Infinity;
  for (let i = 0; i < 10; i++) { const p = pick(); if (!p) continue; const v = score ? score(p) : mob.walkTargetValue(p[0], p[1], p[2]); if (v > bestW) { bestW = v; best = p; } }
  return best ? [best[0] + 0.5, best[1], best[2] + 0.5] : null;
}
function randomDirection(mob: Mob, h: number, v: number): P3 { const r = mob.rnd; return [r.int(2 * h + 1) - h, r.int(2 * v + 1) - v, r.int(2 * h + 1) - h]; }
function directionWithin(mob: Mob, minH: number, maxH: number, v: number, xDir: number, zDir: number, maxRad: number): P3 | null {
  const r = mob.rnd, yaw = Math.atan2(zDir, xDir) - Math.PI / 2 + (2 * r.float() - 1) * maxRad;
  const dist = (minH + Math.sqrt(r.double()) * (maxH - minH)) * Math.SQRT2, xt = -dist * Math.sin(yaw), zt = dist * Math.cos(yaw);
  if (Math.abs(xt) > maxH || Math.abs(zt) > maxH) return null;
  return [Math.floor(xt), r.int(2 * v + 1) - v, Math.floor(zt)];
}
function toWorld(mob: Mob, d: P3): P3 { return [Math.floor(d[0] + mob.x), Math.floor(d[1] + mob.y), Math.floor(d[2] + mob.z)]; }
const hasMalus = (mob: Mob, p: P3) => mob.malus(pathTypeAt(mob.world, mob.world.types, p[0], p[1], p[2])) !== 0;
/** Mob.hasHome and isWithinHome (the restriction an elder guardian keeps to): [x, y, z, radius] in data.homeR */
export const homeOf = (mob: Mob) => mob.data.homeR as number[] | undefined;
export function withinHome(mob: Mob, x: number, y: number, z: number): boolean {
  const h = homeOf(mob); if (!h) return true;
  return (h[0] - x) ** 2 + (h[1] - y) ** 2 + (h[2] - z) ** 2 < h[3] * h[3];
}
/** GoalUtils.mobRestricted: a mob near enough its home keeps its random spots inside it */
const restricted = (mob: Mob, h: number) => { const o = homeOf(mob); return !!o && (o[0] + 0.5 - mob.x) ** 2 + (o[1] + 0.5 - mob.y) ** 2 + (o[2] + 0.5 - mob.z) ** 2 < (o[3] + h + 1) ** 2; };
/** RandomPos.generateRandomPosTowardDirection: with a home the direction leans back towards it */
function towardHome(mob: Mob, h: number, d: P3): P3 {
  const o = homeOf(mob); if (!o || h <= 1) return d;
  const r = mob.rnd;
  const x = mob.x > o[0] ? d[0] - (r.double() * h) / 2 : d[0] + (r.double() * h) / 2;
  const z = mob.z > o[2] ? d[2] - (r.double() * h) / 2 : d[2] + (r.double() * h) / 2;
  return [x, d[1], z];
}
/** DefaultRandomPos: inside the build height, on a stable block, without a path penalty */
function defaultCheck(mob: Mob, p: P3, restrict = false): P3 | null {
  if (p[1] < mob.world.minY || p[1] >= 320) return null;
  if (restrict && !withinHome(mob, p[0], p[1], p[2])) return null;
  if (!mob.nav.stableDestination(p[0], p[1], p[2])) return null;
  return hasMalus(mob, p) ? null : p;
}
/** LandRandomPos: additionally moved up out of solid blocks, and never into water */
function landCheck(mob: Mob, p: P3): P3 | null {
  const w = mob.world, info = w.info;
  if (p[1] < w.minY || p[1] >= 320) return null;
  if (!mob.nav.stableDestination(p[0], p[1], p[2])) return null;
  let y = p[1];
  if (info.flags[w.getState(p[0], y, p[2])] & F.SOLID) { y++; while (y < 320 && (info.flags[w.getState(p[0], y, p[2])] & F.SOLID)) y++; }
  const q: P3 = [p[0], y, p[2]];
  if ((info.fluid[w.getState(q[0], q[1], q[2])] & 3) === 1 || hasMalus(mob, q)) return null;
  return q;
}
export const defaultRandomPos = (mob: Mob, h: number, v: number) => { const rs = restricted(mob, h); return bestOfTen(mob, () => defaultCheck(mob, toWorld(mob, towardHome(mob, h, randomDirection(mob, h, v))), rs)); };
/** DefaultRandomPos.getPosTowards: a spot in the direction of a point, within so many radians either side */
export const defaultRandomPosTowards = (mob: Mob, h: number, v: number, tx: number, ty: number, tz: number, maxRad: number) =>
  bestOfTen(mob, () => { const d = directionWithin(mob, 0, h, v, tx - mob.x, tz - mob.z, maxRad); return d ? defaultCheck(mob, toWorld(mob, d)) : null; });
/** DefaultRandomPos.getPosAway: a spot on the far side from a point, within a right angle either way */
export const defaultPosAway = (mob: Mob, h: number, v: number, ax: number, az: number) =>
  bestOfTen(mob, () => { const d = directionWithin(mob, 0, h, v, mob.x - ax, mob.z - az, Math.PI / 2); return d ? defaultCheck(mob, toWorld(mob, d)) : null; });
/** HoverRandomPos: a spot ahead on something to stand on, lifted one to three blocks above the ground there, out of the water, with no path penalty */
export const hoverRandomPos = (mob: Mob, h: number, v: number, xDir: number, zDir: number, maxRad: number, hoverMax: number, hoverMin: number) => bestOfTen(mob, () => {
  const d = directionWithin(mob, 0, h, v, xDir, zDir, maxRad); if (!d) return null;
  const p = toWorld(mob, d), w = mob.world, solid = (y: number) => (w.info.flags[w.getState(p[0], y, p[2])] & F.SOLID) !== 0;
  if (p[1] < w.minY || p[1] >= 320 || !mob.nav.stableDestination(p[0], p[1], p[2])) return null;
  // RandomPos.moveUpToAboveSolid (the height is drawn either way)
  let y = p[1];
  const amount = mob.rnd.int(hoverMax - hoverMin + 1) + hoverMin;
  if (solid(y)) {
    y++; while (y <= 319 && solid(y)) y++;
    const first = y; while (y <= 319 && y - first < amount) { y++; if (solid(y)) { y--; break; } }
  }
  const q: P3 = [p[0], y, p[2]];
  return (w.info.fluid[w.getState(q[0], q[1], q[2])] & 3) === 1 || hasMalus(mob, q) ? null : q;
});
/**
 * AirAndWaterRandomPos: a spot in the direction given, a little lower on average (leaning towards its home, inside it when
 * it is near), moved up out of solid blocks, with no path penalty
 */
export const airAndWaterRandomPos = (mob: Mob, h: number, v: number, flyingHeight: number, xDir: number, zDir: number, maxRad: number) => { const rs = restricted(mob, h); return bestOfTen(mob, () => {
  const d = directionWithin(mob, 0, h, v, xDir, zDir, maxRad); if (!d) return null;
  d[1] += flyingHeight;
  const p = toWorld(mob, towardHome(mob, h, d)), w = mob.world;
  if (p[1] < w.minY || p[1] >= 320) return null;
  if (rs && !withinHome(mob, p[0], p[1], p[2])) return null;
  // RandomPos.moveUpOutOfSolid
  const solid = () => (w.info.flags[w.getState(p[0], p[1], p[2])] & F.SOLID) !== 0;
  if (solid()) { p[1]++; while (p[1] <= 319 && solid()) p[1]++; }
  return hasMalus(mob, p) ? null : p;
}); };
/** AirRandomPos.getPosTowards: as AirAndWaterRandomPos towards a point, but never in water */
export const airRandomPosTowards = (mob: Mob, h: number, v: number, flyingHeight: number, tx: number, tz: number, maxRad: number) => bestOfTen(mob, () => {
  const d = directionWithin(mob, 0, h, v, tx - mob.x, tz - mob.z, maxRad); if (!d) return null;
  d[1] += flyingHeight;
  const p = toWorld(mob, d), w = mob.world;
  if (p[1] < w.minY || p[1] >= 320) return null;
  const solid = () => (w.info.flags[w.getState(p[0], p[1], p[2])] & F.SOLID) !== 0;
  if (solid()) { p[1]++; while (p[1] <= 319 && solid()) p[1]++; }
  if (hasMalus(mob, p)) return null;
  return (w.info.fluid[w.getState(p[0], p[1], p[2])] & 3) === 1 ? null : p;
});
/** BlockPos.withinManhattan: the positions around a point by growing manhattan distance, in the game's order */
export function* withinManhattan(ox: number, oy: number, oz: number, rx: number, ry: number, rz: number): Generator<[number, number, number]> {
  const maxDepth = rx + ry + rz;
  for (let depth = 0; depth <= maxDepth; depth++) {
    const maxX = Math.min(rx, depth);
    for (let x = -maxX; x <= maxX; x++) {
      const maxY = Math.min(ry, depth - Math.abs(x));
      for (let y = -maxY; y <= maxY; y++) {
        const z = depth - Math.abs(x) - Math.abs(y);
        if (z > rz) continue;
        yield [ox + x, oy + y, oz + z];
        if (z !== 0) yield [ox + x, oy + y, oz - z];
      }
    }
  }
}
export const landRandomPos = (mob: Mob, h: number, v: number) => bestOfTen(mob, () => landCheck(mob, toWorld(mob, randomDirection(mob, h, v))));
/** LandRandomPos.getPos with a score of its own for the ten spots (none that scores no better than nothing) */
export const landRandomPosScored = (mob: Mob, h: number, v: number, score: (p: P3) => number) => bestOfTen(mob, () => landCheck(mob, toWorld(mob, randomDirection(mob, h, v))), score);
export const landPosAway = (mob: Mob, h: number, v: number, ax: number, az: number) => bestOfTen(mob, () => { const d = directionWithin(mob, 0, h, v, mob.x - ax, mob.z - az, Math.PI / 2); return d ? landCheck(mob, toWorld(mob, d)) : null; });
/** LandRandomPos.getPosTowards: a spot on land within a quarter turn of the way to a point */
export const landPosTowards = (mob: Mob, h: number, v: number, tx: number, tz: number) => bestOfTen(mob, () => { const d = directionWithin(mob, 0, h, v, tx - mob.x, tz - mob.z, Math.PI / 2); return d ? landCheck(mob, toWorld(mob, d)) : null; });
/** LandRandomPos.getPosAway with a least and a greatest distance across */
export const landPosAwayRange = (mob: Mob, minH: number, maxH: number, v: number, ax: number, az: number) => bestOfTen(mob, () => { const d = directionWithin(mob, minH, maxH, v, mob.x - ax, mob.z - az, Math.PI / 2); return d ? landCheck(mob, toWorld(mob, d)) : null; });

// DamageTypeTags.PANIC_CAUSES, for the kinds of damage that exist here
/** PanicGoal.shouldPanic: hurt lately by something that makes animals run */
/** DamageTypeTags.PANIC_ENVIRONMENTAL_CAUSES: what panics an armadillo (a blow from something makes it roll up instead) */
export const PANIC_ENVIRONMENTAL_CAUSES = new Set(['cactus', 'freeze', 'hot_floor', 'sulfur_cube_hot', 'in_fire', 'lava', 'lightning_bolt', 'on_fire']);
export const panicking = (m: Mob) => { const d = m.recentDamage(); return !!d && PANIC_CAUSES.has(d); };
export const PANIC_CAUSES = new Set(['player', 'spear', 'mace_smash', 'mob', 'cactus', 'freeze', 'hot_floor', 'sulfur_cube_hot', 'in_fire', 'lava', 'lightning_bolt', 'on_fire', 'arrow', 'dragon_breath', 'explosion', 'fireball', 'fireworks', 'indirect_magic', 'magic', 'mob_projectile', 'player_explosion', 'sonic_boom', 'sting', 'thrown', 'trident', 'unattributed_fireball', 'wind_charge', 'wither', 'wither_skull']);

// ---------------- goals
export class FloatGoal extends Goal {
  constructor(private mob: Mob) { super(); this.flags = JUMP; mob.nav.canFloat = true; }
  canUse() { const m = this.mob; return (m.inWater && m.waterHeight > m.fluidJumpThreshold()) || m.inLava; }
  everyTick() { return true; }
  tick() { if (this.mob.rnd.float() < 0.8) this.mob.jumpNext = true; }
}
export class PanicGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  /** `causes`: the damage that sets it off (PanicGoal.panicCausingDamageTypes) */
  constructor(private mob: Mob, private speed: number, private causes: Set<string> = PANIC_CAUSES) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.mob, d = m.recentDamage();
    if (!d || !this.causes.has(d)) return false;
    if (m.fireTicks > 0) { const w = this.water(); if (w) { this.pos = w; return true; } }
    const p = defaultRandomPos(m, 5, 4); if (!p) return false;
    this.pos = p; return true;
  }
  /** PanicGoal.lookForWater: the nearest water within five blocks */
  private water(): P3 | null {
    const m = this.mob, w = m.world, bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    let best: P3 | null = null, bd = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) {
      if ((w.info.fluid[w.getState(bx + dx, by + dy, bz + dz)] & 3) !== 1) continue;
      const d = Math.abs(dx) + Math.abs(dy) + Math.abs(dz); if (d < bd) { bd = d; best = [bx + dx, by + dy, bz + dz]; }
    }
    return best;
  }
  start() { this.mob.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); this.mob.data.panic = true; }
  stop() { this.mob.data.panic = false; }
  canContinue() { return !this.mob.nav.isDone(); }
}
export class RandomStrollGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  /** RandomStrollGoal.forceTrigger: the next try goes ahead at once (a guardian that was hurt) */
  private forced = false;
  constructor(protected mob: Mob, private speed: number, public interval = 120, private checkNoActionTime = true) { super(); this.flags = MOVE; }
  trigger() { this.forced = true; }
  canUse() {
    const m = this.mob;
    if (!this.forced) {
      if (this.checkNoActionTime && m.noActionTime >= 100) return false;
      if (m.rnd.int(reduced(this.interval)) !== 0) return false;
    }
    const p = this.position(); if (!p) return false;
    this.pos = p; this.forced = false; return true;
  }
  protected position(): P3 | null { return defaultRandomPos(this.mob, 10, 7); }
  canContinue() { return !this.mob.nav.isDone(); }
  start() { this.mob.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
  stop() { this.mob.nav.stop(); }
}
export class WaterAvoidingRandomStrollGoal extends RandomStrollGoal {
  /** the chance of a spot that may be in water (WaterAvoidingRandomStrollGoal.probability) */
  constructor(mob: Mob, speed: number, private probability = 0.001) { super(mob, speed); }
  protected position(): P3 | null {
    const m = this.mob;
    if (m.inWater) return landRandomPos(m, 15, 7) ?? super.position();
    return m.rnd.float() >= this.probability ? landRandomPos(m, 10, 7) : super.position();
  }
}
export class LookAtPlayerGoal extends Goal {
  private time = 0; private looking = false;
  /** onlyHorizontal: it turns towards the player without raising or lowering its head (the shulker) */
  constructor(private mob: Mob, private dist: number, private probability = 0.02, private onlyHorizontal = false) { super(); this.flags = LOOK; }
  canUse() {
    const m = this.mob, p = m.world.player;
    if (m.rnd.float() >= this.probability) return false;
    // TargetingConditions.forNonCombat().range: a player in range (less far when sneaking or invisible: getVisibilityPercent)
    // and in sight, not a spectator (canBeSeenByAnyone), not one riding it (EntitySelector.notRiding)
    const r = Math.max(this.dist * visibilityPercent(p, m), 2);
    this.looking = p.alive && !p.spectator && p.vehicle !== m && m.distSq(p.x, p.y, p.z) <= r * r && m.canSee(p.x, p.eyeY, p.z);
    return this.looking;
  }
  canContinue() { const m = this.mob, p = m.world.player; return p.alive && m.distSq(p.x, p.y, p.z) <= this.dist * this.dist && this.time > 0; }
  start() { this.time = this.delay(40 + this.mob.rnd.int(40)); }
  tick() { const m = this.mob, p = m.world.player; if (p.alive) { m.lookCtl.setLookAt(p.x, this.onlyHorizontal ? m.eyeY : p.eyeY, p.z); this.time--; } }
}
/** LookAtPlayerGoal with another kind to look at: the nearest such mob within range (three blocks up and down), in sight */
export class LookAtMobGoal extends Goal {
  private time = 0; private at: Mob | null = null;
  constructor(private mob: Mob, private pick: (o: Mob) => boolean, private dist: number, private probability = 0.02) { super(); this.flags = LOOK; }
  canUse() {
    const m = this.mob, d = this.dist; if (m.rnd.float() >= this.probability) return false;
    let best: Mob | null = null, bd = Infinity;
    for (const o of m.world.mobs) {
      if (o === m || !o.alive || !this.pick(o) || Math.abs(o.y - m.y) > 3 + m.height) continue;
      const q = (o.x - m.x) ** 2 + (o.y - m.eyeY) ** 2 + (o.z - m.z) ** 2;
      const r = Math.max(d * visibilityPercent(o, m), 2);
      if (q < bd && m.distSq(o.x, o.y, o.z) <= r * r && m.canSee(o.x, o.eyeY, o.z)) { best = o; bd = q; }
    }
    this.at = best; return !!best;
  }
  canContinue() { const m = this.mob, o = this.at; return !!o && o.alive && m.distSq(o.x, o.y, o.z) <= this.dist * this.dist && this.time > 0; }
  start() { this.time = this.delay(40 + this.mob.rnd.int(40)); }
  stop() { this.at = null; }
  tick() { const o = this.at; if (o && o.alive) { this.mob.lookCtl.setLookAt(o.x, o.eyeY, o.z); this.time--; } }
}
export class RandomLookAroundGoal extends Goal {
  private rx = 0; private rz = 0; private time = 0;
  constructor(private mob: Mob) { super(); this.flags = MOVE | LOOK; }
  canUse() { return this.mob.rnd.float() < 0.02; }
  canContinue() { return this.time >= 0; }
  start() { const a = Math.PI * 2 * this.mob.rnd.double(); this.rx = Math.cos(a); this.rz = Math.sin(a); this.time = 20 + this.mob.rnd.int(20); }
  everyTick() { return true; }
  tick() { const m = this.mob; this.time--; m.lookCtl.setLookAt(m.x + this.rx, m.eyeY, m.z + this.rz); }
}
export class TemptGoal extends Goal {
  private calm = 0; private px = 0; private py = 0; private pz = 0; private pRotX = 0; private pRotY = 0;
  /** `items`: what tempts it besides the tag (a pig follows a carrot on a stick) */
  constructor(private mob: Mob, private speed: number, private tag: string, private stopDist = 2.5, private scare = false, private items: string[] = []) { super(); this.flags = MOVE | LOOK; }
  /** TemptGoal.canScare: a skittish animal close by gives up when the player moves or turns */
  protected canScare(): boolean { return this.scare; }
  canContinue() {
    const p = this.mob.world.player;
    if (this.canScare()) {
      if (this.mob.distSq(p.x, p.y, p.z) < 36) {
        if ((p.x - this.px) ** 2 + (p.y - this.py) ** 2 + (p.z - this.pz) ** 2 > Math.fround(0.01)) return false;
        if (Math.abs(p.pitch - this.pRotX) > 5 || Math.abs(p.yaw - this.pRotY) > 5) return false;
      } else { this.px = p.x; this.py = p.y; this.pz = p.z; }
      this.pRotX = p.pitch; this.pRotY = p.yaw;
    }
    return this.canUse();
  }
  start() { const p = this.mob.world.player; this.px = p.x; this.py = p.y; this.pz = p.z; }
  canUse() {
    if (this.calm > 0) { this.calm--; return false; }
    const m = this.mob, p = m.world.player;
    // TEMPT_TARGETING: within the TEMPT_RANGE attribute (ten for animals; less far from a sneaking or invisible player), no
    // line of sight needed, not a spectator
    const tempts = (id: string | null) => !!id && ((!!this.tag && m.world.inTag(id, this.tag)) || this.items.includes(id));
    const r = Math.max(m.attrValue('tempt_range') * visibilityPercent(p, m), 2);
    return p.alive && !p.spectator && m.distSq(p.x, p.y, p.z) <= r * r && (tempts(p.held) || tempts(p.offhand));
  }
  stop() { this.mob.nav.stop(); this.calm = reduced(100); }
  tick() {
    const m = this.mob, p = m.world.player;
    m.lookCtl.setLookAt(p.x, p.eyeY, p.z, m.maxHeadYRot() + 20, m.maxHeadXRot());
    if (m.distSq(p.x, p.y, p.z) < this.stopDist * this.stopDist) m.nav.stop(); else m.nav.moveToMob(p, this.speed);
  }
}
export class FollowParentGoal extends Goal {
  private parent: Mob | null = null; private recalc = 0;
  constructor(private mob: Mob, private speed: number) { super(); }
  canUse() {
    const m = this.mob; if (m.age >= 0) return false;
    let best: Mob | null = null, bd = Infinity;
    for (const o of m.world.mobs) {
      if (o === m || o.def !== m.def || o.age < 0 || !o.alive) continue;
      if (Math.abs(o.x - m.x) > 8 + m.width || Math.abs(o.z - m.z) > 8 + m.width || Math.abs(o.y - m.y) > 4 + m.height) continue;
      const d = m.distSq(o.x, o.y, o.z); if (!(d > bd)) { bd = d; best = o; }
    }
    if (!best || bd < 9) return false;
    this.parent = best; return true;
  }
  canContinue() { const m = this.mob, p = this.parent!; if (m.age >= 0 || !p.alive) return false; const d = m.distSq(p.x, p.y, p.z); return !(d < 9) && !(d > 256); }
  start() { this.recalc = 0; }
  stop() { this.parent = null; }
  tick() { if (--this.recalc <= 0) { this.recalc = this.delay(10); this.mob.nav.moveToMob(this.parent!, this.speed); } }
}
export class BreedGoal extends Goal {
  protected partner: Mob | null = null; private loveTime = 0;
  constructor(protected mob: Mob, private speed: number) { super(); this.flags = MOVE | LOOK; }
  canUse() {
    const m = this.mob; if (m.inLove <= 0) return false;
    let best: Mob | null = null, bd = Infinity;
    for (const o of m.world.mobs) {
      if (o === m || (o.def !== m.def && !(m.def.breedFamily && o.def.breedFamily === m.def.breedFamily)) || !o.alive || o.inLove <= 0 || o.isPanicking() || (m.def.canMate && !m.def.canMate(m, o))) continue;
      if (Math.abs(o.x - m.x) > 8 + m.width || Math.abs(o.z - m.z) > 8 + m.width || Math.abs(o.y - m.y) > 8 + m.height) continue;
      const d = m.distSq(o.x, o.y, o.z); if (d < bd) { bd = d; best = o; }
    }
    this.partner = best; return best !== null;
  }
  canContinue() { const p = this.partner!; return p.alive && p.inLove > 0 && this.loveTime < 60 && !p.isPanicking(); }
  stop() { this.partner = null; this.loveTime = 0; }
  tick() {
    const m = this.mob, p = this.partner!;
    m.lookCtl.setLookAt(p.x, p.eyeY, p.z, 10, m.maxHeadXRot());
    m.nav.moveToMob(p, this.speed);
    if (++this.loveTime >= this.delay(60) && m.distSq(p.x, p.y, p.z) < 9) this.breed(m, p);
  }
  /** BreedGoal.breed: Animal.spawnChildFromBreeding */
  protected breed(m: Mob, p: Mob) { spawnChildFromBreeding(m, p); }
}
/** Animal.spawnChildFromBreeding: a young one where the first parent is, both parents rest five minutes, and experience */
export function spawnChildFromBreeding(m: Mob, p: Mob, noChild = false): Mob | null {
  const child = noChild ? null : m.world.spawn(m.def.childType ? m.def.childType(m, p) : m.def.type, m.x, m.y, m.z, true);
  if (child && m.def.breed) m.def.breed(child, m, p, m.world.biomeAt(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)));
  // finalizeSpawnChildFromBreeding (a frog has no young: it carries spawn instead)
  // (the player who fed them, the love cause, counts the animals bred)
  if (child || noChild) { m.world.stat?.('custom', 'animals_bred'); const adv = m.world.adv; adv?.bredAnimals(adv.mobEnt(m), adv.mobEnt(p), child ? adv.mobEnt(child) : null); m.age = 6000; p.age = 6000; m.inLove = 0; p.inLove = 0; if (m.world.rule('mobDrops')) m.world.giveXp(m.rnd.int(7) + 1, m.x, m.y, m.z, true); }
  return child;
}

// ---------------- hostile goals
/** LivingEntity.canAttack: alive, in the world, and not a player who takes no damage */
// (TamableAnimal.canAttack: a tame animal never turns on its owner, the player)
// (TargetingConditions.test: never one on its own team, Entity.isAlliedTo)
// (LivingEntity.canAttack: no player on Peaceful, nor one that cannot be seen as an enemy; Mob.canAttack: never a ghast)
const canAttack = (mob: Mob, t: Target | null): t is Target => !!t && t !== mob && t.alive && !t.creative && !(t.isPlayer && (mob.data.tame || mob.world.difficultyId() === 0)) && !(!t.isPlayer && ((t as Mob).def.type === 'ghast' || !!(t as Mob).data.invulnerable)) && !(mob.baby && mob.def.babyHarmless) && !mob.world.allied?.(mob, t);
/** TargetingConditions.forCombat: a living survival player within the follow range (sneaking shortens it), in sight if asked */
/** Item.Properties.loweredMobVisibility: the heads that, worn, halve how far mobs of their kind see one (the mob_visibility component) */
const HEAD_VISIBILITY: Record<string, string[]> = { skeleton_skull: ['skeleton'], zombie_head: ['zombie'], creeper_head: ['creeper'], piglin_head: ['piglin', 'piglin_brute'] };
/**
 * LivingEntity.getVisibilityPercent: how much of its range a mob (`by`) sees one from. A sneaking player four fifths; an
 * invisible one seven tenths of the share of its armour slots that hold something (a tenth at least); a head of the
 * looker's kind, worn, half
 */
export function visibilityPercent(t: Target, by: Mob | null): number {
  let v = t.isPlayer && t.sneaking ? 0.8 : 1;
  const pl = t.isPlayer ? (t as PlayerRef) : null, mob = pl ? null : (t as Mob);
  const gear = pl ? null : ((mob!.data.armor as ({ id: string } | null)[] | undefined) ?? null);
  if (pl ? pl.invisible : mob!.invisible) {
    const worn = pl ? pl.armor.filter(Boolean).length : (gear ?? []).filter(Boolean).length;
    v *= 0.7 * Math.max(worn / 4, 0.1);
  }
  const head = pl ? pl.head : gear?.[0]?.id ?? null;
  if (by && head && HEAD_VISIBILITY[head.replace('minecraft:', '')]?.includes(by.def.type)) v *= 0.5;
  return v;
}
function attackable(mob: Mob, mustSee: boolean): boolean {
  const p = mob.world.player;
  if (!p.alive || p.creative || mob.world.difficultyId() === 0 || mob.world.allied?.(mob, p)) return false;
  const range = Math.max(mob.followRange * visibilityPercent(p, mob), 2);
  if (mob.distSq(p.x, p.y, p.z) > range * range) return false;
  return !mustSee || mob.canSee(p.x, p.eyeY, p.z);
}
/** TargetGoal: a target is kept while it can be attacked, is within the follow range and has been seen lately */
export abstract class TargetGoal extends Goal {
  private unseen = 0; protected targetMob: Target | null = null; protected unseenMemory = 60;
  /** mustSee: a target out of sight is given up after unseenMemory ticks (when false, kept as long as it is in range) */
  protected mustSee = true;
  constructor(protected mob: Mob) { super(); this.flags = TARGET; }
  start() { this.unseen = 0; }
  canContinue() {
    const m = this.mob, t = m.target ?? this.targetMob;
    if (!canAttack(m, t) || m.distSq(t.x, t.y, t.z) > m.followRange * m.followRange) return false;
    if (this.mustSee) { if (m.canSee(t.x, t.eyeY, t.z)) this.unseen = 0; else if (++this.unseen > reduced(this.unseenMemory)) return false; }
    m.target = t; return true;
  }
  stop() { this.mob.target = null; this.targetMob = null; }
}
/** NearestAttackableTargetGoal for players */
export class PlayerTargetGoal extends TargetGoal {
  constructor(mob: Mob, private allowed: () => boolean = () => true) { super(mob); }
  canUse() { return this.allowed() && this.mob.rnd.int(5) === 0 && attackable(this.mob, true); }
  // (NearestAttackableTargetGoal.start sets the mob's target only: unlike HurtByTargetGoal it keeps no targetMob, so once
  // the target is cleared, by an attack goal or anything else, the goal ends)
  start() { this.mob.target = this.mob.world.player; super.start(); }
}
/**
 * HurtByTargetGoal: whoever hurt the mob becomes its target (another mob as well as the player), remembered for 300 ticks
 * out of sight. With `alert` the others of its kind nearby that have no target take up the fight too.
 */
export class HurtByTargetGoal extends TargetGoal {
  private stamp = 0;
  /** `kin`: whom the alert reaches (Level.getEntitiesOfClass with the mob's class: its kind, and for a zombie the kinds of
   * zombie that are of its class but zombified piglins, which setAlertOthers leaves out) */
  constructor(mob: Mob, private alert = false, private allowed: (t: Target) => boolean = () => true, private kin: (o: Mob) => boolean = (o) => o.def === mob.def) { super(mob); }
  canUse() {
    const m = this.mob;
    if (m.lastHurtByMobStamp === this.stamp || !m.lastHurtByMob) return false;
    // (with the game rule universal_anger a hit from the player is left to ResetUniversalAngerTargetGoal)
    if (m.lastHurtByMob.isPlayer && m.world.rule('universalAnger')) return false;
    return canAttack(m, m.lastHurtByMob) && this.allowed(m.lastHurtByMob);
  }
  start() {
    const m = this.mob;
    m.target = this.targetMob = m.lastHurtByMob; this.stamp = m.lastHurtByMobStamp; this.unseenMemory = 300;
    if (this.alert) {
      // alertOthers: every mob of the same kind within the follow range (ten blocks up and down) that is after nobody
      const r = m.followRange;
      for (const o of m.world.mobs) {
        // (a tame animal only rallies those of the same owner: TamableAnimal)
        if (o === m || !this.kin(o) || !o.alive || o.target || o === m.target || !!o.data.tame !== !!m.data.tame) continue;
        if (o.x + o.width / 2 <= m.x - r || o.x - o.width / 2 >= m.x + 1 + r || o.z + o.width / 2 <= m.z - r || o.z - o.width / 2 >= m.z + 1 + r || o.y + o.height <= m.y - 10 || o.y >= m.y + 11) continue;
        this.alertOther(o, m.target!);
      }
    }
    super.start();
  }
  /** HurtByTargetGoal.alertOther: one of its kind takes up the fight */
  protected alertOther(o: Mob, t: Target) { o.target = t; }
}
/**
 * ResetUniversalAngerTargetGoal: with the game rule universal_anger, a hit from the player makes a neutral mob forget whom it
 * was after and be angry anew at every player (NeutralMob.forgetCurrentTargetAndRefreshUniversalAnger), with `alert` the
 * others of its kind within its follow range (ten blocks up and down) too
 */
export class ResetUniversalAngerTargetGoal extends Goal {
  private last = 0;
  constructor(private mob: Mob, private alert: boolean, private refresh: (m: Mob) => void, private same: (o: Mob) => boolean) { super(); }
  canUse() { const m = this.mob; return !!m.world.rule('universalAnger') && !!m.lastHurtByMob?.isPlayer && m.lastHurtByMobStamp > this.last; }
  start() {
    const m = this.mob; this.last = m.lastHurtByMobStamp; this.refresh(m);
    if (!this.alert) return;
    const r = m.followRange;
    for (const o of m.world.mobs) {
      if (o === m || !o.alive || o.removed || !this.same(o)) continue;
      const b = o.box();
      if (b[3] > m.x - r && b[0] < m.x + 1 + r && b[4] > m.y - 10 && b[1] < m.y + 11 && b[5] > m.z - r && b[2] < m.z + 1 + r) this.refresh(o);
    }
  }
}
export class MeleeAttackGoal extends Goal {
  private recalc = 0; protected untilAttack = 0; private lastCheck = -100; private px = 0; private py = 0; private pz = 0; private path: ReturnType<Mob['nav']['createPath']> = null;
  /** (26.4: MeleeAttackGoal.attackInterval, twenty ticks unless given) */
  constructor(protected mob: Mob, private speed: number, private followUnseen: boolean, protected attackInterval = 20) { super(); this.flags = MOVE | LOOK; }
  canUse() {
    const m = this.mob, time = m.world.gameTime();
    if (time - this.lastCheck < 20) return false;
    this.lastCheck = time;
    const t = m.target; if (!t || !t.alive) return false;
    this.path = m.nav.createPath(t.x, t.y, t.z, 0);
    return this.path !== null || m.inMeleeRange(t);
  }
  canContinue() {
    const m = this.mob, t = m.target;
    if (!t || !t.alive) return false;
    if (!this.followUnseen) return !m.nav.isDone();
    return !t.creative;
  }
  start() { this.mob.nav.moveToPath(this.path, this.speed); this.mob.aggressive = true; this.recalc = 0; this.untilAttack = 0; }
  stop() { const m = this.mob; if (m.target && (m.target.creative || !m.target.alive)) m.target = null; m.aggressive = false; m.nav.stop(); }
  everyTick() { return true; }
  tick() {
    const m = this.mob, t = m.target; if (!t) return;
    m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    this.recalc = Math.max(this.recalc - 1, 0);
    if ((this.followUnseen || m.canSee(t.x, t.eyeY, t.z)) && this.recalc <= 0 && ((this.px === 0 && this.py === 0 && this.pz === 0) || (t.x - this.px) ** 2 + (t.y - this.py) ** 2 + (t.z - this.pz) ** 2 >= 1 || m.rnd.float() < 0.05)) {
      this.px = t.x; this.py = t.y; this.pz = t.z;
      this.recalc = 4 + m.rnd.int(7);
      const d = m.distSq(t.x, t.y, t.z);
      if (d > 1024) this.recalc += 10; else if (d > 256) this.recalc += 5;
      if (!m.nav.moveTo(t.x, t.y, t.z, this.speed, 0)) this.recalc += 15;
      this.recalc = this.delay(this.recalc);
    }
    this.untilAttack = Math.max(this.untilAttack - 1, 0);
    this.checkAndPerformAttack(t);
  }
  /** MeleeAttackGoal.checkAndPerformAttack */
  protected checkAndPerformAttack(t: Target) { if (this.canPerformAttack(t)) { this.resetCooldown(); this.mob.attackTarget(t); } }
  protected canPerformAttack(t: Target): boolean { const m = this.mob; return this.untilAttack <= 0 && m.inMeleeRange(t) && m.canSee(t.x, t.eyeY, t.z); }
  protected resetCooldown() { this.untilAttack = this.delay(this.attackInterval); }
}
/**
 * SpearUseGoal: with a spear (a kinetic weapon) a monster closes in to its approach distance, charges with the spear held
 * out until it is near the target, backs off to a spot six or seven blocks beyond, and charges again; a mount it rides
 * carries it faster (Mob.chargeSpeedModifier)
 */
export class SpearUseGoal extends Goal {
  private st: { engage: number; flee: number; away: number[] | null; done: boolean } | null = null;
  private approachSq: number; private inRangeSq: number;
  constructor(private mob: Mob, private chargeSpeed: number, private moveSpeed: number, approach: number, inRange: number) {
    super(); this.flags = MOVE | LOOK; this.approachSq = approach * approach; this.inRangeSq = inRange * inRange;
  }
  private kw(): any { const h = this.mob.hand; return h ? this.mob.world.itemData.get(h, 'kinetic_weapon') : null; }
  private able(): boolean { return !!this.mob.target && !!this.kw(); }
  canUse() { return this.able() && this.mob.useTicks < 0; }
  canContinue() { return !!this.st && !this.st.done && this.able(); }
  start() { this.mob.aggressive = true; this.st = { engage: -1, flee: -1, away: null, done: false }; }
  stop() { const m = this.mob; m.nav.stop(); m.aggressive = false; this.st = null; m.stopUsing(); }
  tick() {
    const st = this.st, m = this.mob, t = m.target; if (!st || !t) return;
    const d2 = m.distSq(t.x, t.y, t.z), mount = m.rootVehicle, sp = mount !== m ? mount.chargeSpeed : 1, mountDist = m.vehicle ? 2 : 0;
    m.lookAt(t, 30, 30); m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    if (st.engage < 0) {
      if (d2 > this.approachSq) { m.nav.moveToMob(t, sp * this.moveSpeed); return; }
      // KineticWeapon.computeDamageUseDuration: the delay and the longest the charge does damage
      const kw = this.kw(); st.engage = reduced((kw?.delay_ticks ?? 0) + (kw?.damage_conditions?.max_duration_ticks ?? 0)); m.startUsing();
    }
    if (st.engage > 0 && --st.engage === 0) {
      m.stopUsing(); const d = Math.sqrt(d2);
      st.away = landPosAwayRange(m, Math.max(0, 9 + mountDist - d), Math.max(1, 11 + mountDist - d), 7, t.x, t.z); st.flee = 1;
    }
    // SpearUseState.tickAndCheckFleeing: fifty goal ticks of backing off at most
    if (st.flee > 0 && ++st.flee > reduced(100)) { st.done = true; return; }
    if (st.away) {
      m.nav.moveTo(st.away[0], st.away[1], st.away[2], sp * this.moveSpeed);
      if (m.nav.isDone()) { if (st.flee > 0) { st.done = true; return; } st.away = null; }
    } else {
      m.nav.moveToMob(t, sp * this.chargeSpeed);
      if (d2 < this.inRangeSq || m.nav.isDone()) { const d = Math.sqrt(d2); st.away = landPosAwayRange(m, 6 + mountDist - d, 7 + mountDist - d, 7, t.x, t.z); }
    }
  }
}
/** ZombieAttackGoal: the arms go up once the chase has lasted a moment and a blow is near */
export class ZombieAttackGoal extends MeleeAttackGoal {
  private raise = 0;
  start() { super.start(); this.raise = 0; }
  stop() { super.stop(); this.mob.aggressive = false; }
  tick() { super.tick(); this.mob.aggressive = ++this.raise >= 5 && this.untilAttack < this.delay(this.attackInterval) / 2; }
}
/** Spider.SpiderAttackGoal: in daylight the spider loses interest now and then */
export class SpiderAttackGoal extends MeleeAttackGoal {
  constructor(mob: Mob) { super(mob, 1.0, true); }
  canContinue() { const m = this.mob; if (m.lightMagic() >= 0.5 && m.rnd.int(100) === 0) { m.target = null; return false; } return super.canContinue(); }
}
export class LeapAtTargetGoal extends Goal {
  constructor(private mob: Mob, private yd: number) { super(); this.flags = JUMP | MOVE; }
  canUse() {
    const m = this.mob, t = m.target; if (!t) return false;
    const d = m.distSq(t.x, t.y, t.z);
    if (d < 4 || d > 16 || !m.onGround) return false;
    return m.rnd.int(reduced(5)) === 0;
  }
  canContinue() { return !this.mob.onGround; }
  start() {
    const m = this.mob, t = m.target!; let dx = t.x - m.x, dz = t.z - m.z; const l = Math.hypot(dx, dz);
    if (l * l > 1.0e-7) { dx = (dx / l) * 0.4 + m.vx * 0.2; dz = (dz / l) * 0.4 + m.vz * 0.2; }
    m.vx = dx; m.vy = this.yd; m.vz = dz;
  }
}
/** SwellGoal: the creeper stops and starts its fuse within three blocks of its target, and gives up beyond seven */
export class SwellGoal extends Goal {
  private has = false;
  constructor(private mob: Mob) { super(); this.flags = MOVE; }
  canUse() { const m = this.mob, t = m.target; return (m.data.swellDir ?? -1) > 0 || (t !== null && t.alive && m.distSq(t.x, t.y, t.z) < 9); }
  start() { this.mob.nav.stop(); this.has = this.mob.target !== null; }
  stop() { this.has = false; }
  everyTick() { return true; }
  tick() {
    const m = this.mob, t = m.target;
    if (!this.has || !t || !t.alive) m.data.swellDir = -1;
    else if (m.distSq(t.x, t.y, t.z) > 49) m.data.swellDir = -1;
    else if (!m.canSee(t.x, t.eyeY, t.z)) m.data.swellDir = -1;
    else m.data.swellDir = 1;
  }
}

// ---------------- skeletons
/** Skeleton arrows: Mob power to base damage (AbstractArrow.setBaseDamageFromMob: a little more for every step of difficulty) */
export const mobArrowDamage = (m: Mob, power: number) => power * 2 + triangle(m.world.difficultyId() * 0.11, 0.57425);
/** RangedAttackMob.rangedAttackUncertainty: 14 less 4 for every step of difficulty */
export const rangedUncertainty = (m: Mob) => 14 - m.world.difficultyId() * 4;
/**
 * RangedBowAttackGoal: closes in until the target is within range and in view, then circles it (changing direction now and
 * then, backing off when it comes close) and draws the bow for a second before every shot.
 */
export class RangedBowAttackGoal extends Goal {
  private attackTime = -1; private seeTime = 0; private clockwise = false; private backwards = false; private strafingTime = -1; private radiusSqr: number;
  /** `interval`: the ticks between shots, asked for at every shot (a skeleton's are shorter on Hard) */
  constructor(private mob: Mob, private speed: number, private interval: () => number, radius: number) { super(); this.radiusSqr = radius * radius; this.flags = MOVE | LOOK; }
  private holdsBow() { return this.mob.hand === 'bow'; }
  canUse() { return this.mob.target !== null && this.holdsBow(); }
  canContinue() { return (this.canUse() || !this.mob.nav.isDone()) && this.holdsBow(); }
  start() { this.mob.aggressive = true; }
  stop() { const m = this.mob; m.aggressive = false; this.seeTime = 0; this.attackTime = -1; m.stopUsing(); }
  everyTick() { return true; }
  tick() {
    const m = this.mob, t = m.target; if (!t) return;
    const distSqr = m.distSq(t.x, t.y, t.z), sees = m.canSee(t.x, t.eyeY, t.z);
    if (sees !== this.seeTime > 0) this.seeTime = 0;
    if (sees) this.seeTime++; else this.seeTime--;
    if (!(distSqr > this.radiusSqr) && this.seeTime >= 20) { m.nav.stop(); this.strafingTime++; } else { m.nav.moveToMob(t, this.speed); this.strafingTime = -1; }
    if (this.strafingTime >= 20) {
      if (m.rnd.float() < 0.3) this.clockwise = !this.clockwise;
      if (m.rnd.float() < 0.3) this.backwards = !this.backwards;
      this.strafingTime = 0;
    }
    if (this.strafingTime > -1) {
      if (distSqr > this.radiusSqr * 0.75) this.backwards = false; else if (distSqr < this.radiusSqr * 0.25) this.backwards = true;
      m.moveCtl.strafe(this.backwards ? -0.5 : 0.5, this.clockwise ? 0.5 : -0.5);
      m.lookAt(t, 30, 30);
    } else m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    if (m.useTicks >= 0) {
      if (!sees && this.seeTime < -60) m.stopUsing();
      else if (sees && m.useTicks >= 20) { const pull = m.useTicks; m.stopUsing(); performRangedAttack(m, t, bowPower(pull)); this.attackTime = this.interval(); }
    } else if (--this.attackTime <= 0 && this.seeTime >= -60) m.startUsing();
  }
}
/** AbstractSkeleton.performRangedAttack: an arrow from just below the eyes, aimed a third of the way up the target and a little high for the distance */
function performRangedAttack(m: Mob, t: Target, power: number) {
  const ay = m.eyeY - 0.10000000149011612, xd = t.x - m.x, yd = t.y + t.height * 0.3333333432674408 - ay, zd = t.z - m.z, dist = Math.sqrt(xd * xd + zd * zd);
  // (Projectile.getTrajectoryCorrectionFactor, 26.4: four times the arrow's gravity)
  m.world.shootArrow(m, m.x, ay, m.z, xd, yd + dist * 0.2, zd, 1.6, rangedUncertainty(m), mobArrowDamage(m, power), m.def.arrowEffects?.map((e) => ({ ...e })));
  m.playSound('entity.skeleton.shoot', 1, 1 / (m.rnd.float() * 0.4 + 0.8));
}
/** RestrictSunGoal: while the sun is up the mob plans no path out of the shade (it has no helmet to hide under) */
export class RestrictSunGoal extends Goal {
  constructor(private mob: Mob) { super(); }
  canUse() { return this.mob.world.brightOutside(); }
  start() { this.mob.nav.avoidSun = true; }
  stop() { this.mob.nav.avoidSun = false; }
}
/** FleeSunGoal: a mob that burns under the open sky and is after nobody runs for the nearest dark spot under cover */
export class FleeSunGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(protected mob: Mob, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.mob, w = m.world;
    if (m.target || !w.brightOutside() || m.fireTicks <= 0 || !w.canSeeSky(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z))) return false;
    // (not with something on its head)
    if ((m.data.armor as unknown[] | undefined)?.[0]) return false;
    return this.setWantedPos();
  }
  /** setWantedPos and getHidePos: ten tries within ten blocks for a spot out of the sky it would rather be at */
  protected setWantedPos(): boolean {
    const m = this.mob, w = m.world, bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let i = 0; i < 10; i++) {
      const x = bx + m.rnd.int(20) - 10, y = by + m.rnd.int(6) - 3, z = bz + m.rnd.int(20) - 10;
      if (!w.canSeeSky(x, y, z) && m.walkTargetValue(x, y, z) < 0) { this.pos = [x + 0.5, y, z + 0.5]; return true; }
    }
    return false;
  }
  canContinue() { return !this.mob.nav.isDone(); }
  start() { this.mob.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
}

// ---------------- avoiding and moving to blocks
/**
 * AvoidEntityGoal: off along a path away from the nearest thing to avoid (the player, and mobs a test picks) that it can see
 * within range, faster once it is within seven blocks
 */
export class AvoidEntityGoal extends Goal {
  private path: ReturnType<Mob['nav']['createPath']> = null; protected avoid: Target | null = null;
  /** `pick.player`: the player is avoided (a function: when it says so) */
  constructor(protected mob: Mob, private pick: { player?: boolean | (() => boolean); mob?: (o: Mob) => boolean }, private maxDist: number, private walk: number, private sprint: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.mob, md = this.maxDist, b = m.box();
    // getEntitiesOfClass in the box grown by the range (three up and down); the nearest that TargetingConditions.forCombat lets through
    let best: Target | null = null, bd = Infinity;
    const test = (t: Target, tb: number[]) => {
      if (!(tb[3] > b[0] - md && tb[0] < b[3] + md && tb[4] > b[1] - 3 && tb[1] < b[4] + 3 && tb[5] > b[2] - md && tb[2] < b[5] + md)) return;
      const range = Math.max(md * visibilityPercent(t, m), 2), d = m.distSq(t.x, t.y, t.z);
      if (d > range * range || d >= bd || !m.canSee(t.x, t.eyeY, t.z)) return;
      best = t; bd = d;
    };
    const p = m.world.player;
    // (TargetingConditions.forCombat with the mob as the one looking: LivingEntity.canAttack, so no player on Peaceful)
    if (this.pick.player && (this.pick.player === true || this.pick.player()) && p.alive && !p.creative && m.world.difficultyId() !== 0) { const pw = p.width / 2; test(p, [p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw]); }
    if (this.pick.mob) for (const o of m.world.mobs) if (o !== m && o.alive && this.pick.mob(o)) test(o, o.box());
    const a = best as Target | null; if (!a) return false;
    const pos = defaultPosAway(m, 16, 7, a.x, a.z); if (!pos) return false;
    if ((pos[0] - a.x) ** 2 + (pos[1] - a.y) ** 2 + (pos[2] - a.z) ** 2 < (m.x - a.x) ** 2 + (m.y - a.y) ** 2 + (m.z - a.z) ** 2) return false;
    this.path = m.nav.createPath(pos[0], pos[1], pos[2], 0);
    if (!this.path) return false;
    this.avoid = a; return true;
  }
  canContinue() { return !this.mob.nav.isDone(); }
  start() { this.mob.nav.moveToPath(this.path, this.walk); }
  stop() { this.avoid = null; }
  tick() { const m = this.mob, a = this.avoid; if (a) m.nav.speedModifier = m.distSq(a.x, a.y, a.z) < 49 ? this.sprint : this.walk; }
}
/** MoveToBlockGoal: now and then the nearest suitable block within range (nearest rings first), walked to and stayed at */
export abstract class MoveToBlockGoal extends Goal {
  protected nextStart = 0; protected tryTicks = 0; private maxStay = 0; protected pos: P3 = [0, 0, 0]; private reached = false;
  constructor(protected mob: Mob, public speed: number, private range: number, private vRange = 1, protected vStart = 0) { super(); this.flags = MOVE | JUMP; }
  canUse() {
    if (this.nextStart > 0) { this.nextStart--; return false; }
    this.nextStart = this.nextStartTick();
    return this.findNearest();
  }
  protected nextStartTick(): number { return reduced(200 + this.mob.rnd.int(200)); }
  canContinue() { return this.tryTicks >= -this.maxStay && this.tryTicks <= 1200 && this.valid(this.pos[0], this.pos[1], this.pos[2]); }
  start() { this.moveTo(); this.tryTicks = 0; this.maxStay = this.mob.rnd.int(this.mob.rnd.int(1200) + 1200) + 1200; }
  protected moveTo() { this.mob.nav.moveTo(this.pos[0] + 0.5, this.pos[1] + 1, this.pos[2] + 0.5, this.speed); }
  protected acceptedDistance(): number { return 1; }
  protected target(): P3 { return [this.pos[0], this.pos[1] + 1, this.pos[2]]; }
  everyTick() { return true; }
  tick() {
    const t = this.target(), m = this.mob, d = (t[0] + 0.5 - m.x) ** 2 + (t[1] + 0.5 - m.y) ** 2 + (t[2] + 0.5 - m.z) ** 2, a = this.acceptedDistance();
    if (!(d < a * a)) { this.reached = false; this.tryTicks++; if (this.tryTicks % this.recalcEvery() === 0) m.nav.moveTo(t[0] + 0.5, t[1], t[2] + 0.5, this.speed); }
    else { this.reached = true; this.tryTicks--; }
  }
  protected isReached(): boolean { return this.reached; }
  /** MoveToBlockGoal.shouldRecalculatePath: every two seconds */
  protected recalcEvery(): number { return 40; }
  protected findNearest(): boolean {
    const m = this.mob, bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let y = this.vStart; y <= this.vRange; y = y > 0 ? -y : 1 - y)
      for (let r = 0; r < this.range; r++)
        for (let x = 0; x <= r; x = x > 0 ? -x : 1 - x)
          for (let z = x < r && x > -r ? r : 0; z <= r; z = z > 0 ? -z : 1 - z)
            if (this.valid(bx + x, by + y - 1, bz + z)) { this.pos = [bx + x, by + y - 1, bz + z]; return true; }
    return false;
  }
  protected abstract valid(x: number, y: number, z: number): boolean;
}

// ---------------- mob targets and tame animals
/**
 * NearestAttackableTargetGoal for mobs that a test picks (prey, skeletons): now and then the nearest within the follow range
 * (getTargetSearchArea: the box grown by the range every way, up and down too), always in sight (TargetingConditions checks
 * the line of sight; mustSee only decides whether a target out of sight is given up later); `when` keeps it from running (NonTameRandomTargetGoal: only when wild)
 */
export class NearestMobTargetGoal extends TargetGoal {
  private found: Mob | null = null;
  constructor(mob: Mob, private pick: (o: Mob) => boolean, mustSee: boolean, private interval = 10, private when: () => boolean = () => true, private rangeScale = 1) { super(mob); this.mustSee = mustSee; }
  canUse() {
    const m = this.mob;
    if (!this.when() || (this.interval > 0 && m.rnd.int(reduced(this.interval)) !== 0)) return false;
    const r = m.followRange * this.rangeScale, ey = m.eyeY, b = m.box(), [ax, ay, az] = this.area(r); let best: Mob | null = null, bd = Infinity;
    for (const o of m.world.mobs) {
      // (TargetingConditions.forCombat: one the mob can attack and is not allied to)
      if (o === m || !o.alive || !this.pick(o) || !canAttack(m, o)) continue;
      const q = o.box(); if (!(q[3] > b[0] - ax && q[0] < b[3] + ax && q[4] > b[1] - ay && q[1] < b[4] + ay && q[5] > b[2] - az && q[2] < b[5] + az)) continue;
      const d = (o.x - m.x) ** 2 + (o.y - ey) ** 2 + (o.z - m.z) ** 2, vr = Math.max(r * visibilityPercent(o, m), 2);
      if (d >= bd || m.distSq(o.x, o.y, o.z) > vr * vr || !m.canSee(o.x, o.eyeY, o.z)) continue;
      best = o; bd = d;
    }
    this.found = best; return !!best;
  }
  start() { this.mob.target = this.found; super.start(); }
  /** getTargetSearchArea: how far the box is grown across, up and down, and along */
  protected area(r: number): number[] { return [r, r, r]; }
}
/** SitWhenOrderedToGoal: a tame animal told to sit sits down (on the ground, out of the water, unless its owner is under attack nearby) */
export class SitWhenOrderedToGoal extends Goal {
  constructor(private mob: Mob) { super(); this.flags = JUMP | MOVE; }
  canUse() {
    const m = this.mob, p = m.world.player;
    if (!m.data.tame || m.inWater || !m.onGround) return false;
    if (m.distSq(p.x, p.y, p.z) < 144 && p.lastHurtBy) return false;
    return !!m.data.sitting;
  }
  canContinue() { return !!this.mob.data.sitting; }
  start() { this.mob.nav.stop(); this.mob.data.pose = true; }
  stop() { this.mob.data.pose = false; }
}
/** TamableAnimal.tryToTeleportToOwner: a walkable spot two or three blocks from the owner, ten tries */
export function teleportToOwner(m: Mob) {
  const p = m.world.player, bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), w = m.world, b = w.blocks;
  for (let i = 0; i < 10; i++) {
    const xd = m.rnd.int(7) - 3, zd = m.rnd.int(7) - 3;
    if (Math.abs(xd) < 2 && Math.abs(zd) < 2) continue;
    const yd = m.rnd.int(3) - 1, x = bx + xd, y = by + yd, z = bz + zd;
    if (pathTypeAt(w, w.types, x, y, z) !== 2 /* PT.WALKABLE */) continue;
    if (!m.def.fliesToOwner && w.info.isA(b.name(w.getState(x, y - 1, z)), 'LeavesBlock')) continue;
    const box = m.box(x + 0.5, y, z + 0.5); if (!m.noCollisionAt(box)) continue;
    m.setPos(x + 0.5, y, z + 0.5); m.nav.stop(); return;
  }
}
/** FollowOwnerGoal: a tame animal more than `start` blocks from its owner follows until it is within `stop`, and teleports from twelve */
export class FollowOwnerGoal extends Goal {
  private recalc = 0; private oldWater = 0;
  constructor(private mob: Mob, private speed: number, private startDist: number, private stopDist: number) { super(); this.flags = MOVE | LOOK; }
  private unable(): boolean { return !!this.mob.data.sitting || !this.mob.world.player.alive; }
  canUse() { const m = this.mob, p = m.world.player; return !!m.data.tame && !this.unable() && m.distSq(p.x, p.y, p.z) >= this.startDist * this.startDist; }
  canContinue() { const m = this.mob, p = m.world.player; return !m.nav.isDone() && !this.unable() && !(m.distSq(p.x, p.y, p.z) <= this.stopDist * this.stopDist); }
  start() { this.recalc = 0; this.oldWater = this.mob.malus(9); this.mob.malusOverride.set(9, 0); }
  stop() { this.mob.nav.stop(); this.mob.malusOverride.set(9, this.oldWater); }
  tick() {
    const m = this.mob, p = m.world.player, tp = m.distSq(p.x, p.y, p.z) >= 144;
    if (!tp) m.lookCtl.setLookAt(p.x, p.eyeY, p.z, 10, m.maxHeadXRot());
    if (--this.recalc <= 0) { this.recalc = this.delay(10); if (tp) teleportToOwner(m); else m.nav.moveToMob(p, this.speed); }
  }
}
/** OwnerHurtByTargetGoal and OwnerHurtTargetGoal: a tame animal goes for whoever last hurt its owner, or whatever its owner last hit */
export class OwnerTargetGoal extends TargetGoal {
  private stamp = -1; private found: Target | null = null;
  // (OwnerHurtByTargetGoal and OwnerHurtTargetGoal: TargetGoal(mob, false), kept out of sight)
  constructor(mob: Mob, private hurtBy: boolean, private wants: (t: Target) => boolean) { super(mob); this.mustSee = false; }
  canUse() {
    const m = this.mob, p = m.world.player;
    if (!m.data.tame || m.data.sitting) return false;
    const t = this.hurtBy ? p.lastHurtBy : p.lastHurt, st = this.hurtBy ? p.lastHurtByStamp : p.lastHurtStamp;
    if (!t || st === this.stamp || !canAttack(m, t) || !this.wants(t)) return false;
    this.found = t; return true;
  }
  start() { const p = this.mob.world.player; this.mob.target = this.found; this.stamp = this.hurtBy ? p.lastHurtByStamp : p.lastHurtStamp; super.start(); }
}
/**
 * ClimbOnTopOfPowderSnowGoal: a mob that walks on powder snow (the powder_snow_walkable_mobs tag) and is in it jumps until it
 * is on top, where the block over it is powder snow or has no collision
 */
export class ClimbOnTopOfPowderSnowGoal extends Goal {
  constructor(private m: Mob) { super(); this.flags = JUMP; }
  canUse() {
    const m = this.m, w = m.world;
    if (!(m.wasInPowderSnow || m.inPowderSnow) || !m.def.tags?.has('powder_snow_walkable_mobs')) return false;
    const x = Math.floor(m.x), y = Math.floor(m.y) + 1, z = Math.floor(m.z), s = w.getState(x, y, z);
    return w.blocks.name(s) === 'powder_snow' || w.info.collision[s] === 0;
  }
  everyTick() { return true; }
  tick() { this.m.jumpNext = true; }
}
