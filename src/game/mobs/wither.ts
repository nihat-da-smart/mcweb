// The Wither (WitherBoss): built from four blocks of soul sand or soul soil and three wither skeleton skulls, it swells for
// eleven seconds while it heals, then blows up and goes after everything alive that is not undead. Its middle head fires
// at its target every two seconds, the side heads at targets of their own (and now and then a blue skull at random), it
// heals a point a second, breaks out of whatever it is in when hurt, and once at half health arrows bounce off its armour.
// A nether star drops when it dies; whatever it kills leaves a wither rose.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import { Goal, MOVE, LOOK, JUMP, TARGET, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, RandomStrollGoal, hoverRandomPos, airAndWaterRandomPos, visibilityPercent } from './goals';
import { RangedAttackGoal } from './witch';
import { FlyingMoveControl } from './nav';
import { BYPASSES_INVULNERABILITY } from '../combat';

const f = Math.fround, RAD = 180 / Math.PI;
/** WitherBoss.INVULNERABLE_TICKS: how long it swells after it is built */
export const WITHER_INVULNERABLE_TICKS = 220;

export class WitherBoss extends Mob {
  /** the targets of the three heads (getAlternativeTarget): 0 the middle one's (the mob's target), 1 and 2 the side heads' */
  heads: (Target | null)[] = [null, null, null];
  /** the side heads' turn, now and a tick ago */
  xRotHeads = [0, 0]; yRotHeads = [0, 0]; xRotOHeads = [0, 0]; yRotOHeads = [0, 0];
  private nextHeadUpdate = [0, 0]; private idleHeadUpdates = [0, 0]; private destroyBlocksTick = 0;
  constructor(w: MobWorld, d: MobDef) {
    super(w, d);
    this.moveCtl = new FlyingMoveControl(this, 10, false); this.nav.setFlying(); this.nav.canFloat = true;
  }
  /** WitherBoss.getInvulnerableTicks (saved as Invul) */
  get invul(): number { return this.data.invul ?? 0; }
  set invul(v: number) { this.data.invul = v; }
  /** WitherBoss.isPowered: at half health or less its armour is on */
  get powered(): boolean { return this.health <= this.maxHealth / 2; }
  /** WitherBoss.makeInvulnerable: as it is built, a third of its health and eleven seconds before it can be hurt */
  makeInvulnerable() { this.invul = WITHER_INVULNERABLE_TICKS; this.health = this.maxHealth / 3; }
  /** LivingEntity.heal */
  heal(n: number) { if (this.health > 0) this.health = Math.min(this.maxHealth, this.health + n); }
  /** LivingEntity.canBeAffected: no effect takes (WitherBoss.addEffect) */
  canBeAffected(): boolean { return false; }
  /** Mob.checkDespawn: it never despawns and is never idle */
  /** WitherBoss.checkDespawn: never, but on Peaceful */
  protected checkDespawn(): boolean { if (this.world.difficultyId() === 0) { this.removed = true; return true; } this.noActionTime = 0; return false; }
  /** the positions of the heads (WitherBoss.getHeadX, getHeadY, getHeadZ): the middle one on top, the others to the sides */
  headPos(i: number): [number, number, number] {
    if (i <= 0) return [this.x, this.y + 3, this.z];
    const a = f((this.yBodyRot + 180 * (i - 1)) * (Math.PI / 180));
    return [this.x + Math.cos(a) * 1.3, this.y + 2.2, this.z + Math.sin(a) * 1.3];
  }
  private rotlerp(a: number, b: number, max: number): number {
    let d = (b - a) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360;
    return a + Math.min(Math.max(d, -max), max);
  }
  /** WitherBoss.hurtServer: what cannot hurt it, the blocks it breaks out of, and heads that look round sooner */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (type === 'drown') return false;
    const by = src?.by as Mob | null | undefined;
    if (by instanceof WitherBoss) return false;
    if (this.invul > 0 && !BYPASSES_INVULNERABILITY.has(type)) return false;
    // its armour turns arrows, tridents, wind charges and (26.4) ice balls
    if (this.powered && (src?.arrow || type === 'wind_charge' || src?.direct === 'ice_ball')) return false;
    // nothing undead harms it
    if (by && !by.isPlayer && by.undead) return false;
    if (this.destroyBlocksTick <= 0) this.destroyBlocksTick = 20;
    this.idleHeadUpdates[0] += 3; this.idleHeadUpdates[1] += 3;
    return super.hurt(type, amount, src);
  }
  /** WitherBoss.aiStep: it flies at its target and up above it, the side heads turn towards theirs, smoke rises from the heads */
  protected aiStep() {
    let vx = this.vx, vy = this.vy * 0.6, vz = this.vz;
    const t = this.heads[0];
    if (t && t.alive) {
      if (this.y < t.y || (!this.powered && this.y < t.y + 5)) { vy = Math.max(0, vy); vy += 0.3 - vy * 0.6; }
      const dx = t.x - this.x, dz = t.z - this.z;
      if (dx * dx + dz * dz > 9) { const l = Math.hypot(dx, dz); vx += (dx / l) * 0.3 - vx * 0.6; vz += (dz / l) * 0.3 - vz * 0.6; }
    }
    this.vx = vx; this.vy = vy; this.vz = vz;
    if (vx * vx + vz * vz > 0.05) this.yRot = f(Math.atan2(vz, vx) * RAD - 90);
    super.aiStep();
    for (let i = 0; i < 2; i++) { this.yRotOHeads[i] = this.yRotHeads[i]; this.xRotOHeads[i] = this.xRotHeads[i]; }
    for (let i = 0; i < 2; i++) {
      const e = this.heads[i + 1];
      if (e && e.alive) {
        const [hx, hy, hz] = this.headPos(i + 1), xd = e.x - hx, yd = e.eyeY - hy, zd = e.z - hz, sd = Math.sqrt(xd * xd + zd * zd);
        this.xRotHeads[i] = this.rotlerp(this.xRotHeads[i], f(-(Math.atan2(yd, sd) * RAD)), 40);
        this.yRotHeads[i] = this.rotlerp(this.yRotHeads[i], f(Math.atan2(zd, xd) * RAD) - 90, 10);
      } else this.yRotHeads[i] = this.rotlerp(this.yRotHeads[i], this.yBodyRot, 10);
    }
    const w = this.world, r = 0.3;
    for (let i = 0; i < 3; i++) {
      const [hx, hy, hz] = this.headPos(i);
      w.particle('smoke', hx + this.rnd.gaussian() * r, hy + this.rnd.gaussian() * r, hz + this.rnd.gaussian() * r, 0, 0, 0);
      if (this.powered && this.rnd.int(4) === 0) w.particle('entity_effect', hx + this.rnd.gaussian() * r, hy + this.rnd.gaussian() * r, hz + this.rnd.gaussian() * r, 0, 0, 0, [0.7, 0.7, 0.5]);
    }
    if (this.invul > 0) for (let i = 0; i < 3; i++) w.particle('entity_effect', this.x + this.rnd.gaussian(), this.y + this.rnd.float() * 3.3, this.z + this.rnd.gaussian(), 0, 0, 0, [0.7, 0.7, 0.9]);
  }
  /** TargetingConditions.forCombat with the wither's selector: alive, not undead, not a player who cannot be harmed */
  private canTarget(e: Target): boolean {
    if (e === this || !e.alive || e.creative) return false;
    if (!e.isPlayer && ((e as Mob).undead || (e as Mob).removed)) return false;
    return true;
  }
  /** Level.getNearbyEntities: whatever it may attack within twenty blocks and in sight, in the box around it */
  private nearbyTargets(): Target[] {
    const b = this.box(), q = [b[0] - 20, b[1] - 8, b[2] - 20, b[3] + 20, b[4] + 8, b[5] + 20], out: Target[] = [];
    const ok = (e: Target, eb: number[]) => q[0] < eb[3] && q[3] > eb[0] && q[1] < eb[4] && q[4] > eb[1] && q[2] < eb[5] && q[5] > eb[2] && this.canTarget(e) && this.distSq(e.x, e.y, e.z) <= 400 && this.canSee(e.x, e.eyeY, e.z);
    const p = this.world.player, pr = p.sneaking ? 16 : 20;
    if (ok(p, [p.x - p.width / 2, p.y, p.z - p.width / 2, p.x + p.width / 2, p.y + p.height, p.z + p.width / 2]) && this.distSq(p.x, p.y, p.z) <= pr * pr) out.push(p);
    for (const m of this.world.mobs) if (ok(m, m.box())) out.push(m);
    return out;
  }
  /** WitherBoss.performRangedAttack: a skull from one of the heads towards a point (level event 1024, its sound) */
  shootSkull(head: number, tx: number, ty: number, tz: number, dangerous: boolean) {
    this.world.sound('entity.wither.shoot', this.x, this.y, this.z, 2, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
    const [hx, hy, hz] = this.headPos(head);
    this.world.witherSkull?.(this, hx, hy, hz, tx - hx, ty - hy, tz - hz, dangerous);
  }
  /** at a target's middle; from the middle head one in a thousand is a blue skull */
  shootAt(head: number, t: Target) { this.shootSkull(head, t.x, t.y + (t.eyeY - t.y) * 0.5, t.z, head === 0 && this.rnd.float() < 0.001); }
  /** RangedAttackMob.performRangedAttack, from RangedAttackGoal: the middle head */
  throwAt(t: Target) { this.shootAt(0, t); }
  /** WitherBoss.customServerAiStep */
  protected customServerAiStep() {
    const w = this.world;
    if (this.invul > 0) {
      // the swelling: it heals, and as it ends it blows up with a roar heard everywhere (global level event 1023)
      const n = this.invul - 1;
      if (n <= 0) { w.explode(this, this.x, this.eyeY, this.z, 7); w.globalSound?.('entity.wither.spawn', Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); }
      this.invul = n;
      if (this.tickCount % 10 === 0) this.heal(10);
      return;
    }
    super.customServerAiStep();
    for (let i = 1; i < 3; i++) {
      if (this.tickCount < this.nextHeadUpdate[i - 1]) continue;
      this.nextHeadUpdate[i - 1] = this.tickCount + 10 + this.rnd.int(10);
      // (on Normal and Hard) a head that has looked round for too long fires a blue skull somewhere near
      if (this.world.difficultyId() >= 2 && this.idleHeadUpdates[i - 1]++ > 15) {
        const xt = this.x - 10 + this.rnd.double() * 20, yt = this.y - 5 + this.rnd.double() * 10, zt = this.z - 10 + this.rnd.double() * 20;
        this.shootSkull(i + 1, xt, yt, zt, true); this.idleHeadUpdates[i - 1] = 0;
      }
      const cur = this.heads[i];
      if (cur) {
        if (this.canTarget(cur) && !(this.distSq(cur.x, cur.y, cur.z) > 900) && this.canSee(cur.x, cur.eyeY, cur.z)) {
          this.shootAt(i + 1, cur); this.nextHeadUpdate[i - 1] = this.tickCount + 40 + this.rnd.int(20); this.idleHeadUpdates[i - 1] = 0;
        } else this.heads[i] = null;
      } else {
        const list = this.nearbyTargets();
        if (list.length) this.heads[i] = list[this.rnd.int(list.length)];
      }
    }
    this.heads[0] = this.target && this.target.alive ? this.target : null;
    // a second after it was hurt it breaks every block around it that a wither can break (where mobs may change the world)
    if (this.destroyBlocksTick > 0 && --this.destroyBlocksTick === 0 && w.mobGriefing()) {
      const wd = Math.floor(this.width / 2 + 1), h = Math.floor(this.height), bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
      let destroyed = false;
      for (let y = by; y <= by + h; y++) for (let z = bz - wd; z <= bz + wd; z++) for (let x = bx - wd; x <= bx + wd; x++) {
        const s = w.getState(x, y, z);
        if (s !== 0 && !(w.info.flags[s] & 1) && !w.blockTag(s, 'wither_immune')) { w.destroyBlock(x, y, z, true, this); destroyed = true; }
      }
      // level event 1022 (26.4: not from a silent one)
      if (destroyed && !this.data.silent) this.playSound('entity.wither.break_block', 2, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
    }
    if (this.tickCount % 20 === 0) this.heal(1);
  }
  protected die() {
    super.die();
    // WitherBoss.dropCustomDeathLoot: a nether star that lasts (ItemEntity.setExtendedLifetime)
    if (this.dropsLoot()) this.world.spawnItem(this.x, this.y, this.z, { id: 'nether_star', count: 1 }, true);
  }
  save(): any { return super.save(); }
}
/** WitherBoss.WitherDoNothingGoal: while it swells it does nothing at all */
class WitherDoNothingGoal extends Goal {
  constructor(private w: WitherBoss) { super(); this.flags = MOVE | JUMP | LOOK; }
  canUse() { return this.w.invul > 0; }
}
/** WaterAvoidingRandomFlyingGoal: now and then somewhere in the air ahead, hovering a little above the ground if it can */
export class WaterAvoidingRandomFlyingGoal extends RandomStrollGoal {
  protected position(): [number, number, number] | null {
    const m = this.mob, yr = (m.yRot * Math.PI) / 180, vx = -Math.sin(yr), vz = Math.cos(yr), quarter = f(Math.PI / 2);
    return hoverRandomPos(m, 8, 7, vx, vz, quarter, 3, 1) ?? airAndWaterRandomPos(m, 8, 4, -2, vx, vz, quarter);
  }
}
/**
 * NearestAttackableTargetGoal for any living thing (every tick, not needing to see it): the nearest to its eyes within its
 * follow range and four blocks above or below its box, among the player and the mobs the wither goes after
 */
class WitherTargetGoal extends Goal {
  private found: Target | null = null;
  constructor(private w: WitherBoss) { super(); this.flags = TARGET; }
  canUse() {
    const m = this.w, r = m.followRange, b = m.box(), q = [b[0] - r, b[1] - 4, b[2] - r, b[3] + r, b[4] + 4, b[5] + r];
    const inBox = (eb: number[]) => q[0] < eb[3] && q[3] > eb[0] && q[1] < eb[4] && q[4] > eb[1] && q[2] < eb[5] && q[5] > eb[2];
    let best: Target | null = null, bd = Infinity;
    const consider = (e: Target, eb: number[], range: number) => {
      if (e === m || !e.alive || e.creative || !inBox(eb) || m.distSq(e.x, e.y, e.z) > range * range) return;
      if (!e.isPlayer && ((e as Mob).undead || (e as Mob).removed)) return;
      const d = (e.x - m.x) ** 2 + (e.y - m.eyeY) ** 2 + (e.z - m.z) ** 2; if (d < bd) { bd = d; best = e; }
    };
    const p = m.world.player; consider(p, [p.x - 0.3, p.y, p.z - 0.3, p.x + 0.3, p.y + p.height, p.z + 0.3], Math.max(r * visibilityPercent(p, m), 2));
    for (const o of m.world.mobs) consider(o, o.box(), Math.max(r * visibilityPercent(o, m), 2));
    this.found = best; return !!best;
  }
  canContinue() { const t = this.w.target; return !!t && t.alive && !t.creative && this.w.distSq(t.x, t.y, t.z) <= this.w.followRange * this.w.followRange; }
  start() { this.w.target = this.found; }
  stop() { this.w.target = null; }
}
export function wither(): MobDef {
  return {
    type: 'wither', width: 0.9, height: 3.5, eye: 3.5 * 0.85, babyWidth: 0.9, babyHeight: 3.5, babyEye: 3.5 * 0.85, maxHealth: 300, speed: f(0.6), flyingSpeed: f(0.6),
    monster: true, fireImmune: true, fallImmune: true, armor: 4, followRange: 40, xp: 50, shadow: 1, fullBright: true, ageable: false, food: '',
    sounds: { ambient: 'entity.wither.ambient', hurt: 'entity.wither.hurt', death: 'entity.wither.death', step: '' },
    create: (w, d) => new WitherBoss(w, d),
    goals: (m) => {
      const w = m as WitherBoss;
      m.goals.add(0, new WitherDoNothingGoal(w)); m.goals.add(2, new RangedAttackGoal(w, 1, 40, 40, 20)); m.goals.add(5, new WaterAvoidingRandomFlyingGoal(m, 1));
      m.goals.add(6, new LookAtPlayerGoal(m, 8)); m.goals.add(7, new RandomLookAroundGoal(m));
      m.targets.add(1, new HurtByTargetGoal(m)); m.targets.add(2, new WitherTargetGoal(w));
    },
  };
}
