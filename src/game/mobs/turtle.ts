// Turtles (Turtle): they come ashore on the beach where they hatched, swim far out to sea and come home again. Fed
// seagrass, two of them make one carry eggs, which it lays in the sand of its home beach; the eggs crack over a few
// nights (TurtleEggBlock) and hatch into young that run for the water and drop a scute when they grow up.
import { Mob, MobDef, MobWorld, SpawnCheck } from './entity';
import { MoveControl } from './nav';
import { PT } from './path';
import {
  Goal, MOVE, BreedGoal, TemptGoal, LookAtPlayerGoal, RandomStrollGoal, MoveToBlockGoal, defaultRandomPos, defaultRandomPosTowards,
  withinManhattan, reduced, panicking,
} from './goals';
import { F } from '../../shared/stateinfo';

const f = Math.fround;
type P3 = [number, number, number];

export class Turtle extends Mob {
  layEggCounter = 0;
  /** where TurtleTravelGoal is taking it far out at sea (its paths then end in water) */
  travelPos: P3 | null = null;
  goingHome = false;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.malusOverride.set(PT.WATER, 0); this.malusOverride.set(PT.DOOR_IRON_CLOSED, -1); this.malusOverride.set(PT.DOOR_WOOD_CLOSED, -1); this.malusOverride.set(PT.DOOR_OPEN, -1);
    this.moveCtl = new TurtleMoveControl(this);
    // TurtlePathNavigation: amphibious; out at sea a path ends in water, else anywhere with a block under it
    this.nav.setAmphibious();
    this.nav.stableOverride = (x, y, z) => (this.travelPos ? w.blocks.name(w.getState(x, y, z)) === 'water' : !(w.info.flags[w.getState(x, y - 1, z)] & F.AIR));
  }
  /** the beach it belongs to (where it spawned or hatched) */
  get home(): P3 { return (this.data.home as P3 | undefined) ?? [Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)]; }
  get hasEgg(): boolean { return !!this.data.egg; }
  set hasEgg(v: boolean) { this.data.egg = v || undefined; }
  get layingEgg(): boolean { return !!this.data.laying; }
  setLayingEgg(on: boolean) { this.layEggCounter = on ? 1 : 0; this.data.laying = on || undefined; }
  /** Vec3i.closerToCenterThan for the home */
  nearHome(d: number): boolean { const h = this.home; return (h[0] + 0.5 - this.x) ** 2 + (h[1] + 0.5 - this.y) ** 2 + (h[2] + 0.5 - this.z) ** 2 < d * d; }
  /** TurtleEggBlock.isSand: a block of the sand tag */
  isSand(x: number, y: number, z: number): boolean { const w = this.world; return w.blockTag(w.getState(x, y, z), 'sand'); }
  /** Turtle.getWalkTargetValue: water (unless on the way home) and sand above all, else the light */
  walkTargetValue(x: number, y: number, z: number): number {
    const w = this.world;
    if (!this.goingHome && (w.info.fluid[w.getState(x, y, z)] & 3) === 1) return 10;
    if (this.isSand(x, y - 1, z)) return 10;
    const l = w.getLight(x, y, z), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - w.skyDarken()), v = raw / 15;
    return v / (4 - 3 * v) - 0.5;
  }
  canFallInLove(): boolean { return super.canFallInLove() && !this.hasEgg; }
  /** Turtle.aiStep: while it lays, sand flies up every quarter second */
  protected aiStep() {
    super.aiStep();
    if (this.alive && this.layingEgg && this.layEggCounter >= 1 && this.layEggCounter % 5 === 0) {
      const x = Math.floor(this.x), y = Math.floor(this.y), z = Math.floor(this.z);
      if (this.isSand(x, y - 1, z)) { this.world.breakEffect(x, y, z, this.world.getState(x, y - 1, z), !!this.data.silent); this.gameEvent('entity_action'); }
    }
  }
  /** Turtle.travelInWater: a stronger stroke than other swimmers, and it sinks slowly unless it is after something or nearly home */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(0.1, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
    if (!this.target && (!this.goingHome || !this.nearHome(20))) this.vy -= 0.005;
  }
  /** Turtle.ageBoundaryReached: grown up, it drops a scute (gameplay/turtle_grow) */
  protected ageBoundaryReached() {
    if (this.baby || !this.world.rule('mobDrops')) return;
    for (const s of this.world.loot('gameplay/turtle_grow', this)) this.world.spawnItem(this.x, this.y, this.z, s);
  }
  /** Turtle.playStepSound: a shamble (the young have their own) */
  protected playStepSound(_on: number) { this.playSound(this.baby ? 'entity.turtle.shamble_baby' : 'entity.turtle.shamble', 0.15, 1); }
  /** Turtle.nextStep: a step every 0.15 blocks more than the walk */
  protected nextStepAt(dist: number): number { return dist + f(0.15); }
}

