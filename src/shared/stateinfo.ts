// Per-state data dumped from the game (flags, light, fluids, collision/outline/occlusion shapes).
import { getSeed } from '../gen/num';
export interface StatesJson {
  count: number; flags: number[]; light: number[]; fluid: number[]; collision: number[]; outline: number[]; occlusion: number[]; support: number[];
  faces: number[][]; sturdy: number[]; destroySpeed: number[]; mapColor: number[]; push: number[];
  blocks: [string, number, number, number, number, number, number, number, string, string, number][]; shapes: number[][][];
  soundTypes?: [number, number, string, string, string, string, string][];
  /** per block: data its constructor received that no state shows (block set sounds, press time, note block instrument) */
  extras?: Record<string, Record<string, any>>;
  /** BlockState.rotate and mirror where they change the state: id, then clockwise 90, 180, counterclockwise 90, left-right and front-back as differences */
  transform?: number[];
}
export const F = {
  AIR: 1, CAN_OCCLUDE: 2, SOLID_RENDER: 4, SOLID: 8, LIQUID: 16, REPLACEABLE: 32, NEEDS_TOOL: 64, RANDOM_TICK: 128, BLOCK_ENTITY: 256, IGNITED_BY_LAVA: 512,
  SKY_DOWN: 1024, SHAPE_LIGHT: 2048, SUFFOCATING: 4096, FULL_COLLISION: 8192, CONDUCTOR: 16384, SIGNAL_SOURCE: 32768, OFFSET: 65536, EMISSIVE: 131072,
  INVISIBLE: 262144, LIGHT_PERMEABLE: 524288, SKIP_SELF: 1 << 20, SHADE: 1 << 26,
  /** BlockState.isPathfindable(LAND): mobs can walk through the block */
  PATH_LAND: 1 << 27,
  /** BlockState.isValidSpawn for an ordinary mob: a sturdy top that is not too bright, minus leaves, glass, ice and the like */
  VALID_SPAWN: 1 << 28,
  /** BlockState.isPathfindable(WATER): swimming mobs can pass (water, waterlogged blocks that let them) */
  PATH_WATER: 1 << 29,
  /** !BlockState.shouldSpawnTerrainParticles: no fragments when it breaks nor dust when walked or landed on (fire, barriers) */
  NO_TERRAIN_PARTICLES: 1 << 30,
};
export const DIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]] as const; // down up north south west east
export const OPP = [1, 0, 3, 2, 5, 4];

