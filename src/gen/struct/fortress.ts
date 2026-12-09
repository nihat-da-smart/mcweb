// Nether fortresses (NetherFortressStructure and NetherFortressPieces, translated from the game's code): bridges,
// crossings, stair rooms, the blaze spawner throne and the castle with its corridors, balconies and wart rooms, grown from a
// bridge crossing up to 30 deep and moved to a height between 48 and 70.
import { LegacyRandom, type RandomSource } from '../random';
import { BB } from './jigsaw';
import { StructurePiece, randomHorizontal, NORTH, SOUTH, EAST, WEST, type PieceCtx } from './piece';
import { orientBox } from './stronghold';

/** NetherFortressPieces.PieceWeight */
class PieceWeight {
  placeCount = 0;
  constructor(readonly kind: string, readonly weight: number, readonly maxPlaceCount: number, readonly allowInRow = false) {}
  doPlace(_depth: number) { return this.maxPlaceCount === 0 || this.placeCount < this.maxPlaceCount; }
  isValid() { return this.maxPlaceCount === 0 || this.placeCount < this.maxPlaceCount; }
}
const isOkBox = (b: BB) => b.y0 > 10;
const collides = (all: StructurePiece[], b: BB) => all.find((p) => p.box.intersects(b)) ?? null;

/** NetherFortressPieces.findAndCreateBridgePieceFactory */
function createPiece(all: StructurePiece[], kind: string, random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): NetherBridgePiece | null {
  const make = (ox: number, oy: number, oz: number, w: number, h: number, d: number, f: (b: BB) => NetherBridgePiece): NetherBridgePiece | null => {
    const b = orientBox(x, y, z, ox, oy, oz, w, h, d, dir);
    return isOkBox(b) && !collides(all, b) ? f(b) : null;
  };
  switch (kind) {
    case 'BridgeStraight': return make(-1, -3, 0, 5, 10, 19, (b) => new BridgeStraight(depth, b, dir));
    case 'BridgeCrossing': return make(-8, -3, 0, 19, 10, 19, (b) => new BridgeCrossing(depth, b, dir));
    case 'RoomCrossing': return make(-2, 0, 0, 7, 9, 7, (b) => new RoomCrossing(depth, b, dir));
    case 'StairsRoom': return make(-2, 0, 0, 7, 11, 7, (b) => new StairsRoom(depth, b, dir));
    case 'MonsterThrone': return make(-2, 0, 0, 7, 8, 9, (b) => new MonsterThrone(depth, b, dir));
    case 'CastleEntrance': return make(-5, -3, 0, 13, 14, 13, (b) => new CastleEntrance(depth, b, dir));
    case 'CastleSmallCorridorPiece': return make(-1, 0, 0, 5, 7, 5, (b) => new CastleSmallCorridorPiece(depth, b, dir));
    case 'CastleSmallCorridorRightTurnPiece': return make(-1, 0, 0, 5, 7, 5, (b) => new CastleSmallCorridorRightTurnPiece(depth, random, b, dir));
    case 'CastleSmallCorridorLeftTurnPiece': return make(-1, 0, 0, 5, 7, 5, (b) => new CastleSmallCorridorLeftTurnPiece(depth, random, b, dir));
    case 'CastleCorridorStairsPiece': return make(-1, -7, 0, 5, 14, 10, (b) => new CastleCorridorStairsPiece(depth, b, dir));
    case 'CastleCorridorTBalconyPiece': return make(-3, 0, 0, 9, 7, 9, (b) => new CastleCorridorTBalconyPiece(depth, b, dir));
    case 'CastleSmallCorridorCrossingPiece': return make(-1, 0, 0, 5, 7, 5, (b) => new CastleSmallCorridorCrossingPiece(depth, b, dir));
    case 'CastleStalkRoom': return make(-5, -3, 0, 13, 14, 13, (b) => new CastleStalkRoom(depth, b, dir));
  }
  return null;
}
/** BridgeEndFiller.createPiece */
function endFiller(all: StructurePiece[], random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): BridgeEndFiller | null {
  const b = orientBox(x, y, z, -1, -3, 0, 5, 10, 8, dir);
  return isOkBox(b) && !collides(all, b) ? new BridgeEndFiller(depth, random, b, dir) : null;
}

