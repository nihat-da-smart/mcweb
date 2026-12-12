// The Nether's own mobs: zombified piglins (neutral, until one of them is hurt and the crowd joins in), magma cubes,
// ghasts floating about and shooting fireballs, blazes with their volleys of small ones, and the wither skeletons of the
// fortresses.
import type { Mod } from '../attributes';
import { Mob, MobDef, MobWorld, HurtSource, Target } from './entity';
import { Slime } from './slime';
import { MoveControl } from './nav';
import { PT } from './path';
import { F } from '../../shared/stateinfo';
import { triangle } from '../combat';
import {
  Goal, MOVE, LOOK, homeOf, ZombieAttackGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, SpearUseGoal,
  ResetUniversalAngerTargetGoal,
} from './goals';
import { ZombieAttackTurtleEggGoal } from './turtle';
import { MoveTowardsRestrictionGoal } from './guardian';
import { zombieAttributes, zombieDoorGoal } from './zombie';

const f = Math.fround, RAD = 180 / Math.PI;
const sounds = (name: string) => ({ ambient: `entity.${name}.ambient`, hurt: `entity.${name}.hurt`, death: `entity.${name}.death`, step: `entity.${name}.step` });
/** UniformInt.sample: lo to hi, both included */
const uniform = (m: Mob, lo: number, hi: number) => lo + m.rnd.int(hi - lo + 1);

/** what a mob needs to shoot fireballs (the projectiles live outside the mobs) */
export interface FireballHooks {
  shoot(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, small: boolean, power: number): void;
  /** a level event's sound at a block (1015 the ghast's warning, 1016 its shot, 1018 a blaze's shot) */
  levelSound(name: string, x: number, y: number, z: number, volume: number): void;
}

// ---------------- NeutralMob
const validPlayer = (t: Target) => t.isPlayer && !t.creative;
/** NeutralMob: the anger a neutral mob keeps when its target is out of sight, against whom, and until when (game time) */
export class Anger {
  /** the persistent anger target (a mob is forgotten with the save, the player is not) */
  at: Target | null = null;
  constructor(private m: Mob, private duration: () => number) {}
  private get end(): number { return this.m.data.angerEnd ?? -1; }
  private set end(v: number) { this.m.data.angerEnd = v; }
  /** NeutralMob.isAngry */
  get angry(): boolean { const e = this.end; return e > 0 && e - this.m.world.gameTime() > 0; }
  /** NeutralMob.startPersistentAngerTimer */
  start() { this.end = this.m.world.gameTime() + this.duration(); }
  /** NeutralMob.stopBeingAngry */
  stop() { const m = this.m; m.lastHurtByMob = null; this.at = null; m.data.angryAtPlayer = undefined; m.target = null; this.end = -1; }
  /** NeutralMob.updatePersistentAnger: a new target starts the anger (as does any target with `stay`); once it runs out it is over */
  update(stay: boolean) {
    const m = this.m, p = m.world.player;
    // readPersistentAngerSaveData: a loaded mob still angry at the player is after them again
    if (!this.at && m.data.angryAtPlayer) { this.at = p; if (this.angry && p.alive) m.target = p; }
    const prev = m.target, at = this.at;
    if (prev && !prev.alive && at && at === prev && !prev.isPlayer) { this.stop(); return; }
    const t = prev && prev.alive ? prev : null;
    if (t) {
      const fresh = at !== t;
      if (fresh) { this.at = t; m.data.angryAtPlayer = t.isPlayer || undefined; }
      if (fresh || stay) this.start();
    }
    if (at && !this.angry && (!t || !validPlayer(t) || !stay)) this.stop();
    // a creative player is forgiven (a dead one only by NeutralMob.playerDied)
    else if (at && at.isPlayer && at.creative) this.stop();
  }
  /** NeutralMob.isAngryAt: the persistent anger target, or with the game rule universal_anger any player while angry at nobody in particular */
  angryAt(t: Target): boolean { return t.alive && !t.creative && (this.at === t || (t.isPlayer && this.atAllPlayers())); }
  /** NeutralMob.isAngryAtAllPlayers */
  atAllPlayers(): boolean { return !!this.m.world.rule('universalAnger') && this.angry && !this.at && !this.m.data.angryAtPlayer; }
  /** NeutralMob.forgetCurrentTargetAndRefreshUniversalAnger */
  refreshUniversal() { this.stop(); this.start(); }
  /** the persistent anger target is the player */
  angryAtPlayer(): boolean { return !!this.at?.isPlayer || !!this.m.data.angryAtPlayer; }
}

