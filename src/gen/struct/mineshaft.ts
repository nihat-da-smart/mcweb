// Mineshafts (MineshaftStructure and MineshaftPieces, translated from the game's code): a room with corridors, crossings
// and stairs branching from it up to eight deep, supports of planks and fences, rails, cobwebs, chest minecarts and the
// cave spider spawners of the spider corridors. The badlands kind is built of dark oak and lifted towards the surface.
import type { RandomSource } from '../random';
import { MIN_Y, TOP_Y } from '../feat/level';
import { BB } from './jigsaw';
import { StructurePiece, BS, NORTH, SOUTH, WEST, EAST, type PieceCtx } from './piece';

const fr = Math.fround;
const UP = 1, DOWN = 0;
const DX6 = [0, 0, 0, 0, -1, 1], DY6 = [-1, 1, 0, 0, 0, 0], DZ6 = [0, 0, -1, 1, 0, 0], OPP6 = [1, 0, 3, 2, 5, 4];
export type MineshaftType = 'normal' | 'mesa';
const WOOD: Record<MineshaftType, [string, string, string]> = { normal: ['oak_log', 'oak_planks', 'oak_fence'], mesa: ['dark_oak_log', 'dark_oak_planks', 'dark_oak_fence'] };

/** StructurePiecesBuilder.findCollisionPiece */
const collides = (pieces: StructurePiece[], box: BB) => pieces.some((p) => p.box.intersects(box));

/** MineshaftPieces.createRandomShaftPiece: a crossing one time in five, stairs one in ten, else a corridor */
function createRandomShaftPiece(pieces: StructurePiece[], random: RandomSource, x: number, y: number, z: number, dir: number, genDepth: number, type: MineshaftType): MineShaftPiece | null {
  const sel = random.nextIntB(100);
  if (sel >= 80) { const b = MineShaftCrossing.findCrossing(pieces, random, x, y, z, dir); if (b) return new MineShaftCrossing(genDepth, b, dir, type); }
  else if (sel >= 70) { const b = MineShaftStairs.findStairs(pieces, x, y, z, dir); if (b) return new MineShaftStairs(genDepth, b, dir, type); }
  else { const b = MineShaftCorridor.findCorridorSize(pieces, random, x, y, z, dir); if (b) return new MineShaftCorridor(genDepth, random, b, dir, type); }
  return null;
}
/** MineshaftPieces.generateAndAddPiece: within 80 blocks of the start and eight deep */
function generateAndAddPiece(start: StructurePiece, pieces: StructurePiece[], random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): MineShaftPiece | null {
  if (depth > 8) return null;
  if (Math.abs(x - start.box.x0) > 80 || Math.abs(z - start.box.z0) > 80) return null;
  const p = createRandomShaftPiece(pieces, random, x, y, z, dir, depth + 1, (start as MineShaftPiece).mtype);
  if (p) { pieces.push(p); p.addChildren(start, pieces, random); }
  return p;
}

