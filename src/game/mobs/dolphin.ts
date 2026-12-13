// Dolphins (Dolphin, AgeableWaterCreature) and the swimming controls and goals they share with the other swimmers:
// dolphins swim about the oceans in pods, leap out of the water, come up for air, dry out on land, play with items they
// find in the water (picking them up, tossing them, swimming after them), swim along with a swimming player and give
// them dolphin's grace, and once fed raw fish lead the way to the nearest shipwreck or ocean ruin. Hurt, they fight back
// together; they keep away from guardians.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import { MoveControl, LookControl } from './nav';
import { Goal, MOVE, LOOK, JUMP, RandomStrollGoal, RandomLookAroundGoal, LookAtPlayerGoal, MeleeAttackGoal, AvoidEntityGoal, HurtByTargetGoal, defaultRandomPos, defaultRandomPosTowards, reduced } from './goals';
import { PT } from './path';
import { F } from '../../shared/stateinfo';
import type { ItemStack } from '../items';

const f = Math.fround, RAD = 180 / Math.PI, DEG = Math.PI / 180;
const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
const towards = (from: number, to: number, max: number) => from + Math.min(Math.max(wrap(to - from), -max), max);
const isWater = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(Math.floor(x), Math.floor(y), Math.floor(z))] & 3) === 1;
const isWaterSource = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(Math.floor(x), Math.floor(y), Math.floor(z))] & 7) === 5;

/**
 * SmoothSwimmingMoveControl: under water it turns towards the waypoint a little at a time (pitch included) and swims at
 * a share of its speed along its pitch; out of the water it slows down while it turns; a little lift in the water
 */
