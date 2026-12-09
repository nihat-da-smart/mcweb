// The scattered features: the swamp hut, the desert pyramid and the jungle temple (SwampHutPiece, DesertPyramidPiece,
// JungleTemplePiece, translated from the game's code), settling onto the ground of the first chunk that builds them.
import { LegacyRandom, nextIntBetweenInclusive, type RandomSource } from '../random';
import { StructurePiece, ScatteredFeaturePiece, BlockSelector, randomHorizontal, DATA2D, NORTH, SOUTH, EAST, WEST, HORIZONTAL, DX, DZ, ROT_CCW90, type PieceCtx } from './piece';
import type { Core } from '../feat/core';

const fr = Math.fround;
const UP = 1;

export class SwampHutPiece extends ScatteredFeaturePiece {
  private spawnedWitch = false; private spawnedCat = false;
  constructor(random: RandomSource, west: number, north: number) { super('swamp_hut', west, 64, north, 7, 7, 9, randomHorizontal(random)); }
  postProcess(c: PieceCtx) {
if (this.updateAverageGroundHeight(c, 0)) {
         this.generateBox(c, 1, 1, 1, 5, 1, 7, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 1, 4, 2, 5, 4, 7, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 2, 1, 0, 4, 1, 0, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 2, 2, 2, 3, 3, 2, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 1, 2, 3, 1, 3, 6, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 5, 2, 3, 5, 3, 6, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 2, 2, 7, 4, 3, 7, this.st(c.D, 'spruce_planks'), this.st(c.D, 'spruce_planks'), false);
         this.generateBox(c, 1, 0, 2, 1, 3, 2, this.st(c.D, 'oak_log'), this.st(c.D, 'oak_log'), false);
         this.generateBox(c, 5, 0, 2, 5, 3, 2, this.st(c.D, 'oak_log'), this.st(c.D, 'oak_log'), false);
         this.generateBox(c, 1, 0, 7, 1, 3, 7, this.st(c.D, 'oak_log'), this.st(c.D, 'oak_log'), false);
         this.generateBox(c, 5, 0, 7, 5, 3, 7, this.st(c.D, 'oak_log'), this.st(c.D, 'oak_log'), false);
         this.placeBlock(c, this.st(c.D, 'oak_fence'), 2, 3, 2);
         this.placeBlock(c, this.st(c.D, 'oak_fence'), 3, 3, 7);
         this.placeBlock(c, this.st(c.D, 'air'), 1, 3, 4);
         this.placeBlock(c, this.st(c.D, 'air'), 5, 3, 4);
         this.placeBlock(c, this.st(c.D, 'air'), 5, 3, 5);
         this.placeBlock(c, this.st(c.D, 'potted_red_mushroom'), 1, 3, 5);
         this.placeBlock(c, this.st(c.D, 'crafting_table'), 3, 2, 6);
         this.placeBlock(c, this.st(c.D, 'cauldron'), 4, 2, 6);
         this.placeBlock(c, this.st(c.D, 'oak_fence'), 1, 2, 1);
         this.placeBlock(c, this.st(c.D, 'oak_fence'), 5, 2, 1);
         let northStairs = this.st(c.D, 'spruce_stairs').setValue('facing', NORTH);
         let eastStairs = this.st(c.D, 'spruce_stairs').setValue('facing', EAST);
         let westStairs = this.st(c.D, 'spruce_stairs').setValue('facing', WEST);
         let southStairs = this.st(c.D, 'spruce_stairs').setValue('facing', SOUTH);
         this.generateBox(c, 0, 4, 1, 6, 4, 1, northStairs, northStairs, false);
         this.generateBox(c, 0, 4, 2, 0, 4, 7, eastStairs, eastStairs, false);
         this.generateBox(c, 6, 4, 2, 6, 4, 7, westStairs, westStairs, false);
         this.generateBox(c, 0, 4, 8, 6, 4, 8, southStairs, southStairs, false);
         this.placeBlock(c, northStairs.setValue('shape', 'outer_right'), 0, 4, 1);
         this.placeBlock(c, northStairs.setValue('shape', 'outer_left'), 6, 4, 1);
         this.placeBlock(c, southStairs.setValue('shape', 'outer_left'), 0, 4, 8);
         this.placeBlock(c, southStairs.setValue('shape', 'outer_right'), 6, 4, 8);
         for (let z = 2; z <= 7; z += 5) {
            for (let x = 1; x <= 5; x += 4) {
               this.fillColumnDown(c, this.st(c.D, 'oak_log'), x, -1, z);
            }
         }
         this.spawnMob(c, 'witch');
         this.spawnMob(c, 'cat');
      }
  }
  /** the witch, and the black cat (Cat.finalizeSpawn in a structure of the cats_spawn_as_black tag), standing in the hut once */
  private spawnMob(c: PieceCtx, type: 'witch' | 'cat') {
    if (type === 'witch' ? this.spawnedWitch : this.spawnedCat) return;
    const [x, y, z] = this.worldPos(2, 2, 5);
    if (!c.box.inside(x, y, z)) return;
    if (type === 'witch') this.spawnedWitch = true; else this.spawnedCat = true;
    c.out.ents.push({ x: x + 0.5, y, z: z + 0.5, yaw: 0, nbt: type === 'cat' ? { id: 'minecraft:cat', PersistenceRequired: 1, variant: 'minecraft:all_black' } : { id: 'minecraft:witch', PersistenceRequired: 1 } });
  }
}

