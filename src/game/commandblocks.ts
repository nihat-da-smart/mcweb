// Command blocks (CommandBlock, CommandBlockEntity, BaseCommandBlock): impulse blocks run once when powered, repeating
// ones every tick while powered or always active, chain blocks after the block that points into them; a conditional one
// only when the block behind it succeeded. A comparator reads how many commands succeeded. The command runs as "@" (or
// the block's name) from the middle of the block, facing its way, with the rights of a game master; what it says is kept
// as the last output, and goes to the operators' chat while the game rule command_block_output is on.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import { Source, type Output } from './cmd/source';
import { perform } from './cmd/engine';
import { renderText } from './cmd/text';

/** CommandBlockEntity and BaseCommandBlock's saved fields */
export interface CommandBlockData {
  command: string; success: number; track: boolean; output: string | null; lastExec: number; updateLast: boolean;
  /** the custom name (formatted text) the commands run under, "@" without one */
  name?: string;
  powered: boolean; auto: boolean; condMet: boolean;
}
export type CommandBlockMode = 'sequence' | 'auto' | 'redstone';
/** the blocks only a game master may place, break or use (GameMasterBlock) */
export const GAME_MASTER_BLOCKS = new Set(['command_block', 'chain_command_block', 'repeating_command_block', 'structure_block', 'jigsaw', 'test_block', 'test_instance_block']);
const DIRS: Record<string, [number, number, number]> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
const OPP: Record<string, string> = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' };
/** Direction.toYRot: (data2d & 3) * 90, up and down giving 270 */
const Y_ROT: Record<string, number> = { south: 0, west: 90, north: 180, east: 270, up: 270, down: 270 };
/** CommandSource.NULL: hears nothing */
const NULL_OUTPUT: Output = { acceptsSuccess: () => false, acceptsFailure: () => false, informAdmins: () => false, send: () => {} };