export class SmoothSwimmingMoveControl extends MoveControl {
  constructor(mob: Mob, private maxTurnX: number, private maxTurnY: number, private inWater: number, private outWater: number, private gravity: boolean) { super(mob); }
  tick() {
    const m = this.mob;
    if (this.gravity && m.inWater) m.vy += 0.005;
    if (this.hasWanted() && !m.nav.isDone()) {
      const xd = this.wx - m.x, yd = this.wy - m.y, zd = this.wz - m.z;
      if (xd * xd + yd * yd + zd * zd < 2.5000003e-7) { m.zza = 0; return; }
      const yRotD = f(f(Math.atan2(zd, xd) * RAD) - 90);
      m.yRot = this.rotlerp(m.yRot, yRotD, this.maxTurnY); m.yBodyRot = m.yRot; m.yHeadRot = m.yRot;
      const speed = f(this.speedMod * m.speedAttr);
      if (m.inWater) {
        m.setSpeed(f(speed * this.inWater));
        const sd = Math.sqrt(xd * xd + zd * zd);
        if (Math.abs(yd) > 1.0e-5 || Math.abs(sd) > 1.0e-5) {
          const xRotD = Math.min(Math.max(wrap(f(-(Math.atan2(yd, sd) * RAD))), -this.maxTurnX), this.maxTurnX);
          m.xRot = towards(m.xRot, xRotD, 5);
        }
        const c = Math.cos(m.xRot * DEG), s = Math.sin(m.xRot * DEG);
        m.zza = f(c * speed); m.yya = f(-s * speed);
      } else {
        // getTurningSpeedFactor: full speed within ten degrees, none from sixty on
        const left = Math.abs(wrap(m.yRot - yRotD)), k = 1 - Math.min(Math.max((left - 10) / 50, 0), 1);
        m.setSpeed(f(speed * this.outWater * k));
      }
    } else { m.setSpeed(0); m.xxa = 0; m.yya = 0; m.zza = 0; }
  }
}
/** SmoothSwimmingLookControl: the head leads a little (by twenty degrees) and the body follows it four degrees a tick past a limit */
export class SmoothSwimmingLookControl extends LookControl {
  constructor(mob: Mob, private maxFromCenter: number) { super(mob); }
  tick() {
    const m = this.mob;
    if (this.cooldown > 0) {
      this.cooldown--;
      const xd = this.wx - m.x, yd = this.wy - m.eyeY, zd = this.wz - m.z, sd = Math.sqrt(xd * xd + zd * zd);
      if (Math.abs(zd) > 1.0e-5 || Math.abs(xd) > 1.0e-5) m.yHeadRot = towards(m.yHeadRot, f(Math.atan2(zd, xd) * RAD) - 90 + 20, this.yMax);
      if (Math.abs(yd) > 1.0e-5 || Math.abs(sd) > 1.0e-5) m.xRot = towards(m.xRot, f(-(Math.atan2(yd, sd) * RAD)) + 10, this.xMax);
    } else {
      if (m.nav.isDone()) m.xRot = towards(m.xRot, 0, 5);
      m.yHeadRot = towards(m.yHeadRot, m.yBodyRot, this.yMax);
    }
    const d = wrap(m.yHeadRot - m.yBodyRot);
    if (d < -this.maxFromCenter) m.yBodyRot -= 4; else if (d > this.maxFromCenter) m.yBodyRot += 4;
  }
}
/** BreathAirGoal: short of air, up to the nearest spot with air above it (or eight blocks up) */
export class BreathAirGoal extends Goal {
  constructor(private mob: Mob) { super(); this.flags = MOVE | LOOK; }
  canUse() { return this.mob.airSupply < 140; }
  canContinue() { return this.canUse(); }
  interruptable() { return false; }
  start() { this.mob.nav.stop(); this.findAir(); }
  private findAir() {
    const m = this.mob, w = m.world, bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    let dest: number[] | null = null;
    // BlockPos.neighborColumn: straight up first, then around
    for (let y = by; y <= by + 8 && !dest; y++) for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const s = w.getState(bx + dx, y, bz + dz), n = w.blocks.name(s);
      if (((w.info.fluid[s] & 3) === 0 || n === 'bubble_column') && (w.info.flags[s] & F.PATH_LAND)) { dest = [bx + dx, y, bz + dz]; break; }
    }
    dest ??= [bx, Math.floor(m.y + 8), bz];
    m.nav.moveTo(dest[0], dest[1] + 1, dest[2], 1);
  }
  tick() { const m = this.mob; this.findAir(); m.moveRelative(0.02, m.xxa, m.yya, m.zza); m.move(m.vx, m.vy, m.vz); }
}
/** TryFindLiquidGoal: on dry ground, towards water within two blocks (26.4: sources of it, FluidState.isSourceOfType) */
export class TryFindLiquidGoal extends Goal {
  constructor(private mob: Mob) { super(); }
  canUse() { const m = this.mob; return m.onGround && !isWaterSource(m.world, m.x, m.y, m.z); }
  start() {
    const m = this.mob, w = m.world;
    for (let y = Math.floor(m.y - 2); y <= Math.floor(m.y); y++) for (let x = Math.floor(m.x - 2); x <= Math.floor(m.x + 2); x++) for (let z = Math.floor(m.z - 2); z <= Math.floor(m.z + 2); z++) {
      if (isWaterSource(w, x, y, z)) { m.moveCtl.setWanted(x, y, z, 1); return; }
    }
  }
}
/** RandomSwimmingGoal: a spot within ten blocks that is water (BehaviorUtils.getRandomSwimmablePos) */
export class RandomSwimmingGoal extends RandomStrollGoal {
  protected position() {
    const m = this.mob, w = m.world;
    let p = defaultRandomPos(m, 10, 7), n = 0;
    while (p && !(w.info.flags[w.getState(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))] & F.PATH_WATER) && n++ < 10) p = defaultRandomPos(m, 10, 7);
    return p;
  }
}

