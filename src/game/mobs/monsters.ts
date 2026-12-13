// The kin of the zombie (Husk, Drowned, ZombieVillager), of the skeleton (Stray, Bogged, Parched) and of the spider
// (CaveSpider): their own sizes, sounds, spawn rules and the few things they do differently.
import type { Mob, MobDef, MobWorld, SpawnCheck, Target } from './entity';
import { RangedAttackGoal } from './witch';
import { Mob as MobClass } from './entity';
import { MoveControl } from './nav';
import { PT } from './path';
import { Goal, MOVE, ZombieAttackGoal, RandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, defaultRandomPosTowards, rangedUncertainty } from './goals';
import { ZombieAttackTurtleEggGoal } from './turtle';
import { zombieAttributes, zombieDoorGoal } from './zombie';

const f = Math.fround;
const sounds = (name: string) => ({ ambient: `entity.${name}.ambient`, hurt: `entity.${name}.hurt`, death: `entity.${name}.death`, step: `entity.${name}.step` });
/** Monster.checkSurfaceMonstersSpawnRules: as other monsters, under the open sky */
const surface = (c: SpawnCheck) => c.monster() && c.seeSky(0, 0, 0);
/**
 * Monster.checkColdVariantSpawnRules (strays and, 26.4, frostbites): as other monsters; in a biome of
 * spawns_cold_variants_underground (ice caves) anywhere, elsewhere under the open sky (looking through powder snow)
 */
const coldVariant = (c: SpawnCheck) => {
  const can = c.monster();
  if (c.biomeTag('spawns_cold_variants_underground')) return can;
  let dy = 1; while (c.block(0, dy, 0) === 'powder_snow') dy++;
  return can && c.seeSky(0, dy - 1, 0);
};

// VillagerType.byBiome: the look of villagers (and zombie villagers) from the biome they come from
const VILLAGER_TYPES: Record<string, string> = {
  badlands: 'desert', desert: 'desert', eroded_badlands: 'desert', wooded_badlands: 'desert',
  bamboo_jungle: 'jungle', jungle: 'jungle', sparse_jungle: 'jungle',
  savanna_plateau: 'savanna', savanna: 'savanna', windswept_savanna: 'savanna',
  deep_frozen_ocean: 'snow', frozen_ocean: 'snow', frozen_river: 'snow', ice_spikes: 'snow', snowy_beach: 'snow', snowy_taiga: 'snow', snowy_plains: 'snow',
  grove: 'snow', snowy_slopes: 'snow', frozen_peaks: 'snow', jagged_peaks: 'snow', ice_caves: 'snow',
  swamp: 'swamp', mangrove_swamp: 'swamp',
  old_growth_spruce_taiga: 'taiga', old_growth_pine_taiga: 'taiga', taiga: 'taiga', windswept_forest: 'taiga', windswept_gravelly_hills: 'taiga', windswept_hills: 'taiga',
};
export const villagerType = (biome: string) => VILLAGER_TYPES[biome] ?? 'plains';
export const PROFESSIONS = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith'];

