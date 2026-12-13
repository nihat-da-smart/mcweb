// Pigs and striders: the mobs a player rides on a saddle and steers with food on a stick (ItemSteerable, ItemBasedSteering),
// and the strider's own life on lava (Strider): walking on it, finding its way back to it, shivering when away from it.
import type { Mod } from '../attributes';
import { Mob, type MobDef, type MobWorld } from './entity';
import { PT } from './path';
import { F } from '../../shared/stateinfo';
import { PanicGoal, BreedGoal, TemptGoal, FollowParentGoal, RandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, MoveToBlockGoal, LookAtMobGoal } from './goals';
import type { ItemStack } from '../items';
import { sinT } from '../../gen/num';

const f = Math.fround;

/**
 * ItemBasedSteering (26.4): a boost from the stick lasts 140 to 700 ticks, rising and falling like half a sine wave (Mth.sin);
 * it is kept with the mob's data and saved with it (item_based_steering: boosting, boost_time, boost_time_total)
 */
export class Steering {
  constructor(private data: () => Record<string, any>) {}
  private get st(): { boosting: boolean; boost_time: number; boost_time_total: number } {
    const d = this.data(); let s = d.item_based_steering;
    if (!s || typeof s !== 'object') s = d.item_based_steering = { boosting: false, boost_time: 0, boost_time_total: 0 };
    return s;
  }
  get boosting(): boolean { return !!this.st.boosting; }
  boost(nextInt: (n: number) => number): boolean {
    const s = this.st; if (s.boosting) return false;
    s.boosting = true; s.boost_time = 0; s.boost_time_total = nextInt(561) + 140; return true;
  }
  tick() { const s = this.st; if (s.boosting && s.boost_time++ > s.boost_time_total) { s.boosting = false; s.boost_time_total = 0; } }
  factor(): number { const s = this.st; return s.boosting ? f(1 + f(f(1.15) * sinT(f(f(s.boost_time / s.boost_time_total) * f(Math.PI))))) : 1; }
}

/** a mob a player rides on a saddle and steers with what it loves on a stick */
export abstract class SteerableMob extends Mob {
  /** a player sits on it (Entity.isVehicle) */
  ridden = false;
  readonly steering = new Steering(() => this.data);
  /** the stick that steers it */
  abstract get stick(): string;
  /** the share of its speed a rider gets (getRiddenSpeed) */
  protected abstract riddenScale(): number;
  /** the height of the seat above its feet (the passenger attachment, less nothing: the rider's own offset comes off later) */
  protected abstract seatHeight(): number;
  get isVehicle(): boolean { return this.ridden; }
  get saddled(): boolean { return !!this.data.saddle; }
  /** getControllingPassenger: the player on its saddle holding the stick in either hand */
  get controlled(): boolean { const p = this.world.player; return this.ridden && this.saddled && (p.held === this.stick || p.offhand === this.stick); }
  boost(): boolean { return this.steering.boost((n) => this.rnd.int(n)); }
  /** Entity.getPassengerRidingPosition: the seat */
  seat(): [number, number, number] { return [0, this.seatHeight(), 0]; }
  /** Mob.canUseSlot(SADDLE): a grown one that lives */
  canSaddle(): boolean { return this.alive && !this.baby && !this.saddled; }
  /** the saddle goes on (Equippable.equipOnInteract), with the sound of the kind */
  putSaddle(s: ItemStack) { this.data.saddle = { ...s, count: 1 }; this.data.persistent = true; this.playSound(`entity.${this.def.type}.saddle`, 1, 1); }
  /** LivingEntity.travelRidden: it turns to where the rider looks and goes straight on at its ridden speed */
  protected travel() {
    if (!this.controlled || this.vehicle || !this.alive) { super.travel(); return; }
    const p = this.world.player;
    this.yRot = p.yaw % 360; this.xRot = Math.min(Math.max((p.pitch * 0.5) % 360, -90), 90);
    this.yRotO = this.yBodyRot = this.yHeadRot = this.yRot;
    this.steering.tick();
    this.speed = f(f(this.speedAttr * this.riddenScale()) * this.steering.factor()); this.xxa = 0; this.yya = 0; this.zza = 1;
    super.travel();
  }
  /** the saddle drops with the rest (a guaranteed drop) */
  protected die() {
    if (this.data.saddle) { this.world.spawnItem(this.x, this.y, this.z, this.data.saddle); this.data.saddle = undefined; }
    super.die();
  }
}