// ---------------- zombified piglins
export class ZombifiedPiglin extends Mob {
  readonly anger = new Anger(this, () => uniform(this, 400, 780));
  playerDied() { if (this.anger.angryAtPlayer()) this.anger.stop(); }
  private angerSoundIn = 0; private untilAlert = 0; private hadTarget = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.malusOverride.set(PT.LAVA, 8); }
  get angry(): boolean { return this.anger.angry; }
  /** SPEED_MODIFIER_ATTACKING: an angry grown one is a little faster */
  speedMods(): Mod[] { const m = super.speedMods(); return this.angry && !this.baby ? [...m, { amount: 0.05, operation: 'add_value' }] : m; }
  protected customServerAiStep() {
    // ZombifiedPiglin.setTarget: a new target sets the time to the first angry sound and to the next alert
    if (this.target && !this.hadTarget) { this.angerSoundIn = uniform(this, 0, 20); this.untilAlert = uniform(this, 80, 120); }
    this.hadTarget = !!this.target;
    if (this.angry && this.angerSoundIn > 0 && --this.angerSoundIn === 0) this.playSound('entity.zombified_piglin.angry', 2, this.voicePitch() * 1.8);
    this.anger.update(true);
    if (this.target) this.maybeAlertOthers(this.target);
    super.customServerAiStep();
  }
  /** maybeAlertOthers: every four to six seconds, if it sees its target, the others around without one take it up */
  private maybeAlertOthers(t: Target) {
    if (this.untilAlert > 0) { this.untilAlert--; return; }
    if (this.canSee(t.x, t.eyeY, t.z)) {
      const r = this.followRange;
      for (const o of this.world.mobs) {
        if (o === this || !(o instanceof ZombifiedPiglin) || !o.alive || o.target) continue;
        const b = o.box();
        if (b[3] > this.x - r && b[0] < this.x + 1 + r && b[4] > this.y - 10 && b[1] < this.y + 11 && b[5] > this.z - r && b[2] < this.z + 1 + r) o.target = t;
      }
    }
    this.untilAlert = uniform(this, 80, 120);
  }
}

// ---------------- magma cubes
/** MagmaCube: a slime of the Nether that hops four times as rarely but higher, leaves flames where it lands and burns nothing */
export class MagmaCube extends Slime {
  /** MagmaCube.setSize: the attack damage is the size, two more where it lands a blow; three armour per size */
  attackDamage(): number { return super.attackDamage() + 2; }
  get kindArmor(): number { return this.size * 3; }
  jumpDelay(): number { return super.jumpDelay() * 4; }
  jumpSound(): string { return 'entity.magma_cube.jump'; }
  protected squishSound(): string { return this.tiny ? 'entity.magma_cube.squish_small' : 'entity.magma_cube.squish'; }
  protected landParticle(x: number, y: number, z: number) { this.world.particle('flame', x, y, z, 0, 0, 0); }
  protected decreaseSquish() { this.targetSquish *= f(0.9); }
  protected canDealDamage(): boolean { return true; }
  /** MagmaCube.jumpFromGround: higher the bigger it is */
  protected jumpFromGround() { this.vy = f(0.42) + f(this.size * f(0.1)); }
  /** MagmaCube.jumpInLiquid: out of lava with a hop */
  protected jumpInLiquid(lava: boolean) { if (lava) this.vy = f(0.22) + f(this.size * f(0.05)); else super.jumpInLiquid(lava); }
}

// ---------------- ghasts
/**
 * Ghast.GhastMoveControl: every few ticks it pushes off towards where it wants to be, as long as nothing is in the way
 * (the box swept from here to there touches no block but the ones it is in already). A careful one (a happy ghast) also wants
 * a block of air all round the place it goes to, and keeps out of fluids it is not in already and away from what hurts it
 * (HAPPY_GHAST_AVOIDS); while `stopped` holds it stays where it is (Mob.stopInPlace).
 */
