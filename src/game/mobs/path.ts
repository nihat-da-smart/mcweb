// Path finding for walking mobs: ports of PathType, Node, Target, Path, BinaryHeap, PathFinder and WalkNodeEvaluator.
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';

// PathType ids and their default malus
export const enum PT {
  BLOCKED, OPEN, WALKABLE, WALKABLE_DOOR, DROP_DOWN, POWDER_SNOW, ON_TOP_OF_POWDER_SNOW, FENCE, LAVA, WATER, WATER_BORDER, RAIL, UNPASSABLE_RAIL, FIRE_IN_NEIGHBOR, FIRE,
  DAMAGING_IN_NEIGHBOR, DAMAGING, DOOR_OPEN, DOOR_WOOD_CLOSED, DOOR_IRON_CLOSED, BREACH, LEAVES, STICKY, AVOID_IN_AIR, DAMAGE_CAUTIOUS, ON_TOP_OF_DROP_DOWN, BIG_MOBS_CLOSE_TO_DANGER,
}
/** PathType.blockTag (26.4): the path types a block tag decides, in the order PathType.isForState is asked */
const PT_TAGS: [number, string][] = [
  [PT.OPEN, 'open'], [PT.DROP_DOWN, 'drop_down'], [PT.POWDER_SNOW, 'powder_snow'], [PT.RAIL, 'rails'], [PT.DAMAGING, 'damaging'], [PT.LEAVES, 'leaves'],
  [PT.STICKY, 'sticky'], [PT.AVOID_IN_AIR, 'avoid_in_air'], [PT.DAMAGE_CAUTIOUS, 'damage_cautious'],
];
export const PT_MALUS = [-1, 0, 0, 0, 0, -1, 0, -1, -1, 8, 8, 0, -1, 8, 16, 8, -1, 0, -1, -1, 4, -1, 8, 0, 0, 0, 4];
const f32 = Math.fround;

export class Node {
  heapIdx = -1; g = 0; h = 0; f = 0; cameFrom: Node | null = null; closed = false; walkedDistance = 0; costMalus = 0; type: number = PT.BLOCKED;
  constructor(public x: number, public y: number, public z: number) {}
  static hash(x: number, y: number, z: number): number { return (y & 0xff) | ((x & 32767) << 8) | ((z & 32767) << 24) | (x < 0 ? -2147483648 : 0) | (z < 0 ? 32768 : 0); }
  distanceTo(o: { x: number; y: number; z: number }): number { const xd = o.x - this.x, yd = o.y - this.y, zd = o.z - this.z; return f32(Math.sqrt(f32(xd * xd + yd * yd + zd * zd))); }
  distanceManhattan(o: { x: number; y: number; z: number }): number { return Math.abs(o.x - this.x) + Math.abs(o.y - this.y) + Math.abs(o.z - this.z); }
  cloneAndMove(x: number, y: number, z: number): Node {
    const n = new Node(x, y, z); n.heapIdx = this.heapIdx; n.g = this.g; n.h = this.h; n.f = this.f; n.cameFrom = this.cameFrom; n.closed = this.closed;
    n.walkedDistance = this.walkedDistance; n.costMalus = this.costMalus; n.type = this.type; return n;
  }
}
export class Target extends Node {
  bestHeuristic = Infinity; bestNode: Node | null = null; reached = false;
  updateBest(h: number, n: Node) { if (h < this.bestHeuristic) { this.bestHeuristic = h; this.bestNode = n; } }
}
export class Path {
  nextNodeIndex = 0; distToTarget: number;
  constructor(public nodes: Node[], public target: [number, number, number], public reached: boolean) {
    this.distToTarget = nodes.length ? nodes[nodes.length - 1].distanceManhattan({ x: target[0], y: target[1], z: target[2] }) : Infinity;
  }
  advance() { this.nextNodeIndex++; }
  isDone(): boolean { return this.nextNodeIndex >= this.nodes.length; }
  get count(): number { return this.nodes.length; }
  get endNode(): Node | null { return this.nodes.length ? this.nodes[this.nodes.length - 1] : null; }
  get nextNode(): Node { return this.nodes[this.nextNodeIndex]; }
  /** Path.getEntityPosAtNode: the centre of the columns the mob covers */
  entityPosAt(width: number, index: number): [number, number, number] { const n = this.nodes[index], o = Math.trunc(f32(width + 1)) * 0.5; return [n.x + o, n.y, n.z + o]; }
  nextEntityPos(width: number): [number, number, number] { return this.entityPosAt(width, this.nextNodeIndex); }
  sameAs(o: Path | null): boolean {
    if (!o || o.nodes.length !== this.nodes.length) return false;
    for (let i = 0; i < this.nodes.length; i++) { const a = this.nodes[i], b = o.nodes[i]; if (a.x !== b.x || a.y !== b.y || a.z !== b.z) return false; }
    return true;
  }
}
export class BinaryHeap {
  private heap: (Node | null)[] = new Array(128).fill(null); size = 0;
  insert(node: Node) { if (this.size === this.heap.length) this.heap.length = this.size << 1; this.heap[this.size] = node; node.heapIdx = this.size; this.upHeap(this.size++); }
  clear() { this.size = 0; }
  pop(): Node {
    const popped = this.heap[0]!; this.heap[0] = this.heap[--this.size]; this.heap[this.size] = null;
    if (this.size > 0) this.downHeap(0);
    popped.heapIdx = -1; return popped;
  }
  changeCost(node: Node, cost: number) { const old = node.f; node.f = cost; if (cost < old) this.upHeap(node.heapIdx); else this.downHeap(node.heapIdx); }
  private upHeap(idx: number) {
    const node = this.heap[idx]!, cost = node.f;
    while (idx > 0) { const pi = (idx - 1) >> 1, parent = this.heap[pi]!; if (!(cost < parent.f)) break; this.heap[idx] = parent; parent.heapIdx = idx; idx = pi; }
    this.heap[idx] = node; node.heapIdx = idx;
  }
  private downHeap(idx: number) {
    const node = this.heap[idx]!, cost = node.f;
    for (;;) {
      const li = 1 + (idx << 1), ri = li + 1; if (li >= this.size) break;
      const left = this.heap[li]!, lc = left.f; let right: Node | null = null, rc = Infinity;
      if (ri < this.size) { right = this.heap[ri]!; rc = right.f; }
      if (lc < rc) { if (!(lc < cost)) break; this.heap[idx] = left; left.heapIdx = idx; idx = li; }
      else { if (!(rc < cost)) break; this.heap[idx] = right; right!.heapIdx = idx; idx = ri; }
    }
    this.heap[idx] = node; node.heapIdx = idx;
  }
}