export class Pig extends SteerableMob {
  get stick(): string { return 'carrot_on_a_stick'; }
  /** Pig.getRiddenSpeed: nine fortieths of its speed */
  protected riddenScale(): number { return f(0.225); }
  /** EntityType.PIG.passengerAttachments */
  protected seatHeight(): number { return f(0.86875); }
}

/** Strider.StriderGoToLavaGoal: back to lava within eight blocks (two up and down) when out of it */
class GoToLavaGoal extends MoveToBlockGoal {
  constructor(private s: Strider, speed: number) { super(s, speed, 8, 2); }
  canUse() { return !this.s.inLava && super.canUse(); }
  canContinue() { return !this.s.inLava && this.valid(this.pos[0], this.pos[1], this.pos[2]); }
  protected target(): [number, number, number] { return [this.pos[0], this.pos[1], this.pos[2]]; }
  protected recalcEvery(): number { return 20; }
  /** lava with room above it to walk */
  protected valid(x: number, y: number, z: number): boolean {
    const w = this.s.world;
    return w.blocks.name(w.getState(x, y, z)) === 'lava' && !(w.info.flags[w.getState(x, y + 1, z)] & F.FULL_COLLISION);
  }
}
export class Strider extends SteerableMob {
  // (set by its goals, made in the constructor of Mob: declared so the field does not reset it)
  declare temptGoal: TemptGoal | null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.malusOverride.set(PT.WATER, -1); this.malusOverride.set(PT.LAVA, 0); this.malusOverride.set(PT.FIRE_IN_NEIGHBOR, 0); this.malusOverride.set(PT.FIRE, 0);
    // StriderPathNavigation: lava is somewhere to stand
    this.nav.lavaStable = true;
  }
  get stick(): string { return 'warped_fungus_on_a_stick'; }
  /** Strider.getRiddenSpeed: a little over half its speed, a third when it shivers */
  protected riddenScale(): number { return this.cold ? f(0.35) : f(0.55); }
  /** the passenger attachment at its height, bobbing with its stride */
  protected seatHeight(): number { const sp = Math.min(0.25, this.walkSpeed); return this.height + f(0.12) * Math.cos(this.walkPos * 1.5) * 2 * sp; }
  /** isSuffocating: away from lava it is cold, slower by a third, grey and shaking */
  get cold(): boolean { return !!this.data.cold; }
  speedMods(): Mod[] { return this.cold ? [{ amount: -0.34, operation: 'add_multiplied_base' }] : []; }
  /** Strider.canStandOnFluid: lava */
  standsOnLava(): boolean { return true; }
  /** Strider.getWalkTargetValue: lava is best; on land nothing will do while it stands in lava */
  walkTargetValue(x: number, y: number, z: number): number {
    const w = this.world;
    if ((w.info.fluid[w.getState(x, y, z)] & 3) === 2) return 10;
    return this.inLava ? -Infinity : 0;
  }
  tick() {
    // Strider.tick: happy now and then while tempted, scared while it panics
    if (this.temptGoal?.running && this.rnd.int(140) === 0) this.playSound('entity.strider.happy');
    else if (this.isPanicking() && this.rnd.int(60) === 0) this.playSound('entity.strider.retreat');
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    const warm = (y: number) => w.blockTag(w.getState(bx, y, bz), 'strider_warm_blocks');
    this.data.cold = !(warm(by) || warm(Math.floor(this.y - 0.2)) || this.lavaHeight > 0) || undefined;
    super.tick();
    this.floatStrider();
  }
  /** Strider.floatStrider: on top of a lava surface it stands; under it, it rises */
  private floatStrider() {
    if (!this.inLava) return;
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (this.y > by + 0.5 - 1.0e-5 && (w.info.fluid[w.getState(bx, by + 1, bz)] & 3) !== 2) this.onGround = true;
    else { this.vx *= 0.5; this.vy = this.vy * 0.5 + 0.05; this.vz *= 0.5; }
  }
  /** Strider.checkFallDamage: lava breaks a fall */
  protected land(dist: number) { if (this.inLava) return; super.land(dist); }
  /** Strider.playStepSound: its own steps, on lava or off it, at full volume; Strider.nextStep: a stride every 0.6 of a block */
  protected playStepSound() { this.playSound(this.inLava ? 'entity.strider.step_lava' : 'entity.strider.step', 1, 1); }
  protected nextStepAt(dist: number): number { return dist + f(0.6); }
  /** Strider.isOnFire: it never looks alight */
  showsFire(): boolean { return false; }
}

