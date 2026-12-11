// Box against block collision for entities: Entity.collide with stepping (Entity.collideWithShapes, Shapes.collide).
// The same algorithm the player uses (src/engine/player.ts), for any box size and step height.
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';
import { borderBoxes } from '../worldborder';

export type Box = number[];
export interface BlockReader { getState(x: number, y: number, z: number): number; }
const EPS = 1.0e-7, f = Math.fround;

/**
 * collision boxes of the blocks around a region (expanded by one block), as x0 y0 z0 x1 y1 z1 runs. `lavaFeet`: the feet of an
 * entity that stands on lava (LiquidBlock.getCollisionShape with EntityCollisionContext.canStandOnFluid): the top of a lava
 * source with no lava above it is solid half a block up, for whatever stands above that
 */
/**
 * PowderSnowBlock.getCollisionShape for the mob that is moving (set around its collide): a mob that has fallen far enough
 * lands on the snow, the mobs that walk on it stand on top, everything else sinks in
 */
export const snowCtx = { on: false, id: -1, fall: 0, walk: false, y: 0 };
/** the mob whose move collects the boxes (null: something else), and where its feet are */
export const moverCtx: { mob: unknown; y: number } = { mob: null, y: 0 };
export function collectBoxes(level: BlockReader, blocks: Blocks, info: StateInfo, b: Box, out: number[], lavaFeet = NaN) {
  out.length = 0;
  const x0 = Math.floor(b[0] - EPS) - 1, x1 = Math.floor(b[3] + EPS) + 1, y0 = Math.floor(b[1] - EPS) - 1, y1 = Math.floor(b[4] + EPS) + 1, z0 = Math.floor(b[2] - EPS) - 1, z1 = Math.floor(b[5] + EPS) + 1;
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
    const s = level.getState(x, y, z); if (s === 0) continue;
    const sh = info.collision[s];
    if (sh === 0) {
      if (lavaFeet === lavaFeet && (info.fluid[s] & 7) === 6 && lavaFeet > y + 0.5 - 1.0e-5 && (info.fluid[level.getState(x, y + 1, z)] & 3) !== 2) out.push(x, y, z, x + 1, y + 0.5, z + 1);
      else if (info.moving[s] && info.movingBoxes) info.movingBoxes(x, y, z, out, info.noClip);
      else if (snowCtx.on && s === snowCtx.id) {
        if (snowCtx.fall > 2.5) out.push(x, y, z, x + 1, y + 0.8999999761581421, z + 1);
        else if (snowCtx.walk && snowCtx.y > y + 1 - 9.999999747378752e-6) out.push(x, y, z, x + 1, y + 1, z + 1);
      }
      continue;
    }
    const a = info.shapes[sh];
    let ox = 0, oz = 0;
    if (info.flags[s] & F.OFFSET) { const o = info.offset(blocks.name(s), x, z); ox = o[0]; oz = o[2]; }
    for (let i = 0; i < a.length; i += 6) out.push(x + a[i] + ox, y + a[i + 1], z + a[i + 2] + oz, x + a[i + 3] + ox, y + a[i + 4], z + a[i + 5] + oz);
  }
  // Level.getEntityCollisions: shulkers are solid (the mob that moves, if one does, is told: Entity.canCollideWith)
  info.entityBoxes?.(b, out, moverCtx.mob, moverCtx.y);
}
export function intersectsAny(b: Box, boxes: number[]): boolean {
  for (let i = 0; i < boxes.length; i += 6) if (b[0] < boxes[i + 3] && b[3] > boxes[i] && b[1] < boxes[i + 4] && b[4] > boxes[i + 1] && b[2] < boxes[i + 5] && b[5] > boxes[i + 2]) return true;
  return false;
}
/**
 * BlockCollisions and EntityGetter.getEntityCollisions only give the shapes that meet the box swept along the movement; with
 * none of them Entity.collideWithShapes leaves the movement whole (Shapes.collide would cut a tiny one to nothing)
 */
