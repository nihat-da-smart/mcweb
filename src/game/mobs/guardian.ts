// Guardians and elder guardians (Guardian, ElderGuardian): fish-like monsters of the ocean monuments. They swim with a
// wiggle of their own, flick their spikes out when they stop, hurt what strikes them while the spikes are out, and fire a
// beam that charges for four seconds (three for an elder) before it strikes. An elder keeps near its home and every minute
// curses the players within fifty blocks with Mining Fatigue III.
import { Mob, MobDef, MobWorld, SpawnCheck, Target, HurtSource } from './entity';
import { Goal, LookAtPlayerGoal, RandomLookAroundGoal, RandomStrollGoal, TargetGoal, MOVE, LOOK, reduced, withinHome, homeOf, defaultRandomPosTowards, visibilityPercent } from './goals';
import { MoveControl } from './nav';
import { PT } from './path';

const f = Math.fround, RAD = 180 / Math.PI;
/** a looping sound steered each tick (GuardianAttackSoundInstance) */
export interface LoopSound { set(volume: number, pitch: number, x?: number, y?: number, z?: number): void; stop(): void; readonly done: boolean }

export class Guardian extends Mob {
  /** clientSideTailAnimation, clientSideSpikesAnimation (and their last values), clientSideTouchedGround */
  tail = 0; tailO = 0; private tailSpeed = 0; spikes = 0; spikesO = 0; private touchedGround = false;
  /** DATA_ID_MOVING: the move control is under way (the spikes go in, the tail beats) */
  moving = false;
  /** DATA_ID_ATTACK_TARGET: what the beam is on (null: no beam), and clientSideAttackTime since it was set */
  private beam: Target | null = null; attackTime = 0;
  // (set by its goals, made in the constructor of Mob: declared so the field does not reset it)
  declare strollGoal: RandomStrollGoal | null;
  private beamSound: LoopSound | null = null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.malusOverride.set(PT.WATER, 0);
    this.moveCtl = new GuardianMoveControl(this);
    this.nav.setWater(false);
    this.tail = this.tailO = this.rnd.float();
    // ElderGuardian: it never despawns
    if (this.elder) this.data.persistent = true;
  }
  get elder(): boolean { return this.def.type === 'elder_guardian'; }
  /** Guardian.getAttackDuration: four seconds, three for an elder */
  attackDuration(): number { return this.elder ? 60 : 80; }
  maxHeadXRot(): number { return 180; }
  get beamTarget(): Target | null { return this.beam; }
  /** setActiveAttackTarget (onSyncedDataUpdated starts the charge over) */
  setBeam(t: Target | null) {
    if (t === this.beam) return;
    this.beam = t; this.attackTime = 0;
    if (!t) { this.beamSound?.stop(); this.beamSound = null; }
  }
  /** getAttackAnimationScale */
  attackScale(partial: number): number { return (this.attackTime + partial) / this.attackDuration(); }
  /** Guardian.getWalkTargetValue: any water, brighter a little better; else as a monster */
  walkTargetValue(x: number, y: number, z: number): number {
    const w = this.world;
    if ((w.info.fluid[w.getState(x, y, z)] & 3) !== 1) return super.walkTargetValue(x, y, z);
    const l = w.getLight(x, y, z), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - w.skyDarken()), v = raw / 15;
    return 10 + (v / (4 - 3 * v) - 0.5);
  }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined { return `entity.${this.def.type}.${kind}${this.inWater ? '' : '_land'}`; }
  /** Guardian.travelInWater: a stronger push than other swimmers, and a slow sink when idle */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(0.1, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
    if (!this.moving && !this.target) this.vy -= 0.005;
  }
  protected aiStep() {
    if (this.alive) {
      // the client's part: the tail beats faster on land and when it swims, the spikes go in when it moves
      this.tailO = this.tail;
      if (!this.inWater) {
        this.tailSpeed = 2;
        if (this.vy > 0 && this.touchedGround) this.playSound(`entity.${this.def.type}.flop`, 1, 1);
        const w = this.world, below = w.getState(Math.floor(this.x), Math.floor(this.y) - 1, Math.floor(this.z));
        this.touchedGround = this.vy < 0 && w.info.collision[below] !== 0;
      } else if (this.moving) this.tailSpeed = this.tailSpeed < 0.5 ? 4 : f(this.tailSpeed + (0.5 - this.tailSpeed) * 0.1);
      else this.tailSpeed = f(this.tailSpeed + (0.125 - this.tailSpeed) * 0.2);
      this.tail = f(this.tail + this.tailSpeed);
      this.spikesO = this.spikes;
      if (!this.inWater) this.spikes = this.rnd.float();
      else if (this.moving) this.spikes = f(this.spikes + (0 - this.spikes) * 0.25);
      else this.spikes = f(this.spikes + (1 - this.spikes) * 0.06);
      if (this.moving && this.inWater) {
        // bubbles behind it as it swims
        const yr = this.yRot / RAD, xr = this.xRot / RAD, vx = -Math.sin(yr) * Math.cos(xr), vy = -Math.sin(xr), vz = Math.cos(yr) * Math.cos(xr);
        for (let i = 0; i < 2; i++) this.world.particle('bubble', this.x + (2 * Math.random() - 1) * this.width * 0.5 - vx * 1.5, this.y + Math.random() * this.height - vy * 1.5, this.z + (2 * Math.random() - 1) * this.width * 0.5 - vz * 1.5, 0, 0, 0);
      }
      const t = this.beam;
      if (t) {
        if (this.attackTime < this.attackDuration()) this.attackTime++;
        if (t.alive) {
          this.lookCtl.setLookAt(t.x, t.eyeY, t.z, 90, 90); this.lookCtl.tick();
          // the beam's bubbles, closer together as it charges
          const at = this.attackScale(0), dx0 = t.x - this.x, dy0 = t.y + t.height * 0.5 - this.eyeY, dz0 = t.z - this.z, dd = Math.sqrt(dx0 * dx0 + dy0 * dy0 + dz0 * dz0);
          const dx = dx0 / dd, dy = dy0 / dd, dz = dz0 / dd;
          let dist = this.rnd.double();
          while (dist < dd) { dist += 1.8 - at + this.rnd.double() * (1.7 - at); this.world.particle('bubble', this.x + dx * dist, this.eyeY + dy * dist, this.z + dz * dist, 0, 0, 0); }
        }
        // GuardianAttackSoundInstance: the charging hum, louder and higher as the beam builds up
        if (this.beamSound) { const sc = this.attackScale(0); this.beamSound.set(sc * sc, 0.7 + 0.5 * sc); }
      }
      if (this.inWater) this.airSupply = 300;
      else if (this.onGround) {
        // out of the water it flops about
        this.vx += (this.rnd.float() * 2 - 1) * 0.4; this.vy += 0.5; this.vz += (this.rnd.float() * 2 - 1) * 0.4;
        this.yRot = this.rnd.float() * 360; this.onGround = false;
      }
      if (this.beam) this.yRot = this.yHeadRot;
    }
    super.aiStep();
  }
  tick() {
    super.tick();
    if ((this.removed || !this.alive) && this.beamSound) { this.beamSound.stop(); this.beamSound = null; }
  }
  /** entity event 21: the hum of the charging beam starts */
  startBeamSound() { this.beamSound?.stop(); this.beamSound = this.world.loopSound?.('entity.guardian.attack') ?? null; }
  /**
   * Guardian.hurtServer: with its spikes out (not moving) it hurts what strikes it directly for two (thorns), and any blow
   * sends it on its way
   */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const by = src?.by, direct = !!by && !src!.arrow && !src!.fireball && !src!.bullet && src!.mx === undefined && type !== 'thorns' && type !== 'magic' && type !== 'explosion' && type !== 'player_explosion';
    if (!this.moving && direct && by!.alive) {
      const back: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
      if (by!.isPlayer) this.world.hurtPlayer('thorns', 2, back); else (by as Mob).hurt('thorns', 2, back);
    }
    this.strollGoal?.trigger();
    return super.hurt(type, amount, src);
  }
  protected customServerAiStep() {
    if (!this.elder) return;
    // ElderGuardian.customServerAiStep: once a minute Mining Fatigue III for five minutes on the players within 50 blocks
    // (unless they already have it at that level for more than a minute), with the ghost and the curse
    if ((this.tickCount + this.id) % 1200 === 0) {
      const w = this.world, p = w.player, e = w.playerEffect?.('mining_fatigue');
      if (p.alive && !p.creative && this.distSq(p.x, p.y, p.z) < 2500 && (!e || e.amp < 2 || (e.dur >= 0 && e.dur <= 1199))) {
        w.giveEffect(p, { id: 'mining_fatigue', dur: 6000, amp: 2 });
        w.elderCurse?.();
      }
    }
    if (!homeOf(this)) this.data.homeR = [Math.floor(this.x), Math.floor(this.y), Math.floor(this.z), 16];
  }
}