/** what the path finder reads from the world */
export interface PathLevel { getState(x: number, y: number, z: number): number; minY: number; }
/** what it reads from the mob */
export interface PathMob {
  x: number; y: number; z: number; onGround: boolean; width: number; height: number; inWater: boolean;
  maxUpStep(): number; malus(type: number): number; maxFallDistance(): number; box(): number[];
  /** Mob.setPathfindingMalus: the mob's own costs (AmphibiousNodeEvaluator changes some while it searches) */
  malusOverride?: Map<number, number>;
}

/**
 * WalkNodeEvaluator.getPathTypeFromState for every block state (26.4): first the path types the block tags of pathfinding
 * decide (air is open; trapdoors, lily pads and big dripleaf drop down; powder snow; rails; cactus and berry bushes hurt;
 * leaves; honey sticks; cocoa is to be avoided in the air; wither roses and speleothems call for care), then lava, what burns,
 * doors, fences, walls and shut gates, what cannot be walked through, water
 */
export function pathTypes(blocks: Blocks, info: StateInfo, tags: Record<string, string[]>): Uint8Array {
  const out = new Uint8Array(info.count), set = (t: string) => blocks.stateSet(tags['minecraft:' + t] ?? []);
  const fire = set('fire'), fences = set('fences'), walls = set('walls'), tagged = PT_TAGS.map(([t, n]) => [t, set('pathfinding/' + n)] as const);
  for (let s = 0; s < info.count; s++) {
    const name = blocks.name(s), fl = info.fluid[s] & 3, is = (c: string) => info.isA(name, c);
    let t = -1;
    for (const [pt, st] of tagged) if (st[s]) { t = pt; break; }
    if (t >= 0) { out[s] = t; continue; }
    if (fl === 2) t = PT.LAVA;
    // (NodeEvaluator.isBurningBlock)
    else if (fire[s] || name === 'lava' || name === 'magma_block' || name === 'lava_cauldron' || (is('CampfireBlock') && blocks.get(s, 'lit') === 'true')) t = PT.FIRE;
    else if (is('DoorBlock')) t = blocks.get(s, 'open') === 'true' ? PT.DOOR_OPEN : info.extras[name]?.hand === false ? PT.DOOR_IRON_CLOSED : PT.DOOR_WOOD_CLOSED;
    else if (fences[s] || walls[s] || (is('FenceGateBlock') && blocks.get(s, 'open') !== 'true')) t = PT.FENCE;
    else if (!(info.flags[s] & F.PATH_LAND)) t = PT.BLOCKED;
    else t = fl === 1 ? PT.WATER : PT.OPEN;
    out[s] = t;
  }
  return out;
}

const HX = [0, 1, 0, -1], HZ = [-1, 0, 1, 0]; // Direction.Plane.HORIZONTAL: north, east, south, west
// Direction.get2DDataValue: south 0, west 1, north 2, east 3
const D2 = [2, 3, 0, 1];

export class WalkNodeEvaluator implements NodeEvaluator {
  canPassDoors = true; canOpenDoors = false; canFloat = false; canWalkOverFences = false;
  private nodes = new Map<number, Node>(); private typeCache = new Map<number, number>(); private collisionCache = new Map<string, boolean>();
  protected level!: PathLevel; protected mob!: PathMob; private ew = 1; private eh = 1; private ed = 1; private mobX = 0; private mobY = 0; private mobZ = 0;
  private reusable: (Node | null)[] = [null, null, null, null];
  constructor(protected info: StateInfo, protected types: Uint8Array, private noCollision: (box: number[]) => boolean) {}
  prepare(level: PathLevel, mob: PathMob) {
    this.level = level; this.mob = mob; this.nodes.clear();
    this.ew = Math.floor(f32(mob.width + 1)); this.eh = Math.floor(f32(mob.height + 1)); this.ed = this.ew;
    this.mobX = Math.floor(mob.x); this.mobY = Math.floor(mob.y); this.mobZ = Math.floor(mob.z);
  }
  done() { this.typeCache.clear(); this.collisionCache.clear(); }
  protected node(x: number, y: number, z: number): Node { const h = Node.hash(x, y, z); let n = this.nodes.get(h); if (!n) { n = new Node(x, y, z); this.nodes.set(h, n); } return n; }
  private raw(x: number, y: number, z: number): number { return this.types[this.level.getState(x, y, z)]; }
  target(x: number, y: number, z: number): Target { return new Target(Math.floor(x), Math.floor(y), Math.floor(z)); }

