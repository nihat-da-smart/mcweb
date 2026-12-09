// Strongholds (StrongholdStructure and StrongholdPieces, translated from the game's code): corridors, crossings, prison
// cells, libraries, stairs and the portal room with its end portal frames, grown from a start staircase up to 50 deep.
import type { RandomSource } from '../random';
import { MIN_Y } from '../feat/level';
import { BB } from './jigsaw';
import { StructurePiece, BlockSelector, BS, randomHorizontal, NORTH, SOUTH, EAST, WEST, type PieceCtx } from './piece';
import type { Core } from '../feat/core';

const fr = Math.fround;
const UP = 1;
type Door = 'opening' | 'wood_door' | 'grates' | 'iron_door';

/** BoundingBox.orientBox */
export function orientBox(x: number, y: number, z: number, ox: number, oy: number, oz: number, w: number, h: number, d: number, dir: number): BB {
  switch (dir) {
    case NORTH: return new BB(x + ox, y + oy, z - d + 1 + oz, x + w - 1 + ox, y + h - 1 + oy, z + oz);
    case WEST: return new BB(x - d + 1 + oz, y + oy, z + ox, x + oz, y + h - 1 + oy, z + w - 1 + ox);
    case EAST: return new BB(x + oz, y + oy, z + ox, x + d - 1 + oz, y + h - 1 + oy, z + w - 1 + ox);
    default: return new BB(x + ox, y + oy, z + oz, x + w - 1 + ox, y + h - 1 + oy, z + d - 1 + oz);
  }
}

/** StrongholdPieces.PieceWeight */
class PieceWeight {
  placeCount = 0;
  constructor(readonly kind: string, readonly weight: number, readonly maxPlaceCount: number, readonly minDepth = -1) {}
  doPlace(depth: number) { return (this.maxPlaceCount === 0 || this.placeCount < this.maxPlaceCount) && depth > this.minDepth; }
  isValid() { return this.maxPlaceCount === 0 || this.placeCount < this.maxPlaceCount; }
}
/** what StrongholdPieces keeps in static fields while a stronghold grows */
class Gen {
  pieces: PieceWeight[] = [
    new PieceWeight('Straight', 40, 0), new PieceWeight('PrisonHall', 5, 5), new PieceWeight('LeftTurn', 20, 0), new PieceWeight('RightTurn', 20, 0),
    new PieceWeight('RoomCrossing', 10, 6), new PieceWeight('StraightStairsDown', 5, 5), new PieceWeight('StairsDown', 5, 5), new PieceWeight('FiveCrossing', 5, 4),
    new PieceWeight('ChestCorridor', 5, 4), new PieceWeight('Library', 10, 2, 4), new PieceWeight('PortalRoom', 20, 1, 5),
  ];
  imposed: string | null = null; totalWeight = 0;
  constructor(readonly all: StructurePiece[]) {}
  collides(b: BB) { return this.all.find((p) => p.box.intersects(b)) ?? null; }
  updatePieceWeight(): boolean {
    let any = false; this.totalWeight = 0;
    for (const p of this.pieces) { if (p.maxPlaceCount > 0 && p.placeCount < p.maxPlaceCount) any = true; this.totalWeight += p.weight; }
    return any;
  }
}
const isOkBox = (b: BB) => b.y0 > 10;

