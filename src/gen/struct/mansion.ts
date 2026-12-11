// Woodland mansions (WoodlandMansionStructure, WoodlandMansionPieces): an eleven by eleven grid of cells laid out by random
// corridors from the entrance; rooms of one, two and four cells (some of them secret, one with the stairs up) on the first
// two floors and on a smaller third; the outer walls walked around the grid, the roofs, carpets and inner walls with their
// doors, all from the woodland_mansion templates. Chests and the evokers, vindicators and allays of the rooms come from the
// data markers, and the ground under the mansion is filled with cobblestone.
import type { RandomSource } from '../random';
import type { Template, BB } from './jigsaw';
import { StructurePiece, type PieceCtx, NORTH, SOUTH, WEST, EAST, HORIZONTAL, DX, DZ, OPPOSITE, CLOCKWISE, COUNTER_CLOCKWISE, FROM2D } from './piece';
import { TemplateStructurePiece } from './simple';
import { settings, ignoreProc, zeroPositionWithTransform } from './tplace';
import { shuffle } from '../feat/multiface';

/** Direction.UP: the door of a room that has none to a corridor (a secret room) */
const UP = 1, NONE = -1;
const CW90 = 1, R180 = 2, CCW90 = 3;
/** Rotation.rotate(Direction) */
const rotDir = (rot: number, d: number) => { for (let i = 0; i < (rot & 3); i++) d = CLOCKWISE[d]; return d; };
/** Rotation.getRotated */
const turn = (a: number, b: number) => (a + b) & 3;
/** BlockPos.relative(direction, steps) and above */
const rel = (p: number[], d: number, n: number) => [p[0] + DX[d] * n, p[1], p[2] + DZ[d] * n];
const above = (p: number[], n: number) => [p[0], p[1] + n, p[2]];
/** BlockPos.rotate */
function rotatePos(p: number[], rot: number): number[] {
  switch (rot & 3) {
    case CW90: return [-p[2], p[1], p[0]];
    case R180: return [-p[0], p[1], -p[2]];
    case CCW90: return [p[2], p[1], -p[0]];
    default: return p;
  }
}

export class WoodlandMansionPiece extends TemplateStructurePiece {
  constructor(template: Template, name: string, pos: number[], rot: number, mirror = 0) {
    super('woodland_mansion', 0, template, name, settings({ rot, mirror, ignoreEntities: true }), pos);
  }
  postProcess(c: PieceCtx) {
    // WoodlandMansionPiece.makeSettings: BlockIgnoreProcessor.STRUCTURE_BLOCK
    if (!this.ps.procs.length) this.ps.procs.push(ignoreProc(c.D, ['structure_block']));
    super.postProcess(c);
  }
  /** chests (turned the way the marker says) with the mansion's loot; the evokers, vindicators and allays of the rooms */
  handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number) {
    if (marker.startsWith('Chest')) {
      const rot = this.ps.rot, face: Record<string, number> = { ChestWest: WEST, ChestEast: EAST, ChestSouth: SOUTH, ChestNorth: NORTH };
      let st = this.st(c.D, 'chest');
      if (face[marker] !== undefined) st = st.setValue('facing', rotDir(rot, face[marker]));
      this.createChestAt(c, x, y, z, 'chests/woodland_mansion', st);
      return;
    }
    // (EntitySpawnReason.STRUCTURE; a group of allays counts by the level's own random)
    const kinds = marker === 'Mage' ? ['evoker'] : marker === 'Warrior' ? ['vindicator'] : marker === 'Group of Allays' ? Array(Math.floor(Math.random() * 3) + 1).fill('allay') : [];
    for (const k of kinds) {
      c.out.ents.push({ x: x + 0.5, y, z: z + 0.5, yaw: 0, nbt: { id: 'minecraft:' + k, PersistenceRequired: true } });
      c.D.L.set(x, y, z, 0);
    }
  }
}

/** WoodlandMansionPieces.SimpleGrid: values by cell, a value for what is outside */
class SimpleGrid {
  private grid: Int32Array;
  constructor(readonly width: number, readonly height: number, private outside: number) { this.grid = new Int32Array(width * height); }
  set(x: number, y: number, v: number) { if (x >= 0 && x < this.width && y >= 0 && y < this.height) this.grid[x * this.height + y] = v; }
  setBox(x0: number, y0: number, x1: number, y1: number, v: number) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, v); }
  get(x: number, y: number): number { return x >= 0 && x < this.width && y >= 0 && y < this.height ? this.grid[x * this.height + y] : this.outside; }
  setif(x: number, y: number, ifValue: number, v: number) { if (this.get(x, y) === ifValue) this.set(x, y, v); }
  edgesTo(x: number, y: number, v: number): boolean { return this.get(x - 1, y) === v || this.get(x + 1, y) === v || this.get(x, y + 1) === v || this.get(x, y - 1) === v; }
}
/** MansionGrid's cell values and room flags */
const CLEAR = 0, CORRIDOR = 1, ROOM = 2, START_ROOM = 3, BLOCKED = 5;
const ROOM_1x1 = 65536, ROOM_1x2 = 131072, ROOM_2x2 = 262144, ORIGIN = 1048576, DOOR = 2097152, STAIRS = 4194304, CORRIDOR_FLAG = 8388608, TYPE_MASK = 983040, ID_MASK = 65535;
const isHouse = (g: SimpleGrid, x: number, y: number) => { const v = g.get(x, y); return v === CORRIDOR || v === ROOM || v === START_ROOM || v === 4; };

