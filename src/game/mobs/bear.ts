// PolarBear (a NeutralMob): it stands up with a warning roar before it swipes, defends its cubs, hunts foxes and stays
// angry for a while at whoever hurt it.
import { Mob, MobDef, MobWorld, SpawnCheck, Target } from './entity';
import { FloatGoal, PanicGoal, FollowParentGoal, RandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, MeleeAttackGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, ResetUniversalAngerTargetGoal } from './goals';

// DamageTypeTags.PANIC_ENVIRONMENTAL_CAUSES
const ENV_PANIC = new Set(['cactus', 'freeze', 'hot_floor', 'in_fire', 'lava', 'lightning_bolt', 'on_fire']);

export class PolarBear extends Mob {
  /** the client stand animation, 0 to 6 ticks */
  stand = 0; standO = 0; private warningTicks = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get standing(): boolean { return !!this.data.standing; }
  set standing(v: boolean) { this.data.standing = v; }
  get angry(): boolean { return (this.data.angerEnd ?? -1) > this.world.gameTime(); }
  /** PolarBear.getDefaultDimensions: standing up makes it taller */
  get height(): number { return super.height * (1 + this.stand / 6); }
  standScale(partial: number): number { return (this.standO + (this.stand - this.standO) * partial) / 6; }
  playWarning() { if (this.warningTicks <= 0) { this.playSound('entity.polar_bear.warning'); this.warningTicks = 40; } }
  playerDied() { const d = this.data; if (d.angerAt === 'player') { d.angerAt = undefined; d.angerEnd = -1; this.target = null; this.lastHurtByMob = null; } }
  /** NeutralMob.isAngryAt for the player (with the game rule universal_anger any player while angry at nobody in particular) */
  angryAtPlayer(): boolean { return this.angry && (this.data.angerAt === 'player' || (!this.data.angerAt && !!this.world.rule('universalAnger'))); }
  /** NeutralMob.forgetCurrentTargetAndRefreshUniversalAnger */
  refreshUniversal() { const d = this.data; d.angerAt = undefined; this.target = null; this.lastHurtByMob = null; d.angerEnd = this.world.gameTime() + (20 + this.rnd.int(20)) * 20; }
  tick() {
    super.tick();
    this.standO = this.stand; this.stand = Math.min(Math.max(this.stand + (this.standing ? 1 : -1), 0), 6);
    if (this.warningTicks > 0) this.warningTicks--;
    // NeutralMob.updatePersistentAnger (stay angry while it has a target)
    const t = this.target, d = this.data;
    if (t && !t.alive && d.angerAt === 'mob') { d.angerAt = undefined; d.angerEnd = -1; this.target = null; this.lastHurtByMob = null; return; }
    if (t) { d.angerAt = t.isPlayer ? 'player' : 'mob'; d.angerEnd = this.world.gameTime() + (20 + this.rnd.int(20)) * 20; }
    if (d.angerAt && !this.angry && (!t || !t.isPlayer)) { d.angerAt = undefined; d.angerEnd = -1; this.target = null; this.lastHurtByMob = null; }
  }
}
/** PolarBear.PolarBearMeleeAttackGoal: within reach it swipes; a little further off it rears up and roars before the blow */
class BearAttackGoal extends MeleeAttackGoal {
  constructor(private b: PolarBear) { super(b, 1.25, true); }
  protected checkAndPerformAttack(t: Target) {
    const m = this.b;
    if (this.canPerformAttack(t)) { this.resetCooldown(); m.attackTarget(t); m.standing = false; }
    else if (m.distSq(t.x, t.y, t.z) < (t.width + 3) * (t.width + 3)) {
      if (this.untilAttack <= 0) { m.standing = false; this.resetCooldown(); }
      if (this.untilAttack <= 10) { m.standing = true; m.playWarning(); }
    } else { this.resetCooldown(); m.standing = false; }
  }
  stop() { this.b.standing = false; super.stop(); }
}
/** PanicGoal: cubs panic from anything, grown bears only from fire and the like */
class BearPanicGoal extends PanicGoal {
  constructor(private b: PolarBear) { super(b, 2.0); }
  canUse() { const d = this.b.recentDamage(); return (this.b.baby || (!!d && ENV_PANIC.has(d))) && super.canUse(); }
}
/** PolarBear.PolarBearHurtByTargetGoal: a hurt cub sends the grown bears around after its attacker and runs off itself */
class BearHurtByTargetGoal extends HurtByTargetGoal {
  constructor(private b: PolarBear) { super(b, false); }
  start() {
    super.start();
    const b = this.b, t = b.target, r = b.followRange;
    if (!b.baby || !t) return;
    for (const o of b.world.mobs) {
      if (o === b || o.def.type !== 'polar_bear' || o.baby || !o.alive || o.target) continue;
      if (Math.abs(o.x - b.x) > r + 1 || Math.abs(o.z - b.z) > r + 1 || o.y + o.height <= b.y - 10 || o.y >= b.y + 11) continue;
      o.target = t;
    }
    b.target = null; this.targetMob = null;
  }
}
export function polarBear(): MobDef {
  return {
    type: 'polar_bear', width: 1.4, height: 1.4, eye: 1.19, babyWidth: 0.7, babyHeight: 0.7, babyEye: 0.34375, maxHealth: 30, speed: 0.25, attackDamage: 6, followRange: 20, shadow: 0.9, food: '',
    sounds: { ambient: 'entity.polar_bear.ambient', hurt: 'entity.polar_bear.hurt', death: 'entity.polar_bear.death', step: 'entity.polar_bear.step' },
    sound: (m, kind) => (kind === 'ambient' && m.baby ? 'entity.polar_bear.ambient_baby' : `entity.polar_bear.${kind}`),
    create: (w, d) => new PolarBear(w, d),
    // PolarBear.checkPolarBearSpawnRules: on the ice of frozen oceans, else as any animal
    spawnRule: (c: SpawnCheck) => (c.biome === 'frozen_ocean' || c.biome === 'deep_frozen_ocean' ? c.light(0, 0, 0) > 8 && c.block(0, -1, 0) === 'ice' : c.animal()),
    goals: (m) => {
      const b = m as PolarBear;
      m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new BearAttackGoal(b)); m.goals.add(1, new BearPanicGoal(b)); m.goals.add(4, new FollowParentGoal(m, 1.25));
      m.goals.add(5, new RandomStrollGoal(m, 1.0)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(7, new RandomLookAroundGoal(m));
      m.targets.add(1, new BearHurtByTargetGoal(b));
      // PolarBearAttackPlayersGoal: a grown bear with a cub within eight blocks goes for players within ten
      m.targets.add(2, new PlayerTargetGoal(m, () => !b.baby && b.world.mobs.some((o) => o.def.type === 'polar_bear' && o.baby && Math.abs(o.x - b.x) < 8.7 && Math.abs(o.z - b.z) < 8.7 && Math.abs(o.y - b.y) < 5.4 && b.distSq(b.world.player.x, b.world.player.y, b.world.player.z) < 100)));
      m.targets.add(3, new PlayerTargetGoal(m, () => b.angryAtPlayer()));
      m.targets.add(4, new NearestMobTargetGoal(m, (o) => o.def.type === 'fox', true, 10, () => !b.baby));
      m.targets.add(5, new ResetUniversalAngerTargetGoal(m, false, (o) => (o as PolarBear).refreshUniversal(), () => false));
    },
  };
}
