// Pistons: PistonBaseBlock, PistonHeadBlock, MovingPistonBlock with its block entity (PistonMovingBlockEntity) and
// PistonStructureResolver, ported method by method. A piston that changes its mind queues a block event; the events run
// after the scheduled ticks of a game tick (Sim.runBlockEvents) and start the move: every pushed block becomes a
// moving_piston block with an entity that carries the real state for two ticks and puts it down on the third.
import { orientation } from './orientation';
import type { Sim, Behaviour } from './sim';
import { F } from '../shared/stateinfo';
import { blockWithin } from '../game/worldborder';
import { UPDATE_SHAPE_ORDER } from '../gen/feat/shape';

const DOWN = 0, UP = 1;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** PushReaction ordinals as dumped */
const PUSH_PULL = 0, PUSH = 1, POPPED = 2, IMMOVEABLE = 3;
/** PistonStructureResolver.MAX_PUSH_DEPTH */
const MAX_PUSH = 12;
type Pos = [number, number, number];

/** PistonMovingBlockEntity */
export interface MovingPiston {
  x: number; y: number; z: number;
  /** the block state on its way (movedState) */
  state: number;
  /** the way the piston faces; blocks move along it when extending and against it when retracting */
  dir: number;
  extending: boolean;
  /** the piston's own part: its head on the way out, its base (drawn with the head coming home) on the way back */
  source: boolean;
  progress: number; progressO: number; lastTicked: number; removed: boolean;
  /** (on a server's world) the ticks it has stayed at its end waiting for the server's block (PistonMovingBlockEntity.deathTicks) */
  deathTicks?: number;
}

export class Pistons {
  /** the moving blocks by position, in the order they were made: that is the order they tick in */
  moving = new Map<string, MovingPiston>();
  private PISTON: number; private STICKY: number; private HEAD: number; private MOVING: number; private SLIME: number; private HONEY: number;
  private push: Uint8Array; private fire: Uint8Array;
  /** default states (facing north, not extended, normal, long) */
  private dMoving: number; private dHead: number;
  /** PistonMovingBlockEntity.moveCollidedEntities and moveStuckEntities: the engine moves what stands in the way (called before the progress changes) */
  onMove: ((e: MovingPiston, newProgress: number) => void) | null = null;
  constructor(private sim: Sim) {
    const b = sim.blocks, id = (n: string) => (b.has(n) ? b.block(n) : -1);
    this.PISTON = id('piston'); this.STICKY = id('sticky_piston'); this.HEAD = id('piston_head'); this.MOVING = id('moving_piston'); this.SLIME = id('slime_block'); this.HONEY = id('honey_block');
    this.push = sim.info.push; this.fire = sim.rules.tag('fire');
    this.dMoving = this.MOVING >= 0 ? b.id('moving_piston') : 0; this.dHead = this.HEAD >= 0 ? b.id('piston_head') : 0;
    if (this.MOVING >= 0) { const n = b.count(this.MOVING); for (let k = 0; k < n; k++) sim.info.moving[b.base[this.MOVING] + k] = 1; }
    sim.info.movingBoxes = (x, y, z, out, noClip) => this.boxes(x, y, z, out, noClip);
  }
  private key(x: number, y: number, z: number) { return x + ',' + y + ',' + z; }
  at(x: number, y: number, z: number): MovingPiston | undefined { return this.moving.get(this.key(x, y, z)); }
  isMoving(s: number): boolean { return this.sim.blocks.stateBlock[s] === this.MOVING; }
  /** Level.setBlockEntity(MovingPistonBlock.newMovingBlockEntity(...)) */
  add(x: number, y: number, z: number, state: number, dir: number, extending: boolean, source: boolean, progress = 0): MovingPiston {
    const k = this.key(x, y, z), old = this.moving.get(k);
    if (old) { old.removed = true; this.moving.delete(k); }
    const e: MovingPiston = { x, y, z, state, dir, extending, source, progress, progressO: progress, lastTicked: 0, removed: false };
    this.moving.set(k, e);
    return e;
  }
  /** Level.removeBlockEntity */
  remove(e: MovingPiston) { e.removed = true; const k = this.key(e.x, e.y, e.z); if (this.moving.get(k) === e) this.moving.delete(k); }
  /** LevelChunk.setBlockState when a moving_piston block is replaced by another block: preRemoveSideEffects (unless flag 256), then the entity goes */
  blockReplaced(x: number, y: number, z: number, sideEffects: boolean) {
    const e = this.at(x, y, z); if (!e) return;
    if (sideEffects) this.finalTick(e);
    this.remove(e);
  }
  /** PistonMovingBlockEntity.getExtendedProgress: how far the block is from its place, along `dir` (-1..0 extending, 1..0 retracting) */
  static offset(e: MovingPiston, progress: number): number { return e.extending ? progress - 1 : 1 - progress; }
  /** getMovementDirection */
  static movement(e: MovingPiston): number { return e.extending ? e.dir : OPP[e.dir]; }

