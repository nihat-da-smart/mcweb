// Happy ghasts (HappyGhast, HappyGhastAi): the gentle ghasts that grow out of a dried ghast left in water. A ghastling has a
// brain of its own: it follows the players and the grown animals it sees, comes to a snowball and grows up faster for one.
// A grown one drifts about within sixteen blocks of the ground, near where it was (closer still with a harness on), never
// into a fluid or next to what hurts it, and comes to a player holding a snowball or a harness. With a harness a player
// rides it: it flies the way the rider looks, the jump key lifts it, and it turns slowly after the rider's view. It keeps
// still while a player stands on top of it and for a moment after a rider gets off, and then it is solid to stand on.
import { Mob, wrapDegrees, type MobDef, type MobWorld, type Target } from './entity';
import { BrainMob, trackEntity } from './piglin';
import { GroundNavigation, FlyingMoveControl, LookControl, BodyRotationControl, type MoveControl } from './nav';
import { Goal, FloatGoal, MOVE, LOOK, reduced, airAndWaterRandomPos } from './goals';
import { GhastMoveControl, RandomFloatAroundGoal } from './nether';
import type { ItemStack } from '../items';
import { sinT, cosT } from '../../gen/num';

const f = Math.fround, RAD = 180 / Math.PI, DEG = Math.PI / 180;

/** Mth.wrapDegrees90 */
const wrap90 = (a: number) => { let r = f(a % 90); if (r >= 45) r -= 90; if (r < -45) r += 90; return r; };