function findAndCreatePieceFactory(g: Gen, kind: string, random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): StrongholdPiece | null {
  const free = (b: BB) => isOkBox(b) && !g.collides(b);
  switch (kind) {
    case 'Straight': { const b = orientBox(x, y, z, -1, -1, 0, 5, 5, 7, dir); return free(b) ? new Straight(depth, random, b, dir) : null; }
    case 'PrisonHall': { const b = orientBox(x, y, z, -1, -1, 0, 9, 5, 11, dir); return free(b) ? new PrisonHall(depth, random, b, dir) : null; }
    case 'LeftTurn': { const b = orientBox(x, y, z, -1, -1, 0, 5, 5, 5, dir); return free(b) ? new LeftTurn(depth, random, b, dir) : null; }
    case 'RightTurn': { const b = orientBox(x, y, z, -1, -1, 0, 5, 5, 5, dir); return free(b) ? new RightTurn(depth, random, b, dir) : null; }
    case 'RoomCrossing': { const b = orientBox(x, y, z, -4, -1, 0, 11, 7, 11, dir); return free(b) ? new RoomCrossing(depth, random, b, dir) : null; }
    case 'StraightStairsDown': { const b = orientBox(x, y, z, -1, -7, 0, 5, 11, 8, dir); return free(b) ? new StraightStairsDown(depth, random, b, dir) : null; }
    case 'StairsDown': { const b = orientBox(x, y, z, -1, -7, 0, 5, 11, 5, dir); return free(b) ? new StairsDown(depth, random, b, dir) : null; }
    case 'FiveCrossing': { const b = orientBox(x, y, z, -4, -3, 0, 10, 9, 11, dir); return free(b) ? new FiveCrossing(depth, random, b, dir) : null; }
    case 'ChestCorridor': { const b = orientBox(x, y, z, -1, -1, 0, 5, 5, 7, dir); return free(b) ? new ChestCorridor(depth, random, b, dir) : null; }
    case 'Library': {
      let b = orientBox(x, y, z, -4, -1, 0, 14, 11, 15, dir);
      if (!free(b)) { b = orientBox(x, y, z, -4, -1, 0, 14, 6, 15, dir); if (!free(b)) return null; }
      return new Library(depth, random, b, dir);
    }
    case 'PortalRoom': { const b = orientBox(x, y, z, -4, -1, 0, 11, 8, 16, dir); return free(b) ? new PortalRoom(depth, b, dir) : null; }
  }
  return null;
}
function generatePieceFromSmallDoor(g: Gen, start: StartPiece, random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): StrongholdPiece | null {
  if (!g.updatePieceWeight()) return null;
  if (g.imposed) {
    const p = findAndCreatePieceFactory(g, g.imposed, random, x, y, z, dir, depth);
    g.imposed = null;
    if (p) return p;
  }
  for (let attempts = 0; attempts < 5; ) {
    attempts++;
    let sel = random.nextIntB(g.totalWeight);
    for (const w of g.pieces) {
      sel -= w.weight;
      if (sel < 0) {
        if (!w.doPlace(depth) || w === start.previousPiece) break;
        const p = findAndCreatePieceFactory(g, w.kind, random, x, y, z, dir, depth);
        if (p) {
          w.placeCount++; start.previousPiece = w;
          if (!w.isValid()) g.pieces.splice(g.pieces.indexOf(w), 1);
          return p;
        }
      }
    }
  }
  const b = FillerCorridor.findPieceBox(g, x, y, z, dir);
  return b && b.y0 > 1 ? new FillerCorridor(depth, b, dir) : null;
}
function generateAndAddPiece(g: Gen, start: StartPiece, random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): StructurePiece | null {
  if (depth > 50) return null;
  if (Math.abs(x - start.box.x0) > 112 || Math.abs(z - start.box.z0) > 112) return null;
  const p = generatePieceFromSmallDoor(g, start, random, x, y, z, dir, depth + 1);
  if (p) { g.all.push(p); start.pendingChildren.push(p); }
  return p;
}

/** StrongholdPieces.SmoothStoneSelector: edges of stone bricks, cracked, mossy, now and then infested; inside cave air */
class SmoothStoneSelector extends BlockSelector {
  constructor(private piece: StructurePiece, private D: Core) { super(); }
  nextFor(random: RandomSource, _x: number, _y: number, _z: number, edge: boolean) {
    const S = (n: string) => this.piece.st(this.D, n);
    if (!edge) { this.next = S('cave_air'); return; }
    const s = random.nextFloat();
    this.next = s < fr(0.2) ? S('cracked_stone_bricks') : s < fr(0.5) ? S('mossy_stone_bricks') : s < fr(0.55) ? S('infested_stone_bricks') : S('stone_bricks');
  }
}

