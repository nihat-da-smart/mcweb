// PortalShape: the frame of obsidian around an empty space (2 to 21 wide, 3 to 21 high) that fire turns into a nether
// portal, and the check that keeps a portal whole (a portal block whose frame is no longer complete goes out).
import type { Blocks } from '../shared/blocks';
import { F, type StateInfo } from '../shared/stateinfo';

export interface PortalReader { get(x: number, y: number, z: number): number }
export type Axis = 'x' | 'z';
/** a portal's place: its axis, the bottom left inside corner, the inside size and how many portal blocks fill it */
export interface PortalShape { axis: Axis; right: number; count: number; bl: [number, number, number]; width: number; height: number }

const DX = [0, 0, 0, 0, -1, 1], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const SOUTH = 3, WEST = 4;

export class PortalShapes {
  /** BlockTags.NETHER_PORTAL_FRAME */
  frame: Uint8Array;
  /** PortalShape.isEmpty: air, fire and portal blocks */
  empty: Uint8Array;
  /** the nether portal block, and its two states */
  portal: number; portalX: number; portalZ: number;
  constructor(private blocks: Blocks, info: StateInfo, tag: (name: string) => Uint8Array) {
    this.frame = tag('nether_portal_frame');
    const fire = tag('fire'), n = info.count, empty = (this.empty = new Uint8Array(n));
    this.portal = blocks.has('nether_portal') ? blocks.block('nether_portal') : -1;
    for (let s = 0; s < n; s++) if ((info.flags[s] & F.AIR) || fire[s] || blocks.stateBlock[s] === this.portal) empty[s] = 1;
    this.portalX = this.portal >= 0 ? blocks.id('nether_portal', { axis: 'x' }) : -1;
    this.portalZ = this.portal >= 0 ? blocks.id('nether_portal', { axis: 'z' }) : -1;
  }
  isPortal(s: number) { return this.blocks.stateBlock[s] === this.portal; }
  axisOf(s: number): Axis { return this.blocks.get(s, 'axis') === 'z' ? 'z' : 'x'; }
  /** PortalShape.findAnyShape */
  findAny(R: PortalReader, minY: number, x: number, y: number, z: number, axis: Axis): PortalShape {
    const right = axis === 'x' ? WEST : SOUTH;
    const bl = this.bottomLeft(R, minY, right, x, y, z);
    if (!bl) return { axis, right, count: 0, bl: [x, y, z], width: 0, height: 0 };
    const w = this.untilEdge(R, bl[0], bl[1], bl[2], right), width = w >= 2 && w <= 21 ? w : 0;
    if (width === 0) return { axis, right, count: 0, bl, width: 0, height: 0 };
    const count = { n: 0 }, h = this.untilTop(R, bl, right, width, count);
    const height = h >= 3 && h <= 21 && this.hasTop(R, bl, right, width, h) ? h : 0;
    return { axis, right, count: count.n, bl, width, height };
  }
  /** PortalShape.findEmptyPortalShape: a valid frame with nothing in it, along the preferred axis first */
  findEmpty(R: PortalReader, minY: number, x: number, y: number, z: number, preferred: Axis): PortalShape | null {
    for (const axis of [preferred, preferred === 'x' ? 'z' : 'x'] as Axis[]) { const s = this.findAny(R, minY, x, y, z, axis); if (this.isValid(s) && s.count === 0) return s; }
    return null;
  }
  isValid(s: PortalShape) { return s.width >= 2 && s.width <= 21 && s.height >= 3 && s.height <= 21; }
  isComplete(s: PortalShape) { return this.isValid(s) && s.count === s.width * s.height; }
  /** the positions PortalShape.createPortalBlocks fills (BlockPos.betweenClosed of the two corners) */
  positions(s: PortalShape): [number, number, number][] {
    const [x0, y0, z0] = s.bl, x1 = x0 + DX[s.right] * (s.width - 1), z1 = z0 + DZ[s.right] * (s.width - 1), y1 = y0 + s.height - 1, out: [number, number, number][] = [];
    for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) for (let y = y0; y <= y1; y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push([x, y, z]);
    return out;
  }
  private bottomLeft(R: PortalReader, minY: number, right: number, x: number, y: number, z: number): [number, number, number] | null {
    const lowest = Math.max(minY, y - 21);
    while (y > lowest && this.empty[R.get(x, y - 1, z)]) y--;
    const left = OPP[right], edge = this.untilEdge(R, x, y, z, left) - 1;
    return edge < 0 ? null : [x + DX[left] * edge, y, z + DZ[left] * edge];
  }
  /** PortalShape.getDistanceUntilEdgeAboveFrame: empty blocks on a frame floor up to a frame wall */
  private untilEdge(R: PortalReader, x: number, y: number, z: number, dir: number): number {
    for (let w = 0; w <= 21; w++) {
      const px = x + DX[dir] * w, pz = z + DZ[dir] * w, s = R.get(px, y, pz);
      if (!this.empty[s]) { if (this.frame[s]) return w; break; }
      if (!this.frame[R.get(px, y - 1, pz)]) break;
    }
    return 0;
  }
  private hasTop(R: PortalReader, bl: number[], right: number, width: number, height: number): boolean {
    for (let i = 0; i < width; i++) if (!this.frame[R.get(bl[0] + DX[right] * i, bl[1] + height, bl[2] + DZ[right] * i)]) return false;
    return true;
  }
  private untilTop(R: PortalReader, bl: number[], right: number, width: number, count: { n: number }): number {
    for (let h = 0; h < 21; h++) {
      const y = bl[1] + h;
      if (!this.frame[R.get(bl[0] - DX[right], y, bl[2] - DZ[right])]) return h;
      if (!this.frame[R.get(bl[0] + DX[right] * width, y, bl[2] + DZ[right] * width)]) return h;
      for (let i = 0; i < width; i++) {
        const s = R.get(bl[0] + DX[right] * i, y, bl[2] + DZ[right] * i);
        if (!this.empty[s]) return h;
        if (this.isPortal(s)) count.n++;
      }
    }
    return 21;
  }
}