abstract class NetherBridgePiece extends StructurePiece {
  inChunk(c: PieceCtx, x: number, y: number, z: number) { const p = this.worldPos(x, y, z); return c.box.inside(p[0], p[1], p[2]); }
  private generatePiece(start: StartPiece, list: PieceWeight[], random: RandomSource, x: number, y: number, z: number, dir: number, depth: number): NetherBridgePiece | null {
    let total = 0, any = false;
    for (const p of list) { if (p.maxPlaceCount > 0 && p.placeCount < p.maxPlaceCount) any = true; total += p.weight; }
    if (!any) total = -1;
    const doStuff = total > 0 && depth <= 30;
    for (let attempts = 0; attempts < 5 && doStuff; ) {
      attempts++;
      let sel = random.nextIntB(total);
      for (const p of list) {
        sel -= p.weight;
        if (sel < 0) {
          if (!p.doPlace(depth) || (p === start.previousPiece && !p.allowInRow)) break;
          const piece = createPiece(start.all, p.kind, random, x, y, z, dir, depth);
          if (piece) {
            p.placeCount++; start.previousPiece = p;
            if (!p.isValid()) list.splice(list.indexOf(p), 1);
            return piece;
          }
        }
      }
    }
    return endFiller(start.all, random, x, y, z, dir, depth);
  }
  private generateAndAddPiece(start: StartPiece, random: RandomSource, x: number, y: number, z: number, dir: number, depth: number, castle: boolean): StructurePiece | null {
    if (Math.abs(x - start.box.x0) <= 112 && Math.abs(z - start.box.z0) <= 112) {
      const p = this.generatePiece(start, castle ? start.castlePieces : start.bridgePieces, random, x, y, z, dir, depth + 1);
      if (p) { start.all.push(p); start.pendingChildren.push(p); }
      return p;
    }
    // too far from the start: a filler is made (it draws its seed) but never added
    return endFiller(start.all, random, x, y, z, dir, depth);
  }
  forward(start: StartPiece, random: RandomSource, xOff: number, yOff: number, castle: boolean) {
    const b = this.box, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: return this.generateAndAddPiece(start, random, b.x0 + xOff, b.y0 + yOff, b.z0 - 1, NORTH, d, castle);
      case SOUTH: return this.generateAndAddPiece(start, random, b.x0 + xOff, b.y0 + yOff, b.z1 + 1, SOUTH, d, castle);
      case WEST: return this.generateAndAddPiece(start, random, b.x0 - 1, b.y0 + yOff, b.z0 + xOff, WEST, d, castle);
      case EAST: return this.generateAndAddPiece(start, random, b.x1 + 1, b.y0 + yOff, b.z0 + xOff, EAST, d, castle);
    }
    return null;
  }
  left(start: StartPiece, random: RandomSource, yOff: number, zOff: number, castle: boolean) {
    const b = this.box, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: case SOUTH: return this.generateAndAddPiece(start, random, b.x0 - 1, b.y0 + yOff, b.z0 + zOff, WEST, d, castle);
      case WEST: case EAST: return this.generateAndAddPiece(start, random, b.x0 + zOff, b.y0 + yOff, b.z0 - 1, NORTH, d, castle);
    }
    return null;
  }
  right(start: StartPiece, random: RandomSource, yOff: number, zOff: number, castle: boolean) {
    const b = this.box, d = this.genDepth;
    switch (this.orientation) {
      case NORTH: case SOUTH: return this.generateAndAddPiece(start, random, b.x1 + 1, b.y0 + yOff, b.z0 + zOff, EAST, d, castle);
      case WEST: case EAST: return this.generateAndAddPiece(start, random, b.x0 + zOff, b.y0 + yOff, b.z1 + 1, SOUTH, d, castle);
    }
    return null;
  }
}
export class BridgeCrossing extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_bridge_crossing', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 8, 3, false); this.left(s, random, 3, 8, false); this.right(s, random, 3, 8, false); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 7, 3, 0, 11, 4, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 3, 7, 18, 4, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 5, 0, 10, 7, 18, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 5, 8, 18, 7, 10, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 7, 5, 0, 7, 5, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 7, 5, 11, 7, 5, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 0, 11, 5, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 11, 11, 5, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 7, 7, 5, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 7, 18, 5, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 11, 7, 5, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 11, 18, 5, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 7, 2, 0, 11, 2, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 7, 2, 13, 11, 2, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 7, 0, 0, 11, 1, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 7, 0, 15, 11, 1, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 7; x <= 11; x++) {
            for (let z = 0; z <= 2; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, 18 - z);
            }
         }

         this.generateBox(c, 0, 2, 7, 5, 2, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 13, 2, 7, 18, 2, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 0, 7, 3, 1, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 15, 0, 7, 18, 1, 11, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 2; x++) {
            for (let z = 7; z <= 11; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), 18 - x, -1, z);
            }
         }
      
  }
}
export class BridgeEndFiller extends NetherBridgePiece {
  private selfSeed: number;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('nether_fortress_bridge_end_filler', depth, box); this.setOrientation(dir); this.selfSeed = random.nextInt(); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         const selfRandom = new LegacyRandom(BigInt(this.selfSeed));

