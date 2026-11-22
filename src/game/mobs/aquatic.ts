// Water animals: squid and glow squid (Squid, GlowSquid, AgeableWaterCreature) and the fish (WaterAnimal, AbstractFish,
// AbstractSchoolingFish, Cod, Salmon, TropicalFish, Pufferfish), with their goals, movement and spawn rules.
import { Mob, MobDef, MobWorld, SpawnCheck, Target } from './entity';
import { Goal, MOVE, PanicGoal, RandomStrollGoal, defaultRandomPos, defaultPosAway } from './goals';
import { MoveControl } from './nav';
import { PT } from './path';
import { F } from '../../shared/stateinfo';

const f = Math.fround, RAD = 180 / Math.PI;

// ---------------- squid
/** Squid: pushes itself along with its tentacles in a random direction, flees whoever hurt it and squirts ink */
export class Squid extends Mob {
  xBodyRot = 0; xBodyRotO = 0; zBodyRot = 0; zBodyRotO = 0;
  tentacleMovement = 0; oldTentacleMovement = 0; tentacleAngle = 0; oldTentacleAngle = 0;
  private tentacleSpeed: number; private rotateSpeed = 0;
  movementVector: [number, number, number] = [0, 0, 0];
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.tentacleSpeed = f(f(1 / (this.rnd.float() + 1)) * 0.2);
    this.malusOverride.set(PT.WATER, 0);
  }
  hasMovementVector(): boolean { const v = this.movementVector; return v[0] * v[0] + v[1] * v[1] + v[2] * v[2] > 1.0e-5; }
  /** Squid.travel: only the motion set in aiStep */
  protected travel() { if (this.vehicle) { super.travel(); return; } this.move(this.vx, this.vy, this.vz); }
  protected aiStep() {
    super.aiStep();
    this.xBodyRotO = this.xBodyRot; this.zBodyRotO = this.zBodyRot;
    this.oldTentacleMovement = this.tentacleMovement; this.oldTentacleAngle = this.tentacleAngle;
    this.tentacleMovement = f(this.tentacleMovement + this.tentacleSpeed);
    if (this.tentacleMovement > Math.PI * 2) {
      this.tentacleMovement = f(this.tentacleMovement - f(Math.PI * 2));
      if (this.rnd.int(10) === 0) this.tentacleSpeed = f(f(1 / (this.rnd.float() + 1)) * 0.2);
    }
    if (this.inWater) {
      if (this.tentacleMovement < Math.PI) {
        const s = this.tentacleMovement / Math.PI;
        this.tentacleAngle = f(Math.sin(s * s * Math.PI) * Math.PI * 0.25);
        if (s > 0.75) { [this.vx, this.vy, this.vz] = this.movementVector; this.rotateSpeed = 1; } else this.rotateSpeed = f(this.rotateSpeed * 0.8);
      } else {
        this.tentacleAngle = 0; this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9; this.rotateSpeed = f(this.rotateSpeed * 0.99);
      }
      const h = Math.hypot(this.vx, this.vz);
      this.yBodyRot = f(this.yBodyRot + (-f(Math.atan2(this.vx, this.vz)) * RAD - this.yBodyRot) * 0.1);
      this.yRot = this.yBodyRot;
      this.zBodyRot = f(this.zBodyRot + Math.PI * this.rotateSpeed * 1.5);
      this.xBodyRot = f(this.xBodyRot + (-f(Math.atan2(h, this.vy)) * RAD - this.xBodyRot) * 0.1);
    } else {
      this.tentacleAngle = f(Math.abs(Math.sin(this.tentacleMovement)) * Math.PI * 0.25);
      const lev = this.effects.amp('levitation');
      const yd = lev >= 0 ? 0.05 * (lev + 1) : this.vy - 0.08;
      this.vx = 0; this.vy = yd * 0.98; this.vz = 0;
      this.xBodyRot = f(this.xBodyRot + (-90 - this.xBodyRot) * 0.02);
    }
    // GlowSquid.aiStep: the dark spell runs down; glitter all around
    if (this.def.type === 'glow_squid') {
      if ((this.data.dark ?? 0) > 0) this.data.dark--;
      this.world.particle('glow', this.x + (2 * Math.random() - 1) * 0.6 * this.width, this.y + this.height * Math.random(), this.z + (2 * Math.random() - 1) * 0.6 * this.width, 0, 0, 0);
    }
  }
  hurt(type: string, amount: number, src: import('./entity').HurtSource | null = null): boolean {
    if (!super.hurt(type, amount, src)) return false;
    if (this.def.type === 'glow_squid') this.data.dark = 100;
    if (this.lastHurtByMob) this.spawnInk();
    return true;
  }
  /** Squid.rotateVector: a direction in the squid's frame turned into the world */
  private rotateVector(x: number, y: number, z: number): [number, number, number] {
    const xr = this.xBodyRotO / RAD, yr = -this.yBodyRotO / RAD;
    // Vec3.xRot then Vec3.yRot
    const c1 = Math.cos(xr), s1 = Math.sin(xr), y1 = y * c1 + z * s1, z1 = z * c1 - y * s1;
    const c2 = Math.cos(yr), s2 = Math.sin(yr);
    return [x * c2 + z1 * s2, y1, z1 * c2 - x * s2];
  }
  private spawnInk() {
    this.playSound(this.def.type === 'glow_squid' ? 'entity.glow_squid.squirt' : 'entity.squid.squirt');
    const o = this.rotateVector(0, -1, 0), px = o[0] + this.x, py = o[1] + this.y, pz = o[2] + this.z;
    for (let i = 0; i < 30; i++) {
      const d = this.rotateVector(this.rnd.float() * 0.6 - 0.3, -1, this.rnd.float() * 0.6 - 0.3), k = (this.baby ? 0.1 : 0.3) + this.rnd.float() * 2;
      // ServerLevel.sendParticles with a count of 0: the offset is the direction, times the speed
      this.world.particle(this.def.type === 'glow_squid' ? 'glow_squid_ink' : 'squid_ink', px, py + 0.5, pz, d[0] * k * 0.1, d[1] * k * 0.1, d[2] * k * 0.1);
    }
  }
}
/** Squid.SquidRandomMovementGoal: a new heading now and then, and when it has none or left the water */
class SquidRandomMovementGoal extends Goal {
  constructor(private s: Squid) { super(); }
  canUse() { return true; }
  tick() {
    const s = this.s;
    if (s.noActionTime > 100) s.movementVector = [0, 0, 0];
    else if (s.rnd.int(Math.ceil(50 / 2)) === 0 || !s.inWater || !s.hasMovementVector()) {
      const a = s.rnd.float() * f(Math.PI * 2);
      s.movementVector = [f(Math.cos(a) * 0.2), f(-0.1 + s.rnd.float() * 0.2), f(Math.sin(a) * 0.2)];
    }
  }
}
/** Squid.SquidFleeGoal: away from whoever hurt it, faster the closer they are (the direction is never normalised) */
class SquidFleeGoal extends Goal {
  private fleeTicks = 0;
  constructor(private s: Squid) { super(); }
  canUse() { const s = this.s, e = s.lastHurtByMob; return s.inWater && !!e && s.distSq(e.x, e.y, e.z) < 100; }
  start() { this.fleeTicks = 0; }
  everyTick() { return true; }
  tick() {
    this.fleeTicks++;
    const s = this.s, e = s.lastHurtByMob; if (!e) return;
    let fx = s.x - e.x, fy = s.y - e.y, fz = s.z - e.z;
    const w = s.world, st = w.getState(Math.floor(s.x + fx), Math.floor(s.y + fy), Math.floor(s.z + fz)), air = (w.info.flags[st] & F.AIR) !== 0;
    if ((w.info.fluid[st] & 3) === 1 || air) {
      const len = Math.hypot(fx, fy, fz);
      if (len > 0) {
        let sp = 3; if (len > 5) sp -= (len - 5) / 5;
        if (sp > 0) { fx *= sp; fy *= sp; fz *= sp; }
      }
      if (air) fy = 0;
      s.movementVector = [fx / 20, fy / 20, fz / 20];
    }
    if (this.fleeTicks % 10 === 5) w.particle('bubble', s.x, s.y, s.z, 0, 0, 0);
  }
}
/** AgeableWaterCreature.checkSurfaceAgeableWaterCreatureSpawnRules (and WaterAnimal's): the top thirteen blocks of the water */
const surfaceWater = (c: SpawnCheck) => c.y >= c.seaLevel - 13 && c.y <= c.seaLevel && c.fluid(0, -1, 0) === 1 && c.block(0, 1, 0) === 'water';