export class CommandBlocks {
  constructor(private g: Game) {}
  private name(s: number) { return this.g.blocks.name(s); }
  isCommandBlock(s: number) { const n = this.name(s); return n === 'command_block' || n === 'chain_command_block' || n === 'repeating_command_block'; }
  /** CommandBlockEntity.getMode: by the block */
  mode(s: number): CommandBlockMode { const n = this.name(s); return n === 'repeating_command_block' ? 'auto' : n === 'chain_command_block' ? 'sequence' : 'redstone'; }
  private facing(s: number): string { return this.g.blocks.get(s, 'facing') ?? 'north'; }
  private conditional(s: number): boolean { return this.g.blocks.get(s, 'conditional') === 'true'; }
  /** the block entity's data, made as newBlockEntity makes it (a chain block always active) */
  data(x: number, y: number, z: number): CommandBlockData | null {
    const s = this.g.world.getState(x, y, z); if (!this.isCommandBlock(s)) return null;
    const be = this.g.survival.blockEntities.ensure(x, y, z); if (!be) return null;
    return (be.cb ??= CommandBlocks.fresh(this.mode(s) === 'sequence'));
  }
  static fresh(auto: boolean): CommandBlockData { return { command: '', success: 0, track: true, output: null, lastExec: -1, updateLast: true, powered: false, auto, condMet: false }; }
  /** CommandBlockEntity.loadAdditional (from /setblock or /fill data): its fields, then setAutomatic with what it says */
  load(e: BlockEntity, nbt: Record<string, unknown>, prev?: CommandBlockData) {
    const s = this.g.world.getState(e.x, e.y, e.z), d = CommandBlocks.fresh(prev ? prev.auto : this.mode(s) === 'sequence'), b = (v: unknown) => v === true || v === 1 || v === '1b' || v === 'true';
    d.command = typeof nbt.Command === 'string' ? nbt.Command : '';
    d.success = typeof nbt.SuccessCount === 'number' ? nbt.SuccessCount | 0 : 0;
    if (nbt.CustomName !== undefined) d.name = renderText(nbt.CustomName, { source: null, tr: (k, ...a) => this.g.uiAssets.tr(k, ...a) });
    d.track = nbt.TrackOutput === undefined ? true : b(nbt.TrackOutput);
    if (d.track && nbt.LastOutput !== undefined) d.output = renderText(nbt.LastOutput, { source: null, tr: (k, ...a) => this.g.uiAssets.tr(k, ...a) });
    d.updateLast = nbt.UpdateLastExecution === undefined ? true : b(nbt.UpdateLastExecution);
    d.lastExec = d.updateLast && typeof nbt.LastExecution === 'number' ? nbt.LastExecution : -1;
    d.powered = b(nbt.powered); d.condMet = b(nbt.conditionMet);
    e.cb = d;
    this.setAutomatic(e.x, e.y, e.z, d, b(nbt.auto));
  }
  // ---------------- CommandBlockEntity
  /** setAutomatic: turned always active while unpowered, any but a chain block runs a tick later */
  setAutomatic(x: number, y: number, z: number, d: CommandBlockData, auto: boolean) {
    const was = d.auto; d.auto = auto;
    if (!was && auto && !d.powered && this.mode(this.g.world.getState(x, y, z)) !== 'sequence') this.scheduleTick(x, y, z, d);
  }
  /** onModeSwitch: a block made repeating that is powered or always active starts */
  onModeSwitch(x: number, y: number, z: number, d: CommandBlockData) { if (this.mode(this.g.world.getState(x, y, z)) === 'auto' && (d.powered || d.auto)) this.scheduleTick(x, y, z, d); }
  private scheduleTick(x: number, y: number, z: number, d: CommandBlockData) {
    const s = this.g.world.getState(x, y, z); if (!this.isCommandBlock(s)) return;
    this.markConditionMet(x, y, z, d);
    this.g.sim.scheduleBlockTick(x, y, z, this.g.blocks.stateBlock[s], 1);
  }
  /** markConditionMet: always met, unless it is conditional and the command block behind it had no success */
  markConditionMet(x: number, y: number, z: number, d: CommandBlockData): boolean {
    d.condMet = true;
    const s = this.g.world.getState(x, y, z);
    if (this.conditional(s)) {
      const [dx, dy, dz] = DIRS[OPP[this.facing(s)]], bx = x + dx, by = y + dy, bz = z + dz;
      d.condMet = this.isCommandBlock(this.g.world.getState(bx, by, bz)) && (this.data(bx, by, bz)?.success ?? 0) > 0;
    }
    return d.condMet;
  }
  // ---------------- CommandBlock
  /** neighborChanged and setPoweredAndUpdate: a rising signal runs an impulse block (or starts a repeating one) a tick later */
  neighbor(x: number, y: number, z: number, powered: boolean) {
    const d = this.data(x, y, z); if (!d) return;
    if (powered === d.powered) return;
    d.powered = powered; this.changed(x, y, z);
    if (powered) {
      if (d.auto || this.mode(this.g.world.getState(x, y, z)) === 'sequence') return;
      this.markConditionMet(x, y, z, d);
      this.g.sim.scheduleBlockTick(x, y, z, this.g.blocks.stateBlock[this.g.world.getState(x, y, z)], 1);
    }
  }
  /** tick: run, then the chain in front; a repeating block goes again next tick while powered or always active */
  tick(s: number, x: number, y: number, z: number) {
    const d = this.data(x, y, z); if (!d) return;
    const set = !!d.command, mode = this.mode(s), was = d.condMet;
    if (mode === 'auto') {
      this.markConditionMet(x, y, z, d);
      if (was) this.execute(s, x, y, z, d, set); else if (this.conditional(s)) d.success = 0;
      if (d.powered || d.auto) this.g.sim.scheduleBlockTick(x, y, z, this.g.blocks.stateBlock[s], 1);
    } else if (mode === 'redstone') {
      if (was) this.execute(s, x, y, z, d, set); else if (this.conditional(s)) d.success = 0;
    }
    this.g.sim.updateNeighbourForOutputSignal(x, y, z, this.g.blocks.stateBlock[s]);
    this.changed(x, y, z);
  }
  private execute(s: number, x: number, y: number, z: number, d: CommandBlockData, set: boolean) {
    if (set) this.performCommand(x, y, z, d); else d.success = 0;
    this.executeChain(x, y, z, this.facing(s));
  }
  /** executeChain: down the chain blocks the block points into, as long as each points on, no more than max_command_sequence_length */
  private executeChain(x: number, y: number, z: number, dir: string) {
    const g = this.g; let n = g.rules.maxCommandSequenceLength;
    while (n-- > 0) {
      const [dx, dy, dz] = DIRS[dir]; x += dx; y += dy; z += dz;
      const s = g.world.getState(x, y, z);
      if (this.name(s) !== 'chain_command_block') break;
      const d = this.data(x, y, z); if (!d) break;
      if (d.powered || d.auto) {
        if (this.markConditionMet(x, y, z, d)) {
          if (!this.performCommand(x, y, z, d)) break;
          g.sim.updateNeighbourForOutputSignal(x, y, z, g.blocks.stateBlock[s]);
        } else if (this.conditional(s)) d.success = 0;
        this.changed(x, y, z);
      }
      dir = this.facing(s);
    }
  }
  /** getAnalogOutputSignal: the success count */
  signal(x: number, y: number, z: number): number { return this.data(x, y, z)?.success ?? 0; }
  // ---------------- BaseCommandBlock
  /** a command block's performCommand: as "@" (or its name) from the middle of the block, facing its way */
  performCommand(x: number, y: number, z: number, d: CommandBlockData): boolean {
    const g = this.g, s = g.world.getState(x, y, z), name = d.name ?? '@';
    return this.run(d, (out, cb) => new Source(g, out, [x + 0.5, y + 0.5, z + 0.5], [Y_ROT[this.facing(s)] ?? 0, 0], g.dim, 2, name.replace(/\u00a7#[0-9a-fA-F]{6}|\u00a7./g, ''), name, null, false, cb));
  }
  /** BaseCommandBlock.performCommand: once a game tick, with game master rights; each command that succeeds counts */
  run(d: CommandBlockData, source: (out: Output, cb: (ok: boolean) => void) => Source): boolean {
    const g = this.g;
    if (g.gameTime === d.lastExec) return false;
    if (d.command.toLowerCase() === 'searge') { d.output = '#itzlipofutzli'; d.success = 1; return true; }
    d.success = 0;
    if (g.rules.commandBlocksWork && d.command) {
      d.output = null;
      // CloseableCommandBlockSource: what is said while the command runs becomes the last output, with the time
      let closed = false;
      const out: Output = d.track ? {
        acceptsSuccess: () => !closed && g.rules.sendCommandFeedback, acceptsFailure: () => !closed, informAdmins: () => !closed && g.rules.commandBlockOutput,
        send: (m) => { if (!closed) d.output = '[' + new Date().toTimeString().slice(0, 8) + '] ' + m; },
      } : NULL_OUTPUT;
      const src = source(out, (ok) => { if (ok) d.success++; });
      try { perform(src, d.command); } finally { closed = true; }
    }
    d.lastExec = d.updateLast ? g.gameTime : -1;
    return true;
  }
  private changed(x: number, y: number, z: number) { this.g.world.markUnsaved(x, z); }
  // ---------------- the player
  /** Player.canUseGameMasterBlocks: in creative with the rights of a game master */
  canUse(): boolean { const g = this.g; return g.survival.creative && g.cheats; }
  /** CommandBlock.setPlacedBy: a block put down (without data on the item) tracks output as the feedback rule says and is
   * always active if it is a chain block; then it takes the power it has */
  placed(x: number, y: number, z: number, hasData = false) {
    const s = this.g.world.getState(x, y, z), d = this.data(x, y, z); if (!d) return;
    if (!hasData) { d.track = this.g.rules.sendCommandFeedback; this.setAutomatic(x, y, z, d, this.mode(s) === 'sequence'); }
    this.neighbor(x, y, z, this.g.sim.redstone.hasNeighborSignal(x, y, z));
  }
  /** ServerGamePacketListenerImpl.handleSetCommandBlock: what the edit screen sends back */
  apply(x: number, y: number, z: number, command: string, mode: CommandBlockMode, track: boolean, conditional: boolean, auto: boolean) {
    const g = this.g;
    if (!this.canUse()) { g.chat(g.uiAssets.tr('advMode.notAllowed')); return; }
    const d = this.data(x, y, z); if (!d) return;
    const cur = g.world.getState(x, y, z), oldMode = this.mode(cur), b = g.blocks;
    const base = mode === 'sequence' ? 'chain_command_block' : mode === 'auto' ? 'repeating_command_block' : 'command_block';
    const want = b.id(base, { facing: this.facing(cur), conditional: conditional ? 'true' : 'false' });
    if (want !== cur) {
      // (the block entity stays with its data through the change of block)
      const be = g.survival.blockEntities.get(x, y, z);
      g.sim.setBlock(x, y, z, want, 2);
      if (be) g.survival.blockEntities.put(be);
    }
    d.command = command; d.success = 0;
    d.track = track; if (!track) d.output = null;
    this.setAutomatic(x, y, z, d, auto);
    if (oldMode !== mode) this.onModeSwitch(x, y, z, d);
    this.changed(x, y, z);
    if (command) g.chat(g.uiAssets.tr(g.rules.commandBlocksWork ? 'advMode.setCommand.success' : 'advMode.setCommand.disabled', command));
  }
}