export function meetsSweep(b: Box, mx: number, my: number, mz: number, boxes: number[]): boolean {
  const x0 = Math.min(b[0], b[0] + mx), y0 = Math.min(b[1], b[1] + my), z0 = Math.min(b[2], b[2] + mz), x1 = Math.max(b[3], b[3] + mx), y1 = Math.max(b[4], b[4] + my), z1 = Math.max(b[5], b[5] + mz);
  for (let i = 0; i < boxes.length; i += 6) if (x0 < boxes[i + 3] && x1 > boxes[i] && y0 < boxes[i + 4] && y1 > boxes[i + 1] && z0 < boxes[i + 5] && z1 > boxes[i + 2]) return true;
  return false;
}
function axisCollide(axis: number, b: Box, boxes: number[], d: number): number {
  if (Math.abs(d) < EPS) return 0;
  const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
  for (let i = 0; i < boxes.length; i += 6) {
    if (b[3 + a1] - EPS > boxes[i + a1] && b[a1] + EPS < boxes[i + 3 + a1] && b[3 + a2] - EPS > boxes[i + a2] && b[a2] + EPS < boxes[i + 3 + a2]) {
      if (d > 0) { const nd = boxes[i + axis] - b[3 + axis]; if (nd >= -EPS) d = Math.min(d, nd); }
      else { const nd = boxes[i + 3 + axis] - b[axis]; if (nd <= EPS) d = Math.max(d, nd); }
    }
  }
  return Math.abs(d) < EPS ? 0 : d;
}
export function collideWithShapes(mx: number, my: number, mz: number, b: Box, boxes: number[]): [number, number, number] {
  if (!boxes.length || !meetsSweep(b, mx, my, mz, boxes)) return [mx, my, mz];
  const bb = [b[0], b[1], b[2], b[3], b[4], b[5]], res: [number, number, number] = [0, 0, 0], mv = [mx, my, mz];
  const order = Math.abs(mx) < Math.abs(mz) ? [1, 2, 0] : [1, 0, 2];
  for (const ax of order) {
    if (mv[ax] === 0) continue;
    const d = axisCollide(ax, bb, boxes, mv[ax]);
    res[ax] = d; bb[ax] += d; bb[ax + 3] += d;
  }
  return res;
}
const sweep = (b: Box, dx: number, dy: number, dz: number): Box => [Math.min(b[0], b[0] + dx), Math.min(b[1], b[1] + dy), Math.min(b[2], b[2] + dz), Math.max(b[3], b[3] + dx), Math.max(b[4], b[4] + dy), Math.max(b[5], b[5] + dz)];
const scratch: number[] = [];
/** Entity.collide: the allowed part of a movement, stepping up onto ledges no higher than `step` when on the ground */
export function collide(level: BlockReader, blocks: Blocks, info: StateInfo, aabb: Box, mx: number, my: number, mz: number, onGround: boolean, step: number, lavaFeet = NaN): [number, number, number] {
  let res: [number, number, number] = [mx, my, mz];
  // (Entity.collectCollidersIgnoringWorldBorder: the world border's wall too, when it is near)
  if (mx * mx + my * my + mz * mz !== 0) { const region = sweep(aabb, mx, my, mz); collectBoxes(level, blocks, info, region, scratch, lavaFeet); borderBoxes(aabb, region, scratch); res = collideWithShapes(mx, my, mz, aabb, scratch); }
  const xc = mx !== res[0], yc = my !== res[1], zc = mz !== res[2], groundAfter = yc && my < 0;
  if (step > 0 && (groundAfter || onGround) && (xc || zc)) {
    const g: Box = groundAfter ? [aabb[0], aabb[1] + res[1], aabb[2], aabb[3], aabb[4] + res[1], aabb[5]] : aabb;
    let sb = sweep(g, mx, step, mz);
    if (!groundAfter) sb = sweep(sb, 0, -f(1.0e-5), 0);
    collectBoxes(level, blocks, info, sb, scratch, lavaFeet); borderBoxes(aabb, sb, scratch);
    const boxes = scratch.slice();
    // candidate step heights: the collider edges above the box bottom, lowest first
    const skip = f(res[1]), cands = new Set<number>();
    for (let i = 0; i < boxes.length; i += 6) {
      if (!(sb[0] < boxes[i + 3] && sb[3] > boxes[i] && sb[1] < boxes[i + 4] && sb[4] > boxes[i + 1] && sb[2] < boxes[i + 5] && sb[5] > boxes[i + 2])) continue;
      for (const cy of [boxes[i + 1], boxes[i + 4]]) { const rel = f(cy - g[1]); if (rel < 0 || rel === skip || rel > step) continue; cands.add(rel); }
    }
    for (const h of [...cands].sort((a, b) => a - b)) {
      const s2 = collideWithShapes(mx, h, mz, g, boxes);
      if (s2[0] * s2[0] + s2[2] * s2[2] > res[0] * res[0] + res[2] * res[2]) { const dist = aabb[1] - g[1]; return [s2[0], s2[1] - dist, s2[2]]; }
    }
  }
  return res;
}
/** CollisionGetter.noCollision for blocks: nothing solid intersects the box */
export function noCollision(level: BlockReader, blocks: Blocks, info: StateInfo, b: Box): boolean {
  collectBoxes(level, blocks, info, b, scratch);
  return !intersectsAny(b, scratch);
}
/**
 * BlockGetter.clip with collision shapes: true when nothing solid lies between two points
 * (a walk through the grid cells of the segment, testing the boxes of each).
 */