// ---------------- fish
/** AbstractFish (and AbstractSchoolingFish): swims about at random, flees players, flops on land, follows a leader in schools */
export class Fish extends Mob {
  leader: Fish | null = null; schoolSize = 1;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new FishMoveControl(this); this.malusOverride.set(PT.WATER, 0); this.nav.setWater(false);
  }
  get schooling(): boolean { return !!this.def.school; }
  get maxSchoolSize(): number { return this.def.maxCluster ?? 8; }
  isFollower(): boolean { return !!this.leader && this.leader.alive; }
  canRandomSwim(): boolean { return !this.schooling || !this.isFollower(); }
  startFollowing(l: Fish) { this.leader = l; l.schoolSize++; }
  stopFollowing() { if (this.leader) this.leader.schoolSize--; this.leader = null; }
  hasFollowers(): boolean { return this.schoolSize > 1; }
  canBeFollowed(): boolean { return this.hasFollowers() && this.schoolSize < this.maxSchoolSize; }
  addFollowers(list: Fish[]) { let n = this.maxSchoolSize - this.schoolSize; for (const o of list) { if (n-- <= 0) break; if (o !== this) o.startFollowing(this); } }
  /** AbstractFish.travelInWater: a little push along the input, drag, and a slow sink without a target */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(0.01, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
    if (!this.target) this.vy -= 0.005;
  }
  tick() {
    // Pufferfish.tick: it blows itself up while something scary is near, and lets the air out slowly afterwards
    if (this.def.type === 'pufferfish' && this.alive) {
      const d = this.data, st = d.puff ?? 0;
      if ((d.inflate ?? 0) > 0) {
        if (st === 0) { this.playSound('entity.puffer_fish.blow_up'); d.puff = 1; }
        else if (d.inflate > 40 && st === 1) { this.playSound('entity.puffer_fish.blow_up'); d.puff = 2; }
        d.inflate++;
      } else if (st !== 0) {
        const t = d.deflate ?? 0;
        if (t > 60 && st === 2) { this.playSound('entity.puffer_fish.blow_out'); d.puff = 1; }
        else if (t > 100 && st === 1) { this.playSound('entity.puffer_fish.blow_out'); d.puff = 0; }
        d.deflate = t + 1;
      }
    }
    super.tick();
    // AbstractSchoolingFish.tick: a school that has drifted apart starts over
    if (this.schooling && this.hasFollowers() && this.rnd.int(200) === 1) {
      const b = this.box(); let n = 0;
      for (const o of this.world.mobs) if (o.def.type === this.def.type && o.alive) { const q = o.box(); if (q[3] > b[0] - 8 && q[0] < b[3] + 8 && q[4] > b[1] - 8 && q[1] < b[4] + 8 && q[5] > b[2] - 8 && q[2] < b[5] + 8) n++; }
      if (n <= 1) this.schoolSize = 1;
    }
  }
  protected aiStep() {
    // AbstractFish.aiStep: out of the water on the ground it flops about
    if (!this.inWater && this.onGround && this.verticalCollision) {
      this.vx += (this.rnd.float() * 2 - 1) * 0.05; this.vy += f(0.4); this.vz += (this.rnd.float() * 2 - 1) * 0.05;
      this.onGround = false; this.playSound(`entity.${this.def.type === 'pufferfish' ? 'puffer_fish' : this.def.type}.flop`);
    }
    super.aiStep();
    if (this.def.type === 'pufferfish' && this.alive && (this.data.puff ?? 0) > 0) this.sting();
  }
  /** Pufferfish.aiStep (touch) and playerTouch: what bumps into a puffed up fish is hurt and poisoned */
  private sting() {
    const puff = this.data.puff as number, b = this.box(), w = this.world;
    for (const o of w.mobs) {
      if (o === this || !o.alive || o.def.tags?.has('not_scary_for_pufferfish')) continue;
      const q = o.box(); if (!(q[3] > b[0] - 0.3 && q[0] < b[3] + 0.3 && q[4] > b[1] - 0.3 && q[1] < b[4] + 0.3 && q[5] > b[2] - 0.3 && q[2] < b[5] + 0.3)) continue;
      if (o.hurt('mob', 1 + puff, { by: this, x: this.x, y: this.y, z: this.z })) { o.effects.add({ id: 'poison', dur: 60 * puff, amp: 0 }); this.playSound('entity.puffer_fish.sting', 1, 1); }
    }
    // Player.touch reaches out a block sideways and half a block up and down
    const p = w.player;
    if (p.alive && !p.creative) {
      const pw = p.width / 2;
      if (p.x - pw - 1 < b[3] && p.x + pw + 1 > b[0] && p.y - 0.5 < b[4] && p.y + p.height + 0.5 > b[1] && p.z - pw - 1 < b[5] && p.z + pw + 1 > b[2]) {
        if (w.hurtPlayer('mob', 1 + puff, { by: this, x: this.x, y: this.y, z: this.z })) { w.sound('entity.puffer_fish.sting', p.x, p.y, p.z, 1, 1); w.giveEffect(p, { id: 'poison', dur: 60 * puff, amp: 0 }); }
      }
    }
  }
  /** PufferfishRenderer.getShadowRadius: it grows with the puff */
  get shadowRadius(): number { return this.def.type === 'pufferfish' ? 0.1 + 0.1 * (this.data.puff ?? 0) : super.shadowRadius; }
  /** Pufferfish.getDefaultDimensions and Salmon's: the size the state or variant gives */
  private get scale(): number {
    if (this.def.type === 'pufferfish') { const s = this.data.puff ?? 0; return s === 0 ? 0.5 : s === 1 ? 0.7 : 1; }
    if (this.def.type === 'salmon') { const v = this.data.variant; return v === 'small' ? 0.5 : v === 'large' ? 1.5 : 1; }
    return 1;
  }
  get width(): number { return f(this.def.width * this.scale); }
  get height(): number { return f(this.def.height * this.scale); }
  get eyeHeight(): number { return f(this.def.eye * this.scale); }
}
/** AbstractFish.FishMoveControl: buoyancy under water, an eased speed, steering straight at the waypoint */
class FishMoveControl extends MoveControl {
  constructor(private fish: Fish) { super(fish); }
  tick() {
    const m = this.fish;
    if (m.eyeInWater) m.vy += 0.005;
    if (this.op === 1 && !m.nav.isDone()) {
      m.setSpeed(f(m.speed + 0.125 * (f(this.speedMod * m.speedAttr) - m.speed)));
      const xd = this.wx - m.x, yd = this.wy - m.y, zd = this.wz - m.z;
      if (yd !== 0) { const dd = Math.sqrt(xd * xd + yd * yd + zd * zd); m.vy += m.speed * (yd / dd) * 0.1; }
      if (xd !== 0 || zd !== 0) { m.yRot = this.rotlerpPublic(m.yRot, f(f(Math.atan2(zd, xd)) * RAD) - 90, 90); m.yBodyRot = m.yRot; }
    } else m.setSpeed(0);
  }
}
/** AbstractFish.FishSwimGoal (RandomSwimmingGoal): somewhere in the water within ten blocks, every 40 ticks or so */
class FishSwimGoal extends RandomStrollGoal {
  constructor(private fish: Fish) { super(fish, 1, 40); }
  canUse() { return this.fish.canRandomSwim() && super.canUse(); }
  /** BehaviorUtils.getRandomSwimmablePos */
  protected position() {
    const m = this.fish, w = m.world;
    let p = defaultRandomPos(m, 10, 7), n = 0;
    while (p && !(w.info.flags[w.getState(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))] & F.PATH_WATER) && n++ < 10) p = defaultRandomPos(m, 10, 7);
    return p;
  }
}
/** AvoidEntityGoal for players: off along a path away from one it can see within eight blocks, faster when it is close */
class AvoidPlayerGoal extends Goal {
  private path: ReturnType<Mob['nav']['createPath']> = null;
  constructor(private mob: Mob, private maxDist: number, private walk: number, private sprint: number) { super(); this.flags = MOVE; }
  canUse() {
    const m = this.mob, p = m.world.player;
    // TargetingConditions.forCombat: a player that can be an enemy, within range (less when sneaking), in sight
    if (!p.alive || p.creative) return false;
    const range = Math.max(this.maxDist * (p.sneaking ? 0.8 : 1), 2);
    if (Math.abs(p.x - m.x) > this.maxDist + m.width || Math.abs(p.y - m.y) > 3 + m.height || Math.abs(p.z - m.z) > this.maxDist + m.width) return false;
    if (m.distSq(p.x, p.y, p.z) > range * range || !m.canSee(p.x, p.eyeY, p.z)) return false;
    const pos = defaultPosAway(m, 16, 7, p.x, p.z); if (!pos) return false;
    const dp = (pos[0] - p.x) ** 2 + (pos[1] - p.y) ** 2 + (pos[2] - p.z) ** 2;
    if (dp < (m.x - p.x) ** 2 + (m.y - p.y) ** 2 + (m.z - p.z) ** 2) return false;
    this.path = m.nav.createPath(pos[0], pos[1], pos[2], 0);
    return !!this.path;
  }
  canContinue() { return !this.mob.nav.isDone(); }
  start() { this.mob.nav.moveToPath(this.path, this.walk); }
  tick() { const m = this.mob, p = m.world.player; m.nav.speedModifier = m.distSq(p.x, p.y, p.z) < 49 ? this.sprint : this.walk; }
}
/** FollowFlockLeaderGoal: a fish without a school now and then joins (or starts) one within eight blocks */
class FollowFlockLeaderGoal extends Goal {
  private recalc = 0; private nextStart: number;
  constructor(private fish: Fish) { super(); this.nextStart = this.next(); }
  private next(): number { return Math.ceil((200 + (this.fish.rnd.int(200) % 20)) / 2); }
  canUse() {
    const m = this.fish;
    if (m.hasFollowers()) return false;
    if (m.isFollower()) return true;
    if (this.nextStart > 0) { this.nextStart--; return false; }
    this.nextStart = this.next();
    const b = m.box(), list: Fish[] = [];
    for (const o of m.world.mobs) {
      if (o.def.type !== m.def.type || !(o instanceof Fish) || o.removed) continue;
      const q = o.box(); if (!(q[3] > b[0] - 8 && q[0] < b[3] + 8 && q[4] > b[1] - 8 && q[1] < b[4] + 8 && q[5] > b[2] - 8 && q[2] < b[5] + 8)) continue;
      if (o.canBeFollowed() || !o.isFollower()) list.push(o);
    }
    const leader = list.find((o) => o.canBeFollowed()) ?? m;
    leader.addFollowers(list.filter((o) => !o.isFollower()));
    return m.isFollower();
  }
  canContinue() { const m = this.fish, l = m.leader; return m.isFollower() && !!l && m.distSq(l.x, l.y, l.z) <= 121; }
  start() { this.recalc = 0; }
  stop() { this.fish.stopFollowing(); }
  tick() { if (--this.recalc <= 0) { this.recalc = this.delay(10); const l = this.fish.leader; if (l && this.fish.isFollower()) this.fish.nav.moveToMob(l, 1); } }
}
/** Pufferfish.PufferfishPuffGoal: something scary within two blocks */
class PuffGoal extends Goal {
  constructor(private fish: Fish) { super(); }
  canUse() {
    const m = this.fish, b = m.box(), near = (q: number[]) => q[3] > b[0] - 2 && q[0] < b[3] + 2 && q[4] > b[1] - 2 && q[1] < b[4] + 2 && q[5] > b[2] - 2 && q[2] < b[5] + 2;
    const p = m.world.player;
    if (p.alive && !p.creative) { const pw = p.width / 2; if (near([p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw])) return true; }
    for (const o of m.world.mobs) if (o !== m && o.alive && !o.def.tags?.has('not_scary_for_pufferfish') && near(o.box())) return true;
    return false;
  }
  start() { this.fish.data.inflate = 1; this.fish.data.deflate = 0; }
  stop() { this.fish.data.inflate = 0; }
}