// ---------------- the drowned
/** Drowned: swims after what it hunts in the water, goes back into the water by day and onto land at night */
class Drowned extends MobClass {
  searchingForLand = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.moveCtl = new DrownedMoveControl(this); this.malusOverride.set(PT.WATER, 0); this.nav.amphibious = true; }
  /** Drowned.okTarget: by day only what is in the water */
  okTarget(): boolean { const t = this.target; return !!t && (!this.world.brightOutside() || targetInWater(this)); }
  wantsToSwim(): boolean { return this.searchingForLand || (!!this.target && targetInWater(this)); }
  /** Drowned.updateSwimming: it swims under water when it wants to */
  swimmingNow(): boolean { return this.underWater && this.wantsToSwim(); }
  /** Entity.isUnderWater */
  get underWater(): boolean { return this.eyeInWater; }
  /** Drowned.performRangedAttack: a trident like the one it holds is thrown (and it keeps its own) */
  throwAt(t: Target) {
    this.world.throwTrident(this, t);
    this.playSound('entity.drowned.shoot', 1, 1 / (this.rnd.float() * 0.4 + 0.8));
  }
  protected travel() {
    // Drowned.travelInWater: swimming it keeps its way, otherwise it moves as anyone does in water
    if (this.inWater && this.underWater && this.wantsToSwim() && !this.vehicle) {
      this.moveRelative(f(0.01), this.xxa, this.yya, this.zza);
      this.move(this.vx, this.vy, this.vz);
      this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
      return;
    }
    super.travel();
  }
  tick() {
    super.tick();
    // LivingEntity.updateSwimAmount for the swimming pose
    const d = this.data, swim = this.underWater && this.wantsToSwim();
    d.swimO = d.swim ?? 0; d.swim = swim ? Math.min(1, (d.swim ?? 0) + 0.09) : Math.max(0, (d.swim ?? 0) - 0.09);
  }
}
/** is the drowned's target (the player or a mob) in water */
function targetInWater(m: Mob): boolean {
  const t = m.target; if (!t) return false;
  if (!t.isPlayer) return (t as Mob).inWater;
  const w = m.world; return (w.info.fluid[w.getState(Math.floor(t.x), Math.floor(t.y), Math.floor(t.z))] & 3) === 1;
}
class DrownedMoveControl extends MoveControl {
  constructor(private d: Drowned) { super(d); }
  tick() {
    const d = this.d, t = d.target;
    if (d.wantsToSwim() && d.inWater) {
      if ((t && t.y > d.y) || d.searchingForLand) d.vy += 0.002;
      if (!this.hasWanted() || d.nav.isDone()) { d.setSpeed(0); return; }
      const [wx, wy, wz] = this.wanted();
      const xd = wx - d.x, zd = wz - d.z, dd = Math.sqrt(xd * xd + (wy - d.y) ** 2 + zd * zd), yd = (wy - d.y) / dd;
      d.yRot = this.rotlerpPublic(d.yRot, f((Math.atan2(zd, xd) * 180) / Math.PI) - 90, 90); d.yBodyRot = d.yRot;
      const target = f(this.speedModifier() * d.speedAttr), speed = f(d.speed + 0.125 * (target - d.speed));
      d.setSpeed(speed);
      d.vx += speed * xd * 0.005; d.vy += speed * yd * 0.1; d.vz += speed * zd * 0.005;
      this.clearWanted();
    } else {
      if (!d.onGround) d.vy -= 0.008;
      super.tick();
    }
  }
}
/** Drowned.DrownedGoToWaterGoal: by day, back into the water within ten blocks */
class DrownedGoToWaterGoal extends Goal {
  private p = [0, 0, 0];
  constructor(private m: Mob, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.m, w = m.world;
    if (!w.brightOutside() || m.inWater) return false;
    const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let i = 0; i < 10; i++) {
      const x = bx + m.rnd.int(20) - 10, y = by + 2 - m.rnd.int(8), z = bz + m.rnd.int(20) - 10;
      if (w.blocks.name(w.getState(x, y, z)) === 'water') { this.p = [x + 0.5, y, z + 0.5]; return true; }
    }
    return false;
  }
  canContinue() { return !this.m.nav.isDone(); }
  start() { this.m.nav.moveTo(this.p[0], this.p[1], this.p[2], this.speed); }
}
/** Drowned.DrownedGoToBeachGoal (a MoveToBlockGoal): at night, from near the surface onto a block with room above it */
class DrownedGoToBeachGoal extends Goal {
  private p: number[] | null = null; private next = 0; private tries = 0;
  constructor(private m: Drowned, private speed: number) { super(); this.flags = MOVE | 4; }
  private valid(x: number, y: number, z: number): boolean {
    const w = this.m.world, info = w.info, air = (s: number) => s === 0 || (info.flags[s] & 1) !== 0;
    return air(w.getState(x, y + 1, z)) && air(w.getState(x, y + 2, z)) && (info.flags[w.getState(x, y, z)] & 8192) !== 0;
  }
  canUse() {
    const m = this.m;
    if (this.next > 0) { this.next--; return false; }
    this.next = 200 + m.rnd.int(200) >> 1;
    if (m.world.brightOutside() || !m.inWater || m.y < 63 - 3) return false;
    // MoveToBlockGoal.findNearestBlock: rings outwards within 8 blocks, 2 up and down
    const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let dy = 0; dy <= 2; dy = dy > 0 ? -dy : 1 - dy) for (let r = 0; r < 8; r++) for (let dx = 0; dx <= r; dx = dx > 0 ? -dx : 1 - dx) for (let dz = dx < r && dx > -r ? r : 0; dz <= r; dz = dz > 0 ? -dz : 1 - dz) {
      if (this.valid(bx + dx, by + dy - 1, bz + dz)) { this.p = [bx + dx, by + dy - 1, bz + dz]; return true; }
    }
    return false;
  }
  canContinue() { return !!this.p && this.tries <= 1200 && !this.m.nav.isDone() && this.valid(this.p[0], this.p[1], this.p[2]); }
  start() { this.m.searchingForLand = false; this.tries = 0; const p = this.p!; this.m.nav.moveTo(p[0] + 0.5, p[1] + 1, p[2] + 0.5, this.speed); }
  tick() { this.tries++; }
}
/** Drowned.DrownedSwimUpGoal: at night, up towards the surface */
class DrownedSwimUpGoal extends Goal {
  private stuck = false;
  constructor(private m: Drowned, private speed: number) { super(); }
  canUse() { const m = this.m; return !m.world.brightOutside() && m.inWater && m.y < 63 - 2; }
  canContinue() { return this.canUse() && !this.stuck; }
  start() { this.m.searchingForLand = true; this.stuck = false; }
  stop() { this.m.searchingForLand = false; }
  tick() {
    const m = this.m;
    if (m.y < 63 - 1 && (m.nav.isDone() || m.nav.closeToTarget(4))) {
      const p = defaultRandomPosTowards(m, 4, 8, m.x, 63 - 1, m.z, Math.PI / 2);
      if (!p) { this.stuck = true; return; }
      m.nav.moveTo(p[0], p[1], p[2], this.speed);
    }
  }
}
/** Drowned.DrownedAttackGoal: as a zombie's, while the target is fair game */
/** Drowned.DrownedTridentAttackGoal: one that holds a trident keeps it raised and throws it every two seconds from ten blocks */
class DrownedTridentAttackGoal extends RangedAttackGoal {
  constructor(private d: Drowned) { super(d, 1, 40, 40, 10); }
  canUse() { return super.canUse() && this.d.hand === 'trident'; }
  start() { super.start(); this.d.aggressive = true; this.d.startUsing(); }
  stop() { super.stop(); this.d.stopUsing(); this.d.aggressive = false; }
}
class DrownedAttackGoal extends ZombieAttackGoal {
  canUse() { return super.canUse() && (this.mob as Drowned).okTarget(); }
  canContinue() { return super.canContinue() && (this.mob as Drowned).okTarget(); }
}

