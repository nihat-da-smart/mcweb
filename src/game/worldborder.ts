// The world border: WorldBorder with its static and moving extents (WorldBorder.StaticBorderExtent, MovingBorderExtent), one
// for each dimension (ServerLevel.getWorldBorder: the dimension's saved data world_border), and what it takes part in:
// the wall that stops what moves near it (Entity.collectCollidersIgnoringWorldBorder), the hits of what flies into it
// (CollisionGetter.clipIncludingBorder) and the colour of its forcefield (BorderStatus).

/** WorldBorder.MAX_SIZE: 5.999997E7F, as a double */
export const MAX_SIZE = Math.fround(5.999997e7);
/** WorldBorder.MAX_CENTER_COORDINATE */
export const MAX_CENTER = 2.9999984e7;
/** 1.0E-5F, kept off the far sides (WorldBorder.isWithinBounds(AABB), clampVec3ToBound) */
const NUDGE = Math.fround(1.0e-5);
/** far enough to stand for the infinite shape the border's collision is cut from */
const BIG = 1e9;

export type BorderStatus = 'growing' | 'shrinking' | 'stationary';
/** BorderStatus colours: green while it grows, red while it shrinks, blue when it keeps still */
export const STATUS_COLOR: Record<BorderStatus, number> = { growing: 0x40ff80, shrinking: 0xff3030, stationary: 0x20a0ff };

/** WorldBorder.Settings, as the saved data keeps it */
export interface BorderSettings {
  center_x: number; center_z: number; damage_per_block: number; safe_zone: number; warning_blocks: number; warning_time: number;
  size: number; lerp_time: number; lerp_target: number;
}
/** WorldBorder.Settings.DEFAULT */
export const DEFAULT_BORDER: BorderSettings = { center_x: 0, center_z: 0, damage_per_block: 0.2, safe_zone: 5, warning_blocks: 5, warning_time: 300, size: MAX_SIZE, lerp_time: 0, lerp_target: 0 };

/** WorldBorder.MovingBorderExtent: the size goes from one width to another over a number of ticks */
interface Moving { from: number; to: number; lerpBegin: number; lerpEnd: number; duration: number; progress: number; size: number; previousSize: number }

export class WorldBorder {
  centerX = 0; centerZ = 0;
  damagePerBlock = 0.2; safeZone = 5; warningTime = 300; warningBlocks = 5;
  /** MinecraftServer.getAbsoluteMaxWorldSize: the box is never let out further than this */
  absoluteMaxSize = 29999984;
  private size = MAX_SIZE;
  private moving: Moving | null = null;
  // the static extent's box (StaticBorderExtent.updateBox)
  private sMinX = 0; private sMinZ = 0; private sMaxX = 0; private sMaxZ = 0;
  /** something about it changed: it is to be saved */
  dirty = false;

  constructor(s: Partial<BorderSettings> | null = null, gameTime = 0) { this.updateBox(); this.apply({ ...DEFAULT_BORDER, ...(s ?? {}) }, gameTime); }

  /** WorldBorder.applyInitialSettings: the saved settings, a move under way going on from where it was */
  private apply(s: BorderSettings, gameTime: number) {
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    this.setCenter(Math.min(MAX_CENTER, Math.max(-MAX_CENTER, num(s.center_x, 0))), Math.min(MAX_CENTER, Math.max(-MAX_CENTER, num(s.center_z, 0))));
    this.damagePerBlock = num(s.damage_per_block, 0.2); this.safeZone = num(s.safe_zone, 5);
    this.warningBlocks = Math.trunc(num(s.warning_blocks, 5)); this.warningTime = Math.trunc(num(s.warning_time, 300));
    const size = num(s.size, MAX_SIZE), time = Math.trunc(num(s.lerp_time, 0));
    if (time > 0) this.lerpSizeBetween(size, num(s.lerp_target, 0), time, gameTime); else this.setSize(size);
    this.dirty = false;
  }
  /** WorldBorder.Settings(WorldBorder): what is saved */
  save(): BorderSettings {
    return { center_x: this.centerX, center_z: this.centerZ, damage_per_block: this.damagePerBlock, safe_zone: this.safeZone, warning_blocks: this.warningBlocks, warning_time: this.warningTime, size: this.getSize(), lerp_time: this.getLerpTime(), lerp_target: this.getLerpTarget() };
  }

