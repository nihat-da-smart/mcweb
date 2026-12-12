// Shulker: a box that clings to a block face, peeks out now and then and opens wide to shoot homing bullets at the player
// (Shulker, ShulkerBullet is in projectiles.ts). It never moves on its own: it teleports when hurt badly or when the block
// it holds on to is gone, and an open one hit by a bullet may split off a new one. Its box grows with the lid, other
// things collide with it and are pushed by the opening lid.
import { Mob, MobDef, MobWorld, HurtSource, wrapDegrees } from './entity';
import { Goal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, PlayerTargetGoal, NearestMobTargetGoal, MOVE, LOOK } from './goals';
import { LookControl, BodyRotationControl } from './nav';
import { collectBoxes, intersectsAny, type Box } from './physics';
import { sinT } from '../../gen/num';

const f = Math.fround, PI_F = f(Math.PI);
/** Direction: down, up, north, south, west, east */
export const DOWN = 0, UP = 1;
export const DX6 = [0, 0, 0, 0, -1, 1], DY6 = [-1, 1, 0, 0, 0, 0], DZ6 = [0, 0, -1, 1, 0, 0], OPP6 = [1, 0, 3, 2, 5, 4];
/** Shulker.getPhysicalPeek: how far the lid is out, from how far the shulker peeks */
export const physicalPeek = (amount: number) => f(0.5 - f(sinT(f(f(0.5 + amount) * PI_F)) * 0.5));
/** Shulker.getProgressDeltaAabb: the cube at the feet grown towards a direction by the larger of two lid positions, cut back by the smaller */
export function progressBox(dir: number, from: number, to: number, x: number, y: number, z: number): Box {
  const mx = Math.max(from, to), mn = Math.min(from, to), b = [-0.5, 0, -0.5, 0.5, 1, 0.5];
  const grow = [DX6[dir] * mx, DY6[dir] * mx, DZ6[dir] * mx], cut = [-DX6[dir] * (1 + mn), -DY6[dir] * (1 + mn), -DZ6[dir] * (1 + mn)];
  for (let a = 0; a < 3; a++) { if (grow[a] < 0) b[a] += grow[a]; else if (grow[a] > 0) b[a + 3] += grow[a]; }
  for (let a = 0; a < 3; a++) { if (cut[a] < 0) b[a] -= cut[a]; else if (cut[a] > 0) b[a + 3] -= cut[a]; }
  return [b[0] + x, b[1] + y, b[2] + z, b[3] + x, b[4] + y, b[5] + z];
}
/** Direction.getRotation applied to a vector (rotationXYZ: Z first, then Y, then X) */
function rotateByDir(d: number, v: number[]): number[] {
  const rx = (a: number, p: number[]) => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
  const rz = (a: number, p: number[]) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]];
  switch (d) {
    case 0: return rx(Math.PI, v);
    case 1: return v.slice();
    case 2: return rx(Math.PI / 2, rz(Math.PI, v));
    case 3: return rx(Math.PI / 2, v);
    case 4: return rx(Math.PI / 2, rz(Math.PI / 2, v));
    default: return rx(Math.PI / 2, rz(-Math.PI / 2, v));
  }
}
/** the forward and right vectors of the plane a shulker looks around in, for each attach face (ShulkerLookControl.getYRotD) */
const LOOK_AXES = [0, 1, 2, 3, 4, 5].map((face) => {
  const up = OPP6[face], fw = rotateByDir(up, [0, 0, 1]), n = [DX6[up], DY6[up], DZ6[up]];
  return { fw, right: [n[1] * fw[2] - n[2] * fw[1], n[2] * fw[0] - n[0] * fw[2], n[0] * fw[1] - n[1] * fw[0]] };
});

