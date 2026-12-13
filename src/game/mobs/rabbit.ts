// Rabbit: it gets about in hops (RabbitJumpControl, RabbitMoveControl, customServerAiStep), flees players, wolves and
// monsters, raids carrot farms, and comes in the colours of its biome.
import { Mob, MobDef, MobWorld, SpawnCheck, Target } from './entity';
import { MoveControl } from './nav';
import { FloatGoal, PanicGoal, BreedGoal, TemptGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, AvoidEntityGoal, MoveToBlockGoal, ClimbOnTopOfPowderSnowGoal, MeleeAttackGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal } from './goals';

const f = Math.fround, RAD = 180 / Math.PI;
export const RABBIT_VARIANTS = ['brown', 'white', 'black', 'white_splotched', 'gold', 'salt'];
const WHITE = new Set(['snowy_plains', 'ice_spikes', 'frozen_ocean', 'snowy_taiga', 'frozen_river', 'snowy_beach', 'frozen_peaks', 'jagged_peaks', 'snowy_slopes', 'grove']);

export class Rabbit extends Mob {
  jumpTicks = 0; jumpDuration = 0; private wasOnGround = false; private jumpDelay = 0; private canJump = false;
  /** client: ticks until the idle head tilt (Rabbit.idleAnimationTimeout) */
  private idleTimeout: number;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new RabbitMoveControl(this);
    this.idleTimeout = this.rnd.int(40) + 180;
    this.setSpeedModifier(0);
  }
  get evil(): boolean { return this.data.variant === 'evil'; }
  /** Rabbit.setVariant for the killer bunny: eight points of armour and five more of attack */
  get kindArmor(): number { return this.evil ? 8 : super.kindArmor; }
  get kindDamage(): number { return super.kindDamage + (this.evil ? 5 : 0); }
  /** Rabbit.setVariant: the killer bunny is named so, unless it has a name of its own */
  /** LivingEntity.playAttackSound (Rabbit's: the killer bunny's) with Mob.doHurtTarget */
  attackTarget(t: Target): boolean { const r = super.attackTarget(t); if (r && this.evil) this.playSound('entity.rabbit.attack', 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 1); return r; }
  /** Rabbit.setSpeedModifier: the navigation and the wanted move both take the speed */
  setSpeedModifier(speed: number) {
    this.nav.speedModifier = speed;
    const w = this.moveCtl.wanted(); this.moveCtl.setWanted(w[0], w[1], w[2], speed);
  }
  /** Rabbit.setJumping: every hop is heard */
  setJumping(j: boolean) { this.jumping = j; if (j) this.playSound('entity.rabbit.jump', this.def.soundVolume ?? 1, ((this.rnd.float() - this.rnd.float()) * 0.2 + 1) * 0.8); }
  startJumping() { this.setJumping(true); this.jumpDuration = 15; this.jumpTicks = 0; }
  /** RabbitJumpControl.tick: a wanted jump starts a hop; it does not let go of the jump by itself */
  protected jumpControlTick() { if (this.jumpNext) { this.startJumping(); this.jumpNext = false; } }
  /** Rabbit.getJumpPower: a low hop when strolling, a higher one when hurrying, the highest up a step */
  protected jumpMultiplier(): number {
    let p = 0.3;
    if (this.moveCtl.speedModifier() <= 0.6) p = 0.2;
    const path = this.nav.path;
    if (path && !path.isDone() && path.nextEntityPos(this.width)[1] > this.y + 0.5) p = 0.5;
    if (this.horizontalCollision || (this.jumping && this.moveCtl.wanted()[1] > this.y + 0.5)) p = 0.5;
    return f(f(p) / f(0.42));
  }
  protected jumpFromGround() {
    super.jumpFromGround();
    // Rabbit.jumpFromGround: from a standstill it pushes itself forwards
    if (this.moveCtl.speedModifier() > 0 && this.vx * this.vx + this.vz * this.vz < 0.01) this.moveRelative(0.1, 0, this.baby ? 0.5 : 1.5, 1);
    this.jumpDuration = 15; this.jumpTicks = 0;
  }
  private facePoint(x: number, z: number) { this.yRot = f(Math.atan2(z - this.z, x - this.x) * RAD) - 90; }
  /** Rabbit.customServerAiStep: after landing it waits a little, then hops on towards where it wants to go */
  protected customServerAiStep() {
    if (this.jumpDelay > 0) this.jumpDelay--;
    if ((this.data.carrots ?? 0) > 0) this.data.carrots = Math.max(0, this.data.carrots - this.rnd.int(3));
    if (this.onGround) {
      if (!this.wasOnGround) { this.setJumping(false); this.jumpDelay = this.moveCtl.speedModifier() < 2.2 ? 10 : 3; this.canJump = false; }
      if (!this.jumpNext) {
        if (this.moveCtl.hasWanted() && this.jumpDelay === 0) {
          const path = this.nav.path; let p = this.moveCtl.wanted();
          if (path && !path.isDone()) p = path.nextEntityPos(this.width);
          this.facePoint(p[0], p[2]);
          this.startJumping();
        }
      } else if (!this.canJump) this.canJump = true;
    }
    this.wasOnGround = this.onGround;
  }
  protected aiStep() {
    super.aiStep();
    if (this.jumpTicks !== this.jumpDuration) this.jumpTicks++;
    else if (this.jumpDuration !== 0) { this.jumpTicks = 0; this.jumpDuration = 0; this.setJumping(false); }
  }
  tick() {
    // (Rabbit.setVariant: the killer bunny is named so, unless it has a name of its own)
    if (this.evil && this.data.customName === undefined && !this.data.killerNamed && this.world.tr) { this.data.customName = this.world.tr('entity.minecraft.killer_bunny'); this.data.killerNamed = true; }
    super.tick();
    // Rabbit.setupAnimationStates (client): the idle head tilt now and then, the hop while hopping
    const d = this.data;
    if (this.idleTimeout <= 0) { this.idleTimeout = this.rnd.int(40) + 180; d.tilt = this.tickCount; }
    else if (this.jumpTicks > 0) { if (d.hop === undefined) d.hop = this.tickCount; d.tilt = undefined; }
    else { this.idleTimeout--; d.hop = undefined; }
  }
}
/** Rabbit.RabbitMoveControl: on the ground between hops it stands still; in the air it moves at the speed of its hop */
class RabbitMoveControl extends MoveControl {
  private nextJumpSpeed = 0;
  constructor(private r: Rabbit) { super(r); }
  tick() {
    const r = this.r;
    if (r.onGround && !r.jumping && !r.jumpNext) r.setSpeedModifier(0);
    else if (this.hasWanted() || this.op === 3) r.setSpeedModifier(this.nextJumpSpeed);
    super.tick();
  }
  setWanted(x: number, y: number, z: number, speed: number) {
    if (this.r.inWater) speed = 1.5;
    super.setWanted(x, y, z, speed);
    if (speed > 0) this.nextJumpSpeed = speed;
  }
}
/** Rabbit.RabbitPanicGoal: it keeps the panic speed for its hops */
class RabbitPanicGoal extends PanicGoal {
  constructor(private r: Rabbit, private sp: number) { super(r, sp); }
  tick() { super.tick(); this.r.setSpeedModifier(this.sp); }
}
/** Rabbit.RaidGardenGoal: a rabbit that has not eaten lately goes for a ripe carrot and nibbles it down a stage */
class RaidGardenGoal extends MoveToBlockGoal {
  private wantsToRaid = false; private canRaid = false;
  constructor(private r: Rabbit) { super(r, 0.7, 16); }
  canUse() {
    if (this.nextStart <= 0) {
      if (!this.r.world.mobGriefing()) return false;
      this.canRaid = false; this.wantsToRaid = (this.r.data.carrots ?? 0) <= 0;
    }
    return super.canUse();
  }
  canContinue() { return this.canRaid && super.canContinue(); }
  tick() {
    super.tick();
    const r = this.r, p = this.pos;
    r.lookCtl.setLookAt(p[0] + 0.5, p[1] + 1, p[2] + 0.5, 10, r.maxHeadXRot());
    if (this.isReached()) {
      const w = r.world, s = w.getState(p[0], p[1] + 1, p[2]);
      if (this.canRaid && w.blocks.name(s) === 'carrots') {
        const age = +(w.blocks.get(s, 'age') ?? 0);
        // (the youngest carrot goes: Level.setBlock to air, then destroyBlock finds nothing left to drop)
        if (age === 0) w.setBlock(p[0], p[1] + 1, p[2], 0);
        else { w.setBlock(p[0], p[1] + 1, p[2], w.blocks.with(s, 'age', String(age - 1))); w.gameEvent?.('block_change', p[0] + 0.5, p[1] + 1.5, p[2] + 0.5, r); w.breakEffect(p[0], p[1] + 1, p[2], s, !!r.data.silent); }
        r.data.carrots = 40;
      }
      this.canRaid = false; this.nextStart = 10;
    }
  }
  protected valid(x: number, y: number, z: number): boolean {
    const w = this.r.world;
    if (w.blocks.name(w.getState(x, y, z)) === 'farmland' && this.wantsToRaid && !this.canRaid) {
      const s = w.getState(x, y + 1, z);
      if (w.blocks.name(s) === 'carrots' && w.blocks.get(s, 'age') === '7') { this.canRaid = true; return true; }
    }
    return false;
  }
}
/** Rabbit.getRandomRabbitVariant: white in the snow, gold in the desert, else brown, salt and pepper or black */
function variantFor(m: Mob, biome: string): string {
  const r = m.rnd.int(100);
  if (WHITE.has(biome)) return r < 80 ? 'white' : 'white_splotched';
  if (biome === 'desert') return 'gold';
  return r < 50 ? 'brown' : r < 90 ? 'salt' : 'black';
}
/** the killer bunny's MeleeAttackGoal(1.4, true) */
class KillerBunnyAttackGoal extends MeleeAttackGoal {
  constructor(private r: Rabbit) { super(r, 1.4, true); }
  canUse() { return this.r.evil && super.canUse(); }
  canContinue() { return this.r.evil && super.canContinue(); }
}
export function rabbit(): MobDef {
  return {
    type: 'rabbit', width: 0.49, height: 0.6, eye: 0.59, babyWidth: 0.24, babyHeight: 0.4, babyEye: 0.39, maxHealth: 3, speed: 0.3, attackDamage: 3, shadow: 0.3, food: 'rabbit_food',
    sounds: { ambient: 'entity.rabbit.ambient', hurt: 'entity.rabbit.hurt', death: 'entity.rabbit.death', step: '' },
    create: (w, d) => new Rabbit(w, d),
    // Rabbit.checkRabbitSpawnRules
    spawnRule: (c: SpawnCheck) => c.tag(0, -1, 0, 'rabbits_spawnable_on') && c.light(0, 0, 0) > 8,
    // Rabbit.finalizeSpawn: a group shares the look of the first
    finalize: (m, biome, group) => { const v = group?.rabbit ?? variantFor(m, biome); if (group) group.rabbit = v; m.data.variant = v; },
    // Rabbit.getBreedOffspring: one in twenty takes the look of the place, the rest one of the parents'
    breed: (child, parent, partner, biome) => { child.data.variant = parent.rnd.int(20) === 0 ? variantFor(parent, biome) : parent.rnd.int(2) === 0 ? partner.data.variant : parent.data.variant; },
    goals: (m) => {
      const r = m as Rabbit;
      m.goals.add(1, new FloatGoal(m)); m.goals.add(1, new ClimbOnTopOfPowderSnowGoal(m)); m.goals.add(1, new RabbitPanicGoal(r, 2.2)); m.goals.add(2, new BreedGoal(m, 0.8)); m.goals.add(3, new TemptGoal(m, 1.0, 'rabbit_food'));
      // (RabbitAvoidEntityGoal: the killer bunny avoids nothing)
      m.goals.add(4, new AvoidEntityGoal(m, { player: () => !r.evil }, 8, 2.2, 2.2)); m.goals.add(4, new AvoidEntityGoal(m, { mob: (o) => !r.evil && o.def.type === 'wolf' }, 10, 2.2, 2.2));
      m.goals.add(4, new AvoidEntityGoal(m, { mob: (o) => !r.evil && !!o.def.monster }, 4, 2.2, 2.2));
      // Rabbit.setVariant: the killer bunny bites, rallies its kind when hurt, and goes for players and wolves (the goals are
      // there for any rabbit and work only for that one, whose variant may come after it is made)
      m.goals.add(4, new KillerBunnyAttackGoal(r));
      m.targets.add(1, new HurtByTargetGoal(m, true, () => r.evil)); m.targets.add(2, new PlayerTargetGoal(m, () => r.evil)); m.targets.add(2, new NearestMobTargetGoal(m, (o) => o.def.type === 'wolf', true, 10, () => r.evil));
      m.goals.add(5, new RaidGardenGoal(r)); m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 0.6)); m.goals.add(11, new LookAtPlayerGoal(m, 10));
    },
  };
}
