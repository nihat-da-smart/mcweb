// The illagers and their kin: the pillager (a crossbow), the vindicator (an axe; one named Johnny goes after everything),
// the evoker (fangs from the ground, vexes, and the wololo that turns blue sheep red), the vex it calls up (it flies through
// walls and wastes away), and the ravager (a charging beast that roars when a shield stuns it). The evoker's fangs are here
// too. All of them but the vex are raiders.
import { Mob, type MobDef, type MobWorld, type Target, type HurtSource } from './entity';
import { Goal, MOVE, LOOK, TARGET, reduced, FloatGoal, RandomStrollGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, MeleeAttackGoal, AvoidEntityGoal, RangedBowAttackGoal, LookAtMobGoal } from './goals';
import { Raider, isRaider, LongDistancePatrolGoal, HoldGroundAttackGoal, ObtainRaidLeaderBannerGoal, PathfindToRaidGoal, RaiderMoveThroughVillageGoal, RaiderCelebrationGoal } from './raider';
import { F } from '../../shared/stateinfo';
import { PT } from './path';

const f = Math.fround, DEG = Math.PI / 180;
/** AbstractIllager.canAttack: never a baby villager */
const villagerPrey = (o: Mob) => (o.def.type === 'villager' || o.def.type === 'wandering_trader') && !o.baby;
const golem = (o: Mob) => o.def.type === 'iron_golem';
/** the goals of PatrollingMonster and Raider that every raider has */
export function raiderGoals(m: Raider) {
  m.goals.add(4, new LongDistancePatrolGoal(m, 0.7, 0.595));
  m.goals.add(1, new ObtainRaidLeaderBannerGoal(m)); m.goals.add(3, new PathfindToRaidGoal(m));
  m.goals.add(4, new RaiderMoveThroughVillageGoal(m, 1.05, 1)); m.goals.add(5, new RaiderCelebrationGoal(m));
}
/** HurtByTargetGoal(Raider.class).setAlertOthers(): what hurt it, unless a raider; the others of its kind rally */
const hurtBy = (m: Mob) => new HurtByTargetGoal(m, true, (t) => !isRaider(t));
/** the usual targets of an illager: the player in sight, grown villagers, iron golems */
function illagerTargets(m: Raider, villagersSeen: boolean, golemsSeen = true, unseenMemory = 60) {
  m.targets.add(1, hurtBy(m));
  const p = new PlayerTargetGoal(m); (p as unknown as { unseenMemory: number }).unseenMemory = unseenMemory; m.targets.add(2, p);
  const v = new NearestMobTargetGoal(m, villagerPrey, villagersSeen); (v as unknown as { unseenMemory: number }).unseenMemory = unseenMemory; m.targets.add(3, v);
  m.targets.add(3, new NearestMobTargetGoal(m, golem, golemsSeen));
}

// ---------------- doors (DoorInteractGoal, OpenDoorGoal, BreakDoorGoal)
export const woodenDoor = (w: MobWorld, x: number, y: number, z: number) => { const s = w.getState(x, y, z), n = w.blocks.name(s); return w.info.isA(n, 'DoorBlock') && w.info.extras[n]?.hand !== false; };
/** DoorInteractGoal: a closed wooden door on the next steps of the path, against which the mob bumps */
abstract class DoorInteractGoal extends Goal {
  protected door: number[] = [0, 0, 0]; protected hasDoor = false; private passed = false; private dx = 0; private dz = 0;
  constructor(protected mob: Mob) { super(); }
  protected isOpen(): boolean {
    if (!this.hasDoor) return false;
    const w = this.mob.world, s = w.getState(this.door[0], this.door[1], this.door[2]);
    if (!w.info.isA(w.blocks.name(s), 'DoorBlock')) { this.hasDoor = false; return false; }
    return w.blocks.get(s, 'open') === 'true';
  }
  protected setOpen(open: boolean) { if (this.hasDoor) this.mob.world.villagers?.setDoorOpen(this.door[0], this.door[1], this.door[2], open); }
  canUse() {
    const m = this.mob, path = m.nav.path;
    if (!m.horizontalCollision || !path || path.isDone()) return false;
    for (let i = 0; i < Math.min(path.nextNodeIndex + 2, path.count); i++) {
      const n = path.nodes[i];
      this.door = [n.x, n.y + 1, n.z];
      if (!((n.x - m.x) ** 2 + (n.z - m.z) ** 2 > 2.25)) { this.hasDoor = woodenDoor(m.world, n.x, n.y + 1, n.z); if (this.hasDoor) return true; }
    }
    this.door = [Math.floor(m.x), Math.floor(m.y) + 1, Math.floor(m.z)];
    this.hasDoor = woodenDoor(m.world, this.door[0], this.door[1], this.door[2]);
    return this.hasDoor;
  }
  canContinue() { return !this.passed; }
  start() { this.passed = false; this.dx = f(this.door[0] + 0.5 - this.mob.x); this.dz = f(this.door[2] + 0.5 - this.mob.z); }
  everyTick() { return true; }
  tick() { const nx = f(this.door[0] + 0.5 - this.mob.x), nz = f(this.door[2] + 0.5 - this.mob.z); if (this.dx * nx + this.dz * nz < 0) this.passed = true; }
}
/** AbstractIllager.RaiderOpenDoorGoal (OpenDoorGoal without closing): in a raid, doors are opened (and fall shut behind) */
class RaiderOpenDoorGoal extends DoorInteractGoal {
  private forget = 0;
  constructor(private raider: Raider) { super(raider); }
  canUse() { return super.canUse() && this.raider.hasActiveRaid(); }
  canContinue() { return false; }
  start() { this.forget = 20; this.setOpen(true); }
  stop() { this.setOpen(false); }
  tick() { this.forget--; super.tick(); }
}
/**
 * BreakDoorGoal: a door in the way is hacked down in twelve seconds, on the difficulties that allow it. A vindicator
 * (VindicatorBreakDoorGoal) does it in a raid on Normal and Hard; a zombie that can break doors, on Hard.
 */