/** whether the union of a block's collision boxes covers one whole face (Block.isFaceFull of the collision shape) */
const faceCache = new Map<number, boolean>();
export function collisionFaceFull(w: MobWorld, state: number, dir: number): boolean {
  const sh = w.info.collision[state]; if (sh === 0) return false;
  const key = sh * 6 + dir; let r = faceCache.get(key);
  if (r !== undefined) return r;
  const a = w.info.shapes[sh], axis = dir >> 1 === 0 ? 1 : dir >> 1 === 1 ? 2 : 0, pos = dir === 1 || dir === 3 || dir === 5, u = axis === 0 ? 1 : 0, v = axis === 2 ? 1 : 2;
  const rects: number[][] = [];
  for (let i = 0; i < a.length; i += 6) if (pos ? a[i + 3 + axis] >= 1 - 1e-7 : a[i + axis] <= 1e-7) rects.push([a[i + u], a[i + v], a[i + 3 + u], a[i + 3 + v]]);
  // every cell between the edges of the rectangles is covered
  const us = [...new Set([0, 1, ...rects.flatMap((q) => [q[0], q[2]])])].filter((t) => t >= 0 && t <= 1).sort((p, q) => p - q);
  const vs = [...new Set([0, 1, ...rects.flatMap((q) => [q[1], q[3]])])].filter((t) => t >= 0 && t <= 1).sort((p, q) => p - q);
  r = rects.length > 0;
  for (let i = 0; r && i + 1 < us.length; i++) for (let j = 0; r && j + 1 < vs.length; j++) {
    const cu = (us[i] + us[i + 1]) / 2, cv = (vs[j] + vs[j + 1]) / 2;
    if (!rects.some((q) => q[0] <= cu && cu <= q[2] && q[1] <= cv && cv <= q[3])) r = false;
  }
  faceCache.set(key, r);
  return r;
}

/** what a shulker needs of the world besides the mob hooks */
export interface ShulkerHooks {
  /** the shulkers in the world (their boxes collide with each other) */
  shulkers(): Shulker[];
  /** a ShulkerBullet from a shulker after a target, not starting along the axis it is attached on (0 x, 1 y, 2 z) */
  shoot(s: Shulker, avoidAxis: number): void;
  /** Entity.move(MoverType.SHULKER) on what the lid pushes: the player and the mobs in a box */
  push(box: Box, dx: number, dy: number, dz: number, self: Shulker): void;
  /** level event 2016: portal particles from the old spot to the new one */
  trail(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): void;
  /** the world border holds a block */
  inBorder(x: number, z: number): boolean;
}

/**
 * Shulker.ShulkerDefenseAttackGoal: a shulker on a team goes for the monsters about it (not its teammates), in a box that
 * reaches four blocks out from the face it clings to and its follow range the other ways
 */
