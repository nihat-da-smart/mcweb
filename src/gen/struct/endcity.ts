// End cities (EndCityStructure, EndCityPieces): a house tower, then towers, bridges, fat towers and now and then a ship,
// grown from the end_city templates and kept where they do not run into another branch.
import type { RandomSource } from '../random';
import type { Template } from './jigsaw';
import { StructurePiece, type PieceCtx } from './piece';
import { TemplateStructurePiece } from './simple';
import { settings, ignoreProc, transformPos } from './tplace';

/** the containers whose loot table a data marker may set (RandomizableContainer) */
const CONTAINERS = /^(chest|trapped_chest|barrel|dispenser|dropper|hopper|decorated_pot|crafter|(\w+_)?shulker_box)$/;
/** Direction.SOUTH turned by a rotation, as a 2D data value (south 0, west 1, north 2, east 3) */
const southTurned = (rot: number) => (rot & 3);

export class EndCityPiece extends TemplateStructurePiece {
  constructor(template: Template, name: string, pos: number[], rot: number, readonly overwrite: boolean) {
    super('end_city', 0, template, name, settings({ rot, ignoreEntities: true }), pos);
  }
  /** EndCityPiece.makeSettings: structure blocks left out, and air too unless the piece overwrites */
  postProcess(c: PieceCtx) {
    if (!this.ps.procs.length) this.ps.procs.push(ignoreProc(c.D, this.overwrite ? ['structure_block'] : ['structure_block', 'air']));
    super.postProcess(c);
  }
  /** chests get their loot, sentries are shulkers, and the ship's elytra hangs in an item frame */
  handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number) {
    if (marker.startsWith('Chest')) {
      if (!c.box.inside(x, y - 1, z)) return;
      const b = c.D.blocks, n = b.names[b.stateBlock[c.D.L.get(x, y - 1, z)]];
      if (CONTAINERS.test(n)) c.out.bes.push({ x, y: y - 1, z, nbt: { LootTable: 'minecraft:chests/end_city_treasure', LootTableSeed: String(c.random.nextLong()) } });
    } else if (c.box.inside(x, y, z)) {
      if (marker.startsWith('Sentry')) c.out.ents.push({ x: x + 0.5, y, z: z + 0.5, yaw: 0, nbt: { id: 'minecraft:shulker' } });
      else if (marker.startsWith('Elytra')) c.out.ents.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, yaw: 0, nbt: { id: 'minecraft:item_frame', TileX: x, TileY: y, TileZ: z, Facing2D: southTurned(this.ps.rot), Item: { id: 'minecraft:elytra', count: 1 } } });
    }
  }
}

type Tpl = (name: string) => Template;
interface SectionGenerator { init(): void; generate(t: Tpl, genDepth: number, parent: EndCityPiece, offset: number[] | null, pieces: StructurePiece[], random: RandomSource): boolean }

/** EndCityPieces.addPiece: the child starts where the parent is, moved by the offset turned with the parent */
function addPiece(t: Tpl, parent: EndCityPiece, offset: number[], name: string, rot: number, overwrite: boolean): EndCityPiece {
  const child = new EndCityPiece(t('end_city/' + name), name, parent.pos, rot, overwrite);
  const o = transformPos(offset[0], offset[1], offset[2], 0, parent.ps.rot, [0, 0, 0]);
  child.move(o[0], o[1], o[2]);
  return child;
}
const addHelper = (pieces: StructurePiece[], p: EndCityPiece) => { pieces.push(p); return p; };
/** Rotation.getRotated */
const turned = (a: number, b: number) => (a + b) & 3;

/** EndCityPieces.recursiveChildren: a branch is kept when none of its pieces runs into a piece of another branch */
function recursiveChildren(t: Tpl, gen: SectionGenerator, genDepth: number, parent: EndCityPiece, offset: number[] | null, pieces: StructurePiece[], random: RandomSource): boolean {
  if (genDepth > 8) return false;
  const children: StructurePiece[] = [];
  if (gen.generate(t, genDepth, parent, offset, children, random)) {
    let collision = false;
    const tag = random.nextInt();
    for (const child of children) {
      child.genDepth = tag;
      const hit = pieces.find((p) => p.box.intersects(child.box));
      if (hit && hit.genDepth !== parent.genDepth) { collision = true; break; }
    }
    if (!collision) { pieces.push(...children); return true; }
  }
  return false;
}