  getStart(): Node {
    const mob = this.mob, lvl = this.level, info = this.info, bx = Math.floor(mob.x), bz = Math.floor(mob.z);
    let startY = Math.floor(mob.y), state = lvl.getState(bx, startY, bz);
    if (this.canFloat && mob.inWater) {
      while ((info.fluid[state] & 3) === 1) state = lvl.getState(bx, ++startY, bz);
      startY--;
    } else if (mob.onGround) startY = Math.floor(mob.y + 0.5);
    else {
      let y = Math.floor(mob.y + 1);
      while (y > lvl.minY) {
        startY = y; y--;
        const below = lvl.getState(bx, y, bz);
        if (!(info.flags[below] & F.AIR) && !(info.flags[below] & F.PATH_LAND)) break;
      }
    }
    if (!this.canStartAt(bx, startY, bz)) {
      const b = mob.box();
      for (const [cx, cz] of [[b[0], b[2]], [b[0], b[5]], [b[3], b[2]], [b[3], b[5]]]) if (this.canStartAt(Math.floor(cx), startY, Math.floor(cz))) return this.startNode(Math.floor(cx), startY, Math.floor(cz));
    }
    return this.startNode(bx, startY, bz);
  }
  protected startNode(x: number, y: number, z: number): Node { const n = this.node(x, y, z); n.type = this.cached(x, y, z); n.costMalus = this.mob.malus(n.type); return n; }
  private canStartAt(x: number, y: number, z: number): boolean { const t = this.cached(x, y, z); return t !== PT.OPEN && this.mob.malus(t) >= 0; }