// ---------------- the frostbite (26.4)
/**
 * RangedZombie and Frostbite: a zombie of the cold that throws ice balls from up to sixteen blocks while it holds one (until it
 * is close: within three blocks once throwing, five before), strikes with frost, and walks through powder snow
 */
class Frostbite extends MobClass {
  /** RangedZombie.isRanged: the throwing goal is running */
  isRanged = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.malusOverride.set(PT.POWDER_SNOW, 0); this.malusOverride.set(PT.ON_TOP_OF_POWDER_SNOW, 0); }
  /**
   * RangedZombie.shouldDoRangedAttack: an ice ball in hand and the target in range; far enough, or not within reach of a blow
   * while no path gets there
   */
  shouldDoRangedAttack(): boolean {
    if (this.hand !== 'ice_ball') return false;
    const t = this.target; if (!t || !t.alive) return false;
    const d = this.distSq(t.x, t.y, t.z);
    if (d > 16 * 16) return false;
    if (d >= (this.isRanged ? 9 : 25)) return true;
    if (this.inMeleeRange(t)) return false;
    const path = this.nav.path ?? this.nav.createPath(t.x, t.y, t.z, 0);
    return !!path && path.target[0] === Math.floor(t.x) && path.target[1] === Math.floor(t.y) && path.target[2] === Math.floor(t.z) && !path.reached;
  }
  /**
   * RangedZombie.performRangedAttack: an ice ball like the one it holds, from just under its eyes at a third of the target's
   * height, lifted by the distance (Projectile.getTrajectoryCorrectionFactor: four times its gravity); Frostbite: the arm swings
   */
  throwAt(t: Target) {
    const y0 = this.eyeY - f(0.1), xd = t.x - this.x, yd = t.y + t.height * f(0.33333334) - y0, zd = t.z - this.z, dist = Math.sqrt(xd * xd + zd * zd);
    this.world.throwProjectile?.(this, 'ice_ball', this.x, y0, this.z, xd, yd + dist * (0.03 * 4), zd, 1.6, rangedUncertainty(this));
    this.playSound('entity.frostbite.throw', 1, 0.4 / (this.rnd.float() * 0.4 + 0.8));
    this.swingTime = 0;
  }
}
/** RangedZombie.RangedZombieRangedAttackGoal: while it should throw (the Frostbite's goes on closing in while in range) */
class RangedZombieRangedAttackGoal extends RangedAttackGoal {
  constructor(private z: Frostbite, min: () => number, max: () => number, radius: number, private stopInRange: boolean) { super(z, 1, min, max, radius); }
  canUse() { return super.canUse() && this.z.shouldDoRangedAttack(); }
  canContinue() { return super.canContinue() && this.z.shouldDoRangedAttack(); }
  start() { super.start(); this.z.aggressive = true; this.z.isRanged = true; }
  stop() { super.stop(); this.z.aggressive = false; this.z.isRanged = false; }
  protected stopWhenInRange() { return this.stopInRange; }
}
/** Frostbite.getRangedAttackIntervalMin and Max: a throw every one to two seconds, three on Easy, a quicker one on Hard */
const frostbiteInterval = (m: Mob, max: boolean) => { const d = m.world.difficultyId(); return Math.trunc(20 * (d === 1 ? 3 : d === 3 ? (max ? 1.5 : 0.75) : max ? 2 : 1)); };