/** Turtle.TurtleMoveControl: slow on land, slower far from home at sea, and slower still as a hatchling; it climbs as it swims */
class TurtleMoveControl extends MoveControl {
  constructor(private t: Turtle) { super(t); }
  private updateSpeed() {
    const m = this.t;
    if (m.inWater) {
      m.vy += 0.005;
      if (!m.nearHome(16)) m.setSpeed(Math.max(f(m.speed / 2), f(0.08)));
      if (m.baby) m.setSpeed(Math.max(f(m.speed / 3), f(0.06)));
    } else if (m.onGround) m.setSpeed(Math.max(f(m.speed / 2), f(0.06)));
  }
  tick() {
    this.updateSpeed();
    const m = this.t;
    if (this.op === 1 && !m.nav.isDone()) {
      const xd = this.wx - m.x, zd = this.wz - m.z; let yd = this.wy - m.y;
      const dd = Math.sqrt(xd * xd + yd * yd + zd * zd);
      if (dd < 1.0e-5) { m.setSpeed(0); return; }
      yd /= dd;
      m.yRot = this.rotlerpPublic(m.yRot, f(f(Math.atan2(zd, xd) * 180) / f(Math.PI)) - 90, 90); m.yBodyRot = m.yRot;
      const target = f(this.speedMod * m.speedAttr);
      m.setSpeed(f(m.speed + 0.125 * (target - m.speed)));
      m.vy += m.speed * yd * 0.1;
    } else m.setSpeed(0);
  }
}