export class HappyGhast extends BrainMob {
  /** a player rides it (Entity.isVehicle) */
  ridden = false;
  // the two sets of controls: a grown one drifts like a ghast, a ghastling flies on paths (adultGhastSetup, babyGhastSetup)
  private readonly adult: { move: MoveControl; look: LookControl; nav: GroundNavigation };
  private readonly young: { move: MoveControl; look: LookControl; nav: GroundNavigation };
  private setupBaby: boolean | null = null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.adult = { move: new GhastMoveControl(this, true, () => this.stillTimeout > 0), look: new HappyGhastLookControl(this), nav: this.nav };
    // BabyFlyingPathNavigation: flying, never through doors, floating, a path as long as 48 blocks
    const nav = new GroundNavigation(this); nav.canFloat = true; nav.setFlying(); nav.canOpenDoors = false; nav.setRequiredPathLength(48);
    this.young = { move: new FlyingMoveControl(this, 180, true), look: new LookControl(this), nav };
    this.bodyCtl = new HappyGhastBodyControl(this);
  }
  /** the controls that go with its age (set when it grows up, or when it was made young) */
  private setup() {
    const b = this.baby; if (b === this.setupBaby) return;
    const c = b ? this.young : this.adult;
    this.moveCtl = c.move; this.lookCtl = c.look; this.nav = c.nav;
    // babyGhastSetup: no still time; adultGhastSetup: the brain is done with
    if (b) this.stillTimeout = 0; else if (this.setupBaby !== null) this.mem.clear();
    this.setupBaby = b;
  }
  /** AgeableMob.ageBoundaryReached */
  protected ageBoundaryReached() { this.setup(); super.ageBoundaryReached(); }

  // ---------------- keeping still
  /** HappyGhast.serverStillTimeout (saved as still_timeout) */
  get stillTimeout(): number { return this.data.still ?? 0; }
  set stillTimeout(v: number) { this.data.still = v > 0 ? v : undefined; }
  /** isOnStillTimeout */
  get still(): boolean { return this.stillTimeout > 0; }
  /** scanPlayerAboveGhast: a player (or what it rides, unless that is a happy ghast) over its top, within a block of its sides and half its height up */
  private playerAbove(): boolean {
    const p = this.world.player; if (p.spectator) return false;
    const v = p.vehicle as { x?: number; y?: number; z?: number } | null | undefined;
    if (v instanceof HappyGhast) return false;
    const at = v && typeof v.x === 'number' ? (v as { x: number; y: number; z: number }) : p;
    const b = this.box(), h = b[4] - b[1];
    return at.x >= b[0] - 1 && at.x < b[3] + 1 && at.y >= b[4] - f(1.0e-5) && at.y < b[4] + h / 2 && at.z >= b[2] - 1 && at.z < b[5] + 1;
  }
  /** canBeCollidedWith: a grown one is solid to a player above it (the client's own check), to other happy ghasts while it carries someone, and to everything while it keeps still */
  solidTo(who: unknown, whoY: number): boolean {
    if (this.baby || !this.alive || who === this) return false;
    if (who === 'player') { if (this.ridden) return false; if (whoY >= this.box()[4]) return true; }
    if (this.ridden && who instanceof HappyGhast) return true;
    return this.still;
  }

  // ---------------- riding
  get harness(): ItemStack | null { return (this.data.body as ItemStack | undefined) ?? null; }
  get isVehicle(): boolean { return this.ridden; }
  /** getControllingPassenger: the player on a harnessed one that does not keep still */
  get controlled(): boolean { return this.ridden && !!this.harness && !this.still; }
  /** the passenger attachment of the first rider: on top, 1.7 forward, turned with it */
  seat(): [number, number, number] { const a = f(-this.yRot * DEG); return [f(1.7) * sinT(a), 4, f(1.7) * cosT(a)]; }
  /** addPassenger: the goggles come down for the first rider; it keeps still now only for someone standing on it */
  addRider() {
    if (!this.ridden) this.playSound('entity.happy_ghast.harness_goggles_down', 1, 1);
    this.ridden = true;
    if (!this.playerAbove()) this.stillTimeout = 0; else if (this.stillTimeout > 10) this.stillTimeout = 10;
  }
  /** removePassenger: a moment's stillness after; with no one left its home goes and the goggles go up */
  removeRider() {
    this.stillTimeout = 10;
    this.ridden = false;
    this.data.homeR = undefined; this.playSound('entity.happy_ghast.harness_goggles_up', 1, 1);
  }
  /** getDismountLocationForPassenger: on top of it */
  dismountAt(): [number, number, number] { return [this.x, this.box()[4], this.z]; }
  private equippable(id: string) { return this.world.itemData.get(id, 'equippable') as { slot?: string; allowed_entities?: string | string[]; equip_on_interact?: boolean; equip_sound?: string } | undefined; }
  /**
   * Equippable.equipOnTarget: an item that goes on the body when used on a mob, made for a happy ghast (isEquippableInSlot),
   * onto a grown one that lives (canUseSlot) with nothing there yet
   */
  canHarness(id: string): boolean {
    const e = this.equippable(id);
    if (!e || e.slot !== 'body' || !e.equip_on_interact || !this.alive || this.baby || this.harness) return false;
    const allowed = e.allowed_entities;
    if (Array.isArray(allowed)) return allowed.some((a) => a.replace('minecraft:', '') === this.def.type);
    if (allowed && allowed.startsWith('#')) return !!this.def.tags?.has(allowed.slice(1).replace('minecraft:', ''));
    return !allowed || allowed.replace('minecraft:', '') === this.def.type;
  }
  /** the harness is put on (LivingEntity.onEquipItem plays the item's equip sound) */
  putHarness(s: ItemStack) { this.data.body = { ...s, count: 1 }; this.playSound(this.equippable(s.id)?.equip_sound?.replace('minecraft:', '') ?? 'entity.happy_ghast.equip', 1, 1); }
  /** Mob.canShearEquipment: not while it carries someone */
  canShearHarness(): boolean { return !!this.harness && !this.ridden; }

  // ---------------- what it is
  /** a ghastling's voice is no higher than a grown one's (getVoicePitch), and it is quieter (getSoundVolume) */
  voicePitch(): number { return 1; }
  soundVolume(): number { return this.baby ? 1 : 4; }
  /** getAmbientSoundInterval: six times as long while it carries someone */
  ambientInterval(): number { const i = super.ambientInterval(); return this.ridden ? i * 6 : i; }
  /** canBreatheUnderwater: a ghastling can */
  breathesUnderwater(): boolean { return this.baby || super.breathesUnderwater(); }
  /** the lead: it is pulled from ten blocks, it snaps at sixteen, and the ghast is not drawn back towards whoever holds it */
  leashElastic(): number { return 10; }
  leashSnap(): number { return 16; }
  staysNearLeashHolder(): boolean { return false; }
  elasticPulled() { this.moveCtl.clearWanted(); }
  /** MobRenderer.getShadowRadius: scaled by its age scale (a ghastling's 0.2375) */
  get shadowRadius(): number { return this.invisible ? 0 : 2 * (this.baby ? f(0.2375) : 1); }
  /** canFallInLove: never (snowballs only make a ghastling grow) */
  canFallInLove(): boolean { return false; }

  // ---------------- every tick
  tick() {
    this.setup();
    super.tick();
    if (this.removed) return;
    // HappyGhast.leashHolderTime: what it tows by four ropes keeps it marked as a leash holder for five ticks
    if ((this.data.ropes ?? 0) > 0) this.data.ropes--;
    // (the first three seconds after it is loaded the still time does not run down)
    if (this.stillTimeout > 0 && this.tickCount > 60) this.stillTimeout--;
    if (this.playerAbove()) this.stillTimeout = 10;
  }
  protected serverAiStep() {
    // (a player steering it does the moving: LivingEntity.isEffectiveAi is off)
    if (this.controlled) return;
    super.serverAiStep();
  }
  protected customServerAiStep() {
    // the brain is a ghastling's only (HappyGhastAi)
    if (this.baby) super.customServerAiStep();
    this.checkRestriction();
  }
  /** checkRestriction: unless it is on a lead or carries someone, its home is where it is, 64 blocks round for a grown one with no harness, 32 otherwise */
  private checkRestriction() {
    if (this.leash || this.ridden) return;
    const r = !this.baby && !this.harness ? 64 : 32, h = this.data.homeR as number[] | undefined;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (!h || !((h[0] - bx) ** 2 + (h[1] - by) ** 2 + (h[2] - bz) ** 2 < (r + 16) * (r + 16)) || r !== h[3]) this.data.homeR = [bx, by, bz, r];
  }
  aiStep() {
    super.aiStep();
    // continuousHeal: a point every second in the clouds or in falling rain or snow, else every thirty seconds
    if (this.alive && this.deathTime === 0 && this.health !== this.maxHealth) {
      const fast = this.world.fastHealing?.(this.x, this.y, this.z, this.y + this.height) ?? false;
      if (this.tickCount % (fast ? 20 : 600) === 0) this.health = Math.min(this.health + 1, this.maxHealth);
    }
  }
  /** travel (Mob.travelFlying at its flying speed in air, water and lava alike); LivingEntity.travelRidden with getRiddenInput and tickRidden */
  protected travel() {
    if (this.vehicle) { super.travel(); return; }
    let ix = this.xxa, iy = this.yya, iz = this.zza;
    if (this.controlled && this.alive) {
      const p = this.world.player, pr = f(p.pitch * f(DEG));
      // getRiddenInput: sideways as the keys say; forwards (or back at half) along the rider's look, up with the jump key
      let up = 0, fwd = 0;
      if (p.moveZ !== 0) { fwd = cosT(pr); up = -sinT(pr); if (p.moveZ < 0) { fwd = f(fwd * -0.5); up = f(up * -0.5); } }
      if (p.jumping) up = f(up + 0.5);
      const k = f(3.9) * this.flyingSpeedAttr; ix = p.moveX * k; iy = up * k; iz = fwd * k;
      // tickRidden: it turns a little of the way to the rider's view each tick, and pitches by half of it
      const yr = f(this.yRot + f(f(wrapDegrees(f(p.yaw - this.yRot))) * f(0.08)));
      this.yRot = f(yr % 360); this.xRot = Math.min(Math.max(f(f(p.pitch * 0.5) % 360), -90), 90);
      this.yRotO = this.yBodyRot = this.yHeadRot = this.yRot;
    }
    const sp = f(f(f(this.flyingSpeedAttr) * 5) / 3);
    this.moveRelative(sp, ix, iy, iz);
    this.move(this.vx, this.vy, this.vz);
    const k = this.inWater ? f(0.8) : this.inLava ? 0.5 : f(0.91);
    this.vx *= k; this.vy *= k; this.vz *= k;
  }
  /** the harness drops with it (a guaranteed drop) */
  protected die() {
    if (this.harness) { this.world.spawnItem(this.x, this.y, this.z, this.harness); this.data.body = undefined; }
    super.die();
  }

  // ---------------- the ghastling's brain (HappyGhastAi)
  protected sense() {
    // HurtBySensor, TemptingSensor (snowballs within its TEMPT_RANGE of 16), AdultSensorAnyType: the nearest grown animal it
    // would follow (FOLLOWABLE_FRIENDLY_MOBS) that it sees
    this.senseAnimal('happy_ghast_food', 16);
    this.mem.set('nearest_visible_adult', this.visible.find((t) => t instanceof Mob && !t.baby && !!t.def.tags?.has('followable_friendly_mobs')));
  }
  /** AnimalPanic(2.0, 0): away into the air ahead */
  protected panicSpot(): number[] | null {
    const yr = this.yRot * DEG, xr = this.xRot * DEG, c = Math.cos(xr);
    return airAndWaterRandomPos(this, 5, 4, 0, -Math.sin(yr) * c, Math.cos(yr) * c, f(Math.PI / 2));
  }
  /** BabyFollowAdult (3 to 16 blocks, to the eyes) after a player or a grown animal it sees */
  private follow(key: string): boolean {
    const a = this.mem.get<Target>(key); if (!this.baby || !a || this.mem.has('walk_target')) return false;
    const d = this.distSq(a.x, a.y, a.z); if (!(d < 17 * 17 && d >= 9)) return false;
    this.setLook(trackEntity(a, true)); this.setWalk(trackEntity(a, true), f(1.1), 2); return true;
  }
  protected think() {
    const now = this.world.gameTime();
    // the core: Swim, AnimalPanic (the sinks run after this)
    this.swimUp(0.8);
    this.animalPanic(now, 2);
    // updateActivity: PANIC while it panics (nothing to do there but the core), else IDLE
    if (this.mem.has('is_panicking')) return;
    if (!this.temptTick(1.25, 3, true)) this.startTempt(1.25, 3, true);
    this.follow('nearest_visible_player');
    this.follow('nearest_visible_adult');
    this.runOne('idle', [[1, () => this.flyStroll(1)], [1, () => this.walkToLook(1, 3)]]);
  }
}

