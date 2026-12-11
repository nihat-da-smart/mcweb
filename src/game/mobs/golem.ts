// Iron golems (IronGolem): the guards of villages. They walk about the village, hit monsters (never creepers) so hard they
// fly up, turn on a player the villagers hate, crack as they are hurt and are mended with iron ingots, and now and then
// hold out a poppy to a villager. Villagers that slept lately and panic or gossip together call one up when none is near;
// players build them from iron blocks under a carved pumpkin.
import { isVillagePoi } from '../poi';
import { Mob, MobDef, MobWorld, HurtSource, Target } from './entity';
import { Goal, MOVE, LOOK, MeleeAttackGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, NearestMobTargetGoal, WaterAvoidingRandomStrollGoal, landRandomPos, defaultRandomPosTowards } from './goals';
import { RangedAttackGoal } from './witch';
import { Villager } from './villager';
import { CopperGolem } from './coppergolem';

type P3 = [number, number, number];

export class IronGolem extends Mob {
  /** attackAnimationTick: the arms swing up for half a second after a blow */
  attackTick = 0;
  /** offerFlowerTick: how long it still holds out the poppy */
  flowerTick = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get playerCreated(): boolean { return !!this.data.playerCreated; }
  /** IronGolem.getCrackiness: none above three quarters of its health, then low, medium, high */
  crackiness(): number { const f = this.health / this.def.maxHealth; return f < 0.25 ? 3 : f < 0.5 ? 2 : f < 0.75 ? 1 : 0; }
  protected aiStep() {
    super.aiStep();
    if (this.attackTick > 0) this.attackTick--;
    if (this.flowerTick > 0) this.flowerTick--;
  }
  /** IronGolem.doHurtTarget: half the attack strength plus up to all of it, and the target is thrown upwards */
  attackTarget(t: Target): boolean {
    this.attackTick = 10; this.swingTime = 0;
    const base = this.def.attackDamage ?? 15, dmg = Math.trunc(base) > 0 ? base / 2 + this.rnd.int(Math.trunc(base)) : base;
    const src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
    const hit = t.isPlayer ? this.world.hurtPlayer('mob', dmg, src) : (t as Mob).hurt('mob', dmg, src);
    if (hit) {
      if (t.isPlayer) this.world.launchPlayer?.(0.4);
      else { const m = t as Mob; m.vy += 0.4 * Math.max(0, 1 - m.kbResist()); }
    }
    this.playSound('entity.iron_golem.attack', 1, 1);
    return hit;
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const before = this.crackiness(), r = super.hurt(type, amount, src);
    // IronGolem.hurtServer: a new crack is heard
    if (r && this.alive && this.crackiness() !== before) this.playSound('entity.iron_golem.damage', 1, 1);
    return r;
  }
  /** IronGolem.mobInteract: an iron ingot mends a quarter of its health */
  repair(): boolean {
    if (this.health >= this.def.maxHealth) return false;
    const before = this.health;
    this.health = Math.min(this.def.maxHealth, this.health + 25);
    if (this.health === before) return false;
    this.playSound('entity.iron_golem.repair', 1, 1 + (this.rnd.float() - this.rnd.float()) * 0.2);
    return true;
  }
  /** IronGolem.playStepSound */
  protected playStepSound() { this.playSound('entity.iron_golem.step', 1, 1); }
  /** AbstractGolem.removeWhenFarAway: golems stay */
  despawns(): boolean { return false; }
  /** IronGolem.canAttackType: never creepers, and never players when a player built it */
  canTarget(t: Target): boolean { return !(t.isPlayer && this.playerCreated) && !(!t.isPlayer && (t as Mob).def.type === 'creeper'); }
}