export class StateInfo {
  count: number; flags: Uint32Array; emission: Uint8Array; opacity: Uint8Array; fluid: Uint8Array;
  collision: Uint16Array; outline: Uint16Array; faces: Uint16Array; sturdy: Uint32Array; destroySpeed: Float32Array; mapColor: Int32Array;
  /** BlockState.getPistonPushReaction: 0 push and pull, 1 push only, 2 popped off, 3 immovable */
  push: Uint8Array;
  /**
   * Blocks on their way with a piston have no shape of their own: their boxes come from the simulation. `moving[s]` marks the
   * state, `movingBoxes` appends the boxes at a position (world coordinates) and `noClip` is the direction a piston is
   * pushing an entity in right now (blocks moving that way do not stop it). Set by the simulation of the world on screen.
   */
  moving: Uint8Array; movingBoxes: ((x: number, y: number, z: number, out: number[], noClip: number) => void) | null = null; noClip = -1;
  /** the collision boxes of entities that are solid (shulkers) meeting a region, appended to a list (set by the game) */
  entityBoxes: ((region: number[], out: number[], mover?: unknown, moverY?: number) => void) | null = null;
  /** boxes per shape, 6 floats each in block units */
  shapes: Float32Array[];
  /** per state per direction: 1 if the face occlusion shape covers the whole face */
  faceFull: Uint8Array; lightFaceFull: Uint8Array;
  blockData = new Map<string, { resistance: number; friction: number; speed: number; jump: number; offsetType: number; maxH: number; maxV: number; item: string; cls: string[]; sound: number }>();
  /** [volume, pitch, break, step, place, hit, fall] */
  soundTypes: [number, number, string, string, string, string, string][] = [];
  private coverCache = new Map<number, boolean>();
  extras: Record<string, Record<string, any>> = {};
  /**
   * BlockState.rotate (index 1 to 3: clockwise 90, 180, counterclockwise 90) and BlockState.mirror (index 4 left-right,
   * 5 front-back) of every state, or null when the data was built by an older setup
   */
  turns: Int32Array[] | null = null;
  constructor(j: StatesJson) {
    this.extras = j.extras ?? {};
    if (j.transform) {
      const t: Int32Array[] = [];
      for (let k = 0; k < 6; k++) { const a = new Int32Array(j.count); for (let i = 0; i < a.length; i++) a[i] = i; t.push(a); }
      const tr = j.transform;
      for (let i = 0; i < tr.length; i += 6) for (let k = 1; k < 6; k++) t[k][tr[i]] = tr[i] + tr[i + k];
      this.turns = t;
    }
    const n = (this.count = j.count);
    this.flags = Uint32Array.from(j.flags); this.fluid = Uint8Array.from(j.fluid);
    this.emission = new Uint8Array(n); this.opacity = new Uint8Array(n);
    for (let i = 0; i < n; i++) { this.emission[i] = j.light[i] & 15; this.opacity[i] = j.light[i] >> 4; }
    this.collision = Uint16Array.from(j.collision); this.outline = Uint16Array.from(j.outline);
    this.faces = new Uint16Array(n * 6); for (let i = 0; i < n; i++) for (let d = 0; d < 6; d++) this.faces[i * 6 + d] = j.faces[i][d];
    this.sturdy = Uint32Array.from(j.sturdy); this.destroySpeed = Float32Array.from(j.destroySpeed); this.mapColor = Int32Array.from(j.mapColor);
    this.push = Uint8Array.from(j.push ?? new Array(n).fill(0));
    this.moving = new Uint8Array(n);
    this.shapes = j.shapes.map((boxes) => { const a = new Float32Array(boxes.length * 6); boxes.forEach((b, k) => { for (let q = 0; q < 6; q++) a[k * 6 + q] = b[q] / 16; }); return a; });
    // (Block.getFriction, getSpeedFactor and getJumpFactor are floats: 0.4 is 0.4000000059604645)
    for (const b of j.blocks) this.blockData.set(b[0], { resistance: b[1], friction: Math.fround(b[2]), speed: Math.fround(b[3]), jump: Math.fround(b[4]), offsetType: b[5], maxH: b[6], maxV: b[7], item: b[8], cls: (b[9] ?? '').split('/'), sound: b[10] ?? 0 });
    this.soundTypes = j.soundTypes ?? [];
    this.faceFull = new Uint8Array(n * 6); this.lightFaceFull = new Uint8Array(n * 6);
    const fullCache = new Map<number, boolean>();
    for (let i = 0; i < n; i++) for (let d = 0; d < 6; d++) {
      const s = this.faces[i * 6 + d]; if (s === 0) continue;
      const k = s * 8 + (d >> 1); let full = fullCache.get(k);
      if (full === undefined) { full = s === 1 || !this.faceMinus(1, s, d >> 1); fullCache.set(k, full); }
      if (full) { this.faceFull[i * 6 + d] = 1; if ((this.flags[i] & F.CAN_OCCLUDE) && (this.flags[i] & F.SHAPE_LIGHT)) this.lightFaceFull[i * 6 + d] = 1; }
    }
  }
  is(s: number, flag: number) { return (this.flags[s] & flag) !== 0; }
  /** BlockState.rotate (0 none, 1 clockwise 90, 2 180, 3 counterclockwise 90), or -1 without the data */
  rotated(s: number, rot: number): number { return rot === 0 ? s : this.turns ? this.turns[rot][s] : -1; }
  /** BlockState.mirror (0 none, 1 left-right, 2 front-back), or -1 without the data */
  mirrored(s: number, mirror: number): number { return mirror === 0 ? s : this.turns ? this.turns[3 + mirror][s] : -1; }
  /** whether the block's class or one of its superclasses has the given simple name */
  isA(block: string, cls: string): boolean { const d = this.blockData.get(block); return !!d && d.cls.includes(cls); }
  /** Block.getBounceRestitution (Blocks: a slime block sends a fall all the way back up, a bed or a shelf mushroom three quarters of it) */
  bounceRestitution(block: string): number { return block === 'slime_block' ? 1 : block === 'shelf_mushroom' || this.isA(block, 'BedBlock') ? 0.75 : 0; }
  /** Block.getFallDistanceReduction (Blocks: beds and shelf mushrooms take half of a fall off) */
  fallReduction(block: string): number { return block === 'shelf_mushroom' || this.isA(block, 'BedBlock') ? 0.5 : 0; }
  private off: [number, number, number] = [0, 0, 0];
  /** BlockBehaviour offset function (random model/shape offset of plants); the returned array is reused */
  offset(block: string, x: number, z: number): [number, number, number] {
    const bd = this.blockData.get(block)!, o = this.off;
    if (!bd.offsetType) { o[0] = o[1] = o[2] = 0; return o; }
    const lo = getSeed(x, 0, z), mh = bd.maxH;
    o[0] = Math.min(Math.max((Math.fround((lo & 15) / 15) - 0.5) * 0.5, -mh), mh);
    o[2] = Math.min(Math.max((Math.fround(((lo >> 8) & 15) / 15) - 0.5) * 0.5, -mh), mh);
    o[1] = bd.offsetType === 2 ? (Math.fround(((lo >> 4) & 15) / 15) - 1.0) * bd.maxV : 0;
    return o;
  }
  /** true if cross-section of shape a minus cross-section of shape b is non-empty (axis: 0 = y, 1 = z, 2 = x normal) */
  private faceMinus(a: number, b: number, axis: number): boolean {
    const A = this.shapes[a], B = this.shapes[b];
    const u = axis === 2 ? 1 : 0, v = axis === 0 ? 2 : axis === 1 ? 1 : 2; // tangent coordinate indices
    const us = new Set<number>(), vs = new Set<number>();
    for (const S of [A, B]) for (let i = 0; i < S.length; i += 6) { us.add(S[i + u]); us.add(S[i + 3 + u]); vs.add(S[i + v]); vs.add(S[i + 3 + v]); }
    const ul = [...us].sort((x, y) => x - y), vl = [...vs].sort((x, y) => x - y);
    const inside = (S: Float32Array, cu: number, cv: number) => { for (let i = 0; i < S.length; i += 6) if (cu > S[i + u] && cu < S[i + 3 + u] && cv > S[i + v] && cv < S[i + 3 + v]) return true; return false; };
    for (let i = 0; i + 1 < ul.length; i++) for (let k = 0; k + 1 < vl.length; k++) {
      const cu = (ul[i] + ul[i + 1]) / 2, cv = (vl[k] + vl[k + 1]) / 2;
      if (inside(A, cu, cv) && !inside(B, cu, cv)) return true;
    }
    return false;
  }
  /**
   * IceBlock.skipRendering (26.4): ice of every kind (IceBlock and what extends it) hides its faces against the blocks of
   * face_occluding_ice_blocks. Set from the block tags (`ice` per state, `occluding` per state), again when they change.
   */
  private ice: Uint8Array | null = null; private iceOcc: Uint8Array | null = null;
  setIceCulling(names: string[], stateBlock: Uint16Array | Uint32Array | number[], occluding: Uint8Array) {
    const ice = new Uint8Array(occluding.length);
    for (let s = 0; s < ice.length; s++) if (this.isA(names[stateBlock[s]], 'IceBlock')) ice[s] = 1;
    this.ice = ice; this.iceOcc = occluding;
  }
  /** Block.shouldRenderFace */
  shouldRenderFace(state: number, neighbor: number, dir: number, sameBlock: boolean): boolean {
    const occ = this.faces[neighbor * 6 + OPP[dir]];
    if (occ === 1) return false;
    if (sameBlock && (this.flags[state] & (F.SKIP_SELF << dir))) return false;
    if (this.ice && this.ice[state] && this.iceOcc![neighbor]) return false;
    if (occ === 0) return true;
    const shape = this.faces[state * 6 + dir];
    if (shape === 0) return true;
    const key = (shape * 1024 + occ) * 4 + (dir >> 1);
    let r = this.coverCache.get(key);
    if (r === undefined) { r = this.faceMinus(shape, occ, dir >> 1); this.coverCache.set(key, r); }
    return r;
  }
}
