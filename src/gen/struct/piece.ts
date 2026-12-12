// StructurePiece: the pieces of the structures that are built by code rather than from jigsaw pools (temples, swamp huts,
// mineshafts, strongholds and the rest). A piece has a box, an orientation that turns and mirrors its local coordinates
// and blocks, and the helpers the game's pieces build with (boxes, columns, chests, dispensers).
import type { Core } from '../feat/core';
import type { RandomSource } from '../random';
import { MIN_Y, OCEAN_FLOOR_WG, NORTH, SOUTH, WEST, EAST, HORIZONTAL, DX, DZ, OPPOSITE, CLOCKWISE, DIR_NAMES } from '../feat/level';
import { rotateState } from '../feat/template';
import { BB } from './jigsaw';
import type { GenOut } from './place';

/** what postProcess works with: the level, the chunk's writable box, the decoration random and what is handed back with the chunk */
export interface PieceCtx {
  D: Core; random: RandomSource; box: BB; cx: number; cz: number; ref: number[]; out: GenOut;
}
/** Direction.get2DDataValue: south 0, west 1, north 2, east 3 */
export const DATA2D = [-1, -1, 2, 0, 1, 3];
/** Direction.from2DDataValue */
export const FROM2D = [SOUTH, WEST, NORTH, EAST];
/** Plane.HORIZONTAL.getRandomDirection: north, east, south, west */
export const randomHorizontal = (r: RandomSource) => HORIZONTAL[r.nextIntB(4)];
export { NORTH, SOUTH, WEST, EAST, HORIZONTAL, DX, DZ, OPPOSITE, CLOCKWISE, DIR_NAMES };
export const COUNTER_CLOCKWISE = [0, 1, WEST, EAST, SOUTH, NORTH];

/** a block state as the game's pieces build them: a state id with setValue, rotate and mirror */
export class BS {
  constructor(readonly D: Core, readonly s: number) {}
  /** BlockState.setValue (a direction may come as its ordinal) */
  setValue(prop: string, v: string | number | boolean): BS {
    const b = this.D.blocks, values = b.props[b.stateBlock[this.s]].find((p) => p[0] === prop)?.[1];
    if (!values) return this;
    const val = typeof v === 'number' && values.includes('north') && v >= 0 && v < 6 ? DIR_NAMES[v] : String(v);
    return values.includes(val) ? new BS(this.D, b.with(this.s, prop, val)) : this;
  }
  getValue(prop: string): string { return this.D.blocks.get(this.s, prop) ?? ''; }
  is(name: string): boolean { return this.D.blocks.names[this.D.blocks.stateBlock[this.s]] === name; }
  /** BlockState.rotate (0 none, 1 clockwise 90, 2 180, 3 counterclockwise 90) */
  rotate(rot: number): BS { const t = this.D.info.rotated(this.s, rot); return new BS(this.D, t >= 0 ? t : rotateState(this.D, this.s, rot)); }
  /** BlockState.mirror (0 none, 1 left-right, 2 front-back) */
  mirror(m: number): BS { const t = this.D.info.mirrored(this.s, m); return new BS(this.D, t >= 0 ? t : this.s); }
}
/** Rotation values: none, clockwise 90, 180, counterclockwise 90 */
export const ROT_NONE = 0, ROT_CW90 = 1, ROT_180 = 2, ROT_CCW90 = 3;
/** Mirror values: none, left-right, front-back */
export const MIRROR_NONE = 0, MIRROR_LR = 1, MIRROR_FB = 2;

/** StructurePiece.BlockSelector: the block for each position of a box (edge or inside) */
export abstract class BlockSelector {
  next: BS | null = null;
  abstract nextFor(random: RandomSource, x: number, y: number, z: number, isEdge: boolean): void;
}