class ShulkerDefenseAttackGoal extends NearestMobTargetGoal {
  constructor(private s: Shulker) { super(s, (o) => !!o.def.monster, true, 10, () => !!s.world.inTeam?.(s)); }
  protected area(r: number): number[] { const f = this.s.face; return DX6[f] ? [4, r, r] : DZ6[f] ? [r, r, 4] : [r, 4, r]; }
}
export class Shulker extends Mob {
  peek = 0; peekO = 0;
  /** the old spot of a teleport the renderer slides from, for six ticks */
  oldAttach: number[] | null = null; slide = 0;
  constructor(w: MobWorld, def: MobDef, private h: ShulkerHooks) {
    super(w, def);
    this.lookCtl = new ShulkerLookControl(this); this.bodyCtl = new ShulkerBodyControl(this);
    this.data.face ??= DOWN; this.data.peek ??= 0;
  }
  /** DATA_ATTACH_FACE_ID, DATA_PEEK_ID and DATA_COLOR_ID (16: no colour) */
  get face(): number { return this.data.face ?? DOWN; }
  set face(d: number) { this.data.face = d; }
  get rawPeek(): number { return this.data.peek ?? 0; }
  get color(): string | null { return typeof this.data.color === 'string' ? this.data.color : null; }
  get closed(): boolean { return this.rawPeek === 0; }
  // ---------------- shape
  box(x = this.x, y = this.y, z = this.z): Box { return progressBox(OPP6[this.face], -1, physicalPeek(this.peek), x, y, z); }
  /** getDefaultDimensions: on the floor, it is taller while it peeks */
  get eyeHeight(): number { return (this.face === DOWN && this.peek > 0 ? f(0.5 * (1 + this.peek)) : 0.5) * this.scale; }
  /** AbstractGolem: never despawns */
  despawns(): boolean { return false; }
  maxHeadXRot(): number { return 180; }
  maxHeadYRot(): number { return 180; }
  /** getDeltaMovement is always zero and setDeltaMovement does nothing: no knockback, no travel, no gravity */
  knockback() {}
  protected travel() { this.vx = this.vy = this.vz = 0; }
  /** setPos: always in the middle of a block, on its floor; a new block closes it (and the renderer slides from the old one) */
  setPos(x: number, y: number, z: number) {
    const ox = Math.floor(this.x), oy = Math.floor(this.y), oz = Math.floor(this.z);
    super.setPos(Math.floor(x) + 0.5, Math.floor(y + 0.5), Math.floor(z) + 0.5);
    if (this.tickCount !== 0 && (Math.floor(this.x) !== ox || Math.floor(this.y) !== oy || Math.floor(this.z) !== oz)) {
      this.data.peek = 0;
      if (!this.vehicle) { this.oldAttach = [ox, oy, oz]; this.slide = 6; }
    }
  }
  /** Shulker.finalizeSpawn and recreateFromPacket: it starts out facing south, body and head */
  setRot(_yRot: number) { super.setRot(0); }
  /** a piston shoves it (Entity.move, then setPos) */
  move(dx: number, dy: number, dz: number) { super.move(dx, dy, dz); this.setPos(this.x, this.y, this.z); }
  /** Shulker.getRenderPosition: how far behind the renderer still draws it after a teleport */
  renderOffset(partial: number): number[] | null {
    if (!this.oldAttach || this.slide <= 0) return null;
    let s = (this.slide - partial) / 6; s *= s;
    return [-(Math.floor(this.x) - this.oldAttach[0]) * s, -(Math.floor(this.y) - this.oldAttach[1]) * s, -(Math.floor(this.z) - this.oldAttach[2]) * s];
  }
  peekAt(partial: number): number { return this.peekO + (this.peek - this.peekO) * partial; }
  // ---------------- attachment
  /** a box is clear of blocks and of the other shulkers (Level.noCollision for this one) */
  clear(b: Box): boolean {
    // (the blocks alone: the shulkers are looked at here, without this one)
    const w = this.world, out: number[] = [], hook = w.info.entityBoxes;
    w.info.entityBoxes = null;
    try { collectBoxes(w, w.blocks, w.info, b, out); } finally { w.info.entityBoxes = hook; }
    if (intersectsAny(b, out)) return false;
    for (const o of this.h.shulkers()) { if (o === this || !o.alive) continue; const q = o.box(); if (b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2]) return false; }
    return true;
  }
  /** Shulker.canStayAt: an empty spot, a full face on the block it holds, and room for the open lid */
  canStayAt(x: number, y: number, z: number, face: number): boolean {
    // isPositionBlocked: anything but air (or the moving piston that is carrying it)
    const w = this.world, s = w.getState(x, y, z);
    if (!this.isAir(s) && !(w.blocks.name(s) === 'moving_piston' && x === Math.floor(this.x) && y === Math.floor(this.y) && z === Math.floor(this.z))) return false;
    const ax = x + DX6[face], ay = y + DY6[face], az = z + DZ6[face];
    if (!w.isLoaded(ax, az) || !collisionFaceFull(w, w.getState(ax, ay, az), OPP6[face])) return false;
    const b = progressBox(OPP6[face], -1, 1, x + 0.5, y, z + 0.5);
    return this.clear([b[0] + 1e-6, b[1] + 1e-6, b[2] + 1e-6, b[3] - 1e-6, b[4] - 1e-6, b[5] - 1e-6]);
  }
  private isAir(s: number): boolean { const n = this.world.blocks.name(s); return n === 'air' || n === 'cave_air' || n === 'void_air'; }
  /** Shulker.findAttachableSurface: the first face, in the order of the directions, it can hold on to */
  findAttachableSurface(x: number, y: number, z: number): number { for (let d = 0; d < 6; d++) if (this.canStayAt(x, y, z, d)) return d; return -1; }
  /** Shulker.teleportSomewhere: five tries within eight blocks each way */
  teleportSomewhere(): boolean {
    if (!this.alive) return false;
    const w = this.world, ox = Math.floor(this.x), oy = Math.floor(this.y), oz = Math.floor(this.z);
    for (let attempt = 0; attempt < 5; attempt++) {
      const tx = ox + this.rnd.int(17) - 8, ty = oy + this.rnd.int(17) - 8, tz = oz + this.rnd.int(17) - 8;
      if (!(ty > w.minY) || !this.isAir(w.getState(tx, ty, tz)) || !this.h.inBorder(tx, tz) || !this.clear([tx + 1e-6, ty + 1e-6, tz + 1e-6, tx + 1 - 1e-6, ty + 1 - 1e-6, tz + 1 - 1e-6])) continue;
      const d = this.findAttachableSurface(tx, ty, tz);
      if (d < 0 || w.blockTag(w.getState(tx + DX6[d], ty + DY6[d], tz + DZ6[d]), 'shulker_does_not_teleport_to')) continue;
      // (unRide: off whatever it rode)
      if (this.vehicle) w.dismount?.(this);
      this.face = d;
      this.playSound('entity.shulker.teleport', 1, 1);
      this.setPos(tx + 0.5, ty, tz + 0.5);
      // (GameEvent.TELEPORT at the block it left)
      w.gameEvent?.('teleport', ox + 0.5, oy + 0.5, oz + 0.5, this);
      this.h.trail(ox, oy, oz, tx, ty, tz);
      this.data.peek = 0;
      this.target = null;
      return true;
    }
    return false;
  }
  // ---------------- peeking
  /** Shulker.setRawPeekAmount: twenty points of armour while closed; the sounds of the lid */
  setRawPeek(amount: number) {
    this.playSound(amount === 0 ? 'entity.shulker.close' : 'entity.shulker.open', 1, 1);
    this.gameEvent(amount === 0 ? 'container_close' : 'container_open');
    this.data.peek = amount;
  }
  /** Shulker.COVERED_ARMOR_MODIFIER: twenty more while it is shut */
  protected armorPoints(): number { return this.wornAttribute('armor', this.kindArmor, this.closed ? [{ amount: 20, operation: 'add_value' }] : []); }
  /** updatePeekAmount: five hundredths a tick towards the raw amount */
  private updatePeek(): boolean {
    this.peekO = this.peek;
    const target = f(this.rawPeek * f(0.01));
    if (this.peek === target) return false;
    this.peek = this.peek > target ? Math.min(Math.max(f(this.peek - f(0.05)), target), 1) : Math.min(Math.max(f(this.peek + f(0.05)), 0), target);
    return true;
  }
  /** onPeekAmountChange: what the opening lid runs into is pushed out of the way */
  private onPeekChange() {
    const now = physicalPeek(this.peek), old = physicalPeek(this.peekO), dir = OPP6[this.face], push = f(now - old);
    if (push <= 0) return;
    this.h.push(progressBox(dir, old, now, this.x, this.y, this.z), push * DX6[dir], push * DY6[dir], push * DZ6[dir], this);
  }
  tick() {
    if (this.slide > 0) this.slide--; else this.oldAttach = null;
    super.tick();
    this.vx = this.vy = this.vz = 0;
    if (this.removed) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (!this.vehicle && !this.canStayAt(bx, by, bz, this.face)) {
      // findNewAttachment
      const d = this.findAttachableSurface(bx, by, bz);
      if (d >= 0) this.face = d; else this.teleportSomewhere();
    }
    if (this.updatePeek()) this.onPeekChange();
  }
  // ---------------- damage
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    // a closed shell turns arrows away
    if (this.closed && src?.arrow) return false;
    if (!super.hurt(type, amount, src)) return false;
    if (this.health < this.maxHealth * 0.5 && this.rnd.int(4) === 0) this.teleportSomewhere();
    else if (src?.bullet) this.hitByBullet();
    return true;
  }
  /** Shulker.hitByShulkerBullet: an open one teleports, and leaves a new one behind unless five or more are about */
  private hitByBullet() {
    const x = this.x, y = this.y, z = this.z, b = this.box();
    if (this.closed || !this.teleportSomewhere()) return;
    let count = 0;
    for (const o of this.h.shulkers()) { if (!o.alive) continue; const q = o.box(); if (q[0] < b[3] + 8 && q[3] > b[0] - 8 && q[1] < b[4] + 8 && q[4] > b[1] - 8 && q[2] < b[5] + 8 && q[5] > b[2] - 8) count++; }
    if (Math.random() < (count - 1) / 5) return;
    const baby = this.world.spawn('shulker', x, y, z, false) as Shulker | null;
    if (baby && this.color) baby.data.color = this.color;
  }
  readNbt(nbt: any) {
    if (typeof nbt?.AttachFace === 'number') this.face = nbt.AttachFace;
    if (typeof nbt?.Peek === 'number') this.data.peek = nbt.Peek;
  }
}