/** WoodlandMansionPieces.MansionGrid: the layout of the three floors */
class MansionGrid {
  readonly baseGrid: SimpleGrid; readonly thirdFloorGrid: SimpleGrid; readonly floorRooms: SimpleGrid[];
  readonly entranceX = 7; readonly entranceY = 4;
  constructor(private random: RandomSource) {
    const ex = this.entranceX, ey = this.entranceY, g = (this.baseGrid = new SimpleGrid(11, 11, BLOCKED));
    g.setBox(ex, ey, ex + 1, ey + 1, START_ROOM);
    g.setBox(ex - 1, ey, ex - 1, ey + 1, ROOM);
    g.setBox(ex + 2, ey - 2, ex + 3, ey + 3, BLOCKED);
    g.setBox(ex + 1, ey - 2, ex + 1, ey - 1, CORRIDOR);
    g.setBox(ex + 1, ey + 2, ex + 1, ey + 3, CORRIDOR);
    g.set(ex - 1, ey - 1, CORRIDOR);
    g.set(ex - 1, ey + 2, CORRIDOR);
    g.setBox(0, 0, 11, 1, BLOCKED);
    g.setBox(0, 9, 11, 11, BLOCKED);
    this.recursiveCorridor(g, ex, ey - 2, WEST, 6);
    this.recursiveCorridor(g, ex, ey + 3, WEST, 6);
    this.recursiveCorridor(g, ex - 2, ey - 1, WEST, 3);
    this.recursiveCorridor(g, ex - 2, ey + 2, WEST, 3);
    while (this.cleanEdges(g));
    this.floorRooms = [new SimpleGrid(11, 11, BLOCKED), new SimpleGrid(11, 11, BLOCKED), new SimpleGrid(11, 11, BLOCKED)];
    this.identifyRooms(g, this.floorRooms[0]);
    this.identifyRooms(g, this.floorRooms[1]);
    this.floorRooms[0].setBox(ex + 1, ey, ex + 1, ey + 1, CORRIDOR_FLAG);
    this.floorRooms[1].setBox(ex + 1, ey, ex + 1, ey + 1, CORRIDOR_FLAG);
    this.thirdFloorGrid = new SimpleGrid(g.width, g.height, BLOCKED);
    this.setupThirdFloor();
    this.identifyRooms(this.thirdFloorGrid, this.floorRooms[2]);
  }
  isRoomId(x: number, y: number, floor: number, roomId: number): boolean { return (this.floorRooms[floor].get(x, y) & ID_MASK) === roomId; }
  /** the way to the other cell of a room of two (north, east, south, west) */
  get1x2RoomDirection(x: number, y: number, floor: number, roomId: number): number {
    for (const d of HORIZONTAL) if (this.isRoomId(x + DX[d], y + DZ[d], floor, roomId)) return d;
    return NONE;
  }
  private recursiveCorridor(grid: SimpleGrid, x: number, y: number, heading: number, depth: number) {
    if (depth <= 0) return;
    const r = this.random;
    grid.set(x, y, CORRIDOR);
    grid.setif(x + DX[heading], y + DZ[heading], CLEAR, CORRIDOR);
    for (let attempts = 0; attempts < 8; attempts++) {
      const next = FROM2D[r.nextIntB(4)];
      if (next !== OPPOSITE[heading] && (next !== EAST || !r.nextBoolean())) {
        const nx = x + DX[heading], ny = y + DZ[heading];
        if (grid.get(nx + DX[next], ny + DZ[next]) === CLEAR && grid.get(nx + DX[next] * 2, ny + DZ[next] * 2) === CLEAR) {
          this.recursiveCorridor(grid, x + DX[heading] + DX[next], y + DZ[heading] + DZ[next], next, depth - 1);
          break;
        }
      }
    }
    const cw = CLOCKWISE[heading], ccw = COUNTER_CLOCKWISE[heading];
    grid.setif(x + DX[cw], y + DZ[cw], CLEAR, ROOM);
    grid.setif(x + DX[ccw], y + DZ[ccw], CLEAR, ROOM);
    grid.setif(x + DX[heading] + DX[cw], y + DZ[heading] + DZ[cw], CLEAR, ROOM);
    grid.setif(x + DX[heading] + DX[ccw], y + DZ[heading] + DZ[ccw], CLEAR, ROOM);
    grid.setif(x + DX[heading] * 2, y + DZ[heading] * 2, CLEAR, ROOM);
    grid.setif(x + DX[cw] * 2, y + DZ[cw] * 2, CLEAR, ROOM);
    grid.setif(x + DX[ccw] * 2, y + DZ[ccw] * 2, CLEAR, ROOM);
  }
  /** clear cells with three sides of house, or two and no more than one diagonal, become rooms */
  private cleanEdges(grid: SimpleGrid): boolean {
    let touched = false;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      if (grid.get(x, y) !== CLEAR) continue;
      const direct = +isHouse(grid, x + 1, y) + +isHouse(grid, x - 1, y) + +isHouse(grid, x, y + 1) + +isHouse(grid, x, y - 1);
      if (direct >= 3) { grid.set(x, y, ROOM); touched = true; }
      else if (direct === 2) {
        const diag = +isHouse(grid, x + 1, y + 1) + +isHouse(grid, x - 1, y + 1) + +isHouse(grid, x + 1, y - 1) + +isHouse(grid, x - 1, y - 1);
        if (diag <= 1) { grid.set(x, y, ROOM); touched = true; }
      }
    }
    return touched;
  }
  /** a room of two on the second floor with a door gets the stairs, and the third floor grows by a corridor from its far end */
  private setupThirdFloor() {
    const r = this.random, potential: number[][] = [], floor = this.floorRooms[1], third = this.thirdFloorGrid;
    for (let y = 0; y < third.height; y++) for (let x = 0; x < third.width; x++) {
      const d = floor.get(x, y);
      if ((d & TYPE_MASK) === ROOM_1x2 && (d & DOOR) === DOOR) potential.push([x, y]);
    }
    if (!potential.length) { third.setBox(0, 0, third.width, third.height, BLOCKED); return; }
    const [rx, ry] = potential[r.nextIntB(potential.length)], d = floor.get(rx, ry);
    floor.set(rx, ry, d | STAIRS);
    const dir = this.get1x2RoomDirection(rx, ry, 1, d & ID_MASK), endX = rx + DX[dir], endY = ry + DZ[dir];
    for (let y = 0; y < third.height; y++) for (let x = 0; x < third.width; x++) {
      if (!isHouse(this.baseGrid, x, y)) third.set(x, y, BLOCKED);
      else if (x === rx && y === ry) third.set(x, y, START_ROOM);
      else if (x === endX && y === endY) { third.set(x, y, START_ROOM); this.floorRooms[2].set(x, y, CORRIDOR_FLAG); }
    }
    const corridors: number[] = [];
    for (const h of HORIZONTAL) if (third.get(endX + DX[h], endY + DZ[h]) === CLEAR) corridors.push(h);
    if (!corridors.length) { third.setBox(0, 0, third.width, third.height, BLOCKED); floor.set(rx, ry, d); return; }
    const cd = corridors[r.nextIntB(corridors.length)];
    this.recursiveCorridor(third, endX + DX[cd], endY + DZ[cd], cd, 4);
    while (this.cleanEdges(third));
  }
  /** the room cells, in a shuffled order, become rooms of four, two or one cells, each with a door to a corridor where it can */
  private identifyRooms(from: SimpleGrid, rooms: SimpleGrid) {
    const r = this.random, cells: number[][] = [];
    for (let y = 0; y < from.height; y++) for (let x = 0; x < from.width; x++) if (from.get(x, y) === ROOM) cells.push([x, y]);
    shuffle(cells, r);
    let roomId = 10;
    for (const [x, y] of cells) {
      if (rooms.get(x, y) !== CLEAR) continue;
      let x0 = x, x1 = x, y0 = y, y1 = y, type = ROOM_1x1;
      const free = (dx: number, dy: number) => rooms.get(x + dx, y + dy) === CLEAR && from.get(x + dx, y + dy) === ROOM;
      if (rooms.get(x + 1, y) === CLEAR && rooms.get(x, y + 1) === CLEAR && rooms.get(x + 1, y + 1) === CLEAR && from.get(x + 1, y) === ROOM && from.get(x, y + 1) === ROOM && from.get(x + 1, y + 1) === ROOM) { x1++; y1++; type = ROOM_2x2; }
      else if (rooms.get(x - 1, y) === CLEAR && rooms.get(x, y + 1) === CLEAR && rooms.get(x - 1, y + 1) === CLEAR && from.get(x - 1, y) === ROOM && from.get(x, y + 1) === ROOM && from.get(x - 1, y + 1) === ROOM) { x0--; y1++; type = ROOM_2x2; }
      else if (rooms.get(x - 1, y) === CLEAR && rooms.get(x, y - 1) === CLEAR && rooms.get(x - 1, y - 1) === CLEAR && from.get(x - 1, y) === ROOM && from.get(x, y - 1) === ROOM && from.get(x - 1, y - 1) === ROOM) { x0--; y0--; type = ROOM_2x2; }
      else if (free(1, 0)) { x1++; type = ROOM_1x2; }
      else if (free(0, 1)) { y1++; type = ROOM_1x2; }
      else if (free(-1, 0)) { x0--; type = ROOM_1x2; }
      else if (free(0, -1)) { y0--; type = ROOM_1x2; }
      let doorX = r.nextBoolean() ? x0 : x1, doorY = r.nextBoolean() ? y0 : y1, doorFlag = DOOR;
      if (!from.edgesTo(doorX, doorY, CORRIDOR)) {
        doorX = doorX === x0 ? x1 : x0; doorY = doorY === y0 ? y1 : y0;
        if (!from.edgesTo(doorX, doorY, CORRIDOR)) {
          doorY = doorY === y0 ? y1 : y0;
          if (!from.edgesTo(doorX, doorY, CORRIDOR)) {
            doorX = doorX === x0 ? x1 : x0; doorY = doorY === y0 ? y1 : y0;
            if (!from.edgesTo(doorX, doorY, CORRIDOR)) { doorFlag = 0; doorX = x0; doorY = y0; }
          }
        }
      }
      for (let ry = y0; ry <= y1; ry++) for (let rx = x0; rx <= x1; rx++) rooms.set(rx, ry, rx === doorX && ry === doorY ? ORIGIN | doorFlag | type | roomId : type | roomId);
      roomId++;
    }
  }
}

