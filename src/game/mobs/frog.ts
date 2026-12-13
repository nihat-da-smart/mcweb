// Frogs and tadpoles (Frog, FrogAi, ShootTongue, Tadpole, TadpoleAi): frogs live in swamps, in the colour of their
// climate, walk, swim and leap from lily pad to lily pad, croak, and catch small slimes and magma cubes with their
// tongue (a magma cube becomes a froglight of the frog's colour). Slimeballs tempt them and make two breed: one of them
// then lays frogspawn on the water by the shore, which hatches into tadpoles. Tadpoles swim about, grow into frogs of
// the climate they grow up in (sooner for every slimeball), can be scooped up in a bucket, and a golden dandelion keeps
// them small.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import { BrainMob, Brained, trackEntity, trackBlock } from './piglin';
import { Fish } from './aquatic';
import { SmoothSwimmingMoveControl, SmoothSwimmingLookControl } from './dolphin';
import { LookControl } from './nav';
import { AmphibiousNodeEvaluator, PT, pathTypeAt, type Node } from './path';
import { withinManhattan, defaultRandomPos, spawnChildFromBreeding } from './goals';
import { LongJumpToRandomPos, LongJumpMidJump } from './longjump';
import { F } from '../../shared/stateinfo';
import { pickVariant, placeOf } from './variants';

const f = Math.fround;
/** FrogAi.TIME_BETWEEN_LONG_JUMPS */
const JUMPS: [number, number] = [100, 140];
/** RandomStroll.SWIM_XY_DISTANCE_TIERS */
const SWIM_TIERS = [[1, 1], [3, 3], [5, 5], [6, 5], [7, 7], [10, 7]];
/** Direction.Plane.HORIZONTAL: north, east, south, west */
const HORIZONTAL = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const isWater = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(x, y, z)] & 3) === 1;
/** FluidState.isSourceOfType(water) (26.4: what TryFindLandNearLiquid and the spawn look for) */
const isWaterSource = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(x, y, z)] & 7) === 5;
const hasFluid = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(x, y, z)] & 3) !== 0;
const noCollisionShape = (w: MobWorld, s: number) => !w.info.shapes[w.info.collision[s]]?.length;

/** Frog.canEat: the smallest slimes and magma cubes */
export const frogCanEat = (t: Target): boolean => !t.isPlayer && (t as Mob).def.tags?.has('frog_food') === true && ((t as Mob).data.size ?? 1) === 1;

/** BehaviorUtils.getRandomSwimmablePos: a spot nearby that is water, ten tries */
function swimmablePos(m: Mob, h: number, v: number): number[] | null {
  const w = m.world;
  let p = defaultRandomPos(m, h, v), n = 0;
  while (p && !(w.info.flags[w.getState(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))] & F.PATH_WATER) && n++ < 10) p = defaultRandomPos(m, h, v);
  return p;
}
/** RandomStroll.getTargetSwimPos: a spot close by in the water, pushed out along the same way while it stays in the water */
export function targetSwimPos(m: Mob): number[] | null {
  let target: number[] | null = null;
  for (const [h, v] of SWIM_TIERS) {
    let temp: number[] | null;
    if (!target) temp = swimmablePos(m, h, v);
    else {
      const t: number[] = target, dx: number = t[0] - m.x, dy: number = t[1] - m.y, dz: number = t[2] - m.z, l: number = Math.hypot(dx, dy, dz) || 1;
      temp = [m.x + (dx / l) * h, m.y + (dy / l) * v, m.z + (dz / l) * h];
    }
    if (!temp || !hasFluid(m.world, Math.floor(temp[0]), Math.floor(temp[1]), Math.floor(temp[2]))) return target;
    target = temp;
  }
  return target;
}

/** Frog.FrogNodeEvaluator: lily pads and big dripleaves count as open ground; in the water the search starts at its feet */
class FrogNodeEvaluator extends AmphibiousNodeEvaluator {
  prefer: (s: number) => boolean = () => false;
  getStart(): Node {
    if (!this.mob.inWater) return super.getStart();
    const b = this.mob.box(); return this.startNode(Math.floor(b[0]), Math.floor(b[1]), Math.floor(b[2]));
  }
  pathType(x: number, y: number, z: number): number { return this.prefer(this.level.getState(x, y - 1, z)) ? PT.OPEN : super.pathType(x, y, z); }
}
/** Frog.FrogLookControl: the head keeps its pitch while the tongue is out */
class FrogLookControl extends LookControl {
  constructor(private frog: Frog) { super(frog); }
  protected resetXRot(): boolean { return !this.frog.tongueTarget; }
}

