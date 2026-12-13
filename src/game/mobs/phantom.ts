// Phantom: comes for players who have not slept in three days. Circles high above an anchor, then swoops on its target,
// strikes and climbs away; burns in daylight.
import { Mob, MobDef, MobWorld, Target } from './entity';
import { MoveControl, LookControl, BodyRotationControl } from './nav';
import { Goal, MOVE, TARGET } from './goals';

const f = Math.fround, RAD = Math.PI / 180, CIRCLE = 0, SWOOP = 1;
const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
export class Phantom extends Mob {
  mx = 0; my = 0; mz = 0; anchor: number[] | null = null; phase = CIRCLE;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new PhantomMoveControl(this); this.lookCtl = new (class extends LookControl { tick() {} })(this); this.bodyCtl = new PhantomBodyControl(this);
    this.data.size ??= 0;
  }
  get size(): number { return this.data.size ?? 0; }
  get width(): number { return (0.9 * (1 + 0.15 * this.size)) * this.scale; }
  get height(): number { return (0.5 * (1 + 0.15 * this.size)) * this.scale; }
  get eyeHeight(): number { return (0.175 * (1 + 0.15 * this.size)) * this.scale; }
  /** Phantom.updatePhantomSizeInfo: six and its size */
  get kindDamage(): number { return 6 + this.size; }
  get shadowRadius(): number { return 0.75; }
  flapOffset(): number { return this.id * 3; }
  /** Mob.travelFlying(input, 0.2): no gravity, slowed by the air */
  protected travel() {
    // (26.4 EntityFluidInteraction.getDrag: the strongest drag of the fluids it is in, lava's before water's)
    if (this.inLava) { this.moveRelative(0.02, this.xxa, this.yya, this.zza); this.move(this.vx, this.vy, this.vz); this.vx *= 0.5; this.vy *= 0.5; this.vz *= 0.5; }
    else if (this.inWater) { this.moveRelative(0.02, this.xxa, this.yya, this.zza); this.move(this.vx, this.vy, this.vz); this.vx *= f(0.8); this.vy *= f(0.8); this.vz *= f(0.8); }
    else { this.moveRelative(f(0.2), this.xxa, this.yya, this.zza); this.move(this.vx, this.vy, this.vz); this.vx *= f(0.91); this.vy *= f(0.91); this.vz *= f(0.91); }
  }
  tick() {
    super.tick();
    if (this.removed) return;
    // Phantom.tick (client): the flap sound and the trail from the wing tips
    const t = this.flapOffset() + this.tickCount, a = Math.cos(t * 7.448451 * RAD + Math.PI), next = Math.cos((t + 1) * 7.448451 * RAD + Math.PI);
    if (a > 0 && next <= 0) this.world.sound('entity.phantom.flap', this.x, this.y, this.z, 0.95 + this.rnd.float() * 0.05, 0.95 + this.rnd.float() * 0.05);
    const w = this.width * 1.48, c = Math.cos(this.yRot * RAD) * w, s = Math.sin(this.yRot * RAD) * w, h = (0.3 + a * 0.45) * this.height * 2.5;
    this.world.particle('mycelium', this.x + c, this.y + h, this.z + s, 0, 0, 0); this.world.particle('mycelium', this.x - c, this.y + h, this.z - s, 0, 0, 0);
  }
  protected land() {}
  canAttackTarget(t: Target | null): t is Target { return !!t && t.alive && !t.creative; }
  /** the anchor over the target, at least above the sea */
  anchorAboveTarget() {
    const t = this.target; if (!this.anchor || !t) return;
    let y = Math.floor(t.y) + 20 + this.rnd.int(20); if (y < 63) y = 63 + 1;
    this.anchor = [Math.floor(t.x), y, Math.floor(t.z)];
  }
}
class PhantomBodyControl extends BodyRotationControl { constructor(private p: Phantom) { super(p); } tick() { this.p.yHeadRot = this.p.yBodyRot; this.p.yBodyRot = this.p.yRot; } }
/** Phantom.PhantomMoveControl: flies at its move target, gathering speed on straight runs */
class PhantomMoveControl extends MoveControl {
  private sp = f(0.1);
  constructor(private p: Phantom) { super(p); }
  tick() {
    const p = this.p;
    if (p.horizontalCollision) { p.yRot += 180; this.sp = f(0.1); }
    let tdx = p.mx - p.x, tdz = p.mz - p.z; const tdy = p.my - p.y; let sd = Math.sqrt(tdx * tdx + tdz * tdz);
    if (Math.abs(sd) <= 1.0e-5) return;
    const rel = 1 - Math.abs(tdy * f(0.7)) / sd; tdx *= rel; tdz *= rel; sd = Math.sqrt(tdx * tdx + tdz * tdz);
    const sd2 = Math.sqrt(tdx * tdx + tdz * tdz + tdy * tdy), prev = p.yRot, angle = f(Math.atan2(tdz, tdx));
    const a = wrap(p.yRot + 90), b = wrap(angle * (180 / Math.PI)), diff = wrap(b - a);
    p.yRot = a + Math.min(Math.max(diff, -4), 4) - 90; p.yBodyRot = p.yRot;
    const approach = (v: number, to: number, step: number) => (v < to ? Math.min(v + step, to) : Math.max(v - step, to));
    if (Math.abs(wrap(prev - p.yRot)) < 3) this.sp = f(approach(this.sp, 1.8, 0.005 * (1.8 / this.sp))); else this.sp = f(approach(this.sp, 0.2, 0.025));
    const xRotD = f(-((Math.atan2(-tdy, sd) * 180) / Math.PI)); p.xRot = xRotD;
    const ma = p.yRot + 90, txd = this.sp * Math.cos(ma * RAD) * Math.abs(tdx / sd2), tzd = this.sp * Math.sin(ma * RAD) * Math.abs(tdz / sd2), tyd = this.sp * Math.sin(xRotD * RAD) * Math.abs(tdy / sd2);
    p.vx += (txd - p.vx) * 0.2; p.vy += (tyd - p.vy) * 0.2; p.vz += (tzd - p.vz) * 0.2;
  }
}
/** PhantomAttackPlayerTargetGoal: every few seconds, the highest player within 16 blocks around (64 up and down) */
class AttackPlayerTarget extends Goal {
  private next = 10;
  constructor(private p: Phantom) { super(); this.flags = TARGET; }
  canUse() {
    if (this.next > 0) { this.next--; return false; }
    this.next = 30;
    const p = this.p, pl = p.world.player, b = p.box();
    if (!pl.alive || pl.creative || pl.x < b[0] - 16 || pl.x > b[3] + 16 || pl.y < b[1] - 64 || pl.y > b[4] + 64 || pl.z < b[2] - 16 || pl.z > b[5] + 16) return false;
    if (p.distSq(pl.x, pl.y, pl.z) > 64 * 64) return false;
    p.target = pl; return true;
  }
  canContinue() { return this.p.canAttackTarget(this.p.target); }
}
/** PhantomAttackStrategyGoal: circling until the next swoop is due */
class AttackStrategy extends Goal {
  private nextSweep = 0;
  constructor(private p: Phantom) { super(); }
  canUse() { return this.p.canAttackTarget(this.p.target); }
  start() { this.nextSweep = 5; this.p.phase = CIRCLE; this.p.anchorAboveTarget(); }
  stop() { const p = this.p; if (p.anchor) p.anchor = [p.anchor[0], p.world.heightAt(p.anchor[0], p.anchor[2]) + 10 + p.rnd.int(20), p.anchor[2]]; }
  tick() {
    const p = this.p;
    if (p.phase === CIRCLE && --this.nextSweep <= 0) {
      p.phase = SWOOP; p.anchorAboveTarget(); this.nextSweep = Math.ceil((8 + p.rnd.int(4)) * 20 / 2);
      p.playSound('entity.phantom.swoop', 10, 0.95 + p.rnd.float() * 0.1);
    }
  }
}
/** PhantomSweepAttackGoal: straight at the target; a hit, a bump or a blow turns it back to circling */
class SweepAttack extends Goal {
  private scared = false; private catSearch = 0;
  constructor(private p: Phantom) { super(); this.flags = MOVE; }
  canUse() { return !!this.p.target && this.p.phase === SWOOP; }
  canContinue() {
    const p = this.p, t = p.target; if (!t || !t.alive || t.creative || !this.canUse()) return false;
    // cats within sixteen blocks hiss and the phantom turns away
    if (p.tickCount > this.catSearch) {
      this.catSearch = p.tickCount + 20; const b = p.box(); let any = false;
      for (const o of p.world.mobs) if (o.def.type === 'cat' && o.alive) { const q = o.box(); if (q[3] > b[0] - 16 && q[0] < b[3] + 16 && q[4] > b[1] - 16 && q[1] < b[4] + 16 && q[5] > b[2] - 16 && q[2] < b[5] + 16) { (o as unknown as { hiss(): void }).hiss(); any = true; } }
      this.scared = any;
    }
    return !this.scared;
  }
  stop() { this.p.target = null; this.p.phase = CIRCLE; }
  tick() {
    const p = this.p, t = p.target; if (!t) return;
    p.mx = t.x; p.my = t.y + t.height * 0.5; p.mz = t.z;
    const b = p.box();
    if (b[0] - 0.2 < t.x + t.width / 2 && b[3] + 0.2 > t.x - t.width / 2 && b[1] - 0.2 < t.y + t.height && b[4] + 0.2 > t.y && b[2] - 0.2 < t.z + t.width / 2 && b[5] + 0.2 > t.z - t.width / 2) {
      // (26.4: it bites only what it can see, LivingEntity.hasLineOfSight; level event 1039 not from a silent one)
      p.phase = CIRCLE;
      const dx = t.x - p.x, dy = t.eyeY - p.eyeY, dz = t.z - p.z;
      if (dx * dx + dy * dy + dz * dz <= 128 * 128 && p.canSee(t.x, t.eyeY, t.z)) { p.attackTarget(t); p.playSound('entity.phantom.bite', 1, (p.rnd.float() - p.rnd.float()) * 0.2 + 1); }
    } else if (p.horizontalCollision || p.hurtTime > 0) p.phase = CIRCLE;
  }
}
/** PhantomCircleAroundAnchorGoal: rings around its anchor, now wider, now lower */
class CircleAroundAnchor extends Goal {
  private angle = 0; private dist = 0; private h = 0; private cw = 1;
  constructor(private p: Phantom) { super(); this.flags = MOVE; }
  canUse() { return !this.p.target || this.p.phase === CIRCLE; }
  start() { const p = this.p; this.dist = 5 + p.rnd.float() * 10; this.h = -4 + p.rnd.float() * 9; this.cw = p.rnd.int(2) === 0 ? 1 : -1; this.next(); }
  tick() {
    const p = this.p, w = p.world;
    if (p.rnd.int(175) === 0) this.h = -4 + p.rnd.float() * 9;
    if (p.rnd.int(125) === 0) { this.dist++; if (this.dist > 15) { this.dist = 5; this.cw = -this.cw; } }
    if (p.rnd.int(225) === 0) { this.angle = p.rnd.float() * 2 * Math.PI; this.next(); }
    if ((p.mx - p.x) ** 2 + (p.my - p.y) ** 2 + (p.mz - p.z) ** 2 < 4) this.next();
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
    if (p.my < p.y && w.getState(bx, by - 1, bz) !== 0) { this.h = Math.max(1, this.h); this.next(); }
    if (p.my > p.y && w.getState(bx, by + 1, bz) !== 0) { this.h = Math.min(-1, this.h); this.next(); }
  }
  private next() {
    const p = this.p; if (!p.anchor) p.anchor = [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
    this.angle += this.cw * 15 * RAD;
    p.mx = p.anchor[0] + this.dist * Math.cos(this.angle); p.my = p.anchor[1] - 4 + this.h; p.mz = p.anchor[2] + this.dist * Math.sin(this.angle);
  }
}
export function phantom(): MobDef {
  return {
    type: 'phantom', speedApart: true, width: 0.9, height: 0.5, eye: 0.175, babyWidth: 0.9, babyHeight: 0.5, babyEye: 0.175, maxHealth: 20, speed: 0.1, monster: true, attackDamage: 6, xp: 5, fallImmune: true,
    sunSensitive: true, shadow: 0.75, food: '', create: (w, d) => new Phantom(w, d),
    // (Phantom.isFlapping: every 25 ticks, at its own offset)
    flaps: (m) => ((m as Phantom).flapOffset() + m.tickCount) % 25 === 0,
    sounds: { ambient: 'entity.phantom.ambient', hurt: 'entity.phantom.hurt', death: 'entity.phantom.death', step: '' },
    finalize: (m) => { const p = m as Phantom; p.anchor = [Math.floor(m.x), Math.floor(m.y) + 5, Math.floor(m.z)]; p.data.size = 0; },
    spawnRule: () => false,
    goals: (m) => {
      const p = m as Phantom;
      m.goals.add(1, new AttackStrategy(p)); m.goals.add(2, new SweepAttack(p)); m.goals.add(3, new CircleAroundAnchor(p));
      m.targets.add(1, new AttackPlayerTarget(p));
    },
  };
}