export class BreakDoorGoal extends DoorInteractGoal {
  private breakTime = 0; private last = -1;
  constructor(mob: Mob, private allowed: () => boolean, private raider: Raider | null = null) { super(mob); if (raider) this.flags = MOVE; }
  canUse() {
    if (this.raider && !(this.raider.hasActiveRaid() && this.mob.rnd.int(reduced(10)) === 0)) return false;
    return super.canUse() && this.mob.world.mobGriefing() && this.allowed() && !this.isOpen();
  }
  canContinue() { const m = this.mob, d = this.door; return (!this.raider || this.raider.hasActiveRaid()) && this.breakTime <= 240 && !this.isOpen() && (d[0] + 0.5 - m.x) ** 2 + (d[1] + 0.5 - m.y) ** 2 + (d[2] + 0.5 - m.z) ** 2 < 4 && this.allowed(); }
  start() { super.start(); this.breakTime = 0; if (this.raider) this.mob.noActionTime = 0; }
  stop() { this.mob.world.breakProgress?.(this.mob.id, this.door[0], this.door[1], this.door[2], -1); }
  tick() {
    super.tick();
    const m = this.mob, w = m.world, [x, y, z] = this.door;
    // level event 1019: the blows on the door
    if (m.rnd.int(20) === 0) { w.sound('entity.zombie.attack_wooden_door', x + 0.5, y + 0.5, z + 0.5, 2, (m.rnd.float() - m.rnd.float()) * 0.2 + 1); if (m.swingTime < 0) m.swingTime = 0; }
    this.breakTime++;
    const progress = Math.trunc(f(f(this.breakTime / 240) * 10));
    if (progress !== this.last) { w.breakProgress?.(m.id, x, y, z, progress); this.last = progress; }
    if (this.breakTime === 240 && this.allowed()) {
      w.removeBlock?.(x, y, z);
      // level event 1021 (26.4: not from a silent mob), then LevelEvent.playParticlesAndSoundDestroyBlock of the block as it is
      // now (gone: nothing shows)
      if (!m.data.silent) w.sound('entity.zombie.break_wooden_door', x + 0.5, y + 0.5, z + 0.5, 2, (m.rnd.float() - m.rnd.float()) * 0.2 + 1);
      w.breakEffect(x, y, z, w.getState(x, y, z), !!m.data.silent);
    }
  }
}

// ---------------- the pillager
/** RangedCrossbowAttackGoal: draw the crossbow once close enough and in sight, wait a second or two, shoot */
class RangedCrossbowAttackGoal extends Goal {
  private state = 0; private seeTime = 0; private attackDelay = 0; private pathDelay = 0;
  constructor(private mob: Pillager, private speed: number, private radius: number) { super(); this.flags = MOVE | LOOK; }
  private valid(): boolean { const t = this.mob.target; return !!t && t.alive; }
  canUse() { return this.valid() && this.mob.hand === 'crossbow'; }
  canContinue() { return this.valid() && (this.canUse() || !this.mob.nav.isDone()) && this.mob.hand === 'crossbow'; }
  stop() {
    const m = this.mob; m.aggressive = false; m.target = null; this.seeTime = 0;
    if (m.useTicks >= 0) { m.stopUsing(); m.data.charging = undefined; m.data.charged = undefined; }
  }
  everyTick() { return true; }
  tick() {
    const m = this.mob, t = m.target; if (!t) return;
    const see = m.canSee(t.x, t.eyeY, t.z), had = this.seeTime > 0;
    if (see !== had) this.seeTime = 0;
    if (see) this.seeTime++; else this.seeTime--;
    const move = (m.distSq(t.x, t.y, t.z) > this.radius * this.radius || this.seeTime < 5) && this.attackDelay === 0;
    if (move) { if (--this.pathDelay <= 0) { m.nav.moveToMob(t, this.state === 0 ? this.speed : this.speed * 0.5); this.pathDelay = 20 + m.rnd.int(21); } }
    else { this.pathDelay = 0; m.nav.stop(); }
    m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30);
    if (this.state === 0) { if (!move) { m.startUsing(); this.state = 1; m.data.charging = true; } }
    else if (this.state === 1) {
      if (m.useTicks < 0) this.state = 0;
      if (m.useTicks >= m.chargeDuration()) {
        // releaseUsingItem: the crossbow is loaded
        m.stopUsing(); this.state = 2; this.attackDelay = 20 + m.rnd.int(20); m.data.charging = undefined; m.data.charged = true;
        m.playSound('item.crossbow.loading_end', 1, 1 / (m.rnd.float() * 0.5 + 1) + 0.2);
      }
    } else if (this.state === 2) { if (--this.attackDelay === 0) this.state = 3; }
    else if (this.state === 3 && see) { m.shoot(t); this.state = 0; }
  }
}
export class Pillager extends Raider {
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  /** Pillager.getArmPose */
  armPose(): string { return this.data.charging ? 'crossbow_charge' : this.hand === 'crossbow' ? 'crossbow_hold' : this.aggressive ? 'attacking' : 'neutral'; }
  celebrateSound() { return 'entity.pillager.celebrate'; }
  /** CrossbowItem.getChargeDuration: a second and a quarter, a quarter less for each level of quick charge */
  chargeDuration(): number { return 25 - 5 * (this.data.handEnch?.quick_charge ?? 0); }
  /** Pillager.performRangedAttack: the loaded bolts at 1.6 (three with multishot) */
  shoot(t: Target) {
    if (!this.data.charged) return;
    this.world.crossbow?.(this, t, 14 - this.world.difficultyId() * 4, (this.data.handEnch?.multishot ?? 0) > 0, this.data.handEnch?.piercing ?? 0);
    this.data.charged = undefined; this.noActionTime = 0;
  }
  /** Pillager.applyRaidBuffs: by the raid's odds, a crossbow with quick charge after the third and fifth waves */
  applyRaidBuffs(wave: number) {
    const r = this.raid; if (!r || !(this.rnd.float() <= r.enchantOdds())) return;
    const lvl = wave > 5 ? 2 : wave > 3 ? 1 : 0;
    if (lvl) { this.hand = 'crossbow'; this.data.handEnch = { quick_charge: lvl }; }
  }
}

