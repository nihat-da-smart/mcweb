// Ocean monuments (OceanMonumentStructure and OceanMonumentPieces, translated from the game's code): a building of
// prismarine 58 blocks across on the ocean floor, with two wings, an entrance arch, a penthouse, and a grid of rooms
// (5 by 5 by 3) joined at random from the entry room to the core room with its gold blocks. Elder guardians wait in the
// wings and the penthouse; the water inside is made with the building.
import type { RandomSource } from '../random';
import { BB } from './jigsaw';
import { StructurePiece, BS, randomHorizontal, NORTH, SOUTH, EAST, WEST, type PieceCtx } from './piece';
import { DX, DY, DZ, OPPOSITE } from '../feat/level';
import { shuffle } from './jigsaw';
import type { Core } from '../feat/core';

const DOWN = 0, UP = 1;
/** OceanMonumentPiece's blocks (set for the level that builds) */
let BASE_GRAY: BS, BASE_LIGHT: BS, BASE_BLACK: BS, DOT_DECO_DATA: BS, LAMP_BLOCK: BS, FILL_BLOCK: BS, AIR: BS, palD: Core | null = null;
/** FILL_KEEP: ice of every kind and water are left as they are when a room is filled with water */
let FILL_KEEP: Set<number>;
function palette(p: StructurePiece, D: Core) {
  if (palD === D) return;
  palD = D;
  BASE_GRAY = p.st(D, 'prismarine'); BASE_LIGHT = p.st(D, 'prismarine_bricks'); BASE_BLACK = p.st(D, 'dark_prismarine'); DOT_DECO_DATA = BASE_LIGHT;
  LAMP_BLOCK = p.st(D, 'sea_lantern'); FILL_BLOCK = p.st(D, 'water'); AIR = p.st(D, 'air');
  FILL_KEEP = new Set(['ice', 'packed_ice', 'blue_ice', 'water'].map((n) => D.blocks.block(n)));
}
const getRoomIndex = (x: number, y: number, z: number) => y * 25 + z * 5 + x;
const GRIDROOM_SOURCE_INDEX = getRoomIndex(2, 0, 0), GRIDROOM_TOP_CONNECT_INDEX = getRoomIndex(2, 2, 0);
const GRIDROOM_LEFTWING_CONNECT_INDEX = getRoomIndex(0, 1, 0), GRIDROOM_RIGHTWING_CONNECT_INDEX = getRoomIndex(4, 1, 0);

/** OceanMonumentPieces.RoomDefinition: a cell of the grid, its neighbours and which sides are open */
class RoomDefinition {
  connections: (RoomDefinition | null)[] = [null, null, null, null, null, null];
  hasOpening = [false, false, false, false, false, false];
  claimed = false; isSource = false; scanIndex = 0;
  constructor(readonly index: number) {}
  setConnection(dir: number, d: RoomDefinition) { this.connections[dir] = d; d.connections[OPPOSITE[dir]] = this; }
  updateOpenings() { for (let i = 0; i < 6; i++) this.hasOpening[i] = this.connections[i] !== null; }
  findSource(scanIndex: number): boolean {
    if (this.isSource) return true;
    this.scanIndex = scanIndex;
    for (let i = 0; i < 6; i++) { const n = this.connections[i]; if (n && this.hasOpening[i] && n.scanIndex !== scanIndex && n.findSource(scanIndex)) return true; }
    return false;
  }
  isSpecial() { return this.index >= 75; }
  countOpenings() { let n = 0; for (let i = 0; i < 6; i++) if (this.hasOpening[i]) n++; return n; }
}
const con = (d: RoomDefinition, dir: number) => d.connections[dir]!;

/** MonumentRoomFitter: whether a room of a shape fits from a cell, and the room that claims the cells */
interface MonumentRoomFitter { fits(d: RoomDefinition): boolean; create(dir: number, d: RoomDefinition, r: RandomSource): OceanMonumentPiece }
const FITTERS: MonumentRoomFitter[] = [
  { // FitDoubleXYRoom
    fits: (d) => d.hasOpening[EAST] && !con(d, EAST).claimed && d.hasOpening[UP] && !con(d, UP).claimed && con(d, EAST).hasOpening[UP] && !con(con(d, EAST), UP).claimed,
    create: (dir, d) => { d.claimed = true; con(d, EAST).claimed = true; con(d, UP).claimed = true; con(con(d, EAST), UP).claimed = true; return new OceanMonumentDoubleXYRoom(dir, d); },
  },
  { // FitDoubleYZRoom
    fits: (d) => d.hasOpening[NORTH] && !con(d, NORTH).claimed && d.hasOpening[UP] && !con(d, UP).claimed && con(d, NORTH).hasOpening[UP] && !con(con(d, NORTH), UP).claimed,
    create: (dir, d) => { d.claimed = true; con(d, NORTH).claimed = true; con(d, UP).claimed = true; con(con(d, NORTH), UP).claimed = true; return new OceanMonumentDoubleYZRoom(dir, d); },
  },
  { // FitDoubleZRoom
    fits: (d) => d.hasOpening[NORTH] && !con(d, NORTH).claimed,
    create: (dir, d) => {
      let source = d;
      if (!d.hasOpening[NORTH] || con(d, NORTH).claimed) source = con(d, SOUTH);
      source.claimed = true; con(source, NORTH).claimed = true;
      return new OceanMonumentDoubleZRoom(dir, source);
    },
  },
  { // FitDoubleXRoom
    fits: (d) => d.hasOpening[EAST] && !con(d, EAST).claimed,
    create: (dir, d) => { d.claimed = true; con(d, EAST).claimed = true; return new OceanMonumentDoubleXRoom(dir, d); },
  },
  { // FitDoubleYRoom
    fits: (d) => d.hasOpening[UP] && !con(d, UP).claimed,
    create: (dir, d) => { d.claimed = true; con(d, UP).claimed = true; return new OceanMonumentDoubleYRoom(dir, d); },
  },
  { // FitSimpleTopRoom
    fits: (d) => !d.hasOpening[WEST] && !d.hasOpening[EAST] && !d.hasOpening[NORTH] && !d.hasOpening[SOUTH] && !d.hasOpening[UP],
    create: (dir, d) => { d.claimed = true; return new OceanMonumentSimpleTopRoom(dir, d); },
  },
  { // FitSimpleRoom
    fits: () => true,
    create: (dir, d, r) => { d.claimed = true; return new OceanMonumentSimpleRoom(dir, d, r); },
  },
];

/** OceanMonumentPiece: the helpers of every part of the monument */
abstract class OceanMonumentPiece extends StructurePiece {
  roomDefinition!: RoomDefinition;
  constructor(type: string, dir: number, genDepth: number, box: BB) { super(type, genDepth, box); this.setOrientation(dir); }
  /** a room of the grid: its box from its cell, turned with the building */
  static room(dir: number, d: RoomDefinition, w: number, h: number, dp: number): BB {
    const i = d.index, rx = i % 5, rz = Math.trunc(i / 5) % 5, ry = Math.trunc(i / 25);
    const b = StructurePiece.makeBoundingBox(0, 0, 0, dir, w * 8, h * 4, dp * 8);
    switch (dir) {
      case NORTH: b.move(rx * 8, ry * 4, -(rz + dp) * 8 + 1); break;
      case SOUTH: b.move(rx * 8, ry * 4, rz * 8); break;
      case WEST: b.move(-(rz + dp) * 8 + 1, ry * 4, rx * 8); break;
      default: b.move(rz * 8, ry * 4, rx * 8);
    }
    return b;
  }
  /** water below the sea, air above it; ice and water are kept */
  generateWaterBox(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const D = c.D, sea = D.genY.seaLevel;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const s = this.getBlock(c, x, y, z);
      if (FILL_KEEP.has(D.blocks.stateBlock[s])) continue;
      if (this.worldY(y) >= sea && s !== FILL_BLOCK.s) this.placeBlock(c, AIR, x, y, z);
      else this.placeBlock(c, FILL_BLOCK, x, y, z);
    }
  }
  generateDefaultFloor(c: PieceCtx, xOff: number, zOff: number, downOpening: boolean) {
    if (downOpening) {
      this.generateBox(c, xOff + 0, 0, zOff + 0, xOff + 2, 0, zOff + 8 - 1, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xOff + 5, 0, zOff + 0, xOff + 8 - 1, 0, zOff + 8 - 1, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xOff + 3, 0, zOff + 0, xOff + 4, 0, zOff + 2, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xOff + 3, 0, zOff + 5, xOff + 4, 0, zOff + 8 - 1, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xOff + 3, 0, zOff + 2, xOff + 4, 0, zOff + 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, xOff + 3, 0, zOff + 5, xOff + 4, 0, zOff + 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, xOff + 2, 0, zOff + 3, xOff + 2, 0, zOff + 4, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, xOff + 5, 0, zOff + 3, xOff + 5, 0, zOff + 4, BASE_LIGHT, BASE_LIGHT, false);
    } else this.generateBox(c, xOff + 0, 0, zOff + 0, xOff + 8 - 1, 0, zOff + 8 - 1, BASE_GRAY, BASE_GRAY, false);
  }
  generateBoxOnFillOnly(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, target: BS) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (this.getBlock(c, x, y, z) === FILL_BLOCK.s) this.placeBlock(c, target, x, y, z);
  }
  chunkIntersects(c: PieceCtx, x0: number, z0: number, x1: number, z1: number): boolean {
    const wx0 = this.worldX(x0, z0), wz0 = this.worldZ(x0, z0), wx1 = this.worldX(x1, z1), wz1 = this.worldZ(x1, z1);
    return c.box.intersectsXZ(Math.min(wx0, wx1), Math.min(wz0, wz1), Math.max(wx0, wx1), Math.max(wz0, wz1));
  }
  /** an elder guardian at full health, made with the structure */
  spawnElder(c: PieceCtx, x: number, y: number, z: number) {
    const [wx, wy, wz] = this.worldPos(x, y, z);
    if (c.box.inside(wx, wy, wz)) c.out.ents.push({ x: wx + 0.5, y: wy, z: wz + 0.5, yaw: 0, nbt: { id: 'minecraft:elder_guardian', PersistenceRequired: 1 }, finalize: true });
  }
}

