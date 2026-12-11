// ShelfBlock with SideChainPartBlock: a shelf turns powered with redstone, and a powered shelf joins the powered shelves at
// its sides that face the same way, three in a row at most (left, center and right parts); it parts from them when its
// power goes. A comparator behind a shelf reads which of its three places hold something (one bit each).
import type { Sim, Behaviour } from './sim';

type Part = 'unconnected' | 'right' | 'center' | 'left';
/** Direction.getClockWise as a step (the left of a shelf); the right is the other way */
const CW: Record<string, [number, number]> = { north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1] };
/** SideChainPart.whenConnectedToTheRight and the rest */
const toRight = (p: Part): Part => (p === 'unconnected' || p === 'left' ? 'left' : 'center');
const toLeft = (p: Part): Part => (p === 'unconnected' || p === 'right' ? 'right' : 'center');
const offRight = (p: Part): Part => (p === 'unconnected' || p === 'left' ? 'unconnected' : 'right');
const offLeft = (p: Part): Part => (p === 'unconnected' || p === 'right' ? 'unconnected' : 'left');
const MAX = 3;
/** the direction a comparator behind a shelf reads it from, by its facing (the index of Direction in the redstone code) */
const BACK: Record<string, number> = { north: 3, south: 2, west: 5, east: 4 };

interface Neighbor { x: number; y: number; z: number; part: Part | null }

export class Shelves {
  constructor(private sim: Sim) {}
  private isShelf(s: number): boolean { return this.sim.info.isA(this.sim.blocks.name(s), 'ShelfBlock'); }
  /** ShelfBlock.isConnectable: a wooden shelf with power */
  private connectable(s: number): boolean { return this.isShelf(s) && this.sim.blocks.get(s, 'powered') === 'true'; }
  private part(s: number): Part { return (this.sim.blocks.get(s, 'side_chain') as Part) ?? 'unconnected'; }
  /** SideChainPartBlock.Neighbors: the shelf `steps` to the left (or right) when it can join this one */
  private neighbor(x: number, y: number, z: number, facing: string, left: boolean, steps: number): Neighbor {
    const c = CW[facing] ?? [0, 0], k = left ? steps : -steps, nx = x + c[0] * k, nz = z + c[1] * k, s = this.sim.get(nx, y, nz);
    const ok = this.connectable(s) && this.sim.blocks.get(s, 'facing') === facing;
    return { x: nx, y, z: nz, part: ok ? this.part(s) : null };
  }
  /** SideChainPartBlock.setPart */
  private setPart(x: number, y: number, z: number, p: Part) {
    const s = this.sim.get(x, y, z);
    if (this.isShelf(s) && this.part(s) !== p) this.sim.setBlock(x, y, z, this.sim.blocks.with(s, 'side_chain', p), 3);
  }
  /** SideChainPartBlock.getAllBlocksConnectedTo: the row this shelf is part of, from its left end to its right end */
  connected(x: number, y: number, z: number): number[][] {
    const s = this.sim.get(x, y, z); if (!this.connectable(s)) return [];
    const f = this.sim.blocks.get(s, 'facing')!, out: number[][] = [[x, y, z]];
    for (const [left, end] of [[true, 'left'], [false, 'right']] as const) {
      for (let i = 1; i < MAX; i++) {
        const n = this.neighbor(x, y, z, f, left, i);
        if (n.part && (n.part === 'center' || n.part === end)) { if (left) out.unshift([n.x, n.y, n.z]); else out.push([n.x, n.y, n.z]); }
        if (n.part !== 'center') break;
      }
    }
    return out;
  }
  /** SideChainPartBlock.updateNeighborsAfterPoweringDown: the shelves beside it let go of it */
  private poweredDown(s: number, x: number, y: number, z: number) {
    const f = this.sim.blocks.get(s, 'facing')!, l = this.neighbor(x, y, z, f, true, 1), r = this.neighbor(x, y, z, f, false, 1);
    if (l.part) this.setPart(l.x, l.y, l.z, offRight(l.part));
    if (r.part) this.setPart(r.x, r.y, r.z, offLeft(r.part));
  }
  /** SideChainPartBlock.updateSelfAndNeighborsOnPoweringUp: it joins the rows beside it while the whole stays within three */
  private poweredUp(s: number, x: number, y: number, z: number, old: number) {
    if (!this.connectable(s)) return;
    // isBeingUpdatedByNeighbor: a part a neighbour has just set is left as it is
    if (this.part(s) !== 'unconnected' || (this.connectable(old) && this.part(old) !== 'unconnected')) return;
    const f = this.sim.blocks.get(s, 'facing')!, l = this.neighbor(x, y, z, f, true, 1), r = this.neighbor(x, y, z, f, false, 1);
    const leftLen = l.part ? this.connected(l.x, l.y, l.z).length : 0, rightLen = r.part ? this.connected(r.x, r.y, r.z).length : 0;
    let mine: Part = 'unconnected', len = 1;
    if (leftLen > 0 && len + leftLen <= MAX) { mine = toLeft(mine); this.setPart(l.x, l.y, l.z, toRight(l.part!)); len += leftLen; }
    if (rightLen > 0 && len + rightLen <= MAX) { mine = toRight(mine); this.setPart(r.x, r.y, r.z, toLeft(r.part!)); }
    this.setPart(x, y, z, mine);
  }
  behaviours(): Record<string, Behaviour> {
    const sim = this.sim, b = sim.blocks;
    return {
      ShelfBlock: {
        // neighborChanged: the shelf follows its power (losing it, it leaves its row), with a sound and a game event
        neighbor: (s, x, y, z) => {
          const signal = sim.redstone.hasNeighborSignal(x, y, z);
          if ((b.get(s, 'powered') === 'true') === signal) return;
          let ns = b.with(s, 'powered', String(signal));
          if (!signal) ns = b.with(ns, 'side_chain', 'unconnected');
          sim.setBlock(x, y, z, ns, 3);
          sim.sound(signal ? 'block.shelf.activate' : 'block.shelf.deactivate', x, y, z);
          sim.gameEvent?.(signal ? 'block_activate' : 'block_deactivate', x + 0.5, y + 0.5, z + 0.5, null, ns);
        },
        onPlace: (s, x, y, z, old) => { if (b.get(s, 'powered') === 'true') this.poweredUp(s, x, y, z, old); else this.poweredDown(s, x, y, z); },
        // affectNeighborsAfterRemoval: comparators hear of it, and its row lets go
        onRemove: (s, x, y, z) => { sim.updateNeighbourForOutputSignal(x, y, z, b.stateBlock[s]); this.poweredDown(s, x, y, z); },
        // getAnalogOutputSignal: only for a comparator at its back
        analog: (s, x, y, z, dir) => (dir === BACK[b.get(s, 'facing')!] && sim.shelfSignal ? sim.shelfSignal(x, y, z) : 0),
      },
    };
  }
  /** ShelfBlock.getStateForPlacement: powered when placed next to power */
  placement(s: number, x: number, y: number, z: number): number { return this.isShelf(s) ? this.sim.blocks.with(s, 'powered', String(this.sim.redstone.hasNeighborSignal(x, y, z))) : s; }
}