  getNeighbors(out: Node[], pos: Node): number {
    let p = 0, jumpSize = 0;
    const above = this.cached(pos.x, pos.y + 1, pos.z), current = this.cached(pos.x, pos.y, pos.z);
    if (this.mob.malus(above) >= 0 && current !== PT.STICKY) jumpSize = Math.floor(Math.max(1, this.mob.maxUpStep()));
    const posHeight = this.floorLevel(pos.x, pos.y, pos.z);
    for (let d = 0; d < 4; d++) {
      const n = this.findAcceptedNode(pos.x + HX[d], pos.y, pos.z + HZ[d], jumpSize, posHeight, d, current);
      this.reusable[D2[d]] = n;
      if (n && !n.closed && (n.costMalus >= 0 || pos.costMalus < 0)) out[p++] = n;
    }
    for (let d = 0; d < 4; d++) {
      const d2 = (d + 1) & 3;
      if (this.diagonalValid(pos, this.reusable[D2[d]], this.reusable[D2[d2]])) {
        const n = this.findAcceptedNode(pos.x + HX[d] + HX[d2], pos.y, pos.z + HZ[d] + HZ[d2], jumpSize, posHeight, d, current);
        if (n && !n.closed && n.type !== PT.WALKABLE_DOOR && n.costMalus >= 0) out[p++] = n;
      }
    }
    return p;
  }
  private diagonalValid(pos: Node, ew: Node | null, ns: Node | null): boolean {
    if (!ns || !ew || ns.y > pos.y || ew.y > pos.y) return false;
    if (ew.type === PT.WALKABLE_DOOR || ns.type === PT.WALKABLE_DOOR) return false;
    if (this.mob.width > 1 && (ew.costMalus > 0 || ns.costMalus > 0)) return false;
    const posts = ns.type === PT.FENCE && ew.type === PT.FENCE && this.mob.width < 0.5;
    return (ns.y < pos.y || ns.costMalus >= 0 || posts) && (ew.y < pos.y || ew.costMalus >= 0 || posts);
  }
  private static partial(t: number): boolean { return t === PT.FENCE || t === PT.DOOR_WOOD_CLOSED || t === PT.DOOR_IRON_CLOSED; }
  private canReachWithoutCollision(to: Node): boolean {
    let b = this.mob.box(); const m = this.mob, xs = b[3] - b[0], ys = b[4] - b[1], zs = b[5] - b[2];
    let dx = to.x - m.x + xs / 2, dy = to.y - m.y + ys / 2, dz = to.z - m.z + zs / 2;
    const steps = Math.ceil(Math.hypot(dx, dy, dz) / ((xs + ys + zs) / 3)), sc = f32(1 / steps);
    dx *= sc; dy *= sc; dz *= sc;
    for (let i = 1; i <= steps; i++) { b = [b[0] + dx, b[1] + dy, b[2] + dz, b[3] + dx, b[4] + dy, b[5] + dz]; if (this.hasCollisions(b)) return false; }
    return true;
  }
  /** WalkNodeEvaluator.getFloorLevel: the top of the collision shape below (or the water surface for swimmers) */
  floorLevel(x: number, y: number, z: number): number {
    const info = this.info;
    if (this.canFloat && (info.fluid[this.level.getState(x, y, z)] & 3) === 1) return y + 0.5;
    return floorLevel(this.level, info, x, y, z);
  }
  /** WalkNodeEvaluator.isAmphibious: water is a place to be, not something to look below */
  protected amphibious(): boolean { return false; }
  /** `dir` is the horizontal direction of the step (HX, HZ), -1 for a step up or down */
  protected findAcceptedNode(x: number, y: number, z: number, jumpSize: number, nodeHeight: number, dir: number, current: number): Node | null {
    let best: Node | null = null;
    const maxY = this.floorLevel(x, y, z);
    if (maxY - nodeHeight > Math.max(1.125, this.mob.maxUpStep())) return null;
    const type = this.cached(x, y, z), cost = this.mob.malus(type);
    if (cost >= 0) best = this.nodeMax(x, y, z, type, cost);
    if (WalkNodeEvaluator.partial(current) && best && best.costMalus >= 0 && !this.canReachWithoutCollision(best)) best = null;
    if (type === PT.WALKABLE) return best;
    if ((!best || best.costMalus < 0) && jumpSize > 0 && (type !== PT.FENCE || this.canWalkOverFences) && type !== PT.UNPASSABLE_RAIL && type !== PT.DROP_DOWN && type !== PT.POWDER_SNOW) {
      best = this.tryJumpOn(x, y, z, jumpSize, nodeHeight, dir, current);
    } else if (!this.amphibious() && type === PT.WATER && !this.canFloat) {
      // tryFindFirstNonWaterBelow
      let yy = y - 1;
      while (yy > this.level.minY) { const t = this.cached(x, yy, z); if (t !== PT.WATER) return best; best = this.nodeMax(x, yy, z, t, this.mob.malus(t)); yy--; }
    } else if (type === PT.OPEN) {
      best = this.firstGroundBelow(x, y, z);
    } else if (WalkNodeEvaluator.partial(type) && !best) {
      best = this.node(x, y, z); best.closed = true; best.type = type; best.costMalus = PT_MALUS[type];
    }
    return best;
  }
  private nodeMax(x: number, y: number, z: number, type: number, cost: number): Node { const n = this.node(x, y, z); n.type = type; n.costMalus = Math.max(n.costMalus, cost); return n; }
  private blocked(x: number, y: number, z: number): Node { const n = this.node(x, y, z); n.type = PT.BLOCKED; n.costMalus = -1; return n; }
  private tryJumpOn(x: number, y: number, z: number, jumpSize: number, nodeHeight: number, dir: number, current: number): Node | null {
    const above = this.findAcceptedNode(x, y + 1, z, jumpSize - 1, nodeHeight, dir, current);
    if (!above) return null;
    if (this.mob.width >= 1) return above;
    if (above.type !== PT.OPEN && above.type !== PT.WALKABLE) return above;
    const cx = x - (dir >= 0 ? HX[dir] : 0) + 0.5, cz = z - (dir >= 0 ? HZ[dir] : 0) + 0.5, hw = this.mob.width / 2;
    const grow = [cx - hw, this.floorLevel(Math.floor(cx), y + 1, Math.floor(cz)) + 0.001, cz - hw, cx + hw, this.mob.height + this.floorLevel(above.x, above.y, above.z) - 0.002, cz + hw];
    return this.hasCollisions(grow) ? null : above;
  }
  private firstGroundBelow(x: number, y: number, z: number): Node {
    for (let cy = y - 1; cy >= this.level.minY; cy--) {
      if (y - cy > this.mob.maxFallDistance()) return this.blocked(x, cy, z);
      const t = this.cached(x, cy, z), cost = this.mob.malus(t);
      if (t !== PT.OPEN) return cost >= 0 ? this.nodeMax(x, cy, z, t, cost) : this.blocked(x, cy, z);
    }
    return this.blocked(x, y, z);
  }
  private hasCollisions(b: number[]): boolean {
    const k = b.join(','); let v = this.collisionCache.get(k);
    if (v === undefined) { v = !this.noCollision(b); this.collisionCache.set(k, v); }
    return v;
  }
  protected cached(x: number, y: number, z: number): number {
    // positions are keyed relative to the mob (searches stay within a few hundred blocks of it)
    const k = ((x - this.mobX + 4096) * 8192 + (z - this.mobZ + 4096)) * 4096 + (y + 2048); let t = this.typeCache.get(k);
    if (t === undefined) { t = this.typeOfMob(x, y, z); this.typeCache.set(k, t); }
    return t;
  }
  /** WalkNodeEvaluator.getPathTypeOfMob: the worst type inside the columns the mob covers */
  typeOfMob(x: number, y: number, z: number): number {
    const mob = this.mob; let mask = 0, count = 0, single = 0;
    for (let dx = 0; dx < this.ew; dx++) for (let dy = 0; dy < this.eh; dy++) for (let dz = 0; dz < this.ed; dz++) {
      let t = this.pathType(x + dx, y + dy, z + dz);
      if (t === PT.DOOR_WOOD_CLOSED && this.canOpenDoors && this.canPassDoors) t = PT.WALKABLE_DOOR;
      if (t === PT.DOOR_OPEN && !this.canPassDoors) t = PT.BLOCKED;
      if (t === PT.RAIL && this.pathType(this.mobX, this.mobY, this.mobZ) !== PT.RAIL && this.pathType(this.mobX, this.mobY - 1, this.mobZ) !== PT.RAIL) t = PT.UNPASSABLE_RAIL;
      if (!(mask & (1 << t))) { mask |= 1 << t; count++; single = t; }
    }
    if (count === 1) return single;
    if (mask & (1 << PT.FENCE)) return PT.FENCE;
    if (mask & (1 << PT.UNPASSABLE_RAIL)) return PT.UNPASSABLE_RAIL;
    let worst: number = PT.BLOCKED, worstMalus = mob.malus(worst);
    // EnumSet iteration: ordinal order
    for (let t = 0; t < 27; t++) {
      if (!(mask & (1 << t))) continue;
      const m = mob.malus(t);
      if (m < 0) return t;
      if (m >= worstMalus) { worstMalus = m; worst = t; }
    }
    const cur = this.pathType(x, y, z);
    if (this.ew > 1) return mob.malus(cur) < worstMalus && mob.malus(PT.BIG_MOBS_CLOSE_TO_DANGER) < worstMalus ? PT.BIG_MOBS_CLOSE_TO_DANGER : worst;
    return cur === PT.OPEN && worst !== PT.OPEN && worstMalus === 0 ? PT.OPEN : worst;
  }
  /** WalkNodeEvaluator.getPathTypeStatic */
  pathType(x: number, y: number, z: number): number { return pathTypeAt(this.level, this.types, x, y, z); }
}
/**
 * FlyNodeEvaluator (parrots): through the air in all 26 directions, a diagonal only when the straight ways beside it are
 * passable; open air over the ground counts as walkable (and costs a little more each time it is taken)
 */
