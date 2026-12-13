// The mobs: the farm animals (Pig, Cow, Sheep, Chicken) and the monsters (Zombie, Creeper, Spider, Skeleton) with their
// attributes, goals, sounds and what the renderer needs.
import type { Mob, MobDef } from './entity';
import { variantSound } from './variants';
import { monsters } from './monsters';
import { zombieAttributes, zombieOnHurt, zombieTick, zombieDoorGoal, MoveThroughVillageGoal } from './zombie';
import { enderman, EndermanHooks } from './enderman';
import { slime, SlimeHooks } from './slime';
import { bat } from './bat';
import { enderDragon } from './dragon';
import { shulker, type ShulkerHooks } from './shulker';
import { phantom } from './phantom';
import { witch } from './witch';
import { wither } from './wither';
import { aquatic } from './aquatic';
import { rabbit } from './rabbit';
import { wolf } from './wolf';
import { equines } from './equine';
import { camels } from './camel';
import { goat } from './goat';
import { armadillo } from './armadillo';
import { panda } from './panda';
import { allay } from './allay';
import { creaking } from './creaking';
import { sniffer } from './sniffer';
import { breeze, type BreezeHooks } from './breeze';
import { warden, type WardenHooks } from './warden';
import { axolotl } from './axolotl';
import { frogs } from './frog';
import { dolphin } from './dolphin';
import { felines } from './feline';
import { parrot } from './parrot';
import { polarBear } from './bear';
import { fox } from './fox';
import { villagers, cureTick } from './villager';
import { golems } from './golem';
import { traders, DefendTraderGoal, traderLlamaTick } from './trader';
import { silverfish, endermite, SilverfishHooks } from './silverfish';
import { armorStand } from './armorstand';
import { mannequin } from './mannequin';
import { netherMobs, NetherHooks } from './nether';
import { piglinMobs, type PiglinHooks } from './piglin';
import { Pig, steerableMobs } from './steerable';
import { happyGhast } from './happyghast';
import { nautiluses } from './nautilus';
import { copperGolem } from './coppergolem';
import { sulfurCube } from './sulfurcube';
import { illagers } from './illager';
import { guardians } from './guardian';
import { bee } from './bee';
import { turtle, ZombieAttackTurtleEggGoal } from './turtle';
import { Goal, MOVE, LOOK, JUMP, FloatGoal, PanicGoal, BreedGoal, TemptGoal, FollowParentGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal,
  PlayerTargetGoal, NearestMobTargetGoal, HurtByTargetGoal, MeleeAttackGoal, ZombieAttackGoal, SpiderAttackGoal, LeapAtTargetGoal, SwellGoal, RangedBowAttackGoal, RestrictSunGoal, FleeSunGoal, AvoidEntityGoal, SpearUseGoal } from './goals';

/** AbstractSkeleton.meleeGoal: what a skeleton does when it has lost its bow */
class SkeletonMeleeGoal extends MeleeAttackGoal {
  canUse() { return this.mob.hand !== 'bow' && super.canUse(); }
  canContinue() { return this.mob.hand !== 'bow' && super.canContinue(); }
  start() { super.start(); this.mob.aggressive = true; }
  stop() { super.stop(); this.mob.aggressive = false; }
}

/** EatBlockGoal: sheep graze, which regrows their wool and turns the grass block to dirt */
class EatBlockGoal extends Goal {
  constructor(private mob: Mob, private eat: (x: number, y: number, z: number, grassBlock: boolean, silent?: boolean) => void) { super(); this.flags = MOVE | LOOK | JUMP; }
  private edible(x: number, y: number, z: number): boolean { const w = this.mob.world, n = w.blocks.name(w.getState(x, y, z)); return n === 'short_grass' || n === 'fern'; }
  canUse() {
    const m = this.mob, w = m.world;
    if (m.rnd.int(this.delay(m.baby ? 50 : 1000)) !== 0) return false;
    const x = Math.floor(m.x), y = Math.floor(m.y), z = Math.floor(m.z);
    return this.edible(x, y, z) || w.blocks.name(w.getState(x, y - 1, z)) === 'grass_block';
  }
  start() { this.mob.data.eat = this.delay(40); this.mob.data.eatAnim = 40; this.mob.nav.stop(); }
  stop() { this.mob.data.eat = 0; }
  canContinue() { return this.mob.data.eat > 0; }
  tick() {
    const m = this.mob, w = m.world;
    m.data.eat = Math.max(0, m.data.eat - 1);
    if (m.data.eat !== this.delay(4)) return;
    const x = Math.floor(m.x), y = Math.floor(m.y), z = Math.floor(m.z);
    if (this.edible(x, y, z)) this.eat(x, y, z, false);
    else if (w.blocks.name(w.getState(x, y - 1, z)) === 'grass_block') this.eat(x, y - 1, z, true, !!m.data.silent);
    else return;
    // Mob.ate: GameEvent.EAT; Sheep.ate: the wool is back, lambs grow a minute older
    m.gameEvent('eat');
    m.data.sheared = false;
    if (m.age < 0) m.age = Math.min(0, m.age + 60 * 20);
  }
}