/** the rooms of a floor (FirstFloorRoomCollection, SecondFloorRoomCollection; the third floor has the second's) */
interface Rooms { r1x1(r: RandomSource): string; r1x1Secret(r: RandomSource): string; side(r: RandomSource, stairs: boolean): string; front(r: RandomSource, stairs: boolean): string; r1x2Secret(r: RandomSource): string; r2x2(r: RandomSource): string; r2x2Secret(): string }
const FIRST: Rooms = {
  r1x1: (r) => '1x1_a' + (r.nextIntB(5) + 1), r1x1Secret: (r) => '1x1_as' + (r.nextIntB(4) + 1),
  side: (r) => '1x2_a' + (r.nextIntB(9) + 1), front: (r) => '1x2_b' + (r.nextIntB(5) + 1), r1x2Secret: (r) => '1x2_s' + (r.nextIntB(2) + 1),
  r2x2: (r) => '2x2_a' + (r.nextIntB(4) + 1), r2x2Secret: () => '2x2_s1',
};
const SECOND: Rooms = {
  r1x1: (r) => '1x1_b' + (r.nextIntB(5) + 1), r1x1Secret: (r) => '1x1_as' + (r.nextIntB(4) + 1),
  side: (r, stairs) => (stairs ? '1x2_c_stairs' : '1x2_c' + (r.nextIntB(4) + 1)), front: (r, stairs) => (stairs ? '1x2_d_stairs' : '1x2_d' + (r.nextIntB(5) + 1)),
  r1x2Secret: (r) => '1x2_se' + (r.nextIntB(1) + 1), r2x2: (r) => '2x2_b' + (r.nextIntB(5) + 1), r2x2Secret: () => '2x2_s1',
};
interface Placement { rotation: number; position: number[]; wallType: string }