export class FlyNodeEvaluator extends WalkNodeEvaluator {
  getStart(): Node {
    const mob = this.mob, lvl = this.level, info = this.info, bx = Math.floor(mob.x), bz = Math.floor(mob.z);
    let y: number;
    if (this.canFloat && mob.inWater) { y = Math.floor(mob.y); for (let st = lvl.getState(bx, y, bz); (info.fluid[st] & 3) === 1 && info.flags[st] & F.LIQUID; st = lvl.getState(bx, y, bz)) y++; }
    else y = Math.floor(mob.y + 0.5);
    if (!this.canStartAt2(bx, y, bz)) {
      // iteratePathfindingStartNodeCandidatePositions: ten random blocks in the box grown to 1.1 a side
      const b = mob.box(), px = Math.max(0, 1.1 - (b[3] - b[0])), py = Math.max(0, 1.1 - (b[4] - b[1])), pz = Math.max(0, 1.1 - (b[5] - b[2]));
      const x0 = Math.floor(b[0] - px), y0 = Math.floor(b[1] - py), z0 = Math.floor(b[2] - pz), x1 = Math.floor(b[3] + px), y1 = Math.floor(b[4] + py), z1 = Math.floor(b[5] + pz);
      for (let i = 0; i < 10; i++) {
        const cx = x0 + Math.floor(Math.random() * (x1 - x0 + 1)), cy = y0 + Math.floor(Math.random() * (y1 - y0 + 1)), cz = z0 + Math.floor(Math.random() * (z1 - z0 + 1));
        if (this.canStartAt2(cx, cy, cz)) return this.startNode(cx, cy, cz);
      }
    }
    return this.startNode(bx, y, bz);
  }
  private canStartAt2(x: number, y: number, z: number): boolean { return this.mob.malus(this.cached(x, y, z)) >= 0; }
  getNeighbors(out: Node[], pos: Node): number {
    let c = 0; const x = pos.x, y = pos.y, z = pos.z, ok = (n: Node | null) => !!n && n.costMalus >= 0, open = (n: Node | null) => !!n && !n.closed;
    const add = (n: Node | null, cond: boolean) => { if (open(n) && cond) out[c++] = n!; };
    const S = this.accept(x, y, z + 1), W = this.accept(x - 1, y, z), E = this.accept(x + 1, y, z), N = this.accept(x, y, z - 1), U = this.accept(x, y + 1, z), D = this.accept(x, y - 1, z);
    add(S, true); add(W, true); add(E, true); add(N, true); add(U, true); add(D, true);
    const SU = this.accept(x, y + 1, z + 1); add(SU, ok(S) && ok(U));
    const WU = this.accept(x - 1, y + 1, z); add(WU, ok(W) && ok(U));
    const EU = this.accept(x + 1, y + 1, z); add(EU, ok(E) && ok(U));
    const NU = this.accept(x, y + 1, z - 1); add(NU, ok(N) && ok(U));
    const SD = this.accept(x, y - 1, z + 1); add(SD, ok(S) && ok(D));
    const WD = this.accept(x - 1, y - 1, z); add(WD, ok(W) && ok(D));
    const ED = this.accept(x + 1, y - 1, z); add(ED, ok(E) && ok(D));
    const ND = this.accept(x, y - 1, z - 1); add(ND, ok(N) && ok(D));
    const NE = this.accept(x + 1, y, z - 1); add(NE, ok(N) && ok(E));
    const SE = this.accept(x + 1, y, z + 1); add(SE, ok(S) && ok(E));
    const NW = this.accept(x - 1, y, z - 1); add(NW, ok(N) && ok(W));
    const SW = this.accept(x - 1, y, z + 1); add(SW, ok(S) && ok(W));
    add(this.accept(x + 1, y + 1, z - 1), ok(NE) && ok(N) && ok(E) && ok(U) && ok(NU) && ok(EU));
    add(this.accept(x + 1, y + 1, z + 1), ok(SE) && ok(S) && ok(E) && ok(U) && ok(SU) && ok(EU));
    add(this.accept(x - 1, y + 1, z - 1), ok(NW) && ok(N) && ok(W) && ok(U) && ok(NU) && ok(WU));
    add(this.accept(x - 1, y + 1, z + 1), ok(SW) && ok(S) && ok(W) && ok(U) && ok(SU) && ok(WU));
    add(this.accept(x + 1, y - 1, z - 1), ok(NE) && ok(N) && ok(E) && ok(D) && ok(ND) && ok(ED));
    add(this.accept(x + 1, y - 1, z + 1), ok(SE) && ok(S) && ok(E) && ok(D) && ok(SD) && ok(ED));
    add(this.accept(x - 1, y - 1, z - 1), ok(NW) && ok(N) && ok(W) && ok(D) && ok(ND) && ok(WD));
    add(this.accept(x - 1, y - 1, z + 1), ok(SW) && ok(S) && ok(W) && ok(D) && ok(SD) && ok(WD));
    return c;
  }
  /** findAcceptedNode: any type the mob does not shun; walkable spots cost one more each time */
  private accept(x: number, y: number, z: number): Node | null {
    const t = this.cached(x, y, z), cost = this.mob.malus(t);
    if (cost < 0) return null;
    const n = this.node(x, y, z); n.type = t; n.costMalus = Math.max(n.costMalus, cost);
    if (t === PT.WALKABLE) n.costMalus++;
    return n;
  }
  /** FlyNodeEvaluator.getPathType: open air is judged by what is under it, then by its neighbours */
  pathType(x: number, y: number, z: number): number {
    const L = this.level, T = this.types; let t = T[L.getState(x, y, z)];
    if (t === PT.OPEN && y >= L.minY + 1) {
      const b = T[L.getState(x, y - 1, z)];
      if (b === PT.FIRE || b === PT.LAVA) t = PT.FIRE;
      else if (b === PT.DAMAGING) t = PT.DAMAGING;
      else if (b === PT.AVOID_IN_AIR) t = PT.AVOID_IN_AIR;
      else if (b === PT.FENCE) { if (!(x === Math.floor(this.mob.x) && y - 1 === Math.floor(this.mob.y) && z === Math.floor(this.mob.z))) t = PT.FENCE; }
      else t = b !== PT.WALKABLE && b !== PT.OPEN && b !== PT.WATER ? PT.WALKABLE : PT.OPEN;
    }
    if (t === PT.WALKABLE || t === PT.OPEN) {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        const n = T[L.getState(x + dx, y + dy, z + dz)];
        if (n === PT.DAMAGING) return PT.DAMAGING_IN_NEIGHBOR;
        if (n === PT.FIRE || n === PT.LAVA) return PT.FIRE_IN_NEIGHBOR;
        if (n === PT.WATER) return PT.WATER_BORDER;
        if (n === PT.DAMAGE_CAUTIOUS) return PT.DAMAGE_CAUTIOUS;
      }
    }
    return t;
  }
}
/** WalkNodeEvaluator.getFloorLevel(BlockGetter, BlockPos) */
export function floorLevel(level: PathLevel, info: StateInfo, x: number, y: number, z: number): number {
  const a = info.shapes[info.collision[level.getState(x, y - 1, z)]]; let top = 0;
  for (let i = 0; i < a.length; i += 6) top = Math.max(top, a[i + 4]);
  return y - 1 + top;
}
/** WalkNodeEvaluator.getPathTypeStatic: an open block is judged by what is below and around it */
export function pathTypeAt(level: PathLevel, types: Uint8Array, x: number, y: number, z: number): number {
  const t = types[level.getState(x, y, z)];
  if (t !== PT.OPEN || y < level.minY + 1) return t;
  switch (types[level.getState(x, y - 1, z)]) {
    case PT.OPEN: case PT.WATER: case PT.LAVA: case PT.WALKABLE: return PT.OPEN;
    case PT.FIRE: return PT.FIRE;
    case PT.DAMAGING: return PT.DAMAGING;
    case PT.STICKY: return PT.STICKY;
    case PT.POWDER_SNOW: return PT.ON_TOP_OF_POWDER_SNOW;
    case PT.DAMAGE_CAUTIOUS: return PT.DAMAGE_CAUTIOUS;
    case PT.DROP_DOWN: return PT.ON_TOP_OF_DROP_DOWN;
  }
  // checkNeighbourBlocks
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    if (dx === 0 && dz === 0) continue;
    const n = types[level.getState(x + dx, y + dy, z + dz)];
    if (n === PT.DAMAGING) return PT.DAMAGING_IN_NEIGHBOR;
    if (n === PT.FIRE || n === PT.LAVA) return PT.FIRE_IN_NEIGHBOR;
    if (n === PT.WATER) return PT.WATER_BORDER;
    if (n === PT.DAMAGE_CAUTIOUS) return PT.DAMAGE_CAUTIOUS;
  }
  return PT.WALKABLE;
}

