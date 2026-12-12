// Bees (Bee, NeutralMob): they fly from their hive or nest to the flowers around it, gather nectar for twenty seconds,
// drip it on the way back, help the crops below them grow, and bring it home where it becomes honey. They go in at night
// and in the rain. Hurt one (or its hive) and the bees near it come after you: a sting poisons, and a bee that stung
// loses its sting and dies within a minute.
import { Mob, MobDef, MobWorld, Target, HurtSource } from './entity';
import { FlyingMoveControl, LookControl } from './nav';
import { PT } from './path';
import {
  Goal, MOVE, FloatGoal, BreedGoal, TemptGoal, FollowParentGoal, MeleeAttackGoal, HurtByTargetGoal, TargetGoal, reduced,
  hoverRandomPos, airAndWaterRandomPos, airRandomPosTowards, withinManhattan, ResetUniversalAngerTargetGoal, visibilityPercent } from './goals';
import { F } from '../../shared/stateinfo';

const f = Math.fround;
/** what bees need of the level: their hives, the weather and the plants they visit */
export interface BeeHooks {
  /** EnvironmentAttributes.BEES_STAY_IN_HIVE: night or rain */
  stayInHive(): boolean;
  /** Level.isRaining */
  raining(): boolean;
  /** the hive at a position, or null when there is none (or no block entity) */
  hive(x: number, y: number, z: number): { full: boolean; nearFire: boolean } | null;
  /** BeehiveBlockEntity.addOccupant */
  enterHive(bee: Bee, x: number, y: number, z: number): void;
  /** PoiManager.getInRange for bee homes */
  hivesNear(x: number, y: number, z: number, r: number): number[][];
  /** level event 2011: the green specks of a crop a bee helped grow */
  growParticles(x: number, y: number, z: number): void;
}
type P3 = [number, number, number];
const blockDistSq = (a: number[], x: number, y: number, z: number) => (a[0] - x) ** 2 + (a[1] - y) ** 2 + (a[2] - z) ** 2;

