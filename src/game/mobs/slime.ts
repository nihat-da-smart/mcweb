// Slime (AbstractCubeMob): hops about in one of three sizes, squishes when it lands, hurts what it touches unless it is
// the smallest, and splits into smaller ones when it dies. Spawns deep in slime chunks and on swamp surfaces at night.
import { Mob, MobDef, MobWorld, SpawnCheck } from './entity';
import { MoveControl } from './nav';
import { Goal, MOVE, LOOK, JUMP, TARGET, NearestMobTargetGoal } from './goals';
import { LegacyRandom } from '../../gen/random';

const f = Math.fround;
export class Slime extends Mob {
  squish = 0; oSquish = 0; targetSquish = 0; private wasOnGround = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.moveCtl = new CubeMoveControl(this); this.data.size ??= 1; }
  get size(): number { return this.data.size ?? 1; }
  /** Slime.setSize: as many points as its size */
  get xpReward(): number { return this.size; }
  /** AbstractCubeMob.setSize: dimensions, health, speed and damage grow with the size */
  setSize(size: number, heal: boolean) { this.data.size = Math.min(Math.max(size, 1), 127); if (heal) this.health = this.maxHealth; }
  /** Slime.readAdditionalSaveData: the size is kept one less than it is */
  readNbt(nbt: any) { if (typeof nbt.Size === 'number') this.setSize(nbt.Size + 1, true); }
  get kindHealth(): number { return this.size * this.size; }
  get width(): number { return (0.52 * this.size) * this.scale; }
  get height(): number { return (0.52 * this.size) * this.scale; }
  get eyeHeight(): number { return (0.325 * this.size) * this.scale; }
  get kindSpeed(): number { return f(f(0.2) + f(f(0.1) * this.size)); }
  get kindDamage(): number { return this.size; }
  get tiny(): boolean { return this.size <= 1; }
  get shadowRadius(): number { return 0.25 * this.size; }
  maxHeadXRot(): number { return 0; }
  soundVolume(): number { return 0.4 * this.size; }
  soundPitch(): number { return ((this.rnd.float() - this.rnd.float()) * 0.2 + 1) * (this.tiny ? 1.4 : 0.8); }
  /** LivingEntity.makeSound and playHurtSound: at its own volume and the voice pitch (the jump has its own pitch) */
  playSound(name: string | undefined, volume = this.soundVolume(), pitch = this.voicePitch()) { super.playSound(name, volume, pitch); }
  /** AbstractCubeMob.jumpFromGround: straight up at the jump power, keeping the way it moves */
  protected jumpFromGround() { this.vy = f(0.42); }
  /** AbstractCubeMob.getJumpDelay, getJumpSound and getSquishSound (MagmaCube has its own) */
  jumpDelay(): number { return this.rnd.int(20) + 10; }
  jumpSound(): string { return this.tiny ? 'entity.slime.jump_small' : 'entity.slime.jump'; }
  protected squishSound(): string { return this.tiny ? 'entity.slime.squish_small' : 'entity.slime.squish'; }
  /** AbstractCubeMob.getParticleType: what flies off where it lands (slime balls) */
  protected landParticle(x: number, y: number, z: number) { this.world.itemCrumb('slime_ball', x, y, z); }
  /** AbstractCubeMob.decreaseSquish */
  protected decreaseSquish() { this.targetSquish *= f(0.6); }
  /** AbstractCubeMob.canDealDamage: the smallest slimes are harmless */
  canDealDamage(): boolean { return !this.tiny; }
  tick() {
    this.oSquish = this.squish;
    this.squish += (this.targetSquish - this.squish) * 0.5;
    super.tick();
    if (this.removed) return;
    if (this.onGround && !this.wasOnGround) {
      // the landing: slime crumbs all round and a squish
      const size = this.width * 2, r = size / 2;
      for (let i = 0; i < size * 16; i++) {
        const dir = this.rnd.float() * Math.PI * 2, d = this.rnd.float() * 0.5 + 0.5;
        this.landParticle(this.x + Math.sin(dir) * r * d, this.y, this.z + Math.cos(dir) * r * d);
      }
      this.playSound(this.squishSound(), this.soundVolume(), ((this.rnd.float() - this.rnd.float()) * 0.2 + 1) / 0.8);
      this.targetSquish = -0.5;
    } else if (!this.onGround && this.wasOnGround) this.targetSquish = 1;
    this.wasOnGround = this.onGround;
    this.decreaseSquish();
    // AbstractCubeMob.playerTouch: a slime that is not tiny hurts the player it touches
    const p = this.world.player;
    if (this.alive && this.canDealDamage() && p.alive && !p.creative) {
      const b = this.box(), pw = p.width / 2;
      if (p.x - pw - 1 < b[3] && p.x + pw + 1 > b[0] && p.y - 0.5 < b[4] && p.y + p.height + 0.5 > b[1] && p.z - pw - 1 < b[5] && p.z + pw + 1 > b[2] && this.inMeleeRange(p) && this.canSee(p.x, p.eyeY, p.z)) {
        if (this.world.hurtPlayer('mob', this.attackDamage(), { by: this, x: this.x, y: this.y, z: this.z })) this.playSound('entity.slime.attack', 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
      }
    }
  }
  protected die() {
    super.die();
    // AbstractCubeMob.remove: two to four of half the size where it was
    if (this.size > 1) {
      const half = this.size >> 1, off = this.width / 2, n = this.splitCount();
      for (let i = 0; i < n; i++) {
        const c = this.world.spawn(this.def.type, this.x + ((i % 2) - 0.5) * off, this.y + 0.5, this.z + (Math.trunc(i / 2) - 0.5) * off, false) as Slime | null;
        if (c) this.setUpSplit(c, half);
      }
    }
  }
  /** AbstractCubeMob.getSplitCount */
  protected splitCount(): number { return 2 + this.rnd.int(3); }
  /** AbstractCubeMob.setUpSplitCube */
  protected setUpSplit(c: Slime, half: number) { c.setSize(half, true); c.setRot(this.rnd.float() * 360); }
}
/** AbstractCubeMob.CubeMobMoveControl: turns towards a heading and hops that way after a random delay (a third of it when angry) */
export class CubeMoveControl extends MoveControl {
  heading = 0; private jumpDelay = 0; private aggressive = false; private wantedSpeed = 0; private move = false;
  constructor(private s: Slime) { super(s); this.heading = s.yRot; }
  setDirection(yRot: number, aggressive: boolean) { this.heading = yRot; this.aggressive = aggressive; }
  setWantedMovement(speed: number) { this.wantedSpeed = speed; this.move = true; }
  tick() {
    const s = this.s;
    s.yRot = this.rotlerpPublic(s.yRot, this.heading, 90); s.yHeadRot = s.yRot; s.yBodyRot = s.yRot;
    if (!this.move) { s.zza = 0; return; }
    this.move = false;
    if (s.onGround) {
      s.setSpeed(f(this.wantedSpeed * s.speedAttr));
      if (this.jumpDelay-- <= 0) {
        this.jumpDelay = s.jumpDelay(); if (this.aggressive) this.jumpDelay = Math.trunc(this.jumpDelay / 3);
        s.jumpNext = true;
        s.playSound(s.jumpSound(), s.soundVolume(), s.soundPitch());
      } else { s.xxa = 0; s.zza = 0; s.setSpeed(0); }
    } else s.setSpeed(f(this.wantedSpeed * s.speedAttr));
  }
}
const ctl = (m: Mob) => m.moveCtl as CubeMoveControl;
export class CubeFloatGoal extends Goal {
  constructor(private m: Mob) { super(); this.flags = JUMP | MOVE; m.nav.canFloat = true; }
  canUse() { return this.m.inWater || this.m.inLava; }
  everyTick() { return true; }
  tick() { if (this.m.rnd.float() < 0.8) this.m.jumpNext = true; ctl(this.m).setWantedMovement(1.2); }
}
class CubeAttackGoal extends Goal {
  private tired = 0;
  constructor(private m: Slime) { super(); this.flags = LOOK; }
  private ok(): boolean { const t = this.m.target; return !!t && t.alive && !t.creative; }
  canUse() { return this.ok(); }
  start() { this.tired = 150; }
  canContinue() { return this.ok() && --this.tired > 0; }
  everyTick() { return true; }
  // (CubeMobAttackGoal.tick: hops at it in earnest when it can deal damage, so a tiny magma cube too)
  tick() { const m = this.m, t = m.target; if (t) m.lookAt(t, 10, 10); ctl(m).setDirection(m.yRot, m.canDealDamage()); }
}
export class CubeRandomDirectionGoal extends Goal {
  private deg = 0; private next = 0;
  constructor(private m: Mob) { super(); this.flags = LOOK; }
  canUse() { const m = this.m; return !m.target && (m.onGround || m.inWater || m.inLava); }
  tick() { const m = this.m; if (--this.next <= 0) { this.next = Math.ceil((40 + m.rnd.int(60)) / 2); this.deg = m.rnd.int(360); } ctl(m).setDirection(this.deg, false); }
}
export class CubeKeepOnJumpingGoal extends Goal {
  constructor(private m: Mob) { super(); this.flags = JUMP | MOVE; }
  canUse() { return !this.m.vehicle; }
  tick() { ctl(this.m).setWantedMovement(1); }
}
/** NearestAttackableTargetGoal(Player, 10, true) with the slime's condition: within four blocks up or down */
class SlimeTargetGoal extends Goal {
  private unseen = 0;
  constructor(private m: Mob) { super(); this.flags = TARGET; }
  private valid(): boolean { const m = this.m, p = m.world.player; return p.alive && !p.creative && Math.abs(p.y - m.y) <= 4 && m.distSq(p.x, p.y, p.z) <= m.followRange * m.followRange; }
  canUse() { const m = this.m, p = m.world.player; return m.rnd.int(5) === 0 && this.valid() && m.canSee(p.x, p.eyeY, p.z); }
  start() { this.m.target = this.m.world.player; this.unseen = 0; }
  canContinue() { const m = this.m, t = m.target; if (!t || !this.valid()) return false; if (m.canSee(t.x, t.eyeY, t.z)) this.unseen = 0; else if (++this.unseen > 30) return false; return true; }
  stop() { this.m.target = null; }
}