export class GhastMoveControl extends MoveControl {
  private floatDuration = 0;
  constructor(private g: Mob, private careful = false, private stopped: () => boolean = () => false) { super(g); }
  tick() {
    const g = this.g;
    if (this.stopped()) { this.clearWanted(); g.stopInPlace(); }
    if (!this.hasWanted() || this.floatDuration-- > 0) return;
    this.floatDuration += g.rnd.int(5) + 2;
    const [wx, wy, wz] = this.wanted(), tx = wx - g.x, ty = wy - g.y, tz = wz - g.z;
    if (!this.canReach(tx, ty, tz)) { this.clearWanted(); return; }
    const l = Math.sqrt(tx * tx + ty * ty + tz * tz), s = (g.flyingSpeedAttr * 5) / 3;
    if (l < 1.0e-5) return;
    g.vx += (tx / l) * s; g.vy += (ty / l) * s; g.vz += (tz / l) * s;
  }
  /** blockTraversalPossible: air always; else (a careful ghast) never what it shuns, a fluid only from inside one of its kind */
  private passable(s: number, clear: boolean, fluidMet: boolean, inWater: boolean, inLava: boolean): boolean {
    const w = this.g.world;
    if (w.info.flags[s] & F.AIR) return true;
    if (!this.careful) return clear;
    if (w.blockTag(s, 'happy_ghast_avoids')) return false;
    const fl = w.info.fluid[s] & 3;
    if (fl && fluidMet) { if (fl === 1) return inWater; if (fl === 2) return inLava; }
    return clear;
  }
  /** canReach */
  private canReach(tx: number, ty: number, tz: number): boolean {
    const g = this.g, w = g.world, info = w.info, b0 = g.box(), l = Math.sqrt(tx * tx + ty * ty + tz * tz), steps = Math.max(1, Math.ceil(l * 2));
    if (this.careful) {
      // BlockPos.betweenClosed of the box where it would be, grown by a block: no shape there, no fluid at all
      const e = [b0[0] + tx - 1, b0[1] + ty - 1, b0[2] + tz - 1, b0[3] + tx + 1, b0[4] + ty + 1, b0[5] + tz + 1];
      for (let x = Math.floor(e[0]); x <= Math.floor(e[3]); x++) for (let y = Math.floor(e[1]); y <= Math.floor(e[4]); y++) for (let z = Math.floor(e[2]); z <= Math.floor(e[5]); z++) {
        const s = w.getState(x, y, z);
        if (!this.passable(s, info.collision[s] === 0, true, false, false)) return false;
      }
    }
    for (let i = 1; i <= steps; i++) {
      const k = i / steps, b = [b0[0] + tx * k, b0[1] + ty * k, b0[2] + tz * k, b0[3] + tx * k, b0[4] + ty * k, b0[5] + tz * k];
      for (let x = Math.floor(b[0]); x <= Math.floor(b[3] - 1.0e-7); x++) for (let y = Math.floor(b[1]); y <= Math.floor(b[4] - 1.0e-7); y++) for (let z = Math.floor(b[2]); z <= Math.floor(b[5] - 1.0e-7); z++) {
        // blocks the ghast is already in do not stop it
        if (x + 1 > b0[0] && x < b0[3] && y + 1 > b0[1] && y < b0[4] && z + 1 > b0[2] && z < b0[5]) continue;
        const s = w.getState(x, y, z), sh = info.shapes[info.collision[s]];
        let clear = true;
        for (let j = 0; j < sh.length; j += 6) if (x + sh[j] < b[3] && x + sh[j + 3] > b[0] && y + sh[j + 1] < b[4] && y + sh[j + 4] > b[1] && z + sh[j + 2] < b[5] && z + sh[j + 5] > b[2]) { clear = false; break; }
        if (!this.careful) { if (!clear) return false; continue; }
        // Entity.collidedWithFluid: the box meets the fluid's own height in the block (the full block under more of it)
        const fl = info.fluid[s];
        const fh = (fl & 3) === 0 ? 0 : (info.fluid[w.getState(x, y + 1, z)] & 3) === (fl & 3) ? 1 : (fl >> 4) / 9;
        if (!this.passable(s, clear, fh > 0 && y < b[4] && y + fh > b[1], g.inWater, g.inLava)) return false;
      }
    }
    return true;
  }
}
/**
 * Ghast.RandomFloatAroundGoal: somewhere within sixteen blocks (getSuitableFlyToPosition: inside its home, and with
 * `toBlocks`, in air no further than that from some block along a straight line, the first of 64 tries that is); a place
 * only found after that is kept below the ground's height when the ground is under it
 */