  /** PistonMovingBlockEntity.finalTick: the move ends now. The piston's own part leaves air, a carried block is put down */
  finalTick(e: MovingPiston) {
    const sim = this.sim;
    if (e.progressO >= 1) return;
    e.progress = 1; e.progressO = 1;
    this.remove(e);
    if (!this.isMoving(sim.get(e.x, e.y, e.z))) return;
    const ns = e.source ? 0 : sim.shapes.fromNeighbours(e.state, e.x, e.y, e.z, sim, sim, sim.random);
    sim.setBlock(e.x, e.y, e.z, ns, 3);
    sim.neighborChanged(e.x, e.y, e.z, sim.blocks.stateBlock[ns], sim.initialOrientation(e.extending ? e.dir : OPP[e.dir], -1));
  }
  /** PistonMovingBlockEntity.tick */
  tick(e: MovingPiston) {
    const sim = this.sim, b = sim.blocks;
    e.lastTicked = sim.gameTime; e.progressO = e.progress;
    if (e.progressO >= 1) {
      this.remove(e);
      if (!this.isMoving(sim.get(e.x, e.y, e.z))) return;
      let ns = sim.shapes.fromNeighbours(e.state, e.x, e.y, e.z, sim, sim, sim.random);
      if (sim.info.flags[ns] & F.AIR) {
        // the block cannot stay where it arrived: it is put down without telling anyone and broken at once (Block.updateOrDestroy)
        sim.setBlock(e.x, e.y, e.z, e.state, 340);
        sim.destroyBlock(e.x, e.y, e.z, true);
      } else {
        if (b.hasProp(ns, 'waterlogged') && b.get(ns, 'waterlogged') === 'true') ns = b.with(ns, 'waterlogged', 'false');
        sim.setBlock(e.x, e.y, e.z, ns, 67);
        sim.neighborChanged(e.x, e.y, e.z, b.stateBlock[ns], sim.initialOrientation(e.extending ? e.dir : OPP[e.dir], -1));
      }
    } else {
      const np = e.progress + 0.5;
      if (this.onMove) this.onMove(e, np);
      e.progress = np >= 1 ? 1 : np;
    }
  }
  /** Level.tickBlockEntities for the moving blocks */
  tickAll() {
    if (!this.moving.size) return;
    const sim = this.sim;
    for (const e of [...this.moving.values()]) {
      if (e.removed || !sim.store.ticking(e.x >> 4, e.z >> 4)) continue;
      // BlockEntityType.isValid: an entity whose block is gone does nothing
      if (this.isMoving(sim.get(e.x, e.y, e.z))) this.tick(e);
    }
  }