export class Bee extends Mob {
  rollAmount = 0; rollAmountO = 0;
  private timeSinceSting = 0; private underWaterTicks = 0;
  /** BeeFlyingSoundInstance or BeeAggressiveSoundInstance: the buzz while it is near the player */
  private buzz: import('./guardian').LoopSound | null = null; private buzzAngry = false;
  hiveCooldown = 0; flowerCooldown: number;
  /** the mob the bee is angry at (the player when angerAt is 'player') */
  angerMob: Mob | null = null;
  // (set by the goals, which are made in the constructor of Mob: declared so the fields do not reset them)
  declare pollinate: BeePollinateGoal; declare goToHive: BeeGoToHiveGoal; declare goToFlower: BeeGoToKnownFlowerGoal;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.flowerCooldown = 20 + this.rnd.int(41);
    this.moveCtl = new FlyingMoveControl(this, 20, true);
    this.lookCtl = new BeeLookControl(this);
    this.malusOverride.set(PT.FIRE, -1); this.malusOverride.set(PT.WATER, -1); this.malusOverride.set(PT.WATER_BORDER, 16);
    this.malusOverride.set(PT.COCOA, -1); this.malusOverride.set(PT.FENCE, -1);
    // Bee.createNavigation: flying, never through doors or swimming, a path as long as 48 blocks, a stop anywhere above a block
    this.nav.setFlying(); this.nav.canFloat = false; this.nav.setRequiredPathLength(48);
    this.nav.stableOverride = (x, y, z) => !(w.info.flags[w.getState(x, y - 1, z)] & F.AIR);
  }
  get hooks(): BeeHooks | undefined { return this.world.bees; }
  get hive(): number[] | null { return this.data.hive ?? null; }
  set hive(p: number[] | null) { this.data.hive = p ?? undefined; }
  get flower(): number[] | null { return this.data.flower ?? null; }
  set flower(p: number[] | null) { this.data.flower = p ?? undefined; }
  get hasNectar(): boolean { return !!this.data.nectar; }
  get hasStung(): boolean { return !!this.data.stung; }
  get ticksWithoutNectar(): number { return this.data.tsp ?? 0; }
  get stayOut(): number { return this.data.stayOut ?? 0; }
  set stayOut(v: number) { this.data.stayOut = v || undefined; }
  get cropsGrown(): number { return this.data.crops ?? 0; }
  /** NeutralMob.isAngry */
  get angry(): boolean { const e = this.data.angerEnd ?? -1; return e > 0 && e - this.world.gameTime() > 0; }
  get flying(): boolean { return !this.onGround; }
  setNectar(v: boolean) { if (v) this.data.tsp = 0; this.data.nectar = v || undefined; }
  dropOffNectar() { this.setNectar(false); this.data.crops = undefined; }
  dropHive() { this.hive = null; this.hiveCooldown = 200; }
  dropFlower() { this.flower = null; this.flowerCooldown = 20 + this.rnd.int(41); }
  protected omniAir(): boolean { return true; }
  protected navPaused(): boolean { return this.pollinate?.isPollinating ?? false; }
  /** Bee.getWalkTargetValue: air is best */
  walkTargetValue(x: number, y: number, z: number): number { return this.world.info.flags[this.world.getState(x, y, z)] & F.AIR ? 10 : 0; }
  /** Bee.checkFallDamage: no fall damage */
  protected land(_dist: number) {}
  protected playStepSound(_on: number) {}
  /** Bee.jumpInLiquid */
  protected jumpInLiquid(_lava: boolean) { this.vy += 0.01; }
  isTooFarAway(p: number[]): boolean { return !this.closerThan(p, 48); }
  /** Vec3i.closerThan from the bee's block */
  closerThan(p: number[], d: number): boolean { return blockDistSq(p, Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)) < d * d; }
  /** Bee.getBeehiveBlockEntity: the hive while it is near enough and still there */
  hiveEntity(): { full: boolean; nearFire: boolean } | null { const h = this.hive; return !h || this.isTooFarAway(h) ? null : this.hooks?.hive(h[0], h[1], h[2]) ?? null; }
  isHiveValid(): boolean { return this.hiveEntity() !== null; }
  isTiredOfLookingForNectar(): boolean { return this.ticksWithoutNectar > 3600; }
  /** Bee.wantsToEnterHive: not while it pollinates, has stung or is after something; with nectar, tired, at night or in rain */
  wantsToEnterHive(): boolean {
    if (this.stayOut > 0 || this.pollinate.isPollinating || this.hasStung || this.target) return false;
    const want = this.hasNectar || this.isTiredOfLookingForNectar() || !!this.hooks?.stayInHive();
    return want && !this.hiveEntity()?.nearFire;
  }
  /** Bee.doHurtTarget: a sting (two), a stinger left in the victim, poison (ten seconds on Normal, eighteen on Hard); the bee is spent */
  attackTarget(t: Target): boolean {
    this.swingTime = 0;
    const w = this.world, src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z }, dmg = Math.trunc(this.attackDamage());
    const hurt = t.isPlayer ? w.hurtPlayer('sting', dmg, src) : (t as Mob).hurt('sting', dmg, src);
    if (!hurt) return false;
    // LivingEntity.setStingerCount: the stinger stays in the victim (seen on a player)
    if (t.isPlayer) w.stingPlayer?.();
    const secs = [0, 0, 10, 18][w.difficultyId()]; if (secs > 0) w.giveEffect(t, { id: 'poison', dur: secs * 20, amp: 0 });
    this.data.stung = true;
    this.stopBeingAngry();
    this.playSound('entity.bee.sting', 1, 1);
    return true;
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (!this.alive) return false;
    this.pollinate?.stopPollinating();
    return super.hurt(type, amount, src);
  }
  tick() {
    super.tick();
    // falling nectar from a bee that has some (until it has helped ten crops grow)
    // (the count is drawn again at every turn of the loop, as the game does)
    if (this.hasNectar && this.cropsGrown < 10 && this.rnd.float() < 0.05) {
      for (let i = 0; i < this.rnd.int(2) + 1; i++) this.world.particle('falling_nectar', this.x - 0.3 + Math.random() * 0.6, this.y + this.height * 0.5, this.z - 0.3 + Math.random() * 0.6, 0, 0, 0);
    }
    // updateRollAmount: it curls up to sting
    this.rollAmountO = this.rollAmount;
    this.rollAmount = this.data.rolling ? Math.min(1, f(this.rollAmount + 0.2)) : Math.max(0, f(this.rollAmount - 0.24));
    this.tickBuzz();
  }
  /** BeeSoundInstance.tick: louder and higher the faster it flies (silent when it hardly moves); it switches with its anger */
  private tickBuzz() {
    const p = this.world.player;
    if (!this.alive || this.removed || (p.x - this.x) ** 2 + (p.y - this.y) ** 2 + (p.z - this.z) ** 2 > 24 * 24) { this.silence(); return; }
    const angry = this.angry;
    if (!this.buzz || this.buzz.done || angry !== this.buzzAngry) {
      this.buzz?.stop(); this.buzzAngry = angry;
      this.buzz = this.world.loopSound?.(angry ? 'entity.bee.loop_aggressive' : 'entity.bee.loop') ?? null;
    }
    const sp = f(Math.hypot(this.vx, this.vz)), lo = this.baby ? 1.1 : 0.7, hi = this.baby ? 1.5 : 1.1;
    if (sp >= 0.01) this.buzz?.set(Math.min(sp, 0.5) * 1.2, lo + Math.min(Math.max(sp, lo), hi) * (hi - lo), this.x, this.y, this.z);
    else this.buzz?.set(0, 0, this.x, this.y, this.z);
  }
  silence() { this.buzz?.stop(); this.buzz = null; }
  protected customServerAiStep() {
    // under water too long it drowns; a bee that has stung dies before long
    this.underWaterTicks = this.inWater ? this.underWaterTicks + 1 : 0;
    if (this.underWaterTicks > 20) this.hurt('drown', 1);
    if (this.hasStung) {
      this.timeSinceSting++;
      if (this.timeSinceSting % 5 === 0 && this.rnd.int(Math.min(Math.max(1200 - this.timeSinceSting, 1), 1200)) === 0) this.hurt('generic', this.health);
    }
    if (!this.hasNectar) this.data.tsp = this.ticksWithoutNectar + 1;
    this.updateAnger();
  }
  protected aiStep() {
    super.aiStep();
    if (this.stayOut > 0) this.stayOut = this.stayOut - 1;
    if (this.hiveCooldown > 0) this.hiveCooldown--;
    if (this.flowerCooldown > 0) this.flowerCooldown--;
    const t = this.target;
    this.data.rolling = (this.angry && !this.hasStung && !!t && (t.x - this.x) ** 2 + (t.y - this.y) ** 2 + (t.z - this.z) ** 2 < 4) || undefined;
    if (this.tickCount % 20 === 0 && !this.isHiveValid()) this.hive = null;
  }
  // ---------------- NeutralMob
  /** NeutralMob.updatePersistentAnger (not staying angry for a present target) */
  private updateAnger() {
    const d = this.data, t = this.target;
    if (t && !t.alive && d.angerAt === 'mob' && this.angerMob === t) { this.stopBeingAngry(); return; }
    if (t && t.alive) {
      const fresh = t.isPlayer ? d.angerAt !== 'player' : d.angerAt !== 'mob' || this.angerMob !== t;
      if (fresh) { d.angerAt = t.isPlayer ? 'player' : 'mob'; this.angerMob = t.isPlayer ? null : (t as Mob); this.startAngerTimer(); }
    }
    if (d.angerAt && !this.angry) this.stopBeingAngry();
    if (d.angerAt === 'player' && this.world.player.creative) this.stopBeingAngry();
  }
  /** Bee.startPersistentAngerTimer: 20 to 39 seconds */
  startAngerTimer() { this.data.angerEnd = this.world.gameTime() + 400 + this.rnd.int(381); }
  playerDied() { if (this.data.angerAt === 'player') this.stopBeingAngry(); }
  stopBeingAngry() { this.lastHurtByMob = null; this.data.angerAt = undefined; this.angerMob = null; this.target = null; this.data.angerEnd = -1; }
  /** NeutralMob.isAngryAt (the player; with the game rule universal_anger any player while angry at nobody in particular) */
  isAngryAtPlayer(): boolean { return !this.world.player.creative && (this.data.angerAt === 'player' || (!this.data.angerAt && this.angry && !!this.world.rule('universalAnger'))); }
  /** NeutralMob.forgetCurrentTargetAndRefreshUniversalAnger */
  refreshUniversal() { this.stopBeingAngry(); this.startAngerTimer(); }
  /** Bee.mobInteract: a wither rose or an eyeblossom it is fed poisons it; otherwise flowers are for breeding */
  static interact(m: Mob, item: string | null): boolean {
    if (item === 'wither_rose') { m.effects.add({ id: 'wither', dur: 40, amp: 0 }); return true; }
    if (item === 'open_eyeblossom') { m.effects.add({ id: 'poison', dur: 25, amp: 0 }); return true; }
    return false;
  }
  /** Bee.pathfindRandomlyTowards: a hop through the air in the direction of a place */
  pathfindRandomlyTowards(p: number[]) {
    const tx = p[0] + 0.5, ty = p[1], tz = p[2] + 0.5, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    const yDelta = Math.trunc(ty) - by, yAdjust = yDelta > 2 ? 4 : yDelta < -2 ? -4 : 0;
    let xz = 6, yd = 8;
    const dist = Math.abs(bx - p[0]) + Math.abs(by - p[1]) + Math.abs(bz - p[2]);
    if (dist < 15) { xz = Math.trunc(dist / 2); yd = Math.trunc(dist / 2); }
    const q = airRandomPosTowards(this, xz, yd, yAdjust, tx, tz, f(Math.PI / 10));
    if (q) { this.nav.visitedMult = 0.5; this.nav.moveTo(q[0], q[1], q[2], 1); }
  }
  /** Bee.attractsBees: a flower of bee_attractive, not under water; only the top of a sunflower */
  static attracts(w: MobWorld, s: number): boolean {
    if (!w.blockTag(s, 'bee_attractive')) return false;
    if (w.blocks.get(s, 'waterlogged') === 'true') return false;
    return w.blocks.name(s) !== 'sunflower' || w.blocks.get(s, 'half') === 'upper';
  }
}