/** NodeEvaluator: what PathFinder asks of the node source */
export interface NodeEvaluator {
  prepare(level: PathLevel, mob: PathMob): void; done(): void; getStart(): Node; target(x: number, y: number, z: number): Target;
  getNeighbors(out: Node[], pos: Node): number;
}
// Direction.values(): down, up, north, south, west, east
const DX6 = [0, 0, 0, 0, -1, 1], DY6 = [-1, 1, 0, 0, 0, 0], DZ6 = [0, 0, -1, 1, 0, 0];
/** SwimNodeEvaluator: water mobs go through water in all six directions, diagonally when both sides are open; dolphins also through the surface */
export class SwimNodeEvaluator implements NodeEvaluator {
  private nodes = new Map<number, Node>(); private cache = new Map<number, number>(); private picked: (Node | null)[] = [null, null, null, null, null, null];
  private level!: PathLevel; private mob!: PathMob; private ew = 1; private eh = 1; private ed = 1;
  constructor(private info: StateInfo, private allowBreaching: boolean) {}
  prepare(level: PathLevel, mob: PathMob) {
    this.level = level; this.mob = mob; this.nodes.clear(); this.cache.clear();
    this.ew = Math.floor(f32(mob.width + 1)); this.eh = Math.floor(f32(mob.height + 1)); this.ed = this.ew;
  }
  done() { this.cache.clear(); }
  private node(x: number, y: number, z: number): Node { const h = Node.hash(x, y, z); let n = this.nodes.get(h); if (!n) { n = new Node(x, y, z); this.nodes.set(h, n); } return n; }
  getStart(): Node { const b = this.mob.box(); return this.node(Math.floor(b[0]), Math.floor(b[1] + 0.5), Math.floor(b[2])); }
  target(x: number, y: number, z: number): Target { return new Target(Math.floor(x), Math.floor(y), Math.floor(z)); }
  getNeighbors(out: Node[], pos: Node): number {
    let count = 0; const nb = this.picked;
    for (let d = 0; d < 6; d++) { const n = this.accept(pos.x + DX6[d], pos.y + DY6[d], pos.z + DZ6[d]); nb[d] = n; if (n && !n.closed) out[count++] = n; }
    // Direction.Plane.HORIZONTAL (north, east, south, west) with the one clockwise of each
    const H = [2, 5, 3, 4], CW = [5, 3, 4, 2];
    for (let i = 0; i < 4; i++) {
      const a = nb[H[i]], b = nb[CW[i]];
      if (a && a.costMalus >= 0 && b && b.costMalus >= 0) {
        const n = this.accept(pos.x + DX6[H[i]] + DX6[CW[i]], pos.y, pos.z + DZ6[H[i]] + DZ6[CW[i]]);
        if (n && !n.closed) out[count++] = n;
      }
    }
    return count;
  }
  /** findAcceptedNode: water, or the surface for a mob that may breach; a node out of the water costs 8 more every time it is taken */
  private accept(x: number, y: number, z: number): Node | null {
    const t = this.cached(x, y, z);
    if (!((this.allowBreaching && t === PT.BREACH) || t === PT.WATER)) return null;
    const cost = this.mob.malus(t); if (cost < 0) return null;
    const n = this.node(x, y, z); n.type = t; n.costMalus = Math.max(n.costMalus, cost);
    if (!(this.info.fluid[this.level.getState(x, y, z)] & 3)) n.costMalus += 8;
    return n;
  }
  private cached(x: number, y: number, z: number): number { const h = Node.hash(x, y, z); let t = this.cache.get(h); if (t === undefined) { t = this.typeAt(x, y, z); this.cache.set(h, t); } return t; }
  /** getPathTypeOfMob: every cell of the mob must be water; open air over a swimmable block is the surface */
  private typeAt(x: number, y: number, z: number): number {
    const L = this.level, info = this.info; let lx = x, ly = y, lz = z;
    for (let xx = x; xx < x + this.ew; xx++) for (let yy = y; yy < y + this.eh; yy++) for (let zz = z; zz < z + this.ed; zz++) {
      const s = L.getState(xx, yy, zz), below = L.getState(xx, yy - 1, zz); lx = xx; ly = yy; lz = zz;
      if (!(info.fluid[s] & 3) && (info.flags[below] & F.PATH_WATER) && (info.flags[s] & F.AIR)) return PT.BREACH;
      if ((info.fluid[s] & 3) !== 1) return PT.BLOCKED;
    }
    return info.flags[L.getState(lx, ly, lz)] & F.PATH_WATER ? PT.WATER : PT.BLOCKED;
  }
}

