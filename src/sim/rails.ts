// Rails: BaseRailBlock with RailState (how rails find each other and bend), RailBlock, PoweredRailBlock (powered and
// activator rails) and DetectorRailBlock. Ported class by class from the game.
import type { Sim, Behaviour } from './sim';
import { F } from '../shared/stateinfo';

export const NS = 0, EW = 1, AE = 2, AW = 3, AN = 4, AS = 5, SE = 6, SW = 7, NW = 8, NE = 9;
/** RailShape, in the order of the enum */
export const RAIL_SHAPES = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'];
/** rail kinds: 1 rail, 2 powered rail, 3 detector rail, 4 activator rail */
export const RAIL = 1, POWERED_RAIL = 2, DETECTOR_RAIL = 3, ACTIVATOR_RAIL = 4;
type Pos = [number, number, number];

/** RailState: a rail and the places its two ends lead to */
class RailState {
  conns: Pos[] = [];
  private straight: boolean;
  constructor(private R: Rails, public x: number, public y: number, public z: number, public state: number) {
    this.straight = R.kind[state] !== RAIL;
    this.updateConnections(R.shape[state]);
  }
  private updateConnections(shape: number) {
    const { x, y, z } = this, c = this.conns; c.length = 0;
    switch (shape) {
      case NS: c.push([x, y, z - 1], [x, y, z + 1]); break;
      case EW: c.push([x - 1, y, z], [x + 1, y, z]); break;
      case AE: c.push([x - 1, y, z], [x + 1, y + 1, z]); break;
      case AW: c.push([x - 1, y + 1, z], [x + 1, y, z]); break;
      case AN: c.push([x, y + 1, z - 1], [x, y, z + 1]); break;
      case AS: c.push([x, y, z - 1], [x, y + 1, z + 1]); break;
      case SE: c.push([x + 1, y, z], [x, y, z + 1]); break;
      case SW: c.push([x - 1, y, z], [x, y, z + 1]); break;
      case NW: c.push([x - 1, y, z], [x, y, z - 1]); break;
      case NE: c.push([x + 1, y, z], [x, y, z - 1]); break;
    }
  }
  private removeSoftConnections() {
    for (let i = 0; i < this.conns.length; i++) {
      const p = this.conns[i], rail = this.getRail(p[0], p[1], p[2]);
      if (rail && rail.connectsTo(this)) this.conns[i] = [rail.x, rail.y, rail.z]; else this.conns.splice(i--, 1);
    }
  }
  private hasRail(x: number, y: number, z: number): boolean { const R = this.R; return R.isRail(x, y, z) || R.isRail(x, y + 1, z) || R.isRail(x, y - 1, z); }
  private getRail(x: number, y: number, z: number): RailState | null {
    const R = this.R;
    for (const yy of [y, y + 1, y - 1]) { const s = R.sim.get(x, yy, z); if (R.shape[s] >= 0) return new RailState(R, x, yy, z, s); }
    return null;
  }
  private connectsTo(rail: RailState): boolean { return this.hasConnection(rail.x, rail.z); }
  private hasConnection(x: number, z: number): boolean { for (const p of this.conns) if (p[0] === x && p[2] === z) return true; return false; }
  countPotentialConnections(): number {
    const { x, y, z } = this; let n = 0;
    if (this.hasRail(x, y, z - 1)) n++; if (this.hasRail(x + 1, y, z)) n++; if (this.hasRail(x, y, z + 1)) n++; if (this.hasRail(x - 1, y, z)) n++;
    return n;
  }
  private canConnectTo(rail: RailState): boolean { return this.connectsTo(rail) || this.conns.length !== 2; }
  private connectTo(rail: RailState) {
    const { x, y, z, R } = this;
    this.conns.push([rail.x, rail.y, rail.z]);
    const n = this.hasConnection(x, z - 1), s = this.hasConnection(x, z + 1), w = this.hasConnection(x - 1, z), e = this.hasConnection(x + 1, z);
    let shape = -1;
    if (n || s) shape = NS;
    if (w || e) shape = EW;
    if (!this.straight) {
      if (s && e && !n && !w) shape = SE;
      if (s && w && !n && !e) shape = SW;
      if (n && w && !s && !e) shape = NW;
      if (n && e && !s && !w) shape = NE;
    }
    if (shape === NS) { if (R.isRail(x, y + 1, z - 1)) shape = AN; if (R.isRail(x, y + 1, z + 1)) shape = AS; }
    if (shape === EW) { if (R.isRail(x + 1, y + 1, z)) shape = AE; if (R.isRail(x - 1, y + 1, z)) shape = AW; }
    if (shape < 0) shape = NS;
    this.state = R.sim.blocks.with(this.state, 'shape', RAIL_SHAPES[shape]);
    R.sim.setBlock(x, y, z, this.state, 3);
  }
  private hasNeighborRail(x: number, y: number, z: number): boolean {
    const n = this.getRail(x, y, z); if (!n) return false;
    n.removeSoftConnections();
    return n.canConnectTo(this);
  }
  place(hasSignal: boolean, first: boolean, defaultShape: number): RailState {
    const { x, y, z, R } = this;
    const n = this.hasNeighborRail(x, y, z - 1), s = this.hasNeighborRail(x, y, z + 1), w = this.hasNeighborRail(x - 1, y, z), e = this.hasNeighborRail(x + 1, y, z);
    let shape = -1;
    const ns = n || s, we = w || e;
    if (ns && !we) shape = NS;
    if (we && !ns) shape = EW;
    const se = s && e, sw = s && w, ne = n && e, nw = n && w;
    if (!this.straight) {
      if (se && !n && !w) shape = SE;
      if (sw && !n && !e) shape = SW;
      if (nw && !s && !e) shape = NW;
      if (ne && !s && !w) shape = NE;
    }
    if (shape < 0) {
      if (ns && we) shape = defaultShape; else if (ns) shape = NS; else if (we) shape = EW;
      if (!this.straight) {
        if (hasSignal) { if (se) shape = SE; if (sw) shape = SW; if (ne) shape = NE; if (nw) shape = NW; }
        else { if (nw) shape = NW; if (ne) shape = NE; if (sw) shape = SW; if (se) shape = SE; }
      }
    }
    if (shape === NS) { if (R.isRail(x, y + 1, z - 1)) shape = AN; if (R.isRail(x, y + 1, z + 1)) shape = AS; }
    if (shape === EW) { if (R.isRail(x + 1, y + 1, z)) shape = AE; if (R.isRail(x - 1, y + 1, z)) shape = AW; }
    if (shape < 0) shape = defaultShape;
    this.updateConnections(shape);
    this.state = R.sim.blocks.with(this.state, 'shape', RAIL_SHAPES[shape]);
    if (first || R.sim.get(x, y, z) !== this.state) {
      R.sim.setBlock(x, y, z, this.state, 3);
      for (let i = 0; i < this.conns.length; i++) {
        const p = this.conns[i], nb = this.getRail(p[0], p[1], p[2]);
        if (nb) { nb.removeSoftConnections(); if (nb.canConnectTo(this)) nb.connectTo(this); }
      }
    }
    return this;
  }
}