/** JungleTemplePiece.MossStoneSelector */
class MossStoneSelector extends BlockSelector {
  constructor(private piece: JungleTemplePiece, private D: Core) { super(); }
  nextFor(random: RandomSource) { this.next = random.nextFloat() < fr(0.4) ? this.piece.st(this.D, 'cobblestone') : this.piece.st(this.D, 'mossy_cobblestone'); }
}
export class JungleTemplePiece extends ScatteredFeaturePiece {
  private placedMainChest = false; private placedHiddenChest = false; private placedTrap1 = false; private placedTrap2 = false;
  constructor(random: RandomSource, west: number, north: number) { super('jungle_temple', west, 64, north, 12, 10, 15, randomHorizontal(random)); }
  postProcess(c: PieceCtx) {
    const STONE_SELECTOR = new MossStoneSelector(this, c.D);
if (this.updateAverageGroundHeight(c, 0)) {
         this.generateBoxSel(c, 0, -4, 0, this.width - 1, 0, this.depth - 1, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 1, 2, 9, 2, 2, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 1, 12, 9, 2, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 1, 3, 2, 2, 11, false, STONE_SELECTOR);
         this.generateBoxSel(c, 9, 1, 3, 9, 2, 11, false, STONE_SELECTOR);
         this.generateBoxSel(c, 1, 3, 1, 10, 6, 1, false, STONE_SELECTOR);
         this.generateBoxSel(c, 1, 3, 13, 10, 6, 13, false, STONE_SELECTOR);
         this.generateBoxSel(c, 1, 3, 2, 1, 6, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 10, 3, 2, 10, 6, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 3, 2, 9, 3, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 6, 2, 9, 6, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 3, 7, 3, 8, 7, 11, false, STONE_SELECTOR);
         this.generateBoxSel(c, 4, 8, 4, 7, 8, 10, false, STONE_SELECTOR);
         this.generateAirBox(c, 3, 1, 3, 8, 2, 11);
         this.generateAirBox(c, 4, 3, 6, 7, 3, 9);
         this.generateAirBox(c, 2, 4, 2, 9, 5, 12);
         this.generateAirBox(c, 4, 6, 5, 7, 6, 9);
         this.generateAirBox(c, 5, 7, 6, 6, 7, 8);
         this.generateAirBox(c, 5, 1, 2, 6, 2, 2);
         this.generateAirBox(c, 5, 2, 12, 6, 2, 12);
         this.generateAirBox(c, 5, 5, 1, 6, 5, 1);
         this.generateAirBox(c, 5, 5, 13, 6, 5, 13);
         this.placeBlock(c, this.st(c.D, 'air'), 1, 5, 5);
         this.placeBlock(c, this.st(c.D, 'air'), 10, 5, 5);
         this.placeBlock(c, this.st(c.D, 'air'), 1, 5, 9);
         this.placeBlock(c, this.st(c.D, 'air'), 10, 5, 9);
         for (let z = 0; z <= 14; z += 14) {
            this.generateBoxSel(c, 2, 4, z, 2, 5, z, false, STONE_SELECTOR);
            this.generateBoxSel(c, 4, 4, z, 4, 5, z, false, STONE_SELECTOR);
            this.generateBoxSel(c, 7, 4, z, 7, 5, z, false, STONE_SELECTOR);
            this.generateBoxSel(c, 9, 4, z, 9, 5, z, false, STONE_SELECTOR);
         }
         this.generateBoxSel(c, 5, 6, 0, 6, 6, 0, false, STONE_SELECTOR);
         for (let x = 0; x <= 11; x += 11) {
            for (let z = 2; z <= 12; z += 2) {
               this.generateBoxSel(c, x, 4, z, x, 5, z, false, STONE_SELECTOR);
            }
            this.generateBoxSel(c, x, 6, 5, x, 6, 5, false, STONE_SELECTOR);
            this.generateBoxSel(c, x, 6, 9, x, 6, 9, false, STONE_SELECTOR);
         }
         this.generateBoxSel(c, 2, 7, 2, 2, 9, 2, false, STONE_SELECTOR);
         this.generateBoxSel(c, 9, 7, 2, 9, 9, 2, false, STONE_SELECTOR);
         this.generateBoxSel(c, 2, 7, 12, 2, 9, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 9, 7, 12, 9, 9, 12, false, STONE_SELECTOR);
         this.generateBoxSel(c, 4, 9, 4, 4, 9, 4, false, STONE_SELECTOR);
         this.generateBoxSel(c, 7, 9, 4, 7, 9, 4, false, STONE_SELECTOR);
         this.generateBoxSel(c, 4, 9, 10, 4, 9, 10, false, STONE_SELECTOR);
         this.generateBoxSel(c, 7, 9, 10, 7, 9, 10, false, STONE_SELECTOR);
         this.generateBoxSel(c, 5, 9, 7, 6, 9, 7, false, STONE_SELECTOR);
         let eastStairs = this.st(c.D, 'cobblestone_stairs').setValue('facing', EAST);
         let westStairs = this.st(c.D, 'cobblestone_stairs').setValue('facing', WEST);
         let southStairs = this.st(c.D, 'cobblestone_stairs').setValue('facing', SOUTH);
         let northStairs = this.st(c.D, 'cobblestone_stairs').setValue('facing', NORTH);
         this.placeBlock(c, northStairs, 5, 9, 6);
         this.placeBlock(c, northStairs, 6, 9, 6);
         this.placeBlock(c, southStairs, 5, 9, 8);
         this.placeBlock(c, southStairs, 6, 9, 8);
         this.placeBlock(c, northStairs, 4, 0, 0);
         this.placeBlock(c, northStairs, 5, 0, 0);
         this.placeBlock(c, northStairs, 6, 0, 0);
         this.placeBlock(c, northStairs, 7, 0, 0);
         this.placeBlock(c, northStairs, 4, 1, 8);
         this.placeBlock(c, northStairs, 4, 2, 9);
         this.placeBlock(c, northStairs, 4, 3, 10);
         this.placeBlock(c, northStairs, 7, 1, 8);
         this.placeBlock(c, northStairs, 7, 2, 9);
         this.placeBlock(c, northStairs, 7, 3, 10);
         this.generateBoxSel(c, 4, 1, 9, 4, 1, 9, false, STONE_SELECTOR);
         this.generateBoxSel(c, 7, 1, 9, 7, 1, 9, false, STONE_SELECTOR);
         this.generateBoxSel(c, 4, 1, 10, 7, 2, 10, false, STONE_SELECTOR);
         this.generateBoxSel(c, 5, 4, 5, 6, 4, 5, false, STONE_SELECTOR);
         this.placeBlock(c, eastStairs, 4, 4, 5);
         this.placeBlock(c, westStairs, 7, 4, 5);
         for (let i = 0; i < 4; i++) {
            this.placeBlock(c, southStairs, 5, 0 - i, 6 + i);
            this.placeBlock(c, southStairs, 6, 0 - i, 6 + i);
            this.generateAirBox(c, 5, 0 - i, 7 + i, 6, 0 - i, 9 + i);
         }
         this.generateAirBox(c, 1, -3, 12, 10, -1, 13);
         this.generateAirBox(c, 1, -3, 1, 3, -1, 13);
         this.generateAirBox(c, 1, -3, 1, 9, -1, 5);
         for (let z = 1; z <= 13; z += 2) {
            this.generateBoxSel(c, 1, -3, z, 1, -2, z, false, STONE_SELECTOR);
         }
         for (let z = 2; z <= 12; z += 2) {
            this.generateBoxSel(c, 1, -1, z, 3, -1, z, false, STONE_SELECTOR);
         }
         this.generateBoxSel(c, 2, -2, 1, 5, -2, 1, false, STONE_SELECTOR);
         this.generateBoxSel(c, 7, -2, 1, 9, -2, 1, false, STONE_SELECTOR);
         this.generateBoxSel(c, 6, -3, 1, 6, -3, 1, false, STONE_SELECTOR);
         this.generateBoxSel(c, 6, -1, 1, 6, -1, 1, false, STONE_SELECTOR);
         this.placeBlock(c, (this.st(c.D, 'tripwire_hook').setValue('facing', EAST)).setValue('attached', true), 1, -3, 8);
         this.placeBlock(c, (this.st(c.D, 'tripwire_hook').setValue('facing', WEST)).setValue('attached', true), 4, -3, 8);
         this.placeBlock(c, ((this.st(c.D, 'tripwire').setValue('east', true)).setValue('west', true)).setValue('attached', true), 2, -3, 8);
         this.placeBlock(c, ((this.st(c.D, 'tripwire').setValue('east', true)).setValue('west', true)).setValue('attached', true), 3, -3, 8);
         let redstoneWireNS = (this.st(c.D, 'redstone_wire').setValue('north', 'side')).setValue('south', 'side');
         this.placeBlock(c, redstoneWireNS, 5, -3, 7);
         this.placeBlock(c, redstoneWireNS, 5, -3, 6);
         this.placeBlock(c, redstoneWireNS, 5, -3, 5);
         this.placeBlock(c, redstoneWireNS, 5, -3, 4);
         this.placeBlock(c, redstoneWireNS, 5, -3, 3);
         this.placeBlock(c, redstoneWireNS, 5, -3, 2);
         this.placeBlock(c, (this.st(c.D, 'redstone_wire').setValue('north', 'side')).setValue('west', 'side'), 5, -3, 1);
         this.placeBlock(c, (this.st(c.D, 'redstone_wire').setValue('east', 'side')).setValue('west', 'side'), 4, -3, 1);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 3, -3, 1);
         if (!this.placedTrap1) {
            this.placedTrap1 = this.createDispenser(c, 3, -2, 1, NORTH, 'chests/jungle_temple_dispenser');
         }
         this.placeBlock(c, this.st(c.D, 'vine').setValue('south', true), 3, -2, 2);
         this.placeBlock(c, (this.st(c.D, 'tripwire_hook').setValue('facing', NORTH)).setValue('attached', true), 7, -3, 1);
         this.placeBlock(c, (this.st(c.D, 'tripwire_hook').setValue('facing', SOUTH)).setValue('attached', true), 7, -3, 5);
         this.placeBlock(c, ((this.st(c.D, 'tripwire').setValue('north', true)).setValue('south', true)).setValue('attached', true), 7, -3, 2);
         this.placeBlock(c, ((this.st(c.D, 'tripwire').setValue('north', true)).setValue('south', true)).setValue('attached', true), 7, -3, 3);
         this.placeBlock(c, ((this.st(c.D, 'tripwire').setValue('north', true)).setValue('south', true)).setValue('attached', true), 7, -3, 4);
         this.placeBlock(c, (this.st(c.D, 'redstone_wire').setValue('east', 'side')).setValue('west', 'side'), 8, -3, 6);
         this.placeBlock(c, (this.st(c.D, 'redstone_wire').setValue('west', 'side')).setValue('south', 'side'), 9, -3, 6);
         this.placeBlock(c, (this.st(c.D, 'redstone_wire').setValue('north', 'side')).setValue('south', 'up'), 9, -3, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 9, -3, 4);
         this.placeBlock(c, redstoneWireNS, 9, -2, 4);
         if (!this.placedTrap2) {
            this.placedTrap2 = this.createDispenser(c, 9, -2, 3, WEST, 'chests/jungle_temple_dispenser');
         }
         this.placeBlock(c, this.st(c.D, 'vine').setValue('east', true), 8, -1, 3);
         this.placeBlock(c, this.st(c.D, 'vine').setValue('east', true), 8, -2, 3);
         if (!this.placedMainChest) {
            this.placedMainChest = this.createChest(c, 8, -3, 3, 'chests/jungle_temple');
         }
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 9, -3, 2);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 8, -3, 1);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 4, -3, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 5, -2, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 5, -1, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 6, -3, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 7, -2, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 7, -1, 5);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 8, -3, 5);
         this.generateBoxSel(c, 9, -1, 1, 9, -1, 5, false, STONE_SELECTOR);
         this.generateAirBox(c, 8, -3, 8, 10, -1, 10);
         this.placeBlock(c, this.st(c.D, 'chiseled_stone_bricks'), 8, -2, 11);
         this.placeBlock(c, this.st(c.D, 'chiseled_stone_bricks'), 9, -2, 11);
         this.placeBlock(c, this.st(c.D, 'chiseled_stone_bricks'), 10, -2, 11);
         let lever = (this.st(c.D, 'lever').setValue('facing', NORTH)).setValue('face', 'wall');
         this.placeBlock(c, lever, 8, -2, 12);
         this.placeBlock(c, lever, 9, -2, 12);
         this.placeBlock(c, lever, 10, -2, 12);
         this.generateBoxSel(c, 8, -3, 8, 8, -3, 10, false, STONE_SELECTOR);
         this.generateBoxSel(c, 10, -3, 8, 10, -3, 10, false, STONE_SELECTOR);
         this.placeBlock(c, this.st(c.D, 'mossy_cobblestone'), 10, -2, 9);
         this.placeBlock(c, redstoneWireNS, 8, -2, 9);
         this.placeBlock(c, redstoneWireNS, 8, -2, 10);
         this.placeBlock(c, (((this.st(c.D, 'redstone_wire').setValue('north', 'side')).setValue('south', 'side')).setValue('east', 'side')).setValue('west', 'side'), 10, -1, 9);
         this.placeBlock(c, this.st(c.D, 'sticky_piston').setValue('facing', UP), 9, -2, 8);
         this.placeBlock(c, this.st(c.D, 'sticky_piston').setValue('facing', WEST), 10, -2, 8);
         this.placeBlock(c, this.st(c.D, 'sticky_piston').setValue('facing', WEST), 10, -1, 8);
         this.placeBlock(c, this.st(c.D, 'repeater').setValue('facing', NORTH), 10, -2, 10);
         if (!this.placedHiddenChest) {
            this.placedHiddenChest = this.createChest(c, 9, -3, 10, 'chests/jungle_temple');
         }
      }
  }
}