/** DolphinJumpGoal: now and then, where the water ahead and the air above it are clear, a leap out of the water */
class DolphinJumpGoal extends Goal {
  private interval: number; private breached = false;
  constructor(private d: Dolphin, interval: number) { super(); this.interval = reduced(interval); this.flags = MOVE | JUMP; }
  /** Entity.getMotionDirection: the way it faces */
  private dir(): [number, number] { const q = Math.floor(this.d.yRot / 90 + 0.5) & 3; return [[0, 1], [-1, 0], [0, -1], [1, 0]][q] as [number, number]; }
  canUse() {
    const d = this.d, w = d.world; if (d.rnd.int(this.interval) !== 0) return false;
    const [sx, sz] = this.dir(), bx = Math.floor(d.x), by = Math.floor(d.y), bz = Math.floor(d.z);
    for (const i of [0, 1, 4, 5, 6, 7]) {
      const x = bx + sx * i, z = bz + sz * i, s = w.getState(x, by, z);
      if ((w.info.fluid[s] & 3) !== 1 || w.blockTag(s, 'blocks_dolphin_jump')) return false;
      if (w.getState(x, by + 1, z) !== 0 || w.getState(x, by + 2, z) !== 0) return false;
    }
    return true;
  }
  canContinue() { const d = this.d, yd = d.vy; return (!(yd * yd < 0.03) || d.xRot === 0 || !(Math.abs(d.xRot) < 10) || !d.inWater) && !d.onGround; }
  interruptable() { return false; }
  start() { const d = this.d, [sx, sz] = this.dir(); d.vx += sx * 0.6; d.vy += 0.7; d.vz += sz * 0.6; d.nav.stop(); this.breached = false; }
  stop() { this.d.xRot = 0; }
  everyTick() { return true; }
  tick() {
    const d = this.d, was = this.breached;
    if (!was) this.breached = isWater(d.world, d.x, d.y, d.z);
    if (this.breached && !was) d.playSound('entity.dolphin.jump', 1, 1);
    if (d.vy * d.vy < 0.03 && d.xRot !== 0) d.xRot = d.xRot + 0.2 * wrap(0 - d.xRot);
    else if (Math.hypot(d.vx, d.vy, d.vz) > 1.0e-5) d.xRot = f(Math.atan2(-d.vy, Math.hypot(d.vx, d.vz)) * RAD);
  }
}
/** Dolphin.DolphinSwimWithPlayerGoal: a swimming player within ten blocks gets company and dolphin's grace */
class SwimWithPlayerGoal extends Goal {
  constructor(private d: Dolphin, private speed: number) { super(); this.flags = MOVE | LOOK; }
  private swimming(): boolean { const p = this.d.world.player; return p.alive && !p.spectator && !!this.d.world.playerSwimming?.(); }
  canUse() { const d = this.d, p = d.world.player; return this.swimming() && d.distSq(p.x, p.y, p.z) <= 100 && d.target !== p; }
  canContinue() { const d = this.d, p = d.world.player; return this.swimming() && d.distSq(p.x, p.y, p.z) < 256; }
  start() { this.d.world.giveEffect(this.d.world.player, { id: 'dolphins_grace', dur: 100, amp: 0 }); }
  stop() { this.d.nav.stop(); }
  tick() {
    const d = this.d, p = d.world.player;
    d.lookCtl.setLookAt(p.x, p.eyeY, p.z, d.maxHeadYRot() + 20, d.maxHeadXRot());
    if (d.distSq(p.x, p.y, p.z) < 6.25) d.nav.stop(); else d.nav.moveToMob(p, this.speed);
    if (this.swimming() && d.rnd.int(6) === 0) d.world.giveEffect(p, { id: 'dolphins_grace', dur: 100, amp: 0 });
  }
}
/** Dolphin.DolphinSwimToTreasureGoal: a dolphin that was fed leads the way to the nearest shipwreck or ocean ruin, with happy sparkles */
class SwimToTreasureGoal extends Goal {
  private stuck = false; private asked = false;
  constructor(private d: Dolphin) { super(); this.flags = MOVE | LOOK; }
  interruptable() { return false; }
  canUse() { return !!this.d.data.gotFish && this.d.airSupply >= 100; }
  private there(): boolean { const t = this.d.data.treasure as number[] | undefined; return !!t && (t[0] + 0.5 - this.d.x) ** 2 + (Math.floor(this.d.y) + 0.5 - this.d.y) ** 2 + (t[2] + 0.5 - this.d.z) ** 2 < 16; }
  canContinue() { const d = this.d; return (this.asked || !!d.data.treasure) && !this.there() && !this.stuck && d.airSupply >= 100; }
  start() {
    const d = this.d; this.stuck = false; d.nav.stop(); d.data.treasure = undefined; this.asked = true;
    // ServerLevel.findNearestMapStructure(#dolphin_located): asked of the generator, answered a little later
    void d.world.locateStructure?.('dolphin_located', Math.floor(d.x), Math.floor(d.y), Math.floor(d.z)).then((pos) => {
      this.asked = false;
      if (pos) { d.data.treasure = pos; d.sparkle(); } else this.stuck = true;
    });
  }
  stop() { const d = this.d; if (!d.data.treasure || this.there() || this.stuck) d.data.gotFish = false; this.asked = false; }
  tick() {
    const d = this.d, t = d.data.treasure as number[] | undefined; if (!t) return;
    if (!d.closeToNextPos() && !d.nav.isDone()) return;
    const tx = t[0] + 0.5, ty = t[1] + 0.5, tz = t[2] + 0.5;
    let next = defaultRandomPosTowards(d, 16, 1, tx, ty, tz, Math.PI / 8) ?? defaultRandomPosTowards(d, 8, 4, tx, ty, tz, Math.PI / 2);
    if (next) {
      const s = d.world.getState(Math.floor(next[0]), Math.floor(next[1]), Math.floor(next[2]));
      if ((d.world.info.fluid[s] & 3) !== 1 || !(d.world.info.flags[s] & F.PATH_WATER)) next = defaultRandomPosTowards(d, 8, 5, tx, ty, tz, Math.PI / 2);
    }
    if (!next) { this.stuck = true; return; }
    d.lookCtl.setLookAt(next[0], next[1], next[2], d.maxHeadYRot() + 20, d.maxHeadXRot());
    d.nav.moveTo(next[0], next[1], next[2], 1.3);
    if (d.rnd.int(this.delay(80)) === 0) d.sparkle();
  }
}
/** Dolphin.ItemGoal.dropItem: what it holds is tossed ahead of it, to be picked up only after two seconds */
function tossHeld(d: Dolphin): boolean {
  const st = d.data.handStack as ItemStack | undefined; if (!d.hand || !st) return false;
  const yr = d.yRot * DEG, xr = d.xRot * DEG, dir = d.rnd.float() * Math.PI * 2, p2 = 0.02 * d.rnd.float();
  d.world.villagers?.throwItem(d.x, d.eyeY - 0.3, d.z, { ...st }, 0.3 * -Math.sin(yr) * Math.cos(xr) + Math.cos(dir) * p2, 0.3 * Math.sin(xr) * 1.5, 0.3 * Math.cos(yr) * Math.cos(xr) + Math.sin(dir) * p2, 40);
  d.hand = null; d.data.handStack = undefined;
  return true;
}
/** the items lying in water within eight blocks that may be picked up (Dolphin.ALLOWED_ITEMS) */
function itemsNear(d: Dolphin) {
  const b = d.box(), h = d.world.villagers; if (!h) return [];
  return h.items([b[0] - 8, b[1] - 8, b[2] - 8, b[3] + 8, b[4] + 8, b[5] + 8]).filter((it) => !it.gone && !it.delayed && isWater(d.world, it.x, it.y, it.z));
}
/** Dolphin.MoveToItemGoal: after an item in the water, with a playful sound; what it held goes when it gives up */
class MoveToItemGoal extends Goal {
  private cooldown = 0;
  constructor(private d: Dolphin) { super(); this.flags = MOVE; }
  canUse() { return this.cooldown <= this.d.tickCount && itemsNear(this.d).length > 0; }
  stop() { if (tossHeld(this.d)) this.cooldown = this.d.tickCount + this.d.rnd.int(100); }
  start() { const d = this.d, l = itemsNear(d); if (l.length) { d.nav.moveTo(l[0].x, l[0].y, l[0].z, 1.2); d.playSound('entity.dolphin.play', 1, 1); } this.cooldown = 0; }
  tick() { const l = itemsNear(this.d); if (l.length) this.d.nav.moveTo(l[0].x, l[0].y, l[0].z, 1.2); }
}
/** Dolphin.PlayWithItemsGoal: what it picked up is tossed again at once */
class PlayWithItemsGoal extends Goal {
  constructor(private d: Dolphin) { super(); }
  canUse() { return !!this.d.hand; }
  stop() { tossHeld(this.d); }
  tick() { tossHeld(this.d); }
}

