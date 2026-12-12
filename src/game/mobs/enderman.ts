// Enderman: neutral until stared at, then screams, comes on fast and teleports about; carries blocks off and puts them
// down elsewhere, hates water and rain, dodges projectiles, leaves bright daylight.
import type { Mod } from '../attributes';
import { Mob, MobDef, MobWorld, Target } from './entity';
import { Goal, MOVE, JUMP, FloatGoal, MeleeAttackGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, NearestMobTargetGoal, ResetUniversalAngerTargetGoal } from './goals';
import { PT } from './path';
import { clearLine, noCollision } from './physics';
import { clampToBorder } from '../worldborder';

export class Enderman extends Mob {
  /** the block it carries (a state id, 0 for none), kept by name in its data */
  get carried(): number { return this.data.carried ? this.world.blocks.id(this.data.carried) : 0; }
  set carried(s: number) { this.data.carried = s ? this.world.blocks.name(s) : undefined; }
  creepy = false; staredAt = false; private lastStareSound = -1e9; targetChangeTime = 0; private lastTarget: Target | null = null;
  /** NeutralMob: angry at the player until this game time */
  angerEnd = 0;
  playerDied() { if (this.angerEnd > this.world.gameTime()) { this.angerEnd = 0; this.target = null; this.lastHurtByMob = null; } }
  constructor(w: MobWorld, def: MobDef) { super(w, def); this.malusOverride.set(PT.WATER, -1); }
  /** Enderman.SPEED_MODIFIER_ATTACKING */
  speedMods(): Mod[] { return this.target ? [{ amount: 0.15, operation: 'add_value' }] : []; }
  /** Enderman.getWalkTargetValue: anywhere will do */
  walkTargetValue(): number { return 0; }
  /** Enderman.isBeingStaredBy: the player looks right at its eyes (the cone narrows with the distance), without a pumpkin on */
  staredBy(): boolean {
    const p = this.world.player;
    if (!p.alive || p.head === 'carved_pumpkin') return false;
    const xr = (p.pitch * Math.PI) / 180, yr = (-p.yaw * Math.PI) / 180, vx = Math.sin(yr) * Math.cos(xr), vy = -Math.sin(xr), vz = Math.cos(yr) * Math.cos(xr);
    let dx = this.x - p.x, dy = this.eyeY - p.eyeY, dz = this.z - p.z; const len = Math.hypot(dx, dy, dz); if (len === 0) return false;
    dx /= len; dy /= len; dz /= len;
    return vx * dx + vy * dy + vz * dz > 1 - 0.025 / len && clearLine(this.world, this.world.info, p.x, p.eyeY, p.z, this.x, this.eyeY, this.z);
  }
  angryAtPlayer(): boolean { return this.angerEnd > this.world.gameTime(); }
  /** Enderman.teleport: a random spot within 32 blocks */
  teleport(): boolean {
    if (!this.alive || this.vehicle) return false;
    return this.teleportTo(this.x + (this.rnd.double() - 0.5) * 64, this.y + (this.rnd.int(64) - 32), this.z + (this.rnd.double() - 0.5) * 64);
  }
  /** Enderman.teleportTowards: about sixteen blocks in the direction of something */
  teleportTowards(t: Target): boolean {
    let dx = this.x - t.x, dy = this.y + this.height * 0.5 - t.eyeY, dz = this.z - t.z; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    return this.teleportTo(this.x + (this.rnd.double() - 0.5) * 8 - dx * 16, this.y + (this.rnd.int(16) - 8) - dy * 16, this.z + (this.rnd.double() - 0.5) * 8 - dz * 16);
  }
  /** LivingEntity.randomTeleport: down to the ground, where it fits and is dry, then the particles and sounds */
  teleportTo(x: number, y: number, z: number): boolean {
    // (held inside the world border: WorldBorder.clampVec3ToBound)
    [x, z] = clampToBorder(x, z);
    const w = this.world, info = w.info, bx = Math.floor(x), bz = Math.floor(z);
    if (!w.isLoaded(bx, bz)) return false;
    let by = Math.floor(y), found = false;
    while (by > w.minY) {
      const s = w.getState(bx, by - 1, bz);
      if (info.flags[s] & 8 /* SOLID: blocks motion */) { found = true; break; }
      by--;
    }
    if (!found) return false;
    // Enderman.canRandomlyTeleportTo: no water underfoot; the tag enderman_does_not_teleport_to is left to the solid check
    if ((info.fluid[w.getState(bx, by - 1, bz)] & 3) === 1) return false;
    const ox = this.x, oy = this.y, oz = this.z, nx = x, ny = by, nz = z, hw = this.width / 2, box = [nx - hw, ny, nz - hw, nx + hw, ny + this.height, nz + hw];
    if (!noCollision(w, w.blocks, info, box)) return false;
    for (let xx = Math.floor(box[0]); xx <= Math.floor(box[3]); xx++) for (let yy = Math.floor(box[1]); yy <= Math.floor(box[4]); yy++) for (let zz = Math.floor(box[2]); zz <= Math.floor(box[5]); zz++) if (info.fluid[w.getState(xx, yy, zz)] & 3) return false;
    this.x = nx; this.y = ny; this.z = nz; this.ox = nx; this.oy = ny; this.oz = nz; this.vx = this.vy = this.vz = 0; this.nav.stop();
    // level event 2018: a trail of portal particles between the two places
    for (let i = 0; i < 128; i++) {
      const t = i / 127, px = ox + (nx - ox) * t + (this.rnd.double() - 0.5) * this.width * 2, py = oy + (ny - oy) * t + this.rnd.double() * this.height, pz = oz + (nz - oz) * t + (this.rnd.double() - 0.5) * this.width * 2;
      w.particle('portal', px, py, pz, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2);
    }
    w.sound('entity.enderman.teleport', ox, oy, oz, 1, 1); this.playSound('entity.enderman.teleport', 1, 1);
    // GameEvent.TELEPORT where it was
    w.gameEvent?.('teleport', ox, oy, oz, this);
    return true;
  }
  hurt(type: string, amount: number, src: import('./entity').HurtSource | null = null): boolean {
    if (!this.alive) return false;
    // projectiles never land: it teleports away (up to 64 tries)
    if (type === 'arrow' || type === 'trident' || type === 'thrown') { if (!this.vehicle) for (let i = 0; i < 64 && !this.teleport(); i++); return false; }
    const r = super.hurt(type, amount, src);
    if (!(src?.by) && this.rnd.int(10) !== 0) this.teleport();
    if (src?.by?.isPlayer) this.angerEnd = this.world.gameTime() + 20 * (20 + this.rnd.int(20));
    return r;
  }
  tick() {
    super.tick();
    // Enderman.setTarget: the scream face and the extra speed come and go with a target
    if (this.target !== this.lastTarget) {
      this.lastTarget = this.target;
      if (this.target) { this.targetChangeTime = this.tickCount; this.creepy = true; if (this.staredAt) this.playStare(); }
      else { this.targetChangeTime = 0; this.creepy = false; this.staredAt = false; }
    }
  }
  playStare() { if (this.tickCount >= this.lastStareSound + 400) { this.lastStareSound = this.tickCount; this.world.sound('entity.enderman.stare', this.x, this.eyeY, this.z, 2.5, 1); } }
  protected aiStep() {
    const w = this.world;
    for (let i = 0; i < 2; i++) w.particle('portal', this.x + (2 * this.rnd.double() - 1) * this.width * 0.5, this.y + this.height * this.rnd.double() - 0.25, this.z + (2 * this.rnd.double() - 1) * this.width * 0.5, (this.rnd.double() - 0.5) * 2, -this.rnd.double(), (this.rnd.double() - 0.5) * 2);
    this.jumping = false;
    // LivingEntity.aiStep: water and rain hurt it
    if (this.alive && (this.inWater || w.inRain(this.x, this.y, this.z, this.y + this.height))) this.hurt('drown', 1);
    // Enderman.customServerAiStep: in bright daylight under the open sky it gives up and goes
    if (this.alive && w.brightOutside() && this.tickCount >= this.targetChangeTime + 600) {
      const br = this.lightMagic();
      if (br > 0.5 && w.canSeeSky(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)) && this.rnd.float() * 30 < (br - 0.4) * 2) { this.target = null; this.teleport(); }
    }
    super.aiStep();
  }
  protected die() {
    super.die();
    // Enderman.dropCustomDeathLoot: the carried block, as an axe would break it
    if (this.carried && this.dropsLoot()) { const name = this.world.blocks.name(this.carried); this.world.spawnItem(this.x, this.y, this.z, { id: name, count: 1 }); this.carried = 0; }
  }
  despawns(): boolean { return super.despawns() && !this.carried; }
}

