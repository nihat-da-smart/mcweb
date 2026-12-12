// Pistons on a server's world (ClientLevel.blockEvent into PistonBaseBlock.triggerEvent, and PistonMovingBlockEntity.tick,
// as a client runs them): the server's block event starts the move here too, so the blocks slide as they do in the game.
// The client's own copy of the move sets only its own blocks (the server's updates follow and stand), breaks what is in the
// way with its particles, and keeps a moving block at the end of its way for five more ticks until the server's block comes.
import type { Game } from '../engine/game';
import { levelEvent } from './levelevents';
import { F } from '../shared/stateinfo';

const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
/** PushReaction.NORMAL as dumped */
const PUSH_PULL = 0;

export class RemotePistons {
  constructor(private g: Game) {}
  private get sim() { return this.g.sim; }
  private get(x: number, y: number, z: number) { return this.g.world.getState(x, y, z); }
  private set(x: number, y: number, z: number, s: number) { this.g.world.setState(x, y, z, s); }
  private block(name: string) { return this.g.blocks.has(name) ? this.g.blocks.block(name) : -1; }
  private movingState(dir: number, sticky: boolean): number { const b = this.g.blocks; return b.with(b.with(b.id('moving_piston'), 'facing', DIRN[dir]), 'type', sticky ? 'sticky' : 'normal'); }

  /** PistonBaseBlock.triggerEvent on a client (no signal check there): 0 extend, 1 retract, 2 retract leaving the block in front */
  trigger(x: number, y: number, z: number, b0: number, b1: number) {
    const b = this.g.blocks, s = this.get(x, y, z), name = b.names[b.stateBlock[s]];
    if (name !== 'piston' && name !== 'sticky_piston') return;
    const sticky = name === 'sticky_piston', dir = Math.max(0, DIRN.indexOf(b.get(s, 'facing') ?? 'north')), P = this.sim.pistons;
    if (b0 === 0) {
      if (!this.moveBlocks(x, y, z, dir, true, sticky)) return;
      this.set(x, y, z, b.with(s, 'extended', 'true'));
    } else if (b0 === 1 || b0 === 2) {
      const hx = x + DX[dir], hy = y + DY[dir], hz = z + DZ[dir], he = P.at(hx, hy, hz);
      if (he) this.finalTick(he);
      this.set(x, y, z, this.movingState(dir, sticky));
      P.add(x, y, z, b.with(b.id(name), 'facing', DIRN[b1 & 7]), dir, false, true);
      if (sticky) {
        const tx = x + DX[dir] * 2, ty = y + DY[dir] * 2, tz = z + DZ[dir] * 2, ts = this.get(tx, ty, tz);
        let piece = false;
        if (P.isMoving(ts)) { const e = P.at(tx, ty, tz); if (e && e.dir === dir && e.extending) { this.finalTick(e); piece = true; } }
        if (!piece) {
          const sb = b.stateBlock[ts], air = (this.sim.info.flags[ts] & F.AIR) !== 0;
          const pull = b0 === 1 && !air && P.isPushable(ts, tx, ty, tz, OPP[dir], false, dir) && (this.sim.info.push[ts] === PUSH_PULL || sb === this.block('piston') || sb === this.block('sticky_piston'));
          if (pull) this.moveBlocks(x, y, z, dir, false, sticky);
          else this.set(hx, hy, hz, 0);
        }
      } else this.set(hx, hy, hz, 0);
    }
  }
  /** PistonBaseBlock.moveBlocks on a client: the blocks become moving ones where they go, what is broken shows its breaking */
  private moveBlocks(px: number, py: number, pz: number, dir: number, extending: boolean, sticky: boolean): boolean {
    const b = this.g.blocks, P = this.sim.pistons, head = this.block('piston_head');
    const ax = px + DX[dir], ay = py + DY[dir], az = pz + DZ[dir];
    if (!extending && b.stateBlock[this.get(ax, ay, az)] === head) this.set(ax, ay, az, 0);
    const r = P.resolve(px, py, pz, dir, extending);
    if (!r) return false;
    const { toPush, toDestroy } = r, pd = extending ? dir : OPP[dir], key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    const left = new Map<string, [number, number, number]>(), states: number[] = [];
    for (const p of toPush) { states.push(this.get(p[0], p[1], p[2])); left.set(key(p[0], p[1], p[2]), p); }
    const fire = this.g.sim.rules.tag('fire');
    for (let i = toDestroy.length - 1; i >= 0; i--) {
      const [x, y, z] = toDestroy[i], s = this.get(x, y, z);
      // (the breaking shows on the client side of the move: everything but fire)
      if (!fire[s]) levelEvent(this.g, 2001, x, y, z, s);
      this.set(x, y, z, 0);
    }
    for (let i = toPush.length - 1; i >= 0; i--) {
      const p = toPush[i], qx = p[0] + DX[pd], qy = p[1] + DY[pd], qz = p[2] + DZ[pd];
      left.delete(key(qx, qy, qz));
      this.set(qx, qy, qz, b.with(b.id('moving_piston'), 'facing', DIRN[dir]));
      P.add(qx, qy, qz, states[i], dir, extending, false);
    }
    if (extending) {
      const hs = b.with(b.with(b.id('piston_head'), 'facing', DIRN[dir]), 'type', sticky ? 'sticky' : 'normal');
      left.delete(key(ax, ay, az));
      this.set(ax, ay, az, this.movingState(dir, sticky));
      P.add(ax, ay, az, hs, dir, true, true);
    }
    for (const [x, y, z] of left.values()) this.set(x, y, z, 0);
    return true;
  }
  /** PistonMovingBlockEntity.finalTick on a client: the move ends now (a carried block put down, the piston's own part gone) */
  private finalTick(e: import('../sim/pistons').MovingPiston) {
    const P = this.sim.pistons;
    e.progress = 1; e.progressO = 1;
    P.remove(e);
    if (P.isMoving(this.get(e.x, e.y, e.z))) this.set(e.x, e.y, e.z, e.source ? 0 : e.state);
  }
  /** PistonMovingBlockEntity.tick on a client: half a block a tick, then five ticks more at the end before it puts its block down */
  tick() {
    const P = this.sim.pistons, sim = this.sim;
    // (the level's game time, which limits how far pistons push an entity in one tick)
    sim.gameTime = this.g.gameTime;
    if (!P.moving.size) return;
    for (const e of [...P.moving.values()]) {
      if (e.removed) continue;
      if (!P.isMoving(this.get(e.x, e.y, e.z))) { P.remove(e); continue; }
      e.lastTicked = sim.gameTime; e.progressO = e.progress;
      if (e.progressO >= 1) {
        if ((e.deathTicks ?? 0) < 5) { e.deathTicks = (e.deathTicks ?? 0) + 1; continue; }
        P.remove(e);
        this.set(e.x, e.y, e.z, e.state);
      } else {
        const np = e.progress + 0.5;
        P.onMove?.(e, np);
        e.progress = np >= 1 ? 1 : np;
      }
    }
  }
  /** a block the server set: a moving block replaced by another block loses its entity (LevelChunk.setBlockState) */
  replaced(x: number, y: number, z: number, s: number) {
    const P = this.sim.pistons, e = P.at(x, y, z);
    if (e && !P.isMoving(s)) P.remove(e);
  }
}
