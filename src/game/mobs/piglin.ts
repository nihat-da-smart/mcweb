// Piglins, piglin brutes, hoglins and zoglins: the mobs the game runs on a Brain rather than on goals. A Brain keeps
// memories that run out, fills some of them from its senses once a second, and runs the behaviours of its core and of
// one activity at a time (PiglinAi, PiglinBruteAi, HoglinAi, Zoglin). Ported here: bartering and admiring gold, the
// anger at players who wear none or who touch what piglins guard, hunting hoglins and fleeing them when outnumbered,
// shunning soul fire and zombified kin, crossbows and spears, dancing over a kill, and turning into zombies outside the
// Nether.
import type { Mod } from '../attributes';
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import { blockWithin } from '../worldborder';
import { PT, type Path } from './path';
import { landRandomPos, airAndWaterRandomPos, landPosAway, landPosAwayRange, defaultRandomPosTowards, BreedGoal, spawnChildFromBreeding, withinManhattan, PANIC_CAUSES, visibilityPercent } from './goals';
import { clipBox, clipLine } from './physics';
import { F } from '../../shared/stateinfo';
import { attributeValue } from '../../shared/itemdata';
import type { GroundItem } from './villager';
import type { ItemStack } from '../items';

const f = Math.fround;
const uniform = (m: Mob, lo: number, hi: number) => lo + m.rnd.int(hi - lo + 1);
const isMob = (t: unknown): t is Mob => t instanceof Mob;
const typeOf = (t: Target) => (t.isPlayer ? 'player' : (t as Mob).def.type);
/** EntityType.ITEM: the eyes of a dropped item */
const ITEM_EYE = 0.2125;

/** what the brain mobs need from the game */
export interface PiglinHooks {
  /** CrossbowItem.performShooting for a mob: one bolt at a target, so far off the mark */
  crossbow(owner: Mob, t: Target, uncertainty: number): void;
  /** the environment attribute gameplay/piglins_zombify where a mob stands */
  zombify(x: number, y: number, z: number): boolean;
}

/** Brain memories: values that may run out some ticks after they were set (ExpirableValue) */
export class Memories {
  private m = new Map<string, { v: any; until: number }>();
  constructor(private now: () => number) {}
  get<T = any>(k: string): T | undefined {
    const e = this.m.get(k); if (!e) return undefined;
    // (MemorySlot.tick: the time to live counts down once a tick and the memory goes when it was already at nought, so a
    // memory set for n ticks is still there n ticks later)
    if (e.until < this.now()) { this.m.delete(k); return undefined; }
    return e.v as T;
  }
  has(k: string): boolean { return this.get(k) !== undefined; }
  /** Brain.getTimeUntilExpiry: the ticks a memory has left (0 when it is gone or lasts for ever) */
  left(k: string): number { const e = this.m.get(k); if (!e || e.until === Infinity) return 0; return Math.max(0, e.until - this.now()); }
  set(k: string, v: any, ttl?: number) { if (v === undefined || v === null) this.m.delete(k); else this.m.set(k, { v, until: ttl === undefined ? Infinity : this.now() + ttl }); }
  erase(k: string) { this.m.delete(k); }
  /** Brain.clearMemories */
  clear() { this.m.clear(); }
  /** Brain.pack: the memories of these kinds that are there, with the ticks they have left (-1: for ever) */
  pack(keys: readonly string[]): Record<string, [any, number]> {
    const o: Record<string, [any, number]> = {};
    for (const k of keys) { const v = this.get(k); if (v !== undefined) { const e = this.m.get(k)!; o[k] = [v, e.until === Infinity ? -1 : e.until - this.now()]; } }
    return o;
  }
  /** the memories of a save back (a value with the ticks it has left, -1 for ever) */
  unpack(o: unknown) {
    if (!o || typeof o !== 'object') return;
    for (const [k, e] of Object.entries(o as Record<string, unknown>)) if (Array.isArray(e) && e.length === 2 && typeof e[1] === 'number') this.set(k, e[0], e[1] < 0 ? undefined : e[1]);
  }
}
/** PositionTracker: an entity (at its eyes or its feet), a dropped item, or a block */
interface Tracker { e?: Target | GroundItem; eye?: boolean; x: number; y: number; z: number }
interface WalkTarget { t: Tracker; speed: number; close: number }
const trackEntity = (e: Target | GroundItem, eye: boolean): Tracker => ({ e, eye, x: 0, y: 0, z: 0 });
const trackBlock = (x: number, y: number, z: number): Tracker => ({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) });
const isItem = (e: Target | GroundItem): e is GroundItem => 'stack' in e;
/** PositionTracker.currentPosition: an entity's eyes or feet, the middle of a block */
function trackerPos(t: Tracker): number[] {
  const e = t.e;
  if (!e) return [t.x + 0.5, t.y + 0.5, t.z + 0.5];
  if (isItem(e)) return [e.x, e.y + (t.eye ? ITEM_EYE : 0), e.z];
  return [e.x, t.eye ? e.eyeY : e.y, e.z];
}
/** PositionTracker.currentBlockPosition */
function trackerBlock(t: Tracker): number[] { const e = t.e; return e ? [Math.floor(e.x), Math.floor(e.y), Math.floor(e.z)] : [t.x, t.y, t.z]; }

/** the activities whose memory is erased when the brain leaves them (ActivityData.create with a memory) */
const ACTIVITY_MEMORY: Record<string, string> = { admire: 'admiring_item', fight: 'attack_target', avoid: 'avoid_target', celebrate: 'celebrate_location', play_dead: 'play_dead_ticks', ride: 'ride_target' };

/** the constructor of a kind of mob (abstract classes too), for Brained */
type MobCtor = abstract new (...args: any[]) => Mob;
/**
 * a mob with a brain: its sensors once a second, then its behaviours, steering the navigation and the look control through
 * its walk and look targets. A mixin, so that a kind of horse can have one too (camels)
 */