// ---------------- the vindicator
export class Vindicator extends Raider {
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.nav.canOpenDoors = true; }
  get johnny(): boolean { return !!this.data.johnny || this.data.customName === 'Johnny'; }
  armPose(): string { return this.aggressive ? 'attacking' : this.celebrating ? 'celebrating' : 'crossed'; }
  celebrateSound() { return 'entity.vindicator.celebrate'; }
  /** Vindicator.customServerAiStep: doors open for it where a raid goes on */
  protected customServerAiStep() { this.nav.canOpenDoors = !!this.hooks?.raidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); super.customServerAiStep(); }
  /** Vindicator.applyRaidBuffs: an iron axe, by the raid's odds with sharpness (II after the fifth wave) */
  applyRaidBuffs(wave: number) {
    this.hand = 'iron_axe'; this.data.handEnch = undefined;
    const r = this.raid; if (r && this.rnd.float() <= r.enchantOdds()) this.data.handEnch = { sharpness: wave > 5 ? 2 : 1 };
  }
}

// ---------------- the spellcasters (SpellcasterIllager): the evoker and the illusioner
/** SpellcasterIllager.IllagerSpell: the colours of the swirls at the hands */
const SPELLS: Record<string, number[]> = { summon_vex: [0.7, 0.7, 0.8], fangs: [0.4, 0.3, 0.35], wololo: [0.7, 0.5, 0.2], disappear: [0.3, 0.3, 0.8], blindness: [0.1, 0.1, 0.2] };
export abstract class Spellcaster extends Raider {
  /** spellCastingTickCount: ticks of the spell being cast */
  castTicks = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get casting(): boolean { return this.castTicks > 0; }
  get spell(): string { return this.data.spell ?? 'none'; }
  set spell(v: string) { this.data.spell = v === 'none' ? undefined : v; }
  armPose(): string { return this.casting ? 'spellcasting' : this.celebrating ? 'celebrating' : 'crossed'; }
  /** getCastingSoundEvent: the sound of a spell going off */
  abstract castSound(): string;
  /** what it looks at while casting (SpellcasterCastingSpellGoal: its target) */
  castLookTarget(): Target | null { return this.target; }
  protected customServerAiStep() { super.customServerAiStep(); if (this.castTicks > 0) this.castTicks--; }
  /** SpellcasterIllager.tick: the swirls of the spell's colour at both hands */
  tick() {
    super.tick();
    if (this.casting && this.alive) {
      const c = SPELLS[this.spell] ?? [0, 0, 0], a = this.yBodyRot * DEG + Math.cos(this.tickCount * 0.6662) * 0.25, ca = Math.cos(a), sa = Math.sin(a);
      this.world.particle('entity_effect', this.x + ca * 0.6, this.y + 1.8, this.z + sa * 0.6, 0, 0, 0, [c[0], c[1], c[2], 1]);
      this.world.particle('entity_effect', this.x - ca * 0.6, this.y + 1.8, this.z - sa * 0.6, 0, 0, 0, [c[0], c[1], c[2], 1]);
    }
  }
}
export class Evoker extends Spellcaster {
  /** the sheep to turn red */
  wololoTarget: Mob | null = null;
  celebrateSound() { return 'entity.evoker.celebrate'; }
  castSound() { return 'entity.evoker.cast_spell'; }
  /** EvokerCastingSpellGoal: its target, or the sheep */
  castLookTarget(): Target | null { return this.target ?? this.wololoTarget; }
}
/**
 * Illusioner: a bow, a spell that makes it invisible and shows it as four of itself about where it is (they scatter when
 * it is hit, and every minute), and on harder ground a spell of blindness on each new target
 */