/** WorldgenRandom.seedSlimeChunk(x, z, seed, 987234911).nextInt(10) == 0 */
export function slimeChunk(cx: number, cz: number, seed: bigint): boolean {
  const a = BigInt(Math.imul(Math.imul(cx, cx), 4987142)), b = BigInt(Math.imul(cx, 5947611)), c = BigInt(Math.imul(cz, cz)) * 4392871n, d = BigInt(Math.imul(cz, 389711));
  return new LegacyRandom(BigInt.asIntN(64, (seed + a + b + c + d) ^ 987234911n)).nextIntB(10) === 0;
}
export interface SlimeHooks { seed(): bigint; surfaceChance(): number; surfaceBiomes: Set<string>; }
export function slime(h: SlimeHooks): MobDef {
  return {
    type: 'slime', width: 0.52, height: 0.52, eye: 0.325, babyWidth: 0.52, babyHeight: 0.52, babyEye: 0.325, maxHealth: 1, speed: 0.3, monster: true, attackDamage: 1, shadow: 0.25, food: '',
    xp: 1, create: (w, d) => new Slime(w, d),
    sounds: { ambient: '', hurt: 'entity.slime.hurt', death: 'entity.slime.death', step: '' },
    sound: (m, kind) => (kind === 'ambient' ? undefined : `entity.slime.${kind}${(m as Slime).tiny ? '_small' : ''}`),
    // AbstractCubeMob.setSpawnSize: 1, 2 or 4, a step bigger now and then where the regional difficulty is high
    equip: (m) => { const s = m as Slime; let k = m.rnd.int(3); if (k < 2 && m.rnd.float() < 0.5 * m.specialMultiplier()) k++; s.setSize(1 << k, true); },
    // Slime.checkSlimeSpawnRules
    spawnRule: (c: SpawnCheck) => {
      const valid = () => c.monsterGround();
      if (h.surfaceBiomes.has(c.biome) && c.y > 50 && c.y < 70 && Math.random() < h.surfaceChance() && c.rawLight() <= c.rnd(8)) return valid();
      return c.rnd(10) === 0 && slimeChunk(c.x >> 4, c.z >> 4, h.seed()) && c.y < 40 && valid();
    },
    goals: (m) => {
      const s = m as Slime;
      m.goals.add(1, new CubeFloatGoal(m)); m.goals.add(2, new CubeAttackGoal(s)); m.goals.add(4, new CubeRandomDirectionGoal(m)); m.goals.add(5, new CubeKeepOnJumpingGoal(m));
      m.targets.add(1, new SlimeTargetGoal(m));
      // iron golems in sight (Slime and MagmaCube.addTargetingGoals)
      m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true));
    },
  };
}
