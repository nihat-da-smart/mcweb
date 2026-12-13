// The block update engine: Level.setBlock with neighbour and shape updates, scheduled block and fluid ticks, flowing fluids
// (FlowingFluid, WaterFluid, LavaFluid, LiquidBlock, BubbleColumnBlock) and chunk post-processing. It works on a plain block
// store, so the same code runs in the browser and in the node tests that compare it with chunks saved by the real game.
import { orientation, LEFT as O_LEFT } from './orientation';
import { Copper } from './copper';
import type { Blocks } from '../shared/blocks';
import { StateInfo, F } from '../shared/stateinfo';
import type { RandomSource } from '../gen/random';
import type { Rules } from '../gen/feat/rules';
import { ShapeUpdater, UPDATE_SHAPE_ORDER } from '../gen/feat/shape';
import { f } from '../gen/num';
import { Redstone } from './redstone';
import { Pistons } from './pistons';
import { Rails } from './rails';
import { Fire } from './fire';
import { Speleothems } from './speleothem';
import { Shelves } from './shelf';
import { borderBoxes, blockWithin } from '../game/worldborder';

export const MIN_Y = -64, TOP_Y = 320;
export interface Store {
  /** block state; callers never ask outside the build height */
  get(x: number, y: number, z: number): number;
  /** raw write, false when the chunk is not loaded */
  set(x: number, y: number, z: number, s: number): boolean;
  loaded(cx: number, cz: number): boolean;
  /** the chunk and its eight neighbours are complete, so scheduled ticks may run in it */
  ticking(cx: number, cz: number): boolean;
  /** raw brightness for blocks that need light to survive */
  light?(x: number, y: number, z: number): number;
  /** entities whose box touches the given box (pressure plates); living = only players and mobs */
  entityCount?(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, living: boolean): number;
  /** arrows whose box touches the given box (wooden buttons) */
  arrowCount?(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number;
}
/** events for the engine: 1501 lava fizz, 2001 block destroyed (data = old state), 2010 falling block landed, 2011 falling block broke and drops its item, 2012 falling block broke to nothing, 2013 falling block fell too long and drops its item */
export type SimEvent = (type: number, x: number, y: number, z: number, data: number) => void;

const DOWN = 0, UP = 1;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
/** Direction.Plane.HORIZONTAL */
const HORIZONTAL = [2, 5, 3, 4];
/** NeighborUpdater.UPDATE_ORDER */
const NEIGHBOR_ORDER = [4, 5, 0, 1, 2, 3];
/** LiquidBlock.POSSIBLE_FLOW_DIRECTIONS, already reversed (the game looks at the opposite side of each) */
const LAVA_CONTACT = [UP, 2, 3, 4, 5];
// fluid states are the dumped encoding: kind (1 water, 2 lava) | 4 source | 8 falling | amount << 4
const WATER = 1, LAVA = 2;
const DROP_OFF = [0, 1, 2], SLOPE_DISTANCE = [0, 4, 2], TICK_DELAY = [0, 5, 30], CONVERTS = [false, true, false];
const source = (kind: number) => kind | 4 | (8 << 4);
const flowing = (kind: number, amount: number, falling: boolean) => kind | (falling ? 8 : 0) | (amount << 4);
/** Fluid type ids for tick scheduling: 1 water, 2 flowing water, 3 lava, 4 flowing lava (0 empty) */
const fluidType = (fs: number) => (fs === 0 ? 0 : ((fs & 3) - 1) * 2 + ((fs & 4) !== 0 ? 1 : 2));

/** what a block needs to know about the player using it */
export interface UseCtx { /** horizontal direction the player faces (2 north, 3 south, 4 west, 5 east) */ facing: number; /** nothing in the main hand */ emptyHand: boolean; /** the hand holds a block that could be placed (redstone ore lets it through) */ holdsBlock?: boolean; /** the clicked face and the height of the hit inside the block */ face?: number; hitY?: number; /** the off hand's turn: only what depends on the item in that hand happens */ offhand?: boolean; }
/** InteractionResult of BlockState.useWithoutItem: 0 pass, 1 success (the hand swings), 2 consumed without a swing */
export type UseFn = (s: number, x: number, y: number, z: number, ctx: UseCtx) => number;
/** FallingBlockEntity: a block that left its place and falls until it can settle */
export interface FallingEntity { fall?: number; cancelDrop?: boolean; /** Entity.portalCooldown */ portalCooldown?: number; /** FallingBlockEntity.setHurtsEntities: the damage a block of the fall, its most, and the damage type */ hurt?: { perBlock: number; max: number; type: string }; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; state: number; time: number; onGround: boolean; dead: boolean; }
interface Tick { x: number; y: number; z: number; type: number; trigger: number; prio: number; sub: number; }
const drainOrder = (a: Tick, b: Tick) => a.trigger - b.trigger || a.prio - b.prio || a.sub - b.sub;
const intraOrder = (a: Tick, b: Tick) => a.prio - b.prio || a.sub - b.sub;
/** LevelChunkTicks: the pending ticks of one chunk, at most one per position and type */
class ChunkTicks {
  heap: Tick[] = []; keys = new Set<number>();
  constructor(public cx: number, public cz: number) {}
  static key(t: { x: number; y: number; z: number; type: number }) { return (((t.y - MIN_Y) * 16 + (t.z & 15)) * 16 + (t.x & 15)) * 4096 + t.type; }
  peek(): Tick | undefined { return this.heap[0]; }
  schedule(t: Tick): boolean {
    const k = ChunkTicks.key(t);
    if (this.keys.has(k)) return false;
    this.keys.add(k);
    const h = this.heap; let i = h.length; h.push(t);
    while (i > 0) { const p = (i - 1) >> 1; if (drainOrder(h[p], t) <= 0) break; h[i] = h[p]; i = p; }
    h[i] = t; return true;
  }
  poll(): Tick | undefined {
    const h = this.heap; if (!h.length) return undefined;
    const top = h[0], last = h.pop()!;
    if (h.length) {
      let i = 0; const n = h.length;
      for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && drainOrder(h[c + 1], h[c]) < 0) c++; if (drainOrder(h[c], last) >= 0) break; h[i] = h[c]; i = c; }
      h[i] = last;
    }
    this.keys.delete(ChunkTicks.key(top));
    return top;
  }
  /** LevelChunkTicks.removeIf */
  removeIf(pred: (t: Tick) => boolean) {
    const keep = this.heap.filter((t) => !pred(t)); if (keep.length === this.heap.length) return;
    this.heap = []; this.keys.clear(); for (const t of keep) this.schedule(t);
  }
}
const chunkKey = (cx: number, cz: number) => (cx + 2097152) * 4194304 + (cz + 2097152);

/** a queued update of CollectingNeighborUpdater: kind 0 = the six neighbours of a position (except `skip`), 1 = a shape update, 2 and 3 = one position */
/** a queued update; `o`: the Orientation it carries (the experimental redstone's), -1 for none */
interface Update { kind: number; x: number; y: number; z: number; dir: number; ns: number; flags: number; limit: number; block: number; idx: number; skip: number; o: number; }
type OnPlace = (s: number, x: number, y: number, z: number, old: number) => void;
/** neighborChanged; `o`: the orientation of the update (-1 for none: always without the redstone experiment) */
type NeighborChanged = (s: number, x: number, y: number, z: number, block: number, o: number) => void;
type TickFn = (s: number, x: number, y: number, z: number) => void;
/** BlockState.getSignal / getDirectSignal: dir points from the block that asks to this one */
export type SignalFn = (s: number, x: number, y: number, z: number, dir: number) => number;
/** what a block class does. A block uses the first class in its inheritance chain that defines each hook, like method overriding */
export interface Behaviour {
  onPlace?: OnPlace; /** affectNeighborsAfterRemoval: the block (not just its state) went away */ onRemove?: TickFn; neighbor?: NeighborChanged; tick?: TickFn; use?: UseFn;
  signal?: SignalFn; direct?: SignalFn; /** entityInside for an entity that pushes plates */ inside?: TickFn;
  /** updateIndirectNeighbourShapes */ indirect?: (s: number, x: number, y: number, z: number, flags: number, limit: number) => void;
  /** getAnalogOutputSignal for comparators (dir: from this block towards the comparator) */ analog?: (s: number, x: number, y: number, z: number, dir?: number) => number;
  /** triggerEvent: a block event queued with Sim.blockEvent arrives */ trigger?: (s: number, x: number, y: number, z: number, a: number, b: number) => boolean;
}
/** BlockEventData */
interface BlockEvent { x: number; y: number; z: number; block: number; a: number; b: number; k: string; }
/** internal events: the block state in `data` drops its items at the position; a player opened the block's menu */
export const EV_DROPS = 9001, EV_MENU = 9002;
/** internal event: a block that keeps a block entity was replaced by another block (data = the old state) */
export const EV_BE_REMOVED = 9003;
/** internal event: a bell was rung (data = the direction it was hit from) */
export const EV_BELL = 9004;
/** a bed was used: data = its state */
export const EV_BED = 9005;
/** redstone ore was touched: red dust on its open faces */
export const EV_SPARKLE = 9006;
/** fire appeared next to a beehive (BeehiveBlock.updateShape): its bees come out */
export const EV_HIVE_FIRE = 9007;