/** WoodlandMansionPieces.MansionPiecePlacer */
class MansionPiecePlacer {
  private startX = 0; private startY = 0;
  constructor(private t: (name: string) => Template, private random: RandomSource) {}
  private piece(name: string, pos: number[], rot: number, mirror = 0): WoodlandMansionPiece { return new WoodlandMansionPiece(this.t('woodland_mansion/' + name), name, pos, rot, mirror); }
  createMansion(origin: number[], rotation: number, pieces: StructurePiece[], mansion: MansionGrid) {
    const data: Placement = { position: origin, rotation, wallType: 'wall_flat' };
    this.entrance(pieces, data);
    const second: Placement = { position: above(data.position, 8), rotation: data.rotation, wallType: 'wall_window' };
    const base = mansion.baseGrid, third = mansion.thirdFloorGrid;
    this.startX = mansion.entranceX + 1; this.startY = mansion.entranceY + 1;
    const endX = mansion.entranceX + 1, endY = mansion.entranceY;
    this.traverseOuterWalls(pieces, data, base, SOUTH, this.startX, this.startY, endX, endY);
    this.traverseOuterWalls(pieces, second, base, SOUTH, this.startX, this.startY, endX, endY);
    const thirdData: Placement = { position: above(data.position, 19), rotation: data.rotation, wallType: 'wall_window' };
    let done = false;
    for (let y = 0; y < third.height && !done; y++) for (let x = third.width - 1; x >= 0 && !done; x--) {
      if (!isHouse(third, x, y)) continue;
      thirdData.position = rel(thirdData.position, rotDir(rotation, SOUTH), 8 + (y - this.startY) * 8);
      thirdData.position = rel(thirdData.position, rotDir(rotation, EAST), (x - this.startX) * 8);
      this.traverseWallPiece(pieces, thirdData);
      this.traverseOuterWalls(pieces, thirdData, third, SOUTH, x, y, x, y);
      done = true;
    }
    this.createRoof(pieces, above(origin, 16), rotation, base, third);
    this.createRoof(pieces, above(origin, 27), rotation, third, null);
    const collections = [FIRST, SECOND, SECOND], S = rotDir(rotation, SOUTH), E = rotDir(rotation, EAST), W = rotDir(rotation, WEST), N = rotDir(rotation, NORTH);
    for (let floor = 0; floor < 3; floor++) {
      const floorOrigin = above(origin, 8 * floor + (floor === 2 ? 3 : 0)), rooms = mansion.floorRooms[floor], grid = floor === 2 ? third : base;
      const southPiece = floor === 0 ? 'carpet_south_1' : 'carpet_south_2', westPiece = floor === 0 ? 'carpet_west_1' : 'carpet_west_2';
      for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
        if (grid.get(x, y) !== CORRIDOR) continue;
        let pos = rel(floorOrigin, S, 8 + (y - this.startY) * 8); pos = rel(pos, E, (x - this.startX) * 8);
        pieces.push(this.piece('corridor_floor', pos, rotation));
        if (grid.get(x, y - 1) === CORRIDOR || (rooms.get(x, y - 1) & CORRIDOR_FLAG) === CORRIDOR_FLAG) pieces.push(this.piece('carpet_north', above(rel(pos, E, 1), 1), rotation));
        if (grid.get(x + 1, y) === CORRIDOR || (rooms.get(x + 1, y) & CORRIDOR_FLAG) === CORRIDOR_FLAG) pieces.push(this.piece('carpet_east', above(rel(rel(pos, S, 1), E, 5), 1), rotation));
        if (grid.get(x, y + 1) === CORRIDOR || (rooms.get(x, y + 1) & CORRIDOR_FLAG) === CORRIDOR_FLAG) pieces.push(this.piece(southPiece, rel(rel(pos, S, 5), W, 1), rotation));
        if (grid.get(x - 1, y) === CORRIDOR || (rooms.get(x - 1, y) & CORRIDOR_FLAG) === CORRIDOR_FLAG) pieces.push(this.piece(westPiece, rel(rel(pos, W, 1), N, 1), rotation));
      }
      const wallPiece = floor === 0 ? 'indoors_wall_1' : 'indoors_wall_2', doorPiece = floor === 0 ? 'indoors_door_1' : 'indoors_door_2', doorDirs: number[] = [];
      for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
        let thirdStart = floor === 2 && grid.get(x, y) === START_ROOM;
        if (grid.get(x, y) !== ROOM && !thirdStart) continue;
        const roomData = rooms.get(x, y), roomType = roomData & TYPE_MASK, roomId = roomData & ID_MASK;
        thirdStart = thirdStart && (roomData & CORRIDOR_FLAG) === CORRIDOR_FLAG;
        doorDirs.length = 0;
        if ((roomData & DOOR) === DOOR) for (const d of HORIZONTAL) if (grid.get(x + DX[d], y + DZ[d]) === CORRIDOR) doorDirs.push(d);
        let doorDir = NONE;
        if (doorDirs.length) doorDir = doorDirs[this.random.nextIntB(doorDirs.length)];
        else if ((roomData & ORIGIN) === ORIGIN) doorDir = UP;
        let roomPos = rel(floorOrigin, S, 8 + (y - this.startY) * 8); roomPos = rel(roomPos, E, -1 + (x - this.startX) * 8);
        if (isHouse(grid, x - 1, y) && !mansion.isRoomId(x - 1, y, floor, roomId)) pieces.push(this.piece(doorDir === WEST ? doorPiece : wallPiece, roomPos, rotation));
        if (grid.get(x + 1, y) === CORRIDOR && !thirdStart) pieces.push(this.piece(doorDir === EAST ? doorPiece : wallPiece, rel(roomPos, E, 8), rotation));
        if (isHouse(grid, x, y + 1) && !mansion.isRoomId(x, y + 1, floor, roomId)) pieces.push(this.piece(doorDir === SOUTH ? doorPiece : wallPiece, rel(rel(roomPos, S, 7), E, 7), turn(rotation, CW90)));
        if (grid.get(x, y - 1) === CORRIDOR && !thirdStart) pieces.push(this.piece(doorDir === NORTH ? doorPiece : wallPiece, rel(rel(roomPos, N, 1), E, 7), turn(rotation, CW90)));
        if (roomType === ROOM_1x1) this.addRoom1x1(pieces, roomPos, rotation, doorDir, collections[floor]);
        else if (roomType === ROOM_1x2 && doorDir !== NONE) {
          const roomDir = mansion.get1x2RoomDirection(x, y, floor, roomId);
          this.addRoom1x2(pieces, roomPos, rotation, roomDir, doorDir, collections[floor], (roomData & STAIRS) === STAIRS);
        } else if (roomType === ROOM_2x2 && doorDir !== NONE && doorDir !== UP) {
          let roomDir = CLOCKWISE[doorDir];
          if (!mansion.isRoomId(x + DX[roomDir], y + DZ[roomDir], floor, roomId)) roomDir = OPPOSITE[roomDir];
          this.addRoom2x2(pieces, roomPos, rotation, roomDir, doorDir, collections[floor]);
        } else if (roomType === ROOM_2x2 && doorDir === UP) pieces.push(this.piece(collections[floor].r2x2Secret(), rel(roomPos, E, 1), rotation, 0));
      }
    }
  }
  /** around the grid clockwise from a start cell: a wall for every side, corners turning outwards, inner corners turning back */
  private traverseOuterWalls(pieces: StructurePiece[], data: Placement, grid: SimpleGrid, dir: number, startX: number, startY: number, endX: number, endY: number) {
    let gx = startX, gy = startY;
    const startDir = dir;
    do {
      if (!isHouse(grid, gx + DX[dir], gy + DZ[dir])) {
        this.traverseTurn(pieces, data);
        dir = CLOCKWISE[dir];
        if (gx !== endX || gy !== endY || startDir !== dir) this.traverseWallPiece(pieces, data);
      } else if (isHouse(grid, gx + DX[dir] + DX[COUNTER_CLOCKWISE[dir]], gy + DZ[dir] + DZ[COUNTER_CLOCKWISE[dir]])) {
        this.traverseInnerTurn(data);
        gx += DX[dir]; gy += DZ[dir];
        dir = COUNTER_CLOCKWISE[dir];
      } else {
        gx += DX[dir]; gy += DZ[dir];
        if (gx !== endX || gy !== endY || startDir !== dir) this.traverseWallPiece(pieces, data);
      }
    } while (gx !== endX || gy !== endY || startDir !== dir);
  }
  private createRoof(pieces: StructurePiece[], roofOrigin: number[], rotation: number, grid: SimpleGrid, aboveGrid: SimpleGrid | null) {
    const S = rotDir(rotation, SOUTH), E = rotDir(rotation, EAST), W = rotDir(rotation, WEST), N = rotDir(rotation, NORTH);
    const at = (x: number, y: number) => rel(rel(roofOrigin, S, 8 + (y - this.startY) * 8), E, (x - this.startX) * 8);
    const h = (x: number, y: number) => isHouse(grid, x, y);
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      const p = at(x, y), isAbove = !!aboveGrid && isHouse(aboveGrid, x, y);
      if (!h(x, y) || isAbove) continue;
      pieces.push(this.piece('roof', above(p, 3), rotation));
      if (!h(x + 1, y)) pieces.push(this.piece('roof_front', rel(p, E, 6), rotation));
      if (!h(x - 1, y)) pieces.push(this.piece('roof_front', rel(rel(p, E, 0), S, 7), turn(rotation, R180)));
      if (!h(x, y - 1)) pieces.push(this.piece('roof_front', rel(p, W, 1), turn(rotation, CCW90)));
      if (!h(x, y + 1)) pieces.push(this.piece('roof_front', rel(rel(p, E, 6), S, 6), turn(rotation, CW90)));
    }
    if (aboveGrid) {
      for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
        const p = at(x, y);
        if (!h(x, y) || !isHouse(aboveGrid, x, y)) continue;
        if (!h(x + 1, y)) pieces.push(this.piece('small_wall', rel(p, E, 7), rotation));
        if (!h(x - 1, y)) pieces.push(this.piece('small_wall', rel(rel(p, W, 1), S, 6), turn(rotation, R180)));
        if (!h(x, y - 1)) pieces.push(this.piece('small_wall', rel(rel(p, W, 0), N, 1), turn(rotation, CCW90)));
        if (!h(x, y + 1)) pieces.push(this.piece('small_wall', rel(rel(p, E, 6), S, 7), turn(rotation, CW90)));
        if (!h(x + 1, y)) {
          if (!h(x, y - 1)) pieces.push(this.piece('small_wall_corner', rel(rel(p, E, 7), N, 2), rotation));
          if (!h(x, y + 1)) pieces.push(this.piece('small_wall_corner', rel(rel(p, E, 8), S, 7), turn(rotation, CW90)));
        }
        if (!h(x - 1, y)) {
          if (!h(x, y - 1)) pieces.push(this.piece('small_wall_corner', rel(rel(p, W, 2), N, 1), turn(rotation, CCW90)));
          if (!h(x, y + 1)) pieces.push(this.piece('small_wall_corner', rel(rel(p, W, 1), S, 8), turn(rotation, R180)));
        }
      }
    }
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      const p = at(x, y), isAbove = !!aboveGrid && isHouse(aboveGrid, x, y);
      if (!h(x, y) || isAbove) continue;
      if (!h(x + 1, y)) {
        const p2 = rel(p, E, 6);
        if (!h(x, y + 1)) pieces.push(this.piece('roof_corner', rel(p2, S, 6), rotation));
        else if (h(x + 1, y + 1)) pieces.push(this.piece('roof_inner_corner', rel(p2, S, 5), rotation));
        if (!h(x, y - 1)) pieces.push(this.piece('roof_corner', p2, turn(rotation, CCW90)));
        else if (h(x + 1, y - 1)) pieces.push(this.piece('roof_inner_corner', rel(rel(p, E, 9), N, 2), turn(rotation, CW90)));
      }
      if (!h(x - 1, y)) {
        const p2 = rel(rel(p, E, 0), S, 0);
        if (!h(x, y + 1)) pieces.push(this.piece('roof_corner', rel(p2, S, 6), turn(rotation, CW90)));
        else if (h(x - 1, y + 1)) pieces.push(this.piece('roof_inner_corner', rel(rel(p2, S, 8), W, 3), turn(rotation, CCW90)));
        if (!h(x, y - 1)) pieces.push(this.piece('roof_corner', p2, turn(rotation, R180)));
        else if (h(x - 1, y - 1)) pieces.push(this.piece('roof_inner_corner', rel(p2, S, 1), turn(rotation, R180)));
      }
    }
  }
  private entrance(pieces: StructurePiece[], data: Placement) {
    pieces.push(this.piece('entrance', rel(data.position, rotDir(data.rotation, WEST), 9), data.rotation));
    data.position = rel(data.position, rotDir(data.rotation, SOUTH), 16);
  }
  private traverseWallPiece(pieces: StructurePiece[], data: Placement) {
    pieces.push(this.piece(data.wallType, rel(data.position, rotDir(data.rotation, EAST), 7), data.rotation));
    data.position = rel(data.position, rotDir(data.rotation, SOUTH), 8);
  }
  private traverseTurn(pieces: StructurePiece[], data: Placement) {
    data.position = rel(data.position, rotDir(data.rotation, SOUTH), -1);
    pieces.push(this.piece('wall_corner', data.position, data.rotation));
    data.position = rel(data.position, rotDir(data.rotation, SOUTH), -7);
    data.position = rel(data.position, rotDir(data.rotation, WEST), -6);
    data.rotation = turn(data.rotation, CW90);
  }
  private traverseInnerTurn(data: Placement) {
    data.position = rel(data.position, rotDir(data.rotation, SOUTH), 6);
    data.position = rel(data.position, rotDir(data.rotation, EAST), 8);
    data.rotation = turn(data.rotation, CCW90);
  }
  private addRoom1x1(pieces: StructurePiece[], roomPos: number[], rotation: number, doorDir: number, rooms: Rooms) {
    let pieceRot = 0, name = rooms.r1x1(this.random);
    if (doorDir !== EAST) {
      if (doorDir === NORTH) pieceRot = turn(pieceRot, CCW90);
      else if (doorDir === WEST) pieceRot = turn(pieceRot, R180);
      else if (doorDir === SOUTH) pieceRot = turn(pieceRot, CW90);
      else name = rooms.r1x1Secret(this.random);
    }
    let o = zeroPositionWithTransform([1, 0, 0], 0, pieceRot, 7, 7);
    pieceRot = turn(pieceRot, rotation);
    o = rotatePos(o, rotation);
    pieces.push(this.piece(name, [roomPos[0] + o[0], roomPos[1], roomPos[2] + o[2]], pieceRot));
  }
  private addRoom1x2(pieces: StructurePiece[], roomPos: number[], rotation: number, roomDir: number, doorDir: number, rooms: Rooms, stairs: boolean) {
    const r = this.random, S = rotDir(rotation, SOUTH), E = rotDir(rotation, EAST), W = rotDir(rotation, WEST), N = rotDir(rotation, NORTH);
    const add = (name: string, pos: number[], rot: number, mirror = 0) => pieces.push(this.piece(name, pos, rot, mirror));
    if (doorDir === EAST && roomDir === SOUTH) add(rooms.side(r, stairs), rel(roomPos, E, 1), rotation);
    else if (doorDir === EAST && roomDir === NORTH) add(rooms.side(r, stairs), rel(rel(roomPos, E, 1), S, 6), rotation, 1);
    else if (doorDir === WEST && roomDir === NORTH) add(rooms.side(r, stairs), rel(rel(roomPos, E, 7), S, 6), turn(rotation, R180));
    else if (doorDir === WEST && roomDir === SOUTH) add(rooms.side(r, stairs), rel(roomPos, E, 7), rotation, 2);
    else if (doorDir === SOUTH && roomDir === EAST) add(rooms.side(r, stairs), rel(roomPos, E, 1), turn(rotation, CW90), 1);
    else if (doorDir === SOUTH && roomDir === WEST) add(rooms.side(r, stairs), rel(roomPos, E, 7), turn(rotation, CW90));
    else if (doorDir === NORTH && roomDir === WEST) add(rooms.side(r, stairs), rel(rel(roomPos, E, 7), S, 6), turn(rotation, CW90), 2);
    else if (doorDir === NORTH && roomDir === EAST) add(rooms.side(r, stairs), rel(rel(roomPos, E, 1), S, 6), turn(rotation, CCW90));
    else if (doorDir === SOUTH && roomDir === NORTH) add(rooms.front(r, stairs), rel(rel(roomPos, E, 1), N, 8), rotation);
    else if (doorDir === NORTH && roomDir === SOUTH) add(rooms.front(r, stairs), rel(rel(roomPos, E, 7), S, 14), turn(rotation, R180));
    else if (doorDir === WEST && roomDir === EAST) add(rooms.front(r, stairs), rel(roomPos, E, 15), turn(rotation, CW90));
    else if (doorDir === EAST && roomDir === WEST) add(rooms.front(r, stairs), rel(rel(roomPos, W, 7), S, 6), turn(rotation, CCW90));
    else if (doorDir === UP && roomDir === EAST) add(rooms.r1x2Secret(r), rel(roomPos, E, 15), turn(rotation, CW90));
    else if (doorDir === UP && roomDir === SOUTH) add(rooms.r1x2Secret(r), rel(rel(roomPos, E, 1), N, 0), rotation);
  }
  private addRoom2x2(pieces: StructurePiece[], roomPos: number[], rotation: number, roomDir: number, doorDir: number, rooms: Rooms) {
    let east = 0, south = 0, rot = rotation, mirror = 0;
    if (doorDir === EAST && roomDir === SOUTH) east = -7;
    else if (doorDir === EAST && roomDir === NORTH) { east = -7; south = 6; mirror = 1; }
    else if (doorDir === NORTH && roomDir === EAST) { east = 1; south = 14; rot = turn(rotation, CCW90); }
    else if (doorDir === NORTH && roomDir === WEST) { east = 7; south = 14; rot = turn(rotation, CCW90); mirror = 1; }
    else if (doorDir === SOUTH && roomDir === WEST) { east = 7; south = -8; rot = turn(rotation, CW90); }
    else if (doorDir === SOUTH && roomDir === EAST) { east = 1; south = -8; rot = turn(rotation, CW90); mirror = 1; }
    else if (doorDir === WEST && roomDir === NORTH) { east = 15; south = 6; rot = turn(rotation, R180); }
    else if (doorDir === WEST && roomDir === SOUTH) { east = 15; mirror = 2; }
    const pos = rel(rel(roomPos, rotDir(rotation, EAST), east), rotDir(rotation, SOUTH), south);
    pieces.push(this.piece(rooms.r2x2(this.random), pos, rot, mirror));
  }
}