/** ShulkerLookControl: turns the head in the plane of the face it holds; never pitches, never held back by the body */
class ShulkerLookControl extends LookControl {
  constructor(private s: Shulker) { super(s); }
  tick() {
    const m = this.s;
    m.xRot = 0;
    const towards = (from: number, to: number, max: number) => from + Math.min(Math.max(wrapDegrees(to - from), -max), max);
    if (this.cooldown > 0) {
      this.cooldown--;
      const ax = LOOK_AXES[m.face], out = [this.wx - m.x, this.wy - m.eyeY, this.wz - m.z];
      const dr = f(ax.right[0] * out[0] + ax.right[1] * out[1] + ax.right[2] * out[2]), df = f(ax.fw[0] * out[0] + ax.fw[1] * out[1] + ax.fw[2] * out[2]);
      if (Math.abs(dr) > 1e-5 || Math.abs(df) > 1e-5) m.yHeadRot = towards(m.yHeadRot, f((Math.atan2(-dr, df) * 180) / Math.PI), this.yMax);
      m.xRot = towards(m.xRot, 0, this.xMax);
    } else m.yHeadRot = towards(m.yHeadRot, m.yBodyRot, 10);
  }
}
/** ShulkerBodyRotationControl: the body never turns */
class ShulkerBodyControl extends BodyRotationControl { tick() {} }