  // ---------------- PistonBaseBlock
  /** PistonBaseBlock.getNeighborSignal: power from any side but the front, and whatever would power the block above (quasi-connectivity) */
  private neighborSignal(x: number, y: number, z: number, pushDir: number): boolean {
    const rs = this.sim.redstone;
    for (let d = 0; d < 6; d++) if (d !== pushDir && rs.hasSignal(x + DX[d], y + DY[d], z + DZ[d], d)) return true;
    if (rs.hasSignal(x, y, z, DOWN)) return true;
    for (let d = 0; d < 6; d++) if (d !== DOWN && rs.hasSignal(x + DX[d], y + 1 + DY[d], z + DZ[d], d)) return true;
    return false;
  }
  /** PistonBaseBlock.isPushable */
  isPushable(s: number, x: number, y: number, z: number, dir: number, allowDestroyable: boolean, connection: number): boolean {
    const sim = this.sim, info = sim.info, sb = sim.blocks.stateBlock;
    if (y < sim.minY || y > sim.maxY || !blockWithin(x, z)) return false;
    if (info.flags[s] & F.AIR) return true;
    if (dir === DOWN && y === sim.minY) return false;
    if (dir === UP && y === sim.maxY) return false;
    if (sb[s] !== this.PISTON && sb[s] !== this.STICKY) {
      if (info.destroySpeed[s] === -1) return false;
      const r = this.push[s];
      if (r === IMMOVEABLE) return false;
      if (r === POPPED) return allowDestroyable;
      if (r === PUSH) return dir === connection;
    } else if (sim.blocks.get(s, 'extended') === 'true') return false;
    return (info.flags[s] & F.BLOCK_ENTITY) === 0;
  }
  private sticky(s: number): boolean { const bi = this.sim.blocks.stateBlock[s]; return bi === this.SLIME || bi === this.HONEY; }
  private canStick(a: number, c: number): boolean {
    const sb = this.sim.blocks.stateBlock, ba = sb[a], bc = sb[c];
    if (ba === this.HONEY && bc === this.SLIME) return false;
    if (ba === this.SLIME && bc === this.HONEY) return false;
    return this.sticky(a) || this.sticky(c);
  }
  /** PistonStructureResolver.resolve: the blocks a move takes along (front of each line last) and the ones it breaks, or null when it cannot move */
  resolve(px: number, py: number, pz: number, dir: number, extending: boolean): { toPush: Pos[]; toDestroy: Pos[]; pushDir: number } | null {
    const sim = this.sim, info = sim.info, air = (s: number) => (info.flags[s] & F.AIR) !== 0;
    const pushDir = extending ? dir : OPP[dir], n = extending ? 1 : 2;
    const sx = px + DX[dir] * n, sy = py + DY[dir] * n, sz = pz + DZ[dir] * n;
    const toPush: Pos[] = [], toDestroy: Pos[] = [];
    const indexOf = (x: number, y: number, z: number) => { for (let i = 0; i < toPush.length; i++) { const p = toPush[i]; if (p[0] === x && p[1] === y && p[2] === z) return i; } return -1; };
    const isPiston = (x: number, y: number, z: number) => x === px && y === py && z === pz;
    const ox = DX[pushDir], oy = DY[pushDir], oz = DZ[pushDir];
    const addBranching = (fx: number, fy: number, fz: number): boolean => {
      const from = sim.get(fx, fy, fz);
      for (let d = 0; d < 6; d++) {
        if (d >> 1 === pushDir >> 1) continue;
        const nx = fx + DX[d], ny = fy + DY[d], nz = fz + DZ[d];
        if (this.canStick(sim.get(nx, ny, nz), from) && !addLine(nx, ny, nz, d)) return false;
      }
      return true;
    };
    const addLine = (x: number, y: number, z: number, direction: number): boolean => {
      let next = sim.get(x, y, z);
      if (air(next)) return true;
      if (!this.isPushable(next, x, y, z, pushDir, false, direction)) return true;
      if (isPiston(x, y, z)) return true;
      if (indexOf(x, y, z) >= 0) return true;
      let count = 1;
      if (count + toPush.length > MAX_PUSH) return false;
      // sticky blocks drag what is behind them
      while (this.sticky(next)) {
        const bx = x - ox * count, by = y - oy * count, bz = z - oz * count, prev = next;
        next = sim.get(bx, by, bz);
        if (air(next) || !this.canStick(prev, next) || !this.isPushable(next, bx, by, bz, pushDir, false, OPP[pushDir]) || isPiston(bx, by, bz)) break;
        if (++count + toPush.length > MAX_PUSH) return false;
      }
      let added = 0;
      for (let i = count - 1; i >= 0; i--) { toPush.push([x - ox * i, y - oy * i, z - oz * i]); added++; }
      for (let i = 1; ; i++) {
        const fx = x + ox * i, fy = y + oy * i, fz = z + oz * i, hit = indexOf(fx, fy, fz);
        if (hit > -1) {
          // reorderListAtCollision: the line just added goes in front of what it ran into
          const head = toPush.slice(0, hit), last = toPush.slice(toPush.length - added), mid = toPush.slice(hit, toPush.length - added);
          toPush.length = 0; toPush.push(...head, ...last, ...mid);
          for (let j = 0; j <= hit + added; j++) { const p = toPush[j]; if (this.sticky(sim.get(p[0], p[1], p[2])) && !addBranching(p[0], p[1], p[2])) return false; }
          return true;
        }
        next = sim.get(fx, fy, fz);
        if (air(next)) return true;
        if (!this.isPushable(next, fx, fy, fz, pushDir, true, pushDir) || isPiston(fx, fy, fz)) return false;
        if (this.push[next] === POPPED) { toDestroy.push([fx, fy, fz]); return true; }
        if (toPush.length >= MAX_PUSH) return false;
        toPush.push([fx, fy, fz]); added++;
      }
    };
    const start = sim.get(sx, sy, sz);
    if (!this.isPushable(start, sx, sy, sz, pushDir, false, dir)) {
      if (extending && this.push[start] === POPPED) { toDestroy.push([sx, sy, sz]); return { toPush, toDestroy, pushDir }; }
      return null;
    }
    if (!addLine(sx, sy, sz, pushDir)) return null;
    for (let i = 0; i < toPush.length; i++) { const p = toPush[i]; if (this.sticky(sim.get(p[0], p[1], p[2])) && !addBranching(p[0], p[1], p[2])) return null; }
    return { toPush, toDestroy, pushDir };
  }
  private movingState(dir: number, sticky: boolean): number { const b = this.sim.blocks; return b.with(b.with(this.dMoving, 'facing', DIRN[dir]), 'type', sticky ? 'sticky' : 'normal'); }
  /** PistonBaseBlock.moveBlocks */
  private moveBlocks(px: number, py: number, pz: number, dir: number, extending: boolean, sticky: boolean): boolean {
    const sim = this.sim, b = sim.blocks, sb = b.stateBlock;
    const ax = px + DX[dir], ay = py + DY[dir], az = pz + DZ[dir];
    if (!extending && sb[sim.get(ax, ay, az)] === this.HEAD) sim.setBlock(ax, ay, az, 0, 276);
    const r = this.resolve(px, py, pz, dir, extending);
    if (!r) return false;
    const { toPush, toDestroy } = r, pd = extending ? dir : OPP[dir];
    // deleteAfterMove is a HashMap<BlockPos, BlockState>: it is walked in the order of its 16 buckets
    const bucket = (p: Pos) => { const h = (Math.imul(p[1] + Math.imul(p[2], 31), 31) + p[0]) | 0; return (h ^ (h >>> 16)) & 15; };
    const left = new Map<string, { p: Pos; s: number; n: number }>(), states: number[] = [];
    toPush.forEach((p, i) => { const s = sim.get(p[0], p[1], p[2]); states.push(s); left.set(this.key(p[0], p[1], p[2]), { p, s, n: i }); });
    const toUpdate: number[] = [];
    for (let i = toDestroy.length - 1; i >= 0; i--) {
      const p = toDestroy[i], s = sim.get(p[0], p[1], p[2]);
      sim.dropResources(s, p[0], p[1], p[2]);
      // (the game shows the block breaking on the client side of the move: everything but fire)
      if (!this.fire[s]) sim.event(2001, p[0], p[1], p[2], s);
      sim.setBlock(p[0], p[1], p[2], 0, 18);
      sim.gameEvent?.('block_destroy', p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, null, s);
      toUpdate.push(s);
    }
    for (let i = toPush.length - 1; i >= 0; i--) {
      const p = toPush[i], s = sim.get(p[0], p[1], p[2]), qx = p[0] + DX[pd], qy = p[1] + DY[pd], qz = p[2] + DZ[pd];
      left.delete(this.key(qx, qy, qz));
      sim.setBlock(qx, qy, qz, b.with(this.dMoving, 'facing', DIRN[dir]), 324);
      this.add(qx, qy, qz, states[i], dir, extending, false);
      toUpdate.push(s);
    }
    if (extending) {
      const head = b.with(b.with(this.dHead, 'facing', DIRN[dir]), 'type', sticky ? 'sticky' : 'normal');
      left.delete(this.key(ax, ay, az));
      sim.setBlock(ax, ay, az, this.movingState(dir, sticky), 324);
      this.add(ax, ay, az, head, dir, true, true);
    }
    const rest = [...left.values()].sort((p, q) => bucket(p.p) - bucket(q.p) || p.n - q.n);
    for (const e of rest) sim.setBlock(e.p[0], e.p[1], e.p[2], 0, 82);
    for (const e of rest) {
      const [x, y, z] = e.p;
      sim.updateIndirectNeighbourShapes(e.s, x, y, z, 2);
      sim.updateNeighbourShapes(0, x, y, z, 2);
      sim.updateIndirectNeighbourShapes(0, x, y, z, 2);
    }
    // (one orientation, facing the way the blocks went, for all that follows: the redstone experiment's)
    const o = sim.initialOrientation(pd, -1);
    let k = 0;
    for (let i = toDestroy.length - 1; i >= 0; i--) {
      const s = toUpdate[k++], p = toDestroy[i];
      sim.affectNeighborsAfterRemoval(s, p[0], p[1], p[2], false);
      sim.updateIndirectNeighbourShapes(s, p[0], p[1], p[2], 2);
      sim.updateNeighborsAt(p[0], p[1], p[2], sb[s], o);
    }
    for (let i = toPush.length - 1; i >= 0; i--) { const p = toPush[i]; sim.updateNeighborsAt(p[0], p[1], p[2], sb[toUpdate[k++]], o); }
    if (extending) sim.updateNeighborsAt(ax, ay, az, this.HEAD, o);
    return true;
  }
  /** PistonBaseBlock.checkIfExtend */
  private checkIfExtend(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, sb = b.stateBlock, dir = DIR[b.get(s, 'facing')!], extended = b.get(s, 'extended') === 'true';
    const extend = this.neighborSignal(x, y, z, dir);
    if (extend && !extended) {
      if (this.resolve(x, y, z, dir, true)) sim.blockEvent(x, y, z, sb[s], 0, dir);
    } else if (!extend && extended) {
      const tx = x + DX[dir] * 2, ty = y + DY[dir] * 2, tz = z + DZ[dir] * 2, ts = sim.get(tx, ty, tz);
      let event = 1;
      // the block in front is still on its way out: it is dropped where it is instead of being pulled back
      if (sb[ts] === this.MOVING && DIR[b.get(ts, 'facing')!] === dir) {
        const e = this.at(tx, ty, tz);
        if (e && e.extending && (e.progressO < 0.5 || sim.gameTime === e.lastTicked || sim.handlingTick)) event = 2;
      }
      sim.blockEvent(x, y, z, sb[s], event, dir);
    }
  }
  /** PistonBaseBlock.triggerEvent: 0 extend, 1 retract, 2 retract and leave the block in front where it is */
  private trigger(s: number, x: number, y: number, z: number, b0: number, b1: number): boolean {
    const sim = this.sim, b = sim.blocks, sb = b.stateBlock, dir = DIR[b.get(s, 'facing')!], sticky = sb[s] === this.STICKY;
    const ext = b.with(s, 'extended', 'true'), extend = this.neighborSignal(x, y, z, dir);
    if (extend && (b0 === 1 || b0 === 2)) { sim.setBlock(x, y, z, ext, 2); return false; }
    if (!extend && b0 === 0) return false;
    const r = sim.random;
    if (b0 === 0) {
      if (!this.moveBlocks(x, y, z, dir, true, sticky)) return false;
      sim.setBlock(x, y, z, ext, 67);
      sim.sound('block.piston.extend', x, y, z, 0.5, r.nextFloat() * 0.25 + 0.6);
      sim.gameEvent?.('block_activate', x + 0.5, y + 0.5, z + 0.5, null, ext);
    } else if (b0 === 1 || b0 === 2) {
      const hx = x + DX[dir], hy = y + DY[dir], hz = z + DZ[dir], he = this.at(hx, hy, hz);
      if (he) this.finalTick(he);
      const ms = this.movingState(dir, sticky);
      sim.setBlock(x, y, z, ms, 276);
      this.add(x, y, z, b.with(b.id(b.names[sb[s]]), 'facing', DIRN[b1 & 7]), dir, false, true);
      sim.updateNeighborsAt(x, y, z, sb[ms]);
      sim.updateNeighbourShapes(ms, x, y, z, 2);
      if (sticky) {
        const tx = x + DX[dir] * 2, ty = y + DY[dir] * 2, tz = z + DZ[dir] * 2, ts = sim.get(tx, ty, tz);
        let piece = false;
        if (sb[ts] === this.MOVING) { const e = this.at(tx, ty, tz); if (e && e.dir === dir && e.extending) { this.finalTick(e); piece = true; } }
        if (!piece) {
          const pull = b0 === 1 && !(sim.info.flags[ts] & F.AIR) && this.isPushable(ts, tx, ty, tz, OPP[dir], false, dir) && (this.push[ts] === PUSH_PULL || sb[ts] === this.PISTON || sb[ts] === this.STICKY);
          if (pull) this.moveBlocks(x, y, z, dir, false, sticky);
          else sim.removeBlock(hx, hy, hz);
        }
      } else sim.removeBlock(hx, hy, hz);
      sim.sound('block.piston.contract', x, y, z, 0.5, r.nextFloat() * 0.15 + 0.6);
      sim.gameEvent?.('block_deactivate', x + 0.5, y + 0.5, z + 0.5, null, ms);
    }
    return true;
  }
  /** PistonHeadBlock.isFittingBase */
  private fittingBase(arm: number, base: number): boolean {
    const b = this.sim.blocks, sb = b.stateBlock;
    return sb[base] === (b.get(arm, 'type') === 'normal' ? this.PISTON : this.STICKY) && b.get(base, 'extended') === 'true' && b.get(base, 'facing') === b.get(arm, 'facing');
  }
  /** BlockItem placement: Block.setPlacedBy of a piston */
  placed(s: number, x: number, y: number, z: number) { const bi = this.sim.blocks.stateBlock[s]; if (bi === this.PISTON || bi === this.STICKY) this.checkIfExtend(s, x, y, z); }
  /** PistonHeadBlock.playerWillDestroy for a player whose blocks drop nothing: the base goes with the head, without a drop */
  headBrokenInCreative(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks; if (b.stateBlock[s] !== this.HEAD) return;
    const o = OPP[DIR[b.get(s, 'facing')!]], bx = x + DX[o], by = y + DY[o], bz = z + DZ[o];
    if (this.fittingBase(s, sim.get(bx, by, bz))) sim.destroyBlock(bx, by, bz, false);
  }