  // ---------------- the extent
  private clampAbs(v: number) { const m = this.absoluteMaxSize; return v < -m ? -m : v > m ? m : v; }
  private updateBox() {
    const h = this.size / 2;
    this.sMinX = this.clampAbs(this.centerX - h); this.sMinZ = this.clampAbs(this.centerZ - h);
    this.sMaxX = this.clampAbs(this.centerX + h); this.sMaxZ = this.clampAbs(this.centerZ + h);
  }
  /** the width part way through the tick (the moving extent's is eased from the last tick's) */
  private width(a: number) { const m = this.moving!; return m.previousSize + a * (m.size - m.previousSize); }
  getMinX(a = 0) { return this.moving ? this.clampAbs(this.centerX - this.width(a) / 2) : this.sMinX; }
  getMaxX(a = 0) { return this.moving ? this.clampAbs(this.centerX + this.width(a) / 2) : this.sMaxX; }
  getMinZ(a = 0) { return this.moving ? this.clampAbs(this.centerZ - this.width(a) / 2) : this.sMinZ; }
  getMaxZ(a = 0) { return this.moving ? this.clampAbs(this.centerZ + this.width(a) / 2) : this.sMaxZ; }
  getSize() { return this.moving ? this.moving.size : this.size; }
  /** the ticks left of the move */
  getLerpTime() { return this.moving ? this.moving.progress : 0; }
  getLerpTarget() { return this.moving ? this.moving.to : this.size; }
  /** blocks a tick */
  getLerpSpeed() { const m = this.moving; return m ? Math.abs(m.from - m.to) / (m.lerpEnd - m.lerpBegin) : 0; }
  getStatus(): BorderStatus { const m = this.moving; return !m ? 'stationary' : m.to < m.from ? 'shrinking' : 'growing'; }
  /** MovingBorderExtent.calculateSize */
  private calc(m: Moving) { const p = (m.duration - m.progress) / m.duration; return p < 1 ? m.from + p * (m.to - m.from) : m.to; }

  setCenter(x: number, z: number) { this.centerX = x; this.centerZ = z; if (!this.moving) this.updateBox(); this.dirty = true; }
  setSize(size: number) { this.moving = null; this.size = size; this.updateBox(); this.dirty = true; }
  lerpSizeBetween(from: number, to: number, ticks: number, gameTime: number) {
    if (from === to) { this.setSize(to); return; }
    const m: Moving = { from, to, duration: ticks, progress: ticks, lerpBegin: gameTime, lerpEnd: gameTime + ticks, size: 0, previousSize: 0 };
    m.size = m.previousSize = this.calc(m);
    this.moving = m; this.dirty = true;
  }
  setAbsoluteMaxSize(n: number) { this.absoluteMaxSize = n; if (!this.moving) this.updateBox(); }
  setDamagePerBlock(v: number) { this.damagePerBlock = v; this.dirty = true; }
  setSafeZone(v: number) { this.safeZone = v; this.dirty = true; }
  setWarningTime(v: number) { this.warningTime = v; this.dirty = true; }
  setWarningBlocks(v: number) { this.warningBlocks = v; this.dirty = true; }
  /** WorldBorder.tick: a move goes on one tick, and stops at its width when its time is up */
  tick() {
    const m = this.moving; if (!m) return;
    m.progress--; m.previousSize = m.size; m.size = this.calc(m); this.dirty = true;
    if (m.progress <= 0) { this.moving = null; this.size = m.to; this.updateBox(); }
  }