abstract class MineShaftPiece extends StructurePiece {
  constructor(type: string, genDepth: number, readonly mtype: MineshaftType, box: BB) { super(type, genDepth, box); }
  wood(c: PieceCtx): BS { return this.st(c.D, WOOD[this.mtype][0]); }
  planks(c: PieceCtx): BS { return this.st(c.D, WOOD[this.mtype][1]); }
  fence(c: PieceCtx): BS { return this.st(c.D, WOOD[this.mtype][2]); }
  caveAir(c: PieceCtx): BS { return this.st(c.D, 'cave_air'); }
  canBeReplaced(c: PieceCtx, x: number, y: number, z: number): boolean {
    const b = c.D.blocks, n = b.names[b.stateBlock[this.getBlock(c, x, y, z)]], w = WOOD[this.mtype];
    return n !== w[1] && n !== w[0] && n !== w[2] && n !== 'iron_chain';
  }
  isSupportingBox(c: PieceCtx, x0: number, x1: number, y1: number, z0: number): boolean {
    for (let x = x0; x <= x1; x++) if (c.D.L.isAir(this.getBlock(c, x, y1 + 1, z0))) return false;
    return true;
  }
  /** MineShaftPiece.isInInvalidLocation: in a mineshaft-blocking biome (deep dark), or liquid on a side of the box in this chunk */
  isInInvalidLocation(c: PieceCtx): boolean {
    const L = c.D.L, b = this.box, cb = c.box;
    const x0 = Math.max(b.x0 - 1, cb.x0), y0 = Math.max(b.y0 - 1, cb.y0), z0 = Math.max(b.z0 - 1, cb.z0);
    const x1 = Math.min(b.x1 + 1, cb.x1), y1 = Math.min(b.y1 + 1, cb.y1), z1 = Math.min(b.z1 + 1, cb.z1);
    const blocking = c.D.biomeTag('mineshaft_blocking');
    if (blocking.has(L.biome(Math.trunc((x0 + x1) / 2), Math.trunc((y0 + y1) / 2), Math.trunc((z0 + z1) / 2)))) return true;
    const liquid = (x: number, y: number, z: number) => L.liquid(L.get(x, y, z));
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (liquid(x, y0, z) || liquid(x, y1, z)) return true;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (liquid(x, y, z0) || liquid(x, y, z1)) return true;
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) if (liquid(x0, y, z) || liquid(x1, y, z)) return true;
    return false;
  }
  /** a floor of planks where the block below the piece is not sturdy */
  setPlanksBlock(c: PieceCtx, planks: BS, x: number, y: number, z: number) {
    if (!this.isInterior(c, x, y, z)) return;
    const [wx, wy, wz] = this.worldPos(x, y, z), L = c.D.L;
    if (!L.sturdy(L.get(wx, wy, wz), UP)) L.set(wx, wy, wz, planks.s);
  }
}