/** Bee.BeeLookControl: an angry bee keeps its look; at its flower the pitch stays */
class BeeLookControl extends LookControl {
  constructor(private bee: Bee) { super(bee); }
  protected resetXRot(): boolean { return !this.bee.pollinate?.isPollinating; }
  tick() { if (!this.bee.angry) super.tick(); }
}
/** Bee.BaseBeeGoal: nothing of this while it is angry */
abstract class BaseBeeGoal extends Goal {
  constructor(protected bee: Bee) { super(); }
  abstract canBeeUse(): boolean;
  abstract canBeeContinueToUse(): boolean;
  canUse() { return this.canBeeUse() && !this.bee.angry; }
  canContinue() { return this.canBeeContinueToUse() && !this.bee.angry; }
}
/** Bee.BeeAttackGoal: after its target only while angry and with its sting */
class BeeAttackGoal extends MeleeAttackGoal {
  constructor(private bee: Bee) { super(bee, 1.4, true); }
  canUse() { return super.canUse() && this.bee.angry && !this.bee.hasStung; }
  canContinue() { return super.canContinue() && this.bee.angry && !this.bee.hasStung; }
}
/** Bee.BeeEnterHiveGoal: within two blocks of the middle of its hive, in it goes (unless it is full: then it is forgotten) */
class BeeEnterHiveGoal extends BaseBeeGoal {
  canBeeUse() {
    const b = this.bee, h = b.hive;
    if (!h || !b.wantsToEnterHive() || (h[0] + 0.5 - b.x) ** 2 + (h[1] + 0.5 - b.y) ** 2 + (h[2] + 0.5 - b.z) ** 2 >= 4) return false;
    const e = b.hiveEntity(); if (!e) return false;
    if (!e.full) return true;
    b.hive = null; return false;
  }
  canBeeContinueToUse() { return false; }
  start() { const b = this.bee, h = b.hive; if (h && b.hiveEntity()) b.hooks?.enterHive(b, h[0], h[1], h[2]); }
}
/** Bee.BeeGoToHiveGoal: home to the hive, a hop at a time from afar and straight there once close; hives it cannot reach go on a blacklist */
export class BeeGoToHiveGoal extends BaseBeeGoal {
  travellingTicks = 0; blacklist: number[][] = []; private lastPath: import('./path').Path | null = null; private ticksStuck = 0;
  constructor(bee: Bee) { super(bee); this.flags = MOVE; }
  canBeeUse() {
    const b = this.bee, h = b.hive, w = b.world;
    return !!h && !b.isTooFarAway(h) && b.wantsToEnterHive() && !this.reached(h) && w.blockTag(w.getState(h[0], h[1], h[2]), 'beehives');
  }
  canBeeContinueToUse() { return this.canBeeUse(); }
  start() { this.travellingTicks = 0; this.ticksStuck = 0; }
  stop() { this.travellingTicks = 0; this.ticksStuck = 0; this.bee.nav.stop(); this.bee.nav.visitedMult = 1; }
  tick() {
    const b = this.bee, h = b.hive; if (!h) return;
    this.travellingTicks++;
    if (this.travellingTicks > this.delay(2400)) { this.dropAndBlacklist(); return; }
    if (!b.nav.isDone()) return;
    if (!b.closerThan(h, 16)) { if (b.isTooFarAway(h)) b.dropHive(); else b.pathfindRandomlyTowards(h); return; }
    if (!this.pathDirectly(h)) this.dropAndBlacklist();
    else if (this.lastPath && b.nav.path && b.nav.path.sameAs(this.lastPath)) { if (++this.ticksStuck > 60) { b.dropHive(); this.ticksStuck = 0; } }
    else this.lastPath = b.nav.path;
  }
  private pathDirectly(h: number[]): boolean {
    const b = this.bee, close = b.closerThan(h, 3) ? 1 : 2;
    b.nav.visitedMult = 10; b.nav.moveTo(h[0], h[1], h[2], 1, close);
    return !!b.nav.path && b.nav.path.reached;
  }
  isBlacklisted(p: number[]): boolean { return this.blacklist.some((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2]); }
  clearBlacklist() { this.blacklist.length = 0; }
  private dropAndBlacklist() { const b = this.bee; if (b.hive) { this.blacklist.push(b.hive.slice()); while (this.blacklist.length > 3) this.blacklist.shift(); } b.dropHive(); }
  private reached(h: number[]): boolean {
    const b = this.bee; if (b.closerThan(h, 2)) return true;
    const p = b.nav.path; return !!p && p.target[0] === h[0] && p.target[1] === h[1] && p.target[2] === h[2] && p.reached && p.isDone();
  }
}
/** Bee.BeeGoToKnownFlowerGoal: after half a minute without nectar, back to the flower it knows */
export class BeeGoToKnownFlowerGoal extends BaseBeeGoal {
  travellingTicks = 0;
  constructor(bee: Bee) { super(bee); this.flags = MOVE; }
  canBeeUse() { const b = this.bee, fl = b.flower; return !!fl && b.ticksWithoutNectar > 600 && !b.closerThan(fl, 2); }
  canBeeContinueToUse() { return this.canBeeUse(); }
  start() { this.travellingTicks = 0; }
  stop() { this.travellingTicks = 0; this.bee.nav.stop(); this.bee.nav.visitedMult = 1; }
  tick() {
    const b = this.bee, fl = b.flower; if (!fl) return;
    if (++this.travellingTicks > this.delay(2400)) { b.dropFlower(); return; }
    if (b.nav.isDone()) { if (b.isTooFarAway(fl)) b.dropFlower(); else b.pathfindRandomlyTowards(fl); }
  }
}
/** Bee.BeeGrowCropGoal: a bee with nectar now and then helps the crop (or berries, or glow berries) one or two blocks below it grow */
class BeeGrowCropGoal extends BaseBeeGoal {
  canBeeUse() { const b = this.bee; if (b.cropsGrown >= 10) return false; return b.rnd.float() < 0.3 ? false : b.hasNectar && b.isHiveValid(); }
  canBeeContinueToUse() { return this.canBeeUse(); }
  tick() {
    const b = this.bee, w = b.world, bl = w.blocks;
    if (b.rnd.int(this.delay(30)) !== 0) return;
    for (let i = 1; i <= 2; i++) {
      const x = Math.floor(b.x), y = Math.floor(b.y) - i, z = Math.floor(b.z), s = w.getState(x, y, z);
      if (!w.blockTag(s, 'bee_growables')) continue;
      const name = bl.name(s); let grow = -1;
      if (w.info.isA(name, 'CropBlock') || w.info.isA(name, 'StemBlock') || name === 'sweet_berry_bush') {
        // CropBlock (its own top age), StemBlock (to 7), SweetBerryBushBlock (to 3)
        const ages = bl.props[bl.stateBlock[s]].find((q) => q[0] === 'age')?.[1] ?? ['0'];
        const age = +(bl.get(s, 'age') ?? 0), max = name === 'sweet_berry_bush' ? 3 : w.info.isA(name, 'StemBlock') ? 7 : ages.length - 1;
        if (age < max) grow = bl.with(s, 'age', String(age + 1));
      } else if (name === 'cave_vines' || name === 'cave_vines_plant') {
        // CaveVines.performBonemeal: berries
        if (bl.get(s, 'berries') !== 'true') grow = bl.with(s, 'berries', 'true');
      }
      if (grow >= 0) { b.hooks?.growParticles(x, y, z); w.setBlock(x, y, z, grow); b.data.crops = b.cropsGrown + 1; }
    }
  }
}
/** Bee.BeeHurtByOtherGoal: who hurt it becomes its target while it is angry, and the bees around that see the culprit join in */
class BeeHurtByOtherGoal extends HurtByTargetGoal {
  constructor(private bee: Bee) { super(bee, false); }
  canContinue() { return this.bee.angry && super.canContinue(); }
  start() {
    super.start();
    // HurtByTargetGoal.alertOthers: the bees within the follow range (ten blocks up and down) without a target
    const m = this.bee, by = m.lastHurtByMob, r = m.followRange; if (!by) return;
    for (const o of m.world.mobs) {
      if (o === m || !(o instanceof Bee) || !o.alive || o.target) continue;
      if (o.x + o.width / 2 <= m.x - r || o.x - o.width / 2 >= m.x + 1 + r || o.z + o.width / 2 <= m.z - r || o.z - o.width / 2 >= m.z + 1 + r || o.y + o.height <= m.y - 10 || o.y >= m.y + 11) continue;
      if (m.canSee(by.x, by.eyeY, by.z)) o.target = by;
    }
  }
}
/** Bee.BeeBecomeAngryTargetGoal: an angry bee with its sting goes after the player it is angry at, in sight within its range */
class BeeBecomeAngryTargetGoal extends TargetGoal {
  constructor(private bee: Bee) { super(bee); }
  private can(): boolean { return this.bee.angry && !this.bee.hasStung; }
  canUse() {
    const b = this.bee, p = b.world.player;
    if (!this.can() || b.rnd.int(reduced(10)) !== 0) return false;
    if (!p.alive || p.creative || b.world.difficultyId() === 0 || !b.isAngryAtPlayer()) return false;
    const r = Math.max(b.followRange * visibilityPercent(p, b), 2);
    return b.distSq(p.x, p.y, p.z) <= r * r && b.canSee(p.x, p.eyeY, p.z);
  }
  canContinue() { if (this.can() && this.mob.target) return super.canContinue(); this.targetMob = null; return false; }
  start() { this.mob.target = this.targetMob = this.mob.world.player; super.start(); }
}
/** Bee.BeeLocateHiveGoal: every ten seconds a bee without a hive that wants one picks the nearest within 20 blocks with room */
class BeeLocateHiveGoal extends BaseBeeGoal {
  canBeeUse() { const b = this.bee; return b.hiveCooldown === 0 && !b.hive && b.wantsToEnterHive(); }
  canBeeContinueToUse() { return false; }
  start() {
    const b = this.bee; b.hiveCooldown = 200;
    const bx = Math.floor(b.x), by = Math.floor(b.y), bz = Math.floor(b.z);
    const list = (b.hooks?.hivesNear(bx, by, bz, 20) ?? []).filter((p) => { const e = b.hooks!.hive(p[0], p[1], p[2]); return !!e && !e.full; }).sort((p, q) => blockDistSq(p, bx, by, bz) - blockDistSq(q, bx, by, bz));
    if (!list.length) return;
    for (const p of list) if (!b.goToHive.isBlacklisted(p)) { b.hive = p; return; }
    b.goToHive.clearBlacklist(); b.hive = list[0];
  }
}
/** Bee.BeePollinateGoal: to a flower within five blocks it can reach, hovering over it for twenty seconds or more for its nectar */
export class BeePollinateGoal extends BaseBeeGoal {
  private successful = 0; private lastSound = 0; private pollinating = false; private hover: P3 | null = null; private ticks = 0;
  private unreachable = new Map<string, number>();
  constructor(bee: Bee) { super(bee); this.flags = MOVE; }
  get isPollinating(): boolean { return this.pollinating; }
  stopPollinating() { this.pollinating = false; }
  canBeeUse() {
    const b = this.bee;
    if (b.flowerCooldown > 0 || b.hasNectar || b.hooks?.raining()) return false;
    const p = this.findFlower();
    if (p) { b.flower = p; b.nav.moveTo(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, f(1.2)); return true; }
    b.flowerCooldown = 20 + b.rnd.int(41); return false;
  }
  canBeeContinueToUse() {
    const b = this.bee;
    if (!this.pollinating || !b.flower || b.hooks?.raining()) return false;
    return this.successful > 400 ? b.rnd.float() < 0.2 : true;
  }
  start() { this.successful = 0; this.ticks = 0; this.lastSound = 0; this.pollinating = true; this.bee.data.tsp = 0; }
  stop() {
    const b = this.bee;
    if (this.successful > 400) b.setNectar(true);
    this.pollinating = false; b.nav.stop(); b.flowerCooldown = 200;
  }
  everyTick() { return true; }
  tick() {
    const b = this.bee, fl = b.flower; if (!fl) return;
    if (++this.ticks > 600) { b.dropFlower(); this.pollinating = false; b.flowerCooldown = 200; return; }
    const fp: P3 = [fl[0] + 0.5, fl[1] + f(0.6), fl[2] + 0.5];
    if (Math.hypot(fp[0] - b.x, fp[1] - b.y, fp[2] - b.z) > 1) { this.hover = fp; this.setWanted(); return; }
    if (!this.hover) this.hover = fp;
    const h = this.hover, arrived = Math.hypot(b.x - h[0], b.y - h[1], b.z - h[2]) <= 0.1;
    let set = true;
    if (!arrived && this.ticks > 600) { b.dropFlower(); return; }
    if (arrived) {
      if (b.rnd.int(25) === 0) { this.hover = [fp[0] + this.offset(), fp[1], fp[2] + this.offset()]; b.nav.stop(); }
      else set = false;
      b.lookCtl.setLookAt(fp[0], fp[1], fp[2]);
    }
    if (set) this.setWanted();
    this.successful++;
    if (b.rnd.float() < 0.05 && this.successful > this.lastSound + 60) { this.lastSound = this.successful; b.playSound('entity.bee.pollinate', 1, 1); }
  }
  private setWanted() { const h = this.hover!; this.bee.moveCtl.setWanted(h[0], h[1], h[2], f(0.35)); }
  private offset(): number { return (this.bee.rnd.float() * 2 - 1) * f(0.33333334); }
  /** the first flower by manhattan distance that it can reach (one it could not reach is left alone for half a minute) */
  private findFlower(): number[] | null {
    const b = this.bee, w = b.world, now = w.gameTime(), keep = new Map<string, number>();
    let found: number[] | null = null;
    for (const [x, y, z] of withinManhattan(Math.floor(b.x), Math.floor(b.y), Math.floor(b.z), 5, 5, 5)) {
      if (!Bee.attracts(w, w.getState(x, y, z))) continue;
      const k = x + ',' + y + ',' + z, until = this.unreachable.get(k) ?? -Infinity;
      if (now < until) { keep.set(k, until); continue; }
      const path = b.nav.createPath(x, y, z, 1);
      if (path && path.reached) { found = [x, y, z]; break; }
      keep.set(k, now + 600);
    }
    this.unreachable = keep;
    return found;
  }
}
/** Bee.BeeWanderGoal: a flight to somewhere near, homewards when it has strayed far from its hive */
class BeeWanderGoal extends Goal {
  constructor(private bee: Bee) { super(); this.flags = MOVE; }
  canUse() { return this.bee.nav.isDone() && this.bee.rnd.int(10) === 0; }
  canContinue() { return !this.bee.nav.isDone(); }
  start() { const p = this.findPos(); if (p) { const b = this.bee; b.nav.moveToPath(b.nav.createPath(p[0], p[1], p[2], 1), 1); } }
  private findPos(): P3 | null {
    const b = this.bee, h = b.hive;
    let dx: number, dz: number;
    const threshold = 48 - (!b.hive && !b.flower ? 16 : 24);
    if (h && b.isHiveValid() && !b.closerThan(h, threshold)) {
      const vx = h[0] + 0.5 - b.x, vy = h[1] + 0.5 - b.y, vz = h[2] + 0.5 - b.z, l = Math.hypot(vx, vy, vz) || 1;
      dx = vx / l; dz = vz / l;
    } else {
      // getViewVector(0): the look of the last tick
      const yr = b.yHeadRotO * (Math.PI / 180), xr = b.xRotO * (Math.PI / 180);
      dx = -Math.sin(yr) * Math.cos(xr); dz = Math.cos(yr) * Math.cos(xr);
    }
    const q = f(Math.PI / 2);
    return hoverRandomPos(b, 8, 7, dx, dz, q, 3, 1) ?? airAndWaterRandomPos(b, 8, 4, -2, dx, dz, q);
  }
}
/** Bee.ValidateFlowerGoal and ValidateHiveGoal: every second or two, a flower or hive that is gone is forgotten */
class ValidateGoal extends BaseBeeGoal {
  private cooldown: number; private last = -1;
  constructor(bee: Bee, private hiveCheck: boolean) { super(bee); this.cooldown = 20 + bee.rnd.int(21); }
  canBeeUse() { return this.bee.world.gameTime() > this.last + this.cooldown; }
  canBeeContinueToUse() { return false; }
  start() {
    const b = this.bee, w = b.world;
    if (this.hiveCheck) { const h = b.hive; if (h && w.isLoaded(h[0], h[2]) && !b.isHiveValid()) b.dropHive(); }
    else { const fl = b.flower; if (fl && w.isLoaded(fl[0], fl[2]) && !Bee.attracts(w, w.getState(fl[0], fl[1], fl[2]))) b.dropFlower(); }
    this.last = w.gameTime();
  }
}