abstract class StrongholdPiece extends StructurePiece {
  entryDoor: Door = 'opening';
  g: Gen | null = null;
  inChunk(c: PieceCtx, x: number, y: number, z: number) { const p = this.worldPos(x, y, z); return c.box.inside(p[0], p[1], p[2]); }
  sel(c: PieceCtx) { return new SmoothStoneSelector(this, c.D); }
  randomSmallDoor(random: RandomSource): Door { const s = random.nextIntB(5); return s === 2 ? 'wood_door' : s === 3 ? 'grates' : s === 4 ? 'iron_door' : 'opening'; }
  generateSmallDoor(c: PieceCtx, door: Door, x: number, y: number, z: number) {
    const air = this.st(c.D, 'cave_air'), S = (n: string) => this.st(c.D, n), bricks = S('stone_bricks');
    if (door === 'opening') { this.generateBox(c, x, y, z, x + 3 - 1, y + 3 - 1, z, air, air, false); return; }
    if (door === 'grates') {
      this.placeBlock(c, air, x + 1, y, z); this.placeBlock(c, air, x + 1, y + 1, z);
      const w = S('iron_bars').setValue('west', true), e = S('iron_bars').setValue('east', true), ew = S('iron_bars').setValue('east', true).setValue('west', true);
      this.placeBlock(c, w, x, y, z); this.placeBlock(c, w, x, y + 1, z);
      this.placeBlock(c, ew, x, y + 2, z); this.placeBlock(c, ew, x + 1, y + 2, z); this.placeBlock(c, ew, x + 2, y + 2, z);
      this.placeBlock(c, e, x + 2, y + 1, z); this.placeBlock(c, e, x + 2, y, z);
      return;
    }
    this.placeBlock(c, bricks, x, y, z); this.placeBlock(c, bricks, x, y + 1, z); this.placeBlock(c, bricks, x, y + 2, z);
    this.placeBlock(c, bricks, x + 1, y + 2, z); this.placeBlock(c, bricks, x + 2, y + 2, z); this.placeBlock(c, bricks, x + 2, y + 1, z); this.placeBlock(c, bricks, x + 2, y, z);
    const block = door === 'wood_door' ? 'oak_door' : 'iron_door';
    this.placeBlock(c, S(block), x + 1, y, z);
    this.placeBlock(c, S(block).setValue('half', 'upper'), x + 1, y + 1, z);
    if (door === 'iron_door') {
      this.placeBlock(c, S('stone_button').setValue('facing', NORTH), x + 2, y + 1, z + 1);
      this.placeBlock(c, S('stone_button').setValue('facing', SOUTH), x + 2, y + 1, z - 1);
    }
  }
  forward(start: StartPiece, random: RandomSource, xOff: number, yOff: number) {
    const b = this.box, g = start.g!, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: return generateAndAddPiece(g, start, random, b.x0 + xOff, b.y0 + yOff, b.z0 - 1, NORTH, d);
      case SOUTH: return generateAndAddPiece(g, start, random, b.x0 + xOff, b.y0 + yOff, b.z1 + 1, SOUTH, d);
      case WEST: return generateAndAddPiece(g, start, random, b.x0 - 1, b.y0 + yOff, b.z0 + xOff, WEST, d);
      case EAST: return generateAndAddPiece(g, start, random, b.x1 + 1, b.y0 + yOff, b.z0 + xOff, EAST, d);
    }
    return null;
  }
  left(start: StartPiece, random: RandomSource, yOff: number, zOff: number) {
    const b = this.box, g = start.g!, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: case SOUTH: return generateAndAddPiece(g, start, random, b.x0 - 1, b.y0 + yOff, b.z0 + zOff, WEST, d);
      case WEST: case EAST: return generateAndAddPiece(g, start, random, b.x0 + zOff, b.y0 + yOff, b.z0 - 1, NORTH, d);
    }
    return null;
  }
  right(start: StartPiece, random: RandomSource, yOff: number, zOff: number) {
    const b = this.box, g = start.g!, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: case SOUTH: return generateAndAddPiece(g, start, random, b.x1 + 1, b.y0 + yOff, b.z0 + zOff, EAST, d);
      case WEST: case EAST: return generateAndAddPiece(g, start, random, b.x0 + zOff, b.y0 + yOff, b.z1 + 1, SOUTH, d);
    }
    return null;
  }
}
export class ChestCorridor extends StrongholdPiece {
  private hasPlacedChest = false;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_chest_corridor', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 4, 6, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 1, 0);
         this.generateSmallDoor(c, 'opening', 1, 1, 6);
         this.generateBox(c, 3, 1, 2, 3, 1, 4, this.st(c.D, 'stone_bricks'), this.st(c.D, 'stone_bricks'), false);
         this.placeBlock(c, this.st(c.D, 'stone_brick_slab'), 3, 1, 1);
         this.placeBlock(c, this.st(c.D, 'stone_brick_slab'), 3, 1, 5);
         this.placeBlock(c, this.st(c.D, 'stone_brick_slab'), 3, 2, 2);
         this.placeBlock(c, this.st(c.D, 'stone_brick_slab'), 3, 2, 4);

         for (let z = 2; z <= 4; z++) {
            this.placeBlock(c, this.st(c.D, 'stone_brick_slab'), 2, 1, z);
         }