export class MineShaftCorridor extends MineShaftPiece {
  private hasRails: boolean; private spiderCorridor: boolean; private hasPlacedSpider = false; private numSections: number;
  constructor(genDepth: number, random: RandomSource, box: BB, dir: number, type: MineshaftType) {
    super('mineshaft_corridor', genDepth, type, box);
    this.setOrientation(dir);
    this.hasRails = random.nextIntB(3) === 0;
    this.spiderCorridor = !this.hasRails && random.nextIntB(23) === 0;
    this.numSections = Math.trunc((dir === NORTH || dir === SOUTH ? box.z1 - box.z0 + 1 : box.x1 - box.x0 + 1) / 5);
  }
  static findCorridorSize(pieces: StructurePiece[], random: RandomSource, x: number, y: number, z: number, dir: number): BB | null {
    for (let n = random.nextIntB(3) + 2; n > 0; n--) {
      const len = n * 5;
      const box = dir === SOUTH ? new BB(0, 0, 0, 2, 2, len - 1) : dir === WEST ? new BB(-(len - 1), 0, 0, 0, 2, 2) : dir === EAST ? new BB(0, 0, 0, len - 1, 2, 2) : new BB(0, 0, -(len - 1), 2, 2, 0);
      box.move(x, y, z);
      if (!collides(pieces, box)) return box;
    }
    return null;
  }
  addChildren(start: StructurePiece, pieces: StructurePiece[], random: RandomSource) {
    const depth = this.genDepth, end = random.nextIntB(4), o = this.orientation, b = this.box;
    const gen = (x: number, y: number, z: number, d: number, dep: number) => generateAndAddPiece(start, pieces, random, x, y, z, d, dep);
    const ry = () => b.y0 - 1 + random.nextIntB(3);
    if (o === SOUTH) {
      if (end <= 1) gen(b.x0, ry(), b.z1 + 1, o, depth); else if (end === 2) gen(b.x0 - 1, ry(), b.z1 - 3, WEST, depth); else gen(b.x1 + 1, ry(), b.z1 - 3, EAST, depth);
    } else if (o === WEST) {
      if (end <= 1) gen(b.x0 - 1, ry(), b.z0, o, depth); else if (end === 2) gen(b.x0, ry(), b.z0 - 1, NORTH, depth); else gen(b.x0, ry(), b.z1 + 1, SOUTH, depth);
    } else if (o === EAST) {
      if (end <= 1) gen(b.x1 + 1, ry(), b.z0, o, depth); else if (end === 2) gen(b.x1 - 3, ry(), b.z0 - 1, NORTH, depth); else gen(b.x1 - 3, ry(), b.z1 + 1, SOUTH, depth);
    } else {
      if (end <= 1) gen(b.x0, ry(), b.z0 - 1, o, depth); else if (end === 2) gen(b.x0 - 1, ry(), b.z0, WEST, depth); else gen(b.x1 + 1, ry(), b.z0, EAST, depth);
    }
    if (depth >= 8) return;
    if (o !== NORTH && o !== SOUTH) {
      for (let x = b.x0 + 3; x + 3 <= b.x1; x += 5) {
        const s = random.nextIntB(5);
        if (s === 0) gen(x, b.y0, b.z0 - 1, NORTH, depth + 1); else if (s === 1) gen(x, b.y0, b.z1 + 1, SOUTH, depth + 1);
      }
    } else {
      for (let z = b.z0 + 3; z + 3 <= b.z1; z += 5) {
        const s = random.nextIntB(5);
        if (s === 0) gen(b.x0 - 1, b.y0, z, WEST, depth + 1); else if (s === 1) gen(b.x1 + 1, b.y0, z, EAST, depth + 1);
      }
    }
  }
  /** MineShaftCorridor.createChest: a rail with a chest minecart on it, where there is air on something */
  createChest(c: PieceCtx, x: number, y: number, z: number, loot: string): boolean {
    const [wx, wy, wz] = this.worldPos(x, y, z), L = c.D.L;
    if (!c.box.inside(wx, wy, wz) || !L.isAir(L.get(wx, wy, wz)) || L.isAir(L.get(wx, wy - 1, wz))) return false;
    this.placeBlock(c, this.st(c.D, 'rail').setValue('shape', c.random.nextBoolean() ? 'north_south' : 'east_west'), x, y, z);
    c.out.ents.push({ x: wx + 0.5, y: wy + 0.5, z: wz + 0.5, yaw: 0, nbt: { id: 'minecraft:chest_minecart', LootTable: 'minecraft:' + loot, LootTableSeed: String(c.random.nextLong()) } });
    return true;
  }
  postProcess(c: PieceCtx) {
    if (this.isInInvalidLocation(c)) return;
    const random = c.random, air = this.caveAir(c), length = this.numSections * 5 - 1, planks = this.planks(c);
    this.generateBox(c, 0, 0, 0, 2, 1, length, air, air, false);
    this.generateMaybeBox(c, fr(0.8), 0, 2, 0, 2, 2, length, air, air, false, false);
    if (this.spiderCorridor) this.generateMaybeBox(c, fr(0.6), 0, 0, 0, 2, 1, length, this.st(c.D, 'cobweb'), air, false, true);
    for (let section = 0; section < this.numSections; section++) {
      const z = 2 + section * 5;
      this.placeSupport(c, 0, 0, z, 2, 2, random);
      this.maybePlaceCobWeb(c, fr(0.1), 0, 2, z - 1);
      this.maybePlaceCobWeb(c, fr(0.1), 2, 2, z - 1);
      this.maybePlaceCobWeb(c, fr(0.1), 0, 2, z + 1);
      this.maybePlaceCobWeb(c, fr(0.1), 2, 2, z + 1);
      this.maybePlaceCobWeb(c, fr(0.05), 0, 2, z - 2);
      this.maybePlaceCobWeb(c, fr(0.05), 2, 2, z - 2);
      this.maybePlaceCobWeb(c, fr(0.05), 0, 2, z + 2);
      this.maybePlaceCobWeb(c, fr(0.05), 2, 2, z + 2);
      if (random.nextIntB(100) === 0) this.createChest(c, 2, 0, z - 1, 'chests/abandoned_mineshaft');
      if (random.nextIntB(100) === 0) this.createChest(c, 0, 0, z + 1, 'chests/abandoned_mineshaft');
      if (this.spiderCorridor && !this.hasPlacedSpider) {
        const nz = z - 1 + random.nextIntB(3), [wx, wy, wz] = this.worldPos(1, 0, nz);
        if (c.box.inside(wx, wy, wz) && this.isInterior(c, 1, 0, nz)) { this.hasPlacedSpider = true; this.placeSpawner(c, wx, wy, wz, 'cave_spider'); }
      }
    }
    for (let x = 0; x <= 2; x++) for (let z = 0; z <= length; z++) this.setPlanksBlock(c, planks, x, -1, z);
    this.placeDoubleLowerOrUpperSupport(c, 0, -1, 2);
    if (this.numSections > 1) this.placeDoubleLowerOrUpperSupport(c, 0, -1, length - 2);
    if (this.hasRails) {
      const rail = this.st(c.D, 'rail').setValue('shape', 'north_south'), L = c.D.L;
      for (let z = 0; z <= length; z++) {
        const floor = this.getBlock(c, 1, -1, z);
        if (!L.isAir(floor) && (L.flags[floor] & 4) !== 0) this.maybeGenerateBlock(c, this.isInterior(c, 1, 0, z) ? fr(0.7) : fr(0.9), 1, 0, z, rail);
      }
    }
  }
  private placeDoubleLowerOrUpperSupport(c: PieceCtx, x: number, y: number, z: number) {
    const wood = this.wood(c), planks = this.planks(c), b = c.D.blocks, pb = b.stateBlock[planks.s];
    if (b.stateBlock[this.getBlock(c, x, y, z)] === pb) this.fillPillarDownOrChainUp(c, wood, x, y, z);
    if (b.stateBlock[this.getBlock(c, x + 2, y, z)] === pb) this.fillPillarDownOrChainUp(c, wood, x + 2, y, z);
  }
  /** a column down to the first sturdy block */
  fillColumnDown(c: PieceCtx, s: BS, x: number, startY: number, z: number) {
    const [wx, wy0, wz] = this.worldPos(x, startY, z), L = c.D.L;
    if (!c.box.inside(wx, wy0, wz)) return;
    let y = wy0;
    while (this.isReplaceableByStructures(c, L.get(wx, y, wz)) && y > L.minY + 1) y--;
    if (!L.sturdy(L.get(wx, y, wz), UP)) return;
    while (y < wy0) { y++; L.set(wx, y, wz, s.s); }
  }
  /** a pillar of logs down to the ground, or else a fence and chains up to the ceiling */
  private fillPillarDownOrChainUp(c: PieceCtx, pillar: BS, x: number, y: number, z: number) {
    const [wx, wy, wz] = this.worldPos(x, y, z), L = c.D.L, b = c.D.blocks, info = c.D.info;
    if (!c.box.inside(wx, wy, wz)) return;
    const lava = b.block('lava');
    const column = (s: number, from: number, to: number) => { for (let py = from; py < to; py++) L.set(wx, py, wz, s); };
    let checkBelow = true, checkAbove = true;
    for (let dist = 1; checkBelow || checkAbove; dist++) {
      if (checkBelow) {
        const py = wy - dist, below = L.get(wx, py, wz), empty = this.isReplaceableByStructures(c, below) && b.stateBlock[below] !== lava;
        if (!empty && L.sturdy(below, UP)) { column(pillar.s, wy - dist + 1, wy); return; }
        checkBelow = dist <= 20 && empty && py > L.minY + 1;
      }
      if (checkAbove) {
        const py = wy + dist, above = L.get(wx, py, wz), empty = this.isReplaceableByStructures(c, above);
        // Block.canSupportCenter, not a falling block
        if (!empty && L.sturdy(above, DOWN, 1) && !info.isA(b.names[b.stateBlock[above]], 'FallingBlock')) {
          L.set(wx, wy + 1, wz, this.fence(c).s);
          column(b.parse('iron_chain'), wy + 2, wy + dist);
          return;
        }
        checkAbove = dist <= 50 && empty && py < L.topY - 1;
      }
    }
  }
  private placeSupport(c: PieceCtx, x0: number, y0: number, z: number, y1: number, x1: number, random: RandomSource) {
    if (!this.isSupportingBox(c, x0, x1, y1, z)) return;
    const planks = this.planks(c), fence = this.fence(c), air = this.caveAir(c);
    this.generateBox(c, x0, y0, z, x0, y1 - 1, z, fence.setValue('west', true), air, false);
    this.generateBox(c, x1, y0, z, x1, y1 - 1, z, fence.setValue('east', true), air, false);
    if (random.nextIntB(4) === 0) {
      this.generateBox(c, x0, y1, z, x0, y1, z, planks, air, false);
      this.generateBox(c, x1, y1, z, x1, y1, z, planks, air, false);
    } else {
      this.generateBox(c, x0, y1, z, x1, y1, z, planks, air, false);
      this.maybeGenerateBlock(c, fr(0.05), x0 + 1, y1, z - 1, this.st(c.D, 'wall_torch').setValue('facing', SOUTH));
      this.maybeGenerateBlock(c, fr(0.05), x0 + 1, y1, z + 1, this.st(c.D, 'wall_torch').setValue('facing', NORTH));
    }
  }
  private maybePlaceCobWeb(c: PieceCtx, prob: number, x: number, y: number, z: number) {
    if (this.isInterior(c, x, y, z) && c.random.nextFloat() < prob && this.hasSturdyNeighbours(c, x, y, z, 2)) this.placeBlock(c, this.st(c.D, 'cobweb'), x, y, z);
  }
  private hasSturdyNeighbours(c: PieceCtx, x: number, y: number, z: number, count: number): boolean {
    const p = this.worldPos(x, y, z), L = c.D.L;
    let n = 0;
    for (let d = 0; d < 6; d++) {
      p[0] += DX6[d]; p[1] += DY6[d]; p[2] += DZ6[d];
      if (c.box.inside(p[0], p[1], p[2]) && L.sturdy(L.get(p[0], p[1], p[2]), OPP6[d]) && ++n >= count) return true;
      p[0] -= DX6[d]; p[1] -= DY6[d]; p[2] -= DZ6[d];
    }
    return false;
  }
}