export class Dolphin extends Mob {
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new SmoothSwimmingMoveControl(this, 85, 10, 0.02, 0.1, true); this.lookCtl = new SmoothSwimmingLookControl(this, 10);
    // AgeableWaterCreature: water costs nothing to path through; WaterBoundPathNavigation, breaching the surface
    this.malusOverride.set(PT.WATER, 0); this.nav.setWater(true);
    this.airSupply = 4800;
  }
  maxHeadXRot(): number { return 1; }
  maxHeadYRot(): number { return 1; }
  /** the moistness: two minutes out of the water and rain, then it dries out */
  get moist(): number { return this.data.moist ?? 2400; }
  /** Dolphin.closeToNextPos: within twelve blocks of where the navigation is headed */
  closeToNextPos(): boolean { const t = this.nav.target; return !!t && (t[0] + 0.5 - this.x) ** 2 + (t[1] + 0.5 - this.y) ** 2 + (t[2] + 0.5 - this.z) ** 2 < 144; }
  /** entity event 38: happy villager sparkles around it */
  sparkle() {
    for (let i = 0; i < 7; i++) this.world.particle('happy_villager', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.2, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.01, this.rnd.gaussian() * 0.01, this.rnd.gaussian() * 0.01);
  }
  /** Dolphin.travelInWater: its own push and drag; it sinks slowly with nothing to chase */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(this.speed, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
    if (!this.target) this.vy -= 0.005;
  }
  tick() {
    super.tick();
    if (this.removed || !this.alive) return;
    if (this.inWater || this.world.inRain(this.x, this.y, this.z, this.y + this.height)) this.data.moist = 2400;
    else {
      this.data.moist = this.moist - 1;
      if (this.moist <= 0) this.hurt('dry_out', 1);
      // out of the water on the ground it flops about
      if (this.onGround) { this.vx += (this.rnd.float() * 2 - 1) * 0.2; this.vy += 0.5; this.vz += (this.rnd.float() * 2 - 1) * 0.2; this.yRot = this.rnd.float() * 360; this.onGround = false; }
    }
    // the bubbles it leaves behind while it swims fast (on the client)
    if (this.inWater && this.vx * this.vx + this.vy * this.vy + this.vz * this.vz > 0.03) {
      const yr = this.yRot * DEG, xr = this.xRot * DEG, vx = -Math.sin(yr) * Math.cos(xr), vy = -Math.sin(xr), vz = Math.cos(yr) * Math.cos(xr);
      const c = Math.cos(yr) * 0.3, s = Math.sin(yr) * 0.3, k = 1.2 - Math.random() * 0.7;
      for (let i = 0; i < 2; i++) {
        this.world.particle('dolphin', this.x - vx * k + c, this.y - vy, this.z - vz * k + s, 0, 0, 0);
        this.world.particle('dolphin', this.x - vx * k - c, this.y - vy, this.z - vz * k - s, 0, 0, 0);
      }
    }
  }
  /** Mob.aiStep with Dolphin.pickUpItem: an item it touches goes into its mouth while that is empty (mob griefing allowing) */
  protected aiStep() {
    super.aiStep();
    const w = this.world, h = w.villagers; if (!this.alive || this.hand || !h || !w.mobGriefing()) return;
    const b = this.box();
    for (const it of h.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) {
      if (it.gone || it.delayed || it.stack.count <= 0) continue;
      this.hand = it.stack.id; this.data.handStack = { ...it.stack }; this.data.gearDrop = [false, false, false, false, true, false];
      it.take(it.stack.count, this); break;
    }
  }
  /** Dolphin.mobInteract: raw fish makes a young one grow, a grown one leads the way to treasure */
  interact(item: string | null): boolean {
    if (!item || !this.world.inTag(item, 'fishes')) return super.interact(item);
    this.playSound('entity.dolphin.eat', 1, 1);
    if (this.baby) { this.age = Math.min(0, this.age + Math.floor(-this.age / 20 * 0.1) * 20); if (this.age === 0) this.age = this.forcedAge; }
    else this.data.gotFish = true;
    return true;
  }
}