/** HappyGhastLookControl: still, it squares itself to the nearest quarter turn; else it faces what it looks at, or the way it drifts */
class HappyGhastLookControl extends LookControl {
  constructor(private g: HappyGhast) { super(g); }
  tick() {
    const g = this.g;
    if (g.still) { g.yRot = f(g.yRot - wrap90(g.yRot)); g.yHeadRot = g.yRot; }
    else if (this.cooldown > 0) { this.cooldown--; g.yRot = f(-Math.atan2(this.wx - g.x, this.wz - g.z) * RAD); g.yBodyRot = g.yRot; g.yHeadRot = g.yBodyRot; }
    // Ghast.faceMovementDirection (it has no target)
    else { g.yRot = f(-Math.atan2(g.vx, g.vz) * RAD); g.yBodyRot = g.yRot; }
  }
}
/** HappyGhastBodyRotationControl: carrying someone, its head and body keep to its turn */
class HappyGhastBodyControl extends BodyRotationControl {
  constructor(private g: HappyGhast) { super(g); }
  tick() { const g = this.g; if (g.ridden) { g.yHeadRot = g.yRot; g.yBodyRot = g.yHeadRot; } super.tick(); }
}
/** HappyGhastFloatGoal: a grown one bobs up in water, unless it keeps still */
class HappyGhastFloatGoal extends FloatGoal {
  constructor(private g: HappyGhast) { super(g); }
  canUse() { return !this.g.baby && !this.g.still && super.canUse(); }
}
/**
 * TemptGoal.ForNonPathfinders (sixteen blocks, no line of sight needed): to a player holding a snowball, or a harness while it
 * wears none; towards a random point between it and the player's eyes, stopping seven blocks off
 */