export class MineShaftCrossing extends MineShaftPiece {
  private isTwoFloored: boolean;
  constructor(genDepth: number, box: BB, private direction: number, type: MineshaftType) {
    super('mineshaft_crossing', genDepth, type, box);
    this.isTwoFloored = box.y1 - box.y0 + 1 > 3;
  }
  static findCrossing(pieces: StructurePiece[], random: RandomSource, x: number, y: number, z: number, dir: number): BB | null {
    const y1 = random.nextIntB(4) === 0 ? 6 : 2;
    const box = dir === SOUTH ? new BB(-1, 0, 0, 3, y1, 4) : dir === WEST ? new BB(-4, 0, -1, 0, y1, 3) : dir === EAST ? new BB(0, 0, -1, 4, y1, 3) : new BB(-1, 0, -4, 3, y1, 0);
    box.move(x, y, z);
    return collides(pieces, box) ? null : box;
  }
  addChildren(start: StructurePiece, pieces: StructurePiece[], random: RandomSource) {
    const depth = this.genDepth, b = this.box, gen = (x: number, y: number, z: number, d: number) => generateAndAddPiece(start, pieces, random, x, y, z, d, depth);
    switch (this.direction) {
      case SOUTH: gen(b.x0 + 1, b.y0, b.z1 + 1, SOUTH); gen(b.x0 - 1, b.y0, b.z0 + 1, WEST); gen(b.x1 + 1, b.y0, b.z0 + 1, EAST); break;
      case WEST: gen(b.x0 + 1, b.y0, b.z0 - 1, NORTH); gen(b.x0 + 1, b.y0, b.z1 + 1, SOUTH); gen(b.x0 - 1, b.y0, b.z0 + 1, WEST); break;
      case EAST: gen(b.x0 + 1, b.y0, b.z0 - 1, NORTH); gen(b.x0 + 1, b.y0, b.z1 + 1, SOUTH); gen(b.x1 + 1, b.y0, b.z0 + 1, EAST); break;
      default: gen(b.x0 + 1, b.y0, b.z0 - 1, NORTH); gen(b.x0 - 1, b.y0, b.z0 + 1, WEST); gen(b.x1 + 1, b.y0, b.z0 + 1, EAST);
    }
    if (this.isTwoFloored) {
      if (random.nextBoolean()) gen(b.x0 + 1, b.y0 + 3 + 1, b.z0 - 1, NORTH);
      if (random.nextBoolean()) gen(b.x0 - 1, b.y0 + 3 + 1, b.z0 + 1, WEST);
      if (random.nextBoolean()) gen(b.x1 + 1, b.y0 + 3 + 1, b.z0 + 1, EAST);
      if (random.nextBoolean()) gen(b.x0 + 1, b.y0 + 3 + 1, b.z1 + 1, SOUTH);
    }
  }
  postProcess(c: PieceCtx) {
    if (this.isInInvalidLocation(c)) return;
    const b = this.box, air = this.caveAir(c), planks = this.planks(c);
    if (this.isTwoFloored) {
      this.generateBox(c, b.x0 + 1, b.y0, b.z0, b.x1 - 1, b.y0 + 3 - 1, b.z1, air, air, false);
      this.generateBox(c, b.x0, b.y0, b.z0 + 1, b.x1, b.y0 + 3 - 1, b.z1 - 1, air, air, false);
      this.generateBox(c, b.x0 + 1, b.y1 - 2, b.z0, b.x1 - 1, b.y1, b.z1, air, air, false);
      this.generateBox(c, b.x0, b.y1 - 2, b.z0 + 1, b.x1, b.y1, b.z1 - 1, air, air, false);
      this.generateBox(c, b.x0 + 1, b.y0 + 3, b.z0 + 1, b.x1 - 1, b.y0 + 3, b.z1 - 1, air, air, false);
    } else {
      this.generateBox(c, b.x0 + 1, b.y0, b.z0, b.x1 - 1, b.y1, b.z1, air, air, false);
      this.generateBox(c, b.x0, b.y0, b.z0 + 1, b.x1, b.y1, b.z1 - 1, air, air, false);
    }
    this.placeSupportPillar(c, b.x0 + 1, b.y0, b.z0 + 1, b.y1);
    this.placeSupportPillar(c, b.x0 + 1, b.y0, b.z1 - 1, b.y1);
    this.placeSupportPillar(c, b.x1 - 1, b.y0, b.z0 + 1, b.y1);
    this.placeSupportPillar(c, b.x1 - 1, b.y0, b.z1 - 1, b.y1);
    const y = b.y0 - 1;
    for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) this.setPlanksBlock(c, planks, x, y, z);
  }
  private placeSupportPillar(c: PieceCtx, x: number, y0: number, z: number, y1: number) {
    if (!c.D.L.isAir(this.getBlock(c, x, y1 + 1, z))) this.generateBox(c, x, y0, z, x, y1, z, this.planks(c), this.caveAir(c), false);
  }
}