export class Illusioner extends Spellcaster {
  // clientSideIllusionTicks and clientSideIllusionOffsets (where the four were, and where they are going)
  private illusionTicks = 0; private offsets: number[][][] = [[0, 1, 2, 3].map(() => [0, 0, 0]), [0, 1, 2, 3].map(() => [0, 0, 0])];
  armPose(): string { return this.casting ? 'spellcasting' : this.aggressive ? 'bow_and_arrow' : 'crossed'; }
  celebrateSound() { return 'entity.illusioner.ambient'; }
  castSound() { return 'entity.illusioner.cast_spell'; }
  /** Illusioner.aiStep (the client's part): while invisible the four scatter when a blow is over and every minute, with a puff and a sound; they gather when a blow lands */
  aiStep() {
    super.aiStep();
    if (!this.invisible) return;
    if (--this.illusionTicks < 0) this.illusionTicks = 0;
    const [o0, o1] = this.offsets;
    if (this.hurtTime === 1 || this.tickCount % 1200 === 0) {
      this.illusionTicks = 3;
      for (let i = 0; i < 4; i++) { o0[i] = o1[i]; o1[i] = [(-6 + this.rnd.int(13)) * 0.5, Math.max(0, this.rnd.int(6) - 4), (-6 + this.rnd.int(13)) * 0.5]; }
      for (let i = 0; i < 16; i++) this.world.particle('cloud', this.x + (this.rnd.double() * 2 - 1) * this.width * 0.5, this.y + this.rnd.double() * this.height, this.z + this.width * 0.5, 0, 0, 0);
      this.playSound('entity.illusioner.mirror_move', 1, 1);
    } else if (this.hurtTime === this.hurtDuration - 1) {
      this.illusionTicks = 3;
      for (let i = 0; i < 4; i++) { o0[i] = o1[i]; o1[i] = [0, 0, 0]; }
    }
  }
  /** getIllusionOffsets: where the four are drawn, gliding from the old places to the new over three ticks */
  illusionOffsets(a: number): number[][] {
    const [o0, o1] = this.offsets;
    if (this.illusionTicks <= 0) return o1;
    const k = Math.pow((this.illusionTicks - a) / 3, 0.25);
    return o1.map((p, i) => [p[0] * (1 - k) + o0[i][0] * k, p[1] * (1 - k) + o0[i][1] * k, p[2] * (1 - k) + o0[i][2] * k]);
  }
}
/** SpellcasterIllager.SpellcasterCastingSpellGoal: stand still and face the target (an evoker's sheep) while casting */
class CastingSpellGoal extends Goal {
  constructor(private m: Spellcaster) { super(); this.flags = MOVE | LOOK; }
  canUse() { return this.m.castTicks > 0; }
  start() { this.m.nav.stop(); }
  stop() { this.m.spell = 'none'; }
  tick() { const m = this.m, t = m.castLookTarget(); if (t) m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 75, 40); }
}
/** SpellcasterIllager.SpellcasterUseSpellGoal: after a warm-up the spell goes off, then a pause before it may be cast again */
abstract class UseSpellGoal<M extends Spellcaster = Evoker> extends Goal {
  protected warmup = 0; protected nextAttack = 0;
  constructor(protected m: M) { super(); }
  canUse() { const t = this.m.target; return !!t && t.alive && !this.m.casting && this.m.tickCount >= this.nextAttack; }
  canContinue() { const t = this.m.target; return !!t && t.alive && this.warmup > 0; }
  start() {
    const m = this.m;
    this.warmup = this.delay(this.warmupTime()); m.castTicks = this.castingTime(); this.nextAttack = m.tickCount + this.interval();
    const s = this.prepareSound(); if (s) m.playSound(s, 1, 1);
    m.spell = this.spell();
  }
  tick() { if (--this.warmup === 0) { this.perform(); this.m.playSound(this.m.castSound(), 1, 1); } }
  protected warmupTime() { return 20; }
  protected abstract castingTime(): number; protected abstract interval(): number;
  protected abstract prepareSound(): string; protected abstract spell(): string; protected abstract perform(): void;
}
/** Evoker.EvokerAttackSpellGoal: up close a ring of fangs around it, else a line of sixteen towards the target */
class AttackSpellGoal extends UseSpellGoal {
  protected castingTime() { return 40; } protected interval() { return 100; }
  protected prepareSound() { return 'entity.evoker.prepare_attack'; } protected spell() { return 'fangs'; }
  protected perform() {
    const m = this.m, t = m.target!, minY = Math.min(t.y, m.y), maxY = Math.max(t.y, m.y) + 1, ang = f(Math.atan2(t.z - m.z, t.x - m.x));
    if (m.distSq(t.x, t.y, t.z) < 9) {
      for (let i = 0; i < 5; i++) { const a = f(ang + f(i * f(Math.PI) * f(0.4))); this.fang(m.x + Math.cos(a) * 1.5, m.z + Math.sin(a) * 1.5, minY, maxY, a, 0); }
      for (let i = 0; i < 8; i++) { const a = f(ang + f(f(i * f(Math.PI) * 2) / 8) + f(Math.PI * 2 / 5)); this.fang(m.x + Math.cos(a) * 2.5, m.z + Math.sin(a) * 2.5, minY, maxY, a, 3); }
    } else for (let i = 0; i < 16; i++) { const r = 1.25 * (i + 1); this.fang(m.x + Math.cos(ang) * r, m.z + Math.sin(ang) * r, minY, maxY, ang, i); }
  }
  /** createSpellEntity: on the first surface with a sturdy top, going down from above to a block below the lower of the two */
  private fang(x: number, z: number, minY: number, maxY: number, ang: number, delay: number) {
    const w = this.m.world, bx = Math.floor(x), bz = Math.floor(z);
    let y = Math.floor(maxY), top = 0, ok = false;
    do {
      const below = w.getState(bx, y - 1, bz);
      if ((w.info.sturdy[below] >> 1) & 1) {
        const s = w.getState(bx, y, bz);
        if (!(w.info.flags[s] & F.AIR)) { const sh = w.info.shapes[w.info.collision[s]]; for (let k = 0; k < sh.length; k += 6) top = Math.max(top, sh[k + 4]); }
        ok = true; break;
      }
      y--;
    } while (y >= Math.floor(minY) - 1);
    if (ok) { w.fangs?.(x, y + top, z, ang / DEG, delay, this.m); w.gameEvent?.('entity_place', x, y + top, z, this.m); }
  }
}
/** Evoker.EvokerSummonSpellGoal: three vexes, unless there are already plenty about */
class SummonSpellGoal extends UseSpellGoal {
  canUse() {
    if (!super.canUse()) return false;
    const m = this.m; let n = 0;
    for (const o of m.world.mobs) if (o instanceof Vex && o.alive && o.distSq(m.x, m.y, m.z) <= 256) n++;
    return m.rnd.int(8) + 1 > n;
  }
  protected castingTime() { return 100; } protected interval() { return 340; }
  protected prepareSound() { return 'entity.evoker.prepare_summon'; } protected spell() { return 'summon_vex'; }
  protected perform() {
    const m = this.m;
    for (let i = 0; i < 3; i++) {
      const x = Math.floor(m.x) - 2 + m.rnd.int(5), y = Math.floor(m.y) + 1, z = Math.floor(m.z) - 2 + m.rnd.int(5);
      const v = m.world.spawn('vex', x, y, z, false) as Vex | null; if (!v) continue;
      v.setPos(x, y, z); v.setRot(0); v.owner = m; v.boundOrigin = [x, y, z]; v.data.life = 20 * (30 + m.rnd.int(90));
      m.world.gameEvent?.('entity_place', x + 0.5, y + 0.5, z + 0.5, m);
    }
  }
}
/** Evoker.EvokerWololoSpellGoal: with nothing to fight, a blue sheep within sixteen blocks turns red */
class WololoSpellGoal extends UseSpellGoal {
  canUse() {
    const m = this.m;
    if (m.target || m.casting || m.tickCount < this.nextAttack || !m.world.mobGriefing()) return false;
    const b = m.box(), list = m.world.mobs.filter((o) => o.def.type === 'sheep' && o.alive && o.data.color === 'blue' && o.distSq(m.x, m.y, m.z) <= 256 && o.x > b[0] - 16 && o.x < b[3] + 16 && o.y > b[1] - 4 && o.y < b[4] + 4 && o.z > b[2] - 16 && o.z < b[5] + 16);
    if (!list.length) return false;
    m.wololoTarget = list[m.rnd.int(list.length)]; return true;
  }
  canContinue() { return !!this.m.wololoTarget && this.warmup > 0; }
  stop() { this.m.wololoTarget = null; }
  protected warmupTime() { return 40; }
  protected castingTime() { return 60; } protected interval() { return 140; }
  protected prepareSound() { return 'entity.evoker.prepare_wololo'; } protected spell() { return 'wololo'; }
  protected perform() { const s = this.m.wololoTarget; if (s && s.alive) s.data.color = 'red'; }
}