export type FrogPose = 'standing' | 'croaking' | 'using_tongue' | 'long_jumping';
export class Frog extends BrainMob {
  /** the animation states the renderer plays, by the tick they started (Frog.onSyncedDataUpdated and tick, on the client) */
  anim: { jump?: number; croak?: number; tongue?: number; swimIdle?: number } = {};
  /** DATA_TONGUE_TARGET_ID */
  tongueTarget: Target | null = null;
  private leap: LongJumpToRandomPos; private mid: LongJumpMidJump;
  // the behaviours that last: Croak, ShootTongue; the cooldowns of TryFindLand and TryFindLandNearLiquid
  private croak = { running: false, end: 0, n: 60 };
  private tongue = { running: false, end: 0, state: 'done' as 'move' | 'catch' | 'eat' | 'done', timer: 0, recalc: 0 };
  private findLandAt = 0; private findShoreAt = 0;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.lookCtl = new FrogLookControl(this);
    this.malusOverride.set(PT.WATER, 4); this.malusOverride.set(PT.DROP_DOWN, -1);
    this.moveCtl = new SmoothSwimmingMoveControl(this, 85, 10, 0.02, 0.1, true);
    // Frog.FrogPathNavigation: an amphibious one that would rather swim near the surface
    this.nav.setAmphibious(true, (info, types, nc, shallow, sea) => { const e = new FrogNodeEvaluator(info, types, nc, shallow, sea); e.prefer = (s) => w.blockTag(s, 'frog_prefer_jump_to'); return e; });
    // LongJumpToPreferredBlock(TIME_BETWEEN_LONG_JUMPS, 2, 4, 3.5714288, FROG_LONG_JUMP, FROG_PREFER_JUMP_TO, 0.5) and LongJumpMidJump
    this.leap = new LongJumpToRandomPos(this, {
      width: 4, height: 2, maxVel: 3.5714288, cooldown: JUMPS, sound: () => 'entity.frog.long_jump',
      dims: () => [this.width, this.height], acceptable: (x, y, z) => this.acceptableLanding(x, y, z), prefer: { tag: 'frog_prefer_jump_to', chance: 0.5 },
    });
    this.mid = new LongJumpMidJump(this, JUMPS, 'entity.frog.step', (on) => this.setPose(on ? 'long_jumping' : 'standing'));
  }
  get variant(): string { return this.data.variant ?? 'temperate'; }
  get pose(): FrogPose { return this.data.pose ?? 'standing'; }
  /** Entity.setPose; the animations start as it changes (Frog.onSyncedDataUpdated) */
  setPose(p: FrogPose) {
    if (p === this.pose) return;
    this.data.pose = p === 'standing' ? undefined : p;
    const a = this.anim, t = this.tickCount;
    a.jump = p === 'long_jumping' ? t : undefined; a.croak = p === 'croaking' ? t : undefined; a.tongue = p === 'using_tongue' ? t : undefined;
  }
  headRotSpeed(): number { return 35; }
  maxHeadYRot(): number { return 5; }
  /** Frog.calculateFallDamage: five points less */
  protected fallDamage(dist: number, mult = 1): number { return super.fallDamage(dist, mult) - 5; }
  /** Frog.updateWalkAnimation: no walk while it leaps, quick to start otherwise */
  protected walkAnim(dist: number): [number, number] { return [this.anim.jump !== undefined ? 0 : Math.min(dist * 25, 1), 0.4]; }
  /** Frog.travelInWater: its own speed through the water and a tenth of drag, no sinking */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(this.speed, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
  }
  tick() {
    super.tick();
    // swimIdleAnimationState.animateWhen: idling in the water
    const idle = this.inWater && this.walkSpeed < 1.0e-5;
    if (idle) this.anim.swimIdle ??= this.tickCount; else this.anim.swimIdle = undefined;
  }
  protected playEatingSound() { this.playSound('entity.frog.eat', 2, 1); }
  /** Frog.spawnChildFromBreeding: no young; the frog carries spawn instead */
  protected bredWith(p: Mob) { spawnChildFromBreeding(this, p, true); this.mem.set('is_pregnant', true); }
  /** FrogAi.isAcceptableLandingSpot: out of any fluid; lily pads and big dripleaves always, a trapdoor too, else firm ground */
  private acceptableLanding(x: number, y: number, z: number): boolean {
    const w = this.world;
    if (hasFluid(w, x, y, z) || hasFluid(w, x, y - 1, z) || hasFluid(w, x, y + 1, z)) return false;
    const s = w.getState(x, y, z), below = w.getState(x, y - 1, z);
    if (w.blockTag(s, 'frog_prefer_jump_to') || w.blockTag(below, 'frog_prefer_jump_to')) return true;
    const t = pathTypeAt(w, w.types, x, y, z), tb = pathTypeAt(w, w.types, x, y - 1, z);
    return t !== PT.DROP_DOWN && (!(w.info.flags[s] & F.AIR) || tb !== PT.DROP_DOWN) ? LongJumpToRandomPos.defaultAcceptable(this, x, y, z) : true;
  }
  // ---------------- the brain (FrogAi)
  /** HURT_BY, FROG_TEMPTATIONS, FROG_ATTACKABLES (the nearest small slime or magma cube within ten blocks it has not given up on), IS_IN_WATER */
  protected sense() {
    const M = this.mem;
    this.senseAnimal(this.def.food);
    const gaveUp = M.get<Mob[]>('unreachable_tongue_targets') ?? [];
    M.set('nearest_attackable', this.visible.find((t) => this.attackable(t) && frogCanEat(t) && !gaveUp.includes(t as Mob) && this.distSq(t.x, t.y, t.z) < 100));
    M.set('is_in_water', this.inWater ? true : undefined);
  }
  protected think() {
    const M = this.mem, d = this.data, now = this.world.gameTime(), a = this.activity;
    // the core: AnimalPanic, the sinks after this, the cooldowns counting down
    this.animalPanic(now, 2);
    if (d.jumpCd !== undefined) { if (d.jumpCd > 0) d.jumpCd--; else delete d.jumpCd; }
    if (a === 'idle') {
      this.lookAtPlayerSometimes(6, 30, 60);
      this.makeLove(now);
      if (!this.temptTick(1.25, 2.5)) this.startTempt(1.25, 2.5);
      this.startAttacking(M.has('breed_target') ? undefined : M.get<Target>('nearest_attackable'));
      this.tryFindLand(now, 6, 1);
      // a RunOne while it walks nowhere: a stroll, to what it looks at, a croak, or nothing on the ground
      if (!M.has('walk_target') && !this.croak.running) this.runOne('idle', [[1, () => this.stroll(1)], [1, () => this.walkToLook(1, 3)], [3, () => this.startCroak(now)], [2, () => this.onGround]]);
    } else if (a === 'swim') {
      this.lookAtPlayerSometimes(6, 30, 60);
      if (!this.temptTick(1.25, 2.5)) this.startTempt(1.25, 2.5);
      this.startAttacking(M.has('breed_target') ? undefined : M.get<Target>('nearest_attackable'));
      this.tryFindLand(now, 8, 1.5);
      // a GateBehavior that tries them all in order while it walks nowhere
      if (!M.has('walk_target')) { this.swimStroll(0.75); this.stroll(1); this.walkToLook(1, 3); }
    } else if (a === 'lay_spawn') {
      this.lookAtPlayerSometimes(6, 30, 60);
      this.startAttacking(M.has('breed_target') ? undefined : M.get<Target>('nearest_attackable'));
      this.tryFindShore(now, 8, 1);
      this.tryLaySpawn();
      if (!this.croak.running) this.runOne('lay', [[2, () => this.stroll(1)], [1, () => this.walkToLook(1, 3)], [2, () => this.startCroak(now)], [1, () => this.onGround]]);
    }
    if (this.croak.running) this.croakTick(now);
    // TONGUE: StopAttackingIfTargetInvalid, ShootTongue
    if (a === 'tongue') this.keepTarget(() => false);
    if (this.tongue.running || (a === 'tongue' && M.has('attack_target'))) this.shootTongue(now);
    // LONG_JUMP: LongJumpMidJump, then LongJumpToPreferredBlock
    this.mid.tick(now, a === 'long_jump' && M.has('long_jump_mid_jump'));
    this.leap.tick(now, a === 'long_jump' && d.jumpCd === undefined && !M.has('long_jump_mid_jump'));
    this.updateActivity();
  }
  /** FrogAi.updateActivity: the tongue, laying spawn, leaping, swimming or idling, the first whose memories allow it */
  private updateActivity() {
    const M = this.mem, mid = M.has('long_jump_mid_jump'), water = M.has('is_in_water');
    let next: string | null = null;
    if (M.has('attack_target')) next = 'tongue';
    else if (!mid && M.has('is_pregnant')) next = 'lay_spawn';
    else if (!M.has('tempting_player') && !M.has('breed_target') && this.data.jumpCd === undefined && !water) next = 'long_jump';
    else if (!mid && water) next = 'swim';
    else if (!mid && !water) next = 'idle';
    // leaving the tongue erases its target (ActivityData with ATTACK_TARGET)
    if (next && next !== this.activity) { if (this.activity === 'tongue') M.erase('attack_target'); this.activity = next; }
  }
  /** RandomStroll.swim: in the water, to a spot somewhere along the water */
  private swimStroll(speed: number): boolean {
    if (this.mem.has('walk_target') || !this.inWater) return false;
    const p = targetSwimPos(this);
    if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); else this.mem.erase('walk_target');
    return true;
  }
  /** Croak: a minute of croaking where it stands, out of the water (60 ticks; 100 at most) */
  private startCroak(now: number): boolean {
    if (this.mem.has('walk_target') || this.pose !== 'standing') return false;
    this.croak.running = true; this.croak.end = now + 100;
    if (!this.inWater && !this.inLava) { this.setPose('croaking'); this.croak.n = 0; }
    return true;
  }
  private croakTick(now: number) {
    const C = this.croak;
    if (now > C.end || C.n >= 60) { C.running = false; this.setPose('standing'); return; }
    C.n++;
  }
  /** TryFindLand: in the water, the nearest dry spot within reach with firm ground under it (looked for every three seconds) */
  private tryFindLand(now: number, range: number, speed: number) {
    const M = this.mem, w = this.world;
    if (M.has('attack_target') || M.has('walk_target')) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (!isWater(w, bx, by, bz)) return;
    if (now < this.findLandAt) { this.findLandAt = now + 60; return; }
    for (const [x, y, z] of withinManhattan(bx, by, bz, range, range, range)) {
      if (x === bx && z === bz) continue;
      const s = w.getState(x, y, z);
      if (hasFluid(w, x, y, z) || !noCollisionShape(w, s) || !((w.info.sturdy[w.getState(x, y - 1, z)] >> 1) & 1)) continue;
      M.set('look_target', trackBlock(x, y, z)); this.setWalk(trackBlock(x, y, z), speed, 1);
      break;
    }
    this.findLandAt = now + 60;
  }
  /** TryFindLandNearLiquid: out of the water, a free spot on something solid beside water (looked for every two seconds) */
  private tryFindShore(now: number, range: number, speed: number) {
    const M = this.mem, w = this.world;
    if (M.has('attack_target') || M.has('walk_target')) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (isWaterSource(w, bx, by, bz)) return;
    if (now < this.findShoreAt) { this.findShoreAt = now + 40; return; }
    for (const [x, y, z] of withinManhattan(bx, by, bz, range, range, range)) {
      if (x === bx && z === bz) continue;
      if (!noCollisionShape(w, w.getState(x, y, z)) || noCollisionShape(w, w.getState(x, y - 1, z))) continue;
      if (!HORIZONTAL.some(([dx, dz]) => (w.info.flags[w.getState(x + dx, y, z + dz)] & F.AIR) !== 0 && isWaterSource(w, x + dx, y - 1, z + dz))) continue;
      M.set('look_target', trackBlock(x, y, z)); this.setWalk(trackBlock(x, y, z), speed, 0);
      break;
    }
    this.findShoreAt = now + 40;
  }
  /** TryLaySpawnOnFluidNearLand: on the ground, spawn on open water beside it, and no longer carrying it */
  private tryLaySpawn() {
    const M = this.mem, w = this.world;
    if (M.has('attack_target') || !M.has('walk_target') || !M.has('is_pregnant') || this.inWater || !this.onGround) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y) - 1, bz = Math.floor(this.z);
    for (const [dx, dz] of HORIZONTAL) {
      const x = bx + dx, z = bz + dz, s = w.getState(x, by, z);
      if (this.faceUp(s) || !(isWaterSource(w, x, by, z) || w.blockTag(s, 'supports_frogspawn'))) continue;
      if (!(w.info.flags[w.getState(x, by + 1, z)] & F.AIR)) continue;
      const spawn = w.blocks.id('frogspawn');
      w.setBlock(x, by + 1, z, spawn);
      w.gameEvent?.('block_place', x + 0.5, by + 1.5, z + 0.5, this, spawn);
      this.playSound('entity.frog.lay_spawn', 1, 1);
      M.erase('is_pregnant');
      return;
    }
  }
  /** whether a block's collision shape has anything on its top face */
  private faceUp(s: number): boolean { const sh = this.world.info.shapes[this.world.info.collision[s]]; if (!sh) return false; for (let i = 0; i < sh.length; i += 6) if (sh[i + 4] >= 1) return true; return false; }
  /** ShootTongue (100 ticks at most): up to it, the tongue out and back with it, and it is eaten */
  private shootTongue(now: number) {
    const M = this.mem, T = this.tongue;
    let t = M.get<Target>('attack_target');
    if (!T.running) {
      if (!t || M.has('walk_target') || M.has('is_panicking')) return;
      // checkExtraStartConditions: a path that ends close to it, else it gives the target up for five seconds
      const path = this.nav.createPath(t.x, t.y, t.z, 0), reach = !!path && path.distToTarget < 1.75;
      if (!reach) {
        M.erase('attack_target');
        const list = (M.get<Mob[]>('unreachable_tongue_targets') ?? []).slice();
        if (!list.includes(t as Mob)) { if (list.length === 5) list.shift(); list.push(t as Mob); }
        M.set('unreachable_tongue_targets', list, 100);
        return;
      }
      if (this.pose === 'croaking' || !frogCanEat(t)) return;
      T.running = true; T.end = now + 100;
      // BehaviorUtils.lookAtEntity, and a walk to where it is now
      this.setLook(trackEntity(t, true)); this.tongueTarget = t;
      this.setWalk(trackBlock(t.x, t.y, t.z), 2, 0);
      T.recalc = 10; T.state = 'move';
    }
    t = M.get<Target>('attack_target');
    if (now > T.end || !t || T.state === 'done' || M.has('is_panicking')) {
      T.running = false; M.erase('attack_target'); this.tongueTarget = null; this.setPose('standing');
      return;
    }
    this.tongueTarget = t;
    switch (T.state) {
      case 'move': {
        if (Math.hypot(t.x - this.x, t.y - this.y, t.z - this.z) < 1.75) {
          this.playSound('entity.frog.tongue', 2, 1); this.setPose('using_tongue');
          // the target is pulled in towards the frog
          if (!t.isPlayer) { const m = t as Mob, dx = this.x - m.x, dy = this.y - m.y, dz = this.z - m.z, l = Math.hypot(dx, dy, dz) || 1; m.vx = (dx / l) * 0.75; m.vy = (dy / l) * 0.75; m.vz = (dz / l) * 0.75; }
          T.timer = 0; T.state = 'catch';
        } else if (T.recalc <= 0) { this.setWalk(trackBlock(t.x, t.y, t.z), 2, 0); T.recalc = 10; }
        else T.recalc--;
        break;
      }
      case 'catch': if (T.timer++ >= 6) { T.state = 'eat'; this.eatTarget(); } break;
      case 'eat': if (T.timer >= 10) T.state = 'done'; else T.timer++; break;
    }
  }
  /** ShootTongue.eatEntity: with a gulp, the tongue's catch is struck (a slime or a magma cube that dies is gone at once) */
  private eatTarget() {
    this.playSound('entity.frog.eat', 2, 1);
    const t = this.tongueTarget;
    if (t && t.alive && !t.isPlayer) { this.attackTarget(t); if (!t.alive) (t as Mob).removed = true; }
  }
}
export function isFrogPose(m: Mob, p: FrogPose): boolean { return m instanceof Frog && m.pose === p; }

