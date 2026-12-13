// Falls, as Entity.applyEffectsFromBlocks counts them (26.4): the moves of a tick stepped through the blocks the way
// Entity.checkInsideBlocks goes, for the blocks that end a fall (fall_damage_resetting) and for water touched on the way.
/** VoxelShape.clip of the whole block at (x, y, z) along the segment: the point just past the start inside, or a face crossed */
export function clipsBlock(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, x: number, y: number, z: number): boolean {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz;
  if (dx * dx + dy * dy + dz * dz < 1.0e-7) return false;
  const px = fx + dx * 0.001, py = fy + dy * 0.001, pz = fz + dz * 0.001;
  if (px >= x && px < x + 1 && py >= y && py < y + 1 && pz >= z && pz < z + 1) return true;
  return segmentHitsBox(fx, fy, fz, tx, ty, tz, x, y, z, x + 1, y + 1, z + 1);
}
/** AABB.clip: the segment meets the box (a face is crossed within the segment) */
function segmentHitsBox(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz;
  let t = 1;
  const face = (d: number, from: number, plane: number, a: number, da: number, a0: number, a1: number, b: number, db: number, b0: number, b1: number) => {
    const s = (plane - from) / d;
    if (s <= 0 || s >= t) return;
    const pa = a + s * da, pb = b + s * db;
    if (a0 - 1.0e-7 < pa && pa < a1 + 1.0e-7 && b0 - 1.0e-7 < pb && pb < b1 + 1.0e-7) t = s;
  };
  if (dx > 1.0e-7) face(dx, fx, x0, fy, dy, y0, y1, fz, dz, z0, z1); else if (dx < -1.0e-7) face(dx, fx, x1, fy, dy, y0, y1, fz, dz, z0, z1);
  if (dy > 1.0e-7) face(dy, fy, y0, fx, dx, x0, x1, fz, dz, z0, z1); else if (dy < -1.0e-7) face(dy, fy, y1, fx, dx, x0, x1, fz, dz, z0, z1);
  if (dz > 1.0e-7) face(dz, fz, z0, fx, dx, x0, x1, fy, dy, y0, y1); else if (dz < -1.0e-7) face(dz, fz, z1, fx, dx, x0, x1, fy, dy, y0, y1);
  return t < 1;
}
/**
 * AABB.collidedAlongVector: the box `b` moved along (vx, vy, vz) meets the box (x0..x1): the box grown by half of `b`
 * (less a hair) holds either end of the centre's path, or the path crosses it
 */
export function sweptHits(b: number[], vx: number, vy: number, vz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const hx = (b[3] - b[0]) * 0.5 - 1.0e-7, hy = (b[4] - b[1]) * 0.5 - 1.0e-7, hz = (b[5] - b[2]) * 0.5 - 1.0e-7;
  const ax0 = x0 - hx, ay0 = y0 - hy, az0 = z0 - hz, ax1 = x1 + hx, ay1 = y1 + hy, az1 = z1 + hz;
  const cx = (b[0] + b[3]) * 0.5, cy = (b[1] + b[4]) * 0.5, cz = (b[2] + b[5]) * 0.5, ex = cx + vx, ey = cy + vy, ez = cz + vz;
  const inside = (px: number, py: number, pz: number) => px >= ax0 && px < ax1 && py >= ay0 && py < ay1 && pz >= az0 && pz < az1;
  if (inside(ex, ey, ez) || inside(cx, cy, cz)) return true;
  return segmentHitsBox(cx, cy, cz, ex, ey, ez, ax0, ay0, az0, ax1, ay1, az1);
}

/**
 * Entity.checkInsideBlocks over the moves of a tick (nine numbers a move: from, to and the movement asked for, NaN when the
 * move has no axis order): each move goes an axis at a time (Direction.axisStepOrder: Y first, the smaller of X and Z last);
 * a block of fall_damage_resetting the feet pass through ends the fall (the whole block counts: the default
 * getEntityInsideCollisionShape); water the box touches on the way is reported (collidedWithFluid, the box swept along the
 * step). Returns the tick's change of height and whether water was touched
 */