class HappyGhastTemptGoal extends Goal {
  private calm = 0;
  constructor(private g: HappyGhast) { super(); this.flags = MOVE | LOOK; }
  private tempts(id: string | null): boolean {
    const w = this.g.world; if (!id) return false;
    return !this.g.harness && !this.g.baby ? w.inTag(id, 'happy_ghast_tempt_items') : w.inTag(id, 'happy_ghast_food');
  }
  canUse() {
    if (this.calm > 0) { this.calm--; return false; }
    const g = this.g, p = g.world.player;
    if (g.baby || !p.alive || p.spectator) return false;
    return g.distSq(p.x, p.y, p.z) <= 256 && (this.tempts(p.held) || this.tempts(p.offhand));
  }
  canContinue() { return this.canUse(); }
  stop() { this.g.moveCtl.clearWanted(); this.calm = reduced(100); }
  tick() {
    const g = this.g, p = g.world.player;
    g.lookCtl.setLookAt(p.x, p.eyeY, p.z, g.maxHeadYRot() + 20, g.maxHeadXRot());
    if (g.distSq(p.x, p.y, p.z) < 49) g.moveCtl.clearWanted();
    else { const k = g.rnd.double(); g.moveCtl.setWanted(g.x + (p.x - g.x) * k, g.y + (p.eyeY - g.y) * k, g.z + (p.z - g.z) * k, 1); }
  }
}

export function happyGhast(): MobDef {
  return {
    type: 'happy_ghast', width: 4, height: 4, eye: 2.6, babyWidth: f(4 * f(0.2375)), babyHeight: f(4 * f(0.2375)), babyEye: 0.46875,
    maxHealth: 20, speed: 0.05, flyingSpeed: 0.05, followRange: 16, shadow: 2, fallImmune: true, category: 'creature', maxCluster: 1,
    food: 'happy_ghast_food', create: (w, d) => new HappyGhast(w, d),
    sounds: { ambient: 'entity.happy_ghast.ambient', hurt: 'entity.happy_ghast.hurt', death: 'entity.happy_ghast.death', step: '' },
    sound: (m, kind) => `entity.${m.baby ? 'ghastling' : 'happy_ghast'}.${kind}`,
    goals: (m) => {
      const g = m as HappyGhast;
      m.goals.add(3, new HappyGhastFloatGoal(g)); m.goals.add(4, new HappyGhastTemptGoal(g)); m.goals.add(5, new RandomFloatAroundGoal(m, 16));
    },
  };
}