/** WoodlandMansionPieces.generateMansion: the layout, then its pieces */
export function mansionPieces(template: (n: string) => Template | null, origin: number[], rotation: number, random: RandomSource): StructurePiece[] {
  const pieces: StructurePiece[] = [], grid = new MansionGrid(random);
  new MansionPiecePlacer((n) => template('minecraft:' + n)!, random).createMansion(origin, rotation, pieces, grid);
  return pieces;
}
/**
 * WoodlandMansionStructure.afterPlace: under every column of the chunk where the mansion stands on its lowest level, air and
 * liquid are filled with cobblestone down to the ground
 */
export function mansionAfterPlace(c: PieceCtx, box: BB, pieces: StructurePiece[]) {
  const L = c.D.L, cobble = c.D.blocks.parse('cobblestone'), y0 = box.y0, minY = c.box.y0 - 1;
  for (let x = c.box.x0; x <= c.box.x1; x++) for (let z = c.box.z0; z <= c.box.z1; z++) {
    if (L.isEmpty(x, y0, z) || !box.inside(x, y0, z) || !pieces.some((p) => p.box.inside(x, y0, z))) continue;
    for (let y = y0 - 1; y > minY; y--) {
      const s = L.get(x, y, z);
      if (!L.isAir(s) && !L.liquid(s)) break;
      L.set(x, y, z, cobble);
    }
  }
}