export function movesTouch(moves: number[], box: (x: number, y: number, z: number) => number[], get: (x: number, y: number, z: number) => number, fluid: ArrayLike<number>,
  waterHeight: (x: number, y: number, z: number) => number, resetting: (s: number) => boolean, reset: () => void, resetAny?: (s: number) => boolean): { dy: number; water: boolean } {
  let water = false, dy = 0;
  const step = (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number) => {
    const a = box(fx, fy, fz), b = box(tx, ty, tz), d = Math.fround(1.0e-5);
    const x0 = Math.floor(Math.min(a[0], b[0]) + d), y0 = Math.floor(Math.min(a[1], b[1]) + d), z0 = Math.floor(Math.min(a[2], b[2]) + d);
    const x1 = Math.floor(Math.max(a[3], b[3]) - d), y1 = Math.floor(Math.max(a[4], b[4]) - d), z1 = Math.floor(Math.max(a[5], b[5]) - d);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const s = get(x, y, z); if (s === 0) continue;
      // (`resetAny`: blocks that end a fall wherever the box meets them, ServerPlayer.isFallDamageResettingPortal)
      if ((resetAny && resetAny(s)) || (resetting(s) && clipsBlock(fx, fy, fz, tx, ty, tz, x, y, z))) reset();
      if (!water && (fluid[s] & 3) === 1) { const h = waterHeight(x, y, z); if (h > 0 && sweptHits(a, tx - fx, ty - fy, tz - fz, x, y, z, x + 1, y + h, z + 1)) water = true; }
    }
  };
  for (let i = 0; i < moves.length; i += 9) {
    const fx = moves[i], fy = moves[i + 1], fz = moves[i + 2], tx = moves[i + 3], ty = moves[i + 4], tz = moves[i + 5], wx = moves[i + 6], wz = moves[i + 8];
    dy += ty - fy;
    if (wx === wx && (fx !== tx || fy !== ty || fz !== tz)) {
      let px = fx, py = fy, pz = fz;
      for (const ax of Math.abs(wx) < Math.abs(wz) ? [1, 2, 0] : [1, 0, 2]) {
        const nx = ax === 0 ? tx : px, ny = ax === 1 ? ty : py, nz = ax === 2 ? tz : pz;
        if (nx !== px || ny !== py || nz !== pz) step(px, py, pz, nx, ny, nz);
        px = nx; py = ny; pz = nz;
      }
    } else step(fx, fy, fz, tx, ty, tz);
  }
  return { dy, water };
}
/** Entity.addMovementThisTick: a move recorded (a hundred at the most: the first two then become one) */
export function recordMove(m: number[], fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, wx: number, wy: number, wz: number) {
  if (m.length >= 900) { const a = m.splice(0, 18); m.unshift(a[0], a[1], a[2], a[12], a[13], a[14], NaN, NaN, NaN); }
  m.push(fx, fy, fz, tx, ty, tz, wx, wy, wz);
}
/**
 * Entity.applyEffectsFromBlocks: the moves it goes over (with none recorded the whole change of position since the start of
 * the tick; a last move that stopped short of where the entity is now is joined up)
 */
export function finalMoves(m: number[], ox: number, oy: number, oz: number, x: number, y: number, z: number): number[] {
  if (!m.length) return [ox, oy, oz, x, y, z, NaN, NaN, NaN];
  const n = m.length, lx = m[n - 6], ly = m[n - 5], lz = m[n - 4];
  if ((lx - x) ** 2 + (ly - y) ** 2 + (lz - z) ** 2 > 9.9999994e-11) m.push(lx, ly, lz, x, y, z, NaN, NaN, NaN);
  return m;
}