/** OceanMonumentPieces.MonumentBuilding: the shell, the walls and the wings; the rooms are built from it */
export class MonumentBuilding extends OceanMonumentPiece {
  private sourceRoom!: RoomDefinition; private coreRoom!: RoomDefinition;
  private childPieces: OceanMonumentPiece[] = [];
  constructor(random: RandomSource, west: number, north: number, dir: number) {
    super('omb', dir, 0, StructurePiece.makeBoundingBox(west, 39, north, dir, 58, 23, 58));
    const defs = this.generateRoomGraph(random);
    this.sourceRoom.claimed = true;
    this.childPieces.push(new OceanMonumentEntryRoom(dir, this.sourceRoom));
    this.childPieces.push(new OceanMonumentCoreRoom(dir, this.coreRoom));
    for (const d of defs) {
      if (d.claimed || d.isSpecial()) continue;
      for (const f of FITTERS) if (f.fits(d)) { this.childPieces.push(f.create(dir, d, random)); break; }
    }
    const [ox, oy, oz] = this.worldPos(9, 0, 22);
    for (const ch of this.childPieces) ch.box.move(ox, oy, oz);
    const corners = (a: [number, number, number], b: [number, number, number]) => BB.corners(a[0], a[1], a[2], b[0], b[1], b[2]);
    const leftWing = corners(this.worldPos(1, 1, 1), this.worldPos(23, 8, 21)), rightWing = corners(this.worldPos(34, 1, 1), this.worldPos(56, 8, 21));
    const penthouse = corners(this.worldPos(22, 13, 22), this.worldPos(35, 17, 35));
    let wingRandom = random.nextInt();
    this.childPieces.push(new OceanMonumentWingRoom(dir, leftWing, wingRandom++));
    this.childPieces.push(new OceanMonumentWingRoom(dir, rightWing, wingRandom++));
    this.childPieces.push(new OceanMonumentPenthouse(dir, penthouse));
  }
  private generateRoomGraph(random: RandomSource): RoomDefinition[] {
    const grid: (RoomDefinition | null)[] = new Array(75).fill(null);
    for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) { const pos = getRoomIndex(x, 0, z); grid[pos] = new RoomDefinition(pos); }
    for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) { const pos = getRoomIndex(x, 1, z); grid[pos] = new RoomDefinition(pos); }
    for (let x = 1; x < 4; x++) for (let z = 0; z < 2; z++) { const pos = getRoomIndex(x, 2, z); grid[pos] = new RoomDefinition(pos); }
    this.sourceRoom = grid[GRIDROOM_SOURCE_INDEX]!;
    for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) for (let y = 0; y < 3; y++) {
      const pos = getRoomIndex(x, y, z), here = grid[pos]; if (!here) continue;
      for (let dir = 0; dir < 6; dir++) {
        const nx = x + DX[dir], ny = y + DY[dir], nz = z + DZ[dir];
        if (nx < 0 || nx >= 5 || nz < 0 || nz >= 5 || ny < 0 || ny >= 3) continue;
        const n = grid[getRoomIndex(nx, ny, nz)]; if (!n) continue;
        // the grid's z runs north, so the north and south links are swapped
        if (nz === z) here.setConnection(dir, n); else here.setConnection(OPPOSITE[dir], n);
      }
    }
    const roofRoom = new RoomDefinition(1003), leftWing = new RoomDefinition(1001), rightWing = new RoomDefinition(1002);
    grid[GRIDROOM_TOP_CONNECT_INDEX]!.setConnection(UP, roofRoom);
    grid[GRIDROOM_LEFTWING_CONNECT_INDEX]!.setConnection(SOUTH, leftWing);
    grid[GRIDROOM_RIGHTWING_CONNECT_INDEX]!.setConnection(SOUTH, rightWing);
    roofRoom.claimed = leftWing.claimed = rightWing.claimed = true;
    this.sourceRoom.isSource = true;
    const core = (this.coreRoom = grid[getRoomIndex(random.nextIntB(4), 0, 2)]!);
    core.claimed = true;
    con(core, EAST).claimed = true; con(core, NORTH).claimed = true; con(con(core, EAST), NORTH).claimed = true; con(core, UP).claimed = true;
    con(con(core, EAST), UP).claimed = true; con(con(core, NORTH), UP).claimed = true; con(con(con(core, EAST), NORTH), UP).claimed = true;
    const defs: RoomDefinition[] = [];
    for (const d of grid) if (d) { d.updateOpenings(); defs.push(d); }
    roofRoom.updateOpenings();
    shuffle(defs, random);
    let scanIndex = 1;
    for (const d of defs) {
      let closeCount = 0, attemptCount = 0;
      while (closeCount < 2 && attemptCount < 5) {
        attemptCount++;
        const f = random.nextIntB(6);
        if (!d.hasOpening[f]) continue;
        const of = OPPOSITE[f];
        d.hasOpening[f] = false; con(d, f).hasOpening[of] = false;
        if (d.findSource(scanIndex++) && con(d, f).findSource(scanIndex++)) closeCount++;
        else { d.hasOpening[f] = true; con(d, f).hasOpening[of] = true; }
      }
    }
    defs.push(roofRoom, leftWing, rightWing);
    return defs;
  }
  postProcess(c: PieceCtx) {
    palette(this, c.D);
    let waterHeight = Math.max(c.D.genY.seaLevel, 64) - this.box.y0;
    this.generateWaterBox(c, 0, 0, 0, 58, waterHeight, 58);
    this.generateWing(false, 0, c);
    this.generateWing(true, 33, c);
    this.generateEntranceArchs(c);
    this.generateEntranceWall(c);
    this.generateRoofPiece(c);
    this.generateLowerWall(c);
    this.generateMiddleWall(c);
    this.generateUpperWall(c);
    for (let pillarX = 0; pillarX < 7; pillarX++) {
      let pillarZ = 0;
      while (pillarZ < 7) {
        if (pillarZ === 0 && pillarX === 3) {
          pillarZ = 6;
        }
        let bx = pillarX * 9;
        let bz = pillarZ * 9;
        for (let w = 0; w < 4; w++) {
          for (let d = 0; d < 4; d++) {
            this.placeBlock(c, BASE_LIGHT, bx + w, 0, bz + d);
            this.fillColumnDown(c, BASE_LIGHT, bx + w, -1, bz + d);
          }
        }
        if (pillarX !== 0 && pillarX !== 6) {
          pillarZ += 6;
        } else {
          pillarZ++;
        }
      }
    }
    for (let i = 0; i < 5; i++) {
      this.generateWaterBox(c, -1 - i, 0 + i * 2, -1 - i, -1 - i, 23, 58 + i);
      this.generateWaterBox(c, 58 + i, 0 + i * 2, -1 - i, 58 + i, 23, 58 + i);
      this.generateWaterBox(c, 0 - i, 0 + i * 2, -1 - i, 57 + i, 23, -1 - i);
      this.generateWaterBox(c, 0 - i, 0 + i * 2, 58 + i, 57 + i, 23, 58 + i);
    }
    for (const child of this.childPieces) {
      if (child.box.intersects(c.box)) {
        child.postProcess(c);
      }
    }
  }
  generateWing(isFlipped: boolean, xoff: number, c: PieceCtx): void {
    let sectionWidth = 24;
    if (this.chunkIntersects(c, xoff, 0, xoff + 23, 20)) {
      this.generateBox(c, xoff + 0, 0, 0, xoff + 24, 0, 20, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, xoff + 0, 1, 0, xoff + 24, 10, 20);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, xoff + i, i + 1, i, xoff + i, i + 1, 20, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, xoff + i + 7, i + 5, i + 7, xoff + i + 7, i + 5, 20, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, xoff + 17 - i, i + 5, i + 7, xoff + 17 - i, i + 5, 20, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, xoff + 24 - i, i + 1, i, xoff + 24 - i, i + 1, 20, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, xoff + i + 1, i + 1, i, xoff + 23 - i, i + 1, i, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, xoff + i + 8, i + 5, i + 7, xoff + 16 - i, i + 5, i + 7, BASE_LIGHT, BASE_LIGHT, false);
      }
      this.generateBox(c, xoff + 4, 4, 4, xoff + 6, 4, 20, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xoff + 7, 4, 4, xoff + 17, 4, 6, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xoff + 18, 4, 4, xoff + 20, 4, 20, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xoff + 11, 8, 11, xoff + 13, 8, 20, BASE_GRAY, BASE_GRAY, false);
      this.placeBlock(c, DOT_DECO_DATA, xoff + 12, 9, 12);
      this.placeBlock(c, DOT_DECO_DATA, xoff + 12, 9, 15);
      this.placeBlock(c, DOT_DECO_DATA, xoff + 12, 9, 18);
      let leftPos = xoff + (isFlipped ? 19 : 5);
      let rightPos = xoff + (isFlipped ? 5 : 19);
      for (let z = 20; z >= 5; z -= 3) {
        this.placeBlock(c, DOT_DECO_DATA, leftPos, 5, z);
      }
      for (let z = 19; z >= 7; z -= 3) {
        this.placeBlock(c, DOT_DECO_DATA, rightPos, 5, z);
      }
      for (let i = 0; i < 4; i++) {
        let pos = isFlipped ? xoff + 24 - (17 - i * 3) : xoff + 17 - i * 3;
        this.placeBlock(c, DOT_DECO_DATA, pos, 5, 5);
      }
      this.placeBlock(c, DOT_DECO_DATA, rightPos, 5, 5);
      this.generateBox(c, xoff + 11, 1, 12, xoff + 13, 7, 12, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, xoff + 12, 1, 11, xoff + 12, 7, 13, BASE_GRAY, BASE_GRAY, false);
    }
  }
  generateEntranceArchs(c: PieceCtx): void {
    if (this.chunkIntersects(c, 22, 5, 35, 17)) {
      this.generateWaterBox(c, 25, 0, 0, 32, 8, 20);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 24, 2, 5 + i * 4, 24, 4, 5 + i * 4, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 22, 4, 5 + i * 4, 23, 4, 5 + i * 4, BASE_LIGHT, BASE_LIGHT, false);
        this.placeBlock(c, BASE_LIGHT, 25, 5, 5 + i * 4);
        this.placeBlock(c, BASE_LIGHT, 26, 6, 5 + i * 4);
        this.placeBlock(c, LAMP_BLOCK, 26, 5, 5 + i * 4);
        this.generateBox(c, 33, 2, 5 + i * 4, 33, 4, 5 + i * 4, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 34, 4, 5 + i * 4, 35, 4, 5 + i * 4, BASE_LIGHT, BASE_LIGHT, false);
        this.placeBlock(c, BASE_LIGHT, 32, 5, 5 + i * 4);
        this.placeBlock(c, BASE_LIGHT, 31, 6, 5 + i * 4);
        this.placeBlock(c, LAMP_BLOCK, 31, 5, 5 + i * 4);
        this.generateBox(c, 27, 6, 5 + i * 4, 30, 6, 5 + i * 4, BASE_GRAY, BASE_GRAY, false);
      }
    }
  }
  generateEntranceWall(c: PieceCtx): void {
    if (this.chunkIntersects(c, 15, 20, 42, 21)) {
      this.generateBox(c, 15, 0, 21, 42, 0, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 26, 1, 21, 31, 3, 21);
      this.generateBox(c, 21, 12, 21, 36, 12, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 17, 11, 21, 40, 11, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 16, 10, 21, 41, 10, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 15, 7, 21, 42, 9, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 16, 6, 21, 41, 6, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 17, 5, 21, 40, 5, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 21, 4, 21, 36, 4, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 22, 3, 21, 26, 3, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 31, 3, 21, 35, 3, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 23, 2, 21, 25, 2, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 32, 2, 21, 34, 2, 21, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 28, 4, 20, 29, 4, 21, BASE_LIGHT, BASE_LIGHT, false);
      this.placeBlock(c, BASE_LIGHT, 27, 3, 21);
      this.placeBlock(c, BASE_LIGHT, 30, 3, 21);
      this.placeBlock(c, BASE_LIGHT, 26, 2, 21);
      this.placeBlock(c, BASE_LIGHT, 31, 2, 21);
      this.placeBlock(c, BASE_LIGHT, 25, 1, 21);
      this.placeBlock(c, BASE_LIGHT, 32, 1, 21);
      for (let i = 0; i < 7; i++) {
        this.placeBlock(c, BASE_BLACK, 28 - i, 6 + i, 21);
        this.placeBlock(c, BASE_BLACK, 29 + i, 6 + i, 21);
      }
      for (let i = 0; i < 4; i++) {
        this.placeBlock(c, BASE_BLACK, 28 - i, 9 + i, 21);
        this.placeBlock(c, BASE_BLACK, 29 + i, 9 + i, 21);
      }
      this.placeBlock(c, BASE_BLACK, 28, 12, 21);
      this.placeBlock(c, BASE_BLACK, 29, 12, 21);
      for (let i = 0; i < 3; i++) {
        this.placeBlock(c, BASE_BLACK, 22 - i * 2, 8, 21);
        this.placeBlock(c, BASE_BLACK, 22 - i * 2, 9, 21);
        this.placeBlock(c, BASE_BLACK, 35 + i * 2, 8, 21);
        this.placeBlock(c, BASE_BLACK, 35 + i * 2, 9, 21);
      }
      this.generateWaterBox(c, 15, 13, 21, 42, 15, 21);
      this.generateWaterBox(c, 15, 1, 21, 15, 6, 21);
      this.generateWaterBox(c, 16, 1, 21, 16, 5, 21);
      this.generateWaterBox(c, 17, 1, 21, 20, 4, 21);
      this.generateWaterBox(c, 21, 1, 21, 21, 3, 21);
      this.generateWaterBox(c, 22, 1, 21, 22, 2, 21);
      this.generateWaterBox(c, 23, 1, 21, 24, 1, 21);
      this.generateWaterBox(c, 42, 1, 21, 42, 6, 21);
      this.generateWaterBox(c, 41, 1, 21, 41, 5, 21);
      this.generateWaterBox(c, 37, 1, 21, 40, 4, 21);
      this.generateWaterBox(c, 36, 1, 21, 36, 3, 21);
      this.generateWaterBox(c, 33, 1, 21, 34, 1, 21);
      this.generateWaterBox(c, 35, 1, 21, 35, 2, 21);
    }
  }
  generateRoofPiece(c: PieceCtx): void {
    if (this.chunkIntersects(c, 21, 21, 36, 36)) {
      this.generateBox(c, 21, 0, 22, 36, 0, 36, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 21, 1, 22, 36, 23, 36);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 21 + i, 13 + i, 21 + i, 36 - i, 13 + i, 21 + i, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 21 + i, 13 + i, 36 - i, 36 - i, 13 + i, 36 - i, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 21 + i, 13 + i, 22 + i, 21 + i, 13 + i, 35 - i, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 36 - i, 13 + i, 22 + i, 36 - i, 13 + i, 35 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      this.generateBox(c, 25, 16, 25, 32, 16, 32, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 25, 17, 25, 25, 19, 25, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 32, 17, 25, 32, 19, 25, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 25, 17, 32, 25, 19, 32, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 32, 17, 32, 32, 19, 32, BASE_LIGHT, BASE_LIGHT, false);
      this.placeBlock(c, BASE_LIGHT, 26, 20, 26);
      this.placeBlock(c, BASE_LIGHT, 27, 21, 27);
      this.placeBlock(c, LAMP_BLOCK, 27, 20, 27);
      this.placeBlock(c, BASE_LIGHT, 26, 20, 31);
      this.placeBlock(c, BASE_LIGHT, 27, 21, 30);
      this.placeBlock(c, LAMP_BLOCK, 27, 20, 30);
      this.placeBlock(c, BASE_LIGHT, 31, 20, 31);
      this.placeBlock(c, BASE_LIGHT, 30, 21, 30);
      this.placeBlock(c, LAMP_BLOCK, 30, 20, 30);
      this.placeBlock(c, BASE_LIGHT, 31, 20, 26);
      this.placeBlock(c, BASE_LIGHT, 30, 21, 27);
      this.placeBlock(c, LAMP_BLOCK, 30, 20, 27);
      this.generateBox(c, 28, 21, 27, 29, 21, 27, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 27, 21, 28, 27, 21, 29, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 28, 21, 30, 29, 21, 30, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 30, 21, 28, 30, 21, 29, BASE_GRAY, BASE_GRAY, false);
    }
  }
  generateLowerWall(c: PieceCtx): void {
    if (this.chunkIntersects(c, 0, 21, 6, 58)) {
      this.generateBox(c, 0, 0, 21, 6, 0, 57, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 0, 1, 21, 6, 7, 57);
      this.generateBox(c, 4, 4, 21, 6, 4, 53, BASE_GRAY, BASE_GRAY, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, i, i + 1, 21, i, i + 1, 57 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 23; z < 53; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 5, 5, z);
      }
      this.placeBlock(c, DOT_DECO_DATA, 5, 5, 52);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, i, i + 1, 21, i, i + 1, 57 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      this.generateBox(c, 4, 1, 52, 6, 3, 52, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 5, 1, 51, 5, 3, 53, BASE_GRAY, BASE_GRAY, false);
    }
    if (this.chunkIntersects(c, 51, 21, 58, 58)) {
      this.generateBox(c, 51, 0, 21, 57, 0, 57, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 51, 1, 21, 57, 7, 57);
      this.generateBox(c, 51, 4, 21, 53, 4, 53, BASE_GRAY, BASE_GRAY, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 57 - i, i + 1, 21, 57 - i, i + 1, 57 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 23; z < 53; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 52, 5, z);
      }
      this.placeBlock(c, DOT_DECO_DATA, 52, 5, 52);
      this.generateBox(c, 51, 1, 52, 53, 3, 52, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 52, 1, 51, 52, 3, 53, BASE_GRAY, BASE_GRAY, false);
    }
    if (this.chunkIntersects(c, 0, 51, 57, 57)) {
      this.generateBox(c, 7, 0, 51, 50, 0, 57, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 7, 1, 51, 50, 10, 57);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, i + 1, i + 1, 57 - i, 56 - i, i + 1, 57 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
    }
  }
  generateMiddleWall(c: PieceCtx): void {
    if (this.chunkIntersects(c, 7, 21, 13, 50)) {
      this.generateBox(c, 7, 0, 21, 13, 0, 50, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 7, 1, 21, 13, 10, 50);
      this.generateBox(c, 11, 8, 21, 13, 8, 53, BASE_GRAY, BASE_GRAY, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, i + 7, i + 5, 21, i + 7, i + 5, 54, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 21; z <= 45; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 12, 9, z);
      }
    }
    if (this.chunkIntersects(c, 44, 21, 50, 54)) {
      this.generateBox(c, 44, 0, 21, 50, 0, 50, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 44, 1, 21, 50, 10, 50);
      this.generateBox(c, 44, 8, 21, 46, 8, 53, BASE_GRAY, BASE_GRAY, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 50 - i, i + 5, 21, 50 - i, i + 5, 54, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 21; z <= 45; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 45, 9, z);
      }
    }
    if (this.chunkIntersects(c, 8, 44, 49, 54)) {
      this.generateBox(c, 14, 0, 44, 43, 0, 50, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 14, 1, 44, 43, 10, 50);
      for (let x = 12; x <= 45; x += 3) {
        this.placeBlock(c, DOT_DECO_DATA, x, 9, 45);
        this.placeBlock(c, DOT_DECO_DATA, x, 9, 52);
        if (x === 12 || x === 18 || x === 24 || x === 33 || x === 39 || x === 45) {
          this.placeBlock(c, DOT_DECO_DATA, x, 9, 47);
          this.placeBlock(c, DOT_DECO_DATA, x, 9, 50);
          this.placeBlock(c, DOT_DECO_DATA, x, 10, 45);
          this.placeBlock(c, DOT_DECO_DATA, x, 10, 46);
          this.placeBlock(c, DOT_DECO_DATA, x, 10, 51);
          this.placeBlock(c, DOT_DECO_DATA, x, 10, 52);
          this.placeBlock(c, DOT_DECO_DATA, x, 11, 47);
          this.placeBlock(c, DOT_DECO_DATA, x, 11, 50);
          this.placeBlock(c, DOT_DECO_DATA, x, 12, 48);
          this.placeBlock(c, DOT_DECO_DATA, x, 12, 49);
        }
      }
      for (let i = 0; i < 3; i++) {
        this.generateBox(c, 8 + i, 5 + i, 54, 49 - i, 5 + i, 54, BASE_GRAY, BASE_GRAY, false);
      }
      this.generateBox(c, 11, 8, 54, 46, 8, 54, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 14, 8, 44, 43, 8, 53, BASE_GRAY, BASE_GRAY, false);
    }
  }
  generateUpperWall(c: PieceCtx): void {
    if (this.chunkIntersects(c, 14, 21, 20, 43)) {
      this.generateBox(c, 14, 0, 21, 20, 0, 43, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 14, 1, 22, 20, 14, 43);
      this.generateBox(c, 18, 12, 22, 20, 12, 39, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 18, 12, 21, 20, 12, 21, BASE_LIGHT, BASE_LIGHT, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, i + 14, i + 9, 21, i + 14, i + 9, 43 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 23; z <= 39; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 19, 13, z);
      }
    }
    if (this.chunkIntersects(c, 37, 21, 43, 43)) {
      this.generateBox(c, 37, 0, 21, 43, 0, 43, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 37, 1, 22, 43, 14, 43);
      this.generateBox(c, 37, 12, 22, 39, 12, 39, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 37, 12, 21, 39, 12, 21, BASE_LIGHT, BASE_LIGHT, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 43 - i, i + 9, 21, 43 - i, i + 9, 43 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let z = 23; z <= 39; z += 3) {
        this.placeBlock(c, DOT_DECO_DATA, 38, 13, z);
      }
    }
    if (this.chunkIntersects(c, 15, 37, 42, 43)) {
      this.generateBox(c, 21, 0, 37, 36, 0, 43, BASE_GRAY, BASE_GRAY, false);
      this.generateWaterBox(c, 21, 1, 37, 36, 14, 43);
      this.generateBox(c, 21, 12, 37, 36, 12, 39, BASE_GRAY, BASE_GRAY, false);
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 15 + i, i + 9, 43 - i, 42 - i, i + 9, 43 - i, BASE_LIGHT, BASE_LIGHT, false);
      }
      for (let x = 21; x <= 36; x += 3) {
        this.placeBlock(c, DOT_DECO_DATA, x, 13, 38);
      }
    }
  }
}

class OceanMonumentCoreRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omcr', dir, 1, OceanMonumentPiece.room(dir, d, 2, 2, 2)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    this.generateBoxOnFillOnly(c, 1, 8, 0, 14, 8, 14, BASE_GRAY);
    let y = 7;
    let block = BASE_LIGHT;
    this.generateBox(c, 0, 7, 0, 0, 7, 15, block, block, false);
    this.generateBox(c, 15, 7, 0, 15, 7, 15, block, block, false);
    this.generateBox(c, 1, 7, 0, 15, 7, 0, block, block, false);
    this.generateBox(c, 1, 7, 15, 14, 7, 15, block, block, false);
    for (let yx = 1; yx <= 6; yx++) {
      block = BASE_LIGHT;
      if (yx === 2 || yx === 6) {
        block = BASE_GRAY;
      }
      for (let x = 0; x <= 15; x += 15) {
        this.generateBox(c, x, yx, 0, x, yx, 1, block, block, false);
        this.generateBox(c, x, yx, 6, x, yx, 9, block, block, false);
        this.generateBox(c, x, yx, 14, x, yx, 15, block, block, false);
      }
      this.generateBox(c, 1, yx, 0, 1, yx, 0, block, block, false);
      this.generateBox(c, 6, yx, 0, 9, yx, 0, block, block, false);
      this.generateBox(c, 14, yx, 0, 14, yx, 0, block, block, false);
      this.generateBox(c, 1, yx, 15, 14, yx, 15, block, block, false);
    }
    this.generateBox(c, 6, 3, 6, 9, 6, 9, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 7, 4, 7, 8, 5, 8, this.st(c.D, 'gold_block'), this.st(c.D, 'gold_block'), false);
    for (let yx = 3; yx <= 6; yx += 3) {
      for (let x = 6; x <= 9; x += 3) {
        this.placeBlock(c, LAMP_BLOCK, x, yx, 6);
        this.placeBlock(c, LAMP_BLOCK, x, yx, 9);
      }
    }
    this.generateBox(c, 5, 1, 6, 5, 2, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 9, 5, 2, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 1, 6, 10, 2, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 1, 9, 10, 2, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 1, 5, 6, 2, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 1, 5, 9, 2, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 1, 10, 6, 2, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 1, 10, 9, 2, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 2, 5, 5, 6, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 2, 10, 5, 6, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 2, 5, 10, 6, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 2, 10, 10, 6, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 7, 1, 5, 7, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 7, 1, 10, 7, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 7, 9, 5, 7, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 7, 9, 10, 7, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 7, 5, 6, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 7, 10, 6, 7, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 7, 5, 14, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 7, 10, 14, 7, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 1, 2, 2, 1, 3, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 1, 2, 3, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 13, 1, 2, 13, 1, 3, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 12, 1, 2, 12, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 1, 12, 2, 1, 13, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 1, 13, 3, 1, 13, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 13, 1, 12, 13, 1, 13, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 12, 1, 13, 12, 1, 13, BASE_LIGHT, BASE_LIGHT, false);
  }
}
class OceanMonumentDoubleXRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omdxr', dir, 1, OceanMonumentPiece.room(dir, d, 2, 1, 1)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    let east = con(this.roomDefinition, EAST);
    let west = this.roomDefinition;
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 8, 0, east.hasOpening[DOWN]);
      this.generateDefaultFloor(c, 0, 0, west.hasOpening[DOWN]);
    }
    if (west.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 4, 1, 7, 4, 6, BASE_GRAY);
    }
    if (east.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 8, 4, 1, 14, 4, 6, BASE_GRAY);
    }
    this.generateBox(c, 0, 3, 0, 0, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 15, 3, 0, 15, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 0, 15, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 7, 14, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 2, 0, 0, 2, 7, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 15, 2, 0, 15, 2, 7, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 1, 2, 0, 15, 2, 0, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 1, 2, 7, 14, 2, 7, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 0, 1, 0, 0, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 15, 1, 0, 15, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 0, 15, 1, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 7, 14, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 0, 10, 1, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 2, 0, 9, 2, 3, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 5, 3, 0, 10, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.placeBlock(c, LAMP_BLOCK, 6, 2, 3);
    this.placeBlock(c, LAMP_BLOCK, 9, 2, 3);
    if (west.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
    }
    if (west.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 1, 7, 4, 2, 7);
    }
    if (west.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 3, 0, 2, 4);
    }
    if (east.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 11, 1, 0, 12, 2, 0);
    }
    if (east.hasOpening[NORTH]) {
      this.generateWaterBox(c, 11, 1, 7, 12, 2, 7);
    }
    if (east.hasOpening[EAST]) {
      this.generateWaterBox(c, 15, 1, 3, 15, 2, 4);
    }
  }
}
class OceanMonumentDoubleXYRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omdxyr', dir, 1, OceanMonumentPiece.room(dir, d, 2, 2, 1)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    let east = con(this.roomDefinition, EAST);
    let west = this.roomDefinition;
    let westUp = con(west, UP);
    let eastUp = con(east, UP);
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 8, 0, east.hasOpening[DOWN]);
      this.generateDefaultFloor(c, 0, 0, west.hasOpening[DOWN]);
    }
    if (westUp.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 8, 1, 7, 8, 6, BASE_GRAY);
    }
    if (eastUp.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 8, 8, 1, 14, 8, 6, BASE_GRAY);
    }
    for (let y = 1; y <= 7; y++) {
      let block = BASE_LIGHT;
      if (y === 2 || y === 6) {
        block = BASE_GRAY;
      }
      this.generateBox(c, 0, y, 0, 0, y, 7, block, block, false);
      this.generateBox(c, 15, y, 0, 15, y, 7, block, block, false);
      this.generateBox(c, 1, y, 0, 15, y, 0, block, block, false);
      this.generateBox(c, 1, y, 7, 14, y, 7, block, block, false);
    }
    this.generateBox(c, 2, 1, 3, 2, 7, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 1, 2, 4, 7, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 1, 5, 4, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 13, 1, 3, 13, 7, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 11, 1, 2, 12, 7, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 11, 1, 5, 12, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 3, 5, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 1, 3, 10, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 7, 2, 10, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 5, 2, 5, 7, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 5, 2, 10, 7, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 5, 5, 5, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 10, 5, 5, 10, 7, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.placeBlock(c, BASE_LIGHT, 6, 6, 2);
    this.placeBlock(c, BASE_LIGHT, 9, 6, 2);
    this.placeBlock(c, BASE_LIGHT, 6, 6, 5);
    this.placeBlock(c, BASE_LIGHT, 9, 6, 5);
    this.generateBox(c, 5, 4, 3, 6, 4, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 4, 3, 10, 4, 4, BASE_LIGHT, BASE_LIGHT, false);
    this.placeBlock(c, LAMP_BLOCK, 5, 4, 2);
    this.placeBlock(c, LAMP_BLOCK, 5, 4, 5);
    this.placeBlock(c, LAMP_BLOCK, 10, 4, 2);
    this.placeBlock(c, LAMP_BLOCK, 10, 4, 5);
    if (west.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
    }
    if (west.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 1, 7, 4, 2, 7);
    }
    if (west.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 3, 0, 2, 4);
    }
    if (east.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 11, 1, 0, 12, 2, 0);
    }
    if (east.hasOpening[NORTH]) {
      this.generateWaterBox(c, 11, 1, 7, 12, 2, 7);
    }
    if (east.hasOpening[EAST]) {
      this.generateWaterBox(c, 15, 1, 3, 15, 2, 4);
    }
    if (westUp.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 5, 0, 4, 6, 0);
    }
    if (westUp.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 5, 7, 4, 6, 7);
    }
    if (westUp.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 5, 3, 0, 6, 4);
    }
    if (eastUp.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 11, 5, 0, 12, 6, 0);
    }
    if (eastUp.hasOpening[NORTH]) {
      this.generateWaterBox(c, 11, 5, 7, 12, 6, 7);
    }
    if (eastUp.hasOpening[EAST]) {
      this.generateWaterBox(c, 15, 5, 3, 15, 6, 4);
    }
  }
}
class OceanMonumentDoubleYRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omdyr', dir, 1, OceanMonumentPiece.room(dir, d, 1, 2, 1)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 0, 0, this.roomDefinition.hasOpening[DOWN]);
    }
    let above = con(this.roomDefinition, UP);
    if (above.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 8, 1, 6, 8, 6, BASE_GRAY);
    }
    this.generateBox(c, 0, 4, 0, 0, 4, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 4, 0, 7, 4, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 4, 0, 6, 4, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 4, 7, 6, 4, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 4, 1, 2, 4, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 4, 2, 1, 4, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 4, 1, 5, 4, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 4, 2, 6, 4, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 4, 5, 2, 4, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 4, 5, 1, 4, 5, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 4, 5, 5, 4, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 4, 5, 6, 4, 5, BASE_LIGHT, BASE_LIGHT, false);
    let definition = this.roomDefinition;
    for (let y = 1; y <= 5; y += 4) {
      let z = 0;
      if (definition.hasOpening[SOUTH]) {
        this.generateBox(c, 2, y, z, 2, y + 2, z, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 5, y, z, 5, y + 2, z, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 3, y + 2, z, 4, y + 2, z, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 0, y, z, 7, y + 2, z, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 0, y + 1, z, 7, y + 1, z, BASE_GRAY, BASE_GRAY, false);
      }
      let var13 = 7;
      if (definition.hasOpening[NORTH]) {
        this.generateBox(c, 2, y, var13, 2, y + 2, var13, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 5, y, var13, 5, y + 2, var13, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 3, y + 2, var13, 4, y + 2, var13, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 0, y, var13, 7, y + 2, var13, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 0, y + 1, var13, 7, y + 1, var13, BASE_GRAY, BASE_GRAY, false);
      }
      let x = 0;
      if (definition.hasOpening[WEST]) {
        this.generateBox(c, x, y, 2, x, y + 2, 2, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, x, y, 5, x, y + 2, 5, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, x, y + 2, 3, x, y + 2, 4, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, x, y, 0, x, y + 2, 7, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, x, y + 1, 0, x, y + 1, 7, BASE_GRAY, BASE_GRAY, false);
      }
      let var14 = 7;
      if (definition.hasOpening[EAST]) {
        this.generateBox(c, var14, y, 2, var14, y + 2, 2, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, var14, y, 5, var14, y + 2, 5, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, var14, y + 2, 3, var14, y + 2, 4, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, var14, y, 0, var14, y + 2, 7, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, var14, y + 1, 0, var14, y + 1, 7, BASE_GRAY, BASE_GRAY, false);
      }
      definition = above;
    }
  }
}
class OceanMonumentDoubleYZRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omdyzr', dir, 1, OceanMonumentPiece.room(dir, d, 1, 2, 2)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    let north = con(this.roomDefinition, NORTH);
    let south = this.roomDefinition;
    let northUp = con(north, UP);
    let southUp = con(south, UP);
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 0, 8, north.hasOpening[DOWN]);
      this.generateDefaultFloor(c, 0, 0, south.hasOpening[DOWN]);
    }
    if (southUp.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 8, 1, 6, 8, 7, BASE_GRAY);
    }
    if (northUp.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 8, 8, 6, 8, 14, BASE_GRAY);
    }
    for (let y = 1; y <= 7; y++) {
      let block = BASE_LIGHT;
      if (y === 2 || y === 6) {
        block = BASE_GRAY;
      }
      this.generateBox(c, 0, y, 0, 0, y, 15, block, block, false);
      this.generateBox(c, 7, y, 0, 7, y, 15, block, block, false);
      this.generateBox(c, 1, y, 0, 6, y, 0, block, block, false);
      this.generateBox(c, 1, y, 15, 6, y, 15, block, block, false);
    }
    for (let y = 1; y <= 7; y++) {
      let block = BASE_BLACK;
      if (y === 2 || y === 6) {
        block = LAMP_BLOCK;
      }
      this.generateBox(c, 3, y, 7, 4, y, 8, block, block, false);
    }
    if (south.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
    }
    if (south.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 1, 3, 7, 2, 4);
    }
    if (south.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 3, 0, 2, 4);
    }
    if (north.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 1, 15, 4, 2, 15);
    }
    if (north.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 11, 0, 2, 12);
    }
    if (north.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 1, 11, 7, 2, 12);
    }
    if (southUp.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 5, 0, 4, 6, 0);
    }
    if (southUp.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 5, 3, 7, 6, 4);
      this.generateBox(c, 5, 4, 2, 6, 4, 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 2, 6, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 5, 6, 3, 5, BASE_LIGHT, BASE_LIGHT, false);
    }
    if (southUp.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 5, 3, 0, 6, 4);
      this.generateBox(c, 1, 4, 2, 2, 4, 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 2, 1, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 5, 1, 3, 5, BASE_LIGHT, BASE_LIGHT, false);
    }
    if (northUp.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 5, 15, 4, 6, 15);
    }
    if (northUp.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 5, 11, 0, 6, 12);
      this.generateBox(c, 1, 4, 10, 2, 4, 13, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 10, 1, 3, 10, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 13, 1, 3, 13, BASE_LIGHT, BASE_LIGHT, false);
    }
    if (northUp.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 5, 11, 7, 6, 12);
      this.generateBox(c, 5, 4, 10, 6, 4, 13, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 10, 6, 3, 10, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 13, 6, 3, 13, BASE_LIGHT, BASE_LIGHT, false);
    }
  }
}
class OceanMonumentDoubleZRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omdzr', dir, 1, OceanMonumentPiece.room(dir, d, 1, 1, 2)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    let north = con(this.roomDefinition, NORTH);
    let south = this.roomDefinition;
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 0, 8, north.hasOpening[DOWN]);
      this.generateDefaultFloor(c, 0, 0, south.hasOpening[DOWN]);
    }
    if (south.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 4, 1, 6, 4, 7, BASE_GRAY);
    }
    if (north.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 4, 8, 6, 4, 14, BASE_GRAY);
    }
    this.generateBox(c, 0, 3, 0, 0, 3, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 3, 0, 7, 3, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 0, 7, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 15, 6, 3, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 2, 0, 0, 2, 15, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 7, 2, 0, 7, 2, 15, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 1, 2, 0, 7, 2, 0, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 1, 2, 15, 6, 2, 15, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 0, 1, 0, 0, 1, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 1, 0, 7, 1, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 0, 7, 1, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 15, 6, 1, 15, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 1, 1, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 1, 1, 6, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 1, 1, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 3, 1, 6, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 13, 1, 1, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 1, 13, 6, 1, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 13, 1, 3, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 3, 13, 6, 3, 14, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 1, 6, 2, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 6, 5, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 1, 9, 2, 3, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 9, 5, 3, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 2, 6, 4, 2, 6, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 3, 2, 9, 4, 2, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 2, 2, 7, 2, 2, 8, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 2, 7, 5, 2, 8, BASE_LIGHT, BASE_LIGHT, false);
    this.placeBlock(c, LAMP_BLOCK, 2, 2, 5);
    this.placeBlock(c, LAMP_BLOCK, 5, 2, 5);
    this.placeBlock(c, LAMP_BLOCK, 2, 2, 10);
    this.placeBlock(c, LAMP_BLOCK, 5, 2, 10);
    this.placeBlock(c, BASE_LIGHT, 2, 3, 5);
    this.placeBlock(c, BASE_LIGHT, 5, 3, 5);
    this.placeBlock(c, BASE_LIGHT, 2, 3, 10);
    this.placeBlock(c, BASE_LIGHT, 5, 3, 10);
    if (south.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
    }
    if (south.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 1, 3, 7, 2, 4);
    }
    if (south.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 3, 0, 2, 4);
    }
    if (north.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 1, 15, 4, 2, 15);
    }
    if (north.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 11, 0, 2, 12);
    }
    if (north.hasOpening[EAST]) {
      this.generateWaterBox(c, 7, 1, 11, 7, 2, 12);
    }
  }
}
class OceanMonumentEntryRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omentry', dir, 1, OceanMonumentPiece.room(dir, d, 1, 1, 1)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    this.generateBox(c, 0, 3, 0, 2, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 3, 0, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 2, 0, 1, 2, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, 2, 0, 7, 2, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 1, 0, 0, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 1, 0, 7, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 1, 7, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 0, 2, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 5, 1, 0, 6, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
    if (this.roomDefinition.hasOpening[NORTH]) {
      this.generateWaterBox(c, 3, 1, 7, 4, 2, 7);
    }
    if (this.roomDefinition.hasOpening[WEST]) {
      this.generateWaterBox(c, 0, 1, 3, 1, 2, 4);
    }
    if (this.roomDefinition.hasOpening[EAST]) {
      this.generateWaterBox(c, 6, 1, 3, 7, 2, 4);
    }
  }
}
class OceanMonumentPenthouse extends OceanMonumentPiece {
  constructor(dir: number, box: BB) { super('omph', dir, 1, box); }
  postProcess(c: PieceCtx) {
    this.generateBox(c, 2, -1, 2, 11, -1, 11, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, -1, 0, 1, -1, 11, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 12, -1, 0, 13, -1, 11, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 2, -1, 0, 11, -1, 1, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 2, -1, 12, 11, -1, 13, BASE_GRAY, BASE_GRAY, false);
    this.generateBox(c, 0, 0, 0, 0, 0, 13, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 13, 0, 0, 13, 0, 13, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 0, 0, 12, 0, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 0, 13, 12, 0, 13, BASE_LIGHT, BASE_LIGHT, false);
    for (let i = 2; i <= 11; i += 3) {
      this.placeBlock(c, LAMP_BLOCK, 0, 0, i);
      this.placeBlock(c, LAMP_BLOCK, 13, 0, i);
      this.placeBlock(c, LAMP_BLOCK, i, 0, 0);
    }
    this.generateBox(c, 2, 0, 3, 4, 0, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 9, 0, 3, 11, 0, 9, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 4, 0, 9, 9, 0, 11, BASE_LIGHT, BASE_LIGHT, false);
    this.placeBlock(c, BASE_LIGHT, 5, 0, 8);
    this.placeBlock(c, BASE_LIGHT, 8, 0, 8);
    this.placeBlock(c, BASE_LIGHT, 10, 0, 10);
    this.placeBlock(c, BASE_LIGHT, 3, 0, 10);
    this.generateBox(c, 3, 0, 3, 3, 0, 7, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 10, 0, 3, 10, 0, 7, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 6, 0, 10, 7, 0, 10, BASE_BLACK, BASE_BLACK, false);
    let x = 3;
    for (let i = 0; i < 2; i++) {
      for (let z = 2; z <= 8; z += 3) {
        this.generateBox(c, x, 0, z, x, 2, z, BASE_LIGHT, BASE_LIGHT, false);
      }
      x = 10;
    }
    this.generateBox(c, 5, 0, 10, 5, 2, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 8, 0, 10, 8, 2, 10, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 6, -1, 7, 7, -1, 8, BASE_BLACK, BASE_BLACK, false);
    this.generateWaterBox(c, 6, -1, 3, 7, -1, 4);
    this.spawnElder(c, 6, 1, 6);
  }
}
class OceanMonumentSimpleRoom extends OceanMonumentPiece {
  private mainDesign: number;
  constructor(dir: number, d: RoomDefinition, random: RandomSource) { super('omsimple', dir, 1, OceanMonumentPiece.room(dir, d, 1, 1, 1)); this.roomDefinition = d; this.mainDesign = random.nextIntB(3); }
  postProcess(c: PieceCtx) {
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 0, 0, this.roomDefinition.hasOpening[DOWN]);
    }
    if (this.roomDefinition.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 4, 1, 6, 4, 6, BASE_GRAY);
    }
    let centerPillar = this.mainDesign !== 0
      && c.random.nextBoolean()
      && !this.roomDefinition.hasOpening[DOWN]
      && !this.roomDefinition.hasOpening[UP]
      && this.roomDefinition.countOpenings() > 1;
    if (this.mainDesign === 0) {
      this.generateBox(c, 0, 1, 0, 2, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 3, 0, 2, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 2, 0, 0, 2, 2, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 1, 2, 0, 2, 2, 0, BASE_GRAY, BASE_GRAY, false);
      this.placeBlock(c, LAMP_BLOCK, 1, 2, 1);
      this.generateBox(c, 5, 1, 0, 7, 1, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 5, 3, 0, 7, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 2, 0, 7, 2, 2, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 5, 2, 0, 6, 2, 0, BASE_GRAY, BASE_GRAY, false);
      this.placeBlock(c, LAMP_BLOCK, 6, 2, 1);
      this.generateBox(c, 0, 1, 5, 2, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 3, 5, 2, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 2, 5, 0, 2, 7, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 1, 2, 7, 2, 2, 7, BASE_GRAY, BASE_GRAY, false);
      this.placeBlock(c, LAMP_BLOCK, 1, 2, 6);
      this.generateBox(c, 5, 1, 5, 7, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 5, 3, 5, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 2, 5, 7, 2, 7, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 5, 2, 7, 6, 2, 7, BASE_GRAY, BASE_GRAY, false);
      this.placeBlock(c, LAMP_BLOCK, 6, 2, 6);
      if (this.roomDefinition.hasOpening[SOUTH]) {
        this.generateBox(c, 3, 3, 0, 4, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 3, 3, 0, 4, 3, 1, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 3, 2, 0, 4, 2, 0, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 3, 1, 0, 4, 1, 1, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (this.roomDefinition.hasOpening[NORTH]) {
        this.generateBox(c, 3, 3, 7, 4, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 3, 3, 6, 4, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 3, 2, 7, 4, 2, 7, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 3, 1, 6, 4, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (this.roomDefinition.hasOpening[WEST]) {
        this.generateBox(c, 0, 3, 3, 0, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 0, 3, 3, 1, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 0, 2, 3, 0, 2, 4, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 0, 1, 3, 1, 1, 4, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (this.roomDefinition.hasOpening[EAST]) {
        this.generateBox(c, 7, 3, 3, 7, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
      } else {
        this.generateBox(c, 6, 3, 3, 7, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 7, 2, 3, 7, 2, 4, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 6, 1, 3, 7, 1, 4, BASE_LIGHT, BASE_LIGHT, false);
      }
    } else if (this.mainDesign === 1) {
      this.generateBox(c, 2, 1, 2, 2, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 2, 1, 5, 2, 3, 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 5, 1, 5, 5, 3, 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 5, 1, 2, 5, 3, 2, BASE_LIGHT, BASE_LIGHT, false);
      this.placeBlock(c, LAMP_BLOCK, 2, 2, 2);
      this.placeBlock(c, LAMP_BLOCK, 2, 2, 5);
      this.placeBlock(c, LAMP_BLOCK, 5, 2, 5);
      this.placeBlock(c, LAMP_BLOCK, 5, 2, 2);
      this.generateBox(c, 0, 1, 0, 1, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 1, 1, 0, 3, 1, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 1, 7, 1, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 1, 6, 0, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 7, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 1, 6, 7, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 1, 0, 7, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 1, 1, 7, 3, 1, BASE_LIGHT, BASE_LIGHT, false);
      this.placeBlock(c, BASE_GRAY, 1, 2, 0);
      this.placeBlock(c, BASE_GRAY, 0, 2, 1);
      this.placeBlock(c, BASE_GRAY, 1, 2, 7);
      this.placeBlock(c, BASE_GRAY, 0, 2, 6);
      this.placeBlock(c, BASE_GRAY, 6, 2, 7);
      this.placeBlock(c, BASE_GRAY, 7, 2, 6);
      this.placeBlock(c, BASE_GRAY, 6, 2, 0);
      this.placeBlock(c, BASE_GRAY, 7, 2, 1);
      if (!this.roomDefinition.hasOpening[SOUTH]) {
        this.generateBox(c, 1, 3, 0, 6, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 1, 2, 0, 6, 2, 0, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 1, 1, 0, 6, 1, 0, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (!this.roomDefinition.hasOpening[NORTH]) {
        this.generateBox(c, 1, 3, 7, 6, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 1, 2, 7, 6, 2, 7, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 1, 1, 7, 6, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (!this.roomDefinition.hasOpening[WEST]) {
        this.generateBox(c, 0, 3, 1, 0, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 0, 2, 1, 0, 2, 6, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 0, 1, 1, 0, 1, 6, BASE_LIGHT, BASE_LIGHT, false);
      }
      if (!this.roomDefinition.hasOpening[EAST]) {
        this.generateBox(c, 7, 3, 1, 7, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, 7, 2, 1, 7, 2, 6, BASE_GRAY, BASE_GRAY, false);
        this.generateBox(c, 7, 1, 1, 7, 1, 6, BASE_LIGHT, BASE_LIGHT, false);
      }
    } else if (this.mainDesign === 2) {
      this.generateBox(c, 0, 1, 0, 0, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 1, 0, 7, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 0, 6, 1, 0, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 1, 7, 6, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 2, 0, 0, 2, 7, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 7, 2, 0, 7, 2, 7, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 1, 2, 0, 6, 2, 0, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 1, 2, 7, 6, 2, 7, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 0, 3, 0, 0, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 3, 0, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 3, 0, 6, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 1, 3, 7, 6, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 0, 1, 3, 0, 2, 4, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 7, 1, 3, 7, 2, 4, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 3, 1, 0, 4, 2, 0, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 3, 1, 7, 4, 2, 7, BASE_BLACK, BASE_BLACK, false);
      if (this.roomDefinition.hasOpening[SOUTH]) {
        this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
      }
      if (this.roomDefinition.hasOpening[NORTH]) {
        this.generateWaterBox(c, 3, 1, 7, 4, 2, 7);
      }
      if (this.roomDefinition.hasOpening[WEST]) {
        this.generateWaterBox(c, 0, 1, 3, 0, 2, 4);
      }
      if (this.roomDefinition.hasOpening[EAST]) {
        this.generateWaterBox(c, 7, 1, 3, 7, 2, 4);
      }
    }
    if (centerPillar) {
      this.generateBox(c, 3, 1, 3, 4, 1, 4, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 3, 2, 3, 4, 2, 4, BASE_GRAY, BASE_GRAY, false);
      this.generateBox(c, 3, 3, 3, 4, 3, 4, BASE_LIGHT, BASE_LIGHT, false);
    }
  }
}
class OceanMonumentSimpleTopRoom extends OceanMonumentPiece {
  constructor(dir: number, d: RoomDefinition) { super('omsimplet', dir, 1, OceanMonumentPiece.room(dir, d, 1, 1, 1)); this.roomDefinition = d; }
  postProcess(c: PieceCtx) {
    if (Math.trunc(this.roomDefinition.index / 25) > 0) {
      this.generateDefaultFloor(c, 0, 0, this.roomDefinition.hasOpening[DOWN]);
    }
    if (this.roomDefinition.connections[UP] === null) {
      this.generateBoxOnFillOnly(c, 1, 4, 1, 6, 4, 6, BASE_GRAY);
    }
    for (let x = 1; x <= 6; x++) {
      for (let z = 1; z <= 6; z++) {
        if (c.random.nextIntB(3) !== 0) {
          let y0 = 2 + (c.random.nextIntB(4) === 0 ? 0 : 1);
          let wetSponge = this.st(c.D, 'wet_sponge');
          this.generateBox(c, x, y0, z, x, 3, z, wetSponge, wetSponge, false);
        }
      }
    }
    this.generateBox(c, 0, 1, 0, 0, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 1, 0, 7, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 0, 6, 1, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 1, 7, 6, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 2, 0, 0, 2, 7, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 7, 2, 0, 7, 2, 7, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 1, 2, 0, 6, 2, 0, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 1, 2, 7, 6, 2, 7, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 0, 3, 0, 0, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 7, 3, 0, 7, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 0, 6, 3, 0, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 1, 3, 7, 6, 3, 7, BASE_LIGHT, BASE_LIGHT, false);
    this.generateBox(c, 0, 1, 3, 0, 2, 4, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 7, 1, 3, 7, 2, 4, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 3, 1, 0, 4, 2, 0, BASE_BLACK, BASE_BLACK, false);
    this.generateBox(c, 3, 1, 7, 4, 2, 7, BASE_BLACK, BASE_BLACK, false);
    if (this.roomDefinition.hasOpening[SOUTH]) {
      this.generateWaterBox(c, 3, 1, 0, 4, 2, 0);
    }
  }
}
class OceanMonumentWingRoom extends OceanMonumentPiece {
  private mainDesign: number;
  constructor(dir: number, box: BB, randomValue: number) { super('omwr', dir, 1, box); this.mainDesign = randomValue & 1; }
  postProcess(c: PieceCtx) {
    if (this.mainDesign === 0) {
      for (let i = 0; i < 4; i++) {
        this.generateBox(c, 10 - i, 3 - i, 20 - i, 12 + i, 3 - i, 20, BASE_LIGHT, BASE_LIGHT, false);
      }
      this.generateBox(c, 7, 0, 6, 15, 0, 16, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 6, 0, 6, 6, 3, 20, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 16, 0, 6, 16, 3, 20, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 1, 7, 7, 1, 20, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 15, 1, 7, 15, 1, 20, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 7, 1, 6, 9, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 13, 1, 6, 15, 3, 6, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 8, 1, 7, 9, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 13, 1, 7, 14, 1, 7, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 9, 0, 5, 13, 0, 5, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 10, 0, 7, 12, 0, 7, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 8, 0, 10, 8, 0, 12, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 14, 0, 10, 14, 0, 12, BASE_BLACK, BASE_BLACK, false);
      for (let z = 18; z >= 7; z -= 3) {
        this.placeBlock(c, LAMP_BLOCK, 6, 3, z);
        this.placeBlock(c, LAMP_BLOCK, 16, 3, z);
      }
      this.placeBlock(c, LAMP_BLOCK, 10, 0, 10);
      this.placeBlock(c, LAMP_BLOCK, 12, 0, 10);
      this.placeBlock(c, LAMP_BLOCK, 10, 0, 12);
      this.placeBlock(c, LAMP_BLOCK, 12, 0, 12);
      this.placeBlock(c, LAMP_BLOCK, 8, 3, 6);
      this.placeBlock(c, LAMP_BLOCK, 14, 3, 6);
      this.placeBlock(c, BASE_LIGHT, 4, 2, 4);
      this.placeBlock(c, LAMP_BLOCK, 4, 1, 4);
      this.placeBlock(c, BASE_LIGHT, 4, 0, 4);
      this.placeBlock(c, BASE_LIGHT, 18, 2, 4);
      this.placeBlock(c, LAMP_BLOCK, 18, 1, 4);
      this.placeBlock(c, BASE_LIGHT, 18, 0, 4);
      this.placeBlock(c, BASE_LIGHT, 4, 2, 18);
      this.placeBlock(c, LAMP_BLOCK, 4, 1, 18);
      this.placeBlock(c, BASE_LIGHT, 4, 0, 18);
      this.placeBlock(c, BASE_LIGHT, 18, 2, 18);
      this.placeBlock(c, LAMP_BLOCK, 18, 1, 18);
      this.placeBlock(c, BASE_LIGHT, 18, 0, 18);
      this.placeBlock(c, BASE_LIGHT, 9, 7, 20);
      this.placeBlock(c, BASE_LIGHT, 13, 7, 20);
      this.generateBox(c, 6, 0, 21, 7, 4, 21, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 15, 0, 21, 16, 4, 21, BASE_LIGHT, BASE_LIGHT, false);
      this.spawnElder(c, 11, 2, 16);
    } else if (this.mainDesign === 1) {
      this.generateBox(c, 9, 3, 18, 13, 3, 20, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 9, 0, 18, 9, 2, 18, BASE_LIGHT, BASE_LIGHT, false);
      this.generateBox(c, 13, 0, 18, 13, 2, 18, BASE_LIGHT, BASE_LIGHT, false);
      let x = 9;
      let z = 20;
      let y = 5;
      for (let i = 0; i < 2; i++) {
        this.placeBlock(c, BASE_LIGHT, x, 6, 20);
        this.placeBlock(c, LAMP_BLOCK, x, 5, 20);
        this.placeBlock(c, BASE_LIGHT, x, 4, 20);
        x = 13;
      }
      this.generateBox(c, 7, 3, 7, 15, 3, 14, BASE_LIGHT, BASE_LIGHT, false);
      let var14 = 10;
      for (let i = 0; i < 2; i++) {
        this.generateBox(c, var14, 0, 10, var14, 6, 10, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, var14, 0, 12, var14, 6, 12, BASE_LIGHT, BASE_LIGHT, false);
        this.placeBlock(c, LAMP_BLOCK, var14, 0, 10);
        this.placeBlock(c, LAMP_BLOCK, var14, 0, 12);
        this.placeBlock(c, LAMP_BLOCK, var14, 4, 10);
        this.placeBlock(c, LAMP_BLOCK, var14, 4, 12);
        var14 = 12;
      }
      var14 = 8;
      for (let i = 0; i < 2; i++) {
        this.generateBox(c, var14, 0, 7, var14, 2, 7, BASE_LIGHT, BASE_LIGHT, false);
        this.generateBox(c, var14, 0, 14, var14, 2, 14, BASE_LIGHT, BASE_LIGHT, false);
        var14 = 14;
      }
      this.generateBox(c, 8, 3, 8, 8, 3, 13, BASE_BLACK, BASE_BLACK, false);
      this.generateBox(c, 14, 3, 8, 14, 3, 13, BASE_BLACK, BASE_BLACK, false);
      this.spawnElder(c, 11, 5, 13);
    }
  }
}

/** OceanMonumentStructure.createTopPiece: the building 29 blocks west and north of the chunk's corner, facing a random way */
export function monumentPieces(random: RandomSource, cx: number, cz: number): StructurePiece[] {
  return [new MonumentBuilding(random, (cx << 4) - 29, (cz << 4) - 29, randomHorizontal(random))];
}