/** Guardian.GuardianMoveControl: straight at the waypoint, eased speed, a little wobble up and down and side to side */
class GuardianMoveControl extends MoveControl {
  constructor(private g: Guardian) { super(g); }
  tick() {
    const m = this.g;
    if (this.op === 1 && !m.nav.isDone()) {
      const dx = this.wx - m.x, dy = this.wy - m.y, dz = this.wz - m.z, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const xd = dx / len, yd = dy / len, zd = dz / len;
      m.yRot = this.rotlerpPublic(m.yRot, f(f(Math.atan2(dz, dx) * 180) / f(Math.PI)) - 90, 90); m.yBodyRot = m.yRot;
      const target = f(this.speedMod * m.speedAttr), speed = f(m.speed + 0.125 * (target - m.speed));
      m.setSpeed(speed);
      const push = Math.sin((m.tickCount + m.id) * 0.5) * 0.05, cos = Math.cos(m.yRot * f(Math.PI / 180)), sin = Math.sin(m.yRot * f(Math.PI / 180));
      const yPush = Math.sin((m.tickCount + m.id) * 0.75) * 0.05;
      m.vx += push * cos; m.vy += yPush * (sin + cos) * 0.25 + speed * yd * 0.1; m.vz += push * sin;
      // the look eases towards a point ahead along the way
      const lc = m.lookCtl, nx = m.x + xd * 2, ny = m.eyeY + yd / len, nz = m.z + zd * 2;
      let ox = lc.wantedX, oy = lc.wantedY, oz = lc.wantedZ;
      if (!lc.lookingAtTarget) { ox = nx; oy = ny; oz = nz; }
      lc.setLookAt(ox + 0.125 * (nx - ox), oy + 0.125 * (ny - oy), oz + 0.125 * (nz - oz), 10, 40);
      m.moving = true;
    } else { m.setSpeed(0); m.moving = false; }
  }
}