export function Brained<B extends MobCtor>(Base: B) {
abstract class BrainMob extends Base {
  readonly mem = new Memories(() => this.world.gameTime());
  activity = 'idle';
  /** NEAREST_LIVING_ENTITIES and NEAREST_VISIBLE_LIVING_ENTITIES, nearest first (the player is one of them) */
  nearest: Target[] = []; visible: Target[] = [];
  private sensorIn: number;
  // LookAtTargetSink and MoveToTargetSink (the tick they end, -1 when they do not run), and the RunOne gates that do nothing for a while
  private lookEnd = -1; private walkEnd = -1; private walkLast: number[] | null = null; private walkCooldown = 0; private walkPath: Path | null = null;
  private gates = new Map<string, number>();
  constructor(...args: any[]) { super(...args); this.sensorIn = this.rnd.int(20); }
  /** LivingEntity.getVisibilityPercent */
  private visibility(t: Target): number { return visibilityPercent(t, this as unknown as Mob); }
  /** TargetingConditions.test for the follow range: never less than two blocks */
  private inRange(t: Target): boolean { const r = Math.max(this.followRange * this.visibility(t), 2); return this.distSq(t.x, t.y, t.z) <= r * r; }
  /** Sensor.isEntityTargetable (forNonCombat): alive, in range and in sight */
  targetable(t: Target): boolean { return t.alive && this.inRange(t) && this.canSee(t.x, t.eyeY, t.z); }
  /** Sensor.isEntityAttackable (forCombat): also no creative player; `ignoreSight` for isEntityAttackableIgnoringLineOfSight */
  attackable(t: Target, ignoreSight = false): boolean { return t.alive && !t.creative && !(t.isPlayer && this.world.difficultyId() === 0) && t !== this && this.inRange(t) && (ignoreSight || this.canSee(t.x, t.eyeY, t.z)); }
  /** the specific sensors of the kind, after the living things around were looked at */
  protected abstract sense(): void;
  /** the behaviours of the core and of the activity it is in, then the choice of activity (updateActivity) */
  protected abstract think(): void;
  protected customServerAiStep() {
    if (--this.sensorIn <= 0) { this.sensorIn = 20; this.senseLiving(); this.sense(); }
    this.think();
    this.lookSink(); this.walkSink();
    super.customServerAiStep();
  }
  /** NearestLivingEntitySensor and NearestPlayerSensor: within the follow range, nearest first */
  private senseLiving() {
    const w = this.world, b = this.box(), r = this.followRange, list: Target[] = [];
    const near = (q: number[]) => q[3] > b[0] - r && q[0] < b[3] + r && q[4] > b[1] - r && q[1] < b[4] + r && q[5] > b[2] - r && q[2] < b[5] + r;
    for (const o of w.mobs) if (o !== this && o.alive && near(o.box())) list.push(o);
    const p = w.player, pw = p.width / 2;
    if (p.alive && near([p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw])) list.push(p);
    list.sort((a, c) => this.distSq(a.x, a.y, a.z) - this.distSq(c.x, c.y, c.z));
    this.nearest = list; this.visible = list.filter((t) => this.targetable(t));
    const pl = p.alive && this.distSq(p.x, p.y, p.z) < r * r && this.targetable(p) ? p : undefined;
    this.mem.set('nearest_visible_player', pl); this.mem.set('nearest_visible_attackable_player', pl && this.attackable(pl) ? pl : undefined);
  }
  /** EntityTracker.isVisibleBy: a living thing must be among those it sees */
  private trackerVisible(t: Tracker): boolean {
    const e = t.e; if (!e || isItem(e)) return true;
    return e.alive && this.visible.includes(e);
  }
  // ---------------- the targets behaviours set
  setWalk(t: Tracker, speed: number, close = 0) { this.mem.set('walk_target', { t, speed, close } as WalkTarget); }
  setLook(t: Tracker) { this.mem.set('look_target', t); }
  /** BehaviorUtils.setWalkAndLookTargetMemories */
  walkAndLook(t: Tracker, speed: number, close: number) { this.setLook(t); this.setWalk(t, speed, close); }
  /** PiglinAi.stopWalking */
  stopWalking() { this.mem.erase('walk_target'); this.nav.stop(); }
  /** LookAtTargetSink(45, 90): the head follows the look target while it lasts and can be seen */
  private lookSink() {
    const M = this.mem, now = this.world.gameTime(), lt = M.get<Tracker>('look_target');
    if (this.lookEnd < 0) { if (!lt) return; this.lookEnd = now + 45 + this.rnd.int(46); }
    if (now > this.lookEnd || !lt || !this.trackerVisible(lt)) { M.erase('look_target'); this.lookEnd = -1; return; }
    const p = trackerPos(lt); this.lookCtl.setLookAt(p[0], p[1], p[2]);
  }
  private reached(wt: WalkTarget): boolean {
    const b = trackerBlock(wt.t);
    return Math.abs(b[0] - Math.floor(this.x)) + Math.abs(b[1] - Math.floor(this.y)) + Math.abs(b[2] - Math.floor(this.z)) <= wt.close;
  }
  /** MoveToTargetSink.tryComputePath: a path to the block, or a step towards it; a target it cannot reach is remembered */
  private computePath(wt: WalkTarget): boolean {
    const b = trackerBlock(wt.t), M = this.mem;
    this.walkPath = this.nav.createPath(b[0], b[1], b[2], 0);
    if (this.reached(wt)) { M.erase('cant_reach_walk_target_since'); return false; }
    if (this.walkPath && this.walkPath.reached) M.erase('cant_reach_walk_target_since');
    else if (!M.has('cant_reach_walk_target_since')) M.set('cant_reach_walk_target_since', this.world.gameTime());
    if (this.walkPath) return true;
    const p = defaultRandomPosTowards(this, 10, 7, b[0] + 0.5, b[1], b[2] + 0.5, Math.PI / 2);
    if (p) { this.walkPath = this.nav.createPath(p[0], p[1], p[2], 0); return !!this.walkPath; }
    return false;
  }
  /** MoveToTargetSink.checkExtraStartConditions: a kind that may not set off (an armadillo rolled up) */
  protected mayWalk(): boolean { return true; }
  /** MoveToTargetSink.start and stop of a kind's own sink (a breeze slides) */
  protected walkStarted() {}
  protected walkStopped() {}
  /** MoveToTargetSink (150 to 250 ticks at most): a path to the walk target, made again when the target moves more than two blocks */
  /** MoveToTargetSink's shortest and longest time on one walk target (150 and 250 unless a kind says otherwise) */
  protected sinkTimes: [number, number] = [150, 250];
  private walkSink() {
    const M = this.mem, now = this.world.gameTime();
    let wt = M.get<WalkTarget>('walk_target');
    if (this.walkEnd < 0) {
      if (!wt || !this.mayWalk()) return;
      if (this.walkCooldown > 0) { this.walkCooldown--; return; }
      const reached = this.reached(wt);
      if (reached || !this.computePath(wt)) { M.erase('walk_target'); if (reached) M.erase('cant_reach_walk_target_since'); return; }
      this.walkLast = trackerBlock(wt.t); this.walkEnd = now + this.sinkTimes[0] + this.rnd.int(this.sinkTimes[1] - this.sinkTimes[0] + 1);
      this.nav.moveToPath(this.walkPath, wt.speed);
      this.walkStarted();
    }
    wt = M.get<WalkTarget>('walk_target');
    if (now > this.walkEnd || !wt || this.nav.isDone() || this.reached(wt)) {
      if (wt && !this.reached(wt) && this.nav.stuck) this.walkCooldown = this.rnd.int(40);
      this.nav.stop(); M.erase('walk_target'); this.walkEnd = -1; this.walkPath = null;
      this.walkStopped();
      return;
    }
    const b = trackerBlock(wt.t), l = this.walkLast!;
    if ((b[0] - l[0]) ** 2 + (b[1] - l[1]) ** 2 + (b[2] - l[2]) ** 2 > 4 && this.computePath(wt)) { this.walkLast = b; this.nav.moveToPath(this.walkPath, wt.speed); }
  }
  /** RunOne: its behaviours tried in a weighted random order until one starts; doing nothing holds the gate for a while */
  protected runOne(gate: string, opts: [number, (() => boolean) | [number, number]][]) {
    const now = this.world.gameTime();
    if ((this.gates.get(gate) ?? -1) >= now) return;
    const order = opts.map((o) => ({ k: -Math.pow(this.rnd.float(), 1 / o[0]), b: o[1] })).sort((a, c) => a.k - c.k);
    for (const { b } of order) {
      if (Array.isArray(b)) { this.gates.set(gate, now + uniform(this, b[0], b[1]) + 1); return; }
      if (b()) return;
    }
  }
  /** SetEntityLookTarget: the nearest it sees of a kind (or that a test likes) within a distance, while it looks at nothing */
  protected lookAtNearest(test: (t: Target) => boolean, dist: number): boolean {
    if (this.mem.has('look_target')) return false;
    const t = this.visible.find((o) => test(o) && this.distSq(o.x, o.y, o.z) <= dist * dist);
    if (!t) return false;
    this.setLook(trackEntity(t, true)); return true;
  }
  /** RandomStroll.stroll: somewhere about on land, while it walks nowhere */
  protected stroll(speed: number, h = 10, v = 7): boolean {
    if (this.mem.has('walk_target')) return false;
    const p = landRandomPos(this, h, v);
    if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); else this.mem.erase('walk_target');
    return true;
  }
  /** InteractWith: up to one of a kind it sees within a distance, to stop that close */
  protected interactWithKind(kind: string, dist: number, speed: number, close: number): boolean {
    if (this.mem.has('walk_target') || !this.visible.some((o) => typeOf(o) === kind)) return false;
    const t = this.visible.find((o) => typeOf(o) === kind && this.distSq(o.x, o.y, o.z) <= dist * dist);
    if (t) { this.mem.set('interaction_target', t); this.setLook(trackEntity(t, true)); this.setWalk(trackEntity(t, false), speed, close); }
    return true;
  }
  /** SetWalkTargetFromLookTarget: to what it looks at */
  protected walkToLook(speed: number, close: number): boolean {
    const lt = this.mem.get<Tracker>('look_target');
    if (this.mem.has('walk_target') || !lt) return false;
    this.setWalk(lt, speed, close); return true;
  }
  /** SetWalkTargetAwayFrom: off from a point closer than the distance, unless it walks elsewhere already (and may not change that) */
  protected walkAwayFrom(ax: number, ay: number, az: number, speed: number, dist: number, interrupt: boolean): boolean {
    const cur = this.mem.get<WalkTarget>('walk_target');
    if (cur && !interrupt) return false;
    if ((this.x - ax) ** 2 + (this.y - ay) ** 2 + (this.z - az) ** 2 >= dist * dist) return false;
    if (cur && cur.speed === speed) {
      const c = trackerPos(cur.t);
      if ((c[0] - this.x) * (ax - this.x) + (c[1] - this.y) * (ay - this.y) + (c[2] - this.z) * (az - this.z) < 0) return false;
    }
    for (let i = 0; i < 10; i++) { const p = landPosAway(this, 16, 7, ax, az); if (p) { this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); break; } }
    return true;
  }
  /** BehaviorUtils.getNearestTarget: the nearer of a remembered one and another */
  nearer(a: Target | undefined, b: Target): Target { return a && this.distSq(a.x, a.y, a.z) <= this.distSq(b.x, b.y, b.z) ? a : b; }
  /** BehaviorUtils.isOtherTargetMuchFurtherAwayThanCurrentAttackTarget */
  protected muchFurther(t: Target, margin: number): boolean {
    const cur = this.mem.get<Target>('attack_target'); if (!cur) return false;
    return this.distSq(t.x, t.y, t.z) > this.distSq(cur.x, cur.y, cur.z) + margin * margin;
  }
  /** a crossbow or a spear: what the mob cannot hit with (Mob.canUseNonMeleeWeapon) */
  protected nonMelee(): boolean { return false; }
  /** BehaviorUtils.isWithinAttackRange: a crossbow reaches eight blocks less the margin, anything else a blow */
  protected withinAttackRange(t: Target, margin: number): boolean {
    if (this.hand === 'crossbow' && this.nonMelee()) { const d = 8 - margin; return this.distSq(t.x, t.y, t.z) < d * d; }
    return this.inMeleeRange(t);
  }
  /** SetWalkTargetFromAttackTargetIfTargetOutOfReach */
  protected chase(t: Target, speed: number) {
    if (this.visible.includes(t) && this.withinAttackRange(t, 1)) this.mem.erase('walk_target');
    else { this.setLook(trackEntity(t, true)); this.setWalk(trackEntity(t, false), speed, 0); }
  }
  /** MeleeAttack: a blow when in reach and seen, then a cooldown */
  protected melee(t: Target, cooldown: number, hit: (t: Target) => void) {
    if (this.mem.has('attack_cooling_down') || this.nonMelee() || !this.inMeleeRange(t) || !this.visible.includes(t)) return;
    this.setLook(trackEntity(t, true)); this.swingTime = 0; hit(t);
    this.mem.set('attack_cooling_down', true, cooldown);
  }
  /** StopAttackingIfTargetInvalid: gone, a creative player, ten seconds out of reach, or no longer fit to attack */
  protected keepTarget(stop: (t: Target) => boolean, onErase?: (t: Target) => void): Target | undefined {
    const M = this.mem, t = M.get<Target>('attack_target'); if (!t) return undefined;
    const since = M.get<number>('cant_reach_walk_target_since');
    if (!t.alive || t.creative || (since !== undefined && this.world.gameTime() - since > 200) || stop(t)) { onErase?.(t); M.erase('attack_target'); return undefined; }
    return t;
  }
  /** StartAttacking */
  protected startAttacking(t: Target | undefined): boolean {
    if (this.mem.has('attack_target') || !t || t.creative || !t.alive) return false;
    this.mem.set('attack_target', t); this.mem.erase('cant_reach_walk_target_since');
    return true;
  }
  /** SetEntityLookTargetSometimes: once in a while the nearest thing it sees within so many blocks (eight unless told) */
  private lookSometimesIn = 0;
  protected lookSometimes(lo: number, hi: number, dist = 8) {
    if (this.mem.has('look_target')) return;
    const t = this.visible.find((o) => this.distSq(o.x, o.y, o.z) <= dist * dist); if (!t) return;
    // (Ticker.tickDownAndCheck)
    if (this.lookSometimesIn === 0) { this.lookSometimesIn = uniform(this, lo, hi) - 1; return; }
    if (--this.lookSometimesIn !== 0) return;
    this.setLook(trackEntity(t, true));
  }
  // ---------------- the animal behaviours the brains of animals share
  private panicEnd = -1; private loveEnd = -1; private loveWith: Mob | null = null; private tempting = false; private lookTicker = 0;
  /** HurtBySensor, TemptingSensor (FOOD_TEMPTATIONS: a player within ten blocks holding the food) and AdultSensor (NEAREST_VISIBLE_ADULT) */
  protected senseAnimal(food: string) {
    const M = this.mem, p = this.world.player;
    M.set('hurt_by', this.recentDamage() ?? undefined);
    const holds = (id: string | null) => !!id && this.world.inTag(id, food);
    // (TemptingSensor: within the TEMPT_RANGE attribute, less far from a sneaking or invisible player, not a player that rides it)
    const range = Math.max(this.attrValue('tempt_range') * visibilityPercent(p, this as unknown as Mob), 2);
    M.set('tempting_player', p.alive && !p.spectator && this.distSq(p.x, p.y, p.z) <= range * range && (holds(p.held) || holds(p.offhand)) && p.vehicle !== this ? p : undefined);
    M.set('nearest_visible_adult', this.visible.find((t) => isMob(t) && t.def === this.def && !t.baby));
  }
  /** Swim: in water deeper than it can wade (or in lava), a jump now and then keeps it afloat */
  protected swimUp(chance: number) { if (((this.inWater && this.waterHeight > this.fluidJumpThreshold()) || this.inLava) && this.rnd.float() < chance) this.jumpNext = true; }
  /**
   * AnimalPanic: after a blow of a kind that panics it (or while it panics), away to a random spot nearby, for five or six
   * seconds; one on fire makes for water close by
   */
  protected animalPanic(now: number, speed: number, may = true, onStart?: () => void, causes: Set<string> = PANIC_CAUSES) {
    const M = this.mem;
    if (this.panicEnd < 0) {
      const hurt = M.get<string>('hurt_by');
      if (!((hurt !== undefined && causes.has(hurt)) || M.has('is_panicking')) || !may) return;
      onStart?.();
      this.panicEnd = now + uniform(this, 100, 120); M.set('is_panicking', true); this.data.panic = true; M.erase('walk_target'); this.nav.stop();
    }
    if (now > this.panicEnd) { this.panicEnd = -1; M.erase('is_panicking'); this.data.panic = false; return; }
    if (this.nav.isDone()) { const p = this.panicPos(); if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); }
  }
  /** AnimalPanic.getPanicPos and lookForWater: water within five blocks (two by two of it for a wide mob) when burning */
  private panicPos(): number[] | null {
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (this.fireTicks > 0 && !(w.info.flags[w.getState(bx, by, bz)] & F.SOLID)) {
      const water = (x: number, y: number, z: number) => (w.info.fluid[w.getState(x, y, z)] & 3) === 1, wide = Math.ceil(this.width) === 2;
      for (const [x, y, z] of withinManhattan(bx, by, bz, 5, 1, 5)) if (water(x, y, z) && (!wide || (water(x, y, z + 1) && water(x + 1, y, z) && water(x + 1, y, z + 1)))) return [x, y, z];
    }
    return this.panicSpot();
  }
  /** AnimalPanic's positionGetter: a spot on land nearby (a flying kind's: AirAndWaterRandomPos ahead) */
  protected panicSpot(): number[] | null { return landRandomPos(this, 5, 4); }
  /** RandomStroll.fly: somewhere in the air ahead (AirAndWaterRandomPos), while it goes nowhere */
  protected flyStroll(speed: number): boolean {
    if (this.mem.has('walk_target')) return false;
    const yr = (this.yRot * Math.PI) / 180, xr = (this.xRot * Math.PI) / 180, c = Math.cos(xr);
    const p = airAndWaterRandomPos(this, 10, 7, -2, -Math.sin(yr) * c, Math.cos(yr) * c, Math.fround(Math.PI / 2));
    if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); else this.mem.erase('walk_target');
    return true;
  }
  /** Animal.canMate: another of its kind, both in love (some kinds ask more) */
  protected canMateWith(o: Mob): boolean { return o !== this && o.def === this.def && this.inLove > 0 && o.inLove > 0; }
  /** AnimalMakeLove: to a partner it sees, and a young one after three to five and a half seconds within three blocks */
  protected makeLove(now: number, speed = 1, close = 2) {
    const M = this.mem;
    if (this.loveEnd < 0) {
      if (this.inLove <= 0) return;
      const p = this.visible.find((t): t is Mob => isMob(t) && this.canMateWith(t) && !t.isPanicking());
      if (!p) return;
      this.loveWith = p; M.set('breed_target', p); (p as unknown as { mem?: Memories }).mem?.set('breed_target', this);
      this.walkAndLook(trackEntity(p, true), speed, close);
      this.loveEnd = now + 60 + this.rnd.int(50);
    }
    const p = this.loveWith;
    if (!p || !p.alive || !this.canMateWith(p) || !this.visible.includes(p) || now > this.loveEnd || this.isPanicking()) {
      M.erase('breed_target'); M.erase('walk_target'); M.erase('look_target'); this.loveEnd = -1; this.loveWith = null; return;
    }
    this.walkAndLook(trackEntity(p, true), speed, close);
    if (this.distSq(p.x, p.y, p.z) < 9 && now >= this.loveEnd) {
      this.bredWith(p);
      M.erase('breed_target'); (p as unknown as { mem?: Memories }).mem?.erase('breed_target');
    }
  }
  /** Animal.spawnChildFromBreeding (a frog lays spawn instead) */
  protected bredWith(p: Mob) { spawnChildFromBreeding(this, p); }
  /** FollowTemptation: starts while a player tempts it and it is not cooling down, breeding or panicking */
  protected startTempt(speed: number, close: number, eyes = false): boolean {
    const M = this.mem;
    if (!M.has('tempting_player') || M.has('temptation_cooldown') || M.has('breed_target') || M.has('is_panicking')) return false;
    this.tempting = true; this.data.tempted = true; this.temptTick(speed, close, eyes); return true;
  }
  /** FollowTemptation.tick: after the player to so close, looking at them (`eyes`: lookInTheEyes, to their eyes); true while it follows */
  protected temptTick(speed: number, close: number, eyes = false): boolean {
    if (!this.tempting) return false;
    const M = this.mem, p = M.get<Target>('tempting_player');
    if (!p || M.has('breed_target') || M.has('is_panicking')) {
      this.tempting = false; this.data.tempted = false; M.set('temptation_cooldown', true, 100); M.erase('walk_target'); M.erase('look_target');
      return false;
    }
    this.setLook(trackEntity(p, true));
    if (this.distSq(p.x, p.y, p.z) < close * close) M.erase('walk_target'); else this.setWalk(trackEntity(p, eyes), speed, 2);
    return true;
  }
  /** BabyFollowAdult (from five to sixteen blocks off) */
  protected followAdult(speed: number, min = 5, max = 16): boolean {
    const a = this.mem.get<Target>('nearest_visible_adult'); if (!this.baby || !a || this.mem.has('walk_target')) return false;
    const d = this.distSq(a.x, a.y, a.z); if (!(d < (max + 1) * (max + 1) && d >= min * min)) return false;
    this.setLook(trackEntity(a, true)); this.setWalk(trackEntity(a, false), speed, min - 1); return true;
  }
  /** SetEntityLookTargetSometimes(PLAYER): now and then at a player it sees within so many blocks */
  protected lookAtPlayerSometimes(dist: number, lo: number, hi: number) {
    const M = this.mem, p = this.world.player;
    if (M.has('look_target') || !this.visible.includes(p) || this.distSq(p.x, p.y, p.z) > dist * dist) return;
    if (this.lookTicker === 0) { this.lookTicker = uniform(this, lo, hi) - 1; return; }
    if (--this.lookTicker !== 0) return;
    this.setLook(trackEntity(p, true));
  }
  /** RandomLookAround: while it looks at nothing and has not glanced about lately, at a block a little to one side */
  protected randomLookAround(lo: number, hi: number, maxYaw: number, minPitch: number, maxPitch: number) {
    const M = this.mem; if (M.has('look_target') || M.has('gaze_cooldown')) return;
    const DEG = Math.PI / 180, pitch = Math.min(Math.max(this.rnd.float() * (maxPitch - minPitch) + minPitch, -90), 90);
    let yaw = (this.yRot + 2 * this.rnd.float() * maxYaw - maxYaw) % 360; if (yaw >= 180) yaw -= 360; if (yaw < -180) yaw += 360;
    // Vec3.directionFromRotation from the eyes
    const c = Math.cos(pitch * DEG), x = this.x - Math.sin(yaw * DEG) * c, y = this.eyeY - Math.sin(pitch * DEG), z = this.z + Math.cos(yaw * DEG) * c;
    M.set('look_target', trackBlock(x, y, z));
    M.set('gaze_cooldown', true, uniform(this, lo, hi));
  }
  /** the nearest block of a block tag within eight blocks sideways and four up and down, by Manhattan distance */
  protected findBlock(tag: string, lit = false): number[] | undefined {
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    let best: number[] | undefined, bd = Infinity;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
      const d = Math.abs(dx) + Math.abs(dy) + Math.abs(dz); if (d >= bd) continue;
      const s = w.getState(bx + dx, by + dy, bz + dz); if (s === 0 || !w.blockTag(s, tag)) continue;
      // PiglinSpecificSensor.isValidRepellent: a soul campfire only while it burns
      if (lit && w.blocks.name(s) === 'soul_campfire' && w.blocks.get(s, 'lit') !== 'true') continue;
      best = [bx + dx, by + dy, bz + dz]; bd = d;
    }
    return best;
  }
  /** Brain.setActiveActivityToFirstValid: the memory of the activity it leaves is erased; a new one may make a sound */
  protected setActivity(a: string): boolean {
    if (a === this.activity) return false;
    const mem = this.activityMemory(this.activity); if (mem) this.mem.erase(mem);
    this.activity = a; return true;
  }
  /** the memory an activity erases when the brain leaves it (none for a kind whose activities were made without one) */
  protected activityMemory(a: string): string | undefined { return ACTIVITY_MEMORY[a]; }
  /** the conversion clock (AbstractPiglin and Hoglin.customServerAiStep): three hundred ticks where piglins zombify, shaking all the while */
  protected converting(h: PiglinHooks): boolean { return !this.data.immune && h.zombify(this.x, this.y, this.z); }
  protected tickConversion(h: PiglinHooks, into: string, sound: string) {
    if (!this.converting(h)) { this.data.overworld = 0; this.data.convert = undefined; return; }
    this.data.overworld = (this.data.overworld ?? 0) + 1; this.data.convert = 1;
    if (this.data.overworld > 300) {
      this.playSound(sound);
      const z = this.convertInto(into);
      if (z) z.effects.add({ id: 'nausea', dur: 200, amp: 0 });
    }
  }
  protected convertInto(into: string): Mob | null { return this.world.convert(this, into); }
  /** InteractWithDoor: wooden doors on the path are opened, and closed again once passed (unless one of its kind comes through) */
  private doorNode: unknown = null; private doorCooldown = 0;
  protected doors() {
    const w = this.world, path = this.walkEnd >= 0 ? this.nav.path : null, open = (this.data.doors ??= []) as number[][];
    const isDoor = (x: number, y: number, z: number) => { const st = w.getState(x, y, z); return w.info.isA(w.blocks.name(st), 'DoorBlock') && w.blockTag(st, 'mob_interactable_doors') ? st : -1; };
    if (!path || path.nextNodeIndex <= 0 || path.isDone()) return;
    const next = path.nextNode;
    if (this.doorNode === next) this.doorCooldown = 20; else if (--this.doorCooldown > 0) return;
    this.doorNode = next;
    const from = path.nodes[path.nextNodeIndex - 1], to = next;
    for (const n of [from, to]) {
      const st = isDoor(n.x, n.y, n.z); if (st < 0) continue;
      if (w.blocks.get(st, 'open') !== 'true') w.villagers?.setDoorOpen(n.x, n.y, n.z, true);
      if (!open.some((d) => d[0] === n.x && d[1] === n.y && d[2] === n.z)) open.push([n.x, n.y, n.z]);
    }
    for (let i = open.length - 1; i >= 0; i--) {
      const [x, y, z] = open[i];
      if ((from.x === x && from.y === y && from.z === z) || (to.x === x && to.y === y && to.z === z)) continue;
      open.splice(i, 1);
      if ((x + 0.5 - this.x) ** 2 + (y + 0.5 - this.y) ** 2 + (z + 0.5 - this.z) ** 2 >= 9) continue;
      const st = w.getState(x, y, z);
      if (!w.info.isA(w.blocks.name(st), 'DoorBlock') || w.blocks.get(st, 'open') !== 'true') continue;
      const coming = this.nearest.some((o) => isMob(o) && o.def.type === this.def.type && (x + 0.5 - o.x) ** 2 + (y + 0.5 - o.y) ** 2 + (z + 0.5 - o.z) ** 2 < 4 && (() => {
        const p = o.nav.path; if (!p || p.isDone() || p.nextNodeIndex <= 0) return false;
        const a = p.nodes[p.nextNodeIndex - 1], b = p.nextNode; return (a.x === x && a.y === y && a.z === z) || (b.x === x && b.y === y && b.z === z);
      })());
      if (!coming) w.villagers?.setDoorOpen(x, y, z, false);
    }
  }
}
return BrainMob;
}
/** the brain mobs that are no horses (piglins, hoglins, goats, frogs...) */
export abstract class BrainMob extends Brained(Mob) {}
export { trackEntity, trackBlock, trackerPos };
export type { Tracker, WalkTarget };