const sounds = (name: string) => ({ ambient: `entity.${name}.ambient`, hurt: `entity.${name}.hurt`, death: `entity.${name}.death`, step: `entity.${name}.step` });
/**
 * a sound of a pig, cow or chicken: its sound variant's (pig_sound_variant, cow_sound_variant, chicken_sound_variant), the
 * young one's for a young pig or chicken (a cow has no young voice), else the classic voice of its kind
 */
const voiced = (m: Mob, kind: string, sound: string) => variantSound(kind + '_sound_variant', m.data.sound, sound, m.baby) ?? `entity.${m.baby && kind !== 'cow' ? 'baby_' + kind : kind}.${sound}`;
export interface SpeciesHooks {
  /** a biome tag holds a biome */
  biomeHas(biome: string, tag: string): boolean;
  enderman: EndermanHooks;
  slime: SlimeHooks;
  silverfish: SilverfishHooks;
  /** a sheep ate the block at a position (the plant itself, or the grass block below it) */
  eatBlock(x: number, y: number, z: number, grassBlock: boolean, silent?: boolean): void;
  /** the Nether's mobs: their fireballs */
  nether: NetherHooks;
  /** piglins and hoglins: crossbow bolts, and where they turn into zombies */
  piglins: PiglinHooks;
  /** shulkers: their bullets, what their lids push, their teleports */
  shulker: ShulkerHooks;
  /** breezes: their wind charges */
  breeze: BreezeHooks;
  /** wardens: the vibrations they hear, the darkness about them */
  warden: WardenHooks;
}
export function species(h: SpeciesHooks): Record<string, MobDef> {
  const base = baseSpecies(h);
  const all: Record<string, MobDef> = { ...base, ...villagers(), ...golems(), ...monsters(base), enderman: enderman(h.enderman), slime: slime(h.slime), bat: bat(), silverfish: silverfish(h.silverfish), endermite: endermite(), armor_stand: armorStand(), mannequin: mannequin(), phantom: phantom(), ender_dragon: enderDragon(), shulker: shulker(h.shulker), witch: witch(), wither: wither(), ...aquatic(), dolphin: dolphin(), ...equines(), ...camels(), goat: goat(), armadillo: armadillo(), panda: panda(), axolotl: axolotl(), allay: allay(), creaking: creaking(), sniffer: sniffer(), breeze: breeze(h.breeze), warden: warden(h.warden), ...frogs(), ...felines(), rabbit: rabbit(), wolf: wolf(h.biomeHas), polar_bear: polarBear(), fox: fox(h.biomeHas), parrot: parrot() };
  Object.assign(all, traders());
  Object.assign(all, netherMobs(base, all.slime, h.nether));
  Object.assign(all, piglinMobs(h.piglins));
  Object.assign(all, steerableMobs());
  Object.assign(all, illagers());
  Object.assign(all, guardians());
  all.happy_ghast = happyGhast();
  all.copper_golem = copperGolem();
  all.sulfur_cube = sulfurCube();
  Object.assign(all, nautiluses(h.biomeHas));
  all.bee = bee();
  all.turtle = turtle();
  // TraderLlama: a llama that follows its trader and leaves with it
  const llama = all.llama;
  all.trader_llama = {
    ...llama, type: 'trader_llama', canMate: (a, b) => a !== b && (b.def.type === 'llama' || b.def.type === 'trader_llama') && llama.canMate!(a, { ...b, def: llama } as never), childType: () => 'trader_llama',
    tick: traderLlamaTick,
    goals: (m) => {
      llama.goals(m); m.goals.add(1, new PanicGoal(m, 2.0)); m.targets.add(1, new DefendTraderGoal(m));
      // zombies of every kind but zombified piglins, and illagers, in sight
      m.targets.add(2, new NearestMobTargetGoal(m, (o) => o.def.type === 'zombie' || o.def.type === 'husk' || o.def.type === 'drowned' || o.def.type === 'zombie_villager', true));
      m.targets.add(2, new NearestMobTargetGoal(m, (o) => o.def.type === 'pillager' || o.def.type === 'vindicator' || o.def.type === 'evoker' || o.def.type === 'illusioner', true));
    },
  };
  // ZombieVillager.tick: the cure under way
  all.zombie_villager = { ...all.zombie_villager, tick: cureTick };
  return all;
}
function baseSpecies(h: SpeciesHooks): Record<string, MobDef> {
  return {
    pig: {
      type: 'pig', shadow: 0.7, width: 0.9, height: 0.9, eye: 0.9 * 0.85, babyWidth: 0.45, babyHeight: 0.45, babyEye: 0.45 * 0.85, maxHealth: 10, speed: 0.25, sounds: sounds('pig'), food: 'pig_food',
      sound: (m, kind) => voiced(m, 'pig', kind), eatSound: (m) => voiced(m, 'pig', 'eat'), stepSound: (m) => voiced(m, 'pig', 'step'),
      create: (w, d) => new Pig(w, d),
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.25)); m.goals.add(3, new BreedGoal(m, 1.0));
        m.goals.add(4, new TemptGoal(m, 1.2, '', 2.5, false, ['carrot_on_a_stick'])); m.goals.add(4, new TemptGoal(m, 1.2, 'pig_food'));
        m.goals.add(5, new FollowParentGoal(m, 1.1)); m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
      },
    },
    cow: {
      type: 'cow', shadow: 0.7, width: 0.9, height: 1.4, eye: 1.3, babyWidth: 0.45, babyHeight: 0.7, babyEye: 0.665, maxHealth: 10, speed: 0.2, soundVolume: 0.4, sounds: sounds('cow'), food: 'cow_food',
      sound: (m, kind) => voiced(m, 'cow', kind), stepSound: (m) => voiced(m, 'cow', 'step'),
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 2.0)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.25, 'cow_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.25)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      },
    },
    sheep: {
      type: 'sheep', shadow: 0.7, width: 0.9, height: 1.3, eye: 1.235, babyWidth: 0.45, babyHeight: 0.65, babyEye: 0.6175, maxHealth: 8, speed: 0.23, sounds: sounds('sheep'), food: 'sheep_food',
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.25)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.1, 'sheep_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.1)); m.goals.add(5, new EatBlockGoal(m, h.eatBlock)); m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 1.0));
        m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
      },
      // the head stays down for the 40 ticks of the eating animation
      aiStep: (m) => { if (m.data.eatAnim > 0) m.data.eatAnim--; },
    },
    // MushroomCow: a cow of the mushroom fields with mushrooms on its back
    mooshroom: {
      type: 'mooshroom', family: 'cow', shadow: 0.7, width: 0.9, height: 1.4, eye: 1.3, babyWidth: 0.45, babyHeight: 0.7, babyEye: 0.69, maxHealth: 10, speed: 0.2, soundVolume: 0.4, sounds: sounds('cow'), food: 'cow_food',
      homeBlock: 'mycelium',
      spawnRule: (c) => c.tag(0, -1, 0, 'mooshrooms_spawnable_on') && c.light(0, 0, 0) > 8,
      finalize: (m) => { m.data.variant ??= 'red'; },
      // MushroomCow.getOffspringVariant: either parent's colour; two of a kind have a 1 in 1024 chance of the other
      breed: (child, a, b) => { const va = a.data.variant ?? 'red', vb = b.data.variant ?? 'red'; child.data.variant = va === vb && a.rnd.int(1024) === 0 ? (va === 'brown' ? 'red' : 'brown') : a.rnd.int(2) === 0 ? va : vb; },
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 2.0)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.25, 'cow_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.25)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      },
    },
    chicken: {
      type: 'chicken', shadow: 0.3, width: 0.4, height: 0.7, eye: 0.644, babyWidth: 0.3, babyHeight: 0.4, babyEye: 0.4 * 0.85, maxHealth: 4, speed: 0.25, fallImmune: true, sounds: sounds('chicken'), food: 'chicken_food',
      seat: 0.7, seatBack: 0.1,
      sound: (m, kind) => voiced(m, 'chicken', kind), stepSound: (m) => voiced(m, 'chicken', 'step'),
      flaps: (m) => m.flapByDistance(m.data.flapSpeed ?? 0),
      goals: (m) => {
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new PanicGoal(m, 1.4)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(3, new TemptGoal(m, 1.0, 'chicken_food'));
        m.goals.add(4, new FollowParentGoal(m, 1.1)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      },
      // Chicken.aiStep: the wings flap while it is in the air, it falls slowly, and now and then it lays an egg
      aiStep: (m) => {
        const d = m.data;
        d.oFlap = d.flap ?? 0; d.oFlapSpeed = d.flapSpeed ?? 0;
        d.flapSpeed = Math.min(Math.max((d.flapSpeed ?? 0) + (m.onGround ? -1 : 4) * 0.3, 0), 1);
        if (!m.onGround && (d.flapping ?? 1) < 1) d.flapping = 1;
        d.flapping = (d.flapping ?? 1) * 0.9;
        if (!m.onGround && m.vy < 0) m.vy *= 0.6;
        d.flap = (d.flap ?? 0) + d.flapping * 2;
        // (a chicken a zombie rides lays nothing: Chicken.isChickenJockey)
        if (m.alive && !m.baby && !d.jockey) {
          if (d.eggTime === undefined) d.eggTime = m.rnd.int(6000) + 6000;
          if (--d.eggTime <= 0) {
            for (const s of m.world.loot('gameplay/chicken_lay', m)) m.world.spawnItem(m.x, m.y, m.z, s);
            m.playSound('entity.chicken.egg', 1, (m.rnd.float() - m.rnd.float()) * 0.2 + 1);
            m.gameEvent('entity_place');
            d.eggTime = m.rnd.int(6000) + 6000;
          }
        }
      },
    },
    // ---------------- monsters
    zombie: {
      type: 'zombie', shadow: 0.5, ridingOffset: 0.7, width: 0.6, height: 1.95, eye: 1.74, babyWidth: 0.3, babyHeight: 0.975, babyEye: 0.93, maxHealth: 20, speed: 0.23, monster: true, attackDamage: 3, followRange: 35, armor: 2,
      sunSensitive: true, xp: 5, babySpeed: 1.5, ambientInterval: 80, humanoid: true, fixedAge: true, sounds: sounds('zombie'), food: '',
      // Zombie.doHurtTarget: a burning zombie with empty hands sets its victim alight
      onHit: (m, t) => {
        const d = m.world.difficulty(); if (m.hand || m.fireTicks <= 0 || !(m.rnd.float() < d * 0.3)) return;
        if (t.isPlayer) m.world.ignitePlayer(2 * Math.trunc(d)); else (t as Mob).fireTicks = Math.max((t as Mob).fireTicks, 2 * Math.trunc(d) * 20);
      },
      // Zombie.finalizeSpawn: whether it picks up loot, by the regional difficulty; then the armour (Mob.populateDefaultEquipmentSlots),
      // one in a hundred carries a weapon (one in twenty on Hard), and the enchantments (populateDefaultEquipmentEnchantments)
      equip: (m, reason) => {
        if (m.rnd.float() < 0.55 * m.specialMultiplier()) m.data.pickUpLoot = true;
        // Zombie.finalizeSpawn: a young one may ride a chicken near it (one in twenty), or else one that comes with it (one in twenty)
        if (m.baby && reason !== 'jockey') {
          const w = m.world;
          if (m.rnd.float() < 0.05) {
            const c = w.mobs.find((o) => o.def.type === 'chicken' && o.alive && !o.isVehicle && Math.abs(o.x - m.x) < 5 + (o.width + m.width) / 2 && Math.abs(o.z - m.z) < 5 + (o.width + m.width) / 2 && o.y < m.y + m.height + 3 && o.y + o.height > m.y - 3);
            if (c) { c.data.jockey = true; w.ride?.(m, c); }
          } else if (m.rnd.float() < 0.05) {
            const c = w.spawn('chicken', m.x, m.y, m.z, false, 'jockey');
            if (c) { c.setRot(m.yRot); c.data.jockey = true; w.ride?.(m, c); }
          }
        }
        m.populateArmor();
        if (m.rnd.float() < (m.world.difficultyId() === 3 ? 0.05 : 0.01)) { const r = m.rnd.int(6); m.hand = r === 0 ? 'iron_sword' : r === 1 ? 'iron_spear' : 'iron_shovel'; }
        m.enchantEquipment();
        zombieAttributes(m);
      },
      onHurt: zombieOnHurt, tick: zombieTick,
      goals: (m) => {
        // Zombie.registerGoals: turtle eggs to stamp on (every kind of zombie); doors to break for one that can, on Hard
        m.goals.add(4, new ZombieAttackTurtleEggGoal(m, 1.0, 3)); zombieDoorGoal(m); m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
        // Zombie.addBehaviourGoals: a spear is charged with (SpearUseGoal), anything else swung
        m.goals.add(2, new SpearUseGoal(m, 1.0, 1.0, 10, 2)); m.goals.add(3, new ZombieAttackGoal(m, 1.0, false)); m.goals.add(6, new MoveThroughVillageGoal(m, 1.0, 4, () => !!m.data.breakDoors)); m.goals.add(7, new WaterAvoidingRandomStrollGoal(m, 1.0));
        // the other zombies around join a fight (for a plain zombie the husks, drowned and zombie villagers too: of its class)
        m.targets.add(1, new HurtByTargetGoal(m, true, undefined, m.def.type === 'zombie' ? (o) => o.def.type === 'zombie' || o.def.type === 'husk' || o.def.type === 'drowned' || o.def.type === 'zombie_villager' || o.def.type === 'frostbite' : undefined)); m.targets.add(2, new PlayerTargetGoal(m));
        // villagers (sensed through walls) and iron golems
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'villager' || o.def.type === 'wandering_trader', false));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true));
        // Turtle.BABY_ON_LAND_SELECTOR: a young turtle out of the water
        m.targets.add(5, new NearestMobTargetGoal(m, (o) => o.def.type === 'turtle' && o.baby && !o.inWater, true));
      },
    },
    skeleton: {
      type: 'skeleton', shadow: 0.5, ridingOffset: 0.7, width: 0.6, height: 1.99, eye: 1.74, babyWidth: 0.6, babyHeight: 1.99, babyEye: 1.74, maxHealth: 20, speed: 0.25, monster: true, attackDamage: 2, freezesInto: 'stray',
      sunSensitive: true, xp: 5, ambientInterval: 80, humanoid: true, sounds: sounds('skeleton'), food: '', bodyFollowsMount: true,
      // AbstractSkeleton.finalizeSpawn: the armour and a bow (populateDefaultEquipmentSlots), their enchantments, and whether it
      // picks up loot, by the regional difficulty; a bow is the weapon it prefers
      equip: (m) => { m.populateArmor(); m.hand = 'bow'; m.enchantEquipment(); if (m.rnd.float() < 0.55 * m.specialMultiplier()) m.data.pickUpLoot = true; },
      preferredWeapons: 'skeleton_preferred_weapons',
      goals: (m) => {
        m.goals.add(2, new RestrictSunGoal(m)); m.goals.add(3, new FleeSunGoal(m, 1.0)); m.goals.add(3, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'wolf' }, 6, 1.0, 1.2));
        // reassessWeaponGoal: the bow goal while it holds a bow (40 ticks between shots below Hard), fists otherwise
        m.goals.add(4, new RangedBowAttackGoal(m, 1.0, () => (m.world.difficultyId() === 3 ? (m.def.attackInterval ? 50 : 20) : m.def.attackInterval ?? 40), 15)); m.goals.add(4, new SkeletonMeleeGoal(m, 1.2, false));
        m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 8)); m.goals.add(6, new RandomLookAroundGoal(m));
        m.targets.add(1, new HurtByTargetGoal(m)); m.targets.add(2, new PlayerTargetGoal(m));
        // iron golems in sight, and young turtles out of the water (Turtle.BABY_ON_LAND_SELECTOR)
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'turtle' && o.baby && !o.inWater, true));
      },
    },
    creeper: {
      type: 'creeper', shadow: 0.5, width: 0.6, height: 1.7, eye: 1.7 * 0.85, babyWidth: 0.6, babyHeight: 1.7, babyEye: 1.445, maxHealth: 20, speed: 0.25, monster: true, xp: 5, ambientInterval: 80,
      sounds: { ambient: '', hurt: 'entity.creeper.hurt', death: 'entity.creeper.death', step: '' }, food: '',
      // Creeper.causeFallDamage shortens the fuse; Creeper.getMaxFallDistance
      onFall: (m, dist) => { m.data.swell = Math.min((m.data.swell ?? 0) + Math.trunc(dist * 1.5), 25); },
      chaseFall: (m) => Math.floor(m.health - 1 + 3),
      goals: (m) => {
        m.goals.add(1, new FloatGoal(m)); m.goals.add(2, new SwellGoal(m));
        // creepers keep away from ocelots and cats
        m.goals.add(3, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'ocelot' }, 6, 1.0, 1.2)); m.goals.add(3, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'cat' }, 6, 1.0, 1.2));
        m.goals.add(4, new MeleeAttackGoal(m, 1.0, false)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 0.8));
        m.goals.add(6, new LookAtPlayerGoal(m, 8)); m.goals.add(6, new RandomLookAroundGoal(m));
        m.targets.add(1, new PlayerTargetGoal(m)); m.targets.add(2, new HurtByTargetGoal(m));
      },
      // Creeper.tick: the fuse (Fuse, 30 ticks) runs while the swell direction is up (always once it is lit), then it goes off
      // (explodeCreeper: ExplosionRadius, twice that when charged; a lingering cloud of its effects, which then act as on a death)
      tick: (m) => {
        if (!m.alive) return;
        const d = m.data;
        d.oldSwell = d.swell ?? 0;
        if (d.ignited) d.swellDir = 1;
        const dir = d.swellDir ?? -1, max = d.fuse ?? 30;
        if (dir > 0 && (d.swell ?? 0) === 0) { m.playSound('entity.creeper.primed', 1, 0.5); m.world.gameEvent?.('prime_fuse', m.x, m.y, m.z, m); }
        d.swell = Math.max((d.swell ?? 0) + dir, 0);
        if (d.swell >= max) {
          d.swell = max; m.removed = true; m.world.explode(m, m.x, m.y, m.z, (d.radius ?? 3) * (d.powered ? 2 : 1));
          m.world.effectCloud?.(m); m.world.deathEffects?.(m); m.effects.list.clear();
        }
      },
    },
    spider: {
      type: 'spider', shadow: 0.8, width: 1.4, height: 0.9, eye: 0.65, babyWidth: 1.4, babyHeight: 0.9, babyEye: 0.65, maxHealth: 16, speed: 0.3, monster: true, attackDamage: 2, climbs: true, xp: 5, ambientInterval: 80,
      sounds: sounds('spider'), food: '', seat: 0.765,
      // Spider.finalizeSpawn: one in a hundred comes with a skeleton on its back
      equip: (m) => {
        if (m.rnd.int(100) !== 0) return;
        const s = m.world.spawn('skeleton', m.x, m.y, m.z, false, 'jockey');
        if (s) { s.setRot(m.yRot); m.world.ride?.(s, m); }
      },
      // Spider.SpiderEffectsGroupData: on Hard, where the regional difficulty is high, a group may share an effect for ever
      // (speed, strength, regeneration or invisibility)
      finalize: (m, _biome, group) => {
        const g = group ?? {};
        if (!('spiderEffect' in g)) {
          g.spiderEffect = null;
          if (m.world.difficultyId() === 3 && m.rnd.float() < 0.1 * m.specialMultiplier()) { const k = m.rnd.int(5); g.spiderEffect = k <= 1 ? 'speed' : k <= 2 ? 'strength' : k <= 3 ? 'regeneration' : 'invisibility'; }
        }
        if (g.spiderEffect) m.effects.add({ id: g.spiderEffect, dur: -1, amp: 0 });
      },
      goals: (m) => {
        m.goals.add(1, new FloatGoal(m));
        // armadillos that are not rolled up in fright keep spiders away
        m.goals.add(2, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'armadillo' && !(o as { scared?: boolean }).scared }, 6, 1.0, 1.2));
        m.goals.add(3, new LeapAtTargetGoal(m, 0.4)); m.goals.add(4, new SpiderAttackGoal(m)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 0.8));
        m.goals.add(6, new LookAtPlayerGoal(m, 8)); m.goals.add(6, new RandomLookAroundGoal(m));
        // Spider.SpiderTargetGoal: spiders only pick fights in the dark, with players and with iron golems
        m.targets.add(1, new HurtByTargetGoal(m)); m.targets.add(2, new PlayerTargetGoal(m, () => m.lightMagic() < 0.5));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true, 10, () => m.lightMagic() < 0.5));
      },
    },
  };
}
// DyeColor ids of the sheep colours that spawn naturally (SheepColorSpawnRules): [color, weight] by climate
export const SHEEP_COLORS: Record<string, [string, number][]> = {
  temperate: [['black', 5], ['gray', 5], ['light_gray', 5], ['brown', 3], ['white', 82]],
  warm: [['gray', 5], ['light_gray', 5], ['white', 5], ['black', 3], ['brown', 82]],
  cold: [['light_gray', 5], ['gray', 5], ['white', 5], ['brown', 3], ['black', 82]],
};