export class Rails {
  /** per block state: the rail shape (-1 for everything else), the kind of rail (0: none) and whether a powered, activator or detector rail is on */
  shape: Int8Array; kind: Uint8Array; powered: Uint8Array;
  /** minecarts whose box touches a box; `containers`: only those that carry items (DetectorRailBlock.getInteractingMinecartOfType) */
  cartCount: ((x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => number) | null = null;
  /** what a comparator reads from the first minecart with items in a box (-1: there is none) */
  cartSignal: ((x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => number) | null = null;
  constructor(public sim: Sim) {
    const b = sim.blocks, info = sim.info, n = info.count;
    this.shape = new Int8Array(n).fill(-1); this.kind = new Uint8Array(n); this.powered = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      const name = b.name(s); if (!info.isA(name, 'BaseRailBlock')) continue;
      this.shape[s] = RAIL_SHAPES.indexOf(b.get(s, 'shape')!);
      this.kind[s] = info.isA(name, 'DetectorRailBlock') ? DETECTOR_RAIL : info.isA(name, 'PoweredRailBlock') ? (name === 'activator_rail' ? ACTIVATOR_RAIL : POWERED_RAIL) : RAIL;
      this.powered[s] = b.get(s, 'powered') === 'true' ? 1 : 0;
    }
  }
  isRail(x: number, y: number, z: number): boolean { return this.shape[this.sim.get(x, y, z)] >= 0; }
  /** BaseRailBlock.updateDir */
  private updateDir(s: number, x: number, y: number, z: number, first: boolean): number {
    return new RailState(this, x, y, z, s).place(this.sim.redstone.hasNeighborSignal(x, y, z), first, this.shape[s]).state;
  }
  /** PoweredRailBlock.findPoweredRailSignal: power travels along up to eight rails of the same kind */
  private findPoweredRailSignal(x: number, y: number, z: number, s: number, forward: boolean, depth: number): boolean {
    if (depth >= 8) return false;
    let checkBelow = true, shape = this.shape[s];
    switch (shape) {
      case NS: if (forward) z++; else z--; break;
      case EW: if (forward) x--; else x++; break;
      case AE: if (forward) x--; else { x++; y++; checkBelow = false; } shape = EW; break;
      case AW: if (forward) { x--; y++; checkBelow = false; } else x++; shape = EW; break;
      case AN: if (forward) z++; else { z--; y++; checkBelow = false; } shape = NS; break;
      case AS: if (forward) { z++; y++; checkBelow = false; } else z--; shape = NS; break;
    }
    const block = this.sim.blocks.stateBlock[s];
    return this.isSameRailWithPower(block, x, y, z, forward, depth, shape) ? true : checkBelow && this.isSameRailWithPower(block, x, y - 1, z, forward, depth, shape);
  }
  private isSameRailWithPower(block: number, x: number, y: number, z: number, forward: boolean, depth: number, dir: number): boolean {
    const sim = this.sim, s = sim.get(x, y, z);
    if (sim.blocks.stateBlock[s] !== block) return false;
    const mine = this.shape[s];
    if (dir === EW && (mine === NS || mine === AN || mine === AS)) return false;
    if (dir === NS && (mine === EW || mine === AE || mine === AW)) return false;
    if (!this.powered[s]) return false;
    return sim.redstone.hasNeighborSignal(x, y, z) ? true : this.findPoweredRailSignal(x, y, z, s, forward, depth + 1);
  }
  private searchBox(x: number, y: number, z: number): [number, number, number, number, number, number] { return [x + 0.2, y, z + 0.2, x + 1 - 0.2, y + 1 - 0.2, z + 1 - 0.2]; }
  /** DetectorRailBlock.checkPressed */
  private checkPressed(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, block = b.stateBlock[s];
    if (!sim.rules.canSurvive(s, x, y, z, sim) || b.stateBlock[sim.get(x, y, z)] !== block) return;
    const was = this.powered[s] === 1, q = this.searchBox(x, y, z), pressed = !!this.cartCount && this.cartCount(q[0], q[1], q[2], q[3], q[4], q[5]) > 0;
    if (pressed !== was) {
      const ns = b.with(s, 'powered', pressed ? 'true' : 'false');
      sim.setBlock(x, y, z, ns, 3);
      // updatePowerToConnected: the rails at both ends look at their power again
      for (const p of new RailState(this, x, y, z, ns).conns) { const cs = sim.get(p[0], p[1], p[2]); sim.neighborChangedWith(cs, p[0], p[1], p[2], b.stateBlock[cs]); }
      sim.updateNeighborsAt(x, y, z, block); sim.updateNeighborsAt(x, y - 1, z, block);
    }
    if (pressed) sim.scheduleBlockTick(x, y, z, block, 20);
    sim.updateNeighbourForOutputSignal(x, y, z, block);
  }
  behaviours(): Record<string, Behaviour> {
    const sim = this.sim, b = sim.blocks, sb = b.stateBlock, info = sim.info;
    const signalSource = (block: number) => (info.flags[b.base[block] + b.defOff[block]] & F.SIGNAL_SOURCE) !== 0;
    /** BaseRailBlock.updateState(state, level, pos, movedByPiston): find the neighbours, then look at the power */
    const placed = (s: number, x: number, y: number, z: number): number => {
      s = this.updateDir(s, x, y, z, true);
      if (this.kind[s] !== RAIL) sim.neighborChangedWith(s, x, y, z, sb[s]);
      return s;
    };
    /** the updateState(state, level, pos, block) of each rail class */
    const update = (s: number, x: number, y: number, z: number, block: number) => {
      const kind = this.kind[s];
      if (kind === RAIL) {
        if (signalSource(block) && new RailState(this, x, y, z, s).countPotentialConnections() === 3) this.updateDir(s, x, y, z, false);
      } else if (kind === POWERED_RAIL || kind === ACTIVATOR_RAIL) {
        const is = this.powered[s] === 1;
        const should = sim.redstone.hasNeighborSignal(x, y, z) || this.findPoweredRailSignal(x, y, z, s, true, 0) || this.findPoweredRailSignal(x, y, z, s, false, 0);
        if (should !== is) {
          sim.setBlock(x, y, z, b.with(s, 'powered', should ? 'true' : 'false'), 3);
          sim.updateNeighborsAt(x, y - 1, z, sb[s]);
          if (this.shape[s] >= AE && this.shape[s] <= AS) sim.updateNeighborsAt(x, y + 1, z, sb[s]);
        }
      }
    };
    /** Block.canSupportRigidBlock: a top face that carries rigid things */
    const sturdy = (x: number, y: number, z: number) => ((info.sturdy[sim.get(x, y, z)] >> (2 * 6 + 1)) & 1) === 1;
    const shouldBeRemoved = (x: number, y: number, z: number, shape: number): boolean => {
      if (!sturdy(x, y - 1, z)) return true;
      switch (shape) {
        case AE: return !sturdy(x + 1, y, z);
        case AW: return !sturdy(x - 1, y, z);
        case AN: return !sturdy(x, y, z - 1);
        case AS: return !sturdy(x, y, z + 1);
        default: return false;
      }
    };
    return {
      BaseRailBlock: {
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) placed(s, x, y, z); },
        neighbor: (s, x, y, z, block) => {
          if (sb[sim.get(x, y, z)] !== sb[s]) return;
          if (shouldBeRemoved(x, y, z, this.shape[s])) { sim.dropResources(s, x, y, z); sim.removeBlock(x, y, z); }
          else update(s, x, y, z, block);
        },
        onRemove: (s, x, y, z) => {
          if (sim.movedByPiston) return;
          if (this.shape[s] >= AE && this.shape[s] <= AS) sim.updateNeighborsAt(x, y + 1, z, sb[s]);
          if (this.kind[s] !== RAIL) { sim.updateNeighborsAt(x, y, z, sb[s]); sim.updateNeighborsAt(x, y - 1, z, sb[s]); }
        },
      },
      DetectorRailBlock: {
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) this.checkPressed(placed(s, x, y, z), x, y, z); },
        signal: (s) => (this.powered[s] ? 15 : 0),
        direct: (s, _x, _y, _z, dir) => (this.powered[s] && dir === 1 ? 15 : 0),
        inside: (s, x, y, z) => { if (!this.powered[s]) this.checkPressed(s, x, y, z); },
        tick: (s, x, y, z) => { if (this.powered[s]) this.checkPressed(s, x, y, z); },
        analog: (s, x, y, z) => {
          if (!this.powered[s] || !this.cartSignal) return 0;
          const q = this.searchBox(x, y, z), v = this.cartSignal(q[0], q[1], q[2], q[3], q[4], q[5]);
          return v < 0 ? 0 : v;
        },
      },
    };
  }
}