/** Illusioner.IllusionerMirrorSpellGoal: a minute of invisibility, when it has none */
class MirrorSpellGoal extends UseSpellGoal<Illusioner> {
  canUse() { return super.canUse() && !this.m.effects.has('invisibility'); }
  protected castingTime() { return 20; } protected interval() { return 340; }
  protected prepareSound() { return 'entity.illusioner.prepare_mirror'; } protected spell() { return 'disappear'; }
  protected perform() { this.m.effects.add({ id: 'invisibility', dur: 1200, amp: 0 }); }
}
/** Illusioner.IllusionerBlindnessSpellGoal: twenty seconds of blindness on a target it has not blinded yet, where the local difficulty is above 2 */
class BlindnessSpellGoal extends UseSpellGoal<Illusioner> {
  private lastTarget: Target | null = null;
  canUse() {
    const m = this.m;
    if (!super.canUse() || !m.target || m.target === this.lastTarget) return false;
    return m.world.difficulty(m.x, m.z) > 2;
  }
  start() { super.start(); this.lastTarget = this.m.target; }
  protected castingTime() { return 20; } protected interval() { return 180; }
  protected prepareSound() { return 'entity.illusioner.prepare_blindness'; } protected spell() { return 'blindness'; }
  protected perform() { const m = this.m, t = m.target; if (!t) return; if (t.isPlayer) m.world.giveEffect(t, { id: 'blindness', dur: 400, amp: 0 }); else (t as Mob).effects.add({ id: 'blindness', dur: 400, amp: 0 }); }
}

// ---------------- the vex
export class Vex extends Mob {
  /** the evoker that called it up; where it hovers about */
  owner: Mob | null = null; boundOrigin: number[] | null = null;
  /** VexMoveControl: where it flies and how fast (null: it hovers) */
  wanted: number[] | null = null; wantedSpeed = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.noGravity = true; }
  get charging(): boolean { return !!this.data.charging; }
  set charging(v: boolean) { this.data.charging = v || undefined; }
  /** it passes through blocks (Vex.tick sets noPhysics around Entity.tick) */
  get noPhysics(): boolean { return true; }
  /** Vex.getLightLevelDependentMagicValue: as if in full light */
  lightMagic(): number { return 1; }
  tick() {
    super.tick();
    // Vex.tick: a called-up vex loses a point every second once its time is up
    if (this.data.life !== undefined && this.alive && --this.data.life <= 0) { this.data.life = 20; this.hurt('starve', 1); }
  }
  /** Entity.move with noPhysics, and LivingEntity.travelInAir without gravity: straight through anything, slowing in the air */
  protected travel() {
    this.x += this.vx; this.y += this.vy; this.z += this.vz;
    this.onGround = false; this.horizontalCollision = false; this.verticalCollision = false; this.fallDistance = 0;
    this.vx *= f(0.91); this.vy *= f(0.98); this.vz *= f(0.91);
  }
  /** VexMoveControl.tick */
  protected customServerAiStep() {
    const w = this.wanted; if (!w) return;
    const dx = w[0] - this.x, dy = w[1] - this.y, dz = w[2] - this.z, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // the size of its box: the average of its sides
    if (l < (this.width * 2 + this.height) / 3) { this.wanted = null; this.vx *= 0.5; this.vy *= 0.5; this.vz *= 0.5; return; }
    const k = (this.wantedSpeed * 0.05) / l; this.vx += dx * k; this.vy += dy * k; this.vz += dz * k;
    const t = this.target, ax = t ? t.x - this.x : this.vx, az = t ? t.z - this.z : this.vz;
    this.yRot = f(-Math.atan2(ax, az) / DEG); this.yBodyRot = this.yRot;
  }
}
/** Vex.VexChargeAttackGoal: now and then a dash at the target's eyes, striking when the boxes touch */
class VexChargeAttackGoal extends Goal {
  constructor(private v: Vex) { super(); this.flags = MOVE; }
  canUse() { const v = this.v, t = v.target; return !!t && t.alive && !v.wanted && v.rnd.int(this.delay(7)) === 0 && v.distSq(t.x, t.y, t.z) > 4; }
  canContinue() { const v = this.v, t = v.target; return !!v.wanted && v.charging && !!t && t.alive; }
  start() { const v = this.v, t = v.target; if (t) { v.wanted = [t.x, t.eyeY, t.z]; v.wantedSpeed = 1; } v.charging = true; v.playSound('entity.vex.charge', 1, 1); }
  stop() { this.v.charging = false; }
  everyTick() { return true; }
  tick() {
    const v = this.v, t = v.target; if (!t) return;
    const b = v.box(), hw = t.width / 2;
    if (b[0] < t.x + hw && b[3] > t.x - hw && b[1] < t.y + t.height && b[4] > t.y && b[2] < t.z + hw && b[5] > t.z - hw) { v.attackTarget(t); v.charging = false; }
    else if (v.distSq(t.x, t.y, t.z) < 9) { v.wanted = [t.x, t.eyeY, t.z]; v.wantedSpeed = 1; }
  }
}
/** Vex.VexRandomMoveGoal: drifting about the place it was called up */
class VexRandomMoveGoal extends Goal {
  constructor(private v: Vex) { super(); this.flags = MOVE; }
  canUse() { return !this.v.wanted && this.v.rnd.int(this.delay(7)) === 0; }
  canContinue() { return false; }
  start() {
    const v = this.v, o = v.boundOrigin ?? [Math.floor(v.x), Math.floor(v.y), Math.floor(v.z)], w = v.world;
    for (let i = 0; i < 3; i++) {
      const x = o[0] + v.rnd.int(15) - 7, y = o[1] + v.rnd.int(11) - 5, z = o[2] + v.rnd.int(15) - 7;
      if (w.info.flags[w.getState(x, y, z)] & F.AIR) {
        v.wanted = [x + 0.5, y + 0.5, z + 0.5]; v.wantedSpeed = 0.25;
        if (!v.target) v.lookCtl.setLookAt(x + 0.5, y + 0.5, z + 0.5, 180, 20);
        break;
      }
    }
  }
}
/** Vex.VexCopyOwnerTargetGoal: it goes after whatever its evoker is after */
class VexCopyOwnerTargetGoal extends Goal {
  constructor(private v: Vex) { super(); this.flags = TARGET; }
  canUse() { const o = this.v.owner, t = o?.target; return !!o && o.alive && !!t && t.alive && !t.creative; }
  start() { this.v.target = this.v.owner?.target ?? null; }
  canContinue() { const t = this.v.target; return !!t && t.alive && !t.creative; }
  stop() { this.v.target = null; }
}