/**
 * AmphibiousNodeEvaluator (turtles, axolotls, frogs): the walking nodes, and up and down through water. While it searches,
 * water costs nothing, dry land six and the water by a wall four (the costs of the mob before go back after, but for water);
 * a mob that prefers shallow water pays a little more for water more than ten blocks under the sea level.
 */
export class AmphibiousNodeEvaluator extends WalkNodeEvaluator {
  private oldWalkable: number | undefined; private oldBorder: number | undefined;
  constructor(info: StateInfo, types: Uint8Array, noCollision: (box: number[]) => boolean, private prefersShallow: boolean, private seaLevel: number) { super(info, types, noCollision); }
  prepare(level: PathLevel, mob: PathMob) {
    super.prepare(level, mob);
    const o = mob.malusOverride; if (!o) return;
    o.set(PT.WATER, 0);
    this.oldWalkable = o.get(PT.WALKABLE); o.set(PT.WALKABLE, 6);
    this.oldBorder = o.get(PT.WATER_BORDER); o.set(PT.WATER_BORDER, 4);
  }
  done() {
    const o = this.mob.malusOverride;
    if (o) { if (this.oldWalkable === undefined) o.delete(PT.WALKABLE); else o.set(PT.WALKABLE, this.oldWalkable); if (this.oldBorder === undefined) o.delete(PT.WATER_BORDER); else o.set(PT.WATER_BORDER, this.oldBorder); }
    super.done();
  }
  /** in the water the search starts from half a block up its box */
  getStart(): Node {
    if (!this.mob.inWater) return super.getStart();
    const b = this.mob.box(); return this.startNode(Math.floor(b[0]), Math.floor(b[1] + 0.5), Math.floor(b[2]));
  }
  target(x: number, y: number, z: number): Target { return super.target(x, y + 0.5, z); }
  getNeighbors(out: Node[], pos: Node): number {
    let n = super.getNeighbors(out, pos);
    const above = this.cached(pos.x, pos.y + 1, pos.z), cur = this.cached(pos.x, pos.y, pos.z);
    const jump = this.mob.malus(above) >= 0 && cur !== PT.STICKY ? Math.floor(Math.max(1, this.mob.maxUpStep())) : 0;
    const h = this.floorLevel(pos.x, pos.y, pos.z);
    const up = this.findAcceptedNode(pos.x, pos.y + 1, pos.z, Math.max(0, jump - 1), h, -1, cur);
    const down = this.findAcceptedNode(pos.x, pos.y - 1, pos.z, jump, h, -1, cur);
    if (this.verticalValid(up, pos)) out[n++] = up!;
    if (this.verticalValid(down, pos) && cur !== PT.DROP_DOWN) out[n++] = down!;
    if (this.prefersShallow) for (let i = 0; i < n; i++) if (out[i].type === PT.WATER && out[i].y < this.seaLevel - 10) out[i].costMalus++;
    return n;
  }
  private verticalValid(v: Node | null, pos: Node): boolean { return !!v && !v.closed && (v.costMalus >= 0 || pos.costMalus < 0) && v.type === PT.WATER; }
  protected amphibious(): boolean { return true; }
  /** water touching anything that blocks the way is the edge of the water */
  pathType(x: number, y: number, z: number): number {
    const L = this.level, T = this.types;
    if (T[L.getState(x, y, z)] !== PT.WATER) return super.pathType(x, y, z);
    for (let d = 0; d < 6; d++) if (T[L.getState(x + DX6[d], y + DY6[d], z + DZ6[d])] === PT.BLOCKED) return PT.WATER_BORDER;
    return PT.WATER;
  }
}