         if (!this.hasPlacedChest && this.inChunk(c, 3, 2, 3)) {
            this.hasPlacedChest = true;
            this.createChest(c, 3, 2, 3, 'chests/stronghold_corridor');
         }
      
  }
}
export class FillerCorridor extends StrongholdPiece {
  private steps: number;
  constructor(depth: number, box: BB, dir: number) { super('stronghold_filler_corridor', depth, box); this.setOrientation(dir); this.steps = dir !== NORTH && dir !== SOUTH ? box.x1 - box.x0 + 1 : box.z1 - box.z0 + 1; }
  static findPieceBox(g: Gen, x: number, y: number, z: number, dir: number): BB | null {
    let box = orientBox(x, y, z, -1, -1, 0, 5, 5, 4, dir);
    const hit = g.collides(box);
    if (!hit) return null;
    if (hit.box.y0 === box.y0) for (let depth = 2; depth >= 1; depth--) {
      box = orientBox(x, y, z, -1, -1, 0, 5, 5, depth, dir);
      if (!hit.box.intersects(box)) return orientBox(x, y, z, -1, -1, 0, 5, 5, depth + 1, dir);
    }
    return null;
  }
  postProcess(c: PieceCtx) {
         for (let i = 0; i < this.steps; i++) {
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 0, 0, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 0, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 0, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 0, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 4, 0, i);

            for (let y = 1; y <= 3; y++) {
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 0, y, i);
               this.placeBlock(c, this.st(c.D, 'cave_air'), 1, y, i);
               this.placeBlock(c, this.st(c.D, 'cave_air'), 2, y, i);
               this.placeBlock(c, this.st(c.D, 'cave_air'), 3, y, i);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 4, y, i);
            }

            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 0, 4, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 4, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 4, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 4, i);
            this.placeBlock(c, this.st(c.D, 'stone_bricks'), 4, 4, i);
         }
      
  }
}
export class FiveCrossing extends StrongholdPiece {
  private leftLow: boolean; private leftHigh: boolean; private rightLow: boolean; private rightHigh: boolean;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) {
    super('stronghold_five_crossing', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random);
    this.leftLow = random.nextBoolean(); this.leftHigh = random.nextBoolean(); this.rightLow = random.nextBoolean(); this.rightHigh = random.nextIntB(3) > 0;
  }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) {
    let a = 3, b = 5;
    if (this.orientation === WEST || this.orientation === NORTH) { a = 8 - a; b = 8 - b; }
    const s = start as StartPiece;
    this.forward(s, random, 5, 1);
    if (this.leftLow) this.left(s, random, a, 1);
    if (this.leftHigh) this.left(s, random, b, 7);
    if (this.rightLow) this.right(s, random, a, 1);
    if (this.rightHigh) this.right(s, random, b, 7);
  }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 9, 8, 10, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 4, 3, 0);
         if (this.leftLow) {
            this.generateBox(c, 0, 3, 1, 0, 5, 3, air, air, false);
         }

         if (this.rightLow) {
            this.generateBox(c, 9, 3, 1, 9, 5, 3, air, air, false);
         }

         if (this.leftHigh) {
            this.generateBox(c, 0, 5, 7, 0, 7, 9, air, air, false);
         }

         if (this.rightHigh) {
            this.generateBox(c, 9, 5, 7, 9, 7, 9, air, air, false);
         }

         this.generateBox(c, 5, 1, 10, 7, 3, 10, air, air, false);
         this.generateBoxSel(c, 1, 2, 1, 8, 2, 6, false, sel);
         this.generateBoxSel(c, 4, 1, 5, 4, 4, 9, false, sel);
         this.generateBoxSel(c, 8, 1, 5, 8, 4, 9, false, sel);
         this.generateBoxSel(c, 1, 4, 7, 3, 4, 9, false, sel);
         this.generateBoxSel(c, 1, 3, 5, 3, 3, 6, false, sel);
         this.generateBox(c, 1, 3, 4, 3, 3, 4, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBox(c, 1, 4, 6, 3, 4, 6, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBoxSel(c, 5, 1, 7, 7, 1, 8, false, sel);
         this.generateBox(c, 5, 1, 9, 7, 1, 9, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBox(c, 5, 2, 7, 7, 2, 7, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBox(c, 4, 5, 7, 4, 5, 9, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBox(c, 8, 5, 7, 8, 5, 9, this.st(c.D, 'smooth_stone_slab'), this.st(c.D, 'smooth_stone_slab'), false);
         this.generateBox(c, 5, 5, 7, 7, 5, 9, this.st(c.D, 'smooth_stone_slab').setValue('type', 'double'), this.st(c.D, 'smooth_stone_slab').setValue('type', 'double'), false);
         this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', SOUTH), 6, 5, 6);
      
  }
}
export class LeftTurn extends StrongholdPiece {
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_left_turn', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { if (this.orientation !== NORTH && this.orientation !== EAST) this.right(start as StartPiece, random, 1, 1); else this.left(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 4, 4, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 1, 0);
         let orientation = this.orientation;
         if (orientation != NORTH && orientation != EAST) {
            this.generateBox(c, 4, 1, 1, 4, 3, 3, air, air, false);
         } else {
            this.generateBox(c, 0, 1, 1, 0, 3, 3, air, air, false);
         }
      
  }
}
export class Library extends StrongholdPiece {
  private isTall: boolean;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_library', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); this.isTall = box.y1 - box.y0 + 1 > 6; }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         let currentHeight = 11;
         if (!this.isTall) {
            currentHeight = 6;
         }

         this.generateBoxSel(c, 0, 0, 0, 13, currentHeight - 1, 14, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 4, 1, 0);
         this.generateMaybeBox(c, fr(0.07), 2, 1, 1, 11, 4, 13, this.st(c.D, 'cobweb'), this.st(c.D, 'cobweb'), false, false);
         let bookLeft = 1;
         let bookRight = 12;

         for (let d = 1; d <= 13; d++) {
            if ((d - 1) % 4 == 0) {
               this.generateBox(c, 1, 1, d, 1, 4, d, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
               this.generateBox(c, 12, 1, d, 12, 4, d, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', EAST), 2, 3, d);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', WEST), 11, 3, d);
               if (this.isTall) {
                  this.generateBox(c, 1, 6, d, 1, 9, d, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
                  this.generateBox(c, 12, 6, d, 12, 9, d, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
               }
            } else {
               this.generateBox(c, 1, 1, d, 1, 4, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
               this.generateBox(c, 12, 1, d, 12, 4, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
               if (this.isTall) {
                  this.generateBox(c, 1, 6, d, 1, 9, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
                  this.generateBox(c, 12, 6, d, 12, 9, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
               }
            }
         }

         for (let d = 3; d < 12; d += 2) {
            this.generateBox(c, 3, 1, d, 4, 3, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
            this.generateBox(c, 6, 1, d, 7, 3, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
            this.generateBox(c, 9, 1, d, 10, 3, d, this.st(c.D, 'bookshelf'), this.st(c.D, 'bookshelf'), false);
         }

         if (this.isTall) {
            this.generateBox(c, 1, 5, 1, 3, 5, 13, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
            this.generateBox(c, 10, 5, 1, 12, 5, 13, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
            this.generateBox(c, 4, 5, 1, 9, 5, 2, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
            this.generateBox(c, 4, 5, 12, 9, 5, 13, this.st(c.D, 'oak_planks'), this.st(c.D, 'oak_planks'), false);
            this.placeBlock(c, this.st(c.D, 'oak_planks'), 9, 5, 11);
            this.placeBlock(c, this.st(c.D, 'oak_planks'), 8, 5, 11);
            this.placeBlock(c, this.st(c.D, 'oak_planks'), 9, 5, 10);
            let weFence = (this.st(c.D, 'oak_fence').setValue('west', true)).setValue('east', true);
            let nsFence = (this.st(c.D, 'oak_fence').setValue('north', true)).setValue('south', true);
            this.generateBox(c, 3, 6, 3, 3, 6, 11, nsFence, nsFence, false);
            this.generateBox(c, 10, 6, 3, 10, 6, 9, nsFence, nsFence, false);
            this.generateBox(c, 4, 6, 2, 9, 6, 2, weFence, weFence, false);
            this.generateBox(c, 4, 6, 12, 7, 6, 12, weFence, weFence, false);
            this.placeBlock(c, (this.st(c.D, 'oak_fence').setValue('north', true)).setValue('east', true), 3, 6, 2);
            this.placeBlock(c, (this.st(c.D, 'oak_fence').setValue('south', true)).setValue('east', true), 3, 6, 12);
            this.placeBlock(c, (this.st(c.D, 'oak_fence').setValue('north', true)).setValue('west', true), 10, 6, 2);

            for (let i = 0; i <= 2; i++) {
               this.placeBlock(c, (this.st(c.D, 'oak_fence').setValue('south', true)).setValue('west', true), 8 + i, 6, 12 - i);
               if (i != 2) {
                  this.placeBlock(c, (this.st(c.D, 'oak_fence').setValue('north', true)).setValue('east', true), 8 + i, 6, 11 - i);
               }
            }

            let ladder = this.st(c.D, 'ladder').setValue('facing', SOUTH);
            this.placeBlock(c, ladder, 10, 1, 13);
            this.placeBlock(c, ladder, 10, 2, 13);
            this.placeBlock(c, ladder, 10, 3, 13);
            this.placeBlock(c, ladder, 10, 4, 13);
            this.placeBlock(c, ladder, 10, 5, 13);
            this.placeBlock(c, ladder, 10, 6, 13);
            this.placeBlock(c, ladder, 10, 7, 13);
            let x = 7;
            let z = 7;
            let eFence = this.st(c.D, 'oak_fence').setValue('east', true);
            this.placeBlock(c, eFence, 6, 9, 7);
            let wFence = this.st(c.D, 'oak_fence').setValue('west', true);
            this.placeBlock(c, wFence, 7, 9, 7);
            this.placeBlock(c, eFence, 6, 8, 7);
            this.placeBlock(c, wFence, 7, 8, 7);
            let nsweFence = (nsFence.setValue('west', true)).setValue('east', true);
            this.placeBlock(c, nsweFence, 6, 7, 7);
            this.placeBlock(c, nsweFence, 7, 7, 7);
            this.placeBlock(c, eFence, 5, 7, 7);
            this.placeBlock(c, wFence, 8, 7, 7);
            this.placeBlock(c, eFence.setValue('north', true), 6, 7, 6);
            this.placeBlock(c, eFence.setValue('south', true), 6, 7, 8);
            this.placeBlock(c, wFence.setValue('north', true), 7, 7, 6);
            this.placeBlock(c, wFence.setValue('south', true), 7, 7, 8);
            let torch = this.st(c.D, 'torch');
            this.placeBlock(c, torch, 5, 8, 7);
            this.placeBlock(c, torch, 8, 8, 7);
            this.placeBlock(c, torch, 6, 8, 6);
            this.placeBlock(c, torch, 6, 8, 8);
            this.placeBlock(c, torch, 7, 8, 6);
            this.placeBlock(c, torch, 7, 8, 8);
         }

         this.createChest(c, 3, 3, 5, 'chests/stronghold_library');
         if (this.isTall) {
            this.placeBlock(c, air, 12, 9, 1);
            this.createChest(c, 12, 8, 1, 'chests/stronghold_library');
         }
      
  }
}
export class PortalRoom extends StrongholdPiece {
  private hasPlacedSpawner = false;
  constructor(depth: number, box: BB, dir: number) { super('stronghold_portal_room', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece) { if (start) (start as StartPiece).portalRoomPiece = this; }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 10, 7, 15, false, sel);
         this.generateSmallDoor(c, 'grates', 4, 1, 0);
         let y = 6;
         this.generateBoxSel(c, 1, 6, 1, 1, 6, 14, false, sel);
         this.generateBoxSel(c, 9, 6, 1, 9, 6, 14, false, sel);
         this.generateBoxSel(c, 2, 6, 1, 8, 6, 2, false, sel);
         this.generateBoxSel(c, 2, 6, 14, 8, 6, 14, false, sel);
         this.generateBoxSel(c, 1, 1, 1, 2, 1, 4, false, sel);
         this.generateBoxSel(c, 8, 1, 1, 9, 1, 4, false, sel);
         this.generateBox(c, 1, 1, 1, 1, 1, 3, this.st(c.D, 'lava'), this.st(c.D, 'lava'), false);
         this.generateBox(c, 9, 1, 1, 9, 1, 3, this.st(c.D, 'lava'), this.st(c.D, 'lava'), false);
         this.generateBoxSel(c, 3, 1, 8, 7, 1, 12, false, sel);
         this.generateBox(c, 4, 1, 9, 6, 1, 11, this.st(c.D, 'lava'), this.st(c.D, 'lava'), false);
         let nsBars = (this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true);
         let weBars = (this.st(c.D, 'iron_bars').setValue('west', true)).setValue('east', true);

         for (let z = 3; z < 14; z += 2) {
            this.generateBox(c, 0, 3, z, 0, 4, z, nsBars, nsBars, false);
            this.generateBox(c, 10, 3, z, 10, 4, z, nsBars, nsBars, false);
         }

         for (let x = 2; x < 9; x += 2) {
            this.generateBox(c, x, 3, 15, x, 4, 15, weBars, weBars, false);
         }

         let blockState = this.st(c.D, 'stone_brick_stairs').setValue('facing', NORTH);
         this.generateBoxSel(c, 4, 1, 5, 6, 1, 7, false, sel);
         this.generateBoxSel(c, 4, 2, 6, 6, 2, 7, false, sel);
         this.generateBoxSel(c, 4, 3, 7, 6, 3, 7, false, sel);

         for (let x = 4; x <= 6; x++) {
            this.placeBlock(c, blockState, x, 1, 4);
            this.placeBlock(c, blockState, x, 2, 5);
            this.placeBlock(c, blockState, x, 3, 6);
         }

         let northFrame = this.st(c.D, 'end_portal_frame').setValue('facing', NORTH);
         let southFrame = this.st(c.D, 'end_portal_frame').setValue('facing', SOUTH);
         let eastFrame = this.st(c.D, 'end_portal_frame').setValue('facing', EAST);
         let westFrame = this.st(c.D, 'end_portal_frame').setValue('facing', WEST);
         let allEyes = true;
         const eyes: boolean[] = new Array(12).fill(false);

         for (let i = 0; i < eyes.length; i++) {
            eyes[i] = random.nextFloat() > fr(0.9);
            allEyes = allEyes && eyes[i];
         }

         this.placeBlock(c, northFrame.setValue('has_eye', eyes[0]), 4, 3, 8);
         this.placeBlock(c, northFrame.setValue('has_eye', eyes[1]), 5, 3, 8);
         this.placeBlock(c, northFrame.setValue('has_eye', eyes[2]), 6, 3, 8);
         this.placeBlock(c, southFrame.setValue('has_eye', eyes[3]), 4, 3, 12);
         this.placeBlock(c, southFrame.setValue('has_eye', eyes[4]), 5, 3, 12);
         this.placeBlock(c, southFrame.setValue('has_eye', eyes[5]), 6, 3, 12);
         this.placeBlock(c, eastFrame.setValue('has_eye', eyes[6]), 3, 3, 9);
         this.placeBlock(c, eastFrame.setValue('has_eye', eyes[7]), 3, 3, 10);
         this.placeBlock(c, eastFrame.setValue('has_eye', eyes[8]), 3, 3, 11);
         this.placeBlock(c, westFrame.setValue('has_eye', eyes[9]), 7, 3, 9);
         this.placeBlock(c, westFrame.setValue('has_eye', eyes[10]), 7, 3, 10);
         this.placeBlock(c, westFrame.setValue('has_eye', eyes[11]), 7, 3, 11);
         if (allEyes) {
            let portal = this.st(c.D, 'end_portal');
            this.placeBlock(c, portal, 4, 3, 9);
            this.placeBlock(c, portal, 5, 3, 9);
            this.placeBlock(c, portal, 6, 3, 9);
            this.placeBlock(c, portal, 4, 3, 10);
            this.placeBlock(c, portal, 5, 3, 10);
            this.placeBlock(c, portal, 6, 3, 10);
            this.placeBlock(c, portal, 4, 3, 11);
            this.placeBlock(c, portal, 5, 3, 11);
            this.placeBlock(c, portal, 6, 3, 11);
         }

         if (!this.hasPlacedSpawner) {
            const pos = this.worldPos(5, 3, 6);
         if (c.box.inside(pos[0], pos[1], pos[2])) { this.hasPlacedSpawner = true; this.placeSpawner(c, pos[0], pos[1], pos[2], 'silverfish'); }
         }
      
  }
}
export class PrisonHall extends StrongholdPiece {
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_prison_hall', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 8, 4, 10, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 1, 0);
         this.generateBox(c, 1, 1, 10, 3, 3, 10, air, air, false);
         this.generateBoxSel(c, 4, 1, 1, 4, 3, 1, false, sel);
         this.generateBoxSel(c, 4, 1, 3, 4, 3, 3, false, sel);
         this.generateBoxSel(c, 4, 1, 7, 4, 3, 7, false, sel);
         this.generateBoxSel(c, 4, 1, 9, 4, 3, 9, false, sel);

         for (let y = 1; y <= 3; y++) {
            this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true), 4, y, 4);
            this.placeBlock(c, ((this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true)).setValue('east', true), 4, y, 5);
            this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true), 4, y, 6);
            this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('west', true)).setValue('east', true), 5, y, 5);
            this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('west', true)).setValue('east', true), 6, y, 5);
            this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('west', true)).setValue('east', true), 7, y, 5);
         }

         this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true), 4, 3, 2);
         this.placeBlock(c, (this.st(c.D, 'iron_bars').setValue('north', true)).setValue('south', true), 4, 3, 8);
         let doorBottom = this.st(c.D, 'iron_door').setValue('facing', WEST);
         let doorTop = (this.st(c.D, 'iron_door').setValue('facing', WEST)).setValue('half', 'upper');
         this.placeBlock(c, doorBottom, 4, 1, 2);
         this.placeBlock(c, doorTop, 4, 2, 2);
         this.placeBlock(c, doorBottom, 4, 1, 8);
         this.placeBlock(c, doorTop, 4, 2, 8);
      
  }
}
export class RightTurn extends StrongholdPiece {
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_right_turn', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { if (this.orientation !== NORTH && this.orientation !== EAST) this.left(start as StartPiece, random, 1, 1); else this.right(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 4, 4, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 1, 0);
         let orientation = this.orientation;
         if (orientation != NORTH && orientation != EAST) {
            this.generateBox(c, 0, 1, 1, 0, 3, 3, air, air, false);
         } else {
            this.generateBox(c, 4, 1, 1, 4, 3, 3, air, air, false);
         }
      
  }
}
export class RoomCrossing extends StrongholdPiece {
  private roomType: number;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_room_crossing', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); this.roomType = random.nextIntB(5); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 4, 1); this.left(s, random, 1, 4); this.right(s, random, 1, 4); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 10, 6, 10, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 4, 1, 0);
         this.generateBox(c, 4, 1, 10, 6, 3, 10, air, air, false);
         this.generateBox(c, 0, 1, 4, 0, 3, 6, air, air, false);
         this.generateBox(c, 10, 1, 4, 10, 3, 6, air, air, false);
         switch (this.roomType) {
            case 0:
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 1, 5);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 2, 5);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 3, 5);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', WEST), 4, 3, 5);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', EAST), 6, 3, 5);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', SOUTH), 5, 3, 4);
               this.placeBlock(c, this.st(c.D, 'wall_torch').setValue('facing', NORTH), 5, 3, 6);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 4, 1, 4);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 4, 1, 5);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 4, 1, 6);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 6, 1, 4);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 6, 1, 5);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 6, 1, 6);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 5, 1, 4);
               this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 5, 1, 6);
               break;
            case 1:
               for (let i = 0; i < 5; i++) {
                  this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 1, 3 + i);
                  this.placeBlock(c, this.st(c.D, 'stone_bricks'), 7, 1, 3 + i);
                  this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3 + i, 1, 3);
                  this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3 + i, 1, 7);
               }

               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 1, 5);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 2, 5);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 5, 3, 5);
               this.placeBlock(c, this.st(c.D, 'water'), 5, 4, 5);
               break;
            case 2:
               for (let z = 1; z <= 9; z++) {
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 1, 3, z);
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 9, 3, z);
               }

               for (let x = 1; x <= 9; x++) {
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), x, 3, 1);
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), x, 3, 9);
               }

               this.placeBlock(c, this.st(c.D, 'cobblestone'), 5, 1, 4);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 5, 1, 6);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 5, 3, 4);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 5, 3, 6);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 4, 1, 5);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 6, 1, 5);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 4, 3, 5);
               this.placeBlock(c, this.st(c.D, 'cobblestone'), 6, 3, 5);

               for (let y = 1; y <= 3; y++) {
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 4, y, 4);
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 6, y, 4);
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 4, y, 6);
                  this.placeBlock(c, this.st(c.D, 'cobblestone'), 6, y, 6);
               }

               this.placeBlock(c, this.st(c.D, 'wall_torch'), 5, 3, 5);

               for (let z = 2; z <= 8; z++) {
                  this.placeBlock(c, this.st(c.D, 'oak_planks'), 2, 3, z);
                  this.placeBlock(c, this.st(c.D, 'oak_planks'), 3, 3, z);
                  if (z <= 3 || z >= 7) {
                     this.placeBlock(c, this.st(c.D, 'oak_planks'), 4, 3, z);
                     this.placeBlock(c, this.st(c.D, 'oak_planks'), 5, 3, z);
                     this.placeBlock(c, this.st(c.D, 'oak_planks'), 6, 3, z);
                  }

                  this.placeBlock(c, this.st(c.D, 'oak_planks'), 7, 3, z);
                  this.placeBlock(c, this.st(c.D, 'oak_planks'), 8, 3, z);
               }

               let ladder = this.st(c.D, 'ladder').setValue('facing', WEST);
               this.placeBlock(c, ladder, 9, 1, 3);
               this.placeBlock(c, ladder, 9, 2, 3);
               this.placeBlock(c, ladder, 9, 3, 3);
               this.createChest(c, 3, 4, 8, 'chests/stronghold_crossing');
         }
      
  }
}
export class StairsDown extends StrongholdPiece {
  protected isSource: boolean;
  constructor(depth: number, random: RandomSource | null, box: BB, dir: number, source = false) {
    super(source ? 'stronghold_start' : 'stronghold_stairs_down', depth, box); this.isSource = source; this.setOrientation(dir);
    this.entryDoor = source || !random ? 'opening' : this.randomSmallDoor(random);
  }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { if (this.isSource) (start as StartPiece).g!.imposed = 'FiveCrossing'; this.forward(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 10, 4, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 7, 0);
         this.generateSmallDoor(c, 'opening', 1, 1, 4);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 6, 1);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 5, 1);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 1, 6, 1);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 5, 2);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 4, 3);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 1, 5, 3);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 4, 3);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 3, 3);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 3, 4, 3);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 3, 2);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 2, 1);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 3, 3, 1);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 2, 1);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 1, 1);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 1, 2, 1);
         this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 1, 2);
         this.placeBlock(c, this.st(c.D, 'smooth_stone_slab'), 1, 1, 3);
      
  }
}
export class StartPiece extends StairsDown {
  previousPiece: PieceWeight | null = null; portalRoomPiece: PortalRoom | null = null; pendingChildren: StructurePiece[] = [];
  constructor(random: RandomSource, west: number, north: number) {
    const dir = randomHorizontal(random);
    super(0, null, StructurePiece.makeBoundingBox(west, 64, north, dir, 5, 11, 5), dir, true);
  }
}
export class Straight extends StrongholdPiece {
  private leftChild: boolean; private rightChild: boolean;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_straight', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); this.leftChild = random.nextIntB(2) === 0; this.rightChild = random.nextIntB(2) === 0; }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 1, 1); if (this.leftChild) this.left(s, random, 1, 2); if (this.rightChild) this.right(s, random, 1, 2); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 4, 6, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 1, 0);
         this.generateSmallDoor(c, 'opening', 1, 1, 6);
         let eastTorch = this.st(c.D, 'wall_torch').setValue('facing', EAST);
         let westTorch = this.st(c.D, 'wall_torch').setValue('facing', WEST);
         this.maybeGenerateBlock(c, fr(0.1), 1, 2, 1, eastTorch);
         this.maybeGenerateBlock(c, fr(0.1), 3, 2, 1, westTorch);
         this.maybeGenerateBlock(c, fr(0.1), 1, 2, 5, eastTorch);
         this.maybeGenerateBlock(c, fr(0.1), 3, 2, 5, westTorch);
         if (this.leftChild) {
            this.generateBox(c, 0, 1, 2, 0, 3, 4, air, air, false);
         }