/** Guardian.GuardianAttackGoal: stand still facing the target, set the beam on it, and strike when it has charged */
class GuardianAttackGoal extends Goal {
  private time = 0;
  constructor(private g: Guardian) { super(); this.flags = MOVE | LOOK; }
  canUse() { const t = this.g.target; return !!t && t.alive; }
  // an elder keeps at it even close up; a guardian gives up within three blocks
  canContinue() { const g = this.g, t = g.target; return this.canUse() && (g.elder || (!!t && g.distSq(t.x, t.y, t.z) > 9)); }
  start() { const g = this.g, t = g.target; this.time = -10; g.nav.stop(); if (t) g.lookCtl.setLookAt(t.x, t.eyeY, t.z, 90, 90); }
  stop() { const g = this.g; g.setBeam(null); g.target = null; g.strollGoal?.trigger(); }
  everyTick() { return true; }
  tick() {
    const g = this.g, t = g.target; if (!t) return;
    g.nav.stop(); g.lookCtl.setLookAt(t.x, t.eyeY, t.z, 90, 90);
    if (!g.canSee(t.x, t.eyeY, t.z)) { g.target = null; return; }
    this.time++;
    if (this.time === 0) { g.setBeam(t); g.startBeamSound(); }
    else if (this.time >= g.attackDuration()) {
      // the beam's magic (one, two more on Hard, two more from an elder), then a blow of its attack damage
      const magic = 1 + (g.world.difficultyId() === 3 ? 2 : 0) + (g.elder ? 2 : 0), src: HurtSource = { by: g, x: g.x, y: g.y, z: g.z };
      if (t.isPlayer) g.world.hurtPlayer('indirect_magic', magic, src); else (t as Mob).hurt('indirect_magic', magic, src);
      g.attackTarget(t);
      g.target = null;
    }
  }
}
/**
 * NearestAttackableTargetGoal with Guardian.GuardianAttackSelector: now and then the nearest player, squid or axolotl in
 * sight within the follow range (four blocks up and down) that is more than three blocks away
 */
