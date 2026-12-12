// Cats and ocelots (Cat, Ocelot): they creep up crouched when tempted and sprint after prey, leap and pounce on rabbits
// and chickens. A cat is tamed with fish (one try in three), wears a collar you can dye, sits when told, lies on beds and
// sits on chests, furnaces and beds, curls up at the foot of its owner's bed and brings a gift in the morning; untamed
// cats and untrusting ocelots keep away from you. Creepers and phantoms are afraid of both.
import { Mob, MobDef, MobWorld } from './entity';
import { F } from '../../shared/stateinfo';
import {
  Goal, MOVE, LOOK, JUMP, FloatGoal, PanicGoal, TemptGoal, BreedGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, AvoidEntityGoal, MoveToBlockGoal,
  SitWhenOrderedToGoal, FollowOwnerGoal, NearestMobTargetGoal, LeapAtTargetGoal, teleportToOwner,
} from './goals';
import { pickVariant, randomVariant, variantSound, placeOf } from './variants';

const f = Math.fround;
const BED_STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

/** what cats and ocelots share */
class Feline extends Mob {
  get crouching(): boolean { return !!this.data.crouch; }
  /** Cat and Ocelot.customServerAiStep: the speed the move control was given sets the pose (0.6 creeping, 1.33 sprinting) */
  protected customServerAiStep() {
    const mc = this.moveCtl;
    if (mc.hasWanted()) { const s = mc.speedModifier(); this.data.crouch = s === 0.6; this.sprinting = s === 1.33; }
    else { this.data.crouch = false; this.sprinting = false; }
  }
  /** TamableAnimal.spawnTamingParticles and Ocelot.spawnTrustingParticles */
  heartsOrSmoke(ok: boolean) {
    for (let i = 0; i < 7; i++) this.world.particle(ok ? 'heart' : 'smoke', this.x + (2 * this.rnd.double() - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (2 * this.rnd.double() - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
  }
}

export class Cat extends Feline {
  lieDown = 0; lieDownO = 0; lieTail = 0; lieTailO = 0; relax = 0; relaxO = 0;
  /** Cat.isLyingOnTopOfSleepingPlayer */
  onSleeper = false;
  /** set by the def's goals, inside the constructor (so not a field with an initializer) */
  declare tempt: TemptGoal | null;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get tamed(): boolean { return !!this.data.tame; }
  get lying(): boolean { return !!this.data.lying; }
  get relaxing(): boolean { return !!this.data.relax; }
  get variant(): string { return this.data.variant ?? 'black'; }
  /** the sound set of its CatSoundVariant (classic or royal); kittens have their own */
  sound(kind: string): string { return variantSound('cat_sound_variant', this.data.voice, kind, this.baby) ?? (this.baby ? `entity.baby_cat.${kind}` : `entity.cat.${kind}`); }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    if (kind !== 'ambient') return this.sound(kind);
    if (!this.tamed) return this.sound('stray_ambient');
    return this.inLove > 0 ? this.sound('purr') : this.rnd.int(4) === 0 ? this.sound('purreow') : this.sound('ambient');
  }
  hiss() { this.playSound(this.sound('hiss')); }
  /** Cat.removeWhenFarAway: a stray wanders off after two minutes */
  despawns(): boolean { return !this.tamed && !this.data.persistent && this.tickCount > 2400; }
  tick() {
    super.tick();
    if (this.removed) return;
    if (this.tempt?.running && !this.tamed && this.tickCount % 100 === 0) this.playSound(this.sound('beg_for_food'), 1, 1);
    // handleLieDown: purring while it lies down or settles, the poses easing in and out
    if ((this.lying || this.relaxing) && this.tickCount % 5 === 0) this.playSound(this.sound('purr'), f(0.6 + 0.4 * (this.rnd.float() - this.rnd.float())), 1);
    this.lieDownO = this.lieDown; this.lieTailO = this.lieTail;
    if (this.lying) { this.lieDown = Math.min(1, f(this.lieDown + f(0.15))); this.lieTail = Math.min(1, f(this.lieTail + f(0.08))); }
    else { this.lieDown = Math.max(0, f(this.lieDown - f(0.22))); this.lieTail = Math.max(0, f(this.lieTail - f(0.13))); }
    this.relaxO = this.relax;
    this.relax = this.relaxing ? Math.min(1, f(this.relax + f(0.1))) : Math.max(0, f(this.relax - f(0.13)));
    // lying within two blocks of a sleeping player: it lies on the bed with them
    const p = this.world.player, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z), pw = p.width / 2;
    this.onSleeper = this.lying && p.sleeping && p.x + pw > bx - 2 && p.x - pw < bx + 3 && p.y + p.height > by - 2 && p.y < by + 3 && p.z + pw > bz - 2 && p.z - pw < bz + 3;
  }
  /**
   * Cat.mobInteract: a tame cat takes a dye for its collar, fish when hurt, and otherwise sits down or gets up (unless the
   * fish made it fall in love); a stray eats fish and is tamed one time in three
   */
  interactWith(item: string | null): 'used' | 'kept' | null {
    const w = this.world;
    if (this.tamed) {
      if (item && w.inTag(item, 'cat_collar_dyes')) {
        const dye = item.endsWith('_dye') ? item.slice(0, -4) : null;
        if (dye && dye !== (this.data.collar ?? 'red')) { this.data.collar = dye; this.data.persistent = true; return 'used'; }
      } else if (item && w.inTag(item, 'cat_food') && this.health < this.maxHealth) {
        const food = w.itemData.get(item, 'food'); this.health = Math.min(this.maxHealth, this.health + (food ? food.nutrition ?? 1 : 1));
        this.playSound(this.sound('eat'), 1, 1); return 'used';
      }
      // Animal.mobInteract first: fish makes a grown cat fall in love and a kitten grow
      if (item && w.inTag(item, 'cat_food') && (this.baby || (this.age === 0 && this.inLove <= 0))) return null;
      this.data.sitting = !this.data.sitting; this.jumping = false; this.nav.stop(); this.target = null;
      return 'kept';
    }
    if (item && w.inTag(item, 'cat_food')) {
      this.data.persistent = true; this.playSound(this.sound('eat'), 1, 1);
      // tryToTame
      if (this.rnd.int(3) === 0) { this.data.tame = true; this.data.sitting = true; this.nav.stop(); this.target = null; this.heartsOrSmoke(true); { const adv = this.world.adv; adv?.entityOnly('tame_animal', adv.mobEnt(this)); } }
      else this.heartsOrSmoke(false);
      return 'used';
    }
    return null;
  }
}

export class Ocelot extends Feline {
  /** set by the def's goals, inside the constructor (so not a field with an initializer) */
  declare tempt: TemptGoal | null;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get trusting(): boolean { return !!this.data.trusting; }
  /** Ocelot.removeWhenFarAway */
  despawns(): boolean { return !this.trusting && !this.data.persistent && this.tickCount > 2400; }
  /** Ocelot.mobInteract: an ocelot that is being tempted, within three blocks, takes fish and comes to trust you one time in three */
  interactWith(item: string | null): 'used' | null {
    const w = this.world, p = w.player;
    if ((!this.tempt || this.tempt.running) && !this.trusting && item && w.inTag(item, 'ocelot_food') && this.distSq(p.x, p.y, p.z) < 9) {
      if (this.rnd.int(3) === 0) { this.data.trusting = true; this.heartsOrSmoke(true); } else this.heartsOrSmoke(false);
      return 'used';
    }
    return null;
  }
}

/** TamableAnimal.TamableAnimalPanicGoal: a panicking tame animal far from its owner jumps back to it */
export class TamePanicGoal extends PanicGoal {
  constructor(private m: Mob, speed: number) { super(m, speed); }
  tick() { super.tick(); const m = this.m, p = m.world.player; if (m.data.tame && !m.data.sitting && p.alive && m.distSq(p.x, p.y, p.z) >= 144) teleportToOwner(m); }
}
/** Cat.CatAvoidEntityGoal and Ocelot.OcelotAvoidEntityGoal: a stray or an ocelot that does not trust you keeps away (not from creative players) */
class AvoidPlayerGoal extends AvoidEntityGoal {
  constructor(m: Mob, private wild: () => boolean) { super(m, { player: true }, 16, 0.8, 1.33); }
  canUse() { return this.wild() && super.canUse(); }
  canContinue() { return this.wild() && super.canContinue(); }
}
/** Cat.CatTemptGoal: a stray takes to one player now and then and is not scared off by that one */
class CatTemptGoal extends TemptGoal {
  private chosen = false;
  constructor(private cat: Cat) { super(cat, 0.6, 'cat_food', 2.5, true); }
  canUse() { return super.canUse() && !this.cat.tamed; }
  tick() {
    super.tick();
    if (!this.chosen && this.cat.rnd.int(this.delay(600)) === 0) this.chosen = true;
    else if (this.cat.rnd.int(this.delay(500)) === 0) this.chosen = false;
  }
  protected canScare(): boolean { return this.chosen ? false : super.canScare(); }
}
/** Ocelot.OcelotTemptGoal: only an ocelot that does not trust you yet can be scared off */
class OcelotTemptGoal extends TemptGoal {
  constructor(private o: Ocelot) { super(o, 0.6, 'ocelot_food', 2.5, true); }
  protected canScare(): boolean { return super.canScare() && !this.o.trusting; }
}
/** OcelotAttackGoal: it stalks its target crouched, sprints the last four blocks and strikes once a second from close by */
class OcelotAttackGoal extends Goal {
  private attackTime = 0;
  constructor(private m: Mob) { super(); this.flags = MOVE | LOOK; }
  canUse() { const t = this.m.target; return !!t && t.alive; }
  canContinue() { const m = this.m, t = m.target; return !!t && t.alive && !(m.distSq(t.x, t.y, t.z) > 225) && (!m.nav.isDone() || this.canUse()); }
  stop() { this.m.nav.stop(); }
  everyTick() { return true; }
  tick() {
    const m = this.m, t = m.target; if (!t) return;
    m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    const reach = f(m.width * 2) * f(m.width * 2), d = m.distSq(t.x, t.y, t.z);
    const speed = d > reach && d < 16 ? 1.33 : d < 225 ? 0.6 : 0.8;
    m.nav.moveToMob(t, speed);
    this.attackTime = Math.max(this.attackTime - 1, 0);
    if (!(d > reach) && this.attackTime <= 0) { this.attackTime = 20; m.attackTarget(t); }
  }
}
/** CatLieOnBlockGoal: a tame cat now and then goes to lie on a bed within eight blocks */
class CatLieOnBlockGoal extends MoveToBlockGoal {
  constructor(private cat: Cat) { super(cat, 1.1, 8, 6, -2); }
  canUse() { const c = this.cat; return c.tamed && !c.data.sitting && !c.lying && super.canUse(); }
  protected nextStartTick(): number { return 40; }
  start() { super.start(); this.cat.data.pose = false; }
  stop() { this.cat.data.lying = false; }
  tick() { super.tick(); const c = this.cat; c.data.pose = false; c.data.lying = this.isReached(); }
  protected valid(x: number, y: number, z: number): boolean { const w = this.cat.world; return w.getState(x, y + 1, z) === 0 && w.blockTag(w.getState(x, y, z), 'cats_can_lie_on'); }
}
/** CatSitOnBlockGoal: a tame cat sits on a chest nobody has open, a lit furnace or the foot of a bed */
class CatSitOnBlockGoal extends MoveToBlockGoal {
  constructor(private cat: Cat) { super(cat, 0.8, 8); }
  canUse() { const c = this.cat; return c.tamed && !c.data.sitting && super.canUse(); }
  start() { super.start(); this.cat.data.pose = false; }
  stop() { this.cat.data.pose = false; }
  tick() { super.tick(); this.cat.data.pose = this.isReached(); }
  protected valid(x: number, y: number, z: number): boolean {
    const w = this.cat.world, s = w.getState(x, y, z), b = w.blocks, name = b.name(s);
    if (w.getState(x, y + 1, z) !== 0 || !w.blockTag(s, 'cats_can_sit_on')) return false;
    if (name === 'chest') return !w.chestOpen?.(x, y, z);
    if (name === 'furnace') return b.get(s, 'lit') === 'true';
    return b.get(s, 'part') !== 'head';
  }
}
/** Cat.CatRelaxOnOwnerGoal: while its owner sleeps nearby it settles at the foot of the bed and lies down; the morning may bring a gift */
class CatRelaxOnOwnerGoal extends Goal {
  private goal: [number, number, number] | null = null; private onBed = 0;
  constructor(private cat: Cat) { super(); }
  canUse() {
    const c = this.cat, p = c.world.player, w = c.world;
    if (!c.tamed || c.data.sitting || !p.sleeping || c.distSq(p.x, p.y, p.z) > 100) return false;
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), s = w.getState(bx, by, bz);
    if (!w.blockTag(s, 'cats_can_lie_on')) return false;
    const st = BED_STEP[w.blocks.get(s, 'facing') ?? ''];
    this.goal = st ? [bx - st[0], by, bz - st[1]] : [bx, by, bz];
    return !this.occupied();
  }
  private occupied(): boolean {
    const g = this.goal!;
    for (const o of this.cat.world.mobs) if (o !== this.cat && o instanceof Cat && (o.lying || o.relaxing) && o.x > g[0] - 2 - o.width / 2 && o.x < g[0] + 3 + o.width / 2 && o.y + o.height > g[1] - 2 && o.y < g[1] + 3 && o.z > g[2] - 2 - o.width / 2 && o.z < g[2] + 3 + o.width / 2) return true;
    return false;
  }
  canContinue() { const c = this.cat; return c.tamed && !c.data.sitting && c.world.player.sleeping && !!this.goal && !this.occupied(); }
  start() { const g = this.goal; if (g) { this.cat.data.pose = false; this.cat.nav.moveTo(g[0], g[1], g[2], 1.1); } }
  stop() {
    const c = this.cat; c.data.lying = false;
    // CAT_WAKING_UP_GIFT_CHANCE: seven times in ten in the overworld, after a night's sleep
    if (c.world.player.sleepTimer >= 100 && c.rnd.float() < 0.7) this.gift();
    this.onBed = 0; c.data.relax = false; c.nav.stop();
  }
  /** giveMorningGift: it wanders off a few blocks and leaves something from the cat_morning_gift table in front of it */
  private gift() {
    const c = this.cat, w = c.world, x = Math.floor(c.x) + c.rnd.int(11) - 5, y = Math.floor(c.y) + c.rnd.int(5) - 2, z = Math.floor(c.z) + c.rnd.int(11) - 5;
    randomTeleport(c, x, y, z);
    const bx = Math.floor(c.x), by = Math.floor(c.y), bz = Math.floor(c.z), a = c.yBodyRot * Math.PI / 180;
    for (const s of w.loot('gameplay/cat_morning_gift', c)) w.spawnItem(bx - Math.sin(a), by, bz + Math.cos(a), s);
  }
  tick() {
    const c = this.cat, p = c.world.player, g = this.goal; if (!g) return;
    c.data.pose = false; c.nav.moveTo(g[0], g[1], g[2], 1.1);
    if (c.distSq(p.x, p.y, p.z) < 2.5) {
      if (++this.onBed > this.delay(16)) { c.data.lying = true; c.data.relax = false; }
      else { c.lookAt(p, 45, 45); c.data.relax = true; }
    } else c.data.lying = false;
  }
}