/** EndermanFreezeWhenLookedAt: stands still while the player it is after looks at it */
class FreezeWhenLookedAt extends Goal {
  constructor(private m: Enderman) { super(); this.flags = JUMP | MOVE; }
  canUse() { const m = this.m, t = m.target; return !!t && t.isPlayer && m.distSq(t.x, t.y, t.z) <= 256 && m.staredBy(); }
  start() { this.m.nav.stop(); }
  tick() { const t = this.m.target; if (t) this.m.lookCtl.setLookAt(t.x, t.eyeY, t.z); }
}
/** EndermanLookForPlayerGoal: a player who stares (or angered it) becomes the target after a moment; then it teleports close or away */
class LookForPlayer extends Goal {
  private pending = false; private aggro = 0; private teleportTime = 0; private unseen = 0;
  constructor(private m: Enderman) { super(); this.flags = 8; }
  private inducing(): boolean { const m = this.m; return m.staredBy() || m.angryAtPlayer(); }
  private inRange(): boolean { const m = this.m, p = m.world.player; return p.alive && !p.creative && m.distSq(p.x, p.y, p.z) <= m.followRange * m.followRange; }
  canUse() { this.pending = this.inRange() && this.inducing(); return this.pending; }
  start() { this.aggro = 3; this.teleportTime = 0; this.m.staredAt = true; }
  stop() { this.pending = false; this.m.target = null; }
  canContinue() {
    const m = this.m;
    if (this.pending) { if (!this.inducing()) return false; m.lookAt(m.world.player, 10, 10); return true; }
    const t = m.target; return !!t && t.alive && !t.creative && m.distSq(t.x, t.y, t.z) <= m.followRange * m.followRange && this.unseen < 300;
  }
  tick() {
    const m = this.m, p = m.world.player;
    if (this.pending) { if (--this.aggro <= 0) { this.pending = false; m.target = p; } return; }
    const t = m.target; if (!t) return;
    if (m.canSee(t.x, t.eyeY, t.z)) this.unseen = 0; else this.unseen++;
    if (m.staredBy()) { if (m.distSq(t.x, t.y, t.z) < 16) m.teleport(); this.teleportTime = 0; }
    else if (m.distSq(t.x, t.y, t.z) > 256 && this.teleportTime++ >= 15 && m.teleportTowards(t)) this.teleportTime = 0;
  }
}
/** EndermanTakeBlockGoal: now and then it lifts a block it can reach (the enderman_holdable tag) */
class TakeBlock extends Goal {
  constructor(private m: Enderman, private holdable: Set<string>, private take: (x: number, y: number, z: number, by: Mob) => void) { super(); }
  canUse() { return !this.m.carried && this.m.world.mobGriefing() && this.m.rnd.int(10) === 0; }
  tick() {
    const m = this.m, w = m.world, x = Math.floor(m.x - 2 + m.rnd.double() * 4), y = Math.floor(m.y + m.rnd.double() * 3), z = Math.floor(m.z - 2 + m.rnd.double() * 4);
    const s = w.getState(x, y, z), name = w.blocks.name(s);
    if (!this.holdable.has(name)) return;
    // reachable: the outline clip from the middle of its own block at that height ends at the block
    if (!w.clipReaches(Math.floor(m.x) + 0.5, y + 0.5, Math.floor(m.z) + 0.5, x, y, z)) return;
    this.take(x, y, z, m); m.carried = w.blocks.id(name);
  }
}
/** EndermanLeaveBlockGoal: and sets it down again somewhere around its feet */
class LeaveBlock extends Goal {
  constructor(private m: Enderman, private place: (x: number, y: number, z: number, state: number, by: Mob) => boolean) { super(); }
  canUse() { return !!this.m.carried && this.m.world.mobGriefing() && this.m.rnd.int(1000) === 0; }
  tick() {
    const m = this.m, w = m.world, info = w.info, x = Math.floor(m.x - 1 + m.rnd.double() * 2), y = Math.floor(m.y + m.rnd.double() * 2), z = Math.floor(m.z - 1 + m.rnd.double() * 2);
    const here = w.getState(x, y, z), below = w.getState(x, y - 1, z);
    if (!(here === 0 || (info.flags[here] & 1)) || below === 0 || (info.flags[below] & 1) || w.blocks.name(below) === 'bedrock' || !(info.flags[below] & 8192)) return;
    for (const o of w.mobs) { if (o !== m && o.alive) { const b = o.box(); if (b[0] < x + 1 && b[3] > x && b[1] < y + 1 && b[4] > y && b[2] < z + 1 && b[5] > z) return; } }
    if (this.place(x, y, z, m.carried, m)) m.carried = 0;
  }
}