// ---------------- the ravager
export class Ravager extends Raider {
  attackTick = 0; stunnedTick = 0; roarTick = 0;
  /** the MOVEMENT_SPEED base value, lerped towards 0.35 with a target (0 while it cannot move) */
  private speedBase = 0.3;
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.malusOverride.set(PT.LEAVES, 0); }
  get kindSpeed(): number { return this.speedBase; }
  canBeLeader(): boolean { return false; }
  celebrateSound() { return 'entity.ravager.celebrate'; }
  /** Ravager.isImmobile: not while it strikes, is stunned or roars */
  get immobile(): boolean { return this.attackTick > 0 || this.stunnedTick > 0 || this.roarTick > 0; }
  canSee(x: number, y: number, z: number): boolean { return this.stunnedTick <= 0 && this.roarTick <= 0 && super.canSee(x, y, z); }
  protected aiStep() {
    super.aiStep();
    if (!this.alive) return;
    this.speedBase = this.immobile ? 0 : this.speedBase + 0.1 * ((this.target ? 0.35 : 0.3) - this.speedBase);
    // it tramples through leaves, and jumps when something else is in the way
    if (this.horizontalCollision && this.world.mobGriefing()) {
      let broke = false; const b = this.box(), w = this.world;
      for (let x = Math.floor(b[0] - 0.2); x <= Math.floor(b[3] + 0.2); x++) for (let y = Math.floor(b[1] - 0.2); y <= Math.floor(b[4] + 0.2); y++) for (let z = Math.floor(b[2] - 0.2); z <= Math.floor(b[5] + 0.2); z++) {
        if (w.info.isA(w.blocks.name(w.getState(x, y, z)), 'LeavesBlock')) { w.destroyBlock(x, y, z, true, this); broke = true; }
      }
      if (!broke && this.onGround) this.jumpFromGround();
    }
    if (this.roarTick > 0 && --this.roarTick === 10) this.roar();
    if (this.attackTick > 0) this.attackTick--;
    if (this.stunnedTick > 0) {
      this.stunnedTick--;
      // stunEffect: grey swirls about the head
      if (this.rnd.int(6) === 0) this.world.particle('entity_effect', this.x - this.width * Math.sin(this.yBodyRot * DEG) + (this.rnd.double() * 0.6 - 0.3), this.y + this.height - 0.3, this.z + this.width * Math.cos(this.yBodyRot * DEG) + (this.rnd.double() * 0.6 - 0.3), 0, 0, 0, [0.49803922, 0.5137255, 0.57254905, 1]);
      if (this.stunnedTick === 0) { this.playSound('entity.ravager.roar', 1, 1); this.roarTick = 20; }
    }
  }
  /** LivingEntity.aiStep: no steering while immobile */
  protected serverAiStep() { super.serverAiStep(); if (this.immobile) { this.jumpNext = false; this.jumping = false; this.xxa = 0; this.zza = 0; } }
  /** Ravager.roar: everything within four blocks is hurt (illagers spared) and flung away; a cloud of puffs */
  private roar() {
    if (!this.alive) return;
    const b = this.box(), w = this.world, inside = (q: number[]) => q[3] > b[0] - 4 && q[0] < b[3] + 4 && q[4] > b[1] - 4 && q[1] < b[4] + 4 && q[5] > b[2] - 4 && q[2] < b[5] + 4;
    for (const o of w.mobs) {
      if (o === this || o instanceof Ravager || !o.alive || !inside(o.box())) continue;
      if (!(o instanceof Raider && o.def.type !== 'witch')) o.hurt('mob', 6, { by: this, x: this.x, y: this.y, z: this.z });
      this.strongKnockback(o);
    }
    const p = w.player, pw = p.width / 2;
    if (p.alive && !p.creative && inside([p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw])) { w.hurtPlayer('mob', 6, { by: this, x: this.x, y: this.y, z: this.z }); this.strongKnockback(p); }
    this.gameEvent('entity_action');
    const cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2;
    for (let i = 0; i < 40; i++) w.particle('poof', cx, cy, cz, this.rnd.gaussian() * 0.2, this.rnd.gaussian() * 0.2, this.rnd.gaussian() * 0.2);
  }
  /** Ravager.strongKnockback: a hard shove away */
  strongKnockback(t: Target) {
    const xd = t.x - this.x, zd = t.z - this.z, dd = Math.max(xd * xd + zd * zd, 0.001);
    if (t.isPlayer) this.world.launchPlayer?.(0.2, (xd / dd) * 4, (zd / dd) * 4);
    else { const o = t as Mob; o.vx += (xd / dd) * 4; o.vy += 0.2; o.vz += (zd / dd) * 4; }
  }
  /** Ravager.blockedByItem: a shield stops it; half the time it is stunned for two seconds (then roars), else it shoves */
  blockedByItem() {
    if (this.roarTick !== 0) return;
    if (this.rnd.double() < 0.5) { this.stunnedTick = 40; this.playSound('entity.ravager.stunned', 1, 1); }
    else this.strongKnockback(this.world.player);
  }
  /** Ravager.doHurtTarget: the head lunges, and the blow throws back (attack knockback) */
  attackTarget(t: Target): boolean {
    this.attackTick = 10; this.playSound('entity.ravager.attack', 1, 1);
    const ok = super.attackTarget(t);
    if (ok) {
      const s = Math.sin(this.yRot * DEG), c = -Math.cos(this.yRot * DEG);
      if (t.isPlayer) this.world.knockPlayer?.(1.5 * 0.5, s, c); else (t as Mob).knockback(1.5 * 0.5, s, c);
      this.vx *= 0.6; this.vz *= 0.6;
    }
    return ok;
  }
  protected playStepSound() { this.playSound('entity.ravager.step', 0.15, 1); }
}

