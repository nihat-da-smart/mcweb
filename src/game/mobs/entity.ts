// Mobs: one class for what the game spreads over Entity, LivingEntity, Mob, PathfinderMob, AgeableMob and Animal.
// Movement follows Entity.move and LivingEntity.travel / aiStep, the AI plumbing follows Mob.serverAiStep.
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';
import { sinT, cosT } from '../../gen/num';
import type { FluidInfo } from '../entities';
import type { ItemStack } from '../items';
import { PathLevel, PathMob, PT_MALUS } from './path';
import { collide, noCollision, clearLine, Box } from './physics';
import { GoalSelector } from './goals';
import { GroundNavigation, MoveControl, LookControl, BodyRotationControl } from './nav';

const f = Math.fround, DEG = f(Math.PI / 180);
export const wrapDegrees = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
/** Mth.rotateIfNecessary */
export const rotateIfNecessary = (base: number, target: number, max: number) => target - Math.min(Math.max(wrapDegrees(target - base), -max), max);

/** the player as mobs see it */
export interface PlayerRef { x: number; y: number; z: number; eyeY: number; yaw: number; pitch: number; alive: boolean; creative: boolean; held: string | null; offhand: string | null; }
export interface MobWorld extends PathLevel {
  blocks: Blocks; info: StateInfo; fluids: FluidInfo; types: Uint8Array;
  isLoaded(x: number, z: number): boolean;
  /** packed light (sky << 4 | block) or -1 */
  getLight(x: number, y: number, z: number): number;
  skyDarken(): number; gameTime(): number;
  player: PlayerRef; mobs: Mob[];
  sound(name: string | undefined, x: number, y: number, z: number, volume: number, pitch: number): void;
  inTag(item: string | null, tag: string): boolean;
  /** drops of an entity loot table */
  loot(table: string, mob: Mob): ItemStack[];
  spawnItem(x: number, y: number, z: number, stack: ItemStack): void;
  giveXp(amount: number): void;
  particle(kind: string, x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  spawn(type: string, x: number, y: number, z: number, baby: boolean): Mob | null;
  hurtPlayer(type: string, amount: number): void;
}
export interface MobDef {
  type: string; width: number; height: number; eye: number; babyWidth: number; babyHeight: number; babyEye: number;
  maxHealth: number; speed: number; stepHeight?: number; soundVolume?: number; fallImmune?: boolean; ambientInterval?: number;
  /** sound events: ambient, hurt, death, step */
  sounds: Record<string, string>;
  /** item tag of the food that tempts and breeds it */
  food: string;
  goals(mob: Mob): void;
  /** extra work at the end of aiStep */
  aiStep?(mob: Mob): void;
  /** right click with an item; true when it was used */
  interact?(mob: Mob, item: string | null): boolean;
}
const rnd = { int: (n: number) => Math.floor(Math.random() * n), float: () => f(Math.random()), double: () => Math.random(), gaussian: () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); } };
export type Rnd = typeof rnd;

export class Mob implements PathMob {
  static nextId = 1;
  id = Mob.nextId++; tickCount = 0; removed = false; rnd = rnd;
  x = 0; y = 0; z = 0; ox = 0; oy = 0; oz = 0; vx = 0; vy = 0; vz = 0;
  yRot = 0; xRot = 0; yRotO = 0; xRotO = 0; yBodyRot = 0; yBodyRotO = 0; yHeadRot = 0; yHeadRotO = 0;
  onGround = false; horizontalCollision = false; verticalCollision = false; fallDistance = 0;
  inWater = false; inLava = false; waterHeight = 0; lavaHeight = 0; eyeInWater = false;
  health: number; deathTime = 0; hurtTime = 0; hurtDuration = 0; invulnerableTime = 0; lastHurt = 0; lastDamageType: string | null = null; lastDamageStamp = 0;
  /** LivingEntity.speed (set through setSpeed) and the travel input */
  speed = 0; xxa = 0; yya = 0; zza = 0; jumping = false; noJumpDelay = 0; noActionTime = 0;
  walkSpeed = 0; walkSpeedO = 0; walkPos = 0;
  ambientSoundTime = 0; airSupply = 300; fireTicks = 0;
  /** AgeableMob: negative while a baby, positive while it cannot breed again */
  age = 0; forcedAge = 0; inLove = 0;
  goals = new GoalSelector(); nav: GroundNavigation; moveCtl: MoveControl; lookCtl: LookControl; bodyCtl: BodyRotationControl; jumpNext = false;
  malus = (t: number) => this.malusOverride.get(t) ?? PT_MALUS[t];
  malusOverride = new Map<number, number>();
  /** free per species state (chicken wings, sheep wool...) */
  data: Record<string, any> = {};
  private moveDist = 0; private nextStep = 1; private stuck: number[] | null = null;