export class RandomFloatAroundGoal extends Goal {
  constructor(private g: Mob, private toBlocks = 0) { super(); this.flags = MOVE; }
  canUse() {
    const c = this.g.moveCtl; if (!c.hasWanted()) return true;
    const [wx, wy, wz] = c.wanted(), dd = (wx - this.g.x) ** 2 + (wy - this.g.y) ** 2 + (wz - this.g.z) ** 2;
    return dd < 1 || dd > 3600;
  }
  canContinue() { return false; }
  start() { const p = this.flyTo(); this.g.moveCtl.setWanted(p[0], p[1], p[2], 1); }
  private flyTo(): number[] {
    const g = this.g, w = g.world, home = homeOf(g), r = () => (f(g.rnd.float() * 2) - 1) * 16, pick = () => [g.x + r(), g.y + r(), g.z + r()];
    // Mob.isWithinHome(Vec3): within the radius of the middle of the home block
    const inHome = (p: number[]) => !home || (home[0] + 0.5 - p[0]) ** 2 + (home[1] + 0.5 - p[1]) ** 2 + (home[2] + 0.5 - p[2]) ** 2 < home[3] * home[3];
    let res: number[] | null = null;
    for (let i = 0; i < 64; i++) {
      const p = pick(); res = inHome(p) ? p : null;
      if (res && this.good(res)) return res;
    }
    res ??= pick();
    const h = w.heightAt(Math.floor(res[0]), Math.floor(res[2]));
    if (h < Math.floor(res[1]) && h > w.minY) res[1] = g.y - Math.abs(g.y - res[1]);
    return res;
  }
  /** isGoodTarget */
  private good(p: number[]): boolean {
    if (this.toBlocks <= 0) return true;
    const w = this.g.world, air = (x: number, y: number, z: number) => (w.info.flags[w.getState(x, y, z)] & F.AIR) !== 0;
    const x = Math.floor(p[0]), y = Math.floor(p[1]), z = Math.floor(p[2]);
    if (!air(x, y, z)) return false;
    for (const [dx, dy, dz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) for (let i = 1; i < this.toBlocks; i++) if (!air(x + dx * i, y + dy * i, z + dz * i)) return true;
    return false;
  }
}
/** Ghast.faceMovementDirection: it turns the way it drifts, or towards its target within 64 blocks */
class GhastLookGoal extends Goal {
  constructor(private g: Mob) { super(); this.flags = LOOK; }
  canUse() { return true; }
  everyTick() { return true; }
  tick() {
    const g = this.g, t = g.target;
    if (!t) { g.yRot = f(-Math.atan2(g.vx, g.vz) * RAD); g.yBodyRot = g.yRot; }
    else if (g.distSq(t.x, t.y, t.z) < 4096) { g.yRot = f(-Math.atan2(t.x - g.x, t.z - g.z) * RAD); g.yBodyRot = g.yRot; }
  }
}
/** Ghast.GhastShootFireballGoal: half a second of warning, then a fireball from four blocks in front, then two seconds' rest */
class GhastShootFireballGoal extends Goal {
  private chargeTime = 0;
  constructor(private g: Ghast, private h: FireballHooks) { super(); }
  canUse() { return !!this.g.target; }
  start() { this.chargeTime = 0; }
  stop() { this.g.data.charging = false; }
  everyTick() { return true; }
  tick() {
    const g = this.g, t = g.target; if (!t) return;
    if (g.distSq(t.x, t.y, t.z) < 4096 && g.canSee(t.x, t.eyeY, t.z)) {
      this.chargeTime++;
      const bx = Math.floor(g.x) + 0.5, by = Math.floor(g.y) + 0.5, bz = Math.floor(g.z) + 0.5;
      if (this.chargeTime === 10) this.h.levelSound('entity.ghast.warn', bx, by, bz, 10);
      if (this.chargeTime === 20) {
        // getViewVector of its body's turn (a ghast does not pitch)
        const a = f(-g.yRot / RAD), vx = Math.sin(a), vz = Math.cos(a), y5 = g.y + g.height * 0.5;
        const dx = t.x - (g.x + vx * 4), dy = t.y + t.height * 0.5 - (0.5 + y5), dz = t.z - (g.z + vz * 4);
        this.h.levelSound('entity.ghast.shoot', bx, by, bz, 10);
        this.h.shoot(g, g.x + vx * 4, y5 + 0.5, g.z + vz * 4, dx, dy, dz, false, g.data.power ?? 1);
        this.chargeTime = -40;
      }
    } else if (this.chargeTime > 0) this.chargeTime--;
    g.data.charging = this.chargeTime > 10;
  }
}
export class Ghast extends Mob {
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.moveCtl = new GhastMoveControl(this); }
  /** Mob.travelFlying(input, 0.02): no gravity, slowed by the air (more by water and lava) */
  protected travel() {
    const s = f(0.02);
    this.moveRelative(s, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    const k = this.inWater ? f(0.8) : this.inLava ? 0.5 : f(0.91);
    this.vx *= k; this.vy *= k; this.vz *= k;
  }
  /** Ghast.hurtServer: its own kind of fireball sent back by a player kills it outright (despite its fire immunity) */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (type === 'fireball' && src?.fireball && src.by?.isPlayer) { super.hurt('generic', 1000, src); return true; }
    return super.hurt(type, amount, src);
  }
}