         for (let x = 0; x <= 4; x++) {
            for (let y = 3; y <= 4; y++) {
               let z = selfRandom.nextIntB(8);
               this.generateBox(c, x, y, 0, x, y, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            }
         }

         let z = selfRandom.nextIntB(8);
         this.generateBox(c, 0, 5, 0, 0, 5, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         z = selfRandom.nextIntB(8);
         this.generateBox(c, 4, 5, 0, 4, 5, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            let zx = selfRandom.nextIntB(5);
            this.generateBox(c, x, 2, 0, x, 2, zx, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         }

         for (let x = 0; x <= 4; x++) {
            for (let y = 0; y <= 1; y++) {
               let zx = selfRandom.nextIntB(3);
               this.generateBox(c, x, y, 0, x, y, zx, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            }
         }
      
  }
}
export class BridgeStraight extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_bridge_straight', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 3, false); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 3, 0, 4, 4, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 5, 0, 3, 7, 18, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 5, 0, 0, 5, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 5, 0, 4, 5, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 4, 2, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 13, 4, 2, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 0, 0, 4, 1, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 0, 15, 4, 1, 18, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            for (let z = 0; z <= 2; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, 18 - z);
            }
         }

         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         let nseFence = nsFence.setValue('east', true);
         let nswFence = nsFence.setValue('west', true);
         this.generateBox(c, 0, 1, 1, 0, 4, 1, nseFence, nseFence, false);
         this.generateBox(c, 0, 3, 4, 0, 4, 4, nseFence, nseFence, false);
         this.generateBox(c, 0, 3, 14, 0, 4, 14, nseFence, nseFence, false);
         this.generateBox(c, 0, 1, 17, 0, 4, 17, nseFence, nseFence, false);
         this.generateBox(c, 4, 1, 1, 4, 4, 1, nswFence, nswFence, false);
         this.generateBox(c, 4, 3, 4, 4, 4, 4, nswFence, nswFence, false);
         this.generateBox(c, 4, 3, 14, 4, 4, 14, nswFence, nswFence, false);
         this.generateBox(c, 4, 1, 17, 4, 4, 17, nswFence, nswFence, false);
      
  }
}
export class CastleCorridorStairsPiece extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_corridor_stairs', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 0, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         let stairs = this.st(c.D, 'nether_brick_stairs').setValue('facing', SOUTH);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);

         for (let step = 0; step <= 9; step++) {
            let floor = Math.max(1, 7 - step);
            let roof = Math.min(Math.max(floor + 5, 14 - step), 13);
            let z = step;
            this.generateBox(c, 0, 0, z, 4, floor, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            this.generateBox(c, 1, floor + 1, z, 3, roof - 1, z, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
            if (step <= 6) {
               this.placeBlock(c, stairs, 1, floor + 1, z);
               this.placeBlock(c, stairs, 2, floor + 1, z);
               this.placeBlock(c, stairs, 3, floor + 1, z);
            }

            this.generateBox(c, 0, roof, z, 4, roof, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            this.generateBox(c, 0, floor + 1, z, 0, roof - 1, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            this.generateBox(c, 4, floor + 1, z, 4, roof - 1, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            if ((step & 1) === 0) {
               this.generateBox(c, 0, floor + 2, z, 0, floor + 3, z, nsFence, nsFence, false);
               this.generateBox(c, 4, floor + 2, z, 4, floor + 3, z, nsFence, nsFence, false);
            }

            for (let x = 0; x <= 4; x++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleCorridorTBalconyPiece extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_corridor_t_balcony', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) {
    const s = start as StartPiece, zOff = this.orientation === WEST || this.orientation === NORTH ? 5 : 1;
    this.left(s, random, 0, zOff, random.nextIntB(8) > 0);
    this.right(s, random, 0, zOff, random.nextIntB(8) > 0);
  }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         this.generateBox(c, 0, 0, 0, 8, 1, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 8, 5, 8, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 6, 0, 8, 6, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 2, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 2, 0, 8, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 3, 0, 1, 4, 0, weFence, weFence, false);
         this.generateBox(c, 7, 3, 0, 7, 4, 0, weFence, weFence, false);
         this.generateBox(c, 0, 2, 4, 8, 2, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 1, 4, 2, 2, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 6, 1, 4, 7, 2, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 1, 3, 8, 7, 3, 8, weFence, weFence, false);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('east', true)).setValue('south', true), 0, 3, 8);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('south', true), 8, 3, 8);
         this.generateBox(c, 0, 3, 6, 0, 3, 7, nsFence, nsFence, false);
         this.generateBox(c, 8, 3, 6, 8, 3, 7, nsFence, nsFence, false);
         this.generateBox(c, 0, 3, 4, 0, 5, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 3, 4, 8, 5, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 3, 5, 2, 5, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 3, 5, 7, 5, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 4, 5, 1, 5, 5, weFence, weFence, false);
         this.generateBox(c, 7, 4, 5, 7, 5, 5, weFence, weFence, false);

         for (let z = 0; z <= 5; z++) {
            for (let x = 0; x <= 8; x++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleEntrance extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_entrance', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 5, 3, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 3, 0, 12, 4, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 0, 12, 13, 12, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 5, 0, 1, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 0, 12, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 11, 4, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 5, 11, 10, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 9, 11, 7, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 0, 4, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 5, 0, 10, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 9, 0, 7, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 11, 2, 10, 12, 10, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 8, 0, 7, 8, 0, this.st(c.D, 'nether_brick_fence'), this.st(c.D, 'nether_brick_fence'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);

         for (let i = 1; i <= 11; i += 2) {
            this.generateBox(c, i, 10, 0, i, 11, 0, weFence, weFence, false);
            this.generateBox(c, i, 10, 12, i, 11, 12, weFence, weFence, false);
            this.generateBox(c, 0, 10, i, 0, 11, i, nsFence, nsFence, false);
            this.generateBox(c, 12, 10, i, 12, 11, i, nsFence, nsFence, false);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), i, 13, 0);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), i, 13, 12);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), 0, 13, i);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), 12, 13, i);
            if (i !== 11) {
               this.placeBlock(c, weFence, i + 1, 13, 0);
               this.placeBlock(c, weFence, i + 1, 13, 12);
               this.placeBlock(c, nsFence, 0, 13, i + 1);
               this.placeBlock(c, nsFence, 12, 13, i + 1);
            }
         }

         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('east', true), 0, 13, 0);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('south', true)).setValue('east', true), 0, 13, 12);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('south', true)).setValue('west', true), 12, 13, 12);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('west', true), 12, 13, 0);

         for (let z = 3; z <= 9; z += 2) {
            this.generateBox(c, 1, 7, z, 1, 8, z, nsFence.setValue('west', true), nsFence.setValue('west', true), false);
            this.generateBox(c, 11, 7, z, 11, 8, z, nsFence.setValue('east', true), nsFence.setValue('east', true), false);
         }

         this.generateBox(c, 4, 2, 0, 8, 2, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 4, 12, 2, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 0, 0, 8, 1, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 0, 9, 8, 1, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 0, 4, 3, 1, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 9, 0, 4, 12, 1, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 4; x <= 8; x++) {
            for (let z = 0; z <= 2; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, 12 - z);
            }
         }

         for (let x = 0; x <= 2; x++) {
            for (let z = 4; z <= 8; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), 12 - x, -1, z);
            }
         }

         this.generateBox(c, 5, 5, 5, 7, 5, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 1, 6, 6, 4, 6, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.placeBlock(c, this.st(c.D, 'nether_bricks'), 6, 0, 6);
         this.placeBlock(c, this.st(c.D, 'lava'), 6, 5, 6);
         const pos = this.worldPos(6, 5, 6);
         if (c.box.inside(pos[0], pos[1], pos[2])) c.D.L.fluidTick(pos[0], pos[1], pos[2], 0);
      
  }
}
export class CastleSmallCorridorCrossingPiece extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_small_corridor_crossing', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 1, 0, true); this.left(s, random, 0, 1, true); this.right(s, random, 0, 1, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 4, 1, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 4, 5, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 2, 0, 0, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 2, 0, 4, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 4, 0, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 2, 4, 4, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 6, 0, 4, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            for (let z = 0; z <= 4; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleSmallCorridorLeftTurnPiece extends NetherBridgePiece {
  private isNeedingChest: boolean;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('nether_fortress_castle_small_corridor_left_turn', depth, box); this.setOrientation(dir); this.isNeedingChest = random.nextIntB(3) === 0; }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.left(start as StartPiece, random, 0, 1, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 4, 1, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 4, 5, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.generateBox(c, 4, 2, 0, 4, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 3, 1, 4, 4, 1, nsFence, nsFence, false);
         this.generateBox(c, 4, 3, 3, 4, 4, 3, nsFence, nsFence, false);
         this.generateBox(c, 0, 2, 0, 0, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 4, 3, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 3, 4, 1, 4, 4, weFence, weFence, false);
         this.generateBox(c, 3, 3, 4, 3, 4, 4, weFence, weFence, false);
         if (this.isNeedingChest && this.inChunk(c, 3, 2, 3)) {
            this.isNeedingChest = false;
            this.createChest(c, 3, 2, 3, 'chests/nether_bridge');
         }

         this.generateBox(c, 0, 6, 0, 4, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            for (let z = 0; z <= 4; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleSmallCorridorPiece extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_small_corridor', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.forward(start as StartPiece, random, 1, 0, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 4, 1, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 4, 5, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.generateBox(c, 0, 2, 0, 0, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 2, 0, 4, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 3, 1, 0, 4, 1, nsFence, nsFence, false);
         this.generateBox(c, 0, 3, 3, 0, 4, 3, nsFence, nsFence, false);
         this.generateBox(c, 4, 3, 1, 4, 4, 1, nsFence, nsFence, false);
         this.generateBox(c, 4, 3, 3, 4, 4, 3, nsFence, nsFence, false);
         this.generateBox(c, 0, 6, 0, 4, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            for (let z = 0; z <= 4; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleSmallCorridorRightTurnPiece extends NetherBridgePiece {
  private isNeedingChest: boolean;
  constructor(depth: number, random: RandomSource, box: BB, dir: number) { super('nether_fortress_castle_small_corridor_right_turn', depth, box); this.setOrientation(dir); this.isNeedingChest = random.nextIntB(3) === 0; }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.right(start as StartPiece, random, 0, 1, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 4, 1, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 4, 5, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.generateBox(c, 0, 2, 0, 0, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 3, 1, 0, 4, 1, nsFence, nsFence, false);
         this.generateBox(c, 0, 3, 3, 0, 4, 3, nsFence, nsFence, false);
         this.generateBox(c, 4, 2, 0, 4, 5, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 2, 4, 4, 5, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 3, 4, 1, 4, 4, weFence, weFence, false);
         this.generateBox(c, 3, 3, 4, 3, 4, 4, weFence, weFence, false);
         if (this.isNeedingChest && this.inChunk(c, 1, 2, 3)) {
            this.isNeedingChest = false;
            this.createChest(c, 1, 2, 3, 'chests/nether_bridge');
         }

         this.generateBox(c, 0, 6, 0, 4, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 0; x <= 4; x++) {
            for (let z = 0; z <= 4; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class CastleStalkRoom extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_castle_stalk_room', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 5, 3, true); this.forward(s, random, 5, 11, true); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 3, 0, 12, 4, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 0, 12, 13, 12, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 5, 0, 1, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 11, 5, 0, 12, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 11, 4, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 5, 11, 10, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 9, 11, 7, 12, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 0, 4, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 8, 5, 0, 10, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 9, 0, 7, 12, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 11, 2, 10, 12, 10, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         let nswFence = nsFence.setValue('west', true);
         let nseFence = nsFence.setValue('east', true);

         for (let i = 1; i <= 11; i += 2) {
            this.generateBox(c, i, 10, 0, i, 11, 0, weFence, weFence, false);
            this.generateBox(c, i, 10, 12, i, 11, 12, weFence, weFence, false);
            this.generateBox(c, 0, 10, i, 0, 11, i, nsFence, nsFence, false);
            this.generateBox(c, 12, 10, i, 12, 11, i, nsFence, nsFence, false);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), i, 13, 0);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), i, 13, 12);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), 0, 13, i);
            this.placeBlock(c, this.st(c.D, 'nether_bricks'), 12, 13, i);
            if (i !== 11) {
               this.placeBlock(c, weFence, i + 1, 13, 0);
               this.placeBlock(c, weFence, i + 1, 13, 12);
               this.placeBlock(c, nsFence, 0, 13, i + 1);
               this.placeBlock(c, nsFence, 12, 13, i + 1);
            }
         }

         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('east', true), 0, 13, 0);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('south', true)).setValue('east', true), 0, 13, 12);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('south', true)).setValue('west', true), 12, 13, 12);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('west', true), 12, 13, 0);

         for (let z = 3; z <= 9; z += 2) {
            this.generateBox(c, 1, 7, z, 1, 8, z, nswFence, nswFence, false);
            this.generateBox(c, 11, 7, z, 11, 8, z, nseFence, nseFence, false);
         }

         let stairs = this.st(c.D, 'nether_brick_stairs').setValue('facing', NORTH);

         for (let i = 0; i <= 6; i++) {
            let z = i + 4;

            for (let x = 5; x <= 7; x++) {
               this.placeBlock(c, stairs, x, 5 + i, z);
            }

            if (z >= 5 && z <= 8) {
               this.generateBox(c, 5, 5, z, 7, i + 4, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            } else if (z >= 9 && z <= 10) {
               this.generateBox(c, 5, 8, z, 7, i + 4, z, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
            }

            if (i >= 1) {
               this.generateBox(c, 5, 6 + i, z, 7, 9 + i, z, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
            }
         }

         for (let x = 5; x <= 7; x++) {
            this.placeBlock(c, stairs, x, 12, 11);
         }

         this.generateBox(c, 5, 6, 7, 5, 7, 7, nseFence, nseFence, false);
         this.generateBox(c, 7, 6, 7, 7, 7, 7, nswFence, nswFence, false);
         this.generateBox(c, 5, 13, 12, 7, 13, 12, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 2, 5, 2, 3, 5, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 9, 3, 5, 10, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 4, 2, 5, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 9, 5, 2, 10, 5, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 9, 5, 9, 10, 5, 10, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 10, 5, 4, 10, 5, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         let eastStairs = stairs.setValue('facing', EAST);
         let westStairs = stairs.setValue('facing', WEST);
         this.placeBlock(c, westStairs, 4, 5, 2);
         this.placeBlock(c, westStairs, 4, 5, 3);
         this.placeBlock(c, westStairs, 4, 5, 9);
         this.placeBlock(c, westStairs, 4, 5, 10);
         this.placeBlock(c, eastStairs, 8, 5, 2);
         this.placeBlock(c, eastStairs, 8, 5, 3);
         this.placeBlock(c, eastStairs, 8, 5, 9);
         this.placeBlock(c, eastStairs, 8, 5, 10);
         this.generateBox(c, 3, 4, 4, 4, 4, 8, this.st(c.D, 'soul_sand'), this.st(c.D, 'soul_sand'), false);
         this.generateBox(c, 8, 4, 4, 9, 4, 8, this.st(c.D, 'soul_sand'), this.st(c.D, 'soul_sand'), false);
         this.generateBox(c, 3, 5, 4, 4, 5, 8, this.st(c.D, 'nether_wart'), this.st(c.D, 'nether_wart'), false);
         this.generateBox(c, 8, 5, 4, 9, 5, 8, this.st(c.D, 'nether_wart'), this.st(c.D, 'nether_wart'), false);
         this.generateBox(c, 4, 2, 0, 8, 2, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 4, 12, 2, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 0, 0, 8, 1, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 4, 0, 9, 8, 1, 12, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 0, 4, 3, 1, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 9, 0, 4, 12, 1, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);

         for (let x = 4; x <= 8; x++) {
            for (let z = 0; z <= 2; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, 12 - z);
            }
         }

         for (let x = 0; x <= 2; x++) {
            for (let z = 4; z <= 8; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), 12 - x, -1, z);
            }
         }
      
  }
}
export class MonsterThrone extends NetherBridgePiece {
  private hasPlacedSpawner = false;
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_monster_throne', depth, box); this.setOrientation(dir); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 2, 0, 6, 7, 7, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 1, 0, 0, 5, 1, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 2, 1, 5, 2, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 3, 2, 5, 3, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 4, 3, 5, 4, 7, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 2, 0, 1, 4, 2, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 2, 0, 5, 4, 2, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 5, 2, 1, 5, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 5, 2, 5, 5, 3, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 3, 0, 5, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 5, 3, 6, 5, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 5, 8, 5, 5, 8, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('west', true), 1, 6, 3);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('east', true), 5, 6, 3);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('east', true)).setValue('north', true), 0, 6, 3);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('north', true), 6, 6, 3);
         this.generateBox(c, 0, 6, 4, 0, 6, 7, nsFence, nsFence, false);
         this.generateBox(c, 6, 6, 4, 6, 6, 7, nsFence, nsFence, false);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('east', true)).setValue('south', true), 0, 6, 8);
         this.placeBlock(c, (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('south', true), 6, 6, 8);
         this.generateBox(c, 1, 6, 8, 5, 6, 8, weFence, weFence, false);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('east', true), 1, 7, 8);
         this.generateBox(c, 2, 7, 8, 4, 7, 8, weFence, weFence, false);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('west', true), 5, 7, 8);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('east', true), 2, 8, 8);
         this.placeBlock(c, weFence, 3, 8, 8);
         this.placeBlock(c, this.st(c.D, 'nether_brick_fence').setValue('west', true), 4, 8, 8);
         if (!this.hasPlacedSpawner) {
            const pos = this.worldPos(3, 5, 5);
            if (c.box.inside(pos[0], pos[1], pos[2])) { this.hasPlacedSpawner = true; this.placeSpawner(c, pos[0], pos[1], pos[2], 'blaze'); }
         }

         for (let x = 0; x <= 6; x++) {
            for (let z = 0; z <= 6; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class RoomCrossing extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_room_crossing', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { const s = start as StartPiece; this.forward(s, random, 2, 0, false); this.left(s, random, 0, 2, false); this.right(s, random, 0, 2, false); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 6, 1, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 6, 7, 6, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 2, 0, 1, 6, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 6, 1, 6, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 2, 0, 6, 6, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 2, 6, 6, 6, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 0, 6, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 5, 0, 6, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 2, 0, 6, 6, 1, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 2, 5, 6, 6, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.generateBox(c, 2, 6, 0, 4, 6, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 0, 4, 5, 0, weFence, weFence, false);
         this.generateBox(c, 2, 6, 6, 4, 6, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 6, 4, 5, 6, weFence, weFence, false);
         this.generateBox(c, 0, 6, 2, 0, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 5, 2, 0, 5, 4, nsFence, nsFence, false);
         this.generateBox(c, 6, 6, 2, 6, 6, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 5, 2, 6, 5, 4, nsFence, nsFence, false);

         for (let x = 0; x <= 6; x++) {
            for (let z = 0; z <= 6; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class StairsRoom extends NetherBridgePiece {
  constructor(depth: number, box: BB, dir: number) { super('nether_fortress_stairs_room', depth, box); this.setOrientation(dir); }
  addChildren(start: StructurePiece, _p: StructurePiece[], random: RandomSource) { this.right(start as StartPiece, random, 6, 2, false); }
  postProcess(c: PieceCtx) {
    const random = c.random; void random;
         this.generateBox(c, 0, 0, 0, 6, 1, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 0, 6, 10, 6, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 0, 2, 0, 1, 8, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 5, 2, 0, 6, 8, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 0, 2, 1, 0, 8, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 2, 1, 6, 8, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 2, 6, 5, 8, 6, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         let weFence = (this.st(c.D, 'nether_brick_fence').setValue('west', true)).setValue('east', true);
         let nsFence = (this.st(c.D, 'nether_brick_fence').setValue('north', true)).setValue('south', true);
         this.generateBox(c, 0, 3, 2, 0, 5, 4, nsFence, nsFence, false);
         this.generateBox(c, 6, 3, 2, 6, 5, 2, nsFence, nsFence, false);
         this.generateBox(c, 6, 3, 4, 6, 5, 4, nsFence, nsFence, false);
         this.placeBlock(c, this.st(c.D, 'nether_bricks'), 5, 2, 5);
         this.generateBox(c, 4, 2, 5, 4, 3, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 3, 2, 5, 3, 4, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 2, 5, 2, 5, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 2, 5, 1, 6, 5, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 1, 7, 1, 5, 7, 4, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 6, 8, 2, 6, 8, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 2, 6, 0, 4, 8, 0, this.st(c.D, 'nether_bricks'), this.st(c.D, 'nether_bricks'), false);
         this.generateBox(c, 2, 5, 0, 4, 5, 0, weFence, weFence, false);

         for (let x = 0; x <= 6; x++) {
            for (let z = 0; z <= 6; z++) {
               this.fillColumnDown(c, this.st(c.D, 'nether_bricks'), x, -1, z);
            }
         }
      
  }
}
export class StartPiece extends BridgeCrossing {
  previousPiece: PieceWeight | null = null; pendingChildren: StructurePiece[] = [];
  bridgePieces = [
    new PieceWeight('BridgeStraight', 30, 0, true), new PieceWeight('BridgeCrossing', 10, 4), new PieceWeight('RoomCrossing', 10, 4),
    new PieceWeight('StairsRoom', 10, 3), new PieceWeight('MonsterThrone', 5, 2), new PieceWeight('CastleEntrance', 5, 1),
  ];
  castlePieces = [
    new PieceWeight('CastleSmallCorridorPiece', 25, 0, true), new PieceWeight('CastleSmallCorridorCrossingPiece', 15, 5),
    new PieceWeight('CastleSmallCorridorRightTurnPiece', 5, 10), new PieceWeight('CastleSmallCorridorLeftTurnPiece', 5, 10),
    new PieceWeight('CastleCorridorStairsPiece', 10, 3, true), new PieceWeight('CastleCorridorTBalconyPiece', 7, 2), new PieceWeight('CastleStalkRoom', 5, 2),
  ];
  constructor(random: RandomSource, west: number, north: number, readonly all: StructurePiece[]) {
    const dir = randomHorizontal(random);
    super(0, StructurePiece.makeBoundingBox(west, 64, north, dir, 19, 10, 19), dir);
  }
}

/**
 * NetherFortressStructure.generatePieces: the start crossing in the chunk, grown by taking the pending pieces in random
 * order, then moved to a random height between 48 and 70
 */
export function fortressPieces(random: RandomSource, cx: number, cz: number): StructurePiece[] {
  const all: StructurePiece[] = [];
  const start = new StartPiece(random, (cx << 4) + 2, (cz << 4) + 2, all);
  all.push(start);
  start.addChildren(start, all, random);
  const pending = start.pendingChildren;
  while (pending.length) pending.splice(random.nextIntB(pending.length), 1)[0].addChildren(start, all, random);
  // StructurePiecesBuilder.moveInsideHeights
  const box = all[0].box.copy(); for (const p of all) box.encapsulateBox(p.box);
  const span = 70 - 48 + 1 - (box.y1 - box.y0 + 1), y0 = span > 1 ? 48 + random.nextIntB(span) : 48;
  for (const p of all) p.move(0, y0 - box.y0, 0);
  return all;
}