/** MoveTowardsTargetGoal: towards a target up to 32 blocks off, by a spot on the way */
class MoveTowardsTargetGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private m: Mob, private speed: number, private within: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.m, t = m.target; if (!t || m.distSq(t.x, t.y, t.z) > this.within * this.within) return false;
    const p = defaultRandomPosTowards(m, 16, 7, t.x, t.y, t.z, Math.PI / 2); if (!p) return false;
    this.pos = p; return true;
  }
  canContinue() { const m = this.m, t = m.target; return !m.nav.isDone() && !!t && t.alive && m.distSq(t.x, t.y, t.z) < this.within * this.within; }
  start() { this.m.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
  stop() { this.m.target = null; }
}
/** the points of interest nearest a mob (the village it belongs to) */
function poiNear(m: Mob, r: number) { return m.world.villagers?.pois.near(isVillagePoi, m.x, m.y, m.z, r) ?? []; }
/** Level.isVillage: within a section of one with a point of interest */
function inVillage(m: Mob): boolean {
  const sx = Math.floor(m.x) >> 4, sy = Math.floor(m.y) >> 4, sz = Math.floor(m.z) >> 4;
  return poiNear(m, 40).some((p) => Math.max(Math.abs((p.x >> 4) - sx), Math.abs((p.y >> 4) - sy), Math.abs((p.z >> 4) - sz)) <= 1);
}
/** MoveBackToVillageGoal and GolemRandomStrollInVillageGoal: about the village, back towards it when it strays */
class VillageStrollGoal extends Goal {
  private pos: P3 = [0, 0, 0];
  constructor(private m: Mob, private speed: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.m;
    if (m.rnd.int(60) !== 0) return false;
    let p: P3 | null;
    if (inVillage(m)) {
      // GolemRandomStrollInVillageGoal: a spot near a villager, or in the village
      const vs = m.world.mobs.filter((o) => o instanceof Villager && o.alive && o.distSq(m.x, m.y, m.z) < 32 * 32);
      const v = vs.length && m.rnd.int(2) === 0 ? vs[m.rnd.int(vs.length)] : null;
      p = v ? defaultRandomPosTowards(m, 10, 7, v.x, v.y, v.z, Math.PI / 2) : landRandomPos(m, 10, 7);
    } else {
      const q = poiNear(m, 64)[0];
      p = q ? defaultRandomPosTowards(m, 10, 7, q.x + 0.5, q.y, q.z + 0.5, Math.PI / 2) : landRandomPos(m, 10, 7);
    }
    if (!p) return false;
    this.pos = p; return true;
  }
  canContinue() { return !this.m.nav.isDone(); }
  start() { this.m.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
}
/**
 * OfferFlowerGoal: in the day, once in a long while, a poppy held out for twenty seconds to the nearest villager or copper
 * golem (candidate_for_iron_golem_gift) within six blocks; a copper golem still close at the end takes it for its antenna
 */
class OfferFlowerGoal extends Goal {
  private v: Mob | null = null; private time = 0;
  constructor(private g: IronGolem) { super(); this.flags = MOVE | LOOK; }
  /** getGolemBoundingBox: its box grown six blocks across and two up and down */
  private near(o: Mob): boolean {
    const g = this.g, a = g.box(), b = o.box();
    return b[0] < a[3] + 6 && b[3] > a[0] - 6 && b[1] < a[4] + 2 && b[4] > a[1] - 2 && b[2] < a[5] + 6 && b[5] > a[2] - 6;
  }
  canUse() {
    const g = this.g; if (!g.world.brightOutside() || g.rnd.int(8000) !== 0) return false;
    let best: Mob | null = null, bd = Infinity;
    for (const o of g.world.mobs) {
      if (!(o instanceof Villager || o instanceof CopperGolem) || !o.alive || !this.near(o)) continue;
      const d = o.distSq(g.x, g.y, g.z); if (d <= 36 && d < bd) { bd = d; best = o; }
    }
    this.v = best;
    return !!this.v;
  }
  canContinue() { return this.time > 0; }
  start() { this.time = 400; this.g.flowerTick = 400; }
  stop() {
    this.g.flowerTick = 0;
    if (this.time === 0 && this.v instanceof CopperGolem && this.v.alive && !this.v.antenna && this.near(this.v)) this.v.takeFlower();
    this.v = null;
  }
  tick() { const v = this.v; if (v) this.g.lookCtl.setLookAt(v.x, v.eyeY, v.z, 30, 30); this.time--; }
}
/** DefendVillageTargetGoal: a player whom a villager nearby hates (reputation -100 or worse) */
class DefendVillageTargetGoal extends Goal {
  constructor(private g: IronGolem) { super(); this.flags = 8; }
  canUse() {
    const g = this.g, p = g.world.player; if (!p.alive || p.creative || g.playerCreated) return false;
    if (Math.abs(p.x - g.x) > 10 + g.width || Math.abs(p.y - g.y) > 8 + g.height || Math.abs(p.z - g.z) > 10 + g.width) return false;
    return g.world.mobs.some((o) => o instanceof Villager && o.alive && Math.abs(o.x - g.x) < 10.7 && Math.abs(o.y - g.y) < 10.7 && Math.abs(o.z - g.z) < 10.7 && o.reputation() <= -100);
  }
  canContinue() { const g = this.g, p = g.world.player; return p.alive && !p.creative && g.target === p && g.distSq(p.x, p.y, p.z) < g.followRange * g.followRange; }
  start() { this.g.target = this.g.world.player; }
  stop() { this.g.target = null; }
}

/**
 * Snow golems (SnowGolem): built from two snow blocks under a carved pumpkin; they throw snowballs at monsters, leave snow
 * where they walk, melt in hot biomes and in water or rain, and lose their pumpkin to shears
 */
export class SnowGolem extends Mob {
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get hasPumpkin(): boolean { return this.data.pumpkin !== false; }
  /** SnowGolem.performRangedAttack: a snowball at speed 1.6 a little above the target's eyes, and the shooting sound */
  throwAt(t: Target) {
    const dx = t.x - this.x, dz = t.z - this.z, yd = t.eyeY - Math.fround(1.1), yo = Math.sqrt(dx * dx + dz * dz) * Math.fround(0.2), y0 = this.eyeY - Math.fround(0.1);
    this.world.throwProjectile?.(this, 'snowball', this.x, y0, this.z, dx, yd + yo - y0, dz, 1.6, 12);
    this.playSound('entity.snow_golem.shoot', 1, 0.4 / (this.rnd.float() * 0.4 + 0.8));
  }
  protected aiStep() {
    super.aiStep();
    if (!this.alive) return;
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    // SnowGolem.aiStep: in the snow_golem_melts biomes it burns away; water and rain hurt it too (isSensitiveToWater)
    if (w.biomeTag?.(w.biomeAt(bx, by, bz), 'snow_golem_melts')) this.hurt('on_fire', 1);
    if (this.inWater || w.inRain(this.x, this.y, this.z, this.y + this.height)) this.hurt('drown', 1);
    if (!w.mobGriefing()) return;
    // snow on the four corners of its feet, where snow can lie
    for (let i = 0; i < 4; i++) {
      const x = Math.floor(this.x + ((i % 2) * 2 - 1) * 0.25), z = Math.floor(this.z + ((Math.floor(i / 2) % 2) * 2 - 1) * 0.25);
      if (w.blocks.name(w.getState(x, by, z)) === 'air' && w.canSurvive?.(x, by, z, 'snow')) { const snow = w.blocks.id('snow'); w.setBlock(x, by, z, snow); w.gameEvent?.('block_place', x + 0.5, by + 0.5, z + 0.5, this, snow); }
    }
  }
  /** SnowGolem.shear: the pumpkin comes off */
  shear(): boolean {
    if (!this.hasPumpkin || !this.alive) return false;
    this.playSound('entity.snow_golem.shear', 1, 1);
    this.data.pumpkin = false;
    this.world.spawnItem(this.x, this.y + this.def.eye, this.z, { id: 'carved_pumpkin', count: 1 });
    return true;
  }
  despawns(): boolean { return false; }
}

export function golems(): Record<string, MobDef> {
  return {
    snow_golem: {
      type: 'snow_golem', shadow: 0.5, width: 0.7, height: 1.9, eye: 1.7, babyWidth: 0.7, babyHeight: 1.9, babyEye: 1.7, maxHealth: 4, speed: 0.2, category: 'misc', ageable: false, food: '',
      sounds: { ambient: 'entity.snow_golem.ambient', hurt: 'entity.snow_golem.hurt', death: 'entity.snow_golem.death' },
      create: (w, d) => new SnowGolem(w, d),
      goals: (m) => {
        const g = m as SnowGolem;
        m.goals.add(1, new RangedAttackGoal(g, 1.25, 20, 20, 10)); m.goals.add(2, new WaterAvoidingRandomStrollGoal(m, 1.0, 1.0000001e-5));
        m.goals.add(3, new LookAtPlayerGoal(m, 6)); m.goals.add(4, new RandomLookAroundGoal(m));
        // the monsters about (Enemy)
        m.targets.add(1, new NearestMobTargetGoal(m, (o) => !!o.def.monster, true, 10));
      },
    },
    iron_golem: {
      type: 'iron_golem', shadow: 0.7, width: 1.4, height: 2.7, eye: 2.295, babyWidth: 1.4, babyHeight: 2.7, babyEye: 2.295, maxHealth: 100, speed: 0.25, attackDamage: 15,
      stepHeight: 1, knockbackResistance: 1, fallImmune: true, noDrown: true, category: 'misc', ageable: false, food: '',
      sounds: { ambient: '', hurt: 'entity.iron_golem.hurt', death: 'entity.iron_golem.death', step: 'entity.iron_golem.step' },
      create: (w, d) => new IronGolem(w, d),
      goals: (m) => {
        const g = m as IronGolem;
        m.goals.add(1, new MeleeAttackGoal(m, 1.0, true)); m.goals.add(2, new MoveTowardsTargetGoal(m, 0.9, 32)); m.goals.add(4, new VillageStrollGoal(m, 0.6));
        m.goals.add(5, new OfferFlowerGoal(g)); m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
        m.targets.add(1, new DefendVillageTargetGoal(g)); m.targets.add(2, new HurtByTargetGoal(m, false, (t) => g.canTarget(t)));
        // the monsters about (Enemy, but not creepers)
        m.targets.add(3, new NearestMobTargetGoal(m, (o) => !!o.def.monster && o.def.type !== 'creeper', false, 5));
      },
    },
  };
}