  behaviours(): Record<string, Behaviour> {
    const sim = this.sim, b = sim.blocks, sb = b.stateBlock;
    return {
      PistonBaseBlock: {
        // (the piston has no block entity of its own, so the check for one in onPlace never holds it back)
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) this.checkIfExtend(s, x, y, z); },
        neighbor: (s, x, y, z) => this.checkIfExtend(s, x, y, z),
        trigger: (s, x, y, z, b0, b1) => this.trigger(s, x, y, z, b0, b1),
      },
      PistonHeadBlock: {
        // the base cannot be without its head
        onRemove: (s, x, y, z) => {
          const o = OPP[DIR[b.get(s, 'facing')!]], bx = x + DX[o], by = y + DY[o], bz = z + DZ[o];
          if (this.fittingBase(s, sim.get(bx, by, bz))) sim.destroyBlock(bx, by, bz, true);
        },
        // what the head hears, the base hears
        neighbor: (s, x, y, z, block, or) => {
          if (!sim.rules.canSurvive(s, x, y, z, sim)) return;
          const o = OPP[DIR[b.get(s, 'facing')!]];
          sim.neighborChanged(x + DX[o], y + DY[o], z + DZ[o], block, or >= 0 ? orientation.withFront(or, o) : -1);
        },
      },
      MovingPistonBlock: {
        // a moving block that lost its entity can be clicked away
        use: (_s, x, y, z) => { if (this.at(x, y, z)) return 0; sim.removeBlock(x, y, z); return 2; },
      },
    };
  }

  // ---------------- collision and saving
  /**
   * PistonMovingBlockEntity.getCollisionShape: the boxes of a moving block in world coordinates, appended to `out`.
   * `noClip` is the direction an entity is being pushed in by a piston right now: blocks moving that way do not stop it.
   */
  boxes(x: number, y: number, z: number, out: number[], noClip = -1) {
    const e = this.at(x, y, z); if (!e) return;
    const sim = this.sim, info = sim.info, b = sim.blocks;
    const put = (s: number, ox: number, oy: number, oz: number) => { const a = info.shapes[info.collision[s]]; for (let i = 0; i < a.length; i += 6) out.push(x + a[i] + ox, y + a[i + 1] + oy, z + a[i + 2] + oz, x + a[i + 3] + ox, y + a[i + 4] + oy, z + a[i + 5] + oz); };
    const base = !e.extending && e.source && (b.stateBlock[e.state] === this.PISTON || b.stateBlock[e.state] === this.STICKY);
    // the base of a retracting piston is there the whole time, with its front open
    if (base) put(b.with(e.state, 'extended', 'true'), 0, 0, 0);
    if (e.progress < 1 && noClip === Pistons.movement(e)) return;
    let s = e.state;
    if (e.source) s = b.with(b.with(this.dHead, 'facing', DIRN[e.dir]), 'short', e.extending !== 1 - e.progress < 0.25 ? 'true' : 'false');
    const off = Pistons.offset(e, e.progress);
    put(s, DX[e.dir] * off, DY[e.dir] * off, DZ[e.dir] * off);
  }
  /** getCollisionRelatedBlockState: what pushes entities (the head of a retracting base, otherwise the block itself) */
  pushState(e: MovingPiston): number {
    const b = this.sim.blocks, bi = b.stateBlock[e.state];
    if (!e.extending && e.source && (bi === this.PISTON || bi === this.STICKY))
      return b.with(b.with(b.with(this.dHead, 'short', e.progress > 0.25 ? 'true' : 'false'), 'type', bi === this.STICKY ? 'sticky' : 'normal'), 'facing', b.get(e.state, 'facing')!);
    return e.state;
  }
  isSlime(s: number) { return this.sim.blocks.stateBlock[s] === this.SLIME; }
  isHoney(s: number) { return this.sim.blocks.stateBlock[s] === this.HONEY; }
  /** the moving blocks of a chunk for its save: x, y, z, state, dir, flags (1 extending, 2 source), progress * 2 */
  pack(cx: number, cz: number): number[] | null {
    const out: number[] = [];
    for (const e of this.moving.values()) if (e.x >> 4 === cx && e.z >> 4 === cz) out.push(e.x, e.y, e.z, e.state, e.dir, (e.extending ? 1 : 0) | (e.source ? 2 : 0), Math.round(e.progressO * 2));
    return out.length ? out : null;
  }
  unpack(a: ArrayLike<number>) { for (let i = 0; i + 6 < a.length; i += 7) this.add(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], (a[i + 5] & 1) !== 0, (a[i + 5] & 2) !== 0, a[i + 6] / 2); }
  dropChunk(cx: number, cz: number) { for (const [k, e] of this.moving) if (e.x >> 4 === cx && e.z >> 4 === cz) { e.removed = true; this.moving.delete(k); } }
}
