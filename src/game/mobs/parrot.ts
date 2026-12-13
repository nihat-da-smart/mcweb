// Parrots (Parrot, ShoulderRidingEntity): they fly about the jungle trees and follow other mobs, flap as they glide down,
// imitate the hostile mobs around them, dance by a jukebox that starts playing, are tamed with seeds (one try in ten), sit
// when told, follow you and land on your shoulder; a cookie kills them.
import { Mob, MobDef, MobWorld, HurtSource } from './entity';
import { FlyingMoveControl } from './nav';
import { PT } from './path';
import { Goal, MOVE, LOOK, FloatGoal, LookAtPlayerGoal, SitWhenOrderedToGoal, FollowOwnerGoal, WaterAvoidingRandomStrollGoal, hoverRandomPos, airAndWaterRandomPos, landRandomPos } from './goals';
import { TamePanicGoal } from './feline';
import { F } from '../../shared/stateinfo';

const f = Math.fround;
/** Parrot.Variant (the texture of gray is "grey") */
export const PARROT_VARIANTS = ['red_blue', 'blue', 'green', 'yellow_blue', 'gray'];
/**
 * Parrot.MOB_SOUND_MAP (26.4, in its order): the mobs a parrot imitates (a cave spider sounds like a spider; the frostbite
 * new, the happy ghast gone)
 */
const IMITATES: Record<string, string> = {};
for (const t of ['blaze', 'bogged', 'breeze', 'camel_husk', 'cave_spider', 'creaking', 'creeper', 'drowned', 'elder_guardian', 'ender_dragon', 'endermite', 'evoker', 'frostbite', 'ghast', 'guardian', 'hoglin', 'husk', 'illusioner', 'magma_cube', 'parched', 'phantom', 'piglin', 'piglin_brute', 'pillager', 'ravager', 'shulker', 'silverfish', 'skeleton', 'slime', 'spider', 'stray', 'vex', 'vindicator', 'warden', 'witch', 'wither', 'wither_skeleton', 'zoglin', 'zombie', 'zombie_horse', 'zombie_nautilus', 'zombie_villager']) IMITATES[t] = 'entity.parrot.imitate.' + (t === 'cave_spider' ? 'spider' : t);
/** MOB_SOUND_MAP.values(), what a random imitation is picked from */
const IMITATED = Object.values(IMITATES);
type Rnd = { int(n: number): number; float(): number };
/** Parrot.getPitch */
export const parrotPitch = (r: Rnd) => (r.float() - r.float()) * 0.2 + 1;
/** Parrot.getAmbient: one time in a thousand (not on Peaceful) a random imitation instead of its own call */
export function parrotAmbient(r: Rnd, peaceful: boolean): string {
  if (!peaceful && r.int(1000) === 0) return IMITATED[r.int(IMITATED.length)];
  return 'entity.parrot.ambient';
}
/**
 * Parrot.imitateNearbyMobs: a parrot alive and not silenced, half the time, makes the call of one of the mobs it knows within
 * twenty blocks of its box (26.4: of those not silenced themselves)
 */
export function imitateNearby(w: MobWorld, r: Rnd, box: number[], x: number, y: number, z: number, silent = false): boolean {
  if (silent || r.int(2) !== 0) return false;
  const near = w.mobs.filter((o) => { if (!o.alive || o.data.silent || !(o.def.type in IMITATES)) return false; const q = o.box(); return q[3] > box[0] - 20 && q[0] < box[3] + 20 && q[4] > box[1] - 20 && q[1] < box[4] + 20 && q[5] > box[2] - 20 && q[2] < box[5] + 20; });
  if (!near.length) return false;
  w.sound(IMITATES[near[r.int(near.length)].def.type], x, y, z, 0.7, parrotPitch(r));
  return true;
}