// ---------------- tadpoles
/** Tadpole.ticksToBeFrog */
const TICKS_TO_FROG = 24000;
export class Tadpole extends Brained(Fish) {
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new SmoothSwimmingMoveControl(this, 85, 10, 0.02, 0.1, true);
    this.lookCtl = new SmoothSwimmingLookControl(this, 10);
  }
  get tadAge(): number { return this.data.tadAge ?? 0; }
  /** Tadpole.fromBucket: always, so it never despawns */
  despawns(): boolean { return false; }
  get ageLocked(): boolean { return this.data.ageLocked === true; }
  protected aiStep() {
    super.aiStep();
    if (!this.removed && !this.ageLocked) this.setTadAge(this.tadAge + 1);
  }
  /** Tadpole.setAge: once old enough it turns into a frog of the climate it is in */
  setTadAge(a: number) {
    this.data.tadAge = a;
    if (a >= TICKS_TO_FROG && !this.removed && this.alive) {
      const frog = this.world.convert(this, 'frog', undefined, false);
      // (Frog.finalizeSpawn for the conversion: the colour of where it grew up)
      if (frog) { frog.def.finalize?.(frog, this.world.biomeAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))); frog.data.persistent = true; this.playSound('entity.tadpole.grow_up', 0.15, 1); }
    }
  }
  /** Tadpole.feed: a slimeball, a tenth of the time it has left as a tadpole */
  feed(): boolean {
    if (this.ageLocked) return false;
    const left = Math.max(0, TICKS_TO_FROG - this.tadAge), secs = Math.trunc((left / 20) * 0.1);
    this.world.particle('happy_villager', this.x + (this.rnd.float() * 2 - 1) * this.width, this.y + this.rnd.float() * this.height + 0.5, this.z + (this.rnd.float() * 2 - 1) * this.width, 0, 0, 0);
    this.setTadAge(this.tadAge + secs * 20);
    return true;
  }
  /** Tadpole.setAgeLockedData: a golden dandelion stops or starts its growing (and growing starts over) */
  canAgeLock(): boolean { return this.ageLockTimer === 0; }
  toggleAgeLock() { this.data.ageLocked = !this.ageLocked; this.data.tadAge = 0; this.ageLockTimer = 40; if (this.ageLocked) this.data.persistent = true; }
  protected sense() { this.senseAnimal(this.def.food); }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // the core: AnimalPanic, the sinks after this
    this.animalPanic(now, 2);
    // IDLE
    this.lookAtPlayerSometimes(6, 30, 60);
    if (!this.temptTick(1.25, 2.5)) this.startTempt(1.25, 2.5);
    // a GateBehavior that tries them all in order while it swims nowhere
    if (!M.has('walk_target')) {
      if (!M.has('walk_target') && this.inWater) { const p = targetSwimPos(this); if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), 0.5, 0); }
      this.walkToLook(0.5, 3);
    }
  }
}
export function frogs(): Record<string, MobDef> {
  const frog: MobDef = {
    type: 'frog', width: 0.5, height: 0.5, eye: 0.425, babyWidth: 0.5, babyHeight: 0.5, babyEye: 0.425, ageable: false,
    maxHealth: 10, speed: 1, attackDamage: 10, stepHeight: 1, shadow: 0.3, food: 'frog_food', seat: 0.375, notPushedByFluid: true,
    sounds: { ambient: 'entity.frog.ambient', hurt: 'entity.frog.hurt', death: 'entity.frog.death', step: 'entity.frog.step' },
    create: (w, d) => new Frog(w, d),
    // Frog.checkFrogSpawnRules: on the grass, mud and mangrove roots of the swamps, in the light
    spawnRule: (c) => c.tag(0, -1, 0, 'frogs_spawnable_on') && c.light(0, 0, 0) > 8,
    // Frog.finalizeSpawn: the colour of the climate (FrogVariant spawn conditions), the first leap some time off
    finalize: (m, biome) => {
      // (VariantUtils.selectVariantToSpawn: the frog variants of the place)
      m.data.variant = pickVariant('frog_variant', placeOf(m, biome), (n) => m.rnd.int(n)) ?? m.data.variant ?? 'temperate';
      m.data.jumpCd = JUMPS[0] + m.rnd.int(JUMPS[1] - JUMPS[0] + 1);
    },
    goals: () => {},
  };
  const tadpole: MobDef = {
    type: 'tadpole', width: 0.4, height: 0.3, eye: 0.195, babyWidth: 0.4, babyHeight: 0.3, babyEye: 0.195, ageable: false,
    maxHealth: 6, speed: 1, shadow: 0.14, food: 'frog_food', category: 'creature', placement: 'water', waterAnimal: true, swimSound: 'entity.fish.swim',
    sounds: { ambient: undefined as any, hurt: 'entity.tadpole.hurt', death: 'entity.tadpole.death', step: '' },
    xp: 0,
    create: (w, d) => new Tadpole(w, d),
    goals: () => {},
  };
  return { frog, tadpole };
}
export type { HurtSource };