/** ShulkerAttackGoal: opens up and shoots every one to five and a half seconds while its target is within twenty blocks */
class ShulkerAttackGoal extends Goal {
  private time = 0;
  constructor(private s: Shulker, private h: ShulkerHooks) { super(); this.flags = MOVE | LOOK; }
  canUse() { const t = this.s.target; return !!t && t.alive; }
  start() { this.time = 20; this.s.setRawPeek(100); }
  stop() { this.s.setRawPeek(0); }
  everyTick() { return true; }
  tick() {
    const s = this.s, t = s.target;
    this.time--;
    if (!t) return;
    s.lookCtl.setLookAt(t.x, t.eyeY, t.z, 180, 180);
    if (s.distSq(t.x, t.y, t.z) < 400) {
      if (this.time <= 0) {
        this.time = 20 + Math.trunc((s.rnd.int(10) * 20) / 2);
        this.h.shoot(s, [1, 1, 2, 2, 0, 0][s.face]);
        s.playSound('entity.shulker.shoot', 2, (s.rnd.float() - s.rnd.float()) * 0.2 + 1);
      }
    } else s.target = null;
  }
}
/** ShulkerPeekGoal: with nobody to shoot, it now and then opens a little for one to three seconds */
class ShulkerPeekGoal extends Goal {
  private time = 0;
  constructor(private s: Shulker) { super(); }
  canUse() { const s = this.s; return !s.target && s.rnd.int(20) === 0 && s.canStayAt(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z), s.face); }
  canContinue() { return !this.s.target && this.time > 0; }
  start() { this.time = this.delay(20 * (1 + this.s.rnd.int(3))); this.s.setRawPeek(30); }
  stop() { if (!this.s.target) this.s.setRawPeek(0); }
  tick() { this.time--; }
}

export function shulker(h: ShulkerHooks): MobDef {
  return {
    type: 'shulker', speedApart: true, width: 1, height: 1, eye: 0.5, babyWidth: 1, babyHeight: 1, babyEye: 0.5, maxHealth: 30, speed: 0.25, food: '', xp: 5,
    category: 'monster', ageable: false, fallImmune: true, shadow: 0, ambientInterval: 120,
    sounds: { ambient: 'entity.shulker.ambient', hurt: 'entity.shulker.hurt', death: 'entity.shulker.death', step: '' },
    // a closed one sounds different when hit, and keeps quiet
    sound: (m, kind) => kind === 'ambient' ? ((m as Shulker).closed ? undefined : 'entity.shulker.ambient') : kind === 'hurt' ? ((m as Shulker).closed ? 'entity.shulker.hurt_closed' : 'entity.shulker.hurt') : 'entity.shulker.death',
    quiet: true,
    create: (w, d) => new Shulker(w, d, h),
    goals: (m) => {
      const s = m as Shulker;
      m.goals.add(1, new LookAtPlayerGoal(m, 8, 0.02, true)); m.goals.add(4, new ShulkerAttackGoal(s, h)); m.goals.add(7, new ShulkerPeekGoal(s)); m.goals.add(8, new RandomLookAroundGoal(m));
      // (HurtByTargetGoal(Shulker): not one hit by another shulker's bullet)
      m.targets.add(1, new HurtByTargetGoal(m, true, (t) => !(t instanceof Mob && t.def.type === 'shulker'))); m.targets.add(2, new PlayerTargetGoal(m));
      m.targets.add(3, new ShulkerDefenseAttackGoal(s));
    },
  };
}