const HOUSE_TOWER: SectionGenerator = {
  init() {},
  generate(t, genDepth, parent, _offset, pieces, random) {
    if (genDepth > 8) return false;
    const rot = parent.ps.rot;
    let last = addHelper(pieces, addPiece(t, parent, _offset!, 'base_floor', rot, true));
    const floors = random.nextIntB(3);
    if (floors === 0) last = addHelper(pieces, addPiece(t, last, [-1, 4, -1], 'base_roof', rot, true));
    else if (floors === 1) {
      last = addHelper(pieces, addPiece(t, last, [-1, 0, -1], 'second_floor_2', rot, false));
      last = addHelper(pieces, addPiece(t, last, [-1, 8, -1], 'second_roof', rot, false));
      recursiveChildren(t, TOWER, genDepth + 1, last, null, pieces, random);
    } else if (floors === 2) {
      last = addHelper(pieces, addPiece(t, last, [-1, 0, -1], 'second_floor_2', rot, false));
      last = addHelper(pieces, addPiece(t, last, [-1, 4, -1], 'third_floor_2', rot, false));
      last = addHelper(pieces, addPiece(t, last, [-1, 8, -1], 'third_roof', rot, true));
      recursiveChildren(t, TOWER, genDepth + 1, last, null, pieces, random);
    }
    return true;
  },
};
/** Rotation.NONE, CLOCKWISE_90, COUNTERCLOCKWISE_90, CLOCKWISE_180 with the bridge offsets */
const TOWER_BRIDGES: [number, number[]][] = [[0, [1, -1, 0]], [1, [6, -1, 1]], [3, [0, -1, 5]], [2, [5, -1, 6]]];
const TOWER: SectionGenerator = {
  init() {},
  generate(t, genDepth, parent, _offset, pieces, random) {
    const rot = parent.ps.rot;
    let last = parent;
    last = addHelper(pieces, addPiece(t, last, [3 + random.nextIntB(2), -3, 3 + random.nextIntB(2)], 'tower_base', rot, true));
    last = addHelper(pieces, addPiece(t, last, [0, 7, 0], 'tower_piece', rot, true));
    let bridge: EndCityPiece | null = random.nextIntB(3) === 0 ? last : null;
    const height = 1 + random.nextIntB(3);
    for (let i = 0; i < height; i++) {
      last = addHelper(pieces, addPiece(t, last, [0, 4, 0], 'tower_piece', rot, true));
      if (i < height - 1 && random.nextBoolean()) bridge = last;
    }
    if (bridge) {
      for (const [r, off] of TOWER_BRIDGES) {
        if (!random.nextBoolean()) continue;
        const start = addHelper(pieces, addPiece(t, bridge, off, 'bridge_end', turned(rot, r), true));
        recursiveChildren(t, TOWER_BRIDGE, genDepth + 1, start, null, pieces, random);
      }
      last = addHelper(pieces, addPiece(t, last, [-1, 4, -1], 'tower_top', rot, true));
    } else {
      if (genDepth !== 7) return recursiveChildren(t, FAT_TOWER, genDepth + 1, last, null, pieces, random);
      last = addHelper(pieces, addPiece(t, last, [-1, 4, -1], 'tower_top', rot, true));
    }
    return true;
  },
};
let shipCreated = false;
const TOWER_BRIDGE: SectionGenerator = {
  init() { shipCreated = false; },
  generate(t, genDepth, parent, _offset, pieces, random) {
    const rot = parent.ps.rot, length = random.nextIntB(4) + 1;
    let last = addHelper(pieces, addPiece(t, parent, [0, 0, -4], 'bridge_piece', rot, true));
    last.genDepth = -1;
    let nextY = 0;
    for (let i = 0; i < length; i++) {
      if (random.nextBoolean()) { last = addHelper(pieces, addPiece(t, last, [0, nextY, -4], 'bridge_piece', rot, true)); nextY = 0; }
      else {
        if (random.nextBoolean()) last = addHelper(pieces, addPiece(t, last, [0, nextY, -4], 'bridge_steep_stairs', rot, true));
        else last = addHelper(pieces, addPiece(t, last, [0, nextY, -8], 'bridge_gentle_stairs', rot, true));
        nextY = 4;
      }
    }
    if (!shipCreated && random.nextIntB(10 - genDepth) === 0) {
      addHelper(pieces, addPiece(t, last, [-8 + random.nextIntB(8), nextY, -70 + random.nextIntB(10)], 'ship', rot, true));
      shipCreated = true;
    } else if (!recursiveChildren(t, HOUSE_TOWER, genDepth + 1, last, [-3, nextY + 1, -11], pieces, random)) return false;
    last = addHelper(pieces, addPiece(t, last, [4, nextY, 0], 'bridge_end', turned(rot, 2), true));
    last.genDepth = -1;
    return true;
  },
};
const FAT_TOWER_BRIDGES: [number, number[]][] = [[0, [4, -1, 0]], [1, [12, -1, 4]], [3, [0, -1, 8]], [2, [8, -1, 12]]];
const FAT_TOWER: SectionGenerator = {
  init() {},
  generate(t, genDepth, parent, _offset, pieces, random) {
    const rot = parent.ps.rot;
    let last = addHelper(pieces, addPiece(t, parent, [-3, 4, -3], 'fat_tower_base', rot, true));
    last = addHelper(pieces, addPiece(t, last, [0, 4, 0], 'fat_tower_middle', rot, true));
    for (let i = 0; i < 2 && random.nextIntB(3) !== 0; i++) {
      last = addHelper(pieces, addPiece(t, last, [0, 8, 0], 'fat_tower_middle', rot, true));
      for (const [r, off] of FAT_TOWER_BRIDGES) {
        if (!random.nextBoolean()) continue;
        const start = addHelper(pieces, addPiece(t, last, off, 'bridge_end', turned(rot, r), true));
        recursiveChildren(t, TOWER_BRIDGE, genDepth + 1, start, null, pieces, random);
      }
    }
    addHelper(pieces, addPiece(t, last, [-2, 8, -2], 'fat_tower_top', rot, true));
    return true;
  },
};

/** EndCityPieces.startHouseTower */
export function endCityPieces(template: (n: string) => Template | null, origin: number[], rot: number, random: RandomSource): StructurePiece[] {
  const t: Tpl = (n) => template('minecraft:' + n)!;
  FAT_TOWER.init(); HOUSE_TOWER.init(); TOWER_BRIDGE.init(); TOWER.init();
  const pieces: StructurePiece[] = [];
  let last = addHelper(pieces, new EndCityPiece(t('end_city/base_floor'), 'base_floor', origin, rot, true));
  last = addHelper(pieces, addPiece(t, last, [-1, 0, -1], 'second_floor_1', rot, false));
  last = addHelper(pieces, addPiece(t, last, [-1, 4, -1], 'third_floor_1', rot, false));
  last = addHelper(pieces, addPiece(t, last, [-1, 8, -1], 'third_roof', rot, true));
  recursiveChildren(t, TOWER, 1, last, null, pieces, random);
  return pieces;
}