/** Turtle.TurtlePanicGoal: hurt, it makes for water within seven blocks, else anywhere near */
class TurtlePanicGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private t: Turtle, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.t; if (!panicking(m)) return false;
    const w = this.lookForWater(); if (w) { this.pos = w; return true; }
    const p = defaultRandomPos(m, 5, 4); if (!p) return false;
    this.pos = p; return true;
  }
  /** PanicGoal.lookForWater: none from inside a block, else the first water in the search order of BlockPos.findClosestMatch */
  private lookForWater(): P3 | null {
    const m = this.t, w = m.world, bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    if (w.info.collision[w.getState(bx, by, bz)] !== 0) return null;
    for (const [x, y, z] of withinManhattan(bx, by, bz, 7, 1, 7)) if ((w.info.fluid[w.getState(x, y, z)] & 3) === 1) return [x, y, z];
    return null;
  }
  start() { this.t.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); this.t.data.panic = true; }
  stop() { this.t.data.panic = false; }
  canContinue() { return !this.t.nav.isDone(); }
}
/** Turtle.TurtleBreedGoal: instead of a young one, the turtle comes away with eggs to lay */
class TurtleBreedGoal extends BreedGoal {
  constructor(private t: Turtle, speed: number) { super(t, speed); }
  canUse() { return super.canUse() && !this.t.hasEgg; }
  protected breed(m: Mob, p: Mob) {
    this.t.hasEgg = true;
    m.world.stat?.('custom', 'animals_bred');
    const adv = m.world.adv; adv?.bredAnimals(adv.mobEnt(m), adv.mobEnt(p), null);
    m.age = 6000; p.age = 6000; m.inLove = 0; p.inLove = 0;
    if (m.world.rule('mobDrops')) m.world.giveXp(m.rnd.int(7) + 1, m.x, m.y, m.z, true);
  }
}
/** Turtle.TurtleGoHomeGoal: one with eggs heads home at once, any other now and then when it is far from home */
class TurtleGoHomeGoal extends Goal {
  private stuck = false; private closeTicks = 0;
  constructor(private t: Turtle, private speed: number) { super(); }
  canUse() {
    const m = this.t;
    if (m.baby) return false;
    if (m.hasEgg) return true;
    return m.rnd.int(reduced(700)) !== 0 ? false : !m.nearHome(64);
  }
  start() { this.t.goingHome = true; this.stuck = false; this.closeTicks = 0; }
  stop() { this.t.goingHome = false; }
  canContinue() { return !this.t.nearHome(7) && !this.stuck && this.closeTicks <= this.delay(600); }
  tick() {
    const m = this.t, h = m.home, close = m.nearHome(16);
    if (close) this.closeTicks++;
    if (!m.nav.isDone()) return;
    const hx = h[0] + 0.5, hy = h[1], hz = h[2] + 0.5;
    let p = defaultRandomPosTowards(m, 16, 3, hx, hy, hz, Math.PI / 10) ?? defaultRandomPosTowards(m, 8, 7, hx, hy, hz, Math.PI / 2);
    if (p && !close && m.world.blocks.name(m.world.getState(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))) !== 'water') p = defaultRandomPosTowards(m, 16, 5, hx, hy, hz, Math.PI / 2);
    if (!p) { this.stuck = true; return; }
    m.nav.moveTo(p[0], p[1], p[2], this.speed);
  }
}
/** Turtle.TurtleGoToWaterGoal: back to the water within 24 blocks (a hatchling runs for it) */
class TurtleGoToWaterGoal extends MoveToBlockGoal {
  constructor(private t: Turtle, speed: number) { super(t, t.baby ? 2 : speed, 24, 1, -1); }
  canContinue() { return !this.t.inWater && this.tryTicks <= 1200 && this.valid(this.pos[0], this.pos[1], this.pos[2]); }
  canUse() {
    const m = this.t;
    if (m.baby && !m.inWater) return super.canUse();
    return !m.goingHome && !m.inWater && !m.hasEgg ? super.canUse() : false;
  }
  protected recalcEvery(): number { return 160; }
  protected valid(x: number, y: number, z: number): boolean { return this.t.world.blocks.name(this.t.world.getState(x, y, z)) === 'water'; }
}
/** Turtle.TurtleLayEggGoal: at home with eggs, to sand with air above it, where it digs for ten seconds and lays one to four */
class TurtleLayEggGoal extends MoveToBlockGoal {
  constructor(private t: Turtle, speed: number) { super(t, speed, 16); }
  canUse() { return this.t.hasEgg && this.t.nearHome(9) ? super.canUse() : false; }
  canContinue() { return super.canContinue() && this.t.hasEgg && this.t.nearHome(9); }
  tick() {
    super.tick();
    const m = this.t;
    if (m.inWater || !this.isReached()) return;
    if (m.layEggCounter < 1) m.setLayingEgg(true);
    else if (m.layEggCounter > this.delay(200)) {
      const w = m.world, x = Math.floor(m.x), y = Math.floor(m.y), z = Math.floor(m.z);
      // (26.4: not from a silent turtle)
      if (!m.data.silent) w.sound('entity.turtle.lay_egg', x + 0.5, y + 0.5, z + 0.5, 0.3, 0.9 + Math.random() * 0.2);
      const ex = this.pos[0], ey = this.pos[1] + 1, ez = this.pos[2];
      const egg = w.blocks.with(w.blocks.id('turtle_egg'), 'eggs', String(m.rnd.int(4) + 1));
      w.setBlock(ex, ey, ez, egg);
      w.gameEvent?.('block_place', ex + 0.5, ey + 0.5, ez + 0.5, m, egg);
      m.hasEgg = false; m.setLayingEgg(false); m.inLove = 600;
    }
    if (m.layingEgg) m.layEggCounter++;
  }
  protected valid(x: number, y: number, z: number): boolean { const w = this.t.world; return !!(w.info.flags[w.getState(x, y + 1, z)] & F.AIR) && this.t.isSand(x, y, z); }
}
/** Turtle.TurtleRandomStrollGoal: wandering only on land, and not while going home or carrying eggs */
class TurtleStrollGoal extends RandomStrollGoal {
  constructor(private t: Turtle, speed: number, interval: number) { super(t, speed, interval); }
  canUse() { const m = this.t; return !m.inWater && !m.goingHome && !m.hasEgg ? super.canUse() : false; }
}
/** Turtle.TurtleTravelGoal: in the sea, a far point (up to 512 blocks away) to swim towards a stretch at a time */
class TurtleTravelGoal extends Goal {
  private stuck = false;
  constructor(private t: Turtle, private speed: number) { super(); }
  canUse() { const m = this.t; return !m.goingHome && !m.hasEgg && m.inWater; }
  start() {
    const m = this.t, r = m.rnd;
    const xt = r.int(1025) - 512; let yt = r.int(9) - 4; const zt = r.int(1025) - 512;
    if (yt + m.y > (m.world.seaLevel ?? 63) - 1) yt = 0;
    m.travelPos = [Math.floor(xt + m.x), Math.floor(yt + m.y), Math.floor(zt + m.z)];
    this.stuck = false;
  }
  tick() {
    const m = this.t, tp = m.travelPos;
    if (!tp) { this.stuck = true; return; }
    if (!m.nav.isDone()) return;
    let p = defaultRandomPosTowards(m, 16, 3, tp[0] + 0.5, tp[1], tp[2] + 0.5, Math.PI / 10) ?? defaultRandomPosTowards(m, 8, 7, tp[0] + 0.5, tp[1], tp[2] + 0.5, Math.PI / 2);
    // (only where the chunks for 34 blocks around are loaded)
    if (p) { const xc = Math.floor(p[0]), zc = Math.floor(p[2]); if (!m.world.isLoaded(xc - 34, zc - 34) || !m.world.isLoaded(xc + 34, zc + 34) || !m.world.isLoaded(xc - 34, zc + 34) || !m.world.isLoaded(xc + 34, zc - 34)) p = null; }
    if (!p) { this.stuck = true; return; }
    m.nav.moveTo(p[0], p[1], p[2], this.speed);
  }
  canContinue() { const m = this.t; return !m.nav.isDone() && !this.stuck && !m.goingHome && m.inLove <= 0 && !m.hasEgg; }
  stop() { this.t.travelPos = null; }
}