export class DesertPyramidPiece extends ScatteredFeaturePiece {
  private hasPlacedChest = [false, false, false, false];
  /** where suspicious sand may go (world positions), and the spot of the collapsed roof */
  sandPositions: number[][] = []; collapsedRoofPos = [0, 0, 0];
  constructor(random: RandomSource, west: number, north: number) { super('desert_pyramid', west, 64, north, 21, 15, 21, randomHorizontal(random)); }
  postProcess(c: PieceCtx) {
    const random = c.random;
      if (this.updateHeightPositionToLowestGroundHeight(c, -random.nextIntB(3))) {
         this.generateBox(c, 0, -4, 0, this.width - 1, 0, this.depth - 1, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         for (let pos = 1; pos <= 9; pos++) {
            this.generateBox(c, pos, pos, pos, this.width - 1 - pos, pos, this.depth - 1 - pos, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
            this.generateBox(c, pos + 1, pos, pos + 1, this.width - 2 - pos, pos, this.depth - 2 - pos, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         }
         for (let x = 0; x < this.width; x++) {
            for (let z = 0; z < this.depth; z++) {
               let startY = -5;
               this.fillColumnDown(c, this.st(c.D, 'sandstone'), x, -5, z);
            }
         }
         let northStairs = this.st(c.D, 'sandstone_stairs').setValue('facing', NORTH);
         let southStairs = this.st(c.D, 'sandstone_stairs').setValue('facing', SOUTH);
         let eastStairs = this.st(c.D, 'sandstone_stairs').setValue('facing', EAST);
         let westStairs = this.st(c.D, 'sandstone_stairs').setValue('facing', WEST);
         this.generateBox(c, 0, 0, 0, 4, 9, 4, this.st(c.D, 'sandstone'), this.st(c.D, 'air'), false);
         this.generateBox(c, 1, 10, 1, 3, 10, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.placeBlock(c, northStairs, 2, 10, 0);
         this.placeBlock(c, southStairs, 2, 10, 4);
         this.placeBlock(c, eastStairs, 0, 10, 2);
         this.placeBlock(c, westStairs, 4, 10, 2);
         this.generateBox(c, this.width - 5, 0, 0, this.width - 1, 9, 4, this.st(c.D, 'sandstone'), this.st(c.D, 'air'), false);
         this.generateBox(c, this.width - 4, 10, 1, this.width - 2, 10, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.placeBlock(c, northStairs, this.width - 3, 10, 0);
         this.placeBlock(c, southStairs, this.width - 3, 10, 4);
         this.placeBlock(c, eastStairs, this.width - 5, 10, 2);
         this.placeBlock(c, westStairs, this.width - 1, 10, 2);
         this.generateBox(c, 8, 0, 0, 12, 4, 4, this.st(c.D, 'sandstone'), this.st(c.D, 'air'), false);
         this.generateBox(c, 9, 1, 0, 11, 3, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 9, 1, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 9, 2, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 9, 3, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 10, 3, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 11, 3, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 11, 2, 1);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 11, 1, 1);
         this.generateBox(c, 4, 1, 1, 8, 3, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'air'), false);
         this.generateBox(c, 4, 1, 2, 8, 2, 2, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 12, 1, 1, 16, 3, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'air'), false);
         this.generateBox(c, 12, 1, 2, 16, 2, 2, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 5, 4, 5, this.width - 6, 4, this.depth - 6, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, 9, 4, 9, 11, 4, 11, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, 8, 1, 8, 8, 3, 8, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 12, 1, 8, 12, 3, 8, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 8, 1, 12, 8, 3, 12, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 12, 1, 12, 12, 3, 12, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 1, 1, 5, 4, 4, 11, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, this.width - 5, 1, 5, this.width - 2, 4, 11, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, 6, 7, 9, 6, 7, 11, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, this.width - 7, 7, 9, this.width - 7, 7, 11, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, 5, 5, 9, 5, 7, 11, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, this.width - 6, 5, 9, this.width - 6, 7, 11, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.placeBlock(c, this.st(c.D, 'air'), 5, 5, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 5, 6, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 6, 6, 10);
         this.placeBlock(c, this.st(c.D, 'air'), this.width - 6, 5, 10);
         this.placeBlock(c, this.st(c.D, 'air'), this.width - 6, 6, 10);
         this.placeBlock(c, this.st(c.D, 'air'), this.width - 7, 6, 10);
         this.generateBox(c, 2, 4, 4, 2, 6, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, this.width - 3, 4, 4, this.width - 3, 6, 4, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.placeBlock(c, northStairs, 2, 4, 5);
         this.placeBlock(c, northStairs, 2, 3, 4);
         this.placeBlock(c, northStairs, this.width - 3, 4, 5);
         this.placeBlock(c, northStairs, this.width - 3, 3, 4);
         this.generateBox(c, 1, 1, 3, 2, 2, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, this.width - 3, 1, 3, this.width - 2, 2, 3, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.placeBlock(c, this.st(c.D, 'sandstone'), 1, 1, 2);
         this.placeBlock(c, this.st(c.D, 'sandstone'), this.width - 2, 1, 2);
         this.placeBlock(c, this.st(c.D, 'sandstone_slab'), 1, 2, 2);
         this.placeBlock(c, this.st(c.D, 'sandstone_slab'), this.width - 2, 2, 2);
         this.placeBlock(c, westStairs, 2, 1, 2);
         this.placeBlock(c, eastStairs, this.width - 3, 1, 2);
         this.generateBox(c, 4, 3, 5, 4, 3, 17, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, this.width - 5, 3, 5, this.width - 5, 3, 17, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, 3, 1, 5, 4, 2, 16, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.generateBox(c, this.width - 6, 1, 5, this.width - 5, 2, 16, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         for (let z = 5; z <= 17; z += 2) {
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 4, 1, z);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 4, 2, z);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), this.width - 5, 1, z);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), this.width - 5, 2, z);
         }
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 10, 0, 7);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 10, 0, 8);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 9, 0, 9);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 11, 0, 9);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 8, 0, 10);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 12, 0, 10);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 7, 0, 10);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 13, 0, 10);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 9, 0, 11);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 11, 0, 11);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 10, 0, 12);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 10, 0, 13);
         this.placeBlock(c, this.st(c.D, 'blue_terracotta'), 10, 0, 10);
         for (let x = 0; x <= this.width - 1; x += this.width - 1) {
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 2, 1);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 2, 2);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 2, 3);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 3, 1);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 3, 2);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 3, 3);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 4, 1);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), x, 4, 2);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 4, 3);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 5, 1);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 5, 2);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 5, 3);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 6, 1);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), x, 6, 2);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 6, 3);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 7, 1);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 7, 2);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 7, 3);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 8, 1);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 8, 2);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 8, 3);
         }
         for (let x = 2; x <= this.width - 3; x += this.width - 3 - 2) {
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x - 1, 2, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 2, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x + 1, 2, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x - 1, 3, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 3, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x + 1, 3, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x - 1, 4, 0);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), x, 4, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x + 1, 4, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x - 1, 5, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 5, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x + 1, 5, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x - 1, 6, 0);
            this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), x, 6, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x + 1, 6, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x - 1, 7, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x, 7, 0);
            this.placeBlock(c, this.st(c.D, 'orange_terracotta'), x + 1, 7, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x - 1, 8, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x, 8, 0);
            this.placeBlock(c, this.st(c.D, 'cut_sandstone'), x + 1, 8, 0);
         }
         this.generateBox(c, 8, 4, 0, 12, 6, 0, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.placeBlock(c, this.st(c.D, 'air'), 8, 6, 0);
         this.placeBlock(c, this.st(c.D, 'air'), 12, 6, 0);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 9, 5, 0);
         this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 10, 5, 0);
         this.placeBlock(c, this.st(c.D, 'orange_terracotta'), 11, 5, 0);
         this.generateBox(c, 8, -14, 8, 12, -11, 12, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 8, -10, 8, 12, -10, 12, this.st(c.D, 'chiseled_sandstone'), this.st(c.D, 'chiseled_sandstone'), false);
         this.generateBox(c, 8, -9, 8, 12, -9, 12, this.st(c.D, 'cut_sandstone'), this.st(c.D, 'cut_sandstone'), false);
         this.generateBox(c, 8, -8, 8, 12, -1, 12, this.st(c.D, 'sandstone'), this.st(c.D, 'sandstone'), false);
         this.generateBox(c, 9, -11, 9, 11, -1, 11, this.st(c.D, 'air'), this.st(c.D, 'air'), false);
         this.placeBlock(c, this.st(c.D, 'stone_pressure_plate'), 10, -11, 10);
         this.generateBox(c, 9, -13, 9, 11, -13, 11, this.st(c.D, 'tnt'), this.st(c.D, 'air'), false);
         this.placeBlock(c, this.st(c.D, 'air'), 8, -11, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 8, -10, 10);
         this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 7, -10, 10);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 7, -11, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 12, -11, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 12, -10, 10);
         this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 13, -10, 10);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 13, -11, 10);
         this.placeBlock(c, this.st(c.D, 'air'), 10, -11, 8);
         this.placeBlock(c, this.st(c.D, 'air'), 10, -10, 8);
         this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 10, -10, 7);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 10, -11, 7);
         this.placeBlock(c, this.st(c.D, 'air'), 10, -11, 12);
         this.placeBlock(c, this.st(c.D, 'air'), 10, -10, 12);
         this.placeBlock(c, this.st(c.D, 'chiseled_sandstone'), 10, -10, 13);
         this.placeBlock(c, this.st(c.D, 'cut_sandstone'), 10, -11, 13);
         for (const direction of HORIZONTAL) {
            if (!this.hasPlacedChest[DATA2D[direction]]) {
               let xo = DX[direction] * 2;
               let zo = DZ[direction] * 2;
               this.hasPlacedChest[DATA2D[direction]] = this.createChest(c, 10 + xo, -11, 10 + zo, 'chests/desert_pyramid');
            }
         }
         this.addCellar(c);
      }
  }
  private addCellar(c: PieceCtx) {
      const roomCenter = [16, -4, 13];
      this.addCellarStairs(c, roomCenter);
      this.addCellarRoom(c, roomCenter);
   }
   private addCellarStairs(c: PieceCtx, roomCenter: number[]) {
      const x = roomCenter[0];
      const y = roomCenter[1];
      const z = roomCenter[2];
      const sandStoneStairs = this.st(c.D, 'sandstone_stairs');
      this.placeBlock(c, sandStoneStairs.rotate(ROT_CCW90), 13, -1, 17);
      this.placeBlock(c, sandStoneStairs.rotate(ROT_CCW90), 14, -2, 17);
      this.placeBlock(c, sandStoneStairs.rotate(ROT_CCW90), 15, -3, 17);
      const sand = this.st(c.D, 'sand');
      const sandStone = this.st(c.D, 'sandstone');
      const variant = c.D.L.random.nextBoolean();
      this.placeBlock(c, sand, x - 4, y + 4, z + 4);
      this.placeBlock(c, sand, x - 3, y + 4, z + 4);
      this.placeBlock(c, sand, x - 2, y + 4, z + 4);
      this.placeBlock(c, sand, x - 1, y + 4, z + 4);
      this.placeBlock(c, sand, x, y + 4, z + 4);
      this.placeBlock(c, sand, x - 2, y + 3, z + 4);
      this.placeBlock(c, variant ? sand : sandStone, x - 1, y + 3, z + 4);
      this.placeBlock(c, !variant ? sand : sandStone, x, y + 3, z + 4);
      this.placeBlock(c, sand, x - 1, y + 2, z + 4);
      this.placeBlock(c, sandStone, x, y + 2, z + 4);
      this.placeBlock(c, sand, x, y + 1, z + 4);
   }
   private addCellarRoom(c: PieceCtx, roomCenter: number[]) {
      const x = roomCenter[0];
      const y = roomCenter[1];
      const z = roomCenter[2];
      const cutSandStone = this.st(c.D, 'cut_sandstone');
      const hieroglyphsSandStone = this.st(c.D, 'chiseled_sandstone');
      this.generateBox(c, x - 3, y + 1, z - 3, x - 3, y + 1, z + 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x + 3, y + 1, z - 3, x + 3, y + 1, z + 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x - 3, y + 1, z - 3, x + 3, y + 1, z - 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x - 3, y + 1, z + 3, x + 3, y + 1, z + 3, cutSandStone, cutSandStone, true);
      this.generateBox(c, x - 3, y + 2, z - 3, x - 3, y + 2, z + 2, hieroglyphsSandStone, hieroglyphsSandStone, true);
      this.generateBox(c, x + 3, y + 2, z - 3, x + 3, y + 2, z + 2, hieroglyphsSandStone, hieroglyphsSandStone, true);
      this.generateBox(c, x - 3, y + 2, z - 3, x + 3, y + 2, z - 2, hieroglyphsSandStone, hieroglyphsSandStone, true);
      this.generateBox(c, x - 3, y + 2, z + 3, x + 3, y + 2, z + 3, hieroglyphsSandStone, hieroglyphsSandStone, true);
      this.generateBox(c, x - 3, -1, z - 3, x - 3, -1, z + 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x + 3, -1, z - 3, x + 3, -1, z + 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x - 3, -1, z - 3, x + 3, -1, z - 2, cutSandStone, cutSandStone, true);
      this.generateBox(c, x - 3, -1, z + 3, x + 3, -1, z + 3, cutSandStone, cutSandStone, true);
      this.placeSandBox(x - 2, y + 1, z - 2, x + 2, y + 3, z + 2);
      this.placeCollapsedRoof(c, x - 2, y + 4, z - 2, x + 2, z + 2);
      const orangeTeracotta = this.st(c.D, 'orange_terracotta');
      const blueTeracotta = this.st(c.D, 'blue_terracotta');
      this.placeBlock(c, blueTeracotta, x, y, z);
      this.placeBlock(c, orangeTeracotta, x + 1, y, z - 1);
      this.placeBlock(c, orangeTeracotta, x + 1, y, z + 1);
      this.placeBlock(c, orangeTeracotta, x - 1, y, z - 1);
      this.placeBlock(c, orangeTeracotta, x - 1, y, z + 1);
      this.placeBlock(c, orangeTeracotta, x + 2, y, z);
      this.placeBlock(c, orangeTeracotta, x - 2, y, z);
      this.placeBlock(c, orangeTeracotta, x, y, z + 2);
      this.placeBlock(c, orangeTeracotta, x, y, z - 2);
      this.placeBlock(c, orangeTeracotta, x + 3, y, z);
      this.placeSand(x + 3, y + 1, z);
      this.placeSand(x + 3, y + 2, z);
      this.placeBlock(c, cutSandStone, x + 4, y + 1, z);
      this.placeBlock(c, hieroglyphsSandStone, x + 4, y + 2, z);
      this.placeBlock(c, orangeTeracotta, x - 3, y, z);
      this.placeSand(x - 3, y + 1, z);
      this.placeSand(x - 3, y + 2, z);
      this.placeBlock(c, cutSandStone, x - 4, y + 1, z);
      this.placeBlock(c, hieroglyphsSandStone, x - 4, y + 2, z);
      this.placeBlock(c, orangeTeracotta, x, y, z + 3);
      this.placeSand(x, y + 1, z + 3);
      this.placeSand(x, y + 2, z + 3);
      this.placeBlock(c, orangeTeracotta, x, y, z - 3);
      this.placeSand(x, y + 1, z - 3);
      this.placeSand(x, y + 2, z - 3);
      this.placeBlock(c, cutSandStone, x, y + 1, z - 4);
      this.placeBlock(c, hieroglyphsSandStone, x, -2, z - 4);
   }
   private placeSand(x: number, y: number, z: number) {
      this.sandPositions.push(this.worldPos(x, y, z));
   }
   private placeSandBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
      for (let y = y0; y <= y1; y++) {
         for (let x = x0; x <= x1; x++) {
            for (let z = z0; z <= z1; z++) {
               this.placeSand(x, y, z);
            }
         }
      }
   }
   private placeCollapsedRoofPiece(c: PieceCtx, x: number, y: number, z: number) {
      if (c.D.L.random.nextFloat() < fr(0.33)) {
         const blockState = this.st(c.D, 'sandstone');
         this.placeBlock(c, blockState, x, y, z);
      } else {
         const blockState = this.st(c.D, 'sand');
         this.placeBlock(c, blockState, x, y, z);
      }
   }
   private placeCollapsedRoof(c: PieceCtx, x0: number, y0: number, z0: number, x1: number, z1: number) {
      for (let x = x0; x <= x1; x++) {
         for (let z = z0; z <= z1; z++) {
            this.placeCollapsedRoofPiece(c, x, y0, z);
         }
      }
      const wp = this.worldPos(x0, y0, z0), random = new LegacyRandom(c.D.seed).forkPositional().at(wp[0], wp[1], wp[2]);
      const roofPosX = nextIntBetweenInclusive(random, x0, x1);
      const roofPosZ = nextIntBetweenInclusive(random, z0, z1);
      this.collapsedRoofPos = [this.worldX(roofPosX, roofPosZ), this.worldY(y0), this.worldZ(roofPosX, roofPosZ)];
   }
}