// ---------------- blazes
/** Blaze.BlazeAttackGoal: in reach it strikes; further off it charges for three seconds and fires three small fireballs */
class BlazeAttackGoal extends Goal {
  private attackStep = 0; private attackTime = 0; private lastSeen = 0;
  constructor(private b: Mob, private h: FireballHooks) { super(); this.flags = MOVE | LOOK; }
  canUse() { const t = this.b.target; return !!t && t.alive && !t.creative; }
  start() { this.attackStep = 0; }
  stop() { this.b.data.charged = false; this.lastSeen = 0; }
  everyTick() { return true; }
  tick() {
    const b = this.b, t = b.target;
    this.attackTime--;
    if (!t) return;
    const sees = b.canSee(t.x, t.eyeY, t.z);
    if (sees) this.lastSeen = 0; else this.lastSeen++;
    const dist = b.distSq(t.x, t.y, t.z), r = b.followRange;
    if (dist < 4) {
      if (!sees) return;
      if (this.attackTime <= 0) { this.attackTime = 20; b.attackTarget(t); }
      b.moveCtl.setWanted(t.x, t.y, t.z, 1);
    } else if (dist < r * r && sees) {
      const xd = t.x - b.x, yd = t.y + t.height * 0.5 - (b.y + b.height * 0.5), zd = t.z - b.z;
      if (this.attackTime <= 0) {
        this.attackStep++;
        if (this.attackStep === 1) { this.attackTime = 60; b.data.charged = true; }
        else if (this.attackStep <= 4) this.attackTime = 6;
        else { this.attackTime = 100; this.attackStep = 0; b.data.charged = false; }
        if (this.attackStep > 1) {
          const sqd = Math.sqrt(Math.sqrt(dist)) * 0.5;
          this.h.levelSound('entity.blaze.shoot', Math.floor(b.x) + 0.5, Math.floor(b.y) + 0.5, Math.floor(b.z) + 0.5, 2);
          this.h.shoot(b, b.x, b.y + b.height * 0.5 + 0.5, b.z, triangle(xd, 2.297 * sqd), yd, triangle(zd, 2.297 * sqd), true, 0);
        }
      }
      b.lookCtl.setLookAt(t.x, t.eyeY, t.z, 10, 10);
    } else if (this.lastSeen < 5) b.moveCtl.setWanted(t.x, t.y, t.z, 1);
  }
}
export class Blaze extends Mob {
  private heightOffset = f(0.5); private nextHeightChange = 0;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.malusOverride.set(PT.WATER, -1); this.malusOverride.set(PT.LAVA, 8); this.malusOverride.set(PT.FIRE_IN_NEIGHBOR, 0); this.malusOverride.set(PT.FIRE, 0);
  }
  /** Blaze.isOnFire: it burns while it charges its volley */
  showsFire(): boolean { return !!this.data.charged; }
  protected aiStep() {
    // it sinks slowly, crackles and smokes
    if (!this.onGround && this.vy < 0) this.vy *= 0.6;
    if (this.rnd.int(24) === 0) this.world.sound('entity.blaze.burn', this.x + 0.5, this.y + 0.5, this.z + 0.5, 1 + this.rnd.float(), this.rnd.float() * 0.7 + 0.3);
    for (let i = 0; i < 2; i++) this.world.particle('large_smoke', this.x + this.width * (2 * this.rnd.double() - 1) * 0.5, this.y + this.height * this.rnd.double(), this.z + this.width * (2 * this.rnd.double() - 1) * 0.5, 0, 0, 0);
    super.aiStep();
  }
  /** Blaze.customServerAiStep: every five seconds a new height to keep above its target, and it rises towards it */
  protected customServerAiStep() {
    if (--this.nextHeightChange <= 0) { this.nextHeightChange = 100; this.heightOffset = f(triangle(0.5, 6.891)); }
    const t = this.target;
    if (t && t.alive && !t.creative && t.eyeY > this.eyeY + this.heightOffset) this.vy += (f(0.3) - this.vy) * f(0.3);
    super.customServerAiStep();
  }
}

