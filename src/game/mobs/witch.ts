// Witch: throws splash potions (slowness from afar, poison at full health, now and then weakness up close, harming otherwise)
// and drinks her own: water breathing under water, fire resistance when burning, healing when hurt, swiftness to catch up.
import type { Mod } from '../attributes';
import { Mob, MobDef, MobWorld, HurtSource, Target } from './entity';
import { Goal, MOVE, LOOK, FloatGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal } from './goals';
import { Raider, isRaider, LongDistancePatrolGoal, ObtainRaidLeaderBannerGoal, PathfindToRaidGoal, RaiderMoveThroughVillageGoal, RaiderCelebrationGoal } from './raider';
import { potionEffects } from '../effects';
import { IS_FIRE } from '../combat';

/** the damage_type tag witch_resistant_to */
const RESISTANT = new Set(['magic', 'indirect_magic', 'sonic_boom', 'thorns']);

export class Witch extends Raider {
  /** ticks left drinking the potion in her hand */
  usingTime = 0;
  /** NearestHealableRaiderTargetGoal's cooldown: she goes after players only once it has run out */
  healCooldown = 0;
  private src: HurtSource | null = null;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  canBeLeader(): boolean { return false; }
  celebrateSound() { return 'entity.witch.celebrate'; }
  /** DATA_USING_ITEM */
  get drinking(): boolean { return !!this.data.drinking; }
  /** the drinking modifier takes 0.25 off her speed: she stands still to drink */
  speedMods(): Mod[] { return this.drinking ? [{ amount: -0.25, operation: 'add_value' }] : []; }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { this.src = src; try { return super.hurt(type, amount, src); } finally { this.src = null; } }
  protected actuallyHurt(type: string, amount: number, src?: HurtSource | null) {
    // Witch.getDamageAfterMagicAbsorb: nothing from her own potions, and magic does only 15 % of its harm
    if (this.src?.by === this) amount = 0;
    if (RESISTANT.has(type)) amount *= 0.15;
    super.actuallyHurt(type, amount, src);
  }
  protected aiStep() {
    if (this.alive) {
      if (this.healCooldown > 0) this.healCooldown--;
      if (this.drinking) {
        if (this.usingTime-- <= 0) {
          const p = this.data.potion as string | undefined; this.hand = null; this.data.potion = undefined; this.data.drinking = undefined;
          if (p) for (const [id, dur, amp] of potionEffects(p)) this.effects.add({ id, dur, amp });
          this.gameEvent('drink');
        }
      } else {
        let potion: string | null = null;
        const recentFire = !!this.recentDamage() && IS_FIRE.has(this.recentDamage()!);
        if (this.rnd.float() < 0.15 && this.eyeInWater && !this.effects.has('water_breathing')) potion = 'water_breathing';
        else if (this.rnd.float() < 0.15 && (this.fireTicks > 0 || recentFire) && !this.effects.has('fire_resistance')) potion = 'fire_resistance';
        else if (this.rnd.float() < 0.05 && this.health < this.maxHealth) potion = 'healing';
        else if (this.rnd.float() < 0.5 && this.target && !this.effects.has('speed') && this.distSq(this.target.x, this.target.y, this.target.z) > 121) potion = 'swiftness';
        if (potion) {
          this.hand = 'potion'; this.data.potion = potion; this.data.drinking = true; this.usingTime = 32;
          this.playSound('entity.witch.drink', 1, 0.8 + this.rnd.float() * 0.4);
        }
      }
      // entity event 15: a puff of witch magic around the head now and then
      if (this.rnd.float() < 7.5e-4) for (let i = 0; i < this.rnd.int(35) + 10; i++) this.world.particle('witch', this.x + this.rnd.gaussian() * 0.13, this.y + this.height + 0.5 + this.rnd.gaussian() * 0.13, this.z + this.rnd.gaussian() * 0.13, 0, 0, 0);
    }
    super.aiStep();
  }
  /** Witch.performRangedAttack */
  throwAt(t: Target) {
    if (this.drinking) return;
    const tv = t.isPlayer ? [0, 0] : [(t as Mob).vx, (t as Mob).vz];
    const d = t.x + tv[0] - this.x, e = t.eyeY - 1.1 - this.y, f = t.z + tv[1] - this.z, g = Math.sqrt(d * d + f * f);
    const has = (id: string) => (t.isPlayer ? this.world.playerHas(id) : (t as Mob).effects.has(id)), health = t.isPlayer ? this.world.playerHealth() : (t as Mob).health;
    let potion = 'harming';
    // a raider she helps: healing when it is nearly dead, regeneration otherwise
    if (isRaider(t)) { potion = (t as Mob).health <= 4 ? 'healing' : 'regeneration'; this.target = null; }
    else if (g >= 8 && !has('slowness')) potion = 'slowness';
    else if (health >= 8 && !has('poison')) potion = 'poison';
    else if (g <= 3 && !has('weakness') && this.rnd.float() < 0.25) potion = 'weakness';
    this.world.throwPotion(this, potion, d, e + g * 0.2, f, g <= 2 ? 0.45 : 0.75, 8);
    this.playSound('entity.witch.throw', 1, 0.8 + this.rnd.float() * 0.4);
  }
}
/** RangedAttackGoal: keeps closing in until it has seen the target for 5 ticks within the radius, throws every interval */
export class RangedAttackGoal extends Goal {
  private seeTime = 0; private attackTime = -1; private t: Target | null = null;
  /** (26.4: the intervals may be asked each time, as a frostbite's that follow the difficulty) */
  private min: () => number; private max: () => number;
  constructor(private m: Mob & { throwAt(t: Target, power: number): void }, private speed: number, intervalMin: number | (() => number), intervalMax: number | (() => number), private radius: number) {
    super(); this.flags = MOVE | LOOK;
    this.min = typeof intervalMin === 'number' ? () => intervalMin : intervalMin; this.max = typeof intervalMax === 'number' ? () => intervalMax : intervalMax;
  }
  /** RangedAttackGoal.stopWhenInRange (26.4): whether it stands still once the target is in range and seen */
  protected stopWhenInRange(): boolean { return true; }
  canUse() { const t = this.m.target; if (t && t.alive) { this.t = t; return true; } return false; }
  canContinue() { return this.canUse() || (!!this.t && this.t.alive && !this.m.nav.isDone()); }
  stop() { this.t = null; this.seeTime = 0; this.attackTime = -1; }
  everyTick() { return true; }
  tick() {
    const m = this.m, t = this.t; if (!t) return;
    const d = m.distSq(t.x, t.y, t.z), see = m.canSee(t.x, t.eyeY, t.z);
    if (see) this.seeTime++; else this.seeTime = 0;
    if (!(d > this.radius * this.radius) && this.seeTime >= 5 && this.stopWhenInRange()) m.nav.stop(); else m.nav.moveToMob(t, this.speed);
    m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    if (--this.attackTime === 0) {
      if (!see) return;
      const f = Math.fround(Math.fround(Math.sqrt(d)) / this.radius);
      m.throwAt(t, Math.min(Math.max(f, Math.fround(0.1)), 1));
      this.attackTime = Math.floor(f * (this.max() - this.min()) + this.min());
    } else if (this.attackTime < 0) this.attackTime = Math.floor(this.min() + (Math.sqrt(d) / this.radius) * (this.max() - this.min()));
  }
}
/** NearestHealableRaiderTargetGoal */
class HealRaiderTargetGoal extends NearestMobTargetGoal {
  constructor(private w: Witch) { super(w, (o) => isRaider(o) && o.def.type !== 'witch', true, 0, () => w.healCooldown <= 0 && w.rnd.int(2) === 0 && w.hasActiveRaid()); }
  start() { this.w.healCooldown = this.delay(200); super.start(); }
}
export function witch(): MobDef {
  return {
    type: 'witch', width: 0.6, height: 1.95, eye: 1.62, babyWidth: 0.6, babyHeight: 1.95, babyEye: 1.62, maxHealth: 26, speed: 0.25, monster: true, attackDamage: 2, xp: 5, shadow: 0.5, food: '',
    create: (w, d) => new Witch(w, d),
    sounds: { ambient: 'entity.witch.ambient', hurt: 'entity.witch.hurt', death: 'entity.witch.death', step: '' },
    goals: (m) => {
      const w = m as Witch;
      // the goals of PatrollingMonster and Raider
      m.goals.add(4, new LongDistancePatrolGoal(w, 0.7, 0.595)); m.goals.add(1, new ObtainRaidLeaderBannerGoal(w)); m.goals.add(3, new PathfindToRaidGoal(w));
      m.goals.add(4, new RaiderMoveThroughVillageGoal(w, 1.05, 1)); m.goals.add(5, new RaiderCelebrationGoal(w));
      m.goals.add(1, new FloatGoal(m)); m.goals.add(2, new RangedAttackGoal(w, 1, 60, 60, 10)); m.goals.add(2, new WaterAvoidingRandomStrollGoal(m, 1));
      m.goals.add(3, new LookAtPlayerGoal(m, 8)); m.goals.add(3, new RandomLookAroundGoal(m));
      m.targets.add(1, new HurtByTargetGoal(m, false, (t) => !isRaider(t)));
      // NearestHealableRaiderTargetGoal: in a raid, now and then a raider (not a witch) to help, then ten seconds before players again
      m.targets.add(2, new HealRaiderTargetGoal(w));
      // NearestAttackableWitchTargetGoal: players, while she is not busy helping
      m.targets.add(3, new PlayerTargetGoal(m, () => w.healCooldown <= 0));
    },
  };
}