export class MineShaftRoom extends MineShaftPiece {
  private childEntranceBoxes: BB[] = [];
  constructor(genDepth: number, random: RandomSource, west: number, north: number, type: MineshaftType) {
    const x1 = west + 7 + random.nextIntB(6), y1 = 54 + random.nextIntB(6), z1 = north + 7 + random.nextIntB(6);
    super('mineshaft_room', genDepth, type, new BB(west, 50, north, x1, y1, z1));
  }
  addChildren(start: StructurePiece, pieces: StructurePiece[], random: RandomSource) {
    const depth = this.genDepth, b = this.box, xs = b.x1 - b.x0 + 1, zs = b.z1 - b.z0 + 1;
    let hs = b.y1 - b.y0 + 1 - 3 - 1; if (hs <= 0) hs = 1;
    const side = (span: number, at: (pos: number, y: number) => [number, number, number, number], entrance: (cb: BB) => BB) => {
      for (let pos = 0; pos < span; ) {
        pos += random.nextIntB(span);
        if (pos + 3 > span) break;
        const y = b.y0 + random.nextIntB(hs) + 1, [x, yy, z, d] = at(pos, y);
        const child = generateAndAddPiece(start, pieces, random, x, yy, z, d, depth);
        if (child) this.childEntranceBoxes.push(entrance(child.box));
        pos += 4;
      }
    };
    side(xs, (pos, y) => [b.x0 + pos, y, b.z0 - 1, NORTH], (cb) => new BB(cb.x0, cb.y0, b.z0, cb.x1, cb.y1, b.z0 + 1));
    side(xs, (pos, y) => [b.x0 + pos, y, b.z1 + 1, SOUTH], (cb) => new BB(cb.x0, cb.y0, b.z1 - 1, cb.x1, cb.y1, b.z1));
    side(zs, (pos, y) => [b.x0 - 1, y, b.z0 + pos, WEST], (cb) => new BB(b.x0, cb.y0, cb.z0, b.x0 + 1, cb.y1, cb.z1));
    side(zs, (pos, y) => [b.x1 + 1, y, b.z0 + pos, EAST], (cb) => new BB(b.x1 - 1, cb.y0, cb.z0, b.x1, cb.y1, cb.z1));
  }
  postProcess(c: PieceCtx) {
    if (this.isInInvalidLocation(c)) return;
    const b = this.box, air = this.caveAir(c);
    this.generateBox(c, b.x0, b.y0 + 1, b.z0, b.x1, Math.min(b.y0 + 3, b.y1), b.z1, air, air, false);
    for (const e of this.childEntranceBoxes) this.generateBox(c, e.x0, e.y1 - 2, e.z0, e.x1, e.y1, e.z1, air, air, false);
    this.generateUpperHalfSphere(c, b.x0, b.y0 + 4, b.z0, b.x1, b.y1, b.z1, air, false);
  }
  move(dx: number, dy: number, dz: number) { super.move(dx, dy, dz); for (const e of this.childEntranceBoxes) e.move(dx, dy, dz); }
}