export class PathFinder {
  private neighbors: Node[] = new Array(32); private open = new BinaryHeap();
  /** PathFinder.distance between neighbours counted across only (the warden's path finder) */
  xzCost = false;
  constructor(public evaluator: NodeEvaluator, public maxVisitedNodes: number) {}
  /** PathFinder.findPath for a single target position */
  findPath(level: PathLevel, mob: PathMob, tx: number, ty: number, tz: number, maxPathLength: number, reachRange: number, visitedMultiplier: number): Path | null {
    const ev = this.evaluator; this.open.clear(); ev.prepare(level, mob);
    const from = ev.getStart(), target = ev.target(tx, ty, tz);
    const path = this.search(from, target, maxPathLength, reachRange, visitedMultiplier);
    ev.done();
    return path;
  }
  private search(from: Node, target: Target, maxPathLength: number, reachRange: number, visitedMultiplier: number): Path | null {
    const ev = this.evaluator, open = this.open;
    const bestH = (n: Node) => { const h = n.distanceTo(target); target.updateBest(h, n); return h; };
    from.g = 0; from.h = bestH(from); from.f = from.h;
    open.clear(); open.insert(from);
    let count = 0, reached = false; const max = Math.trunc(this.maxVisitedNodes * visitedMultiplier);
    while (open.size > 0) {
      if (++count >= max) break;
      const cur = open.pop(); cur.closed = true;
      if (cur.distanceManhattan(target) <= reachRange) { target.reached = true; reached = true; break; }
      if (cur.distanceTo(from) >= maxPathLength) continue;
      const n = ev.getNeighbors(this.neighbors, cur);
      for (let i = 0; i < n; i++) {
        const nb = this.neighbors[i], dist = this.xzCost ? f32(Math.sqrt(f32((nb.x - cur.x) * (nb.x - cur.x) + (nb.z - cur.z) * (nb.z - cur.z)))) : cur.distanceTo(nb);
        nb.walkedDistance = f32(cur.walkedDistance + dist);
        const g = f32(cur.g + dist + nb.costMalus);
        if (nb.walkedDistance < maxPathLength && (nb.heapIdx < 0 || g < nb.g)) {
          nb.cameFrom = cur; nb.g = g; nb.h = f32(bestH(nb) * 1.5);
          if (nb.heapIdx >= 0) open.changeCost(nb, f32(nb.g + nb.h)); else { nb.f = f32(nb.g + nb.h); open.insert(nb); }
        }
      }
    }
    if (!target.bestNode) return null;
    const nodes: Node[] = []; let node: Node | null = target.bestNode;
    while (node) { nodes.unshift(node); node = node.cameFrom; }
    return new Path(nodes, [target.x, target.y, target.z], reached);
  }
}
