// Breezes (Breeze, BreezeAi and its behaviours Shoot, LongJump, ShootWhenStuck and Slide): the whirling mobs of the trial
// chambers. A breeze fights only players and iron golems. It slides about them on its gust, charges and fires wind
// charges that knock everything back, and leaps over them in high arcs to come down behind. Arrows and the other
// projectiles bounce back off it; wind charges and the blows of other breezes do not touch it.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target, type PlayerRef, wrapDegrees } from './entity';
import { BrainMob, trackBlock } from './piglin';
import { PT } from './path';
import { defaultPosAway } from './goals';
import { clipLine } from './physics';
import { F } from '../../shared/stateinfo';
import { sinT, cosT } from '../../gen/num';

const f = Math.fround;
const DEG = f(Math.PI / 180);
/** Pose: what the breeze is doing, as the client sees it */
export type BreezePose = 'standing' | 'shooting' | 'inhaling' | 'sliding' | 'long_jumping';
/** LongJump.ALLOWED_ANGLES */
const ANGLES = [40, 55, 60, 75, 80];
/** Shoot: fifteen ticks of charging, the shot, four of recovering; the cooldown after; how far it shoots (sixteen blocks) */
const CHARGE = 15, RECOVER = 4, SHOOT_COOLDOWN = 10, SHOOT_RANGE_SQ = 256;

/** what a breeze needs from the game: a wind charge of its own (BreezeWindCharge) fired along a direction */
export interface BreezeHooks {
  charge(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, power: number, uncertainty: number): void;
}
const typeOf = (t: Target) => (t.isPlayer ? 'player' : (t as Mob).def?.type);
/** EntityType.isBlockDangerous for a mob that fire can hurt: burning blocks, wither roses, berry bushes, cactus, powder snow */
function dangerous(w: MobWorld, s: number): boolean {
  const n = w.blocks.name(s);
  if (n === 'fire' || n === 'soul_fire' || n === 'lava' || n === 'magma_block' || n === 'lava_cauldron') return true;
  if (n.endsWith('campfire') && w.blocks.get(s, 'lit') === 'true') return true;
  return n === 'wither_rose' || n === 'sweet_berry_bush' || n === 'cactus' || n === 'powder_snow';
}

export class Breeze extends BrainMob {
  /** the pose (Entity.DATA_POSE) */
  pose: BreezePose = 'standing';
  /** the animation states the renderer plays, by the tick they started (AnimationState) */
  anim: Partial<Record<'idle' | 'slide' | 'slideBack' | 'longJump' | 'shoot' | 'inhale', number>> = {};
  /** a pose set in this tick that the client has yet to hear of (the entity data is sent once a tick) */
  private poseDirty = false;
  private jumpTrailStartedTick = 0; private soundTick = 0;
  /** the behaviours that run over several ticks (Shoot and LongJump): the tick each times out, -1 when not running */
  private shootEnd = -1; private jumpEnd = -1;
  /** Sensor.wasEntityAttackableLastNTicks(100): how many more ticks a target that cannot be attacked is kept */
  private positivesLeft = 0;
  /** the activity and the walk target as the brain began this tick (MoveToTargetSink is a behaviour of the idle activity) */
  private sinkMayStart = false;
  constructor(w: MobWorld, def: MobDef, private h: BreezeHooks) {
    super(w, def);
    this.malusOverride.set(PT.ON_TOP_OF_DROP_DOWN, -1); this.malusOverride.set(PT.FIRE, -1);
    this.sinkTimes = [20, 40];
    // (Brain.setDefaultActivity: it starts in the fight activity, which holds only while it has someone to fight)
    this.activity = 'fight';
  }
  /** (BreezeAi: its fight activity only needs a target, it erases nothing when it ends) */
  protected activityMemory(): string | undefined { return undefined; }
  maxHeadYRot(): number { return 30; }
  headRotSpeed(): number { return 25; }
  /** Breeze.getFluidJumpThreshold: it swims up only where the water is over its eyes */
  fluidJumpThreshold(): number { return this.eyeHeight; }
  /** getFiringYPosition: a little over its middle */
  firingY(): number { return this.y + f(this.height / 2) + f(0.3); }
  /** Breeze.canAttack: players and iron golems, never one in creative or spectating (LivingEntity.canAttack) */
  canAttackT(t: Target): boolean { return t.alive && !t.creative && (t.isPlayer || typeOf(t) === 'iron_golem'); }
  setPose(p: BreezePose) { if (p !== this.pose) { this.pose = p; this.poseDirty = true; } }
  /** Entity.lookAt(EntityAnchorArgument.Anchor.EYES): turned to face a point at once */
  private lookAtPos(x: number, y: number, z: number) {
    const xd = x - this.x, yd = y - this.eyeY, zd = z - this.z, sd = Math.sqrt(xd * xd + zd * zd);
    this.xRot = wrapDegrees(f(-((Math.atan2(yd, sd) * 180) / f(Math.PI)))); this.yRot = wrapDegrees(f(f((Math.atan2(zd, xd) * 180) / f(Math.PI)) - 90));
    this.yHeadRot = this.yRot; this.xRotO = this.xRot; this.yRotO = this.yRot;
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    // isInvulnerableTo: nothing a breeze is behind hurts another
    if (src?.by instanceof Breeze) return false;
    return super.hurt(type, amount, src);
  }
  /** playAmbientSound (played by the client, where the brain has no target): the idle sound of the ground or of the air, as it is */
  protected playAmbientSound() { this.playSound(this.onGround ? 'entity.breeze.idle_ground' : 'entity.breeze.idle_air', 1, 1); }