export function bee(): MobDef {
  return {
    type: 'bee', width: 0.7, height: 0.6, eye: 0.3, babyWidth: 0.35, babyHeight: 0.3, babyEye: 0.15, maxHealth: 10, speed: f(0.3), flyingSpeed: f(0.6), attackDamage: 2,
    shadow: 0.4, food: 'bee_food', soundVolume: 0.4,
    sounds: { ambient: undefined as any, hurt: 'entity.bee.hurt', death: 'entity.bee.death', step: '' },
    create: (w, d) => new Bee(w, d),
    // (Bee.isFlapping: flying, every second tick)
    flaps: (m) => !m.onGround && m.tickCount % 2 === 0,
    interact: (m, item) => Bee.interact(m, item),
    goals: (m) => {
      const b = m as Bee;
      b.pollinate = new BeePollinateGoal(b); b.goToHive = new BeeGoToHiveGoal(b); b.goToFlower = new BeeGoToKnownFlowerGoal(b);
      m.goals.add(0, new BeeAttackGoal(b));
      m.goals.add(1, new BeeEnterHiveGoal(b));
      m.goals.add(2, new BreedGoal(m, 1));
      m.goals.add(3, new TemptGoal(m, 1.25, 'bee_food'));
      m.goals.add(3, new ValidateGoal(b, true));
      m.goals.add(3, new ValidateGoal(b, false));
      m.goals.add(4, b.pollinate);
      m.goals.add(5, new FollowParentGoal(m, 1.25));
      m.goals.add(5, new BeeLocateHiveGoal(b));
      m.goals.add(5, b.goToHive);
      m.goals.add(6, b.goToFlower);
      m.goals.add(7, new BeeGrowCropGoal(b));
      m.goals.add(8, new BeeWanderGoal(b));
      m.goals.add(9, new FloatGoal(m));
      m.targets.add(1, new BeeHurtByOtherGoal(b));
      m.targets.add(2, new BeeBecomeAngryTargetGoal(b));
      m.targets.add(3, new ResetUniversalAngerTargetGoal(m, true, (o) => (o as Bee).refreshUniversal(), (o) => o instanceof Bee));
    },
  };
}