export abstract class StructurePiece {
  orientation = -1; mirror = MIRROR_NONE; rotation = ROT_NONE;
  private states = new Map<string, BS>();
  /** blocks whose shape follows their neighbours once the chunk is done (StructurePiece.SHAPE_CHECK_BLOCKS) */
  private static shapeCheck: Uint8Array | null = null;
  constructor(readonly type: string, public genDepth: number, public box: BB) {}
  /**
   * what the first chunk to build the piece decides for all of them (a temple settled on the ground, a shipwreck on the
   * sea floor), or null while nothing is decided; undefined for pieces that decide nothing
   */
  settledState?(): number[] | null;
  /** the decision another chunk (in another worker, or before a reload) made */
  applySettled?(v: number[]): void;
  /** StructurePiece.makeBoundingBox: width across, depth along the direction */
  static makeBoundingBox(x: number, y: number, z: number, dir: number, w: number, h: number, d: number): BB {
    return dir === NORTH || dir === SOUTH ? new BB(x, y, z, x + w - 1, y + h - 1, z + d - 1) : new BB(x, y, z, x + d - 1, y + h - 1, z + w - 1);
  }
  /** StructurePiece.setOrientation: south mirrors, west mirrors and turns, east turns */
  setOrientation(dir: number) {
    this.orientation = dir;
    if (dir === SOUTH) { this.mirror = MIRROR_LR; this.rotation = ROT_NONE; }
    else if (dir === WEST) { this.mirror = MIRROR_LR; this.rotation = ROT_CW90; }
    else if (dir === EAST) { this.mirror = MIRROR_NONE; this.rotation = ROT_CW90; }
    else { this.mirror = MIRROR_NONE; this.rotation = ROT_NONE; }
  }
  /** a block's default state, or one given as "name[prop=value]" */
  st(D: Core, name: string): BS { let b = this.states.get(name); if (!b) { b = new BS(D, D.blocks.parse(name)); this.states.set(name, b); } return b; }
  addChildren(_start: StructurePiece, _builder: StructurePiece[], _random: RandomSource): void {}
  abstract postProcess(c: PieceCtx): void;
  isCloseToChunk(cx: number, cz: number, dist: number): boolean { const x = cx << 4, z = cz << 4; return this.box.intersectsXZ(x - dist, z - dist, x + 15 + dist, z + 15 + dist); }
  // ---------------- local to world coordinates
  worldX(x: number, z: number): number {
    switch (this.orientation) { case NORTH: case SOUTH: return this.box.x0 + x; case WEST: return this.box.x1 - z; case EAST: return this.box.x0 + z; default: return x; }
  }
  worldY(y: number): number { return this.orientation < 0 ? y : y + this.box.y0; }
  worldZ(x: number, z: number): number {
    switch (this.orientation) { case NORTH: return this.box.z1 - z; case SOUTH: return this.box.z0 + z; case WEST: case EAST: return this.box.z0 + x; default: return z; }
  }
  worldPos(x: number, y: number, z: number): [number, number, number] { return [this.worldX(x, z), this.worldY(y), this.worldZ(x, z)]; }
  // ---------------- blocks
  /** StructurePiece.placeBlock: inside the chunk only, mirrored and turned with the piece; fluids tick, connecting blocks are fixed later */
  placeBlock(c: PieceCtx, state: BS, x: number, y: number, z: number) {
    const wx = this.worldX(x, z), wy = this.worldY(y), wz = this.worldZ(x, z);
    if (!c.box.inside(wx, wy, wz) || !this.canBeReplaced(c, x, y, z)) return;
    let s = state;
    if (this.mirror !== MIRROR_NONE) s = s.mirror(this.mirror);
    if (this.rotation !== ROT_NONE) s = s.rotate(this.rotation);
    StructurePiece.setBlock(c, wx, wy, wz, s.s);
  }
  /** WorldGenRegion.setBlock with flag 2, and what placeBlock does after it */
  static setBlock(c: PieceCtx, x: number, y: number, z: number, s: number) {
    const L = c.D.L;
    L.set(x, y, z, s);
    if ((L.fluid[s] & 3) !== 0) L.fluidTick(x, y, z, 0, s);
    if (StructurePiece.isShapeCheck(c.D, s)) L.markPost(x, y, z);
  }
  private static isShapeCheck(D: Core, s: number): boolean {
    let t = StructurePiece.shapeCheck;
    if (!t) {
      t = StructurePiece.shapeCheck = new Uint8Array(D.blocks.stateBlock.length);
      for (const n of ['nether_brick_fence', 'torch', 'wall_torch', 'oak_fence', 'spruce_fence', 'dark_oak_fence', 'pale_oak_fence', 'acacia_fence', 'birch_fence', 'jungle_fence', 'ladder', 'iron_bars']) {
        if (!D.blocks.has(n)) continue;
        const bi = D.blocks.block(n); t.fill(1, D.blocks.base[bi], D.blocks.base[bi] + D.blocks.count(bi));
      }
    }
    return t[s] === 1;
  }
  canBeReplaced(_c: PieceCtx, _x: number, _y: number, _z: number): boolean { return true; }
  /** StructurePiece.getBlock: air outside the chunk */
  getBlock(c: PieceCtx, x: number, y: number, z: number): number {
    const wx = this.worldX(x, z), wy = this.worldY(y), wz = this.worldZ(x, z);
    return c.box.inside(wx, wy, wz) ? c.D.L.get(wx, wy, wz) : 0;
  }
  isAir(c: PieceCtx, s: number): boolean { return c.D.L.isAir(s); }
  /** StructurePiece.isInterior: below the ocean floor heightmap */
  isInterior(c: PieceCtx, x: number, y: number, z: number): boolean {
    const wx = this.worldX(x, z), wy = this.worldY(y + 1), wz = this.worldZ(x, z);
    return c.box.inside(wx, wy, wz) && wy < c.D.L.height(OCEAN_FLOOR_WG, wx, wz);
  }
  generateAirBox(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const air = this.st(c.D, 'air');
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) this.placeBlock(c, air, x, y, z);
  }
  generateBox(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, edge: BS, fill: BS, skipAir: boolean) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (skipAir && this.isAir(c, this.getBlock(c, x, y, z))) continue;
      this.placeBlock(c, y !== y0 && y !== y1 && x !== x0 && x !== x1 && z !== z0 && z !== z1 ? fill : edge, x, y, z);
    }
  }
  generateBoxBB(c: PieceCtx, b: BB, edge: BS, fill: BS, skipAir: boolean) { this.generateBox(c, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1, edge, fill, skipAir); }
  /** generateBox with a BlockSelector */
  generateBoxSel(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skipAir: boolean, sel: BlockSelector) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (skipAir && this.isAir(c, this.getBlock(c, x, y, z))) continue;
      sel.nextFor(c.random, x, y, z, y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1);
      this.placeBlock(c, sel.next!, x, y, z);
    }
  }
  generateMaybeBox(c: PieceCtx, prob: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, edge: BS, fill: BS, skipAir: boolean, inside: boolean) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (c.random.nextFloat() > prob) continue;
      if (skipAir && this.isAir(c, this.getBlock(c, x, y, z))) continue;
      if (inside && !this.isInterior(c, x, y, z)) continue;
      this.placeBlock(c, y !== y0 && y !== y1 && x !== x0 && x !== x1 && z !== z0 && z !== z1 ? fill : edge, x, y, z);
    }
  }
  maybeGenerateBlock(c: PieceCtx, prob: number, x: number, y: number, z: number, s: BS) { if (c.random.nextFloat() < prob) this.placeBlock(c, s, x, y, z); }
  generateUpperHalfSphere(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, fill: BS, skipAir: boolean) {
    const f = Math.fround, dx = f(x1 - x0 + 1), dy = f(y1 - y0 + 1), dz = f(z1 - z0 + 1), cx = f(x0 + f(dx / 2)), cz = f(z0 + f(dz / 2));
    for (let y = y0; y <= y1; y++) {
      const ny = f(f(y - y0) / dy);
      for (let x = x0; x <= x1; x++) {
        const nx = f(f(x - cx) / f(dx * 0.5));
        for (let z = z0; z <= z1; z++) {
          const nz = f(f(z - cz) / f(dz * 0.5));
          if (skipAir && this.isAir(c, this.getBlock(c, x, y, z))) continue;
          if (f(f(f(nx * nx) + f(ny * ny)) + f(nz * nz)) <= f(1.05)) this.placeBlock(c, fill, x, y, z);
        }
      }
    }
  }
  /** StructurePiece.fillColumnDown: down through air, liquids and the plants a structure may stand in */
  fillColumnDown(c: PieceCtx, s: BS, x: number, startY: number, z: number) {
    const wx = this.worldX(x, z), wz = this.worldZ(x, z), L = c.D.L;
    let wy = this.worldY(startY);
    if (!c.box.inside(wx, wy, wz)) return;
    while (this.isReplaceableByStructures(c, L.get(wx, wy, wz)) && wy > L.minY + 1) { L.set(wx, wy, wz, s.s); wy--; }
  }
  isReplaceableByStructures(c: PieceCtx, s: number): boolean {
    const L = c.D.L, n = c.D.blocks.names[c.D.blocks.stateBlock[s]];
    return L.isAir(s) || L.liquid(s) || n === 'glow_lichen' || n === 'seagrass' || n === 'tall_seagrass';
  }
  /** StructurePiece.reorient: a chest turns its lock away from the one solid wall next to it */
  static reorient(c: PieceCtx, x: number, y: number, z: number, state: BS): BS {
    const L = c.D.L, b = c.D.blocks, chest = b.block('chest'), solid = (s: number) => (L.flags[s] & 4) !== 0;
    let found = -1, none = false;
    for (const d of HORIZONTAL) {
      const s = L.get(x + DX[d], y, z + DZ[d]);
      if (b.stateBlock[s] === chest) return state;
      if (solid(s)) { if (found !== -1) { found = -1; none = true; break; } found = d; }
    }
    if (found !== -1 && !none) return state.setValue('facing', OPPOSITE[found]);
    let lock = ['north', 'south', 'west', 'east'].indexOf(state.getValue('facing')) + 2;
    if (solid(L.get(x + DX[lock], y, z + DZ[lock]))) lock = OPPOSITE[lock];
    if (solid(L.get(x + DX[lock], y, z + DZ[lock]))) lock = CLOCKWISE[lock];
    if (solid(L.get(x + DX[lock], y, z + DZ[lock]))) lock = OPPOSITE[lock];
    return state.setValue('facing', lock);
  }
  createChest(c: PieceCtx, x: number, y: number, z: number, loot: string): boolean {
    return this.createChestAt(c, this.worldX(x, z), this.worldY(y), this.worldZ(x, z), loot, null);
  }
  /** StructurePiece.createChest: a chest that fills from its loot table when first opened (the seed comes from the random now) */
  createChestAt(c: PieceCtx, x: number, y: number, z: number, loot: string, state: BS | null): boolean {
    const L = c.D.L, b = c.D.blocks;
    if (!c.box.inside(x, y, z) || b.stateBlock[L.get(x, y, z)] === b.block('chest')) return false;
    const s = state ?? StructurePiece.reorient(c, x, y, z, this.st(c.D, 'chest'));
    L.set(x, y, z, s.s);
    c.out.bes.push({ x, y, z, nbt: { LootTable: 'minecraft:' + loot, LootTableSeed: String(c.random.nextLong()) } });
    return true;
  }
  /** StructurePiece.createDispenser */
  createDispenser(c: PieceCtx, x: number, y: number, z: number, facing: number, loot: string): boolean {
    const wx = this.worldX(x, z), wy = this.worldY(y), wz = this.worldZ(x, z), L = c.D.L, b = c.D.blocks;
    if (!c.box.inside(wx, wy, wz) || b.stateBlock[L.get(wx, wy, wz)] === b.block('dispenser')) return false;
    this.placeBlock(c, this.st(c.D, 'dispenser').setValue('facing', facing), x, y, z);
    if (b.stateBlock[L.get(wx, wy, wz)] === b.block('dispenser')) c.out.bes.push({ x: wx, y: wy, z: wz, nbt: { LootTable: 'minecraft:' + loot, LootTableSeed: String(c.random.nextLong()) } });
    return true;
  }
  /** a spawner block with its mob (SpawnerBlockEntity.setEntityId) */
  placeSpawner(c: PieceCtx, x: number, y: number, z: number, mob: string) {
    const L = c.D.L;
    L.set(x, y, z, c.D.blocks.parse('spawner'));
    c.out.bes.push({ x, y, z, nbt: { SpawnData: { entity: { id: 'minecraft:' + mob } } } });
  }
  move(dx: number, dy: number, dz: number) { this.box.move(dx, dy, dz); }
}