export function clearLine(level: BlockReader, info: StateInfo, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, shapes: Uint16Array = info.collision): boolean {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  let x = Math.floor(x0), y = Math.floor(y0), z = Math.floor(z0);
  const ex = Math.floor(x1), ey = Math.floor(y1), ez = Math.floor(z1);
  const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
  const tdx = sx === 0 ? Infinity : sx / dx, tdy = sy === 0 ? Infinity : sy / dy, tdz = sz === 0 ? Infinity : sz / dz;
  let tx = sx === 0 ? Infinity : tdx * (sx > 0 ? 1 - (x0 - x) : x0 - x), ty = sy === 0 ? Infinity : tdy * (sy > 0 ? 1 - (y0 - y) : y0 - y), tz = sz === 0 ? Infinity : tdz * (sz > 0 ? 1 - (z0 - z) : z0 - z);
  for (let guard = 0; guard < 512; guard++) {
    const s = level.getState(x, y, z), sh = shapes[s];
    if (sh !== 0) {
      const a = info.shapes[sh];
      for (let i = 0; i < a.length; i += 6) if (segmentHitsBox(x0, y0, z0, dx, dy, dz, x + a[i], y + a[i + 1], z + a[i + 2], x + a[i + 3], y + a[i + 4], z + a[i + 5])) return false;
    }
    if (x === ex && y === ey && z === ez) return true;
    if (tx <= ty && tx <= tz) { if (tx > 1) return true; x += sx; tx += tdx; }
    else if (ty <= tz) { if (ty > 1) return true; y += sy; ty += tdy; }
    else { if (tz > 1) return true; z += sz; tz += tdz; }
  }
  return true;
}
function segmentHitsBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  let t0 = 0, t1 = 1;
  const o = [ox, oy, oz], d = [dx, dy, dz], lo = [x0, y0, z0], hi = [x1, y1, z1];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1.0e-12) { if (o[a] < lo[a] || o[a] > hi[a]) return false; continue; }
    let ta = (lo[a] - o[a]) / d[a], tb = (hi[a] - o[a]) / d[a];
    if (ta > tb) { const t = ta; ta = tb; tb = t; }
    if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  return true;
}