export function dolphin(): MobDef {
  return {
    type: 'dolphin', width: 0.9, height: 0.6, eye: 0.3, babyWidth: f(0.9 * 0.65), babyHeight: f(0.6 * 0.65), babyEye: 0.09375,
    maxHealth: 10, speed: 1.2, attackDamage: 3, shadow: 0.7, category: 'water_creature', placement: 'water', notPushedByFluid: true, maxAir: 4800, fullBreath: true, babyHarmless: true,
    xp: undefined, ambientInterval: 120, babyChance: 0.1, maxCluster: 4, food: '', fixedAge: false,
    sounds: { hurt: 'entity.dolphin.hurt', death: 'entity.dolphin.death' }, swimSound: 'entity.dolphin.swim', splashSound: 'entity.dolphin.splash',
    // Dolphin.playAttackSound
    onHit: (m) => m.playSound('entity.dolphin.attack', 1, 1),
    sound: (m, kind) => kind === 'ambient' ? (m.inWater ? 'entity.dolphin.ambient_water' : 'entity.dolphin.ambient') : `entity.dolphin.${kind}`,
    create: (w, d) => new Dolphin(w, d),
    // AgeableWaterCreature.checkSurfaceAgeableWaterCreatureSpawnRules: from the sea level down thirteen blocks, water below and above
    spawnRule: (c) => c.y >= c.seaLevel - 13 && c.y <= c.seaLevel && c.fluid(0, -1, 0) === 1 && c.block(0, 1, 0) === 'water',
    finalize: (m) => { m.airSupply = 4800; m.xRot = 0; },
    goals: (m) => {
      const d = m as Dolphin;
      m.goals.add(0, new BreathAirGoal(m)); m.goals.add(0, new TryFindLiquidGoal(m)); m.goals.add(1, new SwimToTreasureGoal(d)); m.goals.add(2, new SwimWithPlayerGoal(d, 4));
      m.goals.add(4, new RandomSwimmingGoal(m, 1, 10)); m.goals.add(4, new RandomLookAroundGoal(m)); m.goals.add(5, new LookAtPlayerGoal(m, 6)); m.goals.add(5, new DolphinJumpGoal(d, 10));
      m.goals.add(6, new MeleeAttackGoal(m, 1.2, true)); m.goals.add(7, new MoveToItemGoal(d)); m.goals.add(8, new PlayWithItemsGoal(d));
      m.goals.add(8, new FollowPlayerRiddenGoal(m, 'boat')); m.goals.add(8, new FollowPlayerRiddenGoal(m, 'nautilus'));
      m.goals.add(9, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'guardian' || o.def.type === 'elder_guardian' }, 8, 1, 1));
      // HurtByTargetGoal(Guardian): whoever hurt it, but not a guardian; the others around join in
      m.targets.add(1, new HurtByTargetGoal(m, true, (o) => !(o instanceof Mob && (o.def.type === 'guardian' || o.def.type === 'elder_guardian'))));
    },
  };
}
/** Direction.fromYRot: the horizontal way a yaw faces, as [x, z] */
const facing = (yaw: number): [number, number] => { const i = Math.floor(yaw / 90 + 0.5) & 3; return i === 0 ? [0, 1] : i === 1 ? [-1, 0] : i === 2 ? [0, -1] : [1, 0]; };
/**
 * FollowPlayerRiddenEntityGoal (a boat, or a nautilus): while the player steers one within five blocks and keeps moving, the
 * dolphin goes to the block behind it (one lower), then ten blocks ahead of it the way the player faces, falling back behind
 * once more than twelve blocks off, swimming a little faster itself all the while (no flags: beside its other goals)
 */
