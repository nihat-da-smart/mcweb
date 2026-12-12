// Jigsaw blocks (JigsawBlock and JigsawBlockEntity): the joints of the pieces of a jigsaw structure. Each has a name, the
// name of the jigsaw it joins (target), the pool its next piece comes from, the block it turns into once its piece is
// placed, how it may turn (rollable or aligned, for those facing up or down) and the priorities of its pieces. A game
// master edits them on their screen, and Generate grows pieces from the pool in front of the block (JigsawPlacement).
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import { type Compound, put, str, int, getString, getInt } from './cmd/tag';
import { parseId } from './templates';
import { placeJigsawLive } from './cmd/commands/place';

export type JointType = 'rollable' | 'aligned';
/** JigsawBlockEntity's fields */
export interface JigsawData { name: string; target: string; pool: string; finalState: string; joint: JointType; placement: number; selection: number }
/** a new block entity (JigsawBlockEntity's field defaults) */
export const freshJigsaw = (): JigsawData => ({ name: 'minecraft:empty', target: 'minecraft:empty', pool: 'minecraft:empty', finalState: 'minecraft:air', joint: 'rollable', placement: 0, selection: 0 });
/** StructureTemplate.getDefaultJointType: aligned when it faces sideways */
export const defaultJoint = (orientation: string): JointType => (/^(north|south|east|west)_/.test(orientation) ? 'aligned' : 'rollable');

/** JigsawBlockEntity.saveAdditional */
export function saveJigsawData(d: JigsawData, c: Compound) {
  put(c, 'name', str(d.name)); put(c, 'target', str(d.target)); put(c, 'pool', str(d.pool)); put(c, 'final_state', str(d.finalState));
  put(c, 'joint', str(d.joint)); put(c, 'placement_priority', int(d.placement)); put(c, 'selection_priority', int(d.selection));
}
/** JigsawBlockEntity.loadAdditional: an identifier that does not read is the default; without a joint, the block's default */
export function loadJigsawData(tag: Compound, orientation: string): JigsawData {
  const id = (k: string, d: string) => { const v = getString(tag, k); return (v !== undefined ? parseId(v) : null) ?? d; };
  const joint = getString(tag, 'joint');
  return {
    name: id('name', 'minecraft:empty'), target: id('target', 'minecraft:empty'), pool: id('pool', 'minecraft:empty'),
    finalState: getString(tag, 'final_state') ?? 'minecraft:air', joint: joint === 'rollable' || joint === 'aligned' ? joint : defaultJoint(orientation),
    placement: getInt(tag, 'placement_priority', 0), selection: getInt(tag, 'selection_priority', 0),
  };
}

export class Jigsaws {
  constructor(private g: Game) {}
  isJigsaw(s: number) { return this.g.blocks.name(s) === 'jigsaw'; }
  orientation(x: number, y: number, z: number): string { return this.g.blocks.get(this.g.world.getState(x, y, z), 'orientation') ?? 'north_up'; }
  /** the block entity's data */
  data(x: number, y: number, z: number): JigsawData | null {
    if (!this.isJigsaw(this.g.world.getState(x, y, z))) return null;
    const be = this.g.survival.blockEntities.ensure(x, y, z); if (!be) return null;
    return (be.jig ??= freshJigsaw());
  }
  /** BlockEntity data written into it (/data, a template's jigsaw kept by Generate) */
  load(e: BlockEntity, tag: Compound) { e.jig = loadJigsawData(tag, this.orientation(e.x, e.y, e.z)); }
  /** Player.canUseGameMasterBlocks */
  canUse(): boolean { const g = this.g; return g.survival.creative && g.cheats; }
  /** JigsawBlock.useWithoutItem: a game master opens its screen, anyone else passes */
  usable(x: number, y: number, z: number): boolean { return this.canUse() && !!this.data(x, y, z); }
  /** ServerGamePacketListenerImpl.handleSetJigsawBlock */
  apply(x: number, y: number, z: number, v: JigsawData) {
    if (!this.canUse()) return;
    const d = this.data(x, y, z); if (!d) return;
    Object.assign(d, v);
    this.g.world.markUnsaved(x, z);
  }
  /**
   * handleJigsawGenerate (JigsawBlockEntity.generate, JigsawPlacement.generateJigsaw): pieces grown from the pool, anchored
   * by their jigsaw of the target name in the block in front, as many levels deep as asked, placed whole; the jigsaws kept
   * as they are when asked
   */
  generate(x: number, y: number, z: number, levels: number, keepJigsaws: boolean) {
    const g = this.g; if (!this.canUse()) return;
    const d = this.data(x, y, z); if (!d) return;
    const front = this.orientation(x, y, z).split('_')[0], D: Record<string, number[]> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
    const off = D[front] ?? [0, 0, -1], pos = [x + off[0], y + off[1], z + off[2]];
    // (a pool the game does not have: nothing comes)
    if (!(g.world.structInfo?.pools ?? []).includes(d.pool)) { console.warn('jigsaw: no template pool ' + d.pool); return; }
    placeJigsawLive(g, d.pool, d.target, levels, pos, keepJigsaws);
  }
}