         if (this.rightChild) {
            this.generateBox(c, 4, 1, 2, 4, 3, 4, air, air, false);
         }
      
  }
}
export class StraightStairsDown extends StrongholdPiece {
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('stronghold_straight_stairs_down', depth, box); this.setOrientation(dir); this.entryDoor = this.randomSmallDoor(random); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 1); }
  postProcess(c: PieceCtx) {
    const random = c.random, air = this.st(c.D, 'cave_air'), sel = this.sel(c); void random; void air; void sel;
         this.generateBoxSel(c, 0, 0, 0, 4, 10, 7, true, sel);
         this.generateSmallDoor(c, this.entryDoor, 1, 7, 0);
         this.generateSmallDoor(c, 'opening', 1, 1, 7);
         let stairs = this.st(c.D, 'cobblestone_stairs').setValue('facing', SOUTH);

         for (let i = 0; i < 6; i++) {
            this.placeBlock(c, stairs, 1, 6 - i, 1 + i);
            this.placeBlock(c, stairs, 2, 6 - i, 1 + i);
            this.placeBlock(c, stairs, 3, 6 - i, 1 + i);
            if (i < 5) {
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 1, 5 - i, 1 + i);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 2, 5 - i, 1 + i);
               this.placeBlock(c, this.st(c.D, 'stone_bricks'), 3, 5 - i, 1 + i);
            }
         }
      
  }
}