// ---------------- the evoker's fangs (EvokerFangs)
export class EvokerFangs {
  /** life: the client's lifeTicks (the animation); serverLife: the server's, which removes it */
  life = 22; sent = false; started = false; dead = false; private warmup: number; private serverLife = 22;
  constructor(public x: number, public y: number, public z: number, public yRot: number, warmup: number, public owner: Mob | null, private w: MobWorld) { this.warmup = warmup; }
  tick(sound: (x: number, y: number, z: number) => void) {
    // the client, once the server said the jaws came up: the crits when they close
    if (this.started && --this.life === 14) for (let i = 0; i < 12; i++) this.w.particle('crit', this.x + (Math.random() * 2 - 1) * 0.25, this.y + 0.05 + Math.random() + 1, this.z + (Math.random() * 2 - 1) * 0.25, (Math.random() * 2 - 1) * 0.3, 0.3 + Math.random() * 0.3, (Math.random() * 2 - 1) * 0.3);
    // the server: after the warm-up the jaws come up (entity event 4: the client starts and plays the sound), bite eight ticks
    // later, and the fangs go 23 ticks after they came up
    if (--this.warmup < 0) {
      if (this.warmup === -8) this.bite();
      if (!this.sent) { this.sent = true; this.started = true; this.life = 22; sound(this.x, this.y, this.z); }
      if (--this.serverLife < 0) this.dead = true;
    }
  }
  /** the snap: six points of magic to everything alive in its box (grown by 0.2 sideways), but its evoker and their allies */
  private bite() {
    const box = [this.x - 0.25 - 0.2, this.y, this.z - 0.25 - 0.2, this.x + 0.25 + 0.2, this.y + 0.8, this.z + 0.25 + 0.2], o = this.owner, w = this.w;
    const src: HurtSource = { by: o, x: this.x, y: this.y, z: this.z };
    for (const m of w.mobs) {
      if (!m.alive || m === o) continue;
      const b = m.box(); if (!(b[0] < box[3] && b[3] > box[0] && b[1] < box[4] && b[4] > box[1] && b[2] < box[5] && b[5] > box[2])) continue;
      if (o && w.allied?.(o, m)) continue;
      m.hurt(o ? 'indirect_magic' : 'magic', 6, o ? src : null);
    }
    const p = w.player, pw = p.width / 2;
    if (p.alive && !(o && w.allied?.(o, p)) && box[0] < p.x + pw && box[3] > p.x - pw && box[1] < p.y + p.height && box[4] > p.y && box[2] < p.z + pw && box[5] > p.z - pw) w.hurtPlayer(o ? 'indirect_magic' : 'magic', 6, o ? src : null);
  }
  /** EvokerFangs.getAnimationProgress */
  progress(partial: number): number { if (!this.started) return 0; const r = this.life - 2; return r <= 0 ? 1 : 1 - (r - partial) / 20; }
}