/**
 * DesertPyramidStructure.afterPlace: of the spots where suspicious sand may go, five to seven (shuffled with a random of
 * the structure's middle) become suspicious sand with the archaeology loot, the rest plain sand; and the collapsed roof spot
 */
export function desertPyramidAfterPlace(c: PieceCtx, pieces: StructurePiece[]) {
  const L = c.D.L, b = c.D.blocks, sus = b.has('suspicious_sand') ? b.parse('suspicious_sand') : -1, sand = b.parse('sand');
  const place = (p: number[]) => {
    if (sus < 0 || !c.box.inside(p[0], p[1], p[2])) return;
    L.set(p[0], p[1], p[2], sus);
    c.out.bes.push({ x: p[0], y: p[1], z: p[2], nbt: { LootTable: 'minecraft:archaeology/desert_pyramid', LootTableSeed: String(asLong(p[0], p[1], p[2])) } });
  };
  const seen = new Set<string>(), unique: number[][] = [];
  for (const piece of pieces) {
    if (!(piece instanceof DesertPyramidPiece)) continue;
    for (const p of piece.sandPositions) { const k = p.join(','); if (!seen.has(k)) { seen.add(k); unique.push(p); } }
    place(piece.collapsedRoofPos);
  }
  // SortedArraySet by Vec3i.compareTo: y, then z, then x
  unique.sort((a, q) => a[1] - q[1] || a[2] - q[2] || a[0] - q[0]);
  const box = pieces[0].box.copy(); for (const p of pieces) box.encapsulateBox(p.box);
  const ctr = box.center(), r = new LegacyRandom(c.D.seed).forkPositional().at(ctr[0], ctr[1], ctr[2]);
  for (let i = unique.length; i > 1; i--) { const j = r.nextIntB(i), t = unique[i - 1]; unique[i - 1] = unique[j]; unique[j] = t; }
  let n = Math.min(unique.length, 5 + r.nextIntB(3));
  for (const p of unique) {
    if (n > 0) { n--; place(p); }
    else if (c.box.inside(p[0], p[1], p[2])) L.set(p[0], p[1], p[2], sand);
  }
}
/** BlockPos.asLong */
function asLong(x: number, y: number, z: number): bigint {
  return BigInt.asIntN(64, ((BigInt(x) & 0x3FFFFFFn) << 38n) | ((BigInt(z) & 0x3FFFFFFn) << 12n) | (BigInt(y) & 0xFFFn));
}