export function monsters(base: Record<string, MobDef>): Record<string, MobDef> {
  const zombie = base.zombie, skeleton = base.skeleton, spider = base.spider;
  return {
    husk: {
      ...zombie, type: 'husk', family: 'zombie', sunSensitive: false, sounds: sounds('husk'), drownsInto: 'zombie', drownEvent: 1041, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.825,
      // (26.4: frozen through it turns into a zombie too, with the same sound)
      freezesInto: 'zombie', freezeEvent: 1041,
      // Husk.doHurtTarget: with empty hands its blow brings hunger
      onHit: (m, t) => { if (!m.hand) m.world.giveEffect(t, { id: 'hunger', dur: 140 * Math.trunc(m.world.difficulty()), amp: 0 }); },
      spawnRule: surface,
      // Husk.finalizeSpawn: one in ten that spawns by itself where a camel husk fits takes an iron spear and rides one, with a parched behind
      finalize: (m, _biome, _group, reason) => {
        if (reason !== 'natural' || m.baby) return;
        const w = m.world, hw = 0.85, box = [m.x - hw, m.y, m.z - hw, m.x + hw, m.y + 2.375, m.z + hw];
        if (!m.noCollisionAt(box) || !(m.rnd.float() < 0.1)) return;
        m.hand = 'iron_spear'; m.data.handEnch = undefined;
        const c = w.spawn('camel_husk', m.x, m.y, m.z, false, 'natural'); if (!c) return;
        w.ride?.(m, c);
        const p = w.spawn('parched', m.x, m.y, m.z, false, 'natural'); if (!p) return;
        p.setRot(m.yRot); w.ride?.(p, c);
      },
    },
    // (26.4: seven seconds in powder snow turn a zombie into a frostbite)
    zombie: { ...zombie, drownsInto: 'drowned', freezesInto: 'frostbite', freezeEvent: 1056 },
    frostbite: {
      ...zombie, type: 'frostbite', family: 'zombie', maxHealth: 24, speed: f(0.21), sounds: sounds('frostbite'), create: (w, d) => new Frostbite(w, d),
      drownsInto: 'zombie', drownEvent: 1057, freezesInto: undefined, freeInPowderSnow: true, preferredWeapons: 'frostbite_preferred_weapons',
      // Frostbite.doHurtTarget: a zombie's blow (Zombie.doHurtTarget), and one that lands freezes for three seconds
      onHit: (m, t) => { zombie.onHit?.(m, t); m.world.giveEffect(t, { id: 'freezing', dur: 60, amp: 0 }, m); },
      // Zombie.finalizeSpawn with Frostbite.populateDefaultEquipmentSlots: no armour nor weapons, one in four holds an ice ball
      // (a frostbite that a change of kind makes is not dressed again: Mobs.convert does not equip)
      equip: (m) => {
        if (m.rnd.float() < 0.55 * m.specialMultiplier()) m.data.pickUpLoot = true;
        if (m.rnd.float() > 0.75) { m.hand = 'ice_ball'; m.data.handStack = { id: 'ice_ball', count: 1 }; }
        m.enchantEquipment();
        zombieAttributes(m);
      },
      // Monster.checkColdVariantSpawnRules
      spawnRule: (c) => coldVariant(c),
      goals: (m) => {
        const fb = m as Frostbite;
        // Zombie.registerGoals with Frostbite.addBehaviourGoals: ice balls from sixteen blocks, blows every second and a half
        m.goals.add(4, new ZombieAttackTurtleEggGoal(m, 1.0, 3)); zombieDoorGoal(m); m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
        m.goals.add(1, new RangedZombieRangedAttackGoal(fb, () => frostbiteInterval(m, false), () => frostbiteInterval(m, true), 16, false));
        m.goals.add(2, new ZombieAttackGoal(m, 1.0, false, 30)); m.goals.add(3, new RandomStrollGoal(m, 1.0));
        m.targets.add(1, new HurtByTargetGoal(m, true)); m.targets.add(2, new PlayerTargetGoal(m));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'villager' || o.def.type === 'wandering_trader', false));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true));
        m.targets.add(5, new NearestMobTargetGoal(m, (o) => o.def.type === 'turtle' && o.baby && !o.inWater, true));
      },
    },
    // Giant: a zombie six times the size with no goals at all (Mob.registerGoals adds none); only commands bring one
    giant: {
      ...zombie, type: 'giant', family: 'zombie', width: 3.6, height: 12, eye: 10.44, shadow: 3, maxHealth: 100, speed: 0.5, attackDamage: 50, followRange: 16, armor: 0,
      sunSensitive: false, ageable: false, fixedAge: false, sounds: { ambient: '', hurt: 'entity.hostile.hurt', death: 'entity.hostile.death', step: '' },
      onHit: undefined, onHurt: undefined, tick: undefined, equip: undefined, finalize: undefined, drownsInto: undefined, spawnRule: undefined,
      goals: () => {},
    },
    zombie_villager: {
      ...zombie, type: 'zombie_villager', family: 'zombie', sounds: sounds('zombie_villager'), drownsInto: 'drowned',
      // ZombieVillager.finalizeSpawn: the look of the biome and a random trade
      finalize: (m, biome) => { m.data.vtype = villagerType(biome); m.data.prof = PROFESSIONS[m.rnd.int(PROFESSIONS.length)]; },
    },
    drowned: {
      ...zombie, type: 'drowned', family: 'zombie', stepHeight: 1, placement: 'water', drownsInto: undefined, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.775,
      // (26.4: frozen through it turns back into a zombie)
      freezesInto: 'zombie', freezeEvent: 1058, preferredWeapons: 'drowned_preferred_weapons',
      sounds: sounds('drowned'), create: (w, d) => new Drowned(w, d),
      sound: (m, kind) => (m.inWater ? `entity.drowned.${kind === 'ambient' ? 'ambient_water' : kind + '_water'}` : `entity.drowned.${kind}`),
      // Drowned.populateDefaultEquipmentSlots: one in ten holds a trident or a fishing rod; a few carry a nautilus shell
      equip: (m) => { if (m.rnd.float() > 0.9) m.hand = m.rnd.int(16) < 10 ? 'trident' : 'fishing_rod'; if (m.rnd.float() < 0.03) m.data.offhand = 'nautilus_shell'; zombieAttributes(m); },
      // Drowned.finalizeSpawn: a grown one with a trident, spawned in the sea or with a structure, rides a zombie nautilus one
      // time in two (not in rivers: MORE_FREQUENT_DROWNED_SPAWNS)
      finalize: (m, biome, _g, reason) => {
        if (!(reason === 'natural' || reason === 'structure') || m.hand !== 'trident' || !(m.rnd.float() < 0.5) || m.baby || biome === 'river' || biome === 'frozen_river') return;
        const z = m.world.spawn('zombie_nautilus', m.x, m.y, m.z, false, reason);
        if (z) { z.setRot(m.yRot); if (reason === 'structure') z.data.persistent = true; m.world.ride?.(m, z); }
      },
      // Drowned.checkDrownedSpawnRules: in water over water, deep in the sea or (more often) in rivers
      spawnRule: (c) => {
        if (c.fluid(0, -1, 0) !== 1) return false;
        const can = c.dark() && c.fluid(0, 0, 0) === 1;
        return c.biome === 'river' || c.biome === 'frozen_river' ? c.rnd(15) === 0 && can : c.rnd(40) === 0 && c.y < c.seaLevel - 5 && can;
      },
      goals: (m) => {
        const d = m as Drowned;
        m.goals.add(4, new ZombieAttackTurtleEggGoal(m, 1.0, 3)); zombieDoorGoal(m);
        m.goals.add(1, new DrownedGoToWaterGoal(m, 1)); m.goals.add(2, new DrownedTridentAttackGoal(d)); m.goals.add(2, new DrownedAttackGoal(m, 1, false)); m.goals.add(5, new DrownedGoToBeachGoal(d, 1));
        m.goals.add(6, new DrownedSwimUpGoal(d, 1)); m.goals.add(7, new RandomStrollGoal(m, 1)); m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
        // (HurtByTargetGoal(Drowned): not one hit by another drowned's trident)
        m.targets.add(1, new HurtByTargetGoal(m, true, (t) => !(t instanceof MobClass && t.def.type === 'drowned'))); m.targets.add(2, new PlayerTargetGoal(m, () => !m.world.brightOutside() || targetInWaterOf(m)));
        // Drowned.addBehaviourGoals: villagers (sensed through walls), iron golems, axolotls (not one playing dead), young turtles on land
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'villager' || o.def.type === 'wandering_trader', false));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'iron_golem', true));
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'axolotl' && !((o.data.playDead ?? 0) > 0), true));
        m.targets.add(5, new NearestMobTargetGoal(m, (o) => o.def.type === 'turtle' && o.baby && !o.inWater, true));
      },
    },
    stray: {
      ...skeleton, freezesInto: undefined, type: 'stray', family: 'skeleton', sounds: sounds('stray'), arrowEffects: [{ id: 'slowness', dur: 600, amp: 0 }],
      // Monster.checkColdVariantSpawnRules (26.4, was Stray.checkStraySpawnRules)
      spawnRule: (c) => coldVariant(c),
    },
    bogged: {
      ...skeleton, freezesInto: undefined, type: 'bogged', family: 'skeleton', maxHealth: 16, sounds: sounds('bogged'), attackInterval: 70, arrowEffects: [{ id: 'poison', dur: 100, amp: 0 }],
      // (shears take its mushrooms: Mobs.shear)
    },
    parched: { ...skeleton, freezesInto: undefined, type: 'parched', family: 'skeleton', maxHealth: 16, sounds: sounds('parched'), attackInterval: 70, spawnRule: surface, arrowEffects: [{ id: 'weakness', dur: 600, amp: 0 }] },
    // CaveSpider.doHurtTarget: seven seconds of poison on Normal, fifteen on Hard
    cave_spider: { ...spider, type: 'cave_spider', family: 'spider', seat: undefined, width: 0.7, height: 0.5, eye: 0.45, babyWidth: 0.7, babyHeight: 0.5, babyEye: 0.45, maxHealth: 12, shadow: 0.56, onHit: (m, t) => { const secs = [0, 0, 7, 15][m.world.difficultyId()]; if (secs > 0) m.world.giveEffect(t, { id: 'poison', dur: secs * 20, amp: 0 }); } },
  };
}
/** the player is in water (for the drowned's choice of targets) */
function targetInWaterOf(m: Mob): boolean { const p = m.world.player, w = m.world; return (w.info.fluid[w.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] & 3) === 1; }