export interface EndermanHooks { take(x: number, y: number, z: number, by: Mob): void; place(x: number, y: number, z: number, state: number, by: Mob): boolean; holdable: Set<string>; }
export function enderman(h: EndermanHooks): MobDef {
  return {
    type: 'enderman', width: 0.6, height: 2.9, eye: 2.55, babyWidth: 0.6, babyHeight: 2.9, babyEye: 2.55, maxHealth: 40, speed: 0.3, stepHeight: 1, monster: true, attackDamage: 7, followRange: 64,
    xp: 5, ambientInterval: 80, shadow: 0.5, food: '', create: (w, d) => new Enderman(w, d),
    sounds: { ambient: 'entity.enderman.ambient', hurt: 'entity.enderman.hurt', death: 'entity.enderman.death', step: '' },
    sound: (m, kind) => (kind === 'ambient' && (m as Enderman).creepy ? 'entity.enderman.scream' : `entity.enderman.${kind}`),
    goals: (m) => {
      const e = m as Enderman;
      m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new FreezeWhenLookedAt(e)); m.goals.add(2, new MeleeAttackGoal(m, 1, false));
      m.goals.add(7, new WaterAvoidingRandomStrollGoal(m, 1, 0)); m.goals.add(8, new LookAtPlayerGoal(m, 8)); m.goals.add(8, new RandomLookAroundGoal(m));
      m.goals.add(10, new LeaveBlock(e, h.place)); m.goals.add(11, new TakeBlock(e, h.holdable, h.take));
      m.targets.add(1, new LookForPlayer(e)); m.targets.add(2, new HurtByTargetGoal(m));
      // (NeutralMob.forgetCurrentTargetAndRefreshUniversalAnger)
      m.targets.add(4, new ResetUniversalAngerTargetGoal(m, false, (o) => { const x = o as Enderman; x.angerEnd = 0; x.target = null; x.lastHurtByMob = null; x.angerEnd = x.world.gameTime() + 20 * (20 + x.rnd.int(20)); }, () => false));
      // NearestAttackableTargetGoal for endermites (they have to be seen)
      m.targets.add(3, new NearestMobTargetGoal(m, (o) => o.def.type === 'endermite', true));
    },
  };
}