/** LivingEntity.randomTeleport: down to the first block that blocks movement, if there is room there, no liquid and no danger underfoot */
function randomTeleport(m: Mob, x: number, y: number, z: number): boolean {
  const w = m.world, bx = Math.floor(x), bz = Math.floor(z); let by = Math.floor(y), landed = false;
  while (!landed && by > w.minY) { if (w.info.flags[w.getState(bx, by - 1, bz)] & F.SOLID) landed = true; else by--; }
  if (!landed || !m.noCollisionAt(m.box(x, by, z)) || w.info.fluid[w.getState(bx, by, bz)] & 3 || w.blockTag(w.getState(bx, by - 1, bz), 'cat_does_not_teleport_to')) return false;
  m.setPos(x, by, z); m.nav.stop(); return true;
}
export function felines(): Record<string, MobDef> {
  const base = (type: string): Omit<MobDef, 'food' | 'goals'> => ({
    type, width: 0.6, height: 0.7, eye: 0.35, babyWidth: 0.3, babyHeight: 0.35, babyEye: 0.34375, maxHealth: 10, speed: f(0.3), attackDamage: 3, shadow: 0.4,
    sounds: { ambient: `entity.${type}.ambient`, hurt: `entity.${type}.hurt`, death: `entity.${type}.death` }, family: 'feline',
  });
  return {
    cat: {
      ...base('cat'), food: 'cat_food', ambientInterval: 120, eatSound: (m) => (m as Cat).sound('eat'),
      create: (w, d) => new Cat(w, d),
      // Cat.finalizeSpawn: the coat the place gives it (VariantUtils.selectVariantToSpawn: all black in a swamp hut, or now
      // and then under a full moon), a voice at random (CatSoundVariants.pickRandomSoundVariant)
      finalize: (m, biome) => {
        const r = (n: number) => m.rnd.int(n), v = pickVariant('cat_variant', placeOf(m, biome), r);
        if (v) m.data.variant = v;
        m.data.voice = randomVariant('cat_sound_variant', r) ?? 'classic';
      },
      breed: (child, a, b) => {
        // Cat.getBreedOffspring: a parent's coat; tame parents have a tame kitten with their collars' colours mixed
        child.data.variant = a.rnd.int(2) === 0 ? a.data.variant : b.data.variant; child.data.voice = randomVariant('cat_sound_variant', (n) => a.rnd.int(n)) ?? 'classic';
        if (a.data.tame) { child.data.tame = true; child.data.collar = a.world.mixDyes?.(a.data.collar ?? 'red', b.data.collar ?? 'red') ?? a.data.collar ?? 'red'; }
      },
      canMate: (a, b) => !!a.data.tame && !!b.data.tame,
      goals: (m) => {
        const c = m as Cat;
        c.tempt = new CatTemptGoal(c);
        m.goals.add(1, new FloatGoal(m)); m.goals.add(1, new TamePanicGoal(m, 1.5)); m.goals.add(2, new SitWhenOrderedToGoal(m)); m.goals.add(3, new CatRelaxOnOwnerGoal(c));
        m.goals.add(4, c.tempt); m.goals.add(4, new AvoidPlayerGoal(m, () => !c.tamed)); m.goals.add(5, new CatLieOnBlockGoal(c)); m.goals.add(6, new FollowOwnerGoal(m, 1.0, 10, 5));
        m.goals.add(7, new CatSitOnBlockGoal(c)); m.goals.add(8, new LeapAtTargetGoal(m, 0.3)); m.goals.add(9, new OcelotAttackGoal(m)); m.goals.add(10, new BreedGoal(m, 0.8));
        m.goals.add(11, new WaterAvoidingRandomStrollGoal(m, 0.8, 1.0000001e-5)); m.goals.add(12, new LookAtPlayerGoal(m, 10));
        // NonTameRandomTargetGoal: strays hunt rabbits
        m.targets.add(1, new NearestMobTargetGoal(m, (o) => o.def.type === 'rabbit', false, 10, () => !c.tamed));
        m.targets.add(1, new NearestMobTargetGoal(m, (o) => o.def.type === 'turtle' && o.baby && !o.inWater, false, 10, () => !c.tamed));
      },
    },
    ocelot: {
      ...base('ocelot'), food: 'ocelot_food', ambientInterval: 900, babyChance: 1, category: 'monster', heightmap: 'motion_blocking',
      create: (w, d) => new Ocelot(w, d),
      // checkOcelotSpawnRules and checkSpawnObstruction: two times in three, at sea level or above, on grass or leaves
      spawnRule: (c) => c.rnd(3) !== 0 && c.y >= c.seaLevel && (c.block(0, -1, 0) === 'grass_block' || c.tag(0, -1, 0, 'leaves')) && c.fluid(0, 0, 0) === 0,
      goals: (m) => {
        const o = m as Ocelot;
        o.tempt = new OcelotTemptGoal(o);
        m.goals.add(1, new FloatGoal(m)); m.goals.add(3, o.tempt); m.goals.add(4, new AvoidPlayerGoal(m, () => !o.trusting)); m.goals.add(7, new LeapAtTargetGoal(m, 0.3));
        m.goals.add(8, new OcelotAttackGoal(m)); m.goals.add(9, new BreedGoal(m, 0.8)); m.goals.add(10, new WaterAvoidingRandomStrollGoal(m, 0.8, 1.0000001e-5));
        m.goals.add(11, new LookAtPlayerGoal(m, 10));
        m.targets.add(1, new NearestMobTargetGoal(m, (x) => x.def.type === 'chicken', false));
        m.targets.add(1, new NearestMobTargetGoal(m, (x) => x.def.type === 'turtle' && x.baby && !x.inWater, false, 10));
      },
    },
  };
}