class FollowPlayerRiddenGoal extends Goal {
  private following = false; private recalc = 0; private ahead = false;
  constructor(private m: Mob, private kind: 'boat' | 'nautilus') { super(); }
  private moved(): boolean { const p = this.m.world.player; return Math.hypot(p.motion[0], p.motion[2]) > 1.0e-5; }
  private ridden(): boolean {
    const m = this.m, p = m.world.player, v = p.vehicle as { x: number; y: number; z: number; isBoat?: boolean; def?: { type: string }; width?: number; height?: number } | null;
    if (!v || !p.alive) return false;
    if (this.kind === 'boat' ? v.isBoat !== true : !(v instanceof Mob && (v.def.type === 'nautilus' || v.def.type === 'zombie_nautilus'))) return false;
    const vw = (v.width ?? 1.375) / 2, vh = v.height ?? 0.5625, hw = m.width / 2 + 5;
    return v.x + vw > m.x - hw && v.x - vw < m.x + hw && v.z + vw > m.z - hw && v.z - vw < m.z + hw && v.y + vh > m.y - 5 && v.y < m.y + m.height + 5;
  }
  canUse() { return this.moved() && (this.following || this.ridden()); }
  canContinue() { return this.following && !!this.m.world.player.vehicle && this.moved(); }
  start() { this.following = true; this.recalc = 0; this.ahead = false; }
  stop() { this.following = false; }
  tick() {
    const m = this.m, p = m.world.player;
    m.moveRelative(this.ahead ? 0.01 : 0.015, m.xxa, m.yya, m.zza); m.move(m.vx, m.vy, m.vz);
    if (--this.recalc > 0) return;
    this.recalc = this.delay(10);
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), d = facing(p.yaw), dist = Math.sqrt(m.distSq(p.x, p.y, p.z));
    if (!this.ahead) {
      m.nav.moveTo(bx - d[0], by - 1, bz - d[1], 1.0);
      if (dist < 4) { this.recalc = 0; this.ahead = true; }
    } else {
      m.nav.moveTo(bx + d[0] * 10, by - 1, bz + d[1] * 10, 1.0);
      if (dist > 12) { this.recalc = 0; this.ahead = false; }
    }
  }
}