export interface NetherHooks { fireballs: FireballHooks }
export function netherMobs(base: Record<string, MobDef>, slimeDef: MobDef, h: NetherHooks): Record<string, MobDef> {
  const zombie = base.zombie, skeleton = base.skeleton;
  return {
    zombified_piglin: {
      ...zombie, type: 'zombified_piglin', family: undefined, fireImmune: true, zombieGroup: true, width: 0.6, height: 1.95, eye: 1.79, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.78,
      speed: f(0.23), attackDamage: 5, drownsInto: undefined, create: (w, d) => new ZombifiedPiglin(w, d),
      sounds: { ...sounds('zombified_piglin'), step: 'entity.zombie.step' },
      sound: (m, kind) => (kind === 'ambient' && (m as ZombifiedPiglin).angry ? 'entity.zombified_piglin.angry' : `entity.zombified_piglin.${kind}`),
      // Zombie.finalizeSpawn (whether it picks up loot), then ZombifiedPiglin.populateDefaultEquipmentSlots: a golden sword, one
      // time in twenty a golden spear, and no armour; its enchantments
      equip: (m) => { if (m.rnd.float() < 0.55 * m.specialMultiplier()) m.data.pickUpLoot = true; m.hand = m.rnd.int(20) === 0 ? 'golden_spear' : 'golden_sword'; m.enchantEquipment(); zombieAttributes(m, false); },
      onHit: undefined,
      // checkZombifiedPiglinSpawnRules: not on nether wart blocks
      spawnRule: (c) => c.block(0, -1, 0) !== 'nether_wart_block',
      goals: (m) => {
        const z = m as ZombifiedPiglin;
        m.goals.add(4, new ZombieAttackTurtleEggGoal(m, 1.0, 3)); zombieDoorGoal(m);
        m.goals.add(2, new ZombieAttackGoal(m, 1, false)); m.goals.add(7, new WaterAvoidingRandomStrollGoal(m, 1));
        m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
        // the whole crowd around takes up the fight of one that is hurt; the player only while it is angry at them
        m.targets.add(1, new HurtByTargetGoal(m, true)); m.targets.add(2, new PlayerTargetGoal(m, () => z.anger.angryAt(m.world.player)));
        m.targets.add(3, new ResetUniversalAngerTargetGoal(m, true, (o) => (o as ZombifiedPiglin).anger.refreshUniversal(), (o) => o instanceof ZombifiedPiglin));
      },
    },
    magma_cube: {
      ...slimeDef, type: 'magma_cube', fireImmune: true, bright: true, fullBright: true, speed: f(0.2), create: (w, d) => new MagmaCube(w, d),
      sounds: { ambient: '', hurt: 'entity.magma_cube.hurt', death: 'entity.magma_cube.death', step: '' },
      sound: (m, kind) => (kind === 'ambient' ? undefined : `entity.magma_cube.${kind}${(m as Slime).tiny ? '_small' : ''}`),
      // MagmaCube.checkMagmaCubeSpawnRules: anywhere a mob can stand
      spawnRule: () => true,
      goals: (m) => slimeDef.goals(m),
    },
    ghast: {
      type: 'ghast', width: 4, height: 4, eye: 2.6, babyWidth: 4, babyHeight: 4, babyEye: 2.6, maxHealth: 10, speed: 0.7, flyingSpeed: 0.06, monster: true, fireImmune: true, fallImmune: true, ambientInterval: 80,
      followRange: 100, xp: 5, shadow: 1.5, soundVolume: 5, ageable: false, maxCluster: 1, food: '', create: (w, d) => new Ghast(w, d),
      sounds: { ambient: 'entity.ghast.ambient', hurt: 'entity.ghast.hurt', death: 'entity.ghast.death', step: '' },
      // Ghast.checkGhastSpawnRules: one try in twenty
      spawnRule: (c) => c.rnd(20) === 0,
      goals: (m) => {
        m.goals.add(5, new RandomFloatAroundGoal(m)); m.goals.add(7, new GhastLookGoal(m)); m.goals.add(7, new GhastShootFireballGoal(m as Ghast, h.fireballs));
        m.targets.add(1, new PlayerTargetGoal(m, () => Math.abs(m.world.player.y - m.y) <= 4));
      },
    },
    blaze: {
      type: 'blaze', width: 0.6, height: 1.8, eye: 1.8 * 0.85, babyWidth: 0.6, babyHeight: 1.8, babyEye: 1.53, maxHealth: 20, speed: f(0.23), monster: true, fireImmune: true, ambientInterval: 80,
      attackDamage: 6, followRange: 48, xp: 10, shadow: 0.5, bright: true, fullBright: true, waterSensitive: true, ageable: false, food: '', create: (w, d) => new Blaze(w, d),
      sounds: { ambient: 'entity.blaze.ambient', hurt: 'entity.blaze.hurt', death: 'entity.blaze.death', step: '' },
      // Monster.checkAnyLightMonsterSpawnRules: no need for the dark
      spawnRule: () => true,
      goals: (m) => {
        m.goals.add(4, new BlazeAttackGoal(m, h.fireballs)); m.goals.add(5, new MoveTowardsRestrictionGoal(m, 1.0)); m.goals.add(7, new WaterAvoidingRandomStrollGoal(m, 1, 0));
        m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
        m.targets.add(1, new HurtByTargetGoal(m, true)); m.targets.add(2, new PlayerTargetGoal(m));
      },
    },
    wither_skeleton: {
      ...skeleton, freezesInto: undefined, type: 'wither_skeleton', family: 'skeleton', fireImmune: true, immuneTo: ['wither'], width: 0.7, height: 2.4, eye: 2.1, babyWidth: 0.7, babyHeight: 2.4, babyEye: 2.1,
      ridingOffset: 0.875, attackDamage: 4, shadow: 0.5, sounds: sounds('wither_skeleton'),
      // WitherSkeleton.populateDefaultEquipmentSlots: a stone sword (and no armour); then AbstractSkeleton.finalizeSpawn: its
      // enchantments and whether it picks up loot
      equip: (m) => { m.hand = 'stone_sword'; m.enchantEquipment(); if (m.rnd.float() < 0.55 * m.specialMultiplier()) m.data.pickUpLoot = true; },
      // WitherSkeleton.doHurtTarget: ten seconds of wither
      onHit: (m, t) => m.world.giveEffect(t, { id: 'wither', dur: 200, amp: 0 }),
      spawnRule: undefined,
      goals: (m) => { skeleton.goals(m); m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'piglin' || o.def.type === 'piglin_brute', true)); },
    },
  };
}

/** a block a magma cube or a blaze (fire immune) may spawn on: magma blocks too (MagmaBlock.isValidSpawn) */
export function fireImmuneSpawnOn(name: string, flags: number): boolean { return (flags & F.VALID_SPAWN) !== 0 || name === 'magma_block'; }
