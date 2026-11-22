// Wolf (with TamableAnimal and NeutralMob): packs in the colours of their biome hunting sheep, rabbits, foxes and
// skeletons; tamed with bones, they sit, follow their owner (teleporting when left behind), defend it, beg for food,
// shake off water, wear a collar and grow angry at whoever hurts them.
import { Mob, MobDef, MobWorld, HurtSource, SpawnCheck, Target } from './entity';
import {
  Goal, LOOK, FloatGoal, AvoidEntityGoal, PanicGoal, BreedGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, LeapAtTargetGoal, MeleeAttackGoal,
  HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, SitWhenOrderedToGoal, FollowOwnerGoal, OwnerTargetGoal,
} from './goals';

const f = Math.fround;
/** the sound sets of WolfSoundVariants: the prefix of their sound events */
export const WOLF_SOUNDS = ['wolf', 'wolf_puglin', 'wolf_sad', 'wolf_angry', 'wolf_grumpy', 'wolf_big', 'wolf_cute'];
/** WolfVariant spawn conditions (priority 1), pale everywhere else */
const BIOME_VARIANT: [string, string][] = [
  ['snowy_taiga', 'ashen'], ['old_growth_pine_taiga', 'black'], ['old_growth_spruce_taiga', 'chestnut'], ['#is_jungle', 'rusty'], ['grove', 'snowy'],
  ['#is_savanna', 'spotted'], ['#is_badlands', 'striped'], ['forest', 'woods'],
];
// DamageTypeTags.PANIC_ENVIRONMENTAL_CAUSES
const ENV_PANIC = new Set(['cactus', 'freeze', 'hot_floor', 'in_fire', 'lava', 'lightning_bolt', 'on_fire']);