/**
 * StrongholdStructure.generatePieces: tried with seeds one after another until a stronghold has a portal room, grown from
 * the start staircase by taking the pending pieces in random order, then moved below the sea
 */
export function strongholdPieces(random: { setLargeFeatureSeed(seed: bigint, x: number, z: number): void } & RandomSource, seed: bigint, cx: number, cz: number): StructurePiece[] {
  for (let tries = 0; ; ) {
    const all: StructurePiece[] = [], g = new Gen(all);
    random.setLargeFeatureSeed(seed + BigInt(tries++), cx, cz);
    const start = new StartPiece(random, (cx << 4) + 2, (cz << 4) + 2);
    start.g = g;
    all.push(start);
    start.addChildren(start, all, random);
    const pending = start.pendingChildren;
    while (pending.length) { const p = pending.splice(random.nextIntB(pending.length), 1)[0]; (p as StrongholdPiece).g = g; p.addChildren(start, all, random); }
    // StructurePiecesBuilder.moveBelowSeaLevel
    const box = all[0].box.copy(); for (const p of all) box.encapsulateBox(p.box);
    const maxY = 63 - 10;
    let y1 = box.y1 - box.y0 + 1 + MIN_Y + 1;
    if (y1 < maxY) y1 += random.nextIntB(maxY - y1);
    const dy = y1 - box.y1;
    for (const p of all) p.move(0, dy, 0);
    if (all.length && start.portalRoomPiece) return all;
  }
}