class GuardianTargetGoal extends TargetGoal {
  private found: Target | null = null;
  canUse() {
    const m = this.mob;
    if (m.rnd.int(reduced(10)) !== 0) return false;
    const r = m.followRange, b = m.box(), inBox = (t: Target) => t.x + t.width / 2 > b[0] - r && t.x - t.width / 2 < b[3] + r && t.y + t.height > b[1] - 4 && t.y < b[4] + 4 && t.z + t.width / 2 > b[2] - r && t.z - t.width / 2 < b[5] + r;
    const ok = (t: Target) => t.alive && inBox(t) && m.distSq(t.x, t.y, t.z) > 9 && m.distSq(t.x, t.y, t.z) <= r * r && m.canSee(t.x, t.eyeY, t.z);
    let best: Target | null = null, bd = Infinity;
    const p = m.world.player;
    if (!p.creative && ok(p)) {
      // TargetingConditions: a sneaking or invisible player is seen from less far
      const range = Math.max(r * visibilityPercent(p, m), 2);
      if (m.distSq(p.x, p.y, p.z) <= range * range) { best = p; bd = (p.x - m.x) ** 2 + (p.y - m.eyeY) ** 2 + (p.z - m.z) ** 2; }
    }
    for (const o of m.world.mobs) {
      // (Axolotl.canBeSeenAsEnemy: not while it plays dead)
      const t = o.def.type; if (o === m || (t !== 'squid' && t !== 'glow_squid' && t !== 'axolotl') || (t === 'axolotl' && (o.data.playDead ?? 0) > 0) || !ok(o)) continue;
      const d = (o.x - m.x) ** 2 + (o.y - m.eyeY) ** 2 + (o.z - m.z) ** 2; if (d < bd) { best = o; bd = d; }
    }
    this.found = best; return !!best;
  }
  start() { this.mob.target = this.targetMob = this.found; super.start(); }
}
/** MoveTowardsRestrictionGoal: one outside its home goes back towards it */
export class MoveTowardsRestrictionGoal extends Goal {
  private pos: number[] = [0, 0, 0];
  constructor(private m: Mob, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.m, h = homeOf(m); if (!h || withinHome(m, Math.floor(m.x), Math.floor(m.y), Math.floor(m.z))) return false;
    const p = defaultRandomPosTowards(m, 16, 7, h[0] + 0.5, h[1], h[2] + 0.5, Math.PI / 2); if (!p) return false;
    this.pos = p; return true;
  }
  canContinue() { return !this.m.nav.isDone(); }
  start() { this.m.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
}
/** a guardian that looks at the guardians near it now and then (LookAtPlayerGoal with Guardian.class) */
class LookAtGuardianGoal extends Goal {
  private time = 0; private other: Mob | null = null;
  constructor(private m: Mob) { super(); this.flags = LOOK; }
  canUse() {
    const m = this.m; if (m.rnd.float() >= 0.01) return false;
    let best: Mob | null = null, bd = 144;
    for (const o of m.world.mobs) if (o !== m && o.alive && (o.def.type === 'guardian' || o.def.type === 'elder_guardian')) { const d = m.distSq(o.x, o.y, o.z); if (d < bd) { bd = d; best = o; } }
    this.other = best; return !!best;
  }
  canContinue() { const o = this.other; return !!o && o.alive && this.m.distSq(o.x, o.y, o.z) <= 144 && this.time > 0; }
  start() { this.time = this.delay(40 + this.m.rnd.int(40)); }
  stop() { this.other = null; }
  tick() { const o = this.other; if (o) { this.m.lookCtl.setLookAt(o.x, o.eyeY, o.z); this.time--; } }
}

/** LevelReader.canSeeSkyFromBelowWater, Guardian.checkGuardianSpawnRules: deep in the water out of the sky's sight (or one time in twenty) */
const guardianSpawn = (c: SpawnCheck) => (c.rnd(20) === 0 || !c.seeSkyFromBelowWater()) && c.fluid(0, 0, 0) === 1 && c.fluid(0, -1, 0) === 1;

export function guardians(): Record<string, MobDef> {
  const def = (type: string, w: number, eye: number, hp: number, speed: number, dmg: number, shadow: number): MobDef => ({
    type, width: w, height: w, eye, babyWidth: w, babyHeight: w, babyEye: eye, maxHealth: hp, speed, attackDamage: dmg, shadow, food: '', family: 'guardian',
    monster: true, placement: 'water', xp: 10, ambientInterval: 160, ageable: false, fixedAge: true, noDrown: true, ridingOffset: type === 'guardian' ? 0.975 - w : 2.350625 - w,
    // (Guardian.getMovementEmission: events, no sounds)
    quiet: true,
    sounds: { ambient: `entity.${type}.ambient`, hurt: `entity.${type}.hurt`, death: `entity.${type}.death`, step: '' },
    create: (wd, d) => new Guardian(wd, d), spawnRule: guardianSpawn,
    goals: (m) => {
      const g = m as Guardian, stroll = new RandomStrollGoal(m, 1, g.elder ? 400 : 80);
      stroll.flags = MOVE | LOOK; g.strollGoal = stroll;
      m.goals.add(4, new GuardianAttackGoal(g));
      m.goals.add(5, new MoveTowardsRestrictionGoal(m, 1));
      m.goals.add(7, stroll);
      m.goals.add(8, new LookAtPlayerGoal(m, 8));
      m.goals.add(8, new LookAtGuardianGoal(m));
      m.goals.add(9, new RandomLookAroundGoal(m));
      m.targets.add(1, new GuardianTargetGoal(m));
    },
  });
  return {
    guardian: def('guardian', 0.85, 0.425, 30, 0.5, 6, 0.5),
    elder_guardian: def('elder_guardian', 1.9975, 0.99875, 80, 0.3, 8, 1.2),
  };
}