export function steerableMobs(): Record<string, MobDef> {
  return {
    strider: {
      type: 'strider', width: 0.9, height: 1.7, eye: 1.7 * 0.85, babyWidth: 0.45, babyHeight: 0.85, babyEye: 0.4375, maxHealth: 20, speed: f(0.175), shadow: 0.5,
      fireImmune: true, waterSensitive: true, placement: 'lava', food: 'strider_food', babyChance: 0.5, create: (w, d) => new Strider(w, d),
      sounds: { ambient: 'entity.strider.ambient', hurt: 'entity.strider.hurt', death: 'entity.strider.death', step: 'entity.strider.step' },
      // Strider.getAmbientSound: quiet while it panics or is tempted
      sound: (m, kind) => (kind === 'ambient' ? (m.isPanicking() || (m as Strider).temptGoal?.running ? undefined : 'entity.strider.ambient') : `entity.strider.${kind}`),
      // Strider.finalizeSpawn: a grown one may carry a zombified piglin with a warped fungus on a stick (one in thirty, and it
      // is saddled for it) or else a young strider (one in ten)
      equip: (m) => {
        if (m.baby) return;
        if (m.rnd.int(30) === 0) {
          const z = m.world.spawn('zombified_piglin', m.x, m.y, m.z, m.rnd.float() < 0.05, 'jockey');
          if (z) { z.setRot(m.yRot); m.world.ride?.(z, m); z.hand = 'warped_fungus_on_a_stick'; z.data.handStack = undefined; m.data.saddle = { id: 'saddle', count: 1 }; }
        } else if (m.rnd.int(10) === 0) {
          const b = m.world.spawn('strider', m.x, m.y, m.z, true, 'jockey');
          if (b) { b.setRot(m.yRot); m.world.ride?.(b, m); }
        }
      },
      // Strider.checkStriderSpawnRules: up through the lava to air
      spawnRule: (c) => { let dy = 1; while (c.fluid(0, dy, 0) === 2) dy++; return c.block(0, dy, 0) === 'air' || c.block(0, dy, 0) === 'cave_air' || c.block(0, dy, 0) === 'void_air'; },
      goals: (m) => {
        const s = m as Strider;
        m.goals.add(1, new PanicGoal(m, 1.65)); m.goals.add(2, new BreedGoal(m, 1.0));
        s.temptGoal = new TemptGoal(m, 1.4, 'strider_tempt_items'); m.goals.add(3, s.temptGoal);
        m.goals.add(4, new GoToLavaGoal(s, 1.0)); m.goals.add(5, new FollowParentGoal(m, 1.0)); m.goals.add(7, new RandomStrollGoal(m, 1.0, 60));
        m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m)); m.goals.add(9, new LookAtMobGoal(m, (o) => o.def.type === 'strider', 8));
      },
    },
  };
}