export function turtle(): MobDef {
  return {
    type: 'turtle', width: 1.2, height: 0.4, eye: 0.34, babyWidth: 0.36, babyHeight: 0.12, babyEye: 0.102, maxHealth: 30, speed: 0.25, stepHeight: 1, shadow: 0.7,
    food: 'turtle_food', notPushedByFluid: true, ambientInterval: 200,
    sounds: { ambient: 'entity.turtle.ambient_land', hurt: 'entity.turtle.hurt', death: 'entity.turtle.death', step: 'entity.turtle.shamble' },
    // Turtle.getAmbientSound: on land when grown; the hurt and death of the young are their own
    sound: (m, kind) => kind === 'ambient' ? (!m.inWater && m.onGround && !m.baby ? 'entity.turtle.ambient_land' : undefined) : m.baby ? `entity.turtle.${kind}_baby` : `entity.turtle.${kind}`,
    swimSound: 'entity.turtle.swim',
    create: (w, d) => new Turtle(w, d),
    // Turtle.finalizeSpawn: its home is where it appears
    finalize: (m) => { m.data.home = [Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)]; },
    // Turtle.checkTurtleSpawnRules: on sand, below four blocks over the sea, bright enough
    spawnRule: (c: SpawnCheck) => c.y < c.seaLevel + 4 && c.tag(0, -1, 0, 'sand') && c.light(0, 0, 0) > 8,
    goals: (m) => {
      const t = m as Turtle;
      m.goals.add(0, new TurtlePanicGoal(t, 1.2));
      m.goals.add(1, new TurtleBreedGoal(t, 1.0));
      m.goals.add(1, new TurtleLayEggGoal(t, 1.0));
      m.goals.add(2, new TemptGoal(m, 1.1, 'turtle_food'));
      m.goals.add(3, new TurtleGoToWaterGoal(t, 1.0));
      m.goals.add(4, new TurtleGoHomeGoal(t, 1.0));
      m.goals.add(7, new TurtleTravelGoal(t, 1.0));
      m.goals.add(8, new LookAtPlayerGoal(m, 8));
      m.goals.add(9, new TurtleStrollGoal(t, 1.0, 100));
    },
  };
}

