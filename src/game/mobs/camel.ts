// Camels and camel husks (Camel, CamelAi, CamelHusk): camels wander the deserts and desert villages, sit down for a while
// now and then (and get up for a rider who wants to go), and carry two: the first one steers, and the jump key dashes
// them forwards, with a cooldown the jump bar shows. Cactus heals them, makes them breed and their young grow. A camel
// husk carries a husk with an iron spear and a parched behind it through the desert at night, and its charge is four
// times as fast; it eats rabbit feet and can be ridden once the mobs on it are gone.
import { Horse, type HorseInteraction } from './equine';
import { Brained, trackEntity, trackBlock, type Tracker } from './piglin';
import { Mob, type MobDef, type MobWorld, type HurtSource, type PlayerRef, type Target } from './entity';
import { MoveControl, LookControl, BodyRotationControl } from './nav';
import { landRandomPos, panicking, spawnChildFromBreeding } from './goals';
import type { ItemStack } from '../items';

const f = Math.fround, DEG = Math.PI / 180;
const uniform = (m: Mob, lo: number, hi: number) => lo + m.rnd.int(hi - lo + 1);
const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
/** Camel.SITTING_HEIGHT_DIFFERENCE */
const SIT_DROP = f(1.43);

export class Camel extends Brained(Horse) {
  dashCooldown = 0; private idleTimeout = 0;
  /** the animation states the renderer plays, by the tick they started (Camel.setupAnimationStates, on the client) */
  anim: { idle?: number; sit?: number; sitPose?: number; sitUp?: number; dash?: number } = {};
  // the behaviours that last (AnimalPanic, AnimalMakeLove, FollowTemptation) and the ticker of SetEntityLookTargetSometimes
  private panicEnd = -1; private loveEnd = -1; private loveWith: Camel | null = null; private tempting = false; private lookTicker = 0;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new CamelMoveControl(this); this.lookCtl = new CamelLookControl(this); this.bodyCtl = new CamelBodyControl(this);
    this.nav.canFloat = true; this.nav.evaluator.canWalkOverFences = true;
  }
  get husk(): boolean { return this.def.type === 'camel_husk'; }
  /** Camel.isTamed: always */
  get tamed(): boolean { return true; }
  /** CamelHusk.isMobControlled */
  get mobControlled(): boolean { return this.husk && this.riders[0] instanceof Mob; }
  /** Camel.hasControllingPassenger: a player who steers it, or a mob */
  private get steered(): boolean { return this.controlled || !!this.controller; }
  // ---------------- poses (LAST_POSE_CHANGE_TICK: the tick of the last change, negative while it sits)
  private get poseTick(): number { return this.data.poseTick ?? 0; }
  get sitting(): boolean { return this.poseTick < 0; }
  poseTime(): number { return this.world.gameTime() - Math.abs(this.poseTick); }
  get inTransition(): boolean { return this.poseTime() < (this.sitting ? 40 : 52); }
  refuseToMove(): boolean { return this.sitting || this.inTransition; }
  /** isCamelVisuallySitting, isVisuallySittingDown */
  visuallySitting(): boolean { return (this.poseTime() < 0) !== this.sitting; }
  private visuallySittingDown(): boolean { const t = this.poseTime(); return this.sitting && t < 40 && t >= 0; }
  sitDown() { if (this.sitting) return; this.playSound(this.husk ? 'entity.camel_husk.sit' : 'entity.camel.sit'); this.data.poseTick = -this.world.gameTime(); }
  standUp() { if (!this.sitting) return; this.playSound(this.husk ? 'entity.camel_husk.stand' : 'entity.camel.stand'); this.data.poseTick = this.world.gameTime(); }
  standUpInstantly() { this.data.poseTick = Math.max(0, this.world.gameTime() - 53); }
  /** Camel.canCamelChangePose: room for the other pose (Entity.wouldNotSuffocateAtTargetPose) */
  canChangePose(): boolean {
    const h = this.poseHeight(!this.sitting), w = this.width / 2;
    return this.noCollisionAt([this.x - w, this.y, this.z - w, this.x + w, this.y + h - 1.0e-7, this.z + w].map((v, i) => i === 1 ? v + 1.0e-7 : v));
  }
  // ---------------- dimensions by pose and age (Camel.getDefaultDimensions)
  private poseHeight(sit: boolean): number { return this.baby ? (sit ? 0.425 : 1.4) : sit ? f(2.375 - SIT_DROP) : 2.375; }
  get width(): number { return this.baby ? 0.95 : 1.7; }
  get height(): number { return this.poseHeight(this.sitting); }
  get eyeHeight(): number { return this.baby ? (this.sitting ? 0.41 : 1.38) : this.sitting ? 0.845 : 2.275; }
  maxHeadYRot(): number { return 30; }
  /** Camel.getAgeScale */
  get ageScale(): number { return this.baby ? 0.6 : 1; }
  // ---------------- the seats
  /** Camel.getBodyAnchorAnimationYOffset: the height of the back, following the animation of sitting down or getting up */
  private bodyAnchor(front: boolean, partial: number): number {
    const sc = this.ageScale, base0 = this.height - (this.baby ? 0.09375 : 0.375);
    let base = base0;
    const drop = sc * SIT_DROP, vdrop = drop - sc * 0.2, bottom = drop - vdrop, sitting = this.sitting;
    if (this.inTransition) {
      const dur = sitting ? 40 : 52, half = sitting ? 28 : front ? 24 : 32, flexOff = sitting ? (front ? 0.5 : 0.1) : front ? 0.6 : 0.35;
      const t = Math.min(Math.max(this.poseTime() + partial, 0), dur), first = t < half, part = first ? t / half : (t - half) / (dur - half), flex = drop - flexOff * vdrop;
      base += sitting ? (first ? drop + (flex - drop) * part : flex + (bottom - flex) * part)
        : first ? bottom - drop + (bottom - flex - (bottom - drop)) * part : bottom - flex + (0 - (bottom - flex)) * part;
    }
    if (sitting && !this.inTransition) base += bottom;
    return base;
  }
  /** Camel.getPassengerAttachmentPoint: the first rider in front, the second behind (an animal a little further forward) */
  seat(index = 0, rider?: unknown): [number, number, number] {
    const n = this.riders.length + (this.ridden ? 1 : 0), driver = index === 0, sc = this.ageScale;
    let off = 0.5;
    if (n > 1) { if (!driver) off = -0.7; if (rider instanceof Mob && rider.def.category === 'creature') off += 0.2; }
    const y = this.removed ? 0.01 : this.bodyAnchor(driver, 0), a = -this.yRot * DEG;
    return [off * sc * Math.sin(a), y, off * sc * Math.cos(a)];
  }
  // ---------------- riding
  canJump(): boolean { return !this.refuseToMove() && super.canJump(); }
  get jumpCooldown(): number { return this.dashCooldown; }
  get canSprint(): boolean { return true; }
  saddleSound(): string { return this.husk ? 'entity.camel_husk.saddle' : 'entity.camel.saddle'; }
  /** Camel.onPlayerJump: a dash is charged only saddled, on the ground and cooled down; handleStartJump makes its sound */
  onPlayerJump(amount: number) {
    if (!this.saddled || this.dashCooldown > 0 || !this.onGround) return;
    if (amount < 0) amount = 0;
    this.jumpPending = amount >= 90 ? 1 : f(f(0.4) + f(f(f(0.4) * amount) / 90));
    if (amount > 0) { this.playSound(this.husk ? 'entity.camel_husk.dash' : 'entity.camel.dash'); this.data.dashing = true; }
  }
  protected riddenInput(p: PlayerRef): [number, number] { return this.refuseToMove() ? [0, 0] : super.riddenInput(p); }
  protected riddenRotation(p: PlayerRef): [number, number] { return this.refuseToMove() ? [this.yRot, this.xRot] : super.riddenRotation(p); }
  /** Camel.getRiddenSpeed: a tenth more while the rider sprints and the dash is ready */
  protected riddenSpeed(p: PlayerRef): number { return f(this.speedAttr + (p.sprinting && this.dashCooldown === 0 ? 0.1 : 0)); }
  /** Camel.executeRidersJump: forwards along its look by its speed and the charge, and up by its jump power */
  protected executeRidersJump(amount: number, _fz: number) {
    const jp = this.jumpPower(1), yr = this.yRot * DEG, lx = -Math.sin(yr), lz = Math.cos(yr), l = Math.hypot(lx, lz) || 1;
    const k = 22.2222 * amount * this.speedAttr * this.blockSpeedFactor();
    this.vx += (lx / l) * k; this.vy += 1.4285 * amount * jp; this.vz += (lz / l) * k;
    this.dashCooldown = 55; this.data.dashing = true;
  }
  /** Camel.tickRidden: a rider going forwards makes it get up */
  protected tickRidden(p: PlayerRef) { if (p.moveZ > 0 && this.sitting && !this.inTransition) this.standUp(); }
  /** Camel.travel: it does not move while it sits or changes pose */
  protected travel() {
    if (this.refuseToMove() && this.onGround) { this.vx = 0; this.vz = 0; this.xxa = 0; this.zza = 0; }
    super.travel();
  }
  /** the speed factor of the block it stands on (Entity.getBlockSpeedFactor) */
  private blockSpeedFactor(): number {
    const w = this.world, st = w.getState(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
    const here = w.info.blockData.get(w.blocks.name(st))?.speed ?? 1;
    if (here !== 1 || w.blocks.name(st) === 'water' || w.blocks.name(st) === 'bubble_column') return here;
    return w.info.blockData.get(w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z))))?.speed ?? 1;
  }
  // ---------------- interaction
  /** Camel.mobInteract: sneaking opens its inventory, a saddle goes on, food is eaten, else the player gets on (two may ride) */
  interactWith(item: ItemStack | null, sneaking: boolean): HorseInteraction {
    const id = item?.id ?? null;
    if (this.husk) this.data.persistent = true;
    if (sneaking && !this.baby) return 'inventory';
    if (item && id && this.canEquip(id, 'saddle') && !this.equip[0]) { this.equip[0] = { ...item, count: 1 }; this.playSound(this.saddleSound(), 1, 1); return 'consume'; }
    if (id && this.world.inTag(id, this.def.food)) return this.feed(id) ? 'consume' : 'pass';
    if (!this.ridden && this.riders.length === 0 && !this.baby) return 'mount';
    return 'pass';
  }
  /** Camel.handleEating: two hearts back, love for a grown one, ten seconds of growth for a young one */
  feed(item: string): boolean {
    if (!this.world.inTag(item, this.def.food)) return false;
    const heal = this.health < this.maxHealth; if (heal) this.health = Math.min(this.maxHealth, this.health + 2);
    const love = this.age === 0 && this.canFallInLove();
    if (love) {
      this.inLove = 600;
      for (let i = 0; i < 7; i++) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
    }
    const grow = this.baby;
    if (grow) {
      this.world.particle('happy_villager', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, 0, 0, 0);
      this.age = Math.min(0, this.age + 200); if (this.age === 0) this.age = this.forcedAge;
    }
    if (!heal && !love && !grow) return false;
    this.playSound(this.husk ? 'entity.camel_husk.eat' : 'entity.camel.eat', 1, 1 + (this.rnd.float() - this.rnd.float()) * 0.2);
    return true;
  }
  /** CamelHusk.canFallInLove: never */
  canFallInLove(): boolean { return !this.husk && super.canFallInLove(); }
  /** Camel.canMate: another camel, both fit to parent */
  canParent(): boolean { return !this.isVehicle && !this.vehicle && !this.baby && this.health >= this.maxHealth && this.inLove > 0; }
  /** Camel.actuallyHurt: a blow gets it up at once */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src);
    if (r) this.standUpInstantly();
    return r;
  }
  // ---------------- ticking
  tick() {
    super.tick();
    if (this.removed) return;
    if (this.data.dashing && this.dashCooldown < 50 && (this.onGround || this.inWater || this.inLava || this.vehicle)) this.data.dashing = false;
    if (this.dashCooldown > 0 && --this.dashCooldown === 0) this.playSound(this.husk ? 'entity.camel_husk.dash_ready' : 'entity.camel.dash_ready');
    this.setupAnimationStates();
    // clampHeadRotationToBody
    if (this.refuseToMove()) { const d = wrap(this.yBodyRot - this.yHeadRot), c = Math.min(Math.max(d, -30), 30); this.yHeadRot += d - c; }
    if (this.sitting && this.inWater) this.standUpInstantly();
  }
  /** Camel.setupAnimationStates: idle now and then, sitting down, sitting, getting up and the dash */
  private setupAnimationStates() {
    const a = this.anim, t = this.tickCount;
    if (this.idleTimeout <= 0) { this.idleTimeout = Math.floor(Math.random() * 40) + 80; a.idle = t; } else this.idleTimeout--;
    if (this.visuallySitting()) {
      a.sitUp = undefined; a.dash = undefined;
      if (this.visuallySittingDown()) { a.sit ??= t; a.sitPose = undefined; } else { a.sit = undefined; a.sitPose ??= t; }
    } else {
      a.sit = undefined; a.sitPose = undefined;
      if (this.data.dashing) a.dash ??= t; else a.dash = undefined;
      if (this.inTransition && this.poseTime() >= 0) a.sitUp ??= t; else a.sitUp = undefined;
    }
  }
  /** Camel.updateWalkAnimation: six times the distance, slowly, and none while sitting or dashing */
  protected walkAnim(dist: number): [number, number] { return [!this.sitting && this.anim.dash === undefined ? Math.min(dist * 6, 1) : 0, 0.2]; }
  // ---------------- the brain (CamelAi)
  /** the sensors: HURT_BY, FOOD_TEMPTATIONS (a player within ten blocks holding its food) and NEAREST_ADULT */
  protected sense() {
    const M = this.mem, p = this.world.player;
    M.set('hurt_by', this.recentDamage() ?? undefined);
    const holds = (id: string | null) => !!id && this.world.inTag(id, this.def.food);
    M.set('tempting_player', p.alive && !p.spectator && this.distSq(p.x, p.y, p.z) <= 100 && (holds(p.held) || holds(p.offhand)) ? p : undefined);
    M.set('nearest_visible_adult', this.visible.find((t) => t instanceof Camel && t.def === this.def && !t.baby));
  }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // the core: Swim, CamelPanic (the look and walk sinks run after this)
    if (((this.inWater && this.waterHeight > this.fluidJumpThreshold()) || this.inLava) && this.rnd.float() < 0.8) this.jumpNext = true;
    this.panicTick(now);
    // the idle activity, in order of priority
    this.lookAtPlayerSometimes();
    this.makeLove(now);
    if (!this.temptTick()) {
      this.runOne('follow', [[1, () => this.startTempt()], [1, () => !this.refuseToMove() && this.followAdult()]]);
    }
    // RandomLookAround: a glance about now and then while it looks at nothing
    if (!M.has('look_target') && !M.has('gaze_cooldown')) {
      const pitch = 0, yaw = wrap(this.yRot + 2 * this.rnd.float() * 30 - 30), yr = yaw * DEG;
      M.set('look_target', { x: Math.floor(this.x - Math.sin(yr)), y: Math.floor(this.eyeY - Math.sin(pitch * DEG)), z: Math.floor(this.z + Math.cos(yr)) } as Tracker);
      M.set('gaze_cooldown', true, uniform(this, 150, 250));
    }
    if (!M.has('walk_target')) {
      this.runOne('move', [
        [1, () => !this.refuseToMove() && this.stroll(2)], [1, () => !this.refuseToMove() && this.walkToLook(2, 3)],
        [1, () => this.randomSitting()], [1, [30, 60]],
      ]);
    }
  }
  /** SetEntityLookTargetSometimes(PLAYER, 6, 30 to 60 ticks) */
  private lookAtPlayerSometimes() {
    const M = this.mem, p = this.world.player;
    if (M.has('look_target') || !this.visible.includes(p) || this.distSq(p.x, p.y, p.z) > 36) return;
    if (this.lookTicker === 0) { this.lookTicker = uniform(this, 30, 60) - 1; return; }
    if (--this.lookTicker !== 0) return;
    this.setLook(trackEntity(p, true));
  }
  /** CamelPanic (AnimalPanic at four times its speed): after a blow, away to a random spot for five or six seconds, standing up first */
  private panicTick(now: number) {
    const M = this.mem;
    if (this.panicEnd < 0) {
      const hb = M.get<string>('hurt_by');
      if (!((hb && panicking(this)) || M.has('is_panicking')) || this.mobControlled) return;
      this.standUpInstantly();
      this.panicEnd = now + uniform(this, 100, 120); M.set('is_panicking', true); this.data.panic = true; M.erase('walk_target'); this.nav.stop();
    }
    if (now > this.panicEnd) { this.panicEnd = -1; M.erase('is_panicking'); this.data.panic = false; return; }
    if (this.nav.isDone()) { const p = landRandomPos(this, 5, 4); if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), 4, 0); }
  }
  /** AnimalMakeLove: to a camel in love it sees, and a young one after one to five seconds within three blocks */
  private makeLove(now: number) {
    const M = this.mem;
    if (this.loveEnd < 0) {
      if (this.inLove <= 0) return;
      const p = this.visible.find((t): t is Camel => t instanceof Camel && t.def === this.def && t !== this && this.canMate(t) && !t.isPanicking());
      if (!p) return;
      this.loveWith = p; M.set('breed_target', p); p.mem.set('breed_target', this);
      this.walkAndLook(trackEntity(p, true), 1, 2);
      this.loveEnd = now + 60 + this.rnd.int(50);
    }
    const p = this.loveWith;
    if (!p || !p.alive || !this.canMate(p) || !this.visible.includes(p) || now > this.loveEnd || this.isPanicking()) {
      M.erase('breed_target'); M.erase('walk_target'); M.erase('look_target'); this.loveEnd = -1; this.loveWith = null; return;
    }
    this.walkAndLook(trackEntity(p, true), 1, 2);
    if (this.distSq(p.x, p.y, p.z) < 9 && now >= this.loveEnd) {
      spawnChildFromBreeding(this, p);
      M.erase('breed_target'); p.mem.erase('breed_target');
    }
  }
  private canMate(o: Camel): boolean { return o !== this && !this.husk && !o.husk && this.canParent() && o.canParent(); }
  /** FollowTemptation (2.5 times its speed, to two and a half or three and a half blocks): true while it follows */
  private startTempt(): boolean {
    const M = this.mem;
    if (!M.has('tempting_player') || M.has('temptation_cooldown') || M.has('breed_target') || M.has('is_panicking')) return false;
    this.tempting = true; this.data.tempted = true; this.temptTick(); return true;
  }
  private temptTick(): boolean {
    if (!this.tempting) return false;
    const M = this.mem, p = M.get<Target>('tempting_player');
    if (!p || M.has('breed_target') || M.has('is_panicking')) {
      this.tempting = false; this.data.tempted = false; M.set('temptation_cooldown', true, 100); M.erase('walk_target'); M.erase('look_target');
      return false;
    }
    this.setLook(trackEntity(p, true));
    const close = this.baby ? 2.5 : 3.5;
    if (this.distSq(p.x, p.y, p.z) < close * close) M.erase('walk_target'); else this.setWalk(trackEntity(p, false), 2.5, 2);
    return true;
  }
  /** BabyFollowAdult (five to sixteen blocks, 2.5 times its speed) */
  private followAdult(): boolean {
    const a = this.mem.get<Target>('nearest_visible_adult'); if (!this.baby || !a) return false;
    const d = this.distSq(a.x, a.y, a.z); if (!(d < 17 * 17 && d >= 25)) return false;
    this.setWalk(trackEntity(a, false), 2.5, 4); return true;
  }
  /** CamelAi.RandomSitting: after twenty seconds in a pose, on firm ground and nobody steering, it sits down or gets up */
  private randomSitting(): boolean {
    if (this.inWater || this.poseTime() < 400 || this.leash || !this.onGround || this.steered || !this.canChangePose()) return false;
    if (this.sitting) this.standUp(); else if (!this.isPanicking()) this.sitDown();
    return true;
  }
  /** Camel.playStepSound: on sand its own steps */
  protected playStepSound(on: number) {
    const sand = this.world.blockTag(on, 'camel_sand_step_sound_blocks'), k = this.husk ? 'camel_husk' : 'camel';
    this.playSound(`entity.${k}.${sand ? 'step_sand' : 'step'}`, this.husk ? 0.4 : 1, 1);
  }
}