/** ScatteredFeaturePiece: the temples and huts that settle onto the ground of the first chunk that builds them */
export abstract class ScatteredFeaturePiece extends StructurePiece {
  heightPosition = -1;
  constructor(type: string, x: number, y: number, z: number, readonly width: number, readonly height: number, readonly depth: number, dir: number) {
    super(type, 0, StructurePiece.makeBoundingBox(x, y, z, dir, width, height, depth));
    this.setOrientation(dir);
  }
  settledState() { return this.heightPosition >= 0 ? [this.heightPosition, this.box.y0] : null; }
  applySettled(v: number[]) { this.heightPosition = v[0]; this.box.move(0, v[1] - this.box.y0, 0); }
  /** the average ground height (MOTION_BLOCKING_NO_LEAVES) under the part of the box in this chunk */
  updateAverageGroundHeight(c: PieceCtx, offset: number): boolean {
    if (this.heightPosition >= 0) return true;
    let total = 0, count = 0;
    for (let z = this.box.z0; z <= this.box.z1; z++) for (let x = this.box.x0; x <= this.box.x1; x++) {
      if (!c.box.inside(x, 64, z)) continue;
      total += c.D.L.height(5, x, z); count++;
    }
    if (count === 0) return false;
    this.heightPosition = Math.trunc(total / count);
    this.box.move(0, this.heightPosition - this.box.y0 + offset, 0);
    return true;
  }
  /** the lowest ground height under the whole box */
  updateHeightPositionToLowestGroundHeight(c: PieceCtx, offset: number): boolean {
    if (this.heightPosition >= 0) return true;
    let lowest = 320;
    for (let z = this.box.z0; z <= this.box.z1; z++) for (let x = this.box.x0; x <= this.box.x1; x++) lowest = Math.min(lowest, c.D.L.height(5, x, z));
    this.heightPosition = lowest;
    this.box.move(0, this.heightPosition - this.box.y0 + offset, 0);
    return true;
  }
}