  constructor(public world: MobWorld, public def: MobDef) {
    this.health = def.maxHealth;
    this.nav = new GroundNavigation(this); this.moveCtl = new MoveControl(this); this.lookCtl = new LookControl(this); this.bodyCtl = new BodyRotationControl(this);
    def.goals(this);
  }
  // ---------------- shape
  get baby(): boolean { return this.age < 0; }
  get width(): number { return this.baby ? this.def.babyWidth : this.def.width; }
  get height(): number { return this.baby ? this.def.babyHeight : this.def.height; }
  get eyeHeight(): number { return this.baby ? this.def.babyEye : this.def.eye; }
  get eyeY(): number { return this.y + this.eyeHeight; }
  get alive(): boolean { return !this.removed && this.health > 0; }
  box(x = this.x, y = this.y, z = this.z): Box { const w = this.width / 2; return [x - w, y, z - w, x + w, y + this.height, z + w]; }
  maxUpStep(): number { return this.def.stepHeight ?? 0.6; }
  maxFallDistance(): number { return 3; }
  maxHeadXRot(): number { return 40; }
  maxHeadYRot(): number { return 75; }
  headRotSpeed(): number { return 10; }
  setPos(x: number, y: number, z: number) { this.x = this.ox = x; this.y = this.oy = y; this.z = this.oz = z; }
  setRot(yRot: number) { this.yRot = this.yRotO = this.yBodyRot = this.yBodyRotO = this.yHeadRot = this.yHeadRotO = yRot; }
  distSq(x: number, y: number, z: number): number { const dx = this.x - x, dy = this.y - y, dz = this.z - z; return dx * dx + dy * dy + dz * dz; }
  /** Mob.setSpeed: the wanted speed is also the forward input */
  setSpeed(s: number) { this.speed = s; this.zza = s; }
  isPanicking(): boolean { return this.data.panic === true; }
  /** Sensing.hasLineOfSight: eyes to eyes through collision shapes */
  canSee(x: number, y: number, z: number): boolean { return clearLine(this.world, this.world.info, this.x, this.eyeY, this.z, x, y, z); }
  /** PathfinderMob.getWalkTargetValue of Animal: grass is best, otherwise brighter is better */
  walkTargetValue(x: number, y: number, z: number): number {
    const w = this.world;
    if (w.blocks.name(w.getState(x, y - 1, z)) === 'grass_block') return 10;
    const l = w.getLight(x, y, z), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - w.skyDarken()), v = raw / 15;
    return v / (4 - 3 * v) - 0.5;
  }
  playSound(name: string | undefined, volume = this.def.soundVolume ?? 1, pitch = this.voicePitch()) { this.world.sound(name, this.x, this.y, this.z, volume, pitch); }
  voicePitch(): number { return (this.rnd.float() - this.rnd.float()) * 0.2 + (this.baby ? 1.5 : 1.0); }

  // ---------------- fluids (Entity.updateInWaterStateAndDoFluidPushing)
  private updateFluids() {
    const w = this.world, info = w.info, b = this.box(), q = [b[0] + 0.001, b[1] + 0.001, b[2] + 0.001, b[3] - 0.001, b[4] - 0.001, b[5] - 0.001];
    const x0 = Math.floor(q[0]), y0 = Math.floor(q[1]), z0 = Math.floor(q[2]), x1 = Math.ceil(q[3]) - 1, y1 = Math.ceil(q[4]) - 1, z1 = Math.ceil(q[5]) - 1;
    let wh = 0, lh = 0, eyeW = false, fx = 0, fy = 0, fz = 0, count = 0;
    const eyeYv = this.eyeY, ex = Math.floor(this.x), ez = Math.floor(this.z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const kind = info.fluid[w.getState(x, y, z)] & 3; if (!kind) continue;
      const h = w.fluids.fluidHeightAt(x, y, z, kind), top = y + h;
      if (top < q[1]) continue;
      if (kind === 1) {
        if (x === ex && z === ez && eyeYv >= y && eyeYv <= top) eyeW = true;
        wh = Math.max(top - b[1], wh);
        const fl = w.fluids.flow(x, y, z, kind), sc = wh < 0.4 ? wh : 1; fx += fl[0] * sc; fy += fl[1] * sc; fz += fl[2] * sc; count++;
      } else lh = Math.max(top - b[1], lh);
    }
    this.waterHeight = wh; this.lavaHeight = lh; this.inWater = wh > 0; this.inLava = lh > 0; this.eyeInWater = eyeW;
    if (this.inWater) { this.fallDistance = 0; this.fireTicks = 0; }
    if (count && fx * fx + fy * fy + fz * fz >= 1.0e-5) {
      let ix = (fx / count) * 0.014, iy = (fy / count) * 0.014, iz = (fz / count) * 0.014; const l = Math.hypot(ix, iy, iz);
      if (Math.abs(this.vx) < 0.003 && Math.abs(this.vz) < 0.003 && l < 0.0045) { ix = (ix / l) * 0.0045; iy = (iy / l) * 0.0045; iz = (iz / l) * 0.0045; }
      this.vx += ix; this.vy += iy; this.vz += iz;
    }
  }
  private blockDataAt(x: number, y: number, z: number) { const w = this.world; return w.info.blockData.get(w.blocks.name(w.getState(x, y, z)))!; }

  // ---------------- movement (Entity.move)
  move(dx: number, dy: number, dz: number) {
    const w = this.world;
    if (this.stuck) { dx *= this.stuck[0]; dy *= this.stuck[1]; dz *= this.stuck[2]; this.stuck = null; this.vx = this.vy = this.vz = 0; }
    const m = collide(w, w.blocks, w.info, this.box(), dx, dy, dz, this.onGround, this.maxUpStep()), len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { this.x += m[0]; this.y += m[1]; this.z += m[2]; }
    const xc = Math.abs(dx - m[0]) >= 1.0e-5, zc = Math.abs(dz - m[2]) >= 1.0e-5;
    this.horizontalCollision = xc || zc; this.verticalCollision = dy !== m[1];
    this.onGround = this.verticalCollision && dy < 0;
    // checkFallDamage
    if (this.onGround) { if (this.fallDistance > 0) this.land(this.fallDistance); this.fallDistance = 0; }
    else if (this.inWater) this.fallDistance = 0; else if (m[1] < 0) this.fallDistance -= m[1];
    if (xc) this.vx = 0; if (zc) this.vz = 0;
    if (this.verticalCollision) {
      const name = w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)));
      // Block.updateEntityMovementAfterFallOn: slime blocks and beds bounce
      if (this.onGround && name === 'slime_block' && this.vy < 0) this.vy = -this.vy;
      else if (this.onGround && name.endsWith('_bed') && this.vy < 0) this.vy = -this.vy * 0.66;
      else this.vy = 0;
    }
    // step sounds (Entity.applyMovementEmissionAndPlaySound)
    this.moveDist += Math.hypot(m[0], m[2]) * 0.6;
    if (this.moveDist > this.nextStep) {
      this.nextStep = Math.trunc(this.moveDist) + 1;
      if (this.onGround && !this.inWater && w.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)) !== 0) this.playSound(this.def.sounds.step, 0.15, 1);
    }
    // blocks the mob is inside of (cobwebs, berry bushes)
    this.insideBlocks();
    const here = this.blockDataAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).speed, sf = here === 1 ? this.blockDataAt(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z)).speed : here;
    this.vx *= sf; this.vz *= sf;
  }
  private insideBlocks() {
    const w = this.world, b = this.box();
    for (let x = Math.floor(b[0] + 1.0e-5); x <= Math.floor(b[3] - 1.0e-5); x++) for (let y = Math.floor(b[1] + 1.0e-5); y <= Math.floor(b[4] - 1.0e-5); y++) for (let z = Math.floor(b[2] + 1.0e-5); z <= Math.floor(b[5] - 1.0e-5); z++) {
      const s = w.getState(x, y, z); if (s === 0) continue;
      const name = w.blocks.name(s);
      if (name === 'cobweb') { this.stuck = [0.25, 0.05, 0.25]; this.fallDistance = 0; }
      else if (name === 'sweet_berry_bush') { this.stuck = [0.8, 0.75, 0.8]; this.fallDistance = 0; if (+(w.blocks.get(s, 'age') ?? 0) > 0 && (Math.abs(this.x - this.ox) >= 0.003 || Math.abs(this.z - this.oz) >= 0.003)) this.hurt('sweet_berry_bush', 1); }
      else if (name === 'cactus') this.hurt('cactus', 1);
      else if (name === 'fire' || name === 'soul_fire') { this.hurt('in_fire', name === 'fire' ? 1 : 2); if (this.fireTicks < 160) this.fireTicks = 160; }
    }
  }
  /** LivingEntity.causeFallDamage */
  private land(dist: number) {
    if (this.def.fallImmune) return;
    const dmg = Math.floor(dist + 1.0e-6 - 3);
    if (dmg > 0) { this.playSound(dmg > 4 ? 'entity.generic.big_fall' : 'entity.generic.small_fall', 1, 1); this.hurt('fall', dmg); }
  }
  private moveRelative(speed: number, sx: number, sy: number, sz: number) {
    const l = sx * sx + sy * sy + sz * sz; if (l < 1.0e-7) return;
    if (l > 1) { const n = Math.sqrt(l); sx /= n; sy /= n; sz /= n; }
    sx *= speed; sy *= speed; sz *= speed;
    const s = sinT(f(this.yRot * DEG)), c = cosT(f(this.yRot * DEG));
    this.vx += sx * c - sz * s; this.vy += sy; this.vz += sz * c + sx * s;
  }
  /** LivingEntity.travel */
  private travel() {
    const w = this.world, G = 0.08;
    if (this.inWater || this.inLava) {
      const falling = this.vy <= 0, oldY = this.y;
      this.moveRelative(f(0.02), this.xxa, this.yya, this.zza);
      this.move(this.vx, this.vy, this.vz);
      if (this.inWater) { this.vx *= f(0.8); this.vy *= f(0.8); this.vz *= f(0.8); this.fluidFall(G, falling); }
      else {
        if (this.lavaHeight <= this.fluidJumpThreshold()) { this.vx *= 0.5; this.vy *= f(0.8); this.vz *= 0.5; this.fluidFall(G, falling); } else { this.vx *= 0.5; this.vy *= 0.5; this.vz *= 0.5; }
        this.vy -= G / 4;
      }
      // jumpOutOfFluid
      if (this.horizontalCollision) { const b = this.box(this.x + this.vx, this.y + this.vy + f(0.6) - this.y + oldY, this.z + this.vz); if (noCollision(w, w.blocks, w.info, b) && !this.containsLiquid(b)) this.vy = f(0.3); }
    } else {
      // travelInAir
      const bx = Math.floor(this.x), by = Math.floor(this.y - 0.500001), bz = Math.floor(this.z);
      const bf = this.onGround ? this.blockDataAt(bx, by, bz).friction : 1;
      const sp = this.onGround ? (bf > 0.6 ? this.speed * f(f(0.21600002) / (bf * bf * bf)) : this.speed) : f(0.02);
      this.moveRelative(f(sp), this.xxa, this.yya, this.zza);
      this.move(this.vx, this.vy, this.vz);
      let my = this.vy;
      if (w.isLoaded(Math.floor(this.x), Math.floor(this.z))) my -= G; else my = this.y > w.minY ? -0.1 : 0;
      const fr = f(bf * f(0.91));
      this.vx *= fr; this.vy = my * f(0.98); this.vz *= fr;
    }
  }
  private fluidFall(g: number, falling: boolean) { if (falling && Math.abs(this.vy - 0.005) >= 0.003 && Math.abs(this.vy - g / 16) < 0.003) this.vy = -0.003; else this.vy -= g / 16; }
  private containsLiquid(b: Box): boolean {
    const w = this.world;
    for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) if (w.info.fluid[w.getState(x, y, z)] & 3) return true;
    return false;
  }
  /** LivingEntity.getFluidJumpThreshold */
  fluidJumpThreshold(): number { return this.eyeHeight < 0.4 ? 0 : 0.4; }
  private jumpFromGround() {
    const here = this.blockDataAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).jump, jf = here === 1 ? this.blockDataAt(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z)).jump : here;
    const jp = f(f(0.42) * jf); if (jp <= 1.0e-5) return;
    this.vy = Math.max(jp, this.vy);
  }

  // ---------------- damage
  /** LivingEntity.hurtServer: false when nothing happened (dead, invulnerable frames) */
  hurt(type: string, amount: number, fromX?: number, fromZ?: number): boolean {
    if (!this.alive || amount <= 0) return false;
    this.noActionTime = 0;
    let took = true;
    if (this.invulnerableTime > 10) {
      if (amount <= this.lastHurt) return false;
      this.health -= amount - this.lastHurt; this.lastHurt = amount; took = false;
    } else { this.lastHurt = amount; this.invulnerableTime = 20; this.health -= amount; this.hurtDuration = 10; this.hurtTime = 10; }
    this.lastDamageType = type; this.lastDamageStamp = this.world.gameTime();
    if (took) {
      if (fromX !== undefined && fromZ !== undefined) {
        let xd = fromX - this.x, zd = fromZ - this.z;
        while (xd * xd + zd * zd < 1.0e-4) { xd = (Math.random() - Math.random()) * 0.01; zd = (Math.random() - Math.random()) * 0.01; }
        this.knockback(0.4, xd, zd);
      }
    }
    if (this.health <= 0) { this.health = 0; this.playSound(this.def.sounds.death); this.die(); }
    else if (took) this.playSound(this.def.sounds.hurt);
    return true;
  }
  /** LivingEntity.knockback */
  knockback(power: number, xd: number, zd: number) {
    const l = Math.hypot(xd, zd) || 1, kx = (xd / l) * power, kz = (zd / l) * power;
    this.vx = this.vx / 2 - kx; this.vy = this.onGround ? Math.min(0.4, this.vy / 2 + power) : this.vy; this.vz = this.vz / 2 - kz;
  }
  /** the damage of the last 40 ticks (LivingEntity.getLastDamageSource) */
  recentDamage(): string | null { if (this.world.gameTime() - this.lastDamageStamp > 40) this.lastDamageType = null; return this.lastDamageType; }
  /** LivingEntity.die: loot and experience (babies drop nothing) */
  private die() {
    const w = this.world;
    if (!this.baby) {
      for (const s of w.loot('entities/' + this.def.type, this)) w.spawnItem(this.x, this.y, this.z, s);
      if (this.lastDamageType === 'player') w.giveXp(1 + this.rnd.int(3));
    }
  }

  // ---------------- tick
  tick() {
    const w = this.world;
    this.tickCount++;
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.yRotO = this.yRot; this.xRotO = this.xRot; this.yBodyRotO = this.yBodyRot; this.yHeadRotO = this.yHeadRot;
    this.walkSpeedO = this.walkSpeed;
    if (!w.isLoaded(Math.floor(this.x), Math.floor(this.z))) return;
    // Entity.baseTick
    this.updateFluids();
    if (this.inLava) { if (this.hurt('lava', 4)) this.playSound('entity.generic.burn', 0.4, 2 + Math.random() * 0.4); this.fireTicks = Math.max(this.fireTicks, 300); }
    if (this.fireTicks > 0) { if (this.fireTicks % 20 === 0 && !this.inLava) this.hurt('on_fire', 1); this.fireTicks--; }
    if (this.y < w.minY - 64) this.hurt('out_of_world', 4);
    // LivingEntity.baseTick: air, suffocation, timers
    if (this.alive) {
      if (this.eyeInWater) { this.airSupply--; if (this.airSupply <= -20) { this.airSupply = 0; this.hurt('drown', 2); } }
      else if (this.airSupply < 300) this.airSupply = Math.min(this.airSupply + 4, 300);
      const es = w.getState(Math.floor(this.x), Math.floor(this.eyeY), Math.floor(this.z));
      if ((w.info.flags[es] & F.SUFFOCATING) && !noCollision(w, w.blocks, w.info, [this.x - this.width * 0.4, this.eyeY - 5.0e-7, this.z - this.width * 0.4, this.x + this.width * 0.4, this.eyeY + 5.0e-7, this.z + this.width * 0.4])) this.hurt('in_wall', 1);
    }
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.invulnerableTime > 0) this.invulnerableTime--;
    if (this.health <= 0) {
      // tickDeath: the body lies for a second, then goes up in smoke
      if (++this.deathTime >= 20 && !this.removed) {
        this.removed = true;
        for (let i = 0; i < 20; i++) w.particle('poof', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
      }
    }
    // Mob.baseTick: ambient sound
    if (this.alive && this.rnd.int(1000) < this.ambientSoundTime++) { this.ambientSoundTime = -(this.def.ambientInterval ?? 120); this.playSound(this.def.sounds.ambient); }
    this.aiStep();
    // LivingEntity.tick: the body follows the movement (Mob.tickHeadTurn)
    this.bodyCtl.tick();
    while (this.yRot - this.yRotO < -180) this.yRotO -= 360; while (this.yRot - this.yRotO >= 180) this.yRotO += 360;
    while (this.yBodyRot - this.yBodyRotO < -180) this.yBodyRotO -= 360; while (this.yBodyRot - this.yBodyRotO >= 180) this.yBodyRotO += 360;
    while (this.yHeadRot - this.yHeadRotO < -180) this.yHeadRotO -= 360; while (this.yHeadRot - this.yHeadRotO >= 180) this.yHeadRotO += 360;
    // walk animation (LivingEntity.calculateEntityAnimation)
    if (this.alive) { const target = Math.min(Math.hypot(this.x - this.ox, this.z - this.oz) * 4, 1); this.walkSpeed += (target - this.walkSpeed) * 0.4; this.walkPos += this.walkSpeed; }
    else { this.walkSpeed = this.walkSpeedO = 0; }
  }
  /** LivingEntity.aiStep */
  private aiStep() {
    if (this.noJumpDelay > 0) this.noJumpDelay--;
    if (Math.abs(this.vx) < 0.003) this.vx = 0; if (Math.abs(this.vz) < 0.003) this.vz = 0; if (Math.abs(this.vy) < 0.003) this.vy = 0;
    this.xxa *= f(0.98); this.zza *= f(0.98);
    if (!this.alive) { this.jumping = false; this.xxa = 0; this.zza = 0; }
    else this.serverAiStep();
    if (this.jumping) {
      const fh = this.inLava ? this.lavaHeight : this.waterHeight, inW = this.inWater && fh > 0, thr = this.fluidJumpThreshold();
      if (!inW || (this.onGround && !(fh > thr))) {
        if (!this.inLava || (this.onGround && this.lavaHeight <= thr)) {
          if ((this.onGround || (inW && fh <= thr)) && this.noJumpDelay === 0) { this.jumpFromGround(); this.noJumpDelay = 10; }
        } else this.vy += f(0.04);
      } else this.vy += f(0.04);
    } else this.noJumpDelay = 0;
    this.travel();
    // AgeableMob and Animal
    if (this.alive) { if (this.age < 0) { if (++this.age === 0) this.age = this.forcedAge; } else if (this.age > 0) this.age--; }
    if (this.age !== 0) this.inLove = 0;
    if (this.inLove > 0 && --this.inLove % 10 === 0) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
    this.def.aiStep?.(this);
    this.pushEntities();
  }
  /** Mob.serverAiStep */
  private serverAiStep() {
    this.noActionTime++;
    if ((this.tickCount + this.id) % 2 !== 0 && this.tickCount > 1) this.goals.tickRunning(false); else this.goals.tick();
    this.nav.tick();
    this.moveCtl.tick(); this.lookCtl.tick();
    this.jumping = this.jumpNext; this.jumpNext = false;
  }
  /** LivingEntity.pushEntities / Entity.push: overlapping mobs drift apart, and push against the player */
  private pushEntities() {
    const b = this.box(), w = this.world;
    for (const o of w.mobs) {
      if (o === this || o.removed || o.id < this.id) continue;
      const ob = o.box();
      if (!(b[0] < ob[3] && b[3] > ob[0] && b[1] < ob[4] && b[4] > ob[1] && b[2] < ob[5] && b[5] > ob[2])) continue;
      let xa = o.x - this.x, za = o.z - this.z, dd = Math.max(Math.abs(xa), Math.abs(za));
      if (dd < 0.01) continue;
      dd = Math.sqrt(dd); xa /= dd; za /= dd;
      const pow = Math.min(1 / dd, 1); xa *= pow * 0.05; za *= pow * 0.05;
      this.vx -= xa; this.vz -= za; o.vx += xa; o.vz += za;
    }
  }
  /** Animal.mobInteract: food makes an adult fall in love and a baby grow */
  interact(item: string | null): boolean {
    if (this.def.interact?.(this, item)) return true;
    if (!item || !this.world.inTag(item, this.def.food)) return false;
    if (this.age === 0 && this.inLove <= 0) { this.inLove = 600; this.playSound('entity.generic.eat', 1, 1); for (let i = 0; i < 7; i++) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02); return true; }
    if (this.age < 0) { const secs = Math.trunc((-this.age / 20) * 0.1); this.age = Math.min(0, this.age + secs * 20); this.playSound('entity.generic.eat', 1, 1); return true; }
    return false;
  }
  save(): any { return { t: this.def.type, p: [this.x, this.y, this.z], r: this.yRot, h: this.health, a: this.age, d: this.data }; }
}