/** Camel.CamelMoveControl: a sitting camel asked to walk gets up first */
class CamelMoveControl extends MoveControl {
  tick() {
    const c = this.mob as Camel;
    if (this.hasWanted() && !c.leash && c.sitting && !c.inTransition && c.canChangePose()) c.standUp();
    super.tick();
  }
}
/** Camel.CamelLookControl: no looking about of its own while someone steers it */
class CamelLookControl extends LookControl {
  tick() { const c = this.mob as Camel; if (!(c.controlled || c.controller)) super.tick(); }
}
/** Camel.CamelBodyRotationControl: the body stays while it sits or changes pose */
class CamelBodyControl extends BodyRotationControl {
  constructor(private camel: Camel) { super(camel); }
  tick() { if (!this.camel.refuseToMove()) super.tick(); }
}

export function camels(): Record<string, MobDef> {
  const camel: MobDef = {
    type: 'camel', family: 'camel', width: 1.7, height: 2.375, eye: 2.275, babyWidth: 0.95, babyHeight: 1.4, babyEye: 1.38,
    maxHealth: 32, speed: 0.09, stepHeight: 1.5, shadow: 0.7, food: 'camel_food', seat: 1.5, maxCluster: 4, soundVolume: 1, ambientInterval: 120,
    sounds: { ambient: 'entity.camel.ambient', hurt: 'entity.camel.hurt', death: 'entity.camel.death' },
    create: (w, d) => new Camel(w, d),
    // Camel.checkCamelSpawnRules: on sand, in the light
    spawnRule: (c) => c.tag(0, -1, 0, 'camels_spawnable_on') && c.light(0, 0, 0) > 8,
    // Camel.finalizeSpawn: standing fully up
    finalize: (m) => { m.data.hp = 32; m.data.speed = 0.09; m.data.jump = 0.42; m.data.poseTick = Math.max(0, m.world.gameTime() - 53); },
    childType: () => 'camel',
    goals: () => {},
  };
  const husk: MobDef = {
    ...camel, type: 'camel_husk', category: 'monster', food: 'camel_husk_food', babyChance: 0, ageable: false, chargeSpeed: 4,
    sounds: { ambient: 'entity.camel_husk.ambient', hurt: 'entity.camel_husk.hurt', death: 'entity.camel_husk.death' },
    // Monster.checkSurfaceMonstersSpawnRules
    spawnRule: (c) => c.monster() && c.seeSky(0, 0, 0),
  };
  return { camel, camel_husk: husk };
}