/** where a segment enters a box: the fraction of the way along it, or -1 (a segment that starts inside does not enter) */
export function clipBox(x0: number, y0: number, z0: number, dx: number, dy: number, dz: number, b: ArrayLike<number>, ox = 0, oy = 0, oz = 0, face: number[] | null = null): number {
  let t0 = -Infinity, t1 = 1, f = -1;
  const o = [x0, y0, z0], d = [dx, dy, dz], lo = [b[0] + ox, b[1] + oy, b[2] + oz], hi = [b[3] + ox, b[4] + oy, b[5] + oz];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1.0e-12) { if (o[a] < lo[a] || o[a] > hi[a]) return -1; continue; }
    let ta = (lo[a] - o[a]) / d[a], tb = (hi[a] - o[a]) / d[a], fc = a === 0 ? 4 : a === 1 ? 0 : 2;
    if (ta > tb) { const t = ta; ta = tb; tb = t; fc++; }
    if (ta > t0) { t0 = ta; f = fc; }
    if (tb < t1) t1 = tb;
    if (t0 > t1) return -1;
  }
  if (t0 < 0 || f < 0) return -1;
  if (face) face[0] = f;
  return t0;
}
export interface LineHit { /** the fraction of the segment at the hit, the point, the block and its state, and the face that was entered */ t: number; x: number; y: number; z: number; bx: number; by: number; bz: number; state: number; face: number; }
/**
 * BlockGetter.clip with collision shapes (ClipContext.Block.COLLIDER): the first point where a segment meets a block.
 * A segment that starts inside a shape hits it at once, on the side it came from.
 */
export function clipLine(level: BlockReader, blocks: Blocks, info: StateInfo, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, shapes: Uint16Array = info.collision): LineHit | null {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  if (dx * dx + dy * dy + dz * dz < 1.0e-14) return null;
  let x = Math.floor(x0), y = Math.floor(y0), z = Math.floor(z0);
  const ex = Math.floor(x1), ey = Math.floor(y1), ez = Math.floor(z1);
  const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
  const tdx = sx === 0 ? Infinity : sx / dx, tdy = sy === 0 ? Infinity : sy / dy, tdz = sz === 0 ? Infinity : sz / dz;
  let tx = sx === 0 ? Infinity : tdx * (sx > 0 ? 1 - (x0 - x) : x0 - x), ty = sy === 0 ? Infinity : tdy * (sy > 0 ? 1 - (y0 - y) : y0 - y), tz = sz === 0 ? Infinity : tdz * (sz > 0 ? 1 - (z0 - z) : z0 - z);
  const face = [0];
  for (let guard = 0; guard < 512; guard++) {
    const s = level.getState(x, y, z), sh = shapes[s];
    if (sh !== 0) {
      const a = info.shapes[sh]; let best = Infinity, bf = -1, ox = 0, oz = 0;
      if (info.flags[s] & F.OFFSET) { const o = info.offset(blocks.name(s), x, z); ox = o[0]; oz = o[2]; }
      // VoxelShape.clip: a little way along the segment already inside the shape counts as a hit from the outside
      const px = x0 + dx * 0.001, py = y0 + dy * 0.001, pz = z0 + dz * 0.001;
      for (let i = 0; i < a.length; i += 6) {
        const bx0 = x + a[i] + ox, by0 = y + a[i + 1], bz0 = z + a[i + 2] + oz, bx1 = x + a[i + 3] + ox, by1 = y + a[i + 4], bz1 = z + a[i + 5] + oz;
        if (px >= bx0 && px < bx1 && py >= by0 && py < by1 && pz >= bz0 && pz < bz1) {
          const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz), f = ax >= ay && ax >= az ? (dx > 0 ? 4 : 5) : ay >= az ? (dy > 0 ? 0 : 1) : dz > 0 ? 2 : 3;
          return { t: 0.001, x: px, y: py, z: pz, bx: x, by: y, bz: z, state: s, face: f };
        }
        const t = clipBox(x0, y0, z0, dx, dy, dz, [bx0, by0, bz0, bx1, by1, bz1], 0, 0, 0, face);
        if (t >= 0 && t < best) { best = t; bf = face[0]; }
      }
      if (bf >= 0) return { t: best, x: x0 + dx * best, y: y0 + dy * best, z: z0 + dz * best, bx: x, by: y, bz: z, state: s, face: bf };
    }
    if (x === ex && y === ey && z === ez) return null;
    if (tx <= ty && tx <= tz) { if (tx > 1) return null; x += sx; tx += tdx; }
    else if (ty <= tz) { if (ty > 1) return null; y += sy; ty += tdy; }
    else { if (tz > 1) return null; z += sz; tz += tdz; }
  }
  return null;
}