// ---------------- hoglins and zoglins
/** HoglinBase.hurtAndThrowTarget: a grown one strikes for half its damage plus up to the rest at random, and tosses what it hit */
function hoglinHit(m: Mob, t: Target): boolean {
  const dmg = m.attackDamage(), actual = !m.baby && Math.trunc(dmg) > 0 ? dmg / 2 + m.rnd.int(Math.trunc(dmg)) : dmg;
  const src: HurtSource = { by: m, x: m.x, y: m.y, z: m.z };
  const hurt = t.isPlayer ? m.world.hurtPlayer('mob', actual, src) : (t as Mob).hurt('mob', actual, src);
  if (hurt && !m.baby) throwTarget(m, t);
  return hurt;
}
/** HoglinBase.throwTarget: the attack knockback less the target's resistance, sideways and up (the turn is read in radians) */
function throwTarget(m: Mob, t: Target) {
  const kb = 1 - (isMob(t) ? t.kbResist() : 0); if (kb <= 0) return;
  const xd = t.x - m.x, zd = t.z - m.z, l = Math.hypot(xd, zd);
  const turn = m.rnd.int(21) - 10, hs = kb * (m.rnd.float() * 0.5 + 0.2);
  const nx = l > 1.0e-4 ? (xd / l) * hs : 0, nz = l > 1.0e-4 ? (zd / l) * hs : 0;
  const c = f(Math.cos(turn)), s = f(Math.sin(turn)), px = nx * c + nz * s, pz = nz * c - nx * s, vy = kb * m.rnd.float() * 0.5;
  if (t.isPlayer) m.world.launchPlayer?.(vy, px, pz); else { const o = t as Mob; o.vx += px; o.vy += vy; o.vz += pz; }
}
export class Hoglin extends BrainMob {
  /** attackAnimationRemainingTicks: the headbutt */
  attackAnim = 0;
  constructor(w: MobWorld, def: MobDef, private h: PiglinHooks) { super(w, def); }
  get adult(): boolean { return !this.baby; }
  /** Hoglin.canBeHunted */
  get huntable(): boolean { return this.adult && !this.data.cannotBeHunted; }
  /** Hoglin.ageBoundaryReached: a young one hits for half a point */
  attackDamage(): number { return this.baby ? 0.5 + this.effects.attackBonus() : super.attackDamage(); }
  readNbt(nbt: any) { if (nbt.CannotBeHunted) this.data.cannotBeHunted = true; if (nbt.IsImmuneToZombification) this.data.immune = true; }
  /** Hoglin.getWalkTargetValue: not near the repellent it knows of; crimson nylium is home */
  walkTargetValue(x: number, y: number, z: number): number {
    const r = this.mem.get<number[]>('nearest_repellent');
    if (r && (r[0] - x) ** 2 + (r[1] - y) ** 2 + (r[2] - z) ** 2 < 64) return -1;
    return this.world.blocks.name(this.world.getState(x, y - 1, z)) === 'crimson_nylium' ? 10 : 0;
  }
  protected aiStep() { if (this.attackAnim > 0) this.attackAnim--; super.aiStep(); }
  /** HoglinSpecificSensor and the NEAREST_ADULT sensor */
  protected sense() {
    const M = this.mem;
    M.set('nearest_repellent', this.findBlock('hoglin_repellents'));
    let piglins = 0, nearestPiglin: Target | undefined; const hoglins: Hoglin[] = [];
    for (const t of this.visible) {
      if (!isMob(t) || t.baby) continue;
      if (t instanceof Piglin && !t.brute) { piglins++; nearestPiglin ??= t; }
      if (t instanceof Hoglin) hoglins.push(t);
    }
    M.set('nearest_visible_adult_piglin', nearestPiglin); M.set('nearest_visible_adult_hoglins', hoglins);
    M.set('visible_adult_piglin_count', piglins); M.set('visible_adult_hoglin_count', hoglins.length);
    M.set('nearest_visible_adult', this.visible.find((t) => isMob(t) && t.def.type === this.def.type && !t.baby));
  }
  /** HoglinAi.piglinsOutnumberHoglins */
  private piglinsOutnumber(): boolean { return this.adult && (this.mem.get<number>('visible_adult_piglin_count') ?? 0) > (this.mem.get<number>('visible_adult_hoglin_count') ?? 0) + 1; }
  /** BecomePassiveIfMemoryPresent: near a repellent it stops fighting for ten seconds */
  private becomePassive() { const M = this.mem; if (M.has('nearest_repellent') && !M.has('pacified')) { M.set('pacified', true, 200); M.erase('attack_target'); } }
  protected think() {
    const M = this.mem;
    if (this.activity === 'fight') {
      this.becomePassive();
      let t = M.get<Target>('attack_target');
      if (t) this.chase(t, 1);
      t = M.get<Target>('attack_target');
      if (t) this.melee(t, this.baby ? 15 : 40, (x) => this.strike(x));
      this.keepTarget(() => false);
      // EraseMemoryIf(isBreeding)
      if (this.inLove > 0) M.erase('attack_target');
    } else if (this.activity === 'avoid') {
      const a = M.get<Target>('avoid_target');
      if (a) this.walkAwayFrom(a.x, a.y, a.z, f(1.3), 15, false);
      this.idleMove();
      this.lookSometimes(30, 60);
      if (this.adult && !this.piglinsOutnumber()) M.erase('avoid_target');
    } else {
      this.becomePassive();
      const r = M.get<number[]>('nearest_repellent'); if (r) this.walkAwayFrom(r[0] + 0.5, r[1], r[2] + 0.5, 1, 8, true);
      // StartAttacking (HoglinAi.findNearestValidAttackTarget): the player it sees, unless calmed down or in love
      if (!M.has('pacified') && this.inLove <= 0) this.startAttacking(M.get<Target>('nearest_visible_attackable_player'));
      if (this.adult) { const pg = M.get<Target>('nearest_visible_adult_piglin'); if (pg) this.walkAwayFrom(pg.x, pg.y, pg.z, f(0.4), 8, false); }
      this.lookSometimes(30, 60);
      // BabyFollowAdult: the young keep within five to sixteen blocks of a grown one
      if (this.baby && !M.has('walk_target')) {
        const a = M.get<Target>('nearest_visible_adult');
        if (a) { const d = this.distSq(a.x, a.y, a.z); if (d < 17 * 17 && d >= 25) this.setWalk(trackEntity(a, false), f(0.6), 4); }
      }
      this.idleMove();
    }
    // HoglinAi.updateActivity
    if (this.setActivity(M.has('attack_target') ? 'fight' : M.has('avoid_target') ? 'avoid' : 'idle')) this.playSound(this.activitySound());
    this.aggressive = M.has('attack_target');
    this.tickConversion(this.h, 'zoglin', 'entity.hoglin.converted_to_zombified');
  }
  private idleMove() { this.runOne('move', [[2, () => this.stroll(f(0.4))], [2, () => this.walkToLook(f(0.4), 3)], [1, [30, 60]]]); }
  /** HoglinAi.getSoundForActivity */
  activitySound(): string {
    if (this.activity === 'avoid' || this.converting(this.h)) return 'entity.hoglin.retreat';
    if (this.activity === 'fight') return 'entity.hoglin.angry';
    return this.mem.has('nearest_repellent') ? 'entity.hoglin.retreat' : 'entity.hoglin.ambient';
  }
  /** Hoglin.doHurtTarget */
  private strike(t: Target) {
    this.attackAnim = 10; this.playSound('entity.hoglin.attack');
    // HoglinAi.onHitTarget: a grown one that hits a piglin while the piglins outnumber them runs (and the herd with it), else the herd joins in
    if (this.adult) {
      if (isMob(t) && t.def.type === 'piglin' && this.piglinsOutnumber()) { this.setAvoid(t); for (const o of this.mem.get<Hoglin[]>('nearest_visible_adult_hoglins') ?? []) o.retreatFrom(t); }
      else for (const o of this.mem.get<Hoglin[]>('nearest_visible_adult_hoglins') ?? []) o.attackIfCloser(t);
    }
    hoglinHit(this, t);
  }
  private setAvoid(t: Target) { const M = this.mem; M.erase('attack_target'); M.erase('walk_target'); M.set('avoid_target', t, uniform(this, 100, 400)); }
  /** HoglinAi.retreatFromNearestTarget */
  retreatFromNearest(t: Target) { const M = this.mem; let n = t; n = this.nearer(M.get('avoid_target'), n); n = this.nearer(M.get('attack_target'), n); this.setAvoid(n); }
  retreatFrom(t: Target) { this.retreatFromNearest(t); }
  /** HoglinAi.setAttackTarget */
  private setAttack(t: Target) { const M = this.mem; M.erase('cant_reach_walk_target_since'); M.set('attack_target', t, 200); }
  /** HoglinAi.setAttackTargetIfCloserThanCurrent */
  attackIfCloser(t: Target) { if (this.mem.has('pacified')) return; this.setAttack(this.nearer(this.mem.get('attack_target'), t)); }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src), by = src?.by;
    if (r && by && by !== this) {
      // HoglinAi.wasHurtBy: the young flee; the grown strike back (and the herd with them), unless fleeing piglins
      const M = this.mem; M.erase('pacified'); this.inLove = 0;
      if (this.baby) this.retreatFromNearest(by);
      else if ((this.activity !== 'avoid' || typeOf(by) !== 'piglin') && typeOf(by) !== 'hoglin' && !this.muchFurther(by, 4) && this.attackable(by)) {
        this.setAttack(by);
        for (const o of M.get<Hoglin[]>('nearest_visible_adult_hoglins') ?? []) o.attackIfCloser(by);
      }
    }
    return r;
  }
  /** Animal.mobInteract: crimson fungus, unless calmed down; a hoglin that was fed stays */
  interact(item: string | null): boolean {
    if (this.mem.has('pacified') && item && this.world.inTag(item, this.def.food)) return false;
    const r = super.interact(item); if (r) this.data.persistent = true;
    return r;
  }
  /** Hoglin: the young drop no loot but give their three points of experience */
  protected die() {
    if (!this.baby) { super.die(); return; }
    this.useTicks = -1;
    this.world.gameEvent?.('entity_die', this.x, this.y, this.z, this);
    if (this.killedByPlayer && !this.data.xpConsumed && this.dropsLoot()) this.world.giveXp(3, this.x, this.y, this.z);
  }
  protected convertInto(into: string): Mob | null { const z = super.convertInto(into); if (z && this.data.persistent) z.data.persistent = true; return z; }
}
export class Zoglin extends BrainMob {
  attackAnim = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  attackDamage(): number { return this.baby ? 0.5 + this.effects.attackBonus() : super.attackDamage(); }
  protected aiStep() { if (this.attackAnim > 0) this.attackAnim--; super.aiStep(); }
  protected sense() {}
  protected think() {
    const M = this.mem;
    if (this.activity === 'fight') {
      let t = M.get<Target>('attack_target');
      if (t) this.chase(t, 1);
      t = M.get<Target>('attack_target');
      if (t) this.melee(t, this.baby ? 15 : 40, (x) => { this.attackAnim = 10; this.playSound('entity.zoglin.attack'); hoglinHit(this, x); });
      this.keepTarget(() => false);
    } else {
      // Zoglin.findNearestValidAttackTarget: anything it sees but zoglins and creepers
      this.startAttacking(this.visible.find((o) => typeOf(o) !== 'zoglin' && typeOf(o) !== 'creeper' && this.attackable(o)));
      this.lookSometimes(30, 60);
      this.runOne('move', [[2, () => this.stroll(f(0.4))], [2, () => this.walkToLook(f(0.4), 3)], [1, [30, 60]]]);
    }
    // Zoglin.updateActivity: an angry sound as the fight starts
    if (this.setActivity(M.has('attack_target') ? 'fight' : 'idle') && this.activity === 'fight') this.playSound('entity.zoglin.angry');
    this.aggressive = M.has('attack_target');
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src), by = src?.by;
    if (r && by && by !== this && !by.creative && by.alive && !this.muchFurther(by, 4)) { this.mem.erase('cant_reach_walk_target_since'); this.mem.set('attack_target', by, 200); }
    return r;
  }
}