/**
 * Zombie.ZombieAttackTurtleEggGoal (RemoveBlockGoal): zombies (and their kin) seek out turtle eggs within 24 blocks with
 * two blocks of air above, stamp on them for three seconds and break them (mob_griefing permitting)
 */
export class ZombieAttackTurtleEggGoal extends MoveToBlockGoal {
  private sinceReached = 0;
  constructor(mob: Mob, speed: number, vRange: number) { super(mob, speed, 24, vRange); }
  canUse() {
    if (!this.mob.world.mobGriefing()) return false;
    if (this.nextStart > 0) { this.nextStart--; return false; }
    if (this.findNearest()) { this.nextStart = reduced(20); return true; }
    this.nextStart = this.nextStartTick(); return false;
  }
  start() { super.start(); this.sinceReached = 0; }
  stop() { this.mob.nav.stop(); this.mob.fallDistance = 1; }
  protected acceptedDistance(): number { return 1.14; }
  tick() {
    super.tick();
    const m = this.mob, w = m.world, egg = this.eggNear(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z));
    if (!this.isReached() || !egg) return;
    if (this.sinceReached > 0) {
      m.vy = 0.3;
      for (let i = 0; i < 3; i++) w.itemCrumb?.('egg', egg[0] + 0.5, egg[1] + 0.7, egg[2] + 0.5);
    }
    if (this.sinceReached % 2 === 0) {
      m.vy = -0.3;
      // (26.4: not from a silent zombie, nor the egg's breaking below)
      if (this.sinceReached % 6 === 0 && !m.data.silent) w.sound('entity.zombie.destroy_egg', this.pos[0] + 0.5, this.pos[1] + 0.5, this.pos[2] + 0.5, 0.5, 0.9 + m.rnd.float() * 0.2);
    }
    if (this.sinceReached > 60) {
      w.removeBlock?.(egg[0], egg[1], egg[2]);
      for (let i = 0; i < 20; i++) w.particle('poof', egg[0] + 0.5, egg[1], egg[2] + 0.5, m.rnd.gaussian() * 0.02, m.rnd.gaussian() * 0.02, m.rnd.gaussian() * 0.02);
      if (!m.data.silent) w.sound('entity.turtle.egg_break', egg[0] + 0.5, egg[1] + 0.5, egg[2] + 0.5, 0.7, 0.9 + Math.random() * 0.2);
    }
    this.sinceReached++;
  }
  /** RemoveBlockGoal.getPosWithBlock: an egg where it stands or right around (below, the sides, two below) */
  private eggNear(x: number, y: number, z: number): P3 | null {
    const w = this.mob.world, is = (p: P3) => w.blocks.name(w.getState(p[0], p[1], p[2])) === 'turtle_egg';
    for (const p of [[x, y, z], [x, y - 1, z], [x - 1, y, z], [x + 1, y, z], [x, y, z - 1], [x, y, z + 1], [x, y - 2, z]] as P3[]) if (is(p)) return p;
    return null;
  }
  protected valid(x: number, y: number, z: number): boolean {
    const w = this.mob.world, air = (yy: number) => !!(w.info.flags[w.getState(x, yy, z)] & F.AIR);
    return w.isLoaded(x, z) && w.blocks.name(w.getState(x, y, z)) === 'turtle_egg' && air(y + 1) && air(y + 2);
  }
}