  // ---------------- inside and out
  /** isWithinBounds(x, z, margin): a point (or a block's corner) */
  within(x: number, z: number, margin = 0) { return x >= this.getMinX() - margin && x < this.getMaxX() + margin && z >= this.getMinZ() - margin && z < this.getMaxZ() + margin; }
  /** isWithinBounds(AABB): both corners of a box, the far one a little in */
  withinBox(b: ArrayLike<number>) { return this.within(b[0], b[2]) && this.within(b[3] - NUDGE, b[5] - NUDGE); }
  /** isWithinBounds(ChunkPos): the whole chunk */
  withinChunk(cx: number, cz: number) { return this.within(cx * 16, cz * 16) && this.within(cx * 16 + 15, cz * 16 + 15); }
  /** getDistanceToBorder: to the nearest side, less than nothing outside */
  distance(x: number, z: number) { return Math.min(x - this.getMinX(), this.getMaxX() - x, z - this.getMinZ(), this.getMaxZ() - z); }
  /** clampVec3ToBound */
  clamp(x: number, z: number): [number, number] {
    const cx = Math.min(Math.max(x, this.getMinX()), this.getMaxX() - NUDGE), cz = Math.min(Math.max(z, this.getMinZ()), this.getMaxZ() - NUDGE);
    return [cx, cz];
  }
  /** isInsideCloseToBorder: an entity standing at x z, its box (as swept by its move) no further out than its size, near a side */
  insideClose(x: number, z: number, box: ArrayLike<number>) {
    const m = Math.max(Math.abs(box[3] - box[0]), Math.abs(box[5] - box[2]), 1);
    return this.distance(x, z) < m * 2 && this.within(x, z, m);
  }
  /**
   * getCollisionShape: everything but the column inside, cut at the whole blocks around it (as four boxes); `self` is the box of
   * what moves (its middle is where it stands), `region` what its move sweeps
   */
  colliders(self: ArrayLike<number>, region: ArrayLike<number>, out: number[]) {
    if (!this.insideClose((self[0] + self[3]) / 2, (self[2] + self[5]) / 2, region)) return;
    const x0 = Math.floor(this.getMinX()), z0 = Math.floor(this.getMinZ()), x1 = Math.ceil(this.getMaxX()), z1 = Math.ceil(this.getMaxZ());
    out.push(-BIG, -BIG, -BIG, x0, BIG, BIG, x1, -BIG, -BIG, BIG, BIG, BIG, x0, -BIG, -BIG, x1, BIG, z0, x0, -BIG, z1, x1, BIG, BIG);
  }
  /**
   * CollisionGetter.clipIncludingBorder: a line from inside the border that ends outside it stops at the border, the hit
   * pulled back inside (the block hit there is air). Returns where it stops, or null when the border is not in the way
   */
  clipLine(x0: number, z0: number, x1: number, z1: number): [number, number] | null {
    if (!this.within(x0, z0) || this.within(x1, z1)) return null;
    return this.clamp(x1, z1);
  }
}

/** the border of the dimension the game is in, for whatever moves there (set as the world opens) */
export const borderCtx: { wb: WorldBorder | null } = { wb: null };
/** Entity.collectCollidersIgnoringWorldBorder: the border's wall, for a mover inside near it */
export function borderBoxes(self: ArrayLike<number>, region: ArrayLike<number>, out: number[]) { borderCtx.wb?.colliders(self, region, out); }
/** WorldBorder.clampVec3ToBound with the border of the dimension the game is in */
export function clampToBorder(x: number, z: number): [number, number] { return borderCtx.wb ? borderCtx.wb.clamp(x, z) : [x, z]; }
/** a box is inside the border of the dimension the game is in (isWithinBounds(AABB)) */
export function boxWithin(b: ArrayLike<number>) { return borderCtx.wb ? borderCtx.wb.withinBox(b) : true; }
/** the box of something standing at x y z, as wide and high as it is, is inside the border of the dimension the game is in */
export function standsWithin(t: { x: number; y: number; z: number; width: number; height: number }) { const h = t.width / 2; return boxWithin([t.x - h, t.y, t.z - h, t.x + h, t.y + t.height, t.z + h]); }
/** the block at x z is inside the border of the dimension the game is in (or there is none yet) */
export function blockWithin(x: number, z: number) { return borderCtx.wb ? borderCtx.wb.within(x, z) : true; }
