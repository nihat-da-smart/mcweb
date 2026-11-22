// What a block on its way with a piston does to the entities it meets: PistonMovingBlockEntity.moveCollidedEntities,
// moveStuckEntities and fixEntityWithinPistonBase, with PistonMath. The entities move with Entity.move(MoverType.PISTON),
// which lets them travel 0.51 blocks per axis and game tick at most (Entity.limitPistonMovement).
import type { StateInfo } from '../shared/stateinfo';
import { Pistons, MovingPiston } from '../sim/pistons';

const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
/** the axis of a direction (0 x, 1 y, 2 z) and its sign */
const AXIS = [1, 1, 2, 2, 0, 0], SIGN = [-1, 1, -1, 1, -1, 1];
type Box = number[];

/** an entity as a piston sees it */
export interface Pushed {
  x: number; y: number; z: number; onGround: boolean;
  box(): Box;
  /** Entity.move(MoverType.PISTON) along one axis, after limitPistonMovement */
  pistonMove(axis: number, amount: number, gameTime: number): void;
  /** Entity.setDeltaMovement for one axis (a slime block throws what it pushes) */
  setVel(axis: number, v: number): void;
}
/** Entity.limitPistonMovement: what is left of `amount` when all piston moves of this game tick along an axis stay within 0.51 */
export function limitPistonMovement(state: { pistonDeltas?: number[]; pistonTime?: number }, axis: number, amount: number, gameTime: number): number {
  if (!state.pistonDeltas || state.pistonTime !== gameTime) { state.pistonDeltas = [0, 0, 0]; state.pistonTime = gameTime; }
  const lim = Math.min(0.51, Math.max(-0.51, amount + state.pistonDeltas[axis])), d = lim - state.pistonDeltas[axis];
  state.pistonDeltas[axis] = lim;
  return Math.abs(d) <= 1.0e-5 ? 0 : d;
}
/** PistonMath.getMovementArea: the slab a box sweeps with its leading face when it moves by `amount` in a direction */
function movementArea(b: Box, dir: number, amount: number): Box {
  const delta = amount * SIGN[dir], lo = Math.min(delta, 0), hi = Math.max(delta, 0), a = AXIS[dir], r = b.slice();
  const face = SIGN[dir] < 0 ? b[a] : b[a + 3];
  r[a] = face + lo; r[a + 3] = face + hi;
  return r;
}
const intersects = (a: Box, b: Box) => a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
/** PistonMovingBlockEntity.getMovement: how far `b` has to go in a direction to be out of `out` */
function movementOutOf(out: Box, dir: number, b: Box): number { const a = AXIS[dir]; return SIGN[dir] > 0 ? out[a + 3] - b[a] : b[a + 3] - out[a]; }

export class PistonPush {
  constructor(private info: StateInfo, private pistons: Pistons, private entities: () => Iterable<Pushed>, private gameTime: () => number) {}
  private moveEntity(pistonDir: number, ent: Pushed, delta: number, movement: number) {
    // PistonMovingBlockEntity.NOCLIP: blocks that move the same way do not hold the entity back
    this.info.noClip = pistonDir;
    try { ent.pistonMove(AXIS[movement], delta * SIGN[movement], this.gameTime()); } finally { this.info.noClip = -1; }
  }
  /** called by the simulation before the progress of a moving block goes from e.progress to newProgress */
  onMove(e: MovingPiston, newProgress: number) {
    const info = this.info, movement = Pistons.movement(e), delta = newProgress - e.progress;
    const state = this.pistons.pushState(e), sh = info.shapes[info.collision[state]];
    const cur = Pistons.offset(e, e.progress), bx = e.x + cur * DX[e.dir], by = e.y + cur * DY[e.dir], bz = e.z + cur * DZ[e.dir];
    if (sh.length) {
      const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < sh.length; i += 6) for (let k = 0; k < 3; k++) { bounds[k] = Math.min(bounds[k], sh[i + k]); bounds[k + 3] = Math.max(bounds[k + 3], sh[i + k + 3]); }
      bounds[0] += bx; bounds[3] += bx; bounds[1] += by; bounds[4] += by; bounds[2] += bz; bounds[5] += bz;
      const sweep = movementArea(bounds, movement, delta), area = [Math.min(sweep[0], bounds[0]), Math.min(sweep[1], bounds[1]), Math.min(sweep[2], bounds[2]), Math.max(sweep[3], bounds[3]), Math.max(sweep[4], bounds[4]), Math.max(sweep[5], bounds[5])];
      const bounce = this.pistons.isSlime(e.state);
      for (const ent of this.entities()) {
        let eb = ent.box();
        if (!intersects(area, eb)) continue;
        if (bounce) ent.setVel(AXIS[movement], SIGN[movement]);
        let d = 0;
        for (let i = 0; i < sh.length; i += 6) {
          const mb = movementArea([sh[i] + bx, sh[i + 1] + by, sh[i + 2] + bz, sh[i + 3] + bx, sh[i + 4] + by, sh[i + 5] + bz], movement, delta);
          if (intersects(mb, eb)) { d = Math.max(d, movementOutOf(mb, movement, eb)); if (d >= delta) break; }
        }
        if (d <= 0) continue;
        this.moveEntity(movement, ent, Math.min(d, delta) + 0.01, movement);
        // fixEntityWithinPistonBase: who ended up inside the base of a retracting piston is moved out again
        if (!e.extending && e.source) {
          eb = ent.box();
          const cube = [e.x, e.y, e.z, e.x + 1, e.y + 1, e.z + 1];
          if (intersects(eb, cube)) {
            const opp = OPP[movement], cut = [Math.max(eb[0], cube[0]), Math.max(eb[1], cube[1]), Math.max(eb[2], cube[2]), Math.min(eb[3], cube[3]), Math.min(eb[4], cube[4]), Math.min(eb[5], cube[5])];
            const all = movementOutOf(cube, opp, eb) + 0.01, inner = movementOutOf(cube, opp, cut) + 0.01;
            if (Math.abs(all - inner) < 0.01) this.moveEntity(movement, ent, Math.min(all, delta) + 0.01, opp);
          }
        }
      }
    }
    // moveStuckEntities: what stands on a honey block goes along sideways
    if (this.pistons.isHoney(e.state) && AXIS[movement] !== 1) {
      const hs = info.shapes[info.collision[e.state]]; let top = 0; for (let i = 0; i < hs.length; i += 6) top = Math.max(top, hs[i + 4]);
      const a = [bx, by + top, bz, bx + 1, by + 1.500001, bz + 1];
      for (const ent of this.entities()) {
        if (!ent.onGround || !intersects(a, ent.box())) continue;
        if (ent.x >= a[0] && ent.x <= a[3] && ent.z >= a[2] && ent.z <= a[5]) this.moveEntity(movement, ent, delta, movement);
      }
    }
  }
}