export class Sim {
  gameTime = 0; onEvent: SimEvent | null = null;
  /** Level.playSound at a block: sound event name, block centre, volume, pitch */
  onSound: ((name: string, x: number, y: number, z: number, volume: number, pitch: number) => void) | null = null;
  sound(name: string | undefined, x: number, y: number, z: number, volume = 1, pitch = 1) { if (this.onSound && name) this.onSound(name, x + 0.5, y + 0.5, z + 0.5, volume, pitch); }
  /** TntBlock.prime: the engine makes a primed TNT entity for the block at a position; false when TNT may not go off */
  onPrime: ((x: number, y: number, z: number) => boolean) | null = null;
  /** a falling block that hurts (an anvil) landed: what is alive in its box takes the damage */
  onFallingHurt: ((box: number[], damage: number, type: string) => void) | null = null;
  /** Entity.handlePortal of a falling block: 'gone' through a portal, 'end' through one to or from the End, 'stay' */
  onFallingPortal: ((e: FallingEntity) => 'stay' | 'gone' | 'end') | null = null;
  /** CarvedPumpkinBlock.onPlace: a pumpkin placed on top of a golem's blocks (the game looks for the pattern) */
  onPumpkin: ((x: number, y: number, z: number) => void) | null = null;
  /** DispenserBlock.dispenseFrom: the contents live with the engine, which throws, shoots or places one item */
  onDispense: ((s: number, x: number, y: number, z: number) => void) | null = null;
  /** NoteBlock.getCustomSoundId: the note_block_sound of the head's block entity at a position (null: none) */
  noteSound: ((x: number, y: number, z: number) => string | null) | null = null;
  /** a sound played in a given category (the custom head's sound is the note block's, played among the records) */
  onSoundIn: ((name: string, x: number, y: number, z: number, volume: number, pitch: number, source: string) => void) | null = null;
  /** AbstractContainerMenu.getRedstoneSignalFromContainer for the container block at a position (what a comparator reads) */
  containerSignal: ((s: number, x: number, y: number, z: number) => number) | null = null;
  /** the jukebox at a position: 15 while a song plays, or (analog) the comparator output of the disc in it */
  jukeboxSignal: ((x: number, y: number, z: number, analog: boolean) => number) | null = null;
  /** LecternBlockEntity.getRedstoneSignal for the lectern at a position */
  lecternSignal: ((x: number, y: number, z: number) => number) | null = null;
  /** ShelfBlock.getAnalogOutputSignal: which of the shelf's three places hold something (a bit each) */
  shelfSignal: ((x: number, y: number, z: number) => number) | null = null;
  /** CommandBlock: neighborChanged with the signal it gets, tick, getAnalogOutputSignal and useWithoutItem (1 when opened) */
  commandBlock: { neighbor(x: number, y: number, z: number, powered: boolean): void; tick(s: number, x: number, y: number, z: number): void; signal(x: number, y: number, z: number): number; use(x: number, y: number, z: number): number } | null = null;
  /** structure blocks (StructureBlock): a change of power, and using one */
  structureBlock: { neighbor(x: number, y: number, z: number, powered: boolean): void; use(x: number, y: number, z: number): number } | null = null;
  /** jigsaw blocks (JigsawBlock): using one */
  jigsawUse: ((x: number, y: number, z: number) => number) | null = null;
  /** test blocks (TestBlock): using one, a change of power, its own signal and its scheduled tick */
  testBlock: { use(x: number, y: number, z: number): number; neighbor(x: number, y: number, z: number, powered: boolean): void; signal(x: number, y: number, z: number): number; tick(x: number, y: number, z: number): void } | null = null;
  /** test instance blocks (TestInstanceBlock): using one */
  testInstanceUse: ((x: number, y: number, z: number) => number) | null = null;
  /** CrafterBlock.dispenseFrom for the crafter at a position, and its comparator output */
  crafterCraft: ((s: number, x: number, y: number, z: number) => void) | null = null;
  crafterSignal: ((x: number, y: number, z: number) => number) | null = null;
  /** CreakingHeartBlock.updateState (set by the game, which knows the time of night) */
  heartState: ((s: number, x: number, y: number, z: number) => number) | null = null;
  /** EyeblossomBlock.tryChangingState (and FlowerPotBlock.randomTick for one in a pot): `random` for a random tick */
  eyeblossom: ((s: number, x: number, y: number, z: number, random: boolean) => void) | null = null;
  /** an egg hatched (SnifferEggBlock): the young one of a kind at a block */
  onHatch: ((type: string, x: number, y: number, z: number) => void) | null = null;
  /** DriedGhastBlock.spawnGhastling: a ghastling at the bottom of the block, turned this way */
  onGhastling: ((x: number, y: number, z: number, yRot: number) => void) | null = null;
  /** BrushableBlockEntity.checkReset, for the block's tick (the game keeps the block entity) */
  brushReset: ((x: number, y: number, z: number) => void) | null = null;
  /** CreakingHeartBlock.getAnalogOutputSignal */
  heartSignal: ((s: number, x: number, y: number, z: number) => number) | null = null;
  /** SculkSensorBlockEntity.getLastVibrationFrequency: what a comparator reads from an active sensor */
  sculkFrequency: ((x: number, y: number, z: number) => number) | null = null;
  /** SculkShriekerBlock.tick: the shriek is over, the block entity may answer it (SculkShriekerBlockEntity.tryRespond) */
  shriekOver: ((x: number, y: number, z: number) => void) | null = null;
  /** Level.gameEvent for the blocks (the game's dispatcher): the event, where, who or what (opaque to the simulation), the block */
  gameEvent: ((event: string, x: number, y: number, z: number, src?: unknown, state?: number) => void) | null = null;
  /** the entity behind what the blocks do at the moment (the player using a block), for the game events they set off */
  actor: unknown = null;
  /** Player.awardStat for what the player did to a block */
  playerStat: ((id: string) => void) | null = null;
  /** a custom statistic for the player, when the one who acts is the player */
  statBy(actor: unknown, id: string) { if ((actor as { isPlayer?: boolean } | null)?.isPlayer) this.playerStat?.(id); }
  /** Entity.onGround and the height of the feet of the entity whose box is being checked against the blocks (entityInside) */
  standing = false; standingY = 0;
  /** what a comparator reads from the one item frame facing a direction in a block (-Infinity: none), set by the game */
  itemFrameSignal: ((x: number, y: number, z: number, dir: number) => number) | null = null;
  /** what a daylight detector measures at a position: the sky light there less the darkening of the sky, and the angle of the sun in degrees */
  daylightInput: ((x: number, y: number, z: number) => [number, number]) | null = null;
  /** ChestBlockEntity.getOpenCount: how many players have the chest at a position open (trapped chests) */
  openCount: ((x: number, y: number, z: number) => number) | null = null;
  /** FrogspawnBlock.spawnTadpoles: a tadpole at a spot (persistent, turned by the angle) */
  onTadpole: ((x: number, y: number, z: number, yRot: number) => void) | null = null;
  /**
   * Level.getMaxLocalRawBrightness (block light, or sky light less the darkening of the sky), or in the End the block light
   * alone: what melts frosted ice. Set by the game
   */
  meltLight: ((x: number, y: number, z: number) => number) | null = null;
  /** Block.pushEntitiesUp: the entities in what a block grows into (farmland turning to dirt) are lifted onto it, set by the game */
  pushEntitiesUp: ((x: number, y: number, z: number, from: number, to: number) => void) | null = null;
  /** FarmlandBlock and PathBlock.turnToBaseBlock: back to dirt, lifting what stands on it, with GameEvent.BLOCK_CHANGE */
  turnToBase(s: number, x: number, y: number, z: number, src: unknown = null) {
    const dirt = this.blocks.id('dirt');
    this.pushEntitiesUp?.(x, y, z, s, dirt);
    this.setBlock(x, y, z, dirt, 3);
    this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, src, dirt);
  }
  /** a block gives items from a loot table that is not its own (picked berries) */
  onLoot: ((table: string, state: number, x: number, y: number, z: number) => void) | null = null;
  private useH: (UseFn | null)[] = []; private removeH: (TickFn | null)[] = []; private insideH: (TickFn | null)[] = [];
  private indirectH: (Behaviour['indirect'] | null)[] = [];
  signalH: (SignalFn | null)[] = []; directH: (SignalFn | null)[] = []; analogH: (((s: number, x: number, y: number, z: number, dir?: number) => number) | null)[] = [];
  redstone!: Redstone; pistons!: Pistons; rails!: Rails; fire!: Fire; speleothems!: Speleothems; shelves!: Shelves;
  private triggerH: (Behaviour['trigger'] | null)[] = [];
  /** ServerLevel.blockEvents: a linked set, so the same event is queued once; they run after the scheduled ticks of a game tick */
  private events: BlockEvent[] = []; private eventKeys = new Set<string>();
  /** ServerLevel.isHandlingTick: true from the start of a game tick until its block events have run */
  handlingTick = false;
  /** the flag UPDATE_MOVE_BY_PISTON of the block change that is being made: affectNeighborsAfterRemoval of redstone parts looks at it */
  movedByPiston = false;
  readonly minY = MIN_Y; readonly maxY = TOP_Y - 1;
  /** the ticks collected for the current game tick that have not run yet (LevelTicks.willTickThisTick) */
  private running: Tick[] = []; private runIdx = 0;
  /** BlockState.useWithoutItem (and the parts of useItemOn that do not depend on the item) */
  /** the block has a use of its own (BlockBehaviour.useWithoutItem: doors, buttons, levers, repeaters, beds...) */
  hasUse(s: number): boolean { return !!this.useH[this.sb[s]]; }
  useBlock(x: number, y: number, z: number, ctx: UseCtx): number {
    const s = this.get(x, y, z), h = this.useH[this.sb[s]];
    // BlockState.useWithoutItem is asked for the main hand only; candles look at the hand's item (useItemOn)
    if (ctx.offhand && !this.info.isA(this.blocks.name(s), 'AbstractCandleBlock')) return 0;
    return h ? h(s, x, y, z, ctx) : 0;
  }
  /**
   * BlockBehaviour.onExplosionHit with Explosion.BlockInteraction.TRIGGER_BLOCK (a gust of wind): a button is pressed, a
   * lever pulled, a door, trapdoor or fence gate that a hand could work and no signal holds is swung, a bell rings along its
   * facing and a lit candle goes out
   */
  triggerBlock(x: number, y: number, z: number) {
    const s = this.get(x, y, z), b = this.blocks, name = b.name(s), isA = (c: string) => this.info.isA(name, c), on = (p: string) => b.get(s, p) === 'true';
    const DIR: Record<string, number> = { north: 2, south: 3, west: 4, east: 5 }, facing = DIR[b.get(s, 'facing') ?? 'north'] ?? 2;
    const use = () => { const h = this.useH[this.sb[s]]; if (h) h(s, x, y, z, { facing, emptyHand: true }); };
    if (isA('ButtonBlock')) { if (!on('powered')) use(); }
    else if (isA('LeverBlock')) use();
    else if (isA('DoorBlock')) { if (b.get(s, 'half') === 'lower' && !on('powered')) use(); }
    else if (isA('TrapDoorBlock') || isA('FenceGateBlock')) { if (!on('powered')) use(); }
    else if (isA('BellBlock')) { this.event(EV_BELL, x, y, z, facing); this.sound('block.bell.use', x, y, z, 2, 1); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor); }
    else if (isA('AbstractCandleBlock') && on('lit')) { this.setBlock(x, y, z, b.with(s, 'lit', 'false'), 11); this.sound('block.candle.extinguish', x, y, z); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null); }
  }
  /**
   * BlockBehaviour.onProjectileHit for the blocks that answer any projectile: a bell rings (hit on a proper side), a big
   * dripleaf tips fully at once, amethyst chimes, a burning projectile lights a campfire or candles, and a trident that flies
   * fast enough breaks a pointed dripstone (where it may break blocks)
   */
  projectileHit(x: number, y: number, z: number, face: number, hitY: number, burning: boolean, fastTrident: boolean, mayBreak: boolean) {
    const s = this.get(x, y, z), b = this.blocks, name = b.name(s), isA = (c: string) => this.info.isA(name, c), on = (p: string) => b.get(s, p) === 'true';
    if (isA('BellBlock')) { const h = this.useH[this.sb[s]]; if (h) h(s, x, y, z, { facing: 2, face, hitY, emptyHand: true }); }
    else if (isA('BigDripleafBlock')) this.setTilt(s, x, y, z, 'full', 'block.big_dripleaf.tilt_down');
    // (26.4: the clusters and buds chime through AmethystSoundUtils, ice crystals do not)
    else if (isA('AmethystBlock') || isA('AmethystClusterBlock')) this.sound('block.amethyst_block.chime', x, y, z, 1, 0.5 + this.random.nextFloat() * 1.2);
    else if (isA('CampfireBlock')) { if (burning && !on('lit') && !on('waterlogged')) this.setBlock(x, y, z, b.with(s, 'lit', 'true'), 11); }
    else if (isA('AbstractCandleBlock')) { if (burning && !on('lit') && !on('waterlogged')) { this.setBlock(x, y, z, b.with(s, 'lit', 'true'), 11); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null); } }
    else if (isA('SpeleothemBlock')) { if (fastTrident && mayBreak) this.destroyBlock(x, y, z, true); }
  }
  /** FrostedIceBlock.fewerNeigboursThan: fewer than `limit` of the six around are frosted ice */
  private fewerFrosted(s: number, x: number, y: number, z: number, limit: number): boolean {
    let n = 0; for (let d = 0; d < 6; d++) if (this.sb[this.get(x + DX[d], y + DY[d], z + DZ[d])] === this.sb[s] && ++n >= limit) return false;
    return true;
  }
  /**
   * CrackingIceBlock.slightlyMelt (frost walker's ice and brittle ice): an age older (brittle ice cracks audibly, and at its
   * first crack shows it, levelEvent 2014), with GameEvent.BLOCK_CHANGE; or at the last age it melts (true)
   */
  private slightlyMelt(s: number, x: number, y: number, z: number): boolean {
    const age = +(this.blocks.get(s, 'age') ?? 0), brittle = this.blocks.name(s) === 'brittle_ice';
    if (age < 3) {
      this.setBlock(x, y, z, this.blocks.with(s, 'age', String(age + 1)), 2);
      if (brittle) { this.sound('block.brittle_ice.crack', x, y, z, 1, 1); if (age === 0) this.event(2014, x, y, z, s); }
      this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, s);
      return false;
    }
    this.meltIce(s, x, y, z); return true;
  }
  /** CrackingIceBlock.propagateMelting: the ice of its kind around ages too (and what does not melt yet is looked at again later) */
  private propagateMelting(s: number, x: number, y: number, z: number) {
    for (let d = 0; d < 6; d++) {
      const nx = x + DX[d], ny = y + DY[d], nz = z + DZ[d], ns = this.get(nx, ny, nz);
      if (this.sb[ns] === this.sb[s] && !this.slightlyMelt(ns, nx, ny, nz)) this.scheduleBlockTick(nx, ny, nz, this.sb[s], this.crackDelay(s));
    }
  }
  /** CrackingIceBlock.getTickDelay: frost walker's ice 20 to 40 ticks, brittle ice 24 */
  private crackDelay(s: number): number { return this.blocks.name(s) === 'brittle_ice' ? 24 : 20 + this.random.nextIntB(21); }
  /**
   * BrittleIceBlock.stepOn: something alive (not a stray or a frostbite, does_not_break_brittle_ice; a mob only where mobs
   * may grief) cracks the ice it stands on, once each 24 ticks; ice that breaks brings its neighbours along
   */
  brittleStep(x: number, y: number, z: number) {
    const s = this.get(x, y, z);
    if (this.blocks.name(s) !== 'brittle_ice' || this.hasScheduledTick(x, y, z, this.sb[s])) return;
    if (this.slightlyMelt(s, x, y, z)) this.propagateMelting(s, x, y, z);
    this.scheduleBlockTick(x, y, z, this.sb[s], 24);
  }
  /**
   * IceBlock.melt: GameEvent.BLOCK_DESTROY, then nothing where water evaporates, else what the ice melts into (water) with a
   * neighbour update. Brittle ice just breaks (Level.destroyBlock, no drops)
   */
  meltIce(s: number, x: number, y: number, z: number) {
    if (this.blocks.name(s) === 'brittle_ice') { this.destroyBlock(x, y, z, false); return; }
    this.gameEvent?.('block_destroy', x + 0.5, y + 0.5, z + 0.5, null, s);
    if (this.waterEvaporates) { this.removeBlock(x, y, z); return; }
    const water = this.blocks.id('water');
    this.setBlock(x, y, z, water, 3);
    this.neighborChanged(x, y, z, this.sb[water]);
  }
  /** BigDripleafBlock.setTiltAndScheduleTick: the leaf tips (a sound if given), and moves on after a while */
  private setTilt(s: number, x: number, y: number, z: number, tilt: string, sound: string | null) {
    const prev = this.blocks.get(s, 'tilt');
    this.setBlock(x, y, z, this.blocks.with(s, 'tilt', tilt), 2);
    // (Tilt.causesVibration: all but the first wobble)
    if (tilt !== 'unstable' && tilt !== prev) this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null);
    if (sound) this.sound(sound, x, y, z, 1, 0.8 + this.random.nextFloat() * 0.4);
    const delay = tilt === 'unstable' || tilt === 'partial' ? 10 : tilt === 'full' ? 100 : -1;
    if (delay > 0) this.scheduleBlockTick(x, y, z, this.sb[s], delay);
  }
  /** BigDripleafBlock.resetTilt: level again, with the sound of it coming up if it was down */
  private resetTilt(s: number, x: number, y: number, z: number) {
    const was = this.blocks.get(s, 'tilt');
    this.setBlock(x, y, z, this.blocks.with(s, 'tilt', 'none'), 2);
    if (was !== 'none') { this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null); this.sound('block.big_dripleaf.tilt_up', x, y, z, 1, 0.8 + this.random.nextFloat() * 0.4); }
  }
  /** BellBlock.attemptToRing without a direction (a villager before a raid): the bell swings along its facing */
  ringBell(x: number, y: number, z: number) {
    const s = this.get(x, y, z), b = this.blocks; if (!this.info.isA(b.name(s), 'BellBlock')) return;
    const DIR: Record<string, number> = { north: 2, south: 3, west: 4, east: 5 };
    this.event(EV_BELL, x, y, z, DIR[b.get(s, 'facing') ?? 'north'] ?? 2); this.sound('block.bell.use', x, y, z, 2, 1); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor);
  }
  /** falling blocks in flight (rendered by the engine at their interpolated position) */
  entities: FallingEntity[] = [];
  private subTick = 0;
  private blockTicks = new Map<number, ChunkTicks>(); private fluidTicks = new Map<number, ChunkTicks>();
  private fl: Uint8Array; private sb: Uint16Array;
  /** the fire block and the beehive blocks (BeehiveBlock.updateShape) */
  private fireBlock: number; private hiveBlocks = new Set<number>(); private wireBlock: number;
  private container: Uint8Array; private washed: Uint8Array;
  private liquidBlock: Uint8Array;
  /** the copper blocks that weather and their stages (WeatheringCopper) */
  readonly copper: Copper;
  /** Block.shouldChangedStateKeepBlockEntity, per block: 1 copper chests, 2 copper golem statues (a change between two of a kind keeps it) */
  private keepBE: Uint8Array;
  private onPlaceH: (OnPlace | null)[] = []; private neighborH: (NeighborChanged | null)[] = []; private tickH: (TickFn | null)[] = [];
  private stack: Update[] = []; private added: Update[] = []; private count = 0;
  private occl = new Map<number, boolean>();
  private AIR = 0; private VOID_AIR: number; private WATER_BLOCK: number; private LAVA_BLOCK: number; private bubble: number;
  private dragDown: Uint8Array; private pushUp: Uint8Array;
  stats = { blockTicks: 0, fluidTicks: 0, sets: 0 };
  /** FlowingFluid.canConvertToSource: the game rules water_source_conversion and lava_source_conversion */
  convertsToSource: (kind: number) => boolean = (kind) => CONVERTS[kind];
  /** VineBlock.randomTick: the game rule spread_vines */
  spreadVines: () => boolean = () => true;
  /** ServerLevel.tickPrecipitation: the game rule max_snow_accumulation_height */
  snowHeight: () => number = () => 1;

  constructor(public blocks: Blocks, public info: StateInfo, public rules: Rules, public shapes: ShapeUpdater, public store: Store, public random: RandomSource) {
    const b = blocks, n = info.count;
    this.fl = info.fluid; this.sb = b.stateBlock;
    this.VOID_AIR = b.id('void_air'); this.WATER_BLOCK = b.block('water'); this.LAVA_BLOCK = b.block('lava'); this.bubble = b.block('bubble_column');
    this.fireBlock = b.has('fire') ? b.block('fire') : -1; this.wireBlock = b.has('redstone_wire') ? b.block('redstone_wire') : -1;
    for (let i = 0; i < b.names.length; i++) if (info.isA(b.names[i], 'BeehiveBlock')) this.hiveBlocks.add(i);
    this.washed = rules.tag('washed_away_by_fluids'); this.dragDown = rules.tag('enables_bubble_column_drag_down'); this.pushUp = rules.tag('enables_bubble_column_push_up');
    // LiquidBlockContainer: 1 = SimpleWaterloggedBlock that accepts water, 2 = container that never takes more liquid
    this.container = new Uint8Array(n); this.liquidBlock = new Uint8Array(n);
    this.copper = new Copper(b, info);
    this.keepBE = new Uint8Array(b.names.length);
    for (let bi = 0; bi < b.names.length; bi++) this.keepBE[bi] = info.isA(b.names[bi], 'CopperChestBlock') ? 1 : info.isA(b.names[bi], 'CopperGolemStatueBlock') ? 2 : 0;
    for (let bi = 0; bi < b.names.length; bi++) {
      const name = b.names[bi], base = b.base[bi], cnt = b.count(bi), cls = info.blockData.get(name)?.cls ?? [];
      const never = name === 'kelp' || name === 'kelp_plant' || name === 'seagrass' || name === 'tall_seagrass';
      const waterloggable = b.props[bi].some((p) => p[0] === 'waterlogged');
      for (let k = 0; k < cnt; k++) {
        const s = base + k;
        if (never) this.container[s] = 2;
        else if (waterloggable) this.container[s] = cls.includes('SlabBlock') && b.get(s, 'type') === 'double' ? 2 : 1;
        if (cls.includes('LiquidBlock')) this.liquidBlock[s] = 1;
      }
    }
    this.redstone = new Redstone(this); this.pistons = new Pistons(this); this.rails = new Rails(this); this.fire = new Fire(this); this.speleothems = new Speleothems(this); this.shelves = new Shelves(this);
    this.buildBehaviours();
  }

  // ---------------- reading
  get(x: number, y: number, z: number): number { return y < MIN_Y || y >= TOP_Y ? this.VOID_AIR : this.store.get(x, y, z); }
  light(x: number, y: number, z: number): number { return this.store.light ? this.store.light(x, y, z) : 0; }
  private fluid(x: number, y: number, z: number): number { return this.fl[this.get(x, y, z)]; }
  event(type: number, x: number, y: number, z: number, data = 0) { if (this.onEvent) this.onEvent(type, x, y, z, data); }
  /** BlockState.cycle: the next value of a property, wrapping around */
  cycle(s: number, p: string): number { const b = this.blocks, vals = b.props[this.sb[s]].find((q) => q[0] === p)![1]; return b.with(s, p, vals[(vals.indexOf(b.get(s, p)!) + 1) % vals.length]); }
  /** an entity that can push plates stands in the block at (x, y, z) */
  entityInside(x: number, y: number, z: number) { const s = this.get(x, y, z), h = this.insideH[this.sb[s]]; if (h) h(s, x, y, z); }
  /** entities that touch a box, counting the falling blocks the simulation owns */
  entityCount(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, living: boolean): number {
    let n = this.store.entityCount ? this.store.entityCount(x0, y0, z0, x1, y1, z1, living) : 0;
    if (!living) for (const e of this.entities) if (!e.dead && e.x + 0.49 > x0 && e.x - 0.49 < x1 && e.y + 0.98 > y0 && e.y < y1 && e.z + 0.49 > z0 && e.z - 0.49 < z1) n++;
    return n;
  }

  // ---------------- scheduled ticks (LevelTicks)
  private schedule(map: Map<number, ChunkTicks>, x: number, y: number, z: number, type: number, delay: number, prio = 0, sub?: number) {
    if (y < MIN_Y || y >= TOP_Y) return;
    const cx = x >> 4, cz = z >> 4, k = chunkKey(cx, cz); let c = map.get(k);
    if (!c) { if (!this.store.loaded(cx, cz)) return; c = new ChunkTicks(cx, cz); map.set(k, c); }
    c.schedule({ x, y, z, type, trigger: this.gameTime + delay, prio, sub: sub ?? this.subTick++ });
  }
  scheduleBlockTick(x: number, y: number, z: number, block: number, delay: number, prio = 0) { this.schedule(this.blockTicks, x, y, z, block, delay, prio); }
  /** LevelTicks.copyAreaFrom: the block ticks waiting in a box, again at an offset, due when they were, in the same order */
  copyBlockTicks(lo: number[], hi: number[], off: number[]) {
    const found: Tick[] = [];
    for (const c of this.blockTicks.values()) {
      if ((c.cx << 4) > hi[0] || (c.cx << 4) + 15 < lo[0] || (c.cz << 4) > hi[2] || (c.cz << 4) + 15 < lo[2]) continue;
      for (const t of c.heap) if (t.x >= lo[0] && t.x <= hi[0] && t.y >= lo[1] && t.y <= hi[1] && t.z >= lo[2] && t.z <= hi[2]) found.push(t);
    }
    if (!found.length) return;
    let min = Infinity, max = -Infinity; for (const t of found) { min = Math.min(min, t.sub); max = Math.max(max, t.sub); }
    const base = this.subTick;
    for (const t of found) {
      const x = t.x + off[0], y = t.y + off[1], z = t.z + off[2];
      if (y < MIN_Y || y >= TOP_Y) continue;
      const k = chunkKey(x >> 4, z >> 4); let c = this.blockTicks.get(k);
      if (!c) { if (!this.store.loaded(x >> 4, z >> 4)) continue; c = new ChunkTicks(x >> 4, z >> 4); this.blockTicks.set(k, c); }
      c.schedule({ x, y, z, type: t.type, trigger: t.trigger, prio: t.prio, sub: t.sub - min + base });
    }
    this.subTick = base + (max - min) + 1;
  }
  /** LevelTicks.clearArea (of the block ticks): those in the box go, those still to run this tick among them */
  clearBlockTicksIn(lo: number[], hi: number[]) {
    const inside = (t: Tick) => t.x >= lo[0] && t.x <= hi[0] && t.y >= lo[1] && t.y <= hi[1] && t.z >= lo[2] && t.z <= hi[2];
    for (const c of this.blockTicks.values()) if (!((c.cx << 4) > hi[0] || (c.cx << 4) + 15 < lo[0] || (c.cz << 4) > hi[2] || (c.cz << 4) + 15 < lo[2])) c.removeIf(inside);
    for (let i = this.running.length - 1; i >= this.runIdx; i--) if (inside(this.running[i])) this.running.splice(i, 1);
  }
  /** ServerLevel.clearBlockEvents: the queued block events in the box go */
  clearBlockEventsIn(lo: number[], hi: number[]) {
    this.events = this.events.filter((e) => { const inside = e.x >= lo[0] && e.x <= hi[0] && e.y >= lo[1] && e.y <= hi[1] && e.z >= lo[2] && e.z <= hi[2]; if (inside) this.eventKeys.delete(e.k); return !inside; });
  }
  /** whether a block entity stays through a change from one state to another (the same block, or shouldChangedStateKeepBlockEntity) */
  keepsBlockEntity(old: number, s: number): boolean { const sb = this.sb; return sb[old] === sb[s] || (this.keepBE[sb[s]] !== 0 && this.keepBE[sb[s]] === this.keepBE[sb[old]]); }
  /** LevelTicks.willTickThisTick: the tick was collected for this game tick and has not run yet */
  willTickThisTick(x: number, y: number, z: number, block: number): boolean {
    for (let i = this.runIdx; i < this.running.length; i++) { const t = this.running[i]; if (t.x === x && t.y === y && t.z === z && t.type === block) return true; }
    return false;
  }
  /** LevelTicks.hasScheduledTick */
  hasScheduledTick(x: number, y: number, z: number, block: number): boolean { const c = this.blockTicks.get(chunkKey(x >> 4, z >> 4)); return !!c && c.keys.has(ChunkTicks.key({ x, y, z, type: block })); }
  /** the dimension's gameplay/fast_lava: lava flows faster, further and keeps more of its height (LavaFluid.isFastLava) */
  fastLava = false;
  /** the dimension's gameplay/water_evaporates: no water can be poured, ice melts away, wet sponges dry */
  waterEvaporates = false;
  /** Fluid.getTickDelay, FlowingFluid.getDropOff and getSlopeFindDistance */
  fluidDelay(kind: number): number { return kind === LAVA && this.fastLava ? 10 : TICK_DELAY[kind]; }
  private dropOff(kind: number): number { return kind === LAVA && this.fastLava ? 1 : DROP_OFF[kind]; }
  private slopeFind(kind: number): number { return kind === LAVA && this.fastLava ? 4 : SLOPE_DISTANCE[kind]; }
  scheduleFluidTick(x: number, y: number, z: number, type: number, delay: number) { if (type !== 0) this.schedule(this.fluidTicks, x, y, z, type, delay); }
  // TickSink for shape updates: the tick belongs to the block (or the fluid inside the block) at that position
  blockTick(x: number, y: number, z: number, delay: number, block = this.sb[this.get(x, y, z)]) { this.scheduleBlockTick(x, y, z, block, delay); }
  fluidTick(x: number, y: number, z: number, delay: number, s = this.get(x, y, z)) { this.scheduleFluidTick(x, y, z, this.liquidBlock[s] ? fluidType(this.fl[s]) : 1, delay); }
  hasBlockTick(x: number, y: number, z: number, block = this.sb[this.get(x, y, z)]): boolean { return this.hasScheduledTick(x, y, z, block); }
  /** ticks scheduled during world generation (ProtoChunkTicks.unpack): quintuples x, y, z, delay * 2 + fluid, type */
  unpackTicks(ticks: Int32Array) {
    const n = ticks.length / 5;
    for (let i = 0; i < n; i++) {
      const o = i * 5, fluid = (ticks[o + 3] & 1) === 1;
      this.schedule(fluid ? this.fluidTicks : this.blockTicks, ticks[o], ticks[o + 1], ticks[o + 2], ticks[o + 4], ticks[o + 3] >> 1, 0, i - n);
    }
  }
  dropChunk(cx: number, cz: number) { const k = chunkKey(cx, cz); this.blockTicks.delete(k); this.fluidTicks.delete(k); this.pistons.dropChunk(cx, cz); }
  /** LevelChunkTicks.pack: the pending ticks of a chunk in the format unpackTicks reads (delays relative to now) */
  packTicks(cx: number, cz: number): Int32Array | null {
    const k = chunkKey(cx, cz), out: number[] = [];
    const add = (c: ChunkTicks | undefined, fluid: number) => { if (c) for (const t of c.heap.slice().sort((p, q) => p.sub - q.sub)) out.push(t.x, t.y, t.z, (t.trigger - this.gameTime) * 2 + fluid, t.type); };
    add(this.blockTicks.get(k), 0); add(this.fluidTicks.get(k), 1);
    return out.length ? Int32Array.from(out) : null;
  }
  pendingTicks(): number { let n = 0; for (const c of this.blockTicks.values()) n += c.heap.length; for (const c of this.fluidTicks.values()) n += c.heap.length; return n; }
  private runTicks(map: Map<number, ChunkTicks>, max: number, run: (t: Tick) => void): number {
    const now = this.gameTime, queue: ChunkTicks[] = [];
    for (const c of map.values()) { const h = c.peek(); if (h && h.trigger <= now && this.store.ticking(c.cx, c.cz)) queue.push(c); }
    if (!queue.length) return 0;
    const byHead = (a: ChunkTicks, b: ChunkTicks) => intraOrder(a.peek()!, b.peek()!);
    queue.sort(byHead);
    const todo: Tick[] = [];
    while (todo.length < max && queue.length) {
      const top = queue.shift()!; todo.push(top.poll()!);
      const next = queue.length ? queue[0].peek()! : null;
      while (todo.length < max) { const cur = top.peek(); if (!cur || cur.trigger > now || (next && intraOrder(cur, next) > 0)) break; top.poll(); todo.push(cur); }
      const nx = top.peek();
      if (nx && nx.trigger <= now && todo.length < max) { let i = 0; while (i < queue.length && byHead(queue[i], top) <= 0) i++; queue.splice(i, 0, top); }
    }
    const block = map === this.blockTicks;
    if (block) { this.running = todo; this.runIdx = 0; }
    for (let i = 0; i < todo.length; i++) { if (block) this.runIdx = i + 1; run(todo[i]); }
    if (block) { this.running = []; this.runIdx = 0; }
    for (const [k, c] of map) if (!c.heap.length) map.delete(k);
    return todo.length;
  }
  /** Level.blockEvent */
  blockEvent(x: number, y: number, z: number, block: number, a: number, b: number) {
    const k = x + ',' + y + ',' + z + ',' + block + ',' + a + ',' + b;
    if (this.eventKeys.has(k)) return;
    this.eventKeys.add(k); this.events.push({ x, y, z, block, a, b, k });
  }
  /** ServerLevel.runBlockEvents: events queued while these run are handled in the same pass */
  private runBlockEvents() {
    if (!this.events.length) return;
    let later: BlockEvent[] | null = null;
    while (this.events.length) {
      const e = this.events.shift()!; this.eventKeys.delete(e.k);
      if (!this.store.ticking(e.x >> 4, e.z >> 4)) { (later ??= []).push(e); continue; }
      const s = this.get(e.x, e.y, e.z);
      if (this.sb[s] === e.block) { const h = this.triggerH[e.block]; if (h) h(s, e.x, e.y, e.z, e.a, e.b); }
    }
    if (later) for (const e of later) { this.events.push(e); this.eventKeys.add(e.k); }
  }
  pendingEvents(): number { return this.events.length; }
  /**
   * One game tick up to the entities (ServerLevel.tick): scheduled block ticks, fluid ticks, what the caller does per chunk
   * (random ticks), block events, then the falling blocks. Block entities follow with tickBlockEntities, after the entities.
   */
  tick(chunkTick?: () => void, debug = false) {
    this.gameTime++; this.handlingTick = true;
    // (a debug world runs no block or fluid ticks)
    if (!debug) {
      this.stats.blockTicks += this.runTicks(this.blockTicks, 65536, (t) => { const s = this.get(t.x, t.y, t.z); if (this.sb[s] === t.type) { const h = this.tickH[t.type]; if (h) h(s, t.x, t.y, t.z); } });
      this.stats.fluidTicks += this.runTicks(this.fluidTicks, 65536, (t) => { const s = this.get(t.x, t.y, t.z), fs = this.fl[s]; if (fluidType(fs) === t.type) this.fluidTickAt(t.x, t.y, t.z, s, fs); });
    }
    if (chunkTick) chunkTick();
    this.runBlockEvents();
    this.handlingTick = false;
    if (this.entities.length) { for (const e of this.entities) this.tickFalling(e); this.entities = this.entities.filter((e) => !e.dead); }
  }
  /** Level.tickBlockEntities: the blocks that pistons are moving */
  tickBlockEntities() { this.pistons.tickAll(); }

  // ---------------- falling blocks (FallingBlock.tick, FallingBlockEntity)
  /** FallingBlock.isFree */
  private isFree(s: number): boolean { const fl = this.info.flags[s]; return (fl & (F.AIR | F.LIQUID | F.REPLACEABLE)) !== 0 || this.rules.tag('fire')[s] === 1; }
  /** CoralBlock.scanForWater and BaseCoralPlantTypeBlock.scanForWater: water on some side (a plant or fan in water holds its own) */
  coralWet(s: number, x: number, y: number, z: number, plant: boolean): boolean {
    if (plant && this.blocks.get(s, 'waterlogged') === 'true') return true;
    for (let d = 0; d < 6; d++) if ((this.fluid(x + DX[d], y + DY[d], z + DZ[d]) & 3) === WATER) return true;
    return false;
  }
  /** `force`: FallingBlockEntity.fall itself, whatever is below (a scaffold that lost its hold) */
  private startFalling(s: number, x: number, y: number, z: number, force = false): FallingEntity | null {
    if ((!force && !this.isFree(this.get(x, y - 1, z))) || y < MIN_Y) return null;
    const b = this.blocks, state = b.hasProp(s, 'waterlogged') ? b.with(s, 'waterlogged', 'false') : s;
    this.setBlock(x, y, z, this.legacyBlock(this.fl[s]), 3);
    const e: FallingEntity = { x: x + 0.5, y, z: z + 0.5, ox: x + 0.5, oy: y, oz: z + 0.5, vx: 0, vy: 0, vz: 0, state, time: 0, onGround: false, dead: false };
    this.entities.push(e); return e;
  }
  /** FallingBlockEntity.fall: the block turns into a falling block where it is, whatever is under it */
  fallingBlock(s: number, x: number, y: number, z: number): FallingEntity | null { return this.startFalling(s, x, y, z, true); }
  /** Entity.move for a box without step height: returns the movement that is possible */
  collideBox(box: number[], mx: number, my: number, mz: number): [number, number, number] {
    const info = this.info, boxes: number[] = [], E = 1.0e-7;
    const x0 = Math.floor(Math.min(box[0], box[0] + mx) - E) - 1, x1 = Math.floor(Math.max(box[3], box[3] + mx) + E) + 1;
    const y0 = Math.floor(Math.min(box[1], box[1] + my) - E) - 1, y1 = Math.floor(Math.max(box[4], box[4] + my) + E) + 1;
    const z0 = Math.floor(Math.min(box[2], box[2] + mz) - E) - 1, z1 = Math.floor(Math.max(box[5], box[5] + mz) + E) + 1;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const st = this.get(x, y, z), sh = info.collision[st]; if (sh === 0) { if (info.moving[st]) this.pistons.boxes(x, y, z, boxes, info.noClip); continue; }
      const a = info.shapes[sh];
      for (let i = 0; i < a.length; i += 6) boxes.push(x + a[i], y + a[i + 1], z + a[i + 2], x + a[i + 3], y + a[i + 4], z + a[i + 5]);
    }
    borderBoxes(box, [Math.min(box[0], box[0] + mx), Math.min(box[1], box[1] + my), Math.min(box[2], box[2] + mz), Math.max(box[3], box[3] + mx), Math.max(box[4], box[4] + my), Math.max(box[5], box[5] + mz)], boxes);
    const bb = box.slice(), res: [number, number, number] = [0, 0, 0], mv = [mx, my, mz];
    for (const ax of Math.abs(mx) < Math.abs(mz) ? [1, 2, 0] : [1, 0, 2]) {
      let d = mv[ax]; if (Math.abs(d) < E) continue;
      const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
      for (let i = 0; i < boxes.length; i += 6) {
        if (!(bb[3 + a1] - E > boxes[i + a1] && bb[a1] + E < boxes[i + 3 + a1] && bb[3 + a2] - E > boxes[i + a2] && bb[a2] + E < boxes[i + 3 + a2])) continue;
        if (d > 0) { const nd = boxes[i + ax] - bb[3 + ax]; if (nd >= -E) d = Math.min(d, nd); }
        else { const nd = boxes[i + 3 + ax] - bb[ax]; if (nd <= E) d = Math.max(d, nd); }
      }
      if (Math.abs(d) < E) d = 0;
      res[ax] = d; bb[ax] += d; bb[ax + 3] += d;
    }
    return res;
  }
  private tickFalling(e: FallingEntity) {
    const b = this.blocks, W = 0.49;
    e.ox = e.x; e.oy = e.y; e.oz = e.z;
    e.time++;
    e.vy -= 0.04;
    const m = this.collideBox([e.x - W, e.y, e.z - W, e.x + W, e.y + 0.98, e.z + W], e.vx, e.vy, e.vz);
    e.x += m[0]; e.y += m[1]; e.z += m[2];
    const hx = m[0] !== e.vx, hz = m[2] !== e.vz, vert = m[1] !== e.vy;
    e.onGround = vert && e.vy < 0;
    // Entity.checkFallDamage and FallingBlockEntity.causeFallDamage: a falling anvil hurts what it lands on, two points
    // a block (forty at most), and may take some damage itself (AnvilBlock.falling sets that up)
    if (m[1] < 0) e.fall = (e.fall ?? 0) - Math.fround(m[1]);
    if (e.onGround) {
      const fall = e.fall ?? 0, name = b.name(e.state);
      // Entity.checkFallDamage: GameEvent.HIT_GROUND with the block it came down on
      if (fall > 0) this.gameEvent?.('hit_ground', e.x, e.y, e.z, null, this.get(Math.floor(e.x), Math.floor(e.y - 1.0e-5), Math.floor(e.z)));
      const anvil = name === 'anvil' || name === 'chipped_anvil' || name === 'damaged_anvil';
      if (fall > 0 && (anvil || e.hurt)) {
        const dist = Math.ceil(fall - 1);
        if (dist >= 0) {
          const hurt = e.hurt ?? { perBlock: 2, max: 40, type: 'falling_anvil' }, dmg = Math.min(Math.floor(Math.fround(dist * hurt.perBlock)), hurt.max);
          this.onFallingHurt?.([e.x - W, e.y, e.z - W, e.x + W, e.y + 0.98, e.z + W], dmg, hurt.type);
          if (anvil && dmg > 0 && this.random.nextFloat() < 0.05 + dist * 0.05) {
            if (name === 'damaged_anvil') e.cancelDrop = true;
            else e.state = b.with(b.id(name === 'anvil' ? 'chipped_anvil' : 'damaged_anvil'), 'facing', b.get(e.state, 'facing')!);
          }
        }
      }
      e.fall = 0;
    }
    if (hx) e.vx = 0; if (hz) e.vz = 0; if (vert) e.vy = 0;
    // Entity.handlePortal: through a portal into another dimension (the game takes it there); one that went to or from the
    // End settles here all the same this tick (forceTickAfterTeleportToDuplicate), so it may leave its block behind as well
    if (this.onFallingPortal && this.onFallingPortal(e) === 'gone') return;
    const px = Math.floor(e.x), py = Math.floor(e.y), pz = Math.floor(e.z);
    const concrete = this.info.isA(b.name(e.state), 'ConcretePowderBlock'), stuck = concrete && (this.fluid(px, py, pz) & 3) === WATER;
    if (!e.onGround && !stuck) {
      // (one that falls for too long, or out of the world, drops its item: event 2013)
      if ((e.time > 100 && (py <= MIN_Y || py > TOP_Y - 1)) || e.time > 600) { e.dead = true; this.event(2013, px, py, pz, e.state); }
    } else {
      const cur = this.get(px, py, pz);
      e.vx *= 0.7; e.vy *= -0.5; e.vz *= 0.7;
      if (b.name(cur) !== 'moving_piston' && e.cancelDrop) { e.dead = true; this.event(2012, px, py, pz, e.state); }
      else if (b.name(cur) !== 'moving_piston') {
        e.dead = true;
        const mayReplace = (this.info.flags[cur] & F.REPLACEABLE) !== 0;
        const keepsFalling = this.isFree(this.get(px, py - 1, pz)) && (!concrete || !stuck);
        if (py >= MIN_Y && py < TOP_Y && mayReplace && this.rules.canSurvive(e.state, px, py, pz, this) && !keepsFalling) {
          let s = e.state;
          if (b.hasProp(s, 'waterlogged') && (this.fl[cur] & 7) === 5) s = b.with(s, 'waterlogged', 'true');
          if (this.setBlock(px, py, pz, s, 3)) {
            // Fallable.onLand: concrete powder hardens when it lands in water
            if (concrete) { const touches = (this.fl[cur] & 3) === WATER || this.shapes.update(s, px, py, pz, UP, this.get(px, py + 1, pz), this, null, null) !== s; if (touches) this.setBlock(px, py, pz, b.id(b.name(s).replace('_powder', '')), 3); }
            this.event(2010, px, py, pz, s);
          } else this.event(2011, px, py, pz, e.state);
        } else this.event(2011, px, py, pz, e.state);
      }
    }
    e.vx *= 0.98; e.vy *= 0.98; e.vz *= 0.98;
  }

  // ---------------- Level.setBlock
  /** flags: 1 neighbours, 2 clients, 16 known shape, 32 no drops, 512 skip onPlace (Block.UPDATE_*) */
  setBlock(x: number, y: number, z: number, s: number, flags = 3, limit = 512): boolean {
    if (y < MIN_Y || y >= TOP_Y) return false;
    const old = this.store.get(x, y, z);
    if (old === s) return false;
    if (!this.store.set(x, y, z, s)) return false;
    this.stats.sets++;
    const sb = this.sb, changed = sb[old] !== sb[s];
    // (a copper chest or statue that weathers, is scraped or waxed stays the same block entity: shouldChangedStateKeepBlockEntity)
    if (changed && (this.info.flags[old] & F.BLOCK_ENTITY) !== 0 && !(this.keepBE[sb[s]] !== 0 && this.keepBE[sb[s]] === this.keepBE[sb[old]])) {
      // a block that a piston was moving loses its entity; with side effects the entity ends its move first
      if (this.pistons.isMoving(old)) this.pistons.blockReplaced(x, y, z, (flags & 256) === 0);
      else if ((flags & 256) === 0) this.event(EV_BE_REMOVED, x, y, z, old);
    }
    // LevelChunk.setBlockState: the old block tells its neighbours (also when a piston takes it away), then the new one arrives
    if (changed && (flags & 65) !== 0) {
      const h = this.removeH[sb[old]];
      if (h) { const was = this.movedByPiston; this.movedByPiston = (flags & 64) !== 0; try { h(old, x, y, z); } finally { this.movedByPiston = was; } }
      if (sb[this.store.get(x, y, z)] !== sb[s]) return false;
    }
    if ((flags & 512) === 0) { const h = this.onPlaceH[sb[s]]; if (h) h(s, x, y, z, old); }
    if (this.store.get(x, y, z) !== s) return true;
    if ((flags & 1) !== 0) { this.updateNeighborsAt(x, y, z, sb[old]); if (this.analogH[sb[s]]) this.updateNeighbourForOutputSignal(x, y, z, sb[s]); }
    if ((flags & 16) === 0 && limit > 0) {
      const nf = flags & -34;
      const io = this.indirectH[sb[old]]; if (io) io(old, x, y, z, nf, limit - 1);
      for (const d of UPDATE_SHAPE_ORDER) this.neighborShapeChanged(OPP[d], x + DX[d], y + DY[d], z + DZ[d], s, nf, limit - 1);
      const inw = this.indirectH[sb[s]]; if (inw) inw(s, x, y, z, nf, limit - 1);
    }
    return true;
  }
  /** FeatureFlags.REDSTONE_EXPERIMENTS: updates carry orientations and redstone wire takes the experimental evaluator */
  redstoneExperiments = false;
  /**
   * ExperimentalRedstoneUtils.initialOrientation: a random orientation (from the level's random) leaning left, with the up
   * and front given (-1: as it came); -1 without the experiment
   */
  initialOrientation(front = -1, up = -1): number {
    if (!this.redstoneExperiments) return -1;
    let o = orientation.withSideBias(orientation.random((n) => this.random.nextIntB(n)), O_LEFT);
    if (up >= 0) o = orientation.withUp(o, up);
    if (front >= 0) o = orientation.withFront(o, front);
    return o;
  }
  /**
   * Level.updateNeighborsAt: neighborChanged for the six blocks around a position. Without an orientation given, the
   * experimental redstone makes one of its own (ServerLevel.updateNeighborsAt)
   */
  updateNeighborsAt(x: number, y: number, z: number, block: number, o?: number) { this.addAndRun({ kind: 0, x, y, z, dir: 0, ns: 0, flags: 0, limit: 0, block, idx: 0, skip: -1, o: o ?? this.initialOrientation() }); }
  updateNeighborsAtExceptFromFacing(x: number, y: number, z: number, block: number, skip: number, o = -1) { this.addAndRun({ kind: 0, x, y, z, dir: 0, ns: 0, flags: 0, limit: 0, block, idx: NEIGHBOR_ORDER[0] === skip ? 1 : 0, skip, o }); }
  /** LecternBlock.updateBelow: the block under a lectern hears of it (facing away from where the lectern faces) */
  lecternBelow(s: number, x: number, y: number, z: number) {
    const f = this.blocks.get(s, 'facing'), d = f ? DIRN.indexOf(f) : -1;
    this.updateNeighborsAt(x, y - 1, z, this.sb[s], this.initialOrientation(d >= 0 ? OPP[d] : -1, UP));
  }
  /** Level.neighborChanged for one position */
  neighborChanged(x: number, y: number, z: number, block: number, o = -1) { this.addAndRun({ kind: 2, x, y, z, dir: 0, ns: 0, flags: 0, limit: 0, block, idx: 0, skip: -1, o }); }
  /** Level.neighborChanged(state, pos, ...): one position, with the state the caller saw (FullNeighborUpdate) */
  neighborChangedWith(s: number, x: number, y: number, z: number, block: number, o = -1) { this.addAndRun({ kind: 3, x, y, z, dir: 0, ns: s, flags: 0, limit: 0, block, idx: 0, skip: -1, o }); }
  /** LevelAccessor.neighborShapeChanged: the block at (x, y, z) hears that its neighbour in direction dir is now ns */
  neighborShapeChanged(dir: number, x: number, y: number, z: number, ns: number, flags: number, limit: number) { this.addAndRun({ kind: 1, x, y, z, dir, ns, flags, limit, block: 0, idx: 0, skip: -1, o: -1 }); }
  /** Level.updateNeighbourForOutputSignal: comparators next to a measurable block, also behind one solid block */
  updateNeighbourForOutputSignal(x: number, y: number, z: number, block: number) {
    const comparator = this.blocks.has('comparator') ? this.blocks.block('comparator') : -1;
    for (const d of HORIZONTAL) {
      let rx = x + DX[d], rz = z + DZ[d], st = this.get(rx, y, rz);
      if (this.sb[st] !== comparator) { if (!(this.info.flags[st] & F.CONDUCTOR)) continue; rx += DX[d]; rz += DZ[d]; st = this.get(rx, y, rz); if (this.sb[st] !== comparator) continue; }
      this.addAndRun({ kind: 3, x: rx, y, z: rz, dir: 0, ns: st, flags: 0, limit: 0, block, idx: 0, skip: -1, o: -1 });
    }
  }
  /** ServerLevel.updateNeighboursOnBlockSet: what the setblock and fill commands do after they changed a block */
  updateNeighboursOnBlockSet(x: number, y: number, z: number, old: number) {
    const now = this.get(x, y, z), sb = this.sb;
    if (sb[old] !== sb[now]) { const h = this.removeH[sb[old]]; if (h) h(old, x, y, z); }
    this.updateNeighborsAt(x, y, z, sb[now]);
    if (this.analogH[sb[now]]) this.updateNeighbourForOutputSignal(x, y, z, sb[now]);
  }
  /** BlockState.affectNeighborsAfterRemoval */
  affectNeighborsAfterRemoval(s: number, x: number, y: number, z: number, movedByPiston: boolean) {
    const h = this.removeH[this.sb[s]]; if (!h) return;
    const was = this.movedByPiston; this.movedByPiston = movedByPiston;
    try { h(s, x, y, z); } finally { this.movedByPiston = was; }
  }
  /** BlockState.updateNeighbourShapes: the six neighbours hear that the block at (x, y, z) is now s */
  updateNeighbourShapes(s: number, x: number, y: number, z: number, flags: number, limit = 512) { for (const d of UPDATE_SHAPE_ORDER) this.neighborShapeChanged(OPP[d], x + DX[d], y + DY[d], z + DZ[d], s, flags, limit - 1); }
  /** BlockState.updateIndirectNeighbourShapes (redstone wire and its diagonal neighbours) */
  updateIndirectNeighbourShapes(s: number, x: number, y: number, z: number, flags: number, limit = 512) { const h = this.indirectH[this.sb[s]]; if (h) h(s, x, y, z, flags, limit - 1); }
  /** Level.removeBlock: the fluid of the block stays */
  /**
   * DragonEggBlock.teleport: up to a thousand tries at a spot within 15 blocks across and 7 up or down that is air on
   * something; level event 2015 draws the trail of portal particles
   */
  eggTeleport(s: number, x: number, y: number, z: number) {
    const r = this.random;
    for (let i = 0; i < 1000; i++) {
      const tx = x + r.nextIntB(16) - r.nextIntB(16), ty = y + r.nextIntB(8) - r.nextIntB(8), tz = z + r.nextIntB(16) - r.nextIntB(16);
      if (ty < MIN_Y || ty >= TOP_Y) continue;
      if (!(this.info.flags[this.get(tx, ty, tz)] & F.AIR) || this.info.flags[this.get(tx, ty - 1, tz)] & F.AIR) continue;
      // (inside the world border)
      if (!blockWithin(tx, tz)) continue;
      this.event(2015, x, y, z, ((tx - x + 16) << 10) | ((ty - y + 8) << 5) | (tz - z + 16));
      this.setBlock(tx, ty, tz, s, 2); this.removeBlock(x, y, z);
      return;
    }
  }
  removeBlock(x: number, y: number, z: number): boolean { return this.setBlock(x, y, z, this.legacyBlock(this.fl[this.get(x, y, z)]), 3); }
  /** Block.dropResources */
  dropResources(s: number, x: number, y: number, z: number) { this.event(EV_DROPS, x, y, z, s); }
  /** Writer for shape code that sets blocks directly */
  set(x: number, y: number, z: number, s: number): boolean { return this.setBlock(x, y, z, s, 3); }
  destroyBlock(x: number, y: number, z: number, drop: boolean, limit = 512): boolean {
    const s = this.get(x, y, z);
    if (this.info.flags[s] & F.AIR) return false;
    this.event(2001, x, y, z, s);
    if (drop) this.dropResources(s, x, y, z);
    const done = this.setBlock(x, y, z, this.legacyBlock(this.fl[s]), 3, limit);
    // Level.destroyBlock: GameEvent.BLOCK_DESTROY, by whoever broke it
    if (done) this.gameEvent?.('block_destroy', x + 0.5, y + 0.5, z + 0.5, this.actor, s);
    return done;
  }
  // CollectingNeighborUpdater: updates caused while another update runs wait until that one has finished
  private addAndRun(u: Update) {
    const was = this.count > 0, over = this.count >= 1000000;
    this.count++;
    if (!over) { if (was) this.added.push(u); else this.stack.push(u); }
    if (was) return;
    try {
      while (this.stack.length || this.added.length) {
        for (let i = this.added.length - 1; i >= 0; i--) this.stack.push(this.added[i]);
        this.added.length = 0;
        const top = this.stack[this.stack.length - 1];
        while (this.added.length === 0) { if (!this.runNext(top)) { this.stack.pop(); break; } }
      }
    } finally { this.stack.length = 0; this.added.length = 0; this.count = 0; }
  }
  private runNext(u: Update): boolean {
    if (u.kind >= 2) {
      // one position; kind 3 keeps the state it saw when the update was queued (FullNeighborUpdate)
      if (u.y >= MIN_Y && u.y < TOP_Y) { const s = u.kind === 3 ? u.ns : this.store.get(u.x, u.y, u.z), h = this.neighborH[this.sb[s]]; if (h) h(s, u.x, u.y, u.z, u.block, u.o); }
      return false;
    }
    if (u.kind === 1) {
      if (u.y < MIN_Y || u.y >= TOP_Y) return false;
      const cur = this.store.get(u.x, u.y, u.z);
      // (UPDATE_SKIP_SHAPE_UPDATE_ON_WIRE: what the experimental wire sets leaves the shapes of other wires alone)
      if ((u.flags & 128) !== 0 && this.sb[cur] === this.wireBlock) return false;
      // BeehiveBlock.updateShape: fire next to a hive drives its bees out
      if (this.sb[u.ns] === this.fireBlock && this.hiveBlocks.has(this.sb[cur])) this.event(EV_HIVE_FIRE, u.x, u.y, u.z, 0);
      const ns = this.shapes.update(cur, u.x, u.y, u.z, u.dir, u.ns, this, this, this.random);
      if (ns !== cur) {
        if (this.info.flags[ns] & F.AIR) this.destroyBlock(u.x, u.y, u.z, (u.flags & 32) === 0, u.limit);
        else this.setBlock(u.x, u.y, u.z, ns, u.flags & -33, u.limit);
      }
      return false;
    }
    const d = NEIGHBOR_ORDER[u.idx++], x = u.x + DX[d], y = u.y + DY[d], z = u.z + DZ[d];
    // (MultiNeighborUpdate: with the redstone experiment each neighbour hears the update facing it)
    let o = -1;
    if (this.redstoneExperiments) { if (u.o < 0) u.o = this.initialOrientation(u.skip >= 0 ? OPP[u.skip] : -1, -1); o = orientation.withFront(u.o, d); }
    if (y >= MIN_Y && y < TOP_Y) { const s = this.store.get(x, y, z), h = this.neighborH[this.sb[s]]; if (h) h(s, x, y, z, u.block, o); }
    if (u.idx < 6 && NEIGHBOR_ORDER[u.idx] === u.skip) u.idx++;
    return u.idx < 6;
  }

  // ---------------- fluids
  /** FluidState.createLegacyBlock */
  legacyBlock(fs: number): number {
    if (fs === 0) return this.AIR;
    const b = this.blocks, bi = (fs & 3) === WATER ? this.WATER_BLOCK : this.LAVA_BLOCK;
    const level = (fs & 4) !== 0 ? 0 : 8 - Math.min(fs >> 4, 8) + ((fs & 8) !== 0 ? 8 : 0);
    return b.base[bi] + level;
  }
  /** Shapes.mergedFaceOccludes for two collision shapes that meet at the face `dir` of the first */
  private mergedFaceOccludes(a: number, c: number, dir: number): boolean {
    if (a === 1 || c === 1) return true;
    const key = (a * 4096 + c) * 8 + dir; let r = this.occl.get(key);
    if (r !== undefined) return r;
    const positive = (dir & 1) === 1, first = positive ? a : c, second = positive ? c : a;
    const ax = dir >> 1 === 0 ? 1 : dir >> 1 === 1 ? 2 : 0, u = ax === 0 ? 1 : 0, v = ax === 2 ? 1 : 2;
    const rects: number[] = [];
    const A = this.info.shapes[first], B = this.info.shapes[second];
    if (first !== 0) for (let i = 0; i < A.length; i += 6) if (A[i + 3 + ax] >= 1 - 1e-6) rects.push(A[i + u], A[i + v], A[i + 3 + u], A[i + 3 + v]);
    if (second !== 0) for (let i = 0; i < B.length; i += 6) if (B[i + ax] <= 1e-6) rects.push(B[i + u], B[i + v], B[i + 3 + u], B[i + 3 + v]);
    r = false;
    if (rects.length) {
      const us = new Set<number>([0, 1]), vs = new Set<number>([0, 1]);
      for (let i = 0; i < rects.length; i += 4) { us.add(rects[i]); us.add(rects[i + 2]); vs.add(rects[i + 1]); vs.add(rects[i + 3]); }
      const ul = [...us].sort((p, q) => p - q), vl = [...vs].sort((p, q) => p - q);
      r = true;
      outer: for (let i = 0; i + 1 < ul.length; i++) for (let k = 0; k + 1 < vl.length; k++) {
        const cu = (ul[i] + ul[i + 1]) / 2, cv = (vl[k] + vl[k + 1]) / 2; let inside = false;
        for (let q = 0; q < rects.length; q += 4) if (cu > rects[q] && cu < rects[q + 2] && cv > rects[q + 1] && cv < rects[q + 3]) { inside = true; break; }
        if (!inside) { r = false; break outer; }
      }
    }
    this.occl.set(key, r); return r;
  }
  private canPassThroughWall(dir: number, sourceState: number, targetState: number): boolean {
    const ts = this.info.collision[targetState]; if (ts === 1) return false;
    const ss = this.info.collision[sourceState]; if (ss === 1) return false;
    if (ss === 0 && ts === 0) return true;
    return !this.mergedFaceOccludes(ss, ts, dir);
  }
  private canHoldAnyFluid(s: number): boolean { return this.container[s] !== 0 || this.washed[s] === 1; }
  /** canHoldSpecificFluid: containers only accept source water */
  private canHoldSpecific(s: number, type: number): boolean { const c = this.container[s]; return c === 0 ? true : c === 1 && type === 1; }
  private canMaybePassThrough(kind: number, sourceState: number, dir: number, testState: number, testFluid: number): boolean {
    return !((testFluid & 3) === kind && (testFluid & 4) !== 0) && this.canHoldAnyFluid(testState) && this.canPassThroughWall(dir, sourceState, testState);
  }
  private isWaterHole(kind: number, topState: number, bottomState: number): boolean {
    if (!this.canPassThroughWall(DOWN, topState, bottomState)) return false;
    return (this.fl[bottomState] & 3) === kind ? true : this.canHoldAnyFluid(bottomState) && this.canHoldSpecific(bottomState, kind * 2);
  }
  private height(fs: number, x: number, y: number, z: number): number { return (this.fluid(x, y + 1, z) & 3) === (fs & 3) ? 1.0 : f((fs >> 4) / 9.0); }
  /** FluidState.canBeReplacedWith(level, pos, other, direction); newKind 0 = empty */
  private canBeReplacedWith(fs: number, x: number, y: number, z: number, newKind: number, dir: number): boolean {
    const kind = fs & 3;
    if (kind === 0) return true;
    if (kind === WATER) return dir === DOWN && newKind !== WATER;
    return this.height(fs, x, y, z) >= f(0.44444445) && newKind === WATER;
  }
  /** FlowingFluid.getNewLiquid */
  private newLiquid(kind: number, x: number, y: number, z: number, state: number): number {
    let highest = 0, sources = 0;
    for (const d of HORIZONTAL) {
      const rs = this.get(x + DX[d], y, z + DZ[d]), rf = this.fl[rs];
      if ((rf & 3) === kind && this.canPassThroughWall(d, state, rs)) { if (rf & 4) sources++; highest = Math.max(highest, rf >> 4); }
    }
    if (sources >= 2 && this.convertsToSource(kind)) {
      const bs = this.get(x, y - 1, z), bf = this.fl[bs];
      if ((this.info.flags[bs] & F.SOLID) !== 0 || ((bf & 3) === kind && (bf & 4) !== 0)) return source(kind);
    }
    const as = this.get(x, y + 1, z), af = this.fl[as];
    if (af !== 0 && (af & 3) === kind && this.canPassThroughWall(UP, state, as)) return flowing(kind, 8, true);
    const amount = highest - this.dropOff(kind);
    return amount <= 0 ? 0 : flowing(kind, amount, false);
  }
  /** FlowingFluid.spreadTo, with LavaFluid's stone on top of water */
  private spreadTo(kind: number, x: number, y: number, z: number, state: number, dir: number, target: number) {
    if (kind === LAVA && dir === DOWN && (this.fluid(x, y, z) & 3) === WATER) {
      if (this.liquidBlock[state]) this.setBlock(x, y, z, this.blocks.id('stone'), 3);
      this.event(1501, x, y, z);
      return;
    }
    if (this.container[state] !== 0) { this.placeLiquid(x, y, z, state, target); return; }
    // (26.4) what the fluid washes away breaks like a mined block: particles, sound and drops (lava fizzes first)
    if (!(this.info.flags[state] & F.AIR)) { if (kind === LAVA) this.event(1501, x, y, z); this.destroyBlock(x, y, z, true); }
    this.setBlock(x, y, z, this.legacyBlock(target), 3);
  }
  /** SimpleWaterloggedBlock.placeLiquid */
  placeLiquid(x: number, y: number, z: number, state: number, fs: number): boolean {
    if (this.container[state] !== 1 || this.blocks.get(state, 'waterlogged') !== 'false' || fluidType(fs) !== 1) return false;
    this.setBlock(x, y, z, this.blocks.with(state, 'waterlogged', 'true'), 3);
    this.scheduleFluidTick(x, y, z, 1, TICK_DELAY[WATER]);
    // DriedGhastBlock.placeLiquid: with a sound of its own
    if (this.blocks.name(state) === 'dried_ghast') this.sound('block.dried_ghast.place_in_water', x, y, z);
    return true;
  }
  private slopeDistance(kind: number, x: number, y: number, z: number, pass: number, from: number, state: number, ctx: SpreadContext): number {
    let lowest = 1000;
    for (const d of HORIZONTAL) {
      if (d === from) continue;
      const tx = x + DX[d], tz = z + DZ[d], ts = ctx.state(tx, y, tz), tf = this.fl[ts];
      if (!(this.canMaybePassThrough(kind, state, d, ts, tf) && this.canHoldSpecific(ts, kind * 2))) continue;
      if (ctx.hole(tx, y, tz)) return pass;
      if (pass < this.slopeFind(kind)) { const v = this.slopeDistance(kind, tx, y, tz, pass + 1, OPP[d], ts, ctx); if (v < lowest) lowest = v; }
    }
    return lowest;
  }
  /** FlowingFluid.getSpread: new fluid per direction, in enum order (north, south, west, east) */
  private getSpread(kind: number, x: number, y: number, z: number, state: number): number[] {
    let lowest = 1000; const result = [0, 0, 0, 0, 0, 0], present = [false, false, false, false, false, false]; let ctx: SpreadContext | null = null;
    for (const d of HORIZONTAL) {
      const tx = x + DX[d], tz = z + DZ[d], ts = this.get(tx, y, tz), tf = this.fl[ts];
      if (!this.canMaybePassThrough(kind, state, d, ts, tf)) continue;
      const nf = this.newLiquid(kind, tx, y, tz, ts);
      if (!this.canHoldSpecific(ts, fluidType(nf))) continue;
      ctx ??= new SpreadContext(this, kind);
      const dist = ctx.hole(tx, y, tz) ? 0 : this.slopeDistance(kind, tx, y, tz, 1, OPP[d], ts, ctx);
      if (dist < lowest) present.fill(false);
      if (dist <= lowest) { if (this.canBeReplacedWith(tf, tx, y, tz, nf & 3, d)) { result[d] = nf; present[d] = true; } lowest = dist; }
    }
    const out: number[] = [];
    for (let d = 2; d < 6; d++) if (present[d]) out.push(d, result[d]);
    return out;
  }
  private spreadToSides(kind: number, x: number, y: number, z: number, fs: number, state: number) {
    let neighbor = (fs >> 4) - this.dropOff(kind);
    if (fs & 8) neighbor = 7;
    if (neighbor <= 0) return;
    const spreads = this.getSpread(kind, x, y, z, state);
    for (let i = 0; i < spreads.length; i += 2) { const d = spreads[i], nx = x + DX[d], nz = z + DZ[d]; this.spreadTo(kind, nx, y, nz, this.get(nx, y, nz), d, spreads[i + 1]); }
  }
  /** FlowingFluid.spread */
  private spread(kind: number, x: number, y: number, z: number, state: number, fs: number) {
    if (fs === 0) return;
    const bs = this.get(x, y - 1, z), bf = this.fl[bs];
    if (this.canMaybePassThrough(kind, state, DOWN, bs, bf)) {
      const nb = this.newLiquid(kind, x, y - 1, z, bs);
      if (this.canBeReplacedWith(bf, x, y - 1, z, nb & 3, DOWN) && this.canHoldSpecific(bs, fluidType(nb))) {
        this.spreadTo(kind, x, y - 1, z, bs, DOWN, nb);
        let srcs = 0; for (const d of HORIZONTAL) { const tf = this.fluid(x + DX[d], y, z + DZ[d]); if ((tf & 3) === kind && (tf & 4) !== 0) srcs++; }
        if (srcs >= 3) this.spreadToSides(kind, x, y, z, fs, state);
        return;
      }
    }
    if ((fs & 4) !== 0 || !this.isWaterHole(kind, state, bs)) this.spreadToSides(kind, x, y, z, fs, state);
  }
  /** FlowingFluid.tick (FluidState.tick) */
  fluidTickAt(x: number, y: number, z: number, state: number, fs: number) {
    const kind = fs & 3;
    if ((fs & 4) === 0) {
      const nf = this.newLiquid(kind, x, y, z, this.get(x, y, z));
      let delay = this.fluidDelay(kind);
      // LavaFluid.getSpreadDelay: rising lava is slow three times out of four
      if (kind === LAVA && nf !== 0 && (fs & 8) === 0 && (nf & 8) === 0 && this.height(nf, x, y, z) > this.height(fs, x, y, z) && this.random.nextIntB(4) !== 0) delay *= 4;
      if (nf === 0) { fs = 0; state = this.AIR; this.setBlock(x, y, z, state, 3); }
      else if (nf !== fs) { fs = nf; state = this.legacyBlock(nf); this.setBlock(x, y, z, state, 3); this.scheduleFluidTick(x, y, z, fluidType(nf), delay); }
    }
    this.spread(kind, x, y, z, state, fs);
  }
  /** SpreadContext.isHole helper */
  holeAt(kind: number, x: number, y: number, z: number, state: number): boolean { return this.isWaterHole(kind, state, this.get(x, y - 1, z)); }

  // ---------------- liquid blocks and bubble columns
  private bubbleCanOccupy(s: number): boolean {
    if (this.sb[s] === this.bubble) return true;
    const fs = this.fl[s];
    return this.rules.fluidIn(fs, 'bubble_column_can_occupy') && this.liquidBlock[s] === 1 && (fs & 4) !== 0 && fs >> 4 >= 8;
  }
  private shouldBubbleOccupy(s: number): boolean { const fs = this.fl[s]; return this.rules.fluidIn(fs, 'bubble_column_can_occupy') && (fs & 4) !== 0 && fs >> 4 >= 8; }
  /** BubbleColumnBlock.updateColumn */
  private updateColumn(x: number, y: number, z: number, occupy: number, below: number) {
    if (!this.bubbleCanOccupy(occupy)) return;
    const b = this.blocks;
    let col: number;
    if (this.sb[below] === this.bubble) col = below;
    else if (this.pushUp[below]) col = b.id('bubble_column', { drag: 'false' });
    else if (this.dragDown[below]) col = b.id('bubble_column', { drag: 'true' });
    else col = this.sb[occupy] === this.bubble ? b.id('water') : occupy;
    this.setBlock(x, y, z, col, 2);
    for (let py = y + 1; this.bubbleCanOccupy(this.get(x, py, z)); py++) if (!this.setBlock(x, py, z, col, 2)) return;
  }
  /**
   * LiquidBlock.shouldSpreadLiquid: lava touching water hardens on the spot; (26.4) water beside blue ice freezes into brittle
   * ice
   */
  private shouldSpreadLiquid(s: number, x: number, y: number, z: number): boolean {
    if ((this.fl[s] & 3) === WATER) {
      for (const [dx, dz] of [[0, 1], [-1, 0], [0, -1], [1, 0]]) if (this.blocks.name(this.get(x + dx, y, z + dz)) === 'blue_ice') { this.setBlock(x, y, z, this.blocks.id('brittle_ice'), 3); return false; }
      return true;
    }
    if ((this.fl[s] & 3) !== LAVA) return true;
    const b = this.blocks, soulSoil = b.name(this.get(x, y - 1, z)) === 'soul_soil';
    for (const d of LAVA_CONTACT) {
      const nx = x + DX[d], ny = y + DY[d], nz = z + DZ[d], ns = this.get(nx, ny, nz);
      if ((this.fl[ns] & 3) === WATER) { this.setBlock(x, y, z, b.id((this.fluid(x, y, z) & 4) !== 0 ? 'obsidian' : 'cobblestone'), 3); this.event(1501, x, y, z); return false; }
      if (soulSoil && b.name(ns) === 'blue_ice') { this.setBlock(x, y, z, b.id('basalt'), 3); this.event(1501, x, y, z); return false; }
    }
    return true;
  }
  private liquidChanged(s: number, x: number, y: number, z: number) {
    if (this.shouldSpreadLiquid(s, x, y, z)) this.scheduleFluidTick(x, y, z, fluidType(this.fl[s]), this.fluidDelay(this.fl[s] & 3));
    if (this.shouldBubbleOccupy(s)) { const below = this.get(x, y - 1, z); if (this.dragDown[below] || this.pushUp[below]) this.scheduleBlockTick(x, y, z, this.sb[s], 20); }
  }

  /**
   * SpongeBlock.tryAbsorbWater: a breadth-first walk from the sponge over the water around it (BlockPos.breadthFirstTraversal,
   * six steps deep, 65 blocks at most) that takes the water away; the sponge turns wet if it took any
   */
  private absorbWater(x0: number, y0: number, z0: number) {
    const b = this.blocks, queue: number[] = [x0, y0, z0, 0], seen = new Set<string>();
    let count = 0;
    for (let qi = 0; qi < queue.length; qi += 4) {
      const x = queue[qi], y = queue[qi + 1], z = queue[qi + 2], depth = queue[qi + 3], k = x + ',' + y + ',' + z;
      if (seen.has(k)) continue;
      seen.add(k);
      if (x !== x0 || y !== y0 || z !== z0) {
        const s = this.get(x, y, z);
        if ((this.fl[s] & 3) !== WATER) continue;
        if (!this.pickupWater(s, x, y, z)) {
          if (this.liquidBlock[s]) this.setBlock(x, y, z, this.AIR, 3);
          else {
            const n = b.name(s);
            if (n !== 'kelp' && n !== 'kelp_plant' && n !== 'seagrass' && n !== 'tall_seagrass') continue;
            this.dropResources(s, x, y, z); this.setBlock(x, y, z, this.AIR, 3);
          }
        }
      }
      if (++count >= 65) break;
      if (depth < 6) for (let d = 0; d < 6; d++) queue.push(x + DX[d], y + DY[d], z + DZ[d], depth + 1);
    }
    if (count > 1) { this.setBlock(x0, y0, z0, b.id('wet_sponge'), 2); this.sound('block.sponge.absorb', x0, y0, z0); }
  }
  /** BucketPickup.pickupBlock for water: a source block or a bubble column goes, a waterlogged block gives up its water */
  private pickupWater(s: number, x: number, y: number, z: number): boolean {
    const b = this.blocks;
    if (b.name(s) === 'bubble_column') { this.setBlock(x, y, z, this.AIR, 11); return true; }
    if (this.liquidBlock[s]) { if (b.get(s, 'level') !== '0') return false; this.setBlock(x, y, z, this.AIR, 11); return true; }
    if (b.get(s, 'waterlogged') !== 'true') return false;
    this.setBlock(x, y, z, b.with(s, 'waterlogged', 'false'), 3);
    if (!this.rules.canSurvive(s, x, y, z, this)) this.destroyBlock(x, y, z, true);
    return true;
  }
  // ---------------- block behaviours (onPlace, neighborChanged, tick)
  private buildBehaviours() {
    const b = this.blocks, info = this.info, sb = this.sb;
    const surviveOrBreak: TickFn = (s, x, y, z) => { if (!this.rules.canSurvive(s, x, y, z, this)) this.destroyBlock(x, y, z, true); };
    // BaseCoralPlantTypeBlock.tryScheduleDieTick and the plants' and fans' tick: dead, dry, turned as it was
    const coralDies = {
      onPlace: (s: number, x: number, y: number, z: number) => { if (!this.coralWet(s, x, y, z, true)) this.scheduleBlockTick(x, y, z, sb[s], 60 + this.random.nextIntB(40)); },
      tick: (s: number, x: number, y: number, z: number) => {
        if (this.coralWet(s, x, y, z, true)) return;
        let d = b.with(b.id('dead_' + b.name(s)), 'waterlogged', 'false'); if (b.hasProp(s, 'facing')) d = b.with(d, 'facing', b.get(s, 'facing')!);
        this.setBlock(x, y, z, d, 2);
      },
    };
    const toDirt: TickFn = (s, x, y, z) => { this.turnToBase(s, x, y, z); };
    const r = this.random, on = (s: number, p: string) => b.get(s, p) === 'true', extra = (s: number) => info.extras[b.names[sb[s]]] ?? {};
    const pickBerries = (sound: string, lo: number, span: number): UseFn => (s, x, y, z) => {
      if (!on(s, 'berries')) return 0;
      this.onLoot?.('harvest/cave_vine', s, x, y, z);
      this.sound(sound, x, y, z, 1, lo + r.nextFloat() * span);
      const ns = b.with(s, 'berries', 'false');
      this.setBlock(x, y, z, ns, 2);
      // (CaveVines.use: GameEvent.BLOCK_CHANGE by whoever picked them)
      this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor, ns);
      return 1;
    };
    const table: Record<string, Behaviour> = {
      CraftingTableBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      StonecutterBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      DragonEggBlock: { use: (s, x, y, z) => { this.eggTeleport(s, x, y, z); return 1; } },
      EnchantingTableBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      AnvilBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      GrindstoneBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      AbstractBedBlock: { use: (s, x, y, z) => { this.event(EV_BED, x, y, z, s); return 1; } },
      AbstractFurnaceBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      BrewingStandBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      BarrelBlock: { use: (s, x, y, z) => { this.event(EV_MENU, x, y, z, s); return 1; } },
      EnderChestBlock: { use: (s, x, y, z) => { if (!(info.flags[this.get(x, y + 1, z)] & F.CONDUCTOR)) this.event(EV_MENU, x, y, z, s); return 1; } },
      // BellBlock.onHit / isProperHit: the bell rings when it is hit on a side it can swing along
      BellBlock: { use: (s, x, y, z, ctx) => {
        const face = ctx.face ?? 2, hy = ctx.hitY ?? 0.5;
        if (face < 2 || hy > 0.8124) return 0;
        const zAxis = (d: string) => d === 'north' || d === 'south', fz = zAxis(b.get(s, 'facing')!), cz = face === 2 || face === 3, at = b.get(s, 'attachment');
        if (!(at === 'floor' ? fz === cz : at === 'ceiling' ? true : fz !== cz)) return 0;
        this.event(EV_BELL, x, y, z, face); this.sound('block.bell.use', x, y, z, 2, 1); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor);
        // BellBlock.onHit: the player who rang it counts a bell_ring
        this.statBy(this.actor, 'bell_ring');
        return 1;
      } },
      // FrostedIceBlock (frost walker's ice): a few seconds after it is made it starts to melt, an age at a time (sooner with
      // fewer than four of its kind around, and only where it is bright enough), and melting brings its neighbours along;
      // one left with fewer than two neighbours of its kind melts at once
      FrostedIceBlock: {
        onPlace: (s, x, y, z) => this.scheduleBlockTick(x, y, z, sb[s], 60 + this.random.nextIntB(61)),
        tick: (s, x, y, z) => {
          // FrostedIceBlock.shouldEnvironmentIncreaseCracking: a third of the time (always with fewer than four of its kind
          // around), where it is bright enough
          if ((this.random.nextIntB(3) === 0 || this.fewerFrosted(s, x, y, z, 4)) && (this.meltLight?.(x, y, z) ?? 15) > 11 - +(b.get(s, 'age') ?? 0) - info.opacity[s] && this.slightlyMelt(s, x, y, z)) this.propagateMelting(s, x, y, z);
          else this.scheduleBlockTick(x, y, z, sb[s], 20 + this.random.nextIntB(21));
        },
        neighbor: (s, x, y, z, block) => { if (block === sb[s] && this.fewerFrosted(s, x, y, z, 2)) this.meltIce(s, x, y, z); },
      },
      // BigDripleafBlock: something standing on the leaf sets it wobbling; then it tips partly and fully (ten ticks each) and
      // comes back up five seconds later. A redstone signal holds it level
      BigDripleafBlock: {
        inside: (s, x, y, z) => {
          if (b.get(s, 'tilt') !== 'none' || !this.standing || !(this.standingY > y + Math.fround(0.6875)) || this.redstone.hasNeighborSignal(x, y, z)) return;
          this.setTilt(s, x, y, z, 'unstable', null);
        },
        tick: (s, x, y, z) => {
          if (this.redstone.hasNeighborSignal(x, y, z)) { this.resetTilt(s, x, y, z); return; }
          const t = b.get(s, 'tilt');
          if (t === 'unstable') this.setTilt(s, x, y, z, 'partial', 'block.big_dripleaf.tilt_down');
          else if (t === 'partial') this.setTilt(s, x, y, z, 'full', 'block.big_dripleaf.tilt_down');
          else if (t === 'full') this.resetTilt(s, x, y, z);
        },
        neighbor: (s, x, y, z) => { if (this.redstone.hasNeighborSignal(x, y, z)) this.resetTilt(s, x, y, z); },
      },
      // ChestBlock.isChestBlockedAt: a solid block on top keeps the lid shut
      ChestBlock: { use: (s, x, y, z) => { if (!(info.flags[this.get(x, y + 1, z)] & F.CONDUCTOR)) this.event(EV_MENU, x, y, z, s); return 1; } },
      SweetBerryBushBlock: {
        use: (s, x, y, z) => {
          if (+b.get(s, 'age')! <= 1) return 0;
          this.onLoot?.('harvest/sweet_berry_bush', s, x, y, z);
          this.sound('block.sweet_berry_bush.pick_berries', x, y, z, 1, 0.8 + r.nextFloat() * 0.4);
          const ns = b.with(s, 'age', '1');
          this.setBlock(x, y, z, ns, 2);
          this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor, ns);
          return 1;
        },
      },
      CaveVinesBlock: { use: pickBerries('block.cave_vines.pick_berries', 0.8, 0.4) }, CaveVinesPlantBlock: { use: pickBerries('block.cave_vines.pick_berries', 0.8, 0.4) },
      CandleBlock: {
        use: (s, x, y, z, ctx) => { if (!ctx.emptyHand || !on(s, 'lit')) return 0; this.setBlock(x, y, z, b.with(s, 'lit', 'false'), 11); this.sound('block.candle.extinguish', x, y, z); this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, this.actor); return 1; },
      },
      LiquidBlock: {
        onPlace: (s, x, y, z) => this.liquidChanged(s, x, y, z),
        neighbor: (s, x, y, z) => this.liquidChanged(s, x, y, z),
        tick: (s, x, y, z) => { if (this.shouldBubbleOccupy(s)) this.updateColumn(x, y, z, this.get(x, y, z), this.get(x, y - 1, z)); },
      },
      BubbleColumnBlock: { tick: (s, x, y, z) => this.updateColumn(x, y, z, s, this.get(x, y - 1, z)) },
      FallingBlock: { onPlace: (s, x, y, z) => this.scheduleBlockTick(x, y, z, sb[s], 2), tick: (s, x, y, z) => this.startFalling(s, x, y, z) },
      // CoralBlock, CoralPlantBlock, CoralFanBlock and CoralWallFanBlock: out of water (the plants and fans hold their own) a coral
      // dies three to five seconds after it was put there or something beside it changed (updateShape asks for the tick)
      CoralBlock: { tick: (s, x, y, z) => { if (!this.coralWet(s, x, y, z, false)) this.setBlock(x, y, z, b.id('dead_' + b.name(s)), 2); } },
      CoralPlantBlock: coralDies, CoralFanBlock: coralDies, CoralWallFanBlock: coralDies,
      // CreakingHeartBlock.tick (updateShape asks for it every time a neighbour changes): an uprooted heart that has its
      // logs again wakes
      CreakingHeartBlock: { tick: (s, x, y, z) => { const ns = this.heartState ? this.heartState(s, x, y, z) : s; if (ns !== s) this.setBlock(x, y, z, ns, 3); } },
      // BrushableBlock.onPlace and tick (updateShape asks for one too): the brushing settles back, and with nothing under it
      // the block falls (FallingBlockEntity.disableDrop: what it buried is lost with its block entity)
      BrushableBlock: {
        onPlace: (s, x, y, z) => this.scheduleBlockTick(x, y, z, sb[s], 2),
        tick: (s, x, y, z) => { this.brushReset?.(x, y, z); this.startFalling(this.get(x, y, z), x, y, z); },
      },
      // SnifferEggBlock: placed, it cracks a third of the way through twenty minutes (ten on moss, with specks to show it),
      // cracks again, and then hatches
      SnifferEggBlock: {
        onPlace: (s, x, y, z) => {
          const boosted = this.rules.tag('sniffer_egg_hatch_boost')[this.get(x, y - 1, z)] === 1;
          if (boosted) this.event(3009, x, y, z, 0);
          this.gameEvent?.('block_place', x + 0.5, y + 0.5, z + 0.5, null, s);
          this.scheduleBlockTick(x, y, z, sb[s], (boosted ? 12000 : 24000) / 3 + this.random.nextIntB(300));
        },
        tick: (s, x, y, z) => {
          const hatch = +(b.get(s, 'hatch') ?? 0);
          if (hatch < 2) { this.sound('block.sniffer_egg.crack', x, y, z, 0.7, 0.9 + this.random.nextFloat() * 0.2); this.setBlock(x, y, z, b.with(s, 'hatch', String(hatch + 1)), 2); }
          else { this.sound('block.sniffer_egg.hatch', x, y, z, 0.7, 0.9 + this.random.nextFloat() * 0.2); this.destroyBlock(x, y, z, false); this.onHatch?.('sniffer', x, y, z); }
        },
      },
      // DriedGhastBlock.tick (asked for by its random tick): in water it soaks up a level more, with a sound, and soaked through it
      // is gone and a ghastling floats where it was; out of water it dries out a level
      DriedGhastBlock: {
        tick: (s, x, y, z) => {
          const level = +(b.get(s, 'hydration') ?? 0);
          if (b.get(s, 'waterlogged') === 'true') {
            if (level < 3) {
              this.sound('block.dried_ghast.transition', x, y, z);
              this.setBlock(x, y, z, b.with(s, 'hydration', String(level + 1)), 2);
              this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, s);
            } else {
              // (Level.removeBlock leaves the water it held)
              this.removeBlock(x, y, z);
              const yRot = { south: 0, west: 90, north: 180, east: 270 }[b.get(s, 'facing') ?? 'north'] ?? 180;
              this.onGhastling?.(x, y, z, yRot);
            }
          } else if (level > 0) {
            this.setBlock(x, y, z, b.with(s, 'hydration', String(level - 1)), 2);
            this.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, s);
          }
        },
      },
      // EyeblossomBlock.tick: one that a neighbour of its kind set going opens or closes too
      EyeblossomBlock: { tick: (s, x, y, z) => this.eyeblossom?.(s, x, y, z, false) },
      // ScaffoldingBlock.onPlace and tick (updateShape asks for the tick too): a tick later the distance is worked out again;
      // at seven a scaffold that was already that far falls (FallingBlockEntity.fall), one that just got there breaks
      ScaffoldingBlock: {
        onPlace: (s, x, y, z) => this.scheduleBlockTick(x, y, z, sb[s], 1),
        tick: (s, x, y, z) => {
          const dist = this.rules.scaffoldDistance(x, y, z, this);
          const ns = b.with(b.with(s, 'distance', String(dist)), 'bottom', String(dist > 0 && b.name(this.get(x, y - 1, z)) !== 'scaffolding'));
          if (dist === 7) { if (b.get(s, 'distance') === '7') this.startFalling(ns, x, y, z, true); else this.destroyBlock(x, y, z, true); }
          else if (ns !== s) this.setBlock(x, y, z, ns, 3);
        },
      },
      LeavesBlock: {
        tick: (s, x, y, z) => {
          // LeavesBlock.updateDistance
          let dist = 7; const prevents = this.rules.tag('prevents_nearby_leaf_decay');
          for (let d = 0; d < 6; d++) {
            const n = this.get(x + DX[d], y + DY[d], z + DZ[d]);
            dist = Math.min(dist, (prevents[n] ? 0 : info.isA(b.name(n), 'LeavesBlock') ? +b.get(n, 'distance')! : 7) + 1);
            if (dist === 1) break;
          }
          // (26.4: set only when it changed)
          const ns = b.with(s, 'distance', String(dist));
          if (ns !== s) this.setBlock(x, y, z, ns, 3);
        },
      },
      SugarCaneBlock: { tick: surviveOrBreak }, CactusBlock: { tick: surviveOrBreak }, BambooStalkBlock: { tick: surviveOrBreak }, GrowingPlantBlock: { tick: surviveOrBreak },
      HangingMossBlock: { tick: surviveOrBreak }, BigDripleafStemBlock: { tick: surviveOrBreak }, ChorusPlantBlock: { tick: surviveOrBreak }, ChorusFlowerBlock: { tick: surviveOrBreak },
      FarmlandBlock: { tick: (s, x, y, z) => { if (!this.rules.canSurvive(s, x, y, z, this)) toDirt(s, x, y, z); } },
      PathBlock: { tick: toDirt },
      // SpongeBlock: soaks up the water around when it is placed and whenever something next to it changes
      // FrogspawnBlock: it hatches three to ten minutes after it is laid, into two to five tadpoles; without water under it, it goes
      FrogspawnBlock: {
        onPlace: (s, x, y, z) => this.scheduleBlockTick(x, y, z, sb[s], 3600 + r.nextIntB(12000 - 3600)),
        tick: (s, x, y, z) => {
          const ok = this.rules.canSurvive(s, x, y, z, this);
          this.destroyBlock(x, y, z, false);
          if (!ok) return;
          this.sound('block.frogspawn.hatch', x, y, z, 1, 1);
          // (Mth.clamp(nextDouble, 0.2, 0.8) across the block, half a block down in the water)
          const n = 2 + r.nextIntB(4), off = () => Math.min(Math.max(r.nextDouble(), 0.2), 0.8);
          for (let i = 0; i < n; i++) { const tx = x + off(), tz = z + off(), yr = 1 + r.nextIntB(360); this.onTadpole?.(tx, y - 0.5, tz, yr); }
        },
      },
      SpongeBlock: { onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) this.absorbWater(x, y, z); }, neighbor: (_s, x, y, z) => this.absorbWater(x, y, z) },
      // WetSpongeBlock.onPlace: it dries at once where water evaporates
      WetSpongeBlock: {
        onPlace: (_s, x, y, z) => {
          if (!this.waterEvaporates) return;
          this.setBlock(x, y, z, b.id('sponge'), 3); this.event(2009, x, y, z);
          this.sound('block.wet_sponge.dries', x, y, z, 1, (1 + r.nextFloat() * 0.2) * 0.7);
        },
      },
    };
    for (const more of [this.redstone.behaviours(), this.pistons.behaviours(), this.rails.behaviours(), this.fire.behaviours(), this.speleothems.behaviours(), this.shelves.behaviours()]) for (const k in more) table[k] = { ...(table[k] ?? {}), ...more[k] };
    const pick = <K extends keyof Behaviour>(cls: string[], k: K): NonNullable<Behaviour[K]> | null => { for (const c of cls) { const h = table[c]?.[k]; if (h) return h as NonNullable<Behaviour[K]>; } return null; };
    for (let i = 0; i < b.names.length; i++) {
      const cls = info.blockData.get(b.names[i])?.cls ?? [];
      this.onPlaceH.push(pick(cls, 'onPlace')); this.neighborH.push(pick(cls, 'neighbor')); this.tickH.push(pick(cls, 'tick')); this.useH.push(pick(cls, 'use'));
      this.removeH.push(pick(cls, 'onRemove')); this.insideH.push(pick(cls, 'inside')); this.indirectH.push(pick(cls, 'indirect'));
      this.signalH.push(pick(cls, 'signal')); this.directH.push(pick(cls, 'direct')); this.analogH.push(pick(cls, 'analog'));
      this.triggerH.push(pick(cls, 'trigger'));
    }
  }

  // ---------------- chunk post-processing (LevelChunk.postProcessGeneration)
  /** marks: x, y, z triples of one chunk in the order they were recorded; sections are handled bottom to top like the game does */
  postProcess(marks: ArrayLike<number>) {
    const order: number[] = [];
    for (let i = 0; i < marks.length; i += 3) order.push(i);
    order.sort((p, q) => ((marks[p + 1] - MIN_Y) >> 4) - ((marks[q + 1] - MIN_Y) >> 4) || p - q);
    for (const i of order) {
      const x = marks[i], y = marks[i + 1], z = marks[i + 2];
      if (y < MIN_Y || y >= TOP_Y) continue;
      const s = this.store.get(x, y, z), fs = this.fl[s];
      if (fs !== 0) this.fluidTickAt(x, y, z, s, fs);
      if (this.liquidBlock[s]) { const h = this.tickH[this.sb[s]]; if (h) h(s, x, y, z); }
      else { const ns = this.shapes.fromNeighbours(s, x, y, z, this, this, this.random); if (ns !== s) this.setBlock(x, y, z, ns, 276); }
    }
  }
}

/** FlowingFluid.SpreadContext: block states and hole answers cached for one spread */
class SpreadContext {
  private states = new Map<number, number>(); private holes = new Map<number, boolean>();
  constructor(private sim: Sim, private kind: number) {}
  private key(x: number, y: number, z: number) { return ((x & 1023) * 1024 + (z & 1023)) * 512 + (y - MIN_Y); }
  state(x: number, y: number, z: number): number { const k = this.key(x, y, z); let s = this.states.get(k); if (s === undefined) { s = this.sim.get(x, y, z); this.states.set(k, s); } return s; }
  hole(x: number, y: number, z: number): boolean {
    const k = this.key(x, y, z); let h = this.holes.get(k);
    if (h === undefined) { h = this.sim.holeAt(this.kind, x, y, z, this.state(x, y, z)); this.holes.set(k, h); }
    return h;
  }
}