export class Wolf extends Mob {
  interestedAngle = 0; interestedAngleO = 0; isWet = false; isShaking = false; shakeAnim = 0; shakeAnimO = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.malusOverride.set(5, -1); this.malusOverride.set(6, -1); }
  get tame(): boolean { return !!this.data.tame; }
  get sittingPose(): boolean { return !!this.data.pose; }
  /** NeutralMob.isAngry: the anger timer has not run out */
  get angry(): boolean { return (this.data.angerEnd ?? -1) > this.world.gameTime(); }
  get maxHealth(): number { return this.tame ? 40 : 8; }
  maxHeadXRot(): number { return this.sittingPose ? 20 : super.maxHeadXRot(); }
  private sounds(): string { return this.baby ? 'baby_wolf' : WOLF_SOUNDS[this.data.sound ?? 0] ?? 'wolf'; }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    const s = this.sounds();
    if (kind !== 'ambient') return `entity.${s}.${kind}`;
    // Wolf.getAmbientSound: growls when angry; one time in three it pants (whines when tame and hurt)
    if (this.angry) return `entity.${s}.growl`;
    if (this.rnd.int(3) === 0) return this.tame && this.health < 20 ? `entity.${s}.whine` : `entity.${s}.pant`;
    return `entity.${s}.ambient`;
  }
  /** Wolf.getTailAngle: up when angry, lower the more a tame wolf is hurt */
  tailAngle(): number {
    if (this.angry) return 1.5393804;
    if (this.tame) { const m = this.maxHealth; return (0.55 - ((m - this.health) / m) * 0.4) * Math.PI; }
    return Math.PI / 5;
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { this.data.sitting = false; return super.hurt(type, amount, src); }
  tick() {
    super.tick();
    if (!this.alive) return;
    this.interestedAngleO = this.interestedAngle;
    this.interestedAngle = f(this.interestedAngle + ((this.data.interested ? 1 : 0) - this.interestedAngle) * 0.4);
    if (this.inWater || this.world.inRain(this.x, this.y, this.z, this.y + this.height)) {
      this.isWet = true;
      if (this.isShaking) this.cancelShake();
    } else if ((this.isWet || this.isShaking) && this.isShaking) {
      if (this.shakeAnim === 0) this.playSound('entity.wolf.shake', 0.4, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
      this.shakeAnimO = this.shakeAnim; this.shakeAnim = f(this.shakeAnim + 0.05);
      if (this.shakeAnimO >= 2) { this.isWet = false; this.isShaking = false; this.shakeAnimO = 0; this.shakeAnim = 0; }
      if (this.shakeAnim > 0.4) {
        const n = Math.trunc(Math.sin((this.shakeAnim - 0.4) * Math.PI) * 7);
        for (let i = 0; i < n; i++) this.world.particle('splash', this.x + (this.rnd.float() * 2 - 1) * this.width * 0.5, this.y + 0.8, this.z + (this.rnd.float() * 2 - 1) * this.width * 0.5, this.vx, this.vy, this.vz);
      }
    }
  }
  private cancelShake() { this.isShaking = false; this.shakeAnim = 0; this.shakeAnimO = 0; }
  protected aiStep() {
    super.aiStep();
    // a wet wolf standing on the ground shakes itself dry
    if (this.isWet && !this.isShaking && this.nav.isDone() && this.onGround) { this.isShaking = true; this.shakeAnim = 0; this.shakeAnimO = 0; }
    this.updateAnger();
  }
  /** NeutralMob.updatePersistentAnger: a target keeps the anger going for 20 to 39 seconds; when it runs out the wolf calms down */
  private updateAnger() {
    const t = this.target, d = this.data;
    if (t && !t.alive && d.angerAt === 'mob') { this.calmDown(); return; }
    if (t) { d.angerAt = t.isPlayer ? 'player' : 'mob'; d.angerEnd = this.world.gameTime() + (20 + this.rnd.int(20)) * 20; }
    if (d.angerAt && !this.angry && (!t || !t.isPlayer)) this.calmDown();
  }
  private calmDown() { const d = this.data; d.angerAt = undefined; d.angerEnd = -1; this.target = null; this.lastHurtByMob = null; }
  /** Wolf.isAngryAt: the player that made it angry */
  angryAtPlayer(): boolean { return this.angry && this.data.angerAt === 'player'; }
  /** Wolf.wantsToAttack: not creepers, not tame animals, not wolves of the same owner */
  wantsToAttack(t: Target): boolean {
    if (t.isPlayer) return false;
    const m = t as Mob;
    if (m.def.type === 'creeper' || m.def.type === 'ghast') return false;
    if (m.def.type === 'wolf') return !m.data.tame;
    return !m.data.tame;
  }
  /** Wolf.mobInteract: tame wolves eat to heal, take collar dyes, sit or stand; a bone tames a wild one one time in three */
  interactWith(item: string | null): 'used' | 'kept' | null {
    const w = this.world;
    if (this.tame) {
      if (item && w.inTag(item, 'wolf_food') && this.health < this.maxHealth) {
        const food = w.itemData.get(item, 'food'); this.health = Math.min(this.maxHealth, this.health + (food ? 2 * (food.nutrition ?? 0) : 2));
        this.playSound('entity.generic.eat', 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 1); return 'used';
      }
      const dye = item?.endsWith('_dye') ? item.slice(0, -4) : null;
      if (dye) { if (dye !== (this.data.collar ?? 'red')) { this.data.collar = dye; return 'used'; } return null; }
      // Animal.mobInteract (breeding food) comes first
      if (item && w.inTag(item, 'wolf_food') && this.age === 0 && this.inLove <= 0) return null;
      this.data.sitting = !this.data.sitting; this.jumping = false; this.nav.stop(); this.target = null;
      return 'kept';
    }
    if (item === 'bone' && !this.angry) {
      if (this.rnd.int(3) === 0) {
        this.data.tame = true; this.health = 40; this.nav.stop(); this.target = null; this.data.sitting = true;
        this.tamingParticles(true);
      } else this.tamingParticles(false);
      return 'used';
    }
    return null;
  }
  /** TamableAnimal.spawnTamingParticles: hearts when it worked, smoke when not */
  private tamingParticles(ok: boolean) {
    for (let i = 0; i < 7; i++) this.world.particle(ok ? 'heart' : 'smoke', this.x + (2 * this.rnd.double() - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (2 * this.rnd.double() - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
  }
  /** Wolf.getWetShade: a wet wolf is darker, drying as it shakes */
  wetShade(partial: number): number { return !this.isWet ? 1 : Math.min(0.75 + (this.shakeAnimO + (this.shakeAnim - this.shakeAnimO) * partial) / 2 * 0.25, 1); }
}
/** BegGoal: a wolf looks up at a player within eight blocks holding its food (or a bone, when tame) and tilts its head */
class BegGoal extends Goal {
  private lookTime = 0;
  constructor(private wolf: Wolf, private dist: number) { super(); this.flags = LOOK; }
  private interesting(): boolean { const p = this.wolf.world.player, w = this.wolf.world; return [p.held, p.offhand].some((i) => !!i && ((this.wolf.tame && i === 'bone') || w.inTag(i, 'wolf_food'))); }
  canUse() { const p = this.wolf.world.player, m = this.wolf; return p.alive && m.distSq(p.x, p.y, p.z) <= this.dist * this.dist && this.interesting(); }
  canContinue() { const p = this.wolf.world.player, m = this.wolf; return p.alive && m.distSq(p.x, p.y, p.z) <= this.dist * this.dist && this.lookTime > 0 && this.interesting(); }
  start() { this.wolf.data.interested = true; this.lookTime = this.delay(40 + this.wolf.rnd.int(40)); }
  stop() { this.wolf.data.interested = false; }
  tick() { const p = this.wolf.world.player; this.wolf.lookCtl.setLookAt(p.x, p.eyeY, p.z, 10, this.wolf.maxHeadXRot()); this.lookTime--; }
}
/** TamableAnimalPanicGoal: a tame wolf only panics from the environment (fire, cactus); a wild one never */
/** Wolf.WolfAvoidEntityGoal: a wild wolf keeps away from llamas within 24 blocks, the more likely the stronger the llama */
class WolfAvoidLlamaGoal extends AvoidEntityGoal {
  constructor(private w: Wolf) { super(w, { mob: (o) => o.def.type === 'llama' }, 24, 1.5, 1.5); }
  canUse() { return super.canUse() && !this.w.tame && ((this.avoid as Mob | null)?.data.strength ?? 3) >= this.w.rnd.int(5); }
}
class WolfPanicGoal extends PanicGoal {
  constructor(private w: Wolf) { super(w, 1.5); }
  canUse() { const d = this.w.recentDamage(); return this.w.tame && !!d && ENV_PANIC.has(d) && super.canUse(); }
}
export function wolf(biomeHas: (biome: string, tag: string) => boolean): MobDef {
  const variantFor = (biome: string) => { for (const [b, v] of BIOME_VARIANT) if (b.startsWith('#') ? biomeHas(biome, b.slice(1)) : b === biome) return v; return 'pale'; };
  return {
    type: 'wolf', width: 0.6, height: 0.85, eye: 0.68, babyWidth: 0.3, babyHeight: 0.425, babyEye: 0.34375, maxHealth: 8, speed: 0.3, attackDamage: 4, shadow: 0.5, food: 'wolf_food',
    soundVolume: 0.4, maxCluster: 8,
    sounds: { ambient: 'entity.wolf.ambient', hurt: 'entity.wolf.hurt', death: 'entity.wolf.death', step: 'entity.wolf.step' },
    create: (w, d) => new Wolf(w, d),
    // Wolf.checkWolfSpawnRules
    spawnRule: (c: SpawnCheck) => c.tag(0, -1, 0, 'wolves_spawnable_on') && c.light(0, 0, 0) > 8,
    // Wolf.finalizeSpawn: the pack shares the colours of its biome; every wolf its own voice
    finalize: (m, biome, group) => { const v = group?.wolf ?? variantFor(biome); if (group) group.wolf = v; m.data.variant = v; m.data.sound = m.rnd.int(WOLF_SOUNDS.length); },
    // Wolf.getBreedOffspring: the colours of either parent, the owner and a mixed collar of tame parents
    breed: (child, parent, partner) => {
      child.data.variant = parent.rnd.int(2) === 0 ? parent.data.variant : partner.data.variant; child.data.sound = parent.rnd.int(WOLF_SOUNDS.length);
      if (parent.data.tame) { child.data.tame = true; child.health = 40; child.data.collar = parent.data.collar ?? 'red'; }
    },
    // Wolf.canMate: only tame wolves, and not one sitting down
    canMate: (a, b) => !!a.data.tame && !!b.data.tame && !b.data.pose,
    goals: (m) => {
      const w = m as Wolf;
      m.goals.add(1, new FloatGoal(m)); m.goals.add(1, new WolfPanicGoal(w)); m.goals.add(2, new SitWhenOrderedToGoal(m));
      m.goals.add(3, new WolfAvoidLlamaGoal(w)); m.goals.add(4, new LeapAtTargetGoal(m, 0.4)); m.goals.add(5, new MeleeAttackGoal(m, 1.0, true)); m.goals.add(6, new FollowOwnerGoal(m, 1.0, 10, 2));
      m.goals.add(7, new BreedGoal(m, 1.0)); m.goals.add(8, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(9, new BegGoal(w, 8));
      m.goals.add(10, new LookAtPlayerGoal(m, 8)); m.goals.add(10, new RandomLookAroundGoal(m));
      m.targets.add(1, new OwnerTargetGoal(m, true, (t) => w.wantsToAttack(t))); m.targets.add(2, new OwnerTargetGoal(m, false, (t) => w.wantsToAttack(t)));
      m.targets.add(3, new HurtByTargetGoal(m, true)); m.targets.add(4, new PlayerTargetGoal(m, () => w.angryAtPlayer()));
      // NonTameRandomTargetGoal: wild wolves hunt sheep, rabbits and foxes; any wolf goes for skeletons
      m.targets.add(5, new NearestMobTargetGoal(m, (o) => o.def.type === 'sheep' || o.def.type === 'rabbit' || o.def.type === 'fox', false, 10, () => !w.tame));
      m.targets.add(7, new NearestMobTargetGoal(m, (o) => (o.def.family ?? o.def.type) === 'skeleton' || o.def.type === 'wither_skeleton', false));
    },
  };
}