// ---------------- piglins and piglin brutes
const ADMIRE = 119;
/** the armour slots of a mob, head first, with the equipment slot each item names */
const ARMOR_SLOTS = ['head', 'chest', 'legs', 'feet'];
export class Piglin extends BrainMob {
  // CrossbowAttack and the spear behaviours (SpearApproach, SpearAttack, SpearRetreat) keep their own state
  private cb = { running: false, state: 0, delay: 0, end: 0 };
  private spear: { status?: 'approach' | 'charging' | 'retreat'; run?: 'approach' | 'attack' | 'retreat'; engage: number; pos: number[] | null; flee: number[] | null; fleeTime: number; end: number } = { engage: 0, pos: null, flee: null, fleeTime: 0, end: 0 };
  constructor(w: MobWorld, def: MobDef, private h: PiglinHooks) {
    super(w, def);
    // AbstractPiglin: doors on the way open for it, fire is kept away from
    this.nav.canOpenDoors = true;
    this.malusOverride.set(PT.FIRE_IN_NEIGHBOR, 16); this.malusOverride.set(PT.FIRE, -1);
  }
  get brute(): boolean { return this.def.type === 'piglin_brute'; }
  get adult(): boolean { return !this.baby; }
  /** Piglin.SPEED_MODIFIER_BABY: a fifth on top of the base speed */
  speedMods(): Mod[] { return this.baby && !this.brute ? [{ amount: 0.2, operation: 'add_multiplied_base' }] : []; }
  get canHunt(): boolean { return !this.brute && !this.data.cannotHunt; }
  get xpReward(): number { return this.brute ? 20 : 5; }
  readNbt(nbt: any) {
    const main = nbt.equipment?.mainhand?.id ?? nbt.HandItems?.[0]?.id;
    if (typeof main === 'string') this.hand = main.replace('minecraft:', '');
    if (nbt.IsBaby) this.age = -24000;
    if (nbt.CannotHunt) this.data.cannotHunt = true;
    if (nbt.IsImmuneToZombification) this.data.immune = true;
  }
  private loved(id: string | null | undefined): boolean { return !!id && this.world.inTag(id, 'piglin_loved'); }
  /** Mob.canUseNonMeleeWeapon: a crossbow, or a spear */
  protected nonMelee(): boolean { return !!this.hand && (this.hand === 'crossbow' || !!this.world.itemData.get(this.hand, 'kinetic_weapon')); }
  /** the arm pose the model takes (Piglin.getArmPose, PiglinBrute.getArmPose) */
  get armPose(): string {
    const melee = this.aggressive && !!this.hand && !!this.world.itemData.get(this.hand, 'tool');
    if (this.brute) return melee ? 'melee' : 'default';
    if (this.data.dancing) return 'dancing';
    if (this.loved(this.data.offhand)) return 'admiring';
    if (melee) return 'melee';
    if (this.data.charging) return 'crossbow_charge';
    return this.hand === 'crossbow' && this.data.charged ? 'crossbow_hold' : 'default';
  }
  // ---------------- what it carries: the main hand (and its stack), the other hand, its armour, eight slots of inventory
  private get inv(): ItemStack[] { return (this.data.inv ??= []); }
  private get armor(): (ItemStack | null)[] { return (this.data.armor ??= [null, null, null, null]); }
  private maxStack(id: string): number { return this.world.itemData.get(id, 'max_stack_size') ?? 64; }
  /** SimpleContainer.canAddItem */
  private canAdd(s: ItemStack): boolean { return this.inv.length < 8 || this.inv.some((t) => t.id === s.id && !t.damage && !s.damage && t.count < this.maxStack(s.id)); }
  /** SimpleContainer.addItem: onto stacks of the same, then into empty slots; what does not fit is given back */
  private addToInventory(s: ItemStack): ItemStack {
    const inv = this.inv, max = this.maxStack(s.id); s = { ...s };
    for (const t of inv) if (t.id === s.id && !t.damage && !s.damage && t.count < max && s.count > 0) { const n = Math.min(s.count, max - t.count); t.count += n; s.count -= n; }
    if (s.count > 0 && inv.length < 8) { inv.push({ ...s }); s.count = 0; }
    return s;
  }
  /** PiglinAi.putInInventory: what does not fit is thrown somewhere near */
  private putInInventory(s: ItemStack) { const left = this.addToInventory(s); if (left.count > 0) this.throwItems([left], this.randomNearby()); }
  private randomNearby(): number[] { const p = landRandomPos(this, 4, 2); return p ? [p[0], p[1], p[2]] : [this.x, this.y, this.z]; }
  /** PiglinAi.throwItemsTowardPos: with a swing of the other hand, from just under the eyes towards a block above the spot */
  private throwItems(list: ItemStack[], at: number[]) {
    const h = this.world.villagers; if (!list.length || !h) return;
    this.swingTime = 0;
    for (const s of list) {
      if (s.count <= 0) continue;
      // BehaviorUtils.throwItem: from under the eyes, at three tenths of a block a tick along the line from its feet
      const y0 = this.eyeY - f(0.3);
      let dx = at[0] - this.x, dy = at[1] + 1 - this.y, dz = at[2] - this.z; const l = Math.hypot(dx, dy, dz) || 1;
      dx = (dx / l) * f(0.3); dy = (dy / l) * f(0.3); dz = (dz / l) * f(0.3);
      h.throwItem(this.x, y0, this.z, s, dx, dy, dz);
    }
  }
  /** PiglinAi.throwItems: towards the nearest player it sees, else somewhere near */
  private throwToPlayer(list: ItemStack[]) { const p = this.mem.get<Target>('nearest_visible_player'); this.throwItems(list, p ? [p.x, p.y, p.z] : this.randomNearby()); }
  private spawnItem(s: ItemStack | null | undefined) { if (s && s.count > 0) this.world.spawnItem(this.x, this.y, this.z, { ...s }); }
  /** Mob.getEquipmentSlotForItem */
  private slotFor(id: string): number { const eq = this.world.itemData.get(id, 'equippable'); const i = eq ? ARMOR_SLOTS.indexOf(eq.slot) : -1; return i; }
  /** Piglin.canReplaceCurrentItem: what it loves (and, when grown, crossbows and spears) is better than anything else */
  private better(nw: string, cur: string | null, slot: number): boolean {
    const pref = (id: string | null) => !!id && (this.loved(id) || (this.adult && this.world.inTag(id, 'piglin_preferred_weapons')));
    if (pref(nw) && !pref(cur)) return true;
    if (!pref(nw) && pref(cur)) return false;
    // Mob.canReplaceCurrentItem: an empty slot takes anything; armour by its armour, weapons by their damage
    if (!cur) return true;
    const D = this.world.itemData;
    if (slot >= 0) {
      const a = (id: string) => attributeValue(0, D.modifiers(id, 'armor', ARMOR_SLOTS[slot])), t = (id: string) => attributeValue(0, D.modifiers(id, 'armor_toughness', ARMOR_SLOTS[slot]));
      return a(nw) !== a(cur) ? a(nw) > a(cur) : t(nw) > t(cur);
    }
    const dmg = (id: string) => attributeValue(this.def.attackDamage ?? 0, D.modifiers(id, 'attack_damage', 'mainhand'));
    return dmg(nw) > dmg(cur);
  }
  private canReplace(id: string): boolean { const slot = this.slotFor(id); return this.better(id, slot >= 0 ? this.armor[slot]?.id ?? null : this.hand, slot); }
  /** Mob.equipItemIfPossible: into the slot of its kind when better (the old one drops now and then), else nothing */
  private equipIfPossible(s: ItemStack): boolean {
    let slot = this.slotFor(s.id), cur = slot >= 0 ? this.armor[slot] : this.hand ? (this.data.handStack ?? { id: this.hand, count: 1 }) : null;
    let ok = this.better(s.id, cur?.id ?? null, slot);
    if (slot >= 0 && !ok) { slot = -1; cur = this.hand ? (this.data.handStack ?? { id: this.hand, count: 1 }) : null; ok = !cur; }
    if (!ok) return false;
    const guaranteed = slot >= 0 ? !!this.data.armorDrop?.[slot] : !!this.data.handDrop;
    if (cur && (guaranteed || Math.max(this.rnd.float() - 0.1, 0) < 0.085)) this.spawnItem(cur);
    const one = { ...s, count: 1 };
    if (slot >= 0) { this.armor[slot] = one; (this.data.armorDrop ??= [false, false, false, false])[slot] = true; }
    else { this.hand = one.id; this.data.handStack = one; this.data.handDrop = true; }
    this.data.persistent = true;
    return true;
  }
  /** PiglinAi.wantsToPickup (PiglinBrute: a golden axe in an empty hand) */
  wantsToPickUp(s: ItemStack): boolean {
    const w = this.world;
    if (!w.mobGriefing()) return false;
    if (this.brute) return s.id === 'golden_axe' && !this.hand;
    if (this.baby && w.inTag(s.id, 'ignored_by_piglin_babies')) return false;
    if (w.inTag(s.id, 'piglin_repellents')) return false;
    if (this.mem.has('admiring_disabled') && this.mem.has('attack_target')) return false;
    const notHoldingLoved = !this.loved(this.data.offhand);
    if (s.id === 'gold_ingot') return notHoldingLoved;
    const space = this.canAdd(s);
    if (s.id === 'gold_nugget') return space;
    if (w.inTag(s.id, 'piglin_food')) return !this.mem.has('ate_recently') && space;
    if (!this.loved(s.id)) return this.canReplace(s.id);
    return notHoldingLoved && space;
  }
  /** PiglinAi.pickUpItem: gold nuggets all at once, anything else one at a time */
  private pickUp(it: GroundItem) {
    this.stopWalking();
    // Mob.onItemPickup: THROWN_ITEM_PICKED_UP_BY_ENTITY for the player who threw it
    const adv = this.world.adv; if (it.thrown && adv) adv.itemEntity('thrown_item_picked_up_by_entity', { ...it.stack }, adv.mobEnt(this));
    let taken: ItemStack;
    if (it.stack.id === 'gold_nugget') { taken = { ...it.stack }; it.take(it.stack.count, this); }
    else { taken = { ...it.stack, count: 1 }; it.take(1, this); }
    const M = this.mem;
    if (this.loved(taken.id)) { M.erase('time_trying_to_reach_admire_item'); this.holdInOffhand(taken); M.set('admiring_item', true, ADMIRE); }
    else if (this.world.inTag(taken.id, 'piglin_food') && !M.has('ate_recently')) M.set('ate_recently', true, 200);
    else if (!this.equipIfPossible(taken)) this.putInInventory(taken);
  }
  /** PiglinAi.holdInOffhand: what it held there before drops; anything but gold ingots keeps it from despawning */
  private holdInOffhand(s: ItemStack) {
    if (this.data.offhand) this.spawnItem(this.data.offStack ?? { id: this.data.offhand, count: 1 });
    this.data.offhand = s.id; this.data.offStack = { ...s, count: 1 };
    if (s.id !== 'gold_ingot') this.data.persistent = true;
  }
  /** PiglinAi.stopHoldingOffHandItem: a grown one barters its ingot or keeps the thing, a young one plays with what it loves */
  private stopHoldingOffhand(barter: boolean) {
    const s: ItemStack | undefined = this.data.offStack ?? (this.data.offhand ? { id: this.data.offhand, count: 1 } : undefined);
    this.data.offhand = undefined; this.data.offStack = undefined;
    if (!s) return;
    if (this.adult) {
      const currency = s.id === 'gold_ingot';
      if (barter && currency) this.throwToPlayer(this.world.loot('gameplay/piglin_bartering', this));
      else if (!currency && !this.equipIfPossible(s)) this.putInInventory(s);
    } else if (!this.equipIfPossible(s)) {
      const main: ItemStack | null = this.hand ? (this.data.handStack ?? { id: this.hand, count: 1 }) : null;
      if (main) { if (this.loved(main.id)) this.putInInventory(main); else this.throwToPlayer([main]); }
      this.hand = s.id; this.data.handStack = s; this.data.handDrop = true; this.data.persistent = true;
    }
  }
  /** Piglin.mobInteract (PiglinAi.canAdmire): a grown piglin takes a gold ingot from the player's hand */
  interact(item: string | null): boolean {
    if (this.brute || this.mem.has('admiring_disabled') || this.mem.has('admiring_item') || !this.adult || item !== 'gold_ingot') return false;
    this.holdInOffhand({ id: item, count: 1 }); this.mem.set('admiring_item', true, ADMIRE); this.stopWalking();
    return true;
  }
  /** the ARMOR attribute of what it wears */
  protected armorPoints(): number {
    const mods: Mod[] = [];
    for (let i = 0; i < 4; i++) { const s = this.armor[i]; if (s) mods.push(...this.world.itemData.modifiers(s.id, 'armor', ARMOR_SLOTS[i])); }
    return this.attr('armor', this.kindArmor, mods);
  }
  // ---------------- the senses
  /** PiglinSpecificSensor (PiglinBruteSpecificSensor for a brute) and NearestItemSensor */
  protected sense() {
    const M = this.mem, w = this.world;
    M.set('nearest_repellent', this.brute ? undefined : this.findBlock('piglin_repellents', true));
    let nemesis: Mob | undefined, huntable: Hoglin | undefined, babyHoglin: Hoglin | undefined, zombified: Mob | undefined, noGold: Target | undefined, holding: Target | undefined, hoglins = 0;
    const adults: Piglin[] = [];
    for (const t of this.visible) {
      if (t instanceof Hoglin) { if (t.baby) babyHoglin ??= t; else { hoglins++; if (!huntable && t.huntable) huntable = t; } }
      else if (t instanceof Piglin) { if (t.brute || t.adult) adults.push(t); }
      else if (t.isPlayer) {
        const p = w.player;
        if (!noGold && !p.armor.some((a) => a && w.inTag(a, 'piglin_safe_armor')) && !t.creative) noGold = t;
        if (!holding && (this.loved(p.held) || this.loved(p.offhand))) holding = t;
      } else if (!nemesis && isMob(t) && (t.def.type === 'wither_skeleton' || t.def.type === 'wither')) nemesis = t;
      else if (!zombified && isMob(t) && (t.def.type === 'zombified_piglin' || t.def.type === 'zoglin')) zombified = t;
    }
    M.set('nearest_visible_nemesis', nemesis);
    M.set('nearby_adult_piglins', this.nearest.filter((t) => t instanceof Piglin && t.adult));
    if (this.brute) return;
    M.set('nearest_visible_huntable_hoglin', huntable); M.set('nearest_visible_baby_hoglin', babyHoglin); M.set('nearest_visible_zombified', zombified);
    M.set('nearest_targetable_player_not_wearing_gold', noGold); M.set('nearest_player_holding_wanted_item', holding);
    M.set('nearest_visible_adult_piglins', adults); M.set('visible_adult_piglin_count', adults.length); M.set('visible_adult_hoglin_count', hoglins);
    // NearestItemSensor: the nearest item it wants within 32 blocks that it can see
    const h = w.villagers;
    let item: GroundItem | undefined, bd = Infinity;
    if (h) for (const it of h.items([this.x - 32, this.y - 16, this.z - 32, this.x + 32, this.y + 16, this.z + 32], true)) {
      if (it.stack.count <= 0 || !this.wantsToPickUp(it.stack)) continue;
      const d = this.distSq(it.x, it.y, it.z); if (d < bd && d < 1024 && this.canSee(it.x, it.y + ITEM_EYE, it.z)) { bd = d; item = it; }
    }
    M.set('nearest_visible_wanted_item', item);
  }
  /** PiglinAi.isNearZombified: one in sight within six blocks */
  private nearZombified(): boolean { const z = this.mem.get<Mob>('nearest_visible_zombified'); return !!z && this.distSq(z.x, z.y, z.z) < 36; }
  /** PiglinAi.findNearestValidAttackTarget (PiglinBruteAi's for a brute) */
  private findTarget(): Target | undefined {
    const M = this.mem;
    if (!this.brute && this.nearZombified()) return undefined;
    const angry = M.get<Target>('angry_at');
    if (angry && this.attackable(angry, true)) return angry;
    if (this.brute) return M.get('nearest_visible_attackable_player') ?? M.get('nearest_visible_nemesis');
    if (M.has('universal_anger')) { const p = M.get<Target>('nearest_visible_attackable_player'); if (p) return p; }
    const nemesis = M.get<Target>('nearest_visible_nemesis'); if (nemesis) return nemesis;
    const p = M.get<Target>('nearest_targetable_player_not_wearing_gold');
    return p && this.attackable(p) ? p : undefined;
  }
  /** PiglinAi.setAngerTarget: angry for thirty seconds; going after a hoglin puts the next hunt off */
  setAngerTarget(t: Target) {
    if (!this.attackable(t, true)) return;
    this.mem.erase('cant_reach_walk_target_since'); this.mem.set('angry_at', t, 600);
    if (t instanceof Hoglin && this.canHunt) this.dontHuntForAWhile();
    // (with the game rule universal_anger, angry at players at large for as long)
    if (t.isPlayer && this.world.rule('universalAnger')) this.mem.set('universal_anger', true, 600);
  }
  dontHuntForAWhile() { this.mem.set('hunted_recently', true, uniform(this, 600, 2400)); }
  /** PiglinAi.broadcastAngerTarget: the grown piglins about turn on the target if it is nearer than theirs */
  private broadcastAnger(t: Target) {
    for (const o of this.mem.get<Piglin[]>('nearby_adult_piglins') ?? []) {
      if (t instanceof Hoglin && (!o.canHunt || !t.huntable)) continue;
      const cur = o.mem.get<Target>('angry_at'), n = o.nearer(cur && cur.alive ? cur : undefined, t);
      if (!cur || cur !== n) o.setAngerTarget(n);
    }
  }
  /** PiglinAi.angerNearbyPiglins: a player opened or broke something piglins guard (or hurt one of them) */
  angerAt(p: Target, onlyIfSeen: boolean) { if (this.activity === 'idle' && (!onlyIfSeen || this.visible.includes(p))) this.setAngerTarget(p); }
  private setAvoidAndDontHunt(t: Target) {
    const M = this.mem; M.erase('angry_at'); M.erase('attack_target'); M.erase('walk_target');
    M.set('avoid_target', t, uniform(this, 100, 400)); this.dontHuntForAWhile();
  }
  /** PiglinAi.retreatFromNearestTarget */
  private retreatFrom(t: Target) { const M = this.mem; let n = t; n = this.nearer(M.get('avoid_target'), n); n = this.nearer(M.get('attack_target'), n); this.setAvoidAndDontHunt(n); }
  private hoglinsOutnumber(): boolean { return (this.mem.get<number>('visible_adult_hoglin_count') ?? 0) > (this.mem.get<number>('visible_adult_piglin_count') ?? 0) + 1; }
  // ---------------- the behaviours
  protected think() {
    const M = this.mem;
    this.doors();
    if (this.brute) this.thinkBrute(); else this.thinkPiglin();
    // PiglinAi.updateActivity, PiglinBruteAi.updateActivity
    const next = this.brute ? (M.has('attack_target') ? 'fight' : 'idle')
      : M.has('admiring_item') ? 'admire' : M.has('attack_target') ? 'fight' : M.has('avoid_target') ? 'avoid' : M.has('celebrate_location') ? 'celebrate' : M.has('ride_target') ? 'ride' : 'idle';
    if (this.setActivity(next)) this.playSound(this.activitySound());
    this.aggressive = M.has('attack_target');
    // a young piglin whose ride is over gets off the young one it rides (isBabyRidingBaby)
    if (!this.brute && !M.has('ride_target') && this.babyRidingBaby()) this.world.dismount?.(this);
    if (!this.brute) {
      if (!M.has('celebrate_location')) M.erase('dancing');
      this.data.dancing = M.has('dancing') || undefined;
    }
    // PiglinBruteAi.maybePlayActivitySound
    if (this.brute && this.rnd.float() < 0.0125 && this.activity === 'fight') this.playSound('entity.piglin_brute.angry');
    this.tickConversion(this.h, 'zombified_piglin', this.brute ? 'entity.piglin_brute.converted_to_zombified' : 'entity.piglin.converted_to_zombified');
  }
  /** StopBeingAngryIfTargetDead (a dead player only with the game rule forgive_dead_players) */
  private stopBeingAngry() { const a = this.mem.get<Target>('angry_at'); if (a && !a.alive && (!a.isPlayer || this.world.rule('forgiveDeadPlayers'))) this.mem.erase('angry_at'); }
  private thinkBrute() {
    const M = this.mem;
    this.stopBeingAngry();
    if (this.activity === 'fight') { this.fight(); return; }
    // IDLE: StartAttacking, the looks, the walks (to its home among them), SetLookAndInteract
    this.startAttacking(this.findTarget());
    const look = (k: string) => () => this.lookAtNearest((o) => typeOf(o) === k, 8);
    this.runOne('look', [[1, look('player')], [1, look('piglin')], [1, look('piglin_brute')], [1, () => this.lookAtNearest(() => true, 8)], [1, [30, 60]]]);
    this.runOne('move', [[2, () => this.stroll(f(0.6))], [2, () => this.interactWithKind('piglin', 8, f(0.6), 2)], [2, () => this.interactWithKind('piglin_brute', 8, f(0.6), 2)],
      [2, () => this.strollToHome(f(0.6), 2, 100)], [2, () => this.strollAroundHome(f(0.6), 5)], [1, [30, 60]]]);
    this.setLookAndInteract();
    void M;
  }
  /** StrollToPoi: back to its home when further than the distance (and not too far to bother) */
  private strollToHome(speed: number, close: number, far: number): boolean {
    const home = this.data.home as number[] | undefined; if (!home || this.mem.has('walk_target')) return false;
    const d = Math.abs(home[0] - Math.floor(this.x)) + Math.abs(home[1] - Math.floor(this.y)) + Math.abs(home[2] - Math.floor(this.z));
    if (d > far || (home[0] + 0.5 - this.x) ** 2 + (home[1] - this.y) ** 2 + (home[2] + 0.5 - this.z) ** 2 <= close * close) return false;
    this.setWalk(trackBlock(home[0], home[1], home[2]), speed, close); return true;
  }
  /** StrollAroundPoi: somewhere within a few blocks of its home */
  private strollAroundHome(speed: number, dist: number): boolean {
    const home = this.data.home as number[] | undefined; if (!home || this.mem.has('walk_target')) return false;
    if ((home[0] + 0.5 - this.x) ** 2 + (home[1] - this.y) ** 2 + (home[2] + 0.5 - this.z) ** 2 > dist * dist) return false;
    const p = landRandomPos(this, 10, 7); if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 1);
    return true;
  }
  /** SetLookAndInteract(PLAYER, 4): a player within four blocks, once, for the memory of whom it dealt with is kept */
  private setLookAndInteract() {
    if (this.mem.has('interaction_target')) return;
    const p = this.visible.find((o) => o.isPlayer && this.distSq(o.x, o.y, o.z) <= 16); if (!p) return;
    this.mem.set('interaction_target', p); this.setLook(trackEntity(p, true));
  }
  private thinkPiglin() {
    const M = this.mem;
    // ---- CORE
    // babyAvoidNemesis and avoidZombified (CopyMemoryWithExpiry): five to seven seconds of running
    const nemesis = M.get<Target>('nearest_visible_nemesis'), zomb = M.get<Target>('nearest_visible_zombified');
    if (this.baby && nemesis && !M.has('avoid_target')) M.set('avoid_target', nemesis, uniform(this, 100, 140));
    if (this.nearZombified() && zomb && !M.has('avoid_target')) M.set('avoid_target', zomb, uniform(this, 100, 140));
    // StopHoldingItemIfNoLongerAdmiring
    if (!M.has('admiring_item') && this.data.offhand && this.data.offhand !== 'shield') this.stopHoldingOffhand(true);
    // StartAdmiringItemIfSeen
    const wanted = M.get<GroundItem>('nearest_visible_wanted_item');
    if (wanted && !M.has('admiring_item') && !M.has('admiring_disabled') && !M.has('disable_walk_to_admire_item') && this.loved(wanted.stack.id)) M.set('admiring_item', true, ADMIRE);
    // StartCelebratingIfTargetDead: one hoglin kill in ten is danced over (the same for every piglin in that tick)
    const target = M.get<Target>('attack_target');
    if (target && !target.alive && !M.has('celebrate_location')) {
      if (isMob(target) && target.def.type === 'hoglin' && danceChance(this.world.gameTime()) < 0.1) M.set('dancing', true, 300);
      M.set('celebrate_location', [Math.floor(target.x), Math.floor(target.y), Math.floor(target.z)], 300);
      // (a dead player is let go only with the game rule forgive_dead_players)
      if (!target.isPlayer || this.world.rule('forgiveDeadPlayers')) { M.erase('attack_target'); M.erase('angry_at'); }
    }
    this.stopBeingAngry();
    // ---- the activity
    switch (this.activity) {
      case 'admire': {
        // GoToWantedItem (not while it holds what it loves), StopAdmiringIfItemTooFarAway, StopAdmiringIfTiredOfTryingToReachItem
        let it = M.get<GroundItem>('nearest_visible_wanted_item'); if (it?.gone) { M.erase('nearest_visible_wanted_item'); it = undefined; }
        if (it && !M.has('item_pickup_cooldown_ticks') && !this.loved(this.data.offhand) && this.distSq(it.x, it.y, it.z) < 81 && blockWithin(Math.floor(it.x), Math.floor(it.z))) { this.setLook(trackEntity(it, true)); this.setWalk(trackEntity(it, false), 1, 0); }
        if (!this.data.offhand) {
          if (!it || this.distSq(it.x, it.y, it.z) >= 81) M.erase('admiring_item');
          else {
            const tries = M.get<number>('time_trying_to_reach_admire_item');
            if (tries === undefined) M.set('time_trying_to_reach_admire_item', 0);
            else if (tries > 200) { M.erase('admiring_item'); M.erase('time_trying_to_reach_admire_item'); M.set('disable_walk_to_admire_item', true, 200); }
            else M.set('time_trying_to_reach_admire_item', tries + 1);
          }
        }
        break;
      }
      case 'fight': this.fight(); break;
      case 'avoid': {
        const a = M.get<Target>('avoid_target');
        if (a) this.walkAwayFrom(a.x, a.y, a.z, 1, 12, true);
        this.idleLook(); this.idleMove();
        // wantsToStopFleeing: from hoglins once the piglins are as many, from the zombified once that one is out of sight
        const still = M.get<Target>('avoid_target');
        if (!still || (still instanceof Hoglin ? !this.hoglinsOutnumber() : (typeOf(still) === 'zombified_piglin' || typeOf(still) === 'zoglin') && M.get('nearest_visible_zombified') !== still)) M.erase('avoid_target');
        break;
      }
      case 'celebrate': {
        const r = M.get<number[]>('nearest_repellent'); if (r) this.walkAwayFrom(r[0] + 0.5, r[1], r[2] + 0.5, 1, 8, false);
        this.lookAtNearest((o) => o.isPlayer && this.holdsLoved(), 14);
        if (this.adult) this.startAttacking(this.findTarget());
        // GoToTargetLocation: near the kill, a little further while dancing
        const loc = M.get<number[]>('celebrate_location');
        if (loc && !M.has('walk_target')) {
          const dancing = !!this.data.dancing, d = dancing ? 4 : 2, bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
          if ((loc[0] - bx) ** 2 + (loc[1] - by) ** 2 + (loc[2] - bz) ** 2 >= d * d) this.walkAndLook(trackBlock(loc[0] + this.rnd.int(3) - 1, loc[1], loc[2] + this.rnd.int(3) - 1), dancing ? f(0.6) : 1, d);
        }
        this.runOne('celebrate', [[1, () => this.lookAtNearest((o) => typeOf(o) === 'piglin', 8)], [1, () => this.stroll(f(0.6), 2, 1)], [1, [10, 20]]]);
        break;
      }
      case 'ride': {
        // Mount: to the young hoglin (or whatever rides it) and on, once within a block of it
        const t = M.get<Mob>('ride_target');
        if (t && !this.vehicle && !M.has('walk_target')) {
          if (this.distSq(t.x, t.y, t.z) < 1) this.mount(t);
          else { this.setLook(trackEntity(t, true)); this.setWalk(trackEntity(t, false), f(0.8), 1); }
        }
        this.lookAtNearest((o) => o.isPlayer && this.holdsLoved(), 8);
        // riding, it looks about: one of the looks at random that finds something, or nothing (TriggerGate.triggerOneShuffled)
        if (this.vehicle) {
          const looks = [() => this.lookAtNearest((o) => o.isPlayer, 8), () => this.lookAtNearest((o) => typeOf(o) === 'piglin', 8), () => this.lookAtNearest(() => true, 8), () => true];
          for (let i = looks.length - 1; i > 0; i--) { const k = this.rnd.int(i + 1); [looks[i], looks[k]] = [looks[k], looks[i]]; }
          for (const l of looks) if (l()) break;
        }
        // DismountOrSkipMounting: off, and the ride given up, when the mount is gone or eight blocks off, or should not be ridden
        const v = (this.vehicle instanceof Mob ? this.vehicle : null) ?? t ?? null;
        if (v && (!v.alive || this.distSq(v.x, v.y, v.z) >= 64 || this.wantsToStopRiding(v))) { if (this.vehicle) this.world.dismount?.(this); M.erase('ride_target'); }
        break;
      }
      default: {
        // IDLE
        this.lookAtNearest((o) => o.isPlayer && this.holdsLoved(), 14);
        if (this.adult) this.startAttacking(this.findTarget());
        // StartHuntingHoglin
        const prey = M.get<Hoglin>('nearest_visible_huntable_hoglin');
        if (this.canHunt && this.adult && prey && !M.has('angry_at') && !M.has('hunted_recently') && !(M.get<Piglin[]>('nearest_visible_adult_piglins') ?? []).some((o) => o.mem.has('hunted_recently'))) {
          this.setAngerTarget(prey); this.dontHuntForAWhile(); this.broadcastAnger(prey);
          for (const o of M.get<Piglin[]>('nearest_visible_adult_piglins') ?? []) o.dontHuntForAWhile();
        }
        const r = M.get<number[]>('nearest_repellent'); if (r) this.walkAwayFrom(r[0] + 0.5, r[1], r[2] + 0.5, 1, 8, false);
        // babySometimesRideBabyHoglin: now and then (a Ticker of ten to forty seconds) a young one sets out to ride a young
        // hoglin in sight, for ten to thirty seconds
        const bh = M.get<Hoglin>('nearest_visible_baby_hoglin');
        if (bh && !M.has('ride_target') && this.baby && this.rideTicker()) M.set('ride_target', bh, uniform(this, 200, 600));
        this.idleLook(); this.idleMove();
        this.setLookAndInteract();
      }
    }
    // the fight's behaviours that still run once it is over stop as their targets go (Brain.tickEachRunningBehavior)
    if (this.activity !== 'fight') { if (this.cb.running) this.crossbowTick(false); if (this.spear.run) this.spearTick(false); }
  }
  /** the Ticker of babySometimesRideBabyHoglin (Ticker.tickDownAndCheck over ten to forty seconds) */
  private rideIn = 0;
  private rideTicker(): boolean { if (this.rideIn === 0) { this.rideIn = uniform(this, 200, 800) - 1; return false; } return --this.rideIn === 0; }
  /** Piglin.startRiding: a young one gets onto the top of what rides a hoglin (three high at most), if that is free */
  private mount(t: Mob) {
    let v: Mob = t;
    if (this.baby && v instanceof Hoglin) for (let n = 3; n !== 1 && v.riders.length; n--) v = v.riders[0];
    if (!v.riders.length && v !== this) this.world.ride?.(this, v);
  }
  /** PiglinAi.isBabyRidingBaby */
  private babyRidingBaby(): boolean { const v = this.vehicle; return this.baby && ((v instanceof Piglin && v.baby) || (v instanceof Hoglin && v.baby)); }
  /** PiglinAi.wantsToStopRiding: not a grown mount, a dead or hurt one, or a piglin that stands on nothing; nor when hurt */
  private wantsToStopRiding(v: Mob): boolean {
    return !v.baby || !v.alive || !!this.recentDamage() || !!v.recentDamage() || (v instanceof Piglin && !v.vehicle);
  }
  /** PiglinAi.isPlayerHoldingLovedItem for the player */
  private holdsLoved(): boolean { const p = this.world.player; return this.loved(p.held) || this.loved(p.offhand); }
  /** createIdleLookBehaviors */
  private idleLook() {
    this.runOne('look', [[1, () => this.lookAtNearest((o) => o.isPlayer, 8)], [1, () => this.lookAtNearest((o) => typeOf(o) === 'piglin', 8)], [1, () => this.lookAtNearest(() => true, 8)], [1, [30, 60]]]);
  }
  /** createIdleMovementBehaviors: a stroll, to another piglin, to what it looks at (unless a player shows it gold), or nothing */
  private idleMove() {
    this.runOne('move', [[2, () => this.stroll(f(0.6))], [2, () => this.interactWithKind('piglin', 8, f(0.6), 2)],
      [2, () => !this.mem.has('nearest_player_holding_wanted_item') && this.walkToLook(f(0.6), 3)], [1, [30, 60]]]);
  }
  /** the FIGHT activity of a piglin (and the shorter one of a brute) */
  private fight() {
    const M = this.mem;
    let t = this.keepTarget((x) => this.findTarget() !== x);
    if (!t) return;
    if (!this.brute && this.hand === 'crossbow' && !M.has('walk_target') && this.distSq(t.x, t.y, t.z) < 25 && this.visible.includes(t)) {
      // BackUpIfTooClose: a step back, facing the target
      this.setLook(trackEntity(t, true)); this.moveCtl.strafe(f(-0.75), 0); this.yRot = this.yHeadRot;
    }
    this.chase(t, 1);
    if (!this.brute) this.spearTick(true);
    t = M.get<Target>('attack_target'); if (!t) return;
    this.melee(t, 20, (x) => this.attackTarget(x));
    if (this.brute) return;
    this.crossbowTick(true);
    // RememberIfHoglinWasKilled
    if (t instanceof Hoglin && !t.alive) M.set('hunted_recently', true, uniform(this, 600, 2400));
    if (this.nearZombified()) M.erase('attack_target');
  }
  /** CrossbowAttack: once nothing else is looked at, charge for the crossbow's time, wait one to two seconds, shoot (`mayStart`: in a fight) */
  private crossbowTick(mayStart: boolean) {
    const M = this.mem, cb = this.cb, d = this.data, now = this.world.gameTime(), t = M.get<Target>('attack_target');
    const can = () => !!t && this.hand === 'crossbow' && this.visible.includes(t) && this.withinAttackRange(t, 0);
    if (!cb.running) {
      if (!mayStart || M.has('look_target') || !can()) return;
      cb.running = true; cb.end = now + 1200;
    }
    if (now > cb.end || !can()) {
      // stop: the bolt is unloaded
      cb.running = false; if (this.useTicks >= 0) this.stopUsing(); d.charging = undefined; d.charged = undefined;
      return;
    }
    this.setLook(trackEntity(t!, true));
    if (cb.state === 0) { this.startUsing(); cb.state = 1; d.charging = true; }
    else if (cb.state === 1) {
      if (this.useTicks < 0) cb.state = 0;
      if (this.useTicks >= 25) {
        // CrossbowItem.releaseUsing: loaded
        this.stopUsing(); cb.state = 2; cb.delay = 20 + this.rnd.int(20); d.charging = undefined; d.charged = true;
        this.playSound('item.crossbow.loading_end', 1, 1 / (this.rnd.float() * 0.5 + 1) + 0.2);
      }
    } else if (cb.state === 2) { if (--cb.delay === 0) cb.state = 3; }
    else if (cb.state === 3) {
      // Piglin.performRangedAttack: a bolt at 1.6 speed (RangedAttackMob.rangedAttackUncertainty: 14 less 4 a step of difficulty)
      if (d.charged) this.h.crossbow(this, t!, 14 - this.world.difficultyId() * 4);
      d.charged = undefined; this.noActionTime = 0; cb.state = 0;
    }
  }
  /** SpearApproach, SpearAttack and SpearRetreat: up to ten blocks off, a charge with the spear held out, then away to run again */
  private spearTick(mayStart: boolean) {
    const s = this.spear, M = this.mem, now = this.world.gameTime(), kw = this.hand ? this.world.itemData.get(this.hand, 'kinetic_weapon') : null;
    const t = M.get<Target>('attack_target') ?? this.world.player;
    const able = () => !!kw && M.has('attack_target');
    const dist = () => Math.sqrt(this.distSq(t.x, t.y, t.z));
    const stop = () => {
      if (s.run === 'approach') { this.nav.stop(); s.status = 'charging'; }
      else if (s.run === 'attack') { this.nav.stop(); this.stopUsing(); s.pos = null; s.engage = 0; s.status = 'retreat'; }
      else if (s.run === 'retreat') { this.nav.stop(); this.aggressive = false; this.stopUsing(); s.flee = null; s.fleeTime = 0; s.status = undefined; }
      s.run = undefined;
    };
    if (!s.run) {
      if (!mayStart || !able() || this.useTicks >= 0) return;
      if (!s.status) { s.run = 'approach'; s.status = 'approach'; }
      else if (s.status === 'charging') {
        s.run = 'attack'; s.engage = (kw.delay_ticks ?? 0) + (kw.damage_conditions?.max_duration_ticks ?? 0); s.pos = null; this.startUsing();
        if (kw.sound) this.playSound(String(kw.sound).replace('minecraft:', ''), 1, 1);
      } else if (s.status === 'retreat') {
        const d = dist(), p = landPosAwayRange(this, Math.max(0, 9 - d), Math.max(1, 11 - d), 7, t.x, t.z);
        if (!p) return;
        s.run = 'retreat'; s.flee = p; s.fleeTime = 0; s.end = now + 100;
      } else return;
      this.aggressive = true;
    }
    if (s.run === 'approach') {
      if (!able() || this.distSq(t.x, t.y, t.z) <= 100) { stop(); return; }
      this.setLook(trackEntity(t, true)); this.nav.moveToMob(t, 1);
    } else if (s.run === 'attack') {
      if (s.engage <= 0 || !able()) { stop(); return; }
      this.setLook(trackEntity(t, true)); s.engage--;
      if (s.pos) { this.nav.moveTo(s.pos[0], s.pos[1], s.pos[2], 1); if (this.nav.isDone()) s.pos = null; }
      else {
        this.nav.moveToMob(t, 1);
        if (this.distSq(t.x, t.y, t.z) < 4 || this.nav.isDone()) { const d = dist(); s.pos = landPosAwayRange(this, 6 - d, 7 - d, 7, t.x, t.z); }
      }
    } else if (s.run === 'retreat') {
      if (now > s.end || s.fleeTime >= 100 || !s.flee || this.nav.isDone() || !able()) { stop(); return; }
      this.setLook(trackEntity(t, true)); s.fleeTime++; this.nav.moveTo(s.flee[0], s.flee[1], s.flee[2], 1);
    }
  }
  protected aiStep() {
    super.aiStep();
    if (!this.alive) return;
    // CrossbowItem.onUseTick: the sounds of a bolt being drawn
    if (this.hand === 'crossbow' && this.data.charging) {
      if (this.useTicks === 5) this.playSound('item.crossbow.loading_start', 0.5, 1);
      else if (this.useTicks === 13) this.playSound('item.crossbow.loading_middle', 0.5, 1);
    }
    // Mob.aiStep: what it wants within reach is picked up (the game rule mob_griefing permitting)
    const h = this.world.villagers; if (!h || !this.world.mobGriefing()) return;
    const b = this.box();
    for (const it of h.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) if (!it.gone && it.stack.count > 0 && this.wantsToPickUp(it.stack)) this.pickUp(it);
  }
  /** PiglinAi.getSoundForActivity (a brute grunts only in a fight) */
  activitySound(): string | undefined {
    if (this.brute) return this.activity === 'fight' ? 'entity.piglin_brute.angry' : undefined;
    const M = this.mem, a = this.activity;
    if (a === 'fight') return 'entity.piglin.angry';
    if (this.converting(this.h)) return 'entity.piglin.retreat';
    if (a === 'avoid') { const t = M.get<Target>('avoid_target'); if (t && this.distSq(t.x, t.y, t.z) < 144) return 'entity.piglin.retreat'; }
    if (a === 'admire') return 'entity.piglin.admiring_item';
    if (a === 'celebrate') return 'entity.piglin.celebrate';
    if (M.has('nearest_player_holding_wanted_item')) return 'entity.piglin.jealous';
    return M.has('nearest_repellent') ? 'entity.piglin.retreat' : 'entity.piglin.ambient';
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src), by = src?.by;
    if (!r || !by || by === this || by instanceof Piglin) return r;
    const M = this.mem;
    // PiglinBruteAi.wasHurtBy
    if (this.brute) { this.maybeRetaliate(by); return r; }
    // PiglinAi.wasHurtBy
    if (this.data.offhand) this.stopHoldingOffhand(false);
    M.erase('celebrate_location'); M.erase('dancing'); M.erase('admiring_item');
    if (by.isPlayer) M.set('admiring_disabled', true, 400);
    const av = M.get<Target>('avoid_target'); if (av && typeOf(av) !== typeOf(by)) M.erase('avoid_target');
    if (this.baby) { M.set('avoid_target', by, 100); if (this.attackable(by, true)) this.broadcastAnger(by); }
    else if (by instanceof Hoglin && this.hoglinsOutnumber()) { this.setAvoidAndDontHunt(by); for (const o of M.get<Piglin[]>('nearest_visible_adult_piglins') ?? []) if (!o.brute) o.retreatFrom(by); }
    else this.maybeRetaliate(by);
    return r;
  }
  /** PiglinAi.maybeRetaliate: not while fleeing, not at one much further off than what it fights */
  private maybeRetaliate(by: Target) {
    if (this.activity === 'avoid' || !this.attackable(by, true) || this.muchFurther(by, 4)) return;
    // (with the game rule universal_anger: at the nearest player it sees, and the grown piglins about that see one turn on
    // theirs: setAngerTargetToNearestTargetablePlayerIfFound, broadcastUniversalAnger)
    if (by.isPlayer && this.world.rule('universalAnger')) {
      this.setAngerTarget(this.mem.get<Target>('nearest_visible_attackable_player') ?? by);
      for (const o of this.mem.get<Piglin[]>('nearby_adult_piglins') ?? []) { const p = o.mem.get<Target>('nearest_visible_attackable_player'); if (p) o.setAngerTarget(p); }
      return;
    }
    this.setAngerTarget(by); this.broadcastAnger(by);
  }
  /** Piglin.finishConversion: what it admired and what it carried fall to the ground; the zombie keeps its gear */
  protected convertInto(into: string): Mob | null {
    if (this.mem.has('admiring_item') && this.data.offhand) { this.spawnItem(this.data.offStack ?? { id: this.data.offhand, count: 1 }); this.data.offhand = undefined; this.data.offStack = undefined; }
    for (const s of this.inv) this.spawnItem(s);
    this.data.inv = [];
    const z = super.convertInto(into);
    if (z) {
      for (const k of ['armor', 'armorDrop', 'handStack', 'handDrop', 'offhand', 'offStack']) if (this.data[k] !== undefined) z.data[k] = this.data[k];
      // ConversionParams: what can pick up loot still can; a piglin that would not despawn still will not
      if (this.data.persistent) z.data.persistent = true;
    }
    return z;
  }
  /** LivingEntity.dropAllDeathLoot: the loot table, the inventory, then the gear (Mob.dropCustomDeathLoot); five points (twenty for a brute) */
  protected die() {
    const w = this.world;
    this.useTicks = -1;
    w.gameEvent?.('entity_die', this.x, this.y, this.z, this);
    // (the game rule mob_drops: no loot, inventory, gear or experience)
    const loot = this.dropsLoot();
    if (loot) { for (const s of w.loot('entities/' + this.def.type, this)) w.spawnItem(this.x, this.y, this.z, s); for (const s of this.inv) this.spawnItem(s); this.data.inv = []; }
    const drop = (s: ItemStack | null | undefined, guaranteed: boolean) => {
      if (!s || !loot) return;
      if (guaranteed) { this.spawnItem(s); return; }
      if (!this.killedByPlayer || !(this.rnd.float() < 0.085)) return;
      const max = w.itemData.get(s.id, 'max_damage') ?? 0, st: ItemStack = { ...s };
      if (max > 0) { const d = max - this.rnd.int(1 + this.rnd.int(Math.max(max - 3, 1))); if (d > 0) st.damage = d; }
      this.spawnItem(st);
    };
    if (this.hand) drop(this.data.handStack ?? { id: this.hand, count: 1 }, !!this.data.handDrop);
    if (this.data.offhand) drop(this.data.offStack ?? { id: this.data.offhand, count: 1 }, true);
    for (let i = 0; i < 4; i++) drop(this.armor[i], !!this.data.armorDrop?.[i]);
    if (loot && this.killedByPlayer && !this.data.xpConsumed) w.giveXp(this.experienceReward(), this.x, this.y, this.z);
    this.hand = null; this.data.offhand = undefined; this.data.armor = undefined;
  }
  /** Mob.getBaseExperienceReward: a piglin's five points (Piglin.getBaseExperienceReward), a brute's twenty and a little for gear that may drop */
  experienceReward(): number {
    let xp = 5;
    if (this.brute) { xp = 20; if (this.hand && !this.data.handDrop) xp += 1 + this.rnd.int(3); for (let i = 0; i < 4; i++) if (this.armor[i] && !this.data.armorDrop?.[i]) xp += 1 + this.rnd.int(3); }
    return xp;
  }
}
/** RandomSource.createThreadLocalInstance(gameTime).nextFloat(): the same draw for every piglin in a tick */
function danceChance(time: number): number {
  let s = BigInt.asUintN(64, (BigInt(Math.trunc(time)) ^ 0x5deece66dn) & ((1n << 48n) - 1n));
  s = (s * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
  return Number(s >> 24n) / (1 << 24);
}

export function piglinMobs(h: PiglinHooks): Record<string, MobDef> {
  const notOnWart = (c: { block(dx: number, dy: number, dz: number): string }) => c.block(0, -1, 0) !== 'nether_wart_block';
  const piglin = (m: Mob) => m as Piglin;
  return {
    piglin: {
      type: 'piglin', width: 0.6, height: 1.95, eye: 1.79, babyWidth: 0.49, babyHeight: 0.98, babyEye: 0.78, maxHealth: 16, speed: f(0.35), monster: true, attackDamage: 5, xp: 5,
      ridingOffset: 0.7, humanoid: true, fixedAge: true, shadow: 0.5, food: '', babyChance: 0, ambientInterval: 80, create: (w, d) => new Piglin(w, d, h),
      sounds: { ambient: 'entity.piglin.ambient', hurt: 'entity.piglin.hurt', death: 'entity.piglin.death', step: 'entity.piglin.step' },
      // AbstractPiglin.playAmbientSound: only while idle, the sound of what it sees (Piglin.getAmbientSound)
      sound: (m, kind) => (kind === 'ambient' ? (piglin(m).activity === 'idle' ? piglin(m).activitySound() : undefined) : `entity.piglin.${kind}`),
      // Piglin.finalizeSpawn: one in five a baby, else a crossbow half the time, a golden sword the other (one in ten a golden spear);
      // the first hunt put off; each piece of golden armour one time in ten
      equip: (m, reason) => {
        if (reason !== 'structure') { if (m.rnd.float() < 0.2) m.age = -24000; else m.hand = m.rnd.float() < 0.5 ? 'crossbow' : m.rnd.int(10) === 0 ? 'golden_spear' : 'golden_sword'; }
        piglin(m).dontHuntForAWhile();
        if (!m.baby) { const a: (ItemStack | null)[] = []; for (const p of ['golden_helmet', 'golden_chestplate', 'golden_leggings', 'golden_boots']) a.push(m.rnd.float() < 0.1 ? { id: p, count: 1 } : null); if (a.some((x) => x)) m.data.armor = a; }
      },
      spawnRule: notOnWart, goals: () => {},
    },
    piglin_brute: {
      type: 'piglin_brute', family: 'piglin', width: 0.6, height: 1.95, eye: 1.79, babyWidth: 0.6, babyHeight: 1.95, babyEye: 1.79, maxHealth: 50, speed: f(0.35), monster: true, attackDamage: 7, xp: 20,
      followRange: 12, ridingOffset: 0.7, humanoid: true, shadow: 0.5, food: '', ageable: false, ambientInterval: 80, create: (w, d) => new Piglin(w, d, h),
      sounds: { ambient: 'entity.piglin_brute.ambient', hurt: 'entity.piglin_brute.hurt', death: 'entity.piglin_brute.death', step: 'entity.piglin_brute.step' },
      sound: (m, kind) => (kind === 'ambient' ? (piglin(m).activity === 'idle' ? 'entity.piglin_brute.ambient' : undefined) : `entity.piglin_brute.${kind}`),
      // PiglinBrute.finalizeSpawn: the spot it stands on as its home, a golden axe
      equip: (m) => { m.data.home = [Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)]; m.hand = 'golden_axe'; },
      goals: () => {},
    },
    hoglin: {
      type: 'hoglin', width: 1.3964844, height: 1.4, eye: 1.19, babyWidth: 0.75, babyHeight: 0.85, babyEye: 0.625, maxHealth: 40, speed: f(0.3), attackDamage: 6, xp: 5,
      knockbackResistance: 0.6, shadow: 0.7, food: 'hoglin_food', babyChance: 0, category: 'monster', create: (w, d) => new Hoglin(w, d, h),
      sounds: { ambient: 'entity.hoglin.ambient', hurt: 'entity.hoglin.hurt', death: 'entity.hoglin.death', step: 'entity.hoglin.step' }, swimSound: 'entity.hostile.swim', splashSound: 'entity.hostile.splash',
      sound: (m, kind) => (kind === 'ambient' ? (m as Hoglin).activitySound() : `entity.hoglin.${kind}`),
      // Hoglin.finalizeSpawn: one in five a baby; Hoglin.getBreedOffspring: the young of a pair stay
      equip: (m) => { if (m.rnd.float() < 0.2) m.age = -24000; },
      breed: (child) => { child.data.persistent = true; },
      spawnRule: notOnWart,
      // AnimalMakeLove: crimson fungus brings two together
      goals: (m) => { m.goals.add(0, new BreedGoal(m, f(0.6))); },
    },
    zoglin: {
      type: 'zoglin', family: 'hoglin', width: 1.3964844, height: 1.4, eye: 1.19, babyWidth: 0.75, babyHeight: 0.85, babyEye: 0.625, maxHealth: 40, speed: f(0.3), monster: true, attackDamage: 6, xp: 5,
      knockbackResistance: 0.6, fireImmune: true, fixedAge: true, shadow: 0.7, food: '', ambientInterval: 80, create: (w, d) => new Zoglin(w, d),
      sounds: { ambient: 'entity.zoglin.ambient', hurt: 'entity.zoglin.hurt', death: 'entity.zoglin.death', step: 'entity.zoglin.step' },
      // Zoglin.getAmbientSound: angry while it fights
      sound: (m, kind) => (kind === 'ambient' && m.aggressive ? 'entity.zoglin.angry' : `entity.zoglin.${kind}`),
      equip: (m) => { if (m.rnd.float() < 0.2) m.age = -24000; },
      goals: () => {},
    },
  };
}