/** TropicalFish.Pattern: name, base (0 small, 1 large), index */
export const TROPICAL_PATTERNS: [string, number, number][] = [
  ['kob', 0, 0], ['sunstreak', 0, 1], ['snooper', 0, 2], ['dasher', 0, 3], ['brinely', 0, 4], ['spotty', 0, 5],
  ['flopper', 1, 0], ['stripey', 1, 1], ['glitter', 1, 2], ['blockfish', 1, 3], ['betty', 1, 4], ['clayfish', 1, 5],
];
const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
/** TropicalFish.COMMON_VARIANTS: pattern, base colour, pattern colour */
const COMMON: [string, string, string][] = [
  ['stripey', 'orange', 'gray'], ['flopper', 'gray', 'gray'], ['flopper', 'gray', 'blue'], ['clayfish', 'white', 'gray'], ['sunstreak', 'blue', 'gray'],
  ['kob', 'orange', 'white'], ['spotty', 'pink', 'light_blue'], ['blockfish', 'purple', 'yellow'], ['clayfish', 'white', 'red'], ['spotty', 'white', 'yellow'],
  ['glitter', 'white', 'gray'], ['clayfish', 'white', 'orange'], ['dasher', 'cyan', 'pink'], ['brinely', 'lime', 'light_blue'], ['betty', 'red', 'white'],
  ['snooper', 'gray', 'red'], ['blockfish', 'red', 'white'], ['flopper', 'white', 'yellow'], ['kob', 'red', 'white'], ['sunstreak', 'gray', 'white'],
  ['dasher', 'cyan', 'yellow'], ['flopper', 'yellow', 'yellow'],
];