// ---------------- the kinds
const illagerSize = { width: 0.6, height: 1.95, eye: 1.6575, babyWidth: 0.6, babyHeight: 1.95, babyEye: 1.6575, ridingOffset: 0.6, shadow: 0.5, humanoid: true, monster: true, fixedAge: true, ageable: false, food: '', ambientInterval: 80, family: 'illager' } as const;
const sounds = (k: string) => ({ ambient: `entity.${k}.ambient`, hurt: `entity.${k}.hurt`, death: `entity.${k}.death`, step: '' });
export function illagers(): Record<string, MobDef> {
  return {
    pillager: {
      ...illagerSize, type: 'pillager', maxHealth: 24, speed: 0.35, attackDamage: 5, followRange: 32, xp: 5, maxCluster: 1, sounds: sounds('pillager'),
      create: (w, d) => new Pillager(w, d),
      // Pillager.populateDefaultEquipmentSlots, and the rare piercing crossbow (enchantSpawnedWeapon)
      equip: (m) => { m.hand = 'crossbow'; if (m.rnd.int(300) === 0) m.data.handEnch = { piercing: 1 }; },
      // PatrollingMonster.checkPatrollingMonsterSpawnRules (in an outpost): block light of eight at most, in daylight too
      spawnRule: (c) => c.blockLight() <= 8 && c.monsterGround(),
      // Pillager.getWalkTargetValue: any spot is as good
      goals: (m) => {
        const p = m as Pillager; raiderGoals(p);
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'creaking' }, 8, 1, 1.2)); m.goals.add(2, new HoldGroundAttackGoal(p, 10)); m.goals.add(3, new RangedCrossbowAttackGoal(p, 1, 8));
        m.goals.add(8, new RandomStrollGoal(m, 0.6)); m.goals.add(9, new LookAtPlayerGoal(m, 15, 1)); m.goals.add(10, new LookAtMobGoal(m, () => true, 15));
        illagerTargets(p, false);
      },
    },
    vindicator: {
      ...illagerSize, type: 'vindicator', maxHealth: 24, speed: 0.35, attackDamage: 5, followRange: 12, xp: 5, sounds: sounds('vindicator'),
      create: (w, d) => new Vindicator(w, d),
      // Vindicator.populateDefaultEquipmentSlots: an iron axe, but not for one called up by a raid (applyRaidBuffs arms it)
      equip: (m, reason) => { if (reason !== 'event') m.hand = 'iron_axe'; },
      goals: (m) => {
        const v = m as Vindicator; raiderGoals(v);
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'creaking' }, 8, 1, 1.2)); m.goals.add(2, new BreakDoorGoal(m, () => m.world.difficultyId() >= 2, v)); m.goals.add(3, new RaiderOpenDoorGoal(v));
        m.goals.add(4, new HoldGroundAttackGoal(v, 10)); m.goals.add(5, new MeleeAttackGoal(m, 1, false));
        m.goals.add(8, new RandomStrollGoal(m, 0.6)); m.goals.add(9, new LookAtPlayerGoal(m, 3, 1)); m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
        illagerTargets(v, true);
        // VindicatorJohnnyAttackGoal: Johnny goes after anything alive
        m.targets.add(4, new NearestMobTargetGoal(m, (o) => o !== m && o.alive, true, 0, () => v.johnny));
      },
    },
    evoker: {
      ...illagerSize, type: 'evoker', maxHealth: 24, speed: 0.5, attackDamage: 2, followRange: 12, xp: 10, sounds: sounds('evoker'),
      create: (w, d) => new Evoker(w, d),
      goals: (m) => {
        const e = m as Evoker; raiderGoals(e);
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new CastingSpellGoal(e)); m.goals.add(2, new AvoidEntityGoal(m, { player: true }, 8, 0.6, 1));
        m.goals.add(3, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'creaking' }, 8, 0.6, 1));
        m.goals.add(4, new SummonSpellGoal(e)); m.goals.add(5, new AttackSpellGoal(e)); m.goals.add(6, new WololoSpellGoal(e));
        m.goals.add(8, new RandomStrollGoal(m, 0.6)); m.goals.add(9, new LookAtPlayerGoal(m, 3, 1)); m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
        illagerTargets(e, false, false, 300);
      },
    },
    illusioner: {
      ...illagerSize, type: 'illusioner', maxHealth: 32, speed: 0.5, followRange: 18, xp: 5, sounds: sounds('illusioner'),
      create: (w, d) => new Illusioner(w, d),
      // Illusioner.finalizeSpawn: a bow
      equip: (m) => { m.hand = 'bow'; },
      goals: (m) => {
        const e = m as Illusioner; raiderGoals(e);
        m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new CastingSpellGoal(e)); m.goals.add(3, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'creaking' }, 8, 1, 1.2));
        m.goals.add(4, new MirrorSpellGoal(e)); m.goals.add(5, new BlindnessSpellGoal(e)); m.goals.add(6, new RangedBowAttackGoal(m, 0.5, () => 20, 15));
        m.goals.add(8, new RandomStrollGoal(m, 0.6)); m.goals.add(9, new LookAtPlayerGoal(m, 3, 1)); m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
        illagerTargets(e, false, false, 300);
      },
    },
    vex: {
      type: 'vex', width: 0.4, height: 0.8, eye: 0.51875, babyWidth: 0.4, babyHeight: 0.8, babyEye: 0.51875, ridingOffset: -0.04, shadow: 0.3, maxHealth: 14, speed: 0.7, attackDamage: 4,
      monster: true, xp: 3, humanoid: true, fixedAge: true, ageable: false, fireImmune: true, fallImmune: true, fullBright: true, food: '', ambientInterval: 80, sounds: sounds('vex'),
      create: (w, d) => new Vex(w, d),
      // Vex.populateDefaultEquipmentSlots: an iron sword that never drops
      equip: (m) => { m.hand = 'iron_sword'; m.data.noHandDrop = true; },
      goals: (m) => {
        const v = m as Vex;
        m.goals.add(0, new FloatGoal(m)); m.goals.add(4, new VexChargeAttackGoal(v)); m.goals.add(8, new VexRandomMoveGoal(v)); m.goals.add(9, new LookAtPlayerGoal(m, 3, 1)); m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
        m.targets.add(1, hurtBy(m)); m.targets.add(2, new VexCopyOwnerTargetGoal(v)); m.targets.add(3, new PlayerTargetGoal(m));
      },
    },
    ravager: {
      type: 'ravager', width: 1.95, height: 2.2, eye: 1.87, babyWidth: 1.95, babyHeight: 2.2, babyEye: 1.87, shadow: 1.1, maxHealth: 100, speed: 0.3, attackDamage: 12, followRange: 32,
      knockbackResistance: 0.75, stepHeight: 1, monster: true, xp: 20, fixedAge: true, ageable: false, food: '', ambientInterval: 80, seat: 2.2625, sounds: sounds('ravager'),
      create: (w, d) => new Ravager(w, d),
      goals: (m) => {
        const r = m as Ravager; raiderGoals(r);
        m.goals.add(0, new FloatGoal(m)); m.goals.add(4, new MeleeAttackGoal(m, 1, true)); m.goals.add(5, new WaterAvoidingRandomStrollGoal(m, 0.4)); m.goals.add(6, new LookAtPlayerGoal(m, 6)); m.goals.add(10, new LookAtMobGoal(m, () => true, 8));
        m.targets.add(2, hurtBy(m)); m.targets.add(3, new PlayerTargetGoal(m));
        m.targets.add(4, new NearestMobTargetGoal(m, villagerPrey, true)); m.targets.add(4, new NearestMobTargetGoal(m, golem, true));
      },
    },
  };
}