export class MineShaftStairs extends MineShaftPiece {
  constructor(genDepth: number, box: BB, dir: number, type: MineshaftType) { super('mineshaft_stairs', genDepth, type, box); this.setOrientation(dir); }
  static findStairs(pieces: StructurePiece[], x: number, y: number, z: number, dir: number): BB | null {
    const box = dir === SOUTH ? new BB(0, -5, 0, 2, 2, 8) : dir === WEST ? new BB(-8, -5, 0, 0, 2, 2) : dir === EAST ? new BB(0, -5, 0, 8, 2, 2) : new BB(0, -5, -8, 2, 2, 0);
    box.move(x, y, z);
    return collides(pieces, box) ? null : box;
  }
  addChildren(start: StructurePiece, pieces: StructurePiece[], random: RandomSource) {
    const b = this.box, d = this.genDepth, o = this.orientation;
    if (o === SOUTH) generateAndAddPiece(start, pieces, random, b.x0, b.y0, b.z1 + 1, SOUTH, d);
    else if (o === WEST) generateAndAddPiece(start, pieces, random, b.x0 - 1, b.y0, b.z0, WEST, d);
    else if (o === EAST) generateAndAddPiece(start, pieces, random, b.x1 + 1, b.y0, b.z0, EAST, d);
    else generateAndAddPiece(start, pieces, random, b.x0, b.y0, b.z0 - 1, NORTH, d);
  }
  postProcess(c: PieceCtx) {
    if (this.isInInvalidLocation(c)) return;
    const air = this.caveAir(c);
    this.generateBox(c, 0, 5, 0, 2, 7, 1, air, air, false);
    this.generateBox(c, 0, 0, 7, 2, 2, 8, air, air, false);
    for (let i = 0; i < 5; i++) this.generateBox(c, 0, 5 - i - (i < 4 ? 1 : 0), 2 + i, 2, 7 - i, 2 + i, air, air, false);
  }
}