export class Parrot extends Mob {
  flap = 0; flapSpeed = 0; oFlap = 0; oFlapSpeed = 0; private flapping = 1; private nextFlap = 1;
  /** the jukebox it dances to (Parrot.partyParrot, set when a song starts within reach) */
  jukebox: [number, number, number] | null = null; party = false;
  /** ShoulderRidingEntity.rideCooldownCounter: a hundred ticks before it may sit on a shoulder (it starts again when it hops off) */
  rideCooldown = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get tamed(): boolean { return !!this.data.tame; }
  get flying(): boolean { return !this.onGround; }
  protected omniAir(): boolean { return true; }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined { return kind === 'ambient' ? parrotAmbient(this.rnd, this.world.difficulty() === 0) || undefined : `entity.parrot.${kind}`; }
  voicePitch(): number { return parrotPitch(this.rnd); }
  /** Parrot.hurtServer: a blow makes it stand up */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { this.data.sitting = false; return super.hurt(type, amount, src); }
  /** Parrot.checkFallDamage does nothing: no fall damage, no trampling */
  protected land(_dist: number) {}
  /** ShoulderRidingEntity.canSitOnShoulder */
  canSitOnShoulder(): boolean { return this.rideCooldown > 100; }
  setRecordPlayingNearby(x: number, y: number, z: number, playing: boolean) { this.jukebox = [x, y, z]; this.party = playing; }
  tick() { this.rideCooldown++; super.tick(); }
  /** isFlapping and onFlap: in the air, a wing beat with a sound every so far of flight */
  protected processFlapping() {
    if (this.flyDist > this.nextFlap) { this.playSound('entity.parrot.fly', 0.15, 1); this.nextFlap = f(this.flyDist + this.flapSpeed / 2); this.gameEvent('flap'); }
  }
  protected aiStep() {
    const j = this.jukebox, w = this.world;
    if (!j || (j[0] + 0.5 - this.x) ** 2 + (j[1] + 0.5 - this.y) ** 2 + (j[2] + 0.5 - this.z) ** 2 >= 3.46 * 3.46 || w.blocks.name(w.getState(j[0], j[1], j[2])) !== 'jukebox') { this.party = false; this.jukebox = null; }
    if (this.rnd.int(400) === 0) imitateNearby(w, this.rnd, this.box(), this.x, this.y, this.z, !!this.data.silent);
    super.aiStep();
    // calculateFlapping: the wings beat faster in the air, and a fall is slowed
    this.oFlap = this.flap; this.oFlapSpeed = this.flapSpeed;
    this.flapSpeed = Math.min(Math.max(f(this.flapSpeed + (!this.onGround && !this.vehicle ? 4 : -1) * f(0.3)), 0), 1);
    if (!this.onGround && this.flapping < 1) this.flapping = 1;
    this.flapping = f(this.flapping * f(0.9));
    if (!this.onGround && this.vy < 0) this.vy *= 0.6;
    this.flap = f(this.flap + this.flapping * 2);
  }
  /** Parrot.mobInteract: seeds tame it one time in ten, a cookie poisons and kills it, a tame one sits or stands (not in flight) */
  interactWith(item: string | null): 'used' | 'kept' | null {
    const w = this.world;
    if (!this.tamed && item && w.inTag(item, 'parrot_food')) {
      this.playSound('entity.parrot.eat', 1, 1 + (this.rnd.float() - this.rnd.float()) * 0.2);
      if (this.rnd.int(10) === 0) { this.data.tame = true; this.data.sitting = false; this.particles(true); { const adv = this.world.adv; adv?.entityOnly('tame_animal', adv.mobEnt(this)); } } else this.particles(false);
      return 'used';
    }
    if (item && w.inTag(item, 'parrot_poisonous_food')) {
      this.effects.add({ id: 'poison', amp: 0, dur: 900 });
      const p = w.player; this.hurt('player', 3.4028235e38, { by: p, x: p.x, y: p.y, z: p.z });
      return 'used';
    }
    if (!this.flying && this.tamed) { this.data.sitting = !this.data.sitting; return 'kept'; }
    return null;
  }
  /** TamableAnimal.spawnTamingParticles: hearts when it takes to you, smoke when it does not */
  private particles(ok: boolean) {
    for (let i = 0; i < 7; i++) this.world.particle(ok ? 'heart' : 'smoke', this.x + (2 * this.rnd.double() - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (2 * this.rnd.double() - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
  }
}

/** Parrot.ParrotWanderGoal (WaterAvoidingRandomFlyingGoal): to a perch on leaves or a log nearby, else somewhere in the air ahead */
class ParrotWanderGoal extends WaterAvoidingRandomStrollGoal {
  constructor(private p: Parrot) { super(p, 1.0); }
  protected position(): [number, number, number] | null {
    const m = this.p; let pos: [number, number, number] | null = null;
    if (m.inWater) pos = landRandomPos(m, 15, 15);
    if (m.rnd.float() >= 0.001) pos = this.treePos();
    if (pos) return pos;
    // WaterAvoidingRandomFlyingGoal.getPosition: hovering a little above the ground ahead, else anywhere in the air or water
    const yr = m.yRot * Math.PI / 180, vx = -Math.sin(yr), vz = Math.cos(yr), quarter = f(Math.PI / 2);
    return hoverRandomPos(m, 8, 7, vx, vz, quarter, 3, 1) ?? airAndWaterRandomPos(m, 8, 4, -2, vx, vz, quarter);
  }
  private treePos(): [number, number, number] | null {
    const m = this.p, w = m.world, mx = Math.floor(m.x), my = Math.floor(m.y), mz = Math.floor(m.z), air = (s: number) => (w.info.flags[s] & F.AIR) !== 0;
    for (let z = Math.floor(m.z - 3); z <= Math.floor(m.z + 3); z++) for (let y = Math.floor(m.y - 6); y <= Math.floor(m.y + 6); y++) for (let x = Math.floor(m.x - 3); x <= Math.floor(m.x + 3); x++) {
      if (x === mx && y === my && z === mz) continue;
      const below = w.getState(x, y - 1, z);
      if ((w.info.isA(w.blocks.name(below), 'LeavesBlock') || w.blockTag(below, 'logs')) && air(w.getState(x, y, z)) && air(w.getState(x, y + 1, z))) return [x + 0.5, y, z + 0.5];
    }
    return null;
  }
}
/** LandOnOwnersShoulderGoal: a tame parrot that touches its owner sits on a free shoulder */
class LandOnShoulderGoal extends Goal {
  private sat = false;
  constructor(private p: Parrot) { super(); }
  canUse() { const p = this.p, o = p.world.player; return p.tamed && !p.data.sitting && o.alive && !o.flying && !o.inWater && p.canSitOnShoulder(); }
  interruptable() { return !this.sat; }
  start() { this.sat = false; }
  tick() {
    const p = this.p, o = p.world.player;
    if (this.sat || p.data.pose) return;
    const b = p.box(), ow = o.width / 2;
    if (b[3] > o.x - ow && b[0] < o.x + ow && b[4] > o.y && b[1] < o.y + o.height && b[5] > o.z - ow && b[2] < o.z + ow) this.sat = !!p.world.sitOnShoulder?.(p);
  }
}
/** FollowMobGoal: it keeps near some other kind of mob within seven blocks, three blocks off */
class FollowMobGoal extends Goal {
  private follow: Mob | null = null; private recalc = 0; private oldWater = 0;
  constructor(private m: Mob, private speed: number, private stopDist: number, private area: number) { super(); this.flags = MOVE | LOOK; }
  canUse() {
    const m = this.m, b = m.box(), a = this.area;
    for (const o of m.world.mobs) {
      if (o === m || !o.alive || o.def.type === m.def.type) continue;
      const q = o.box(); if (q[3] > b[0] - a && q[0] < b[3] + a && q[4] > b[1] - a && q[1] < b[4] + a && q[5] > b[2] - a && q[2] < b[5] + a) { this.follow = o; return true; }
    }
    return false;
  }
  canContinue() { const m = this.m, o = this.follow; return !!o && !m.nav.isDone() && m.distSq(o.x, o.y, o.z) > this.stopDist * this.stopDist; }
  start() { this.recalc = 0; this.oldWater = this.m.malus(PT.WATER); this.m.malusOverride.set(PT.WATER, 0); }
  stop() { this.follow = null; this.m.nav.stop(); this.m.malusOverride.set(PT.WATER, this.oldWater); }
  tick() {
    const m = this.m, o = this.follow; if (!o) return;
    m.lookCtl.setLookAt(o.x, o.eyeY, o.z, 10, m.maxHeadXRot());
    if (--this.recalc > 0) return;
    this.recalc = this.delay(10);
    const dd = (m.x - o.x) ** 2 + (m.y - o.y) ** 2 + (m.z - o.z) ** 2;
    if (!(dd <= this.stopDist * this.stopDist)) { m.nav.moveToMob(o, this.speed); return; }
    m.nav.stop();
    if (dd <= this.stopDist) m.nav.moveTo(m.x - (o.x - m.x), m.y, m.z - (o.z - m.z), this.speed);
  }
}

export function parrot(): MobDef {
  return {
    type: 'parrot', width: 0.5, height: 0.9, eye: 0.54, babyWidth: 0.5, babyHeight: 0.9, babyEye: 0.54, maxHealth: 6, speed: f(0.2), flyingSpeed: f(0.4), attackDamage: 3, shadow: 0.3,
    food: '', ageable: false, fliesToOwner: true, heightmap: 'motion_blocking',
    sounds: { ambient: 'entity.parrot.ambient', hurt: 'entity.parrot.hurt', death: 'entity.parrot.death', step: 'entity.parrot.step' },
    create: (w, d) => new Parrot(w, d),
    finalize: (m) => { m.data.variant = PARROT_VARIANTS[m.rnd.int(5)]; },
    // checkParrotSpawnRules: on leaves, grass or logs (parrots_spawnable_on) in the light
    spawnRule: (c) => c.tag(0, -1, 0, 'parrots_spawnable_on') && c.light(0, 0, 0) > 8,
    goals: (m) => {
      const p = m as Parrot;
      m.moveCtl = new FlyingMoveControl(m, 10, false); m.nav.setFlying(); m.nav.canFloat = true;
      // the pathfinding costs it is given: no fire nearby, no cocoa
      m.malusOverride.set(PT.FIRE_IN_NEIGHBOR, -1); m.malusOverride.set(PT.FIRE, -1); m.malusOverride.set(PT.AVOID_IN_AIR, -1);
      m.goals.add(0, new TamePanicGoal(m, 1.25)); m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new LookAtPlayerGoal(m, 8)); m.goals.add(2, new SitWhenOrderedToGoal(m));
      m.goals.add(2, new FollowOwnerGoal(m, 1.0, 5, 1)); m.goals.add(2, new ParrotWanderGoal(p)); m.goals.add(3, new LandOnShoulderGoal(p)); m.goals.add(3, new FollowMobGoal(m, 1.0, 3, 7));
    },
  };
}