export function aquatic(): Record<string, MobDef> {
  const squid = (type: string): MobDef => ({
    type, width: 0.8, height: 0.8, eye: 0.4, babyWidth: 0.5, babyHeight: 0.5, babyEye: 0.37, maxHealth: 10, speed: 0.7, shadow: 0.7, food: '', family: 'squid',
    category: type === 'squid' ? 'water_creature' : 'underground_water_creature', placement: 'water', waterAnimal: true, soundVolume: 0.4, quiet: true,
    sounds: { ambient: `entity.${type}.ambient`, hurt: `entity.${type}.hurt`, death: `entity.${type}.death`, step: '' },
    create: (w, d) => new Squid(w, d),
    // GlowSquid.checkGlowSquidSpawnRules: deep, pitch dark water
    spawnRule: type === 'squid' ? surfaceWater : (c) => c.y <= c.seaLevel - 33 && c.light(0, 0, 0) === 0 && c.block(0, 0, 0) === 'water',
    goals: (m) => { const s = m as Squid; m.goals.add(0, new SquidRandomMovementGoal(s)); m.goals.add(1, new SquidFleeGoal(s)); },
  });
  const fish = (type: string, w: number, h: number, eye: number, shadow: number, extra: Partial<MobDef> = {}): MobDef => ({
    type, width: w, height: h, eye, babyWidth: w, babyHeight: h, babyEye: eye, maxHealth: 3, speed: 0.7, shadow, food: '', family: 'fish',
    category: 'water_ambient', placement: 'water', waterAnimal: true, ageable: false, maxCluster: 8, school: true, swimSound: 'entity.fish.swim',
    sounds: { ambient: `entity.${type}.ambient`, hurt: `entity.${type}.hurt`, death: `entity.${type}.death`, step: '' },
    create: (wd, d) => new Fish(wd, d), spawnRule: surfaceWater,
    goals: (m) => {
      const fi = m as Fish;
      m.goals.add(0, new PanicGoal(m, 1.25)); m.goals.add(2, new AvoidPlayerGoal(m, 8, 1.6, 1.4)); m.goals.add(4, new FishSwimGoal(fi));
      if (fi.schooling) m.goals.add(5, new FollowFlockLeaderGoal(fi));
      if (type === 'pufferfish') m.goals.add(1, new PuffGoal(fi));
    },
    // AbstractSchoolingFish.finalizeSpawn: the first of a group leads, the others follow it
    finalize: (m, _biome, group) => {
      const fi = m as Fish;
      if (type === 'salmon') { const r = m.rnd.int(95); m.data.variant = r < 30 ? 'small' : r < 80 ? 'medium' : 'large'; }
      if (type === 'tropical_fish') {
        // TropicalFish.finalizeSpawn: nine in ten take one of the common looks and school with it, the rest are one of a kind
        let v = group?.variant as [string, string, string] | undefined;
        if (!v) {
          if (m.rnd.float() < 0.9) { v = COMMON[m.rnd.int(COMMON.length)]; if (group) group.variant = v; }
          else { m.data.alone = true; v = [TROPICAL_PATTERNS[m.rnd.int(12)][0], DYES[m.rnd.int(16)], DYES[m.rnd.int(16)]]; }
        }
        m.data.pattern = v[0]; m.data.base = v[1]; m.data.patternColor = v[2];
      }
      if (fi.schooling && group) { if (group.leader) fi.startFollowing(group.leader); else group.leader = fi; }
    },
    ...extra,
  });
  return {
    squid: squid('squid'), glow_squid: squid('glow_squid'),
    cod: fish('cod', 0.5, 0.3, 0.195, 0.3),
    salmon: fish('salmon', 0.7, 0.4, 0.26, 0.4, { maxCluster: 5 }),
    // TropicalFish.checkTropicalFishSpawnRules: anywhere in lush caves; one of a kind swims alone (isMaxGroupSizeReached)
    tropical_fish: fish('tropical_fish', 0.5, 0.4, 0.26, 0.15, {
      spawnRule: (c) => c.fluid(0, -1, 0) === 1 && c.block(0, 1, 0) === 'water' && (c.biomeTag('allows_tropical_fish_spawns_at_any_height') || surfaceWater(c)),
      groupReached: (m) => !!m.data.alone,
    }),
    pufferfish: fish('pufferfish', 0.7, 0.7, 0.455, 0.2, { school: false, sounds: { ambient: undefined as any, hurt: 'entity.puffer_fish.hurt', death: 'entity.puffer_fish.death', step: '' } }),
  };
}
/** the fish of the buckets (MobBucketItem) */
export const FISH_BUCKETS: Record<string, string> = { cod_bucket: 'cod', salmon_bucket: 'salmon', tropical_fish_bucket: 'tropical_fish', pufferfish_bucket: 'pufferfish' };
export type { Target };