  // ---------------- every tick
  tick() {
    const w = this.world;
    // onSyncedDataUpdated(DATA_POSE): the animation of the new pose starts, the others stop
    if (this.poseDirty) {
      this.poseDirty = false;
      const a = this.anim, t = this.tickCount;
      a.shoot = a.idle = a.inhale = a.longJump = undefined;
      if (this.pose === 'shooting') a.shoot ??= t; else if (this.pose === 'inhaling') a.inhale ??= t; else if (this.pose === 'sliding') a.slide ??= t;
    }
    // Breeze.tick: dust from the ground under it, more while it slides, and a trail as it leaps
    switch (this.pose) {
      case 'shooting': case 'inhaling': case 'standing': this.jumpTrailStartedTick = 0; this.groundParticles(1); break;
      case 'sliding': this.groundParticles(20); break;
      case 'long_jumping': this.anim.longJump ??= this.tickCount; this.jumpTrail(); break;
    }
    this.anim.idle ??= this.tickCount;
    if (this.pose !== 'sliding' && this.anim.slide !== undefined) { this.anim.slideBack = this.tickCount; this.anim.slide = undefined; }
    // the whirl now and then (every one to eighty ticks)
    this.soundTick = this.soundTick === 0 ? 1 + Math.floor(Math.random() * 80) : this.soundTick - 1;
    if (this.soundTick === 0) this.playSound('entity.breeze.whirl', 0.8 + 0.2 * Math.random(), 0.7 + 0.4 * Math.random());
    void w;
    super.tick();
  }
  /** the block it stands in if not air, else the one under it (getInBlockState, getBlockStateOn) */
  private ground(): [number, number, number, number] {
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z), s = w.getState(bx, by, bz);
    if (!(w.info.flags[s] & F.AIR)) return [s, bx, by, bz];
    const oy = Math.floor(this.y - 0.2); return [w.getState(bx, oy, bz), bx, oy, bz];
  }
  /** emitGroundParticles: bits of that block at its feet (not while it rides) */
  private groundParticles(n: number) {
    if (this.vehicle) return;
    const w = this.world, [s] = this.ground();
    if (w.info.flags[s] & (F.AIR | F.INVISIBLE)) return;
    for (let i = 0; i < n; i++) w.blockDust?.(s, this.x, this.y, this.z, Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
  }
  /** emitJumpTrailParticles: for the first five ticks of a leap, three bits a tick where it is going */
  private jumpTrail() {
    if (++this.jumpTrailStartedTick > 5) return;
    const w = this.world, [s] = this.ground(), x = this.x + this.vx, y = this.y + this.vy + f(0.1), z = this.z + this.vz;
    if (w.info.flags[s] & F.AIR) return;
    for (let i = 0; i < 3; i++) w.blockDust?.(s, x, y, z, Math.floor(x), Math.floor(y), Math.floor(z));
  }

  // ---------------- the brain (BreezeAi)
  /** NEAREST_LIVING_ENTITIES, HURT_BY, NEAREST_PLAYERS and BREEZE_ATTACK_ENTITY_SENSOR */
  protected sense() {
    const M = this.mem;
    // HurtBySensor: the last blow of the last two seconds
    const type = this.recentDamage();
    M.set('hurt_by', type !== null ? { type, by: this.lastDamageBy } : undefined);
    // BreezeAttackEntitySensor: the nearest living thing it may attack (no creative player nor spectator)
    M.set('nearest_attackable', this.nearest.find((t) => !(t as PlayerRef).spectator && this.canAttackT(t) && this.attackable(t)));
  }
  /** Sensor.isEntityAttackable for a breeze */
  private attackableNow(t: Target): boolean { return this.canAttackT(t) && this.attackable(t); }
  protected think() {
    const M = this.mem, now = this.world.gameTime(), fight = this.activity === 'fight';
    // (MoveToTargetSink tries to start only in the idle activity, with a walk target set before this tick's behaviours)
    this.sinkMayStart = this.activity === 'idle' && M.has('walk_target');
    // ---- core: Swim(0.8); LookAtTargetSink and the walk sink run after this
    this.swimUp(0.8);
    // ---- the behaviours that may start, by priority
    if (!fight) {
      // StartAttacking: the nearest thing it may attack, else what hurt it
      const na = M.get<Target>('nearest_attackable'); if (na && this.canAttackT(na)) this.startAttacking(na);
      const hb = M.get<{ type: string; by: Target | null }>('hurt_by')?.by; if (hb && this.canAttackT(hb)) this.startAttacking(hb);
      // RunOne: nothing for one to five seconds, or a stroll (which it slides along)
      this.runOne('idle', [[1, [20, 100]], [2, () => this.stroll(f(0.6))]]);
    } else {
      // StopAttackingIfTargetInvalid: a target it may not attack any more, ten seconds out of reach, or not attackable for five
      let t = M.get<Target>('attack_target');
      if (t) {
        const since = M.get<number>('cant_reach_walk_target_since');
        let keep = this.canAttackT(t) && !(since !== undefined && now - since > 200) && t.alive;
        if (keep) { if (this.attackableNow(t)) this.positivesLeft = 100; else keep = --this.positivesLeft >= 0; }
        if (!keep) M.erase('attack_target');
      }
      t = M.get<Target>('attack_target');
      // Shoot
      if (this.shootEnd < 0 && t && !M.has('breeze_shoot_cooldown') && !M.has('breeze_shoot_charging') && !M.has('breeze_shoot_recovering') && M.has('breeze_shoot') && !M.has('walk_target') && !M.has('breeze_jump_target') && this.pose === 'standing') {
        if (this.distSq(t.x, t.y, t.z) < SHOOT_RANGE_SQ) {
          this.shootEnd = now + CHARGE + 1 + RECOVER;
          this.setPose('shooting'); M.set('breeze_shoot_charging', true, CHARGE); this.playSound('entity.breeze.inhale', 1, 1);
        } else M.erase('breeze_shoot');
      }
      // LongJump
      t = M.get<Target>('attack_target');
      if (this.jumpEnd < 0 && t && !M.has('breeze_jump_cooldown') && !M.has('breeze_shoot') && !M.has('walk_target') && this.canJump()) {
        this.jumpEnd = now + 200;
        if (!M.has('breeze_jump_inhaling')) M.set('breeze_jump_inhaling', true, 10);
        this.setPose('inhaling'); this.playSound('entity.breeze.charge', 1, 1);
        const jt = M.get<number[]>('breeze_jump_target'); if (jt) this.lookAtPos(jt[0] + 0.5, jt[1] + 0.5, jt[2] + 0.5);
      }
      t = M.get<Target>('attack_target');
      // ShootWhenStuck: riding, in water or floating up, it shoots instead
      if (t && !M.has('breeze_jump_inhaling') && !M.has('breeze_jump_target') && !M.has('walk_target') && !M.has('breeze_shoot') && (this.vehicle || this.inWater || this.effects.has('levitation'))) M.set('breeze_shoot', true, 60);
      // Slide: somewhere about its target to slide to
      if (t && !M.has('walk_target') && !M.has('breeze_jump_cooldown') && !M.has('breeze_shoot') && this.onGround && !this.inWater && this.pose === 'standing') this.slide(t);
    }
    // ---- the behaviours running
    if (this.shootEnd >= 0) {
      if (now > this.shootEnd || !M.has('attack_target') || !M.has('breeze_shoot')) this.stopShoot(); else this.tickShoot();
    }
    if (this.jumpEnd >= 0) {
      if (now > this.jumpEnd || this.pose === 'standing' || M.has('breeze_jump_cooldown')) this.stopJump(); else this.tickJump();
    }
    // BreezeAi.updateActivity: the fight while it has a target and nowhere to slide to, else idle
    this.setActivity(M.has('attack_target') && !M.has('walk_target') ? 'fight' : 'idle');
  }
  // ---- Shoot
  private tickShoot() {
    const M = this.mem, t = M.get<Target>('attack_target'); if (!t) return;
    this.lookAtPos(t.x, t.y, t.z);
    if (M.has('breeze_shoot_charging') || M.has('breeze_shoot_recovering')) return;
    M.set('breeze_shoot_recovering', true, RECOVER);
    const riding = t.isPlayer ? !!(t as PlayerRef).passenger : !!(t as Mob).vehicle;
    const xd = t.x - this.x, yd = t.y + t.height * (riding ? 0.8 : 0.3) - this.firingY(), zd = t.z - this.z;
    this.h.charge(this, this.x, this.firingY(), this.z, xd, yd, zd, 0.7, 5 - this.world.difficultyId() * 4);
    this.playSound('entity.breeze.shoot', 1.5, 1);
  }
  private stopShoot() {
    const M = this.mem; this.shootEnd = -1;
    if (this.pose === 'shooting') this.setPose('standing');
    M.set('breeze_shoot_cooldown', true, SHOOT_COOLDOWN); M.erase('breeze_shoot');
  }
  // ---- LongJump
  /** LongJump.canRun: from the ground (or water not over its eyes), to a spot behind its target that it can see */
  private canJump(): boolean {
    const M = this.mem, w = this.world;
    if (!this.onGround && !this.inWater) return false;
    if ((this.inWater && this.waterHeight > this.fluidJumpThreshold()) || this.inLava) return false;
    if (M.has('breeze_jump_target')) return true;
    const t = M.get<Target>('attack_target'); if (!t) return false;
    const fr = this.followRange;
    // outOfAggroRange: further off than it can follow gives the target up
    if (!(this.distSq(t.x, t.y, t.z) < fr * fr)) { M.erase('attack_target'); return false; }
    // tooCloseForJump
    if (Math.sqrt(this.distSq(t.x, t.y, t.z)) - 4 <= 0) return false;
    // canJumpFromCurrentPosition: not off honey, and four blocks of air (or water) over it
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (w.blocks.name(w.getState(bx, by, bz)) === 'honey_block') return false;
    for (let i = 1; i <= 4; i++) { const s = w.getState(bx, by + i, bz); if (!(w.info.flags[s] & F.AIR) && (w.info.fluid[s] & 3) !== 1) return false; }
    const behind = this.pointBehind(t), p = this.snapToSurface(behind[0], behind[1], behind[2]);
    if (!p) return false;
    if (dangerous(w, w.getState(p[0], p[1] - 1, p[2]))) return false;
    if (!this.lineOfSight(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5) && !this.lineOfSight(p[0] + 0.5, p[1] + 4.5, p[2] + 0.5)) return false;
    M.set('breeze_jump_target', p); return true;
  }
  /** BreezeUtil.randomPointBehindTarget: four to eight blocks out behind where it looks, give or take */
  private pointBehind(t: Target): number[] {
    const head = t.isPlayer ? (t as PlayerRef).yaw : (t as Mob).yHeadRot;
    const angle = f(f(head + 180) + f(f(f(this.rnd.gaussian()) * 90) / 2)), r = f(4 + f(this.rnd.float() * 4));
    // Vec3.directionFromRotation(0, angle)
    const a = f(f(-angle * DEG) - f(Math.PI)), ys = sinT(a), yc = cosT(a);
    return [t.x + ys * -1 * r, t.y, t.z + yc * -1 * r];
  }
  /** LongJump.snapToSurface: down to what is under the point (or up to what is over it), a block above where that was met */
  private snapToSurface(x: number, y: number, z: number): number[] | null {
    const w = this.world;
    let h = clipLine(w, w.blocks, w.info, x, y, z, x, y - 10, z);
    if (!h) h = clipLine(w, w.blocks, w.info, x, y, z, x, y + 10, z);
    return h ? [Math.floor(h.x), Math.floor(h.y) + 1, Math.floor(h.z)] : null;
  }
  /** BreezeUtil.hasLineOfSight: from its feet, within fifty blocks */
  private lineOfSight(x: number, y: number, z: number): boolean {
    if (Math.hypot(x - this.x, y - this.y, z - this.z) > Math.max(50, this.followRange)) return false;
    const w = this.world; return !clipLine(w, w.blocks, w.info, this.x, this.y, this.z, x, y, z);
  }
  private tickJump() {
    const M = this.mem;
    if (!this.inWater && M.has('breeze_leaving_water')) M.erase('breeze_leaving_water');
    if (!M.has('breeze_jump_inhaling') && this.pose === 'inhaling') {
      // the leap: the first of the angles, in a random order, that reaches the spot without going too fast
      const jt = M.get<number[]>('breeze_jump_target'), v = jt ? this.jumpVector(jt[0] + 0.5, jt[1], jt[2] + 0.5) : null;
      if (!v) { this.setPose('standing'); return; }
      if (this.inWater) M.set('breeze_leaving_water', true);
      this.playSound('entity.breeze.jump', 1, 1);
      this.setPose('long_jumping'); this.yRot = this.yBodyRot; this.discardFriction = true;
      this.vx = v[0]; this.vy = v[1]; this.vz = v[2];
    } else if (this.pose === 'long_jumping' && (this.onGround || (this.inWater && !M.has('breeze_leaving_water')))) {
      // landed: a moment before the next leap (shorter after a blow), and it shoots
      this.playSound('entity.breeze.land', 1, 1);
      this.setPose('standing'); this.discardFriction = false;
      M.set('breeze_jump_cooldown', true, M.has('hurt_by') ? 2 : 10);
      M.set('breeze_shoot', true, 100);
    }
  }
  private stopJump() {
    const M = this.mem; this.jumpEnd = -1;
    if (this.pose === 'long_jumping' || this.pose === 'inhaling') this.setPose('standing');
    M.erase('breeze_jump_target'); M.erase('breeze_jump_inhaling'); M.erase('breeze_leaving_water');
  }
  /** LongJump.calculateOptimalJumpVector with LongJumpUtil.calculateJumpVectorForAngle (no check for room on the way) */
  private jumpVector(tx: number, ty: number, tz: number): number[] | null {
    const angles = [...ANGLES];
    for (let i = angles.length; i > 1; i--) { const j = this.rnd.int(i); const k = angles[i - 1]; angles[i - 1] = angles[j]; angles[j] = k; }
    for (const angle of angles) {
      const maxV = f(f(0.058333334) * f(this.followRange));
      let px = tx - this.x, pz = tz - this.z; const pl = Math.hypot(px, pz);
      if (pl >= 1.0e-4) { px = (px / pl) * 0.5; pz = (pz / pl) * 0.5; } else { px = 0; pz = 0; }
      const dx = tx - px - this.x, dy = ty - this.y, dz = tz - pz - this.z;
      const ang = f(f(angle * f(Math.PI)) / 180), xz = Math.atan2(dz, dx), r2 = dx * dx + dz * dz, r = Math.sqrt(r2), g = 0.08;
      const v0sqr = (r2 * g) / (r * Math.sin(f(2 * ang)) - 2 * dy * Math.cos(ang) ** 2);
      if (v0sqr < 0) continue;
      const v0 = Math.sqrt(v0sqr); if (v0 > maxV) continue;
      const k = f(0.95), v = [v0 * Math.cos(ang) * Math.cos(xz) * k, v0 * Math.sin(ang) * k, v0 * Math.cos(ang) * Math.sin(xz) * k];
      // a jump boost leaps higher
      const jb = this.effects.amp('jump_boost');
      if (jb >= 0) { const l = Math.hypot(v[0], v[1], v[2]); v[1] += (l < 1.0e-5 ? 0 : v[1] / l) * f(0.1 * (jb + 1)); }
      return v;
    }
    return null;
  }
  // ---- Slide
  /** Slide.start: away from a target that is too close (if a spot is found that it can see), else behind it or part way to it */
  private slide(t: Target) {
    const bx = Math.floor(this.x) + 0.5, by = Math.floor(this.y) + 0.5, bz = Math.floor(this.z) + 0.5;
    let p: number[] | null = null;
    // withinInnerCircleRange: within four blocks across and ten up or down of the middle of its block
    if ((t.x - bx) ** 2 + (t.z - bz) ** 2 < 16 && Math.abs(t.y - by) < 10) {
      const q = defaultPosAway(this, 5, 5, t.x, t.z);
      if (q && this.lineOfSight(q[0], q[1], q[2]) && (t.x - q[0]) ** 2 + (t.y - q[1]) ** 2 + (t.z - q[2]) ** 2 > (t.x - this.x) ** 2 + (t.y - this.y) ** 2 + (t.z - this.z) ** 2) p = q;
    }
    if (!p) {
      if (this.rnd.int(2) === 1) p = this.pointBehind(t);
      else {
        // randomPointInMiddleCircle: towards the target, to stop four to eight blocks short
        const dx = t.x - this.x, dy = t.y - this.y, dz = t.z - this.z, l = Math.hypot(dx, dy, dz), d = l - (8 + this.rnd.double() * (4 - 8)), n = l < 1.0e-5 ? 0 : 1 / l;
        p = [this.x + dx * n * d, this.y + dy * n * d, this.z + dz * n * d];
      }
    }
    this.setWalk(trackBlock(p[0], p[1], p[2]), f(0.6), 1);
  }
  // ---- SlideToTargetSink (MoveToTargetSink with 20 to 40 ticks)
  protected mayWalk(): boolean { return this.sinkMayStart; }
  protected walkStarted() { this.playSound('entity.breeze.slide', 1, 1); this.setPose('sliding'); }
  protected walkStopped() { this.setPose('standing'); if (this.mem.has('attack_target')) this.mem.set('breeze_shoot', true, 60); }
}

export function breeze(h: BreezeHooks): MobDef {
  return {
    type: 'breeze', width: 0.6, height: 1.77, eye: 1.3452, babyWidth: 0.6, babyHeight: 1.77, babyEye: 1.3452,
    maxHealth: 30, speed: f(0.63), attackDamage: 3, followRange: 24, shadow: 0.5, monster: true, xp: 10,
    ageable: false, fixedAge: true, category: 'monster', food: '', quiet: true,
    sounds: { ambient: 'entity.breeze.idle_ground', hurt: 'entity.breeze.hurt', death: 'entity.breeze.death' },
    // causeFallDamage: no harm (fall_damage_immune), but a fall of more than three blocks lands with a thud
    onFall: (m, dist) => { if (dist > 3) m.playSound('entity.breeze.land', 1, 1); },
    create: (w, d) => new Breeze(w, d, h),
    goals: () => {},
  };
}