/**
 * MineshaftStructure.findGenerationPoint: the room near the chunk's corner and everything that grows from it, then moved
 * below the sea (a normal one) or to a height between the sea and the surface (a badlands one). Returns the pieces and
 * the start position the biome is checked at.
 */
export function mineshaftPieces(random: RandomSource, cx: number, cz: number, type: MineshaftType, surface: (x: number, z: number) => number): { pieces: StructurePiece[]; y: number } {
  random.nextDouble();
  const pieces: StructurePiece[] = [], room = new MineShaftRoom(0, random, (cx << 4) + 2, (cz << 4) + 2, type);
  pieces.push(room);
  room.addChildren(room, pieces, random);
  const box = pieces[0].box.copy(); for (const p of pieces) box.encapsulateBox(p.box);
  const sea = 63;
  let dy: number;
  if (type === 'mesa') {
    const ctr = box.center(), h = surface(ctr[0], ctr[2]);
    const target = h <= sea ? sea : sea + random.nextIntB(h - sea + 1);
    dy = target - ctr[1];
  } else {
    // StructurePiecesBuilder.moveBelowSeaLevel
    const maxY = sea - 10;
    let y1 = box.y1 - box.y0 + 1 + MIN_Y + 1;
    if (y1 < maxY) y1 += random.nextIntB(maxY - y1);
    dy = y1 - box.y1;
  }
  for (const p of pieces) p.move(0, dy, 0);
  return { pieces, y: 50 + dy };
}
