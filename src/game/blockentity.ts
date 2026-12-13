// Block entities: the data that some blocks keep besides their state (chest contents, a furnace and its fire).
import type { Game } from '../engine/game';
import type { ItemStack, BannerLayer } from './items';
import { Spawners, type SpawnerData } from './spawner';
import { Trials } from './trials';
import { DYE } from '../engine/special';
import { Pose } from '../engine/pose';
import type { GSource } from './vibrations';
import { fromPlain, type Compound } from './cmd/tag';
import { loadTestBlockData, loadTestInstanceData, freshTestInstance } from './gametests';
import { inPlaylistMode } from '../gen/feat/shape';

export interface BlockEntity {
  type: string; x: number; y: number; z: number;
  /** container slots (chest 27, furnace 3: ingredient, fuel, result) */ items?: (ItemStack | null)[];
  /** furnace: ticks of fire left and of the fuel item in total, cooking progress and length, the fuel's speed factor, experience waiting in the result */
  lit?: number; litTotal?: number; cook?: number; cookTotal?: number; speed?: number; xp?: number;
  /** AbstractFurnaceBlockEntity.recipesUsed: the recipes smelted since the result was last taken, and how often */
  used?: Record<string, number>;
  /** hopper: ticks until it moves the next item (TransferCooldown), and the game tick it last had its turn in */
  cooldown?: number; ticked?: number;
  /** jukebox: the song that plays (JukeboxSongPlayer) and for how many ticks it has; (26.4) the slot of the chest over it its playlist is at */
  song?: string; songTicks?: number; playlistPos?: number;
  /** RandomizableContainer: the loot table that fills the container when it is first looked into, and its seed */
  lootTable?: string; lootSeed?: string;
  /** spawner: BaseSpawner's settings and countdown */
  spawner?: SpawnerData;
  /** brewing stand: ticks of brewing left and in all, the uses left of the fuel and in all, the fuel's speed, the reagent that brews */
  brew?: number; brewTotal?: number; uses?: number; usesTotal?: number; brewSpeed?: number; reagent?: string;
  /** end gateway (TheEndGatewayBlockEntity): where it leads, whether to that very block; `cooldown` is its teleport cooldown */
  exit?: number[]; exact?: boolean;
  /** end gateway: its age in ticks (the beam of the first ten seconds); its `cooldown` after a trip is two seconds of beam */
  age?: number;
  /** beacon (BeaconBlockEntity): the levels of its pyramid, the powers chosen, the beam's sections (colour and height pairs),
   * the sections being measured and the height measured up to */
  levels?: number; primary?: string | null; secondary?: string | null; beam?: number[]; checking?: number[]; lastCheckY?: number;
  /** sign (SignBlockEntity): the text of each side, and whether it is waxed against changes */
  front?: SignText; back?: SignText; waxed?: boolean;
  /** conduit (ConduitBlockEntity): the uuid of the monster it hunts (what it saves; the rest of its state lives in Conduits) */
  conduitTarget?: string;
  /** potent sulfur (PotentSulfurBlockEntity): the seconds until a geyser turns (waitingCountdown, saved as countdown), and the
   * game time its plume started (eruptionTick, not saved) */
  countdown?: number; eruptionTick?: number;
  /** BaseContainerBlockEntity.name: the name given in an anvil, the title of its screen */
  customName?: string;
  /** BaseContainerBlockEntity and BeaconBlockEntity.lockKey (LockCode): the item predicate the main hand must match to open it */
  lock?: Record<string, unknown>;
  /** skull (SkullBlockEntity): the owner's profile (its SNBT) and the sound a note block under it makes (note_block_sound) */
  profile?: string; noteSound?: string;
  /** banner (BannerBlockEntity): the pattern layers over its base colour; item_name and rarity carried over (an ominous banner) */
  patterns?: BannerLayer[]; itemName?: string; rarity?: string;
  /** beehive (BeehiveBlockEntity): the bees inside, and the flower one of them knew */
  bees?: import('./beehive').BeeOccupant[]; flowerPos?: number[];
  /** campfire (CampfireBlockEntity): how long each of the four foods has cooked, and how long it takes */
  cookTimes?: number[]; cookTotals?: number[];
  /** chiseled bookshelf (ChiseledBookShelfBlockEntity): the slot last put into or taken from (-1: none yet) */
  last?: number;
  /**
   * creaking heart (CreakingHeartBlockEntity): the uuid of the creaking it guards, the ticks since it was last looked for
   * (ticksExisted), the ticks to its next look round, the ticks left of its call after a blow and where the call comes
   * from, and its comparator output
   */
  creaking?: string; heartAge?: number; ticker?: number; emitter?: number; emitterTarget?: number[]; signal?: number;
  /**
   * suspicious sand or gravel (BrushableBlockEntity): what is buried (once its loot is rolled), the face it is being brushed
   * from, how many brushes so far, and the ticks when the count starts to fall back and when the next brush counts
   */
  item?: ItemStack | null; hitDir?: number; brushCount?: number; brushReset?: number; brushCooldown?: number;
  /** decorated pot (DecoratedPotBlockEntity): the items on its sides (back, left, right, front; '' for none), its last wobble */
  sherds?: string[]; wobbleAt?: number; wobbleStyle?: number;
  /** trial spawner (TrialSpawnerBlockEntity): its configurations and the state of its trial */
  trial?: import('./trials').TrialData;
  /** vault (VaultBlockEntity): its config and its server and shared data */
  vault?: import('./trials').VaultData;
  /** sculk sensor and shrieker: the vibration listener's data (VibrationSystem.Data, the `listener` tag) */
  listener?: import('./vibrations').VibData;
  /** sculk sensor: the frequency of the last vibration it took in (last_vibration_frequency) */
  freq?: number;
  /** sculk shrieker: the warning level of its last shriek (warning_level) */
  warning?: number;
  /** sculk catalyst: the charge cursors of its spreader */
  cursors?: import('./sculk').Cursor[];
  /** lectern (LecternBlockEntity): the page its book (in `item`) is open at */
  page?: number;
  /** shelf (ShelfBlockEntity.align_items_to_bottom): the items stand on its bottom instead of floating in its middle */
  alignBottom?: boolean;
  /** crafter (CrafterBlockEntity): the slots switched off (a bit each), and the ticks it still shows that it crafts */
  disabled?: number; craftTicks?: number;
  /** command block (CommandBlockEntity) */
  cb?: import('./commandblocks').CommandBlockData;
  /** structure block (StructureBlockEntity): its fields */
  sb?: import('./structureblocks').StructureData;
  /** jigsaw block (JigsawBlockEntity): its fields */
  jig?: import('./jigsaws').JigsawData;
  /** test block (TestBlockEntity): its mode, message and whether it is powered */
  tb?: import('./gametests').TestBlockData;
  /** test instance block (TestInstanceBlockEntity): its data and error markers */
  ti?: import('./gametests').TestInstanceData;
}
/**
 * CampfireBlock.makeParticles: a puff of the campfire's smoke (higher and longer lived over a signal fire) somewhere over the
 * fire, and, when it is smoking more, a little plain smoke too
 */
export function campfireSmoke(fx: { spawn(kind: string, x: number, y: number, z: number, xa?: number, ya?: number, za?: number): void }, x: number, y: number, z: number, signal: boolean, smoking: boolean) {
  const R = Math.random, side = () => (R() < 0.5 ? 1 : -1);
  fx.spawn(signal ? 'campfire_signal_smoke' : 'campfire_cosy_smoke', x + 0.5 + (R() / 3) * side(), y + R() + R(), z + 0.5 + (R() / 3) * side(), 0, 0.07, 0);
  if (smoking) fx.spawn('smoke', x + 0.5 + (R() / 4) * side(), y + 0.4, z + 0.5 + (R() / 4) * side(), 0, 0.005, 0);
}
/**
 * SignText: four lines (formatted text: a line's component may give it colours and fonts of its own), the dye they are
 * written in and whether they glow; `raw`, the lines' components as they came (SNBT) and what they came to, so that a line
 * still as it came goes back as it was
 */
export interface SignText { lines: string[]; color: string; glow: boolean; raw?: { snbt: string; text: string }[] }
/** BeaconBlockEntity.BEACON_EFFECTS: the powers by the level they need */
export const BEACON_EFFECTS = [['speed', 'haste'], ['resistance', 'jump_boost'], ['strength'], ['regeneration']];
/** BeaconBlockEntity.validateEffects: the secondary power only with four levels, each within the pyramid's levels, the
 * secondary being regeneration or the primary again */
export function validBeaconEffects(primary: string | null, secondary: string | null, levels: number): boolean {
  if (secondary && levels < 4) return false;
  const need = (e: string | null) => { if (!e) return 0; const i = BEACON_EFFECTS.findIndex((l) => l.includes(e)); return i < 0 ? Infinity : i + 1; };
  const pl = need(primary), sl = need(secondary);
  if (pl > levels || sl > levels) return false;
  return pl >= 4 ? false : sl === 0 || sl >= 4 || primary === secondary;
}
/** a brewing recipe (BrewingRecipe): the bottle it takes (with its potion), the reagent, what it turns the bottle into */
interface Brew { input: string; potions: string[] | null; reagent: string; out: ItemStack }
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
/** block class to block entity type and slot count */
const KINDS: [string, string, number][] = [['AbstractBannerBlock', 'banner', 0], ['BeehiveBlock', 'beehive', 0], ['ShulkerBoxBlock', 'shulker_box', 27], ['SignBlock', 'sign', 0], ['BeaconBlock', 'beacon', 0], ['EndGatewayBlock', 'gateway', 0], ['BrewingStandBlock', 'brewing', 5], ['ChestBlock', 'chest', 27], ['BarrelBlock', 'barrel', 27], ['AbstractFurnaceBlock', 'furnace', 3], ['DispenserBlock', 'dispenser', 9], ['HopperBlock', 'hopper', 5], ['DaylightDetectorBlock', 'daylight', 0], ['JukeboxBlock', 'jukebox', 1], ['SpawnerBlock', 'spawner', 0], ['CampfireBlock', 'campfire', 4], ['ChiseledBookShelfBlock', 'chiseled_bookshelf', 6], ['CreakingHeartBlock', 'creaking_heart', 0], ['BrushableBlock', 'brushable', 0], ['DecoratedPotBlock', 'decorated_pot', 1], ['TrialSpawnerBlock', 'trial_spawner', 0], ['VaultBlock', 'vault', 0], ['SculkSensorBlock', 'sculk_sensor', 0], ['SculkShriekerBlock', 'sculk_shrieker', 0], ['SculkCatalystBlock', 'sculk_catalyst', 0], ['LecternBlock', 'lectern', 0], ['ShelfBlock', 'shelf', 3], ['CrafterBlock', 'crafter', 9], ['CopperGolemStatueBlock', 'copper_golem_statue', 0], ['CommandBlock', 'command_block', 0], ['StructureBlock', 'structure_block', 0], ['JigsawBlock', 'jigsaw', 0], ['TestBlock', 'test_block', 0], ['TestInstanceBlock', 'test_instance_block', 0], ['ConduitBlock', 'conduit', 0], ['PotentSulfurBlock', 'potent_sulfur', 0],
  // (the block entities that keep little or nothing here but are block entities all the same, for /data and names)
  ['EnchantingTableBlock', 'enchanting_table', 0], ['AbstractSkullBlock', 'skull', 0], ['BellBlock', 'bell', 0], ['EnderChestBlock', 'ender_chest', 0], ['EndPortalBlock', 'end_portal', 0], ['ComparatorBlock', 'comparator', 0]];

export class BlockEntities {
  private map = new Map<string, BlockEntity>();
  private cooking = new Map<string, Map<string, { id: string; result: ItemStack; time: number; xp: number } | null>>();
  constructor(private game: Game) {}
  kindOf(state: number): [string, number] | null {
    const g = this.game, name = g.blocks.name(state);
    for (const [cls, type, n] of KINDS) if (g.info.isA(name, cls)) return [type, n];
    return null;
  }
  get(x: number, y: number, z: number): BlockEntity | null { return this.map.get(key(x, y, z)) ?? null; }
  /** the block entity of the block at a position, created empty when the block should have one */
  ensure(x: number, y: number, z: number): BlockEntity | null {
    const k = key(x, y, z); let e = this.map.get(k);
    const kind = this.kindOf(this.game.world.getState(x, y, z));
    if (!kind) return null;
    if (!e || e.type !== kind[0]) { e = { type: kind[0], x, y, z, items: new Array(kind[1]).fill(null) }; this.map.set(k, e); this.added(e); }
    // (a suspicious block rolls its loot when it is first brushed, with the brush and the player)
    if (e.lootTable && e.type !== 'brushable') this.unpack(e);
    return e;
  }
  /** the block entity of the block at a position (made empty when it should have one), its loot table not rolled */
  ensureRaw(x: number, y: number, z: number): BlockEntity | null {
    const k = key(x, y, z); let e = this.map.get(k);
    const kind = this.kindOf(this.game.world.getState(x, y, z)); if (!kind) return null;
    if (!e || e.type !== kind[0]) { e = { type: kind[0], x, y, z, items: new Array(kind[1]).fill(null) }; this.map.set(k, e); this.added(e); }
    return e;
  }
  /** RandomizableContainer.unpackLootTable: the loot table rolls once, the first time anything looks at the items */
  /** a player opens what is looked at (RandomizableContainer.unpackLootTable is told who) */
  byPlayer = false;
  private unpack(e: BlockEntity) {
    const t = e.lootTable!, seed = BigInt(e.lootSeed ?? '0'); delete e.lootTable; delete e.lootSeed;
    // GENERATE_LOOT for the player who opened it
    if (this.byPlayer) this.game.advancements.containerLoot(t);
    const loot = this.game.survival.loot, n = e.items?.length ?? 27;
    const items = loot.fill(short(t), seed, n, { state: this.game.world.getState(e.x, e.y, e.z), x: e.x, y: e.y, z: e.z, tool: null, entity: false });
    e.items = e.items ?? new Array(n).fill(null);
    for (let i = 0; i < n; i++) if (!e.items[i] && items[i]) e.items[i] = items[i];
    this.game.world.markUnsaved(e.x, e.z);
  }
  /** the block entities a structure placed with a new chunk: containers keep their loot table for later */
  fromStructure(list: { x: number; y: number; z: number; nbt: any; prev?: BlockEntity }[]) {
    for (const be of list) {
      const kind = this.kindOf(this.game.world.getState(be.x, be.y, be.z)); if (!kind) continue;
      const e: BlockEntity = { type: kind[0], x: be.x, y: be.y, z: be.z, items: new Array(kind[1]).fill(null) };
      const nbt = be.nbt ?? {};
      if (nbt.LootTable) { e.lootTable = String(nbt.LootTable); e.lootSeed = String(nbt.LootTableSeed ?? '0'); }
      // SpawnerBlockEntity: the mob of its spawn data (BaseSpawner.setEntityId)
      if (kind[0] === 'spawner') { const id = nbt.SpawnData?.entity?.id; e.spawner = Spawners.create(typeof id === 'string' ? id.replace(/^minecraft:/, '') : null); }
      if (kind[0] === 'gateway' && Array.isArray(nbt.exit_portal)) { e.exit = nbt.exit_portal.slice(0, 3); e.exact = !!nbt.ExactTeleport; }
      // TrialSpawnerBlockEntity and VaultBlockEntity.loadAdditional: their configurations
      if (kind[0] === 'trial_spawner') e.trial = Trials.createTrial(nbt);
      if (kind[0] === 'vault') e.vault = Trials.createVault(nbt);
      // SculkSensorBlockEntity and SculkShriekerBlockEntity.loadAdditional: the last frequency, the warning level
      if (kind[0] === 'sculk_sensor' && typeof nbt.last_vibration_frequency === 'number') e.freq = nbt.last_vibration_frequency;
      if (kind[0] === 'sculk_shrieker' && typeof nbt.warning_level === 'number') e.warning = nbt.warning_level;
      // BannerBlockEntity.loadAdditional: the patterns of a template's banner (an end city's, a village's)
      // DecoratedPotBlockEntity.loadAdditional: the sherds on its sides
      if (kind[0] === 'decorated_pot' && nbt.sherds && typeof nbt.sherds === 'object') { const sd = (k: string) => { const v = nbt.sherds[k]; return short(String(typeof v === 'string' ? v : v?.id ?? '')); }; e.sherds = [sd('back'), sd('left'), sd('right'), sd('front')]; }
      if (kind[0] === 'banner' && Array.isArray(nbt.patterns)) e.patterns = nbt.patterns.filter((l: any) => l && typeof l.pattern === 'string').map((l: any) => ({ pattern: short(l.pattern), color: String(l.color ?? 'white') }));
      // BeehiveDecorator: the bees of a new nest
      if (kind[0] === 'beehive' && Array.isArray(nbt.bees)) e.bees = nbt.bees;
      // ShelfBlockEntity.loadAdditional: items standing on the shelf's bottom
      if (kind[0] === 'shelf' && nbt.align_items_to_bottom) e.alignBottom = true;
      // CommandBlockEntity.loadAdditional: the command, its output and whether it is powered and always active
      if (kind[0] === 'command_block') this.game.commandBlocks.load(e, nbt, be.prev?.cb);
      // StructureBlockEntity.loadAdditional: a template's structure block (a data marker) keeps its fields
      if (kind[0] === 'structure_block') this.game.structureBlocks.load(e, fromPlain(nbt) as Compound);
      // JigsawBlockEntity.loadAdditional: a jigsaw kept by a jigsaw block's Generate keeps its joint
      if (kind[0] === 'jigsaw') this.game.jigsaws.load(e, fromPlain(nbt) as Compound);
      // TestBlockEntity and TestInstanceBlockEntity.loadAdditional
      if (kind[0] === 'test_block' && !nbt.__t) e.tb = loadTestBlockData(fromPlain(nbt) as Compound);
      if (kind[0] === 'test_instance_block' && !nbt.__t) e.ti = loadTestInstanceData(fromPlain(nbt) as Compound, freshTestInstance());
      // what the template's container holds (the potions in an end ship's brewing stand)
      if (Array.isArray(nbt.Items) && e.items) for (const it of nbt.Items) {
        const slot = it?.Slot ?? -1; if (typeof it?.id !== 'string' || slot < 0 || slot >= e.items.length) continue;
        const st: ItemStack = { id: it.id.replace(/^minecraft:/, ''), count: it.count ?? 1 }, pc = it.components?.['minecraft:potion_contents'];
        if (pc) st.potion = String(typeof pc === 'string' ? pc : pc.potion ?? 'water').replace(/^minecraft:/, '');
        e.items[slot] = st;
      }
      // (the data of a template of the world or of a pack, as it was kept: BlockEntity.loadWithComponents)
      if (nbt.__t) this.game.loadTemplateData(e, nbt);
      this.map.set(key(be.x, be.y, be.z), e); this.added(e); this.game.world.markUnsaved(be.x, be.z);
    }
  }
  /** the entity of a block that went without its side effects (UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS): gone, nothing spilled */
  discard(x: number, y: number, z: number) {
    const k = key(x, y, z), e = this.map.get(k); if (!e) return;
    this.map.delete(k);
    if (e.type === 'sculk_sensor' || e.type === 'sculk_shrieker' || e.type === 'sculk_catalyst') this.game.sculk.removed(e);
    if (e.song) this.game.recordEvent(e.x, e.y, e.z, null);
    this.changedAt(x, z);
  }
  /** BlockInput.place: data given to the block's own entity (BlockEntity.loadWithComponents): it takes the data's place, nothing spills */
  loadNbt(x: number, y: number, z: number, nbt: any) {
    const k = key(x, y, z), old = this.map.get(k);
    if (old) { if (old.type === 'sculk_sensor' || old.type === 'sculk_shrieker' || old.type === 'sculk_catalyst') this.game.sculk.removed(old); this.map.delete(k); }
    this.fromStructure([{ x, y, z, nbt, prev: old }]);
  }
  /** a block entity kept through a change of block (a command block switched to another kind) */
  put(e: BlockEntity) { this.map.set(key(e.x, e.y, e.z), e); this.added(e); }
  /** BlockEntity.setLevel: the listeners of the sculk blocks are there as soon as their block entity is */
  private added(e: BlockEntity) { if (e.type === 'sculk_sensor' || e.type === 'sculk_shrieker' || e.type === 'sculk_catalyst') this.game.sculk.attach(e); }
  /** BlockEntity.setChanged: the chunk has something to save, and comparators next to the block read it again */
  changed(e: BlockEntity) {
    const g = this.game; g.world.markUnsaved(e.x, e.z);
    g.sim.updateNeighbourForOutputSignal(e.x, e.y, e.z, g.blocks.stateBlock[g.world.getState(e.x, e.y, e.z)]);
  }
  /** something that no comparator sees changed (the fire of a furnace burning down) */
  private touch(e: BlockEntity) { this.game.world.markUnsaved(e.x, e.z); }
  /** BlockEntity.preRemoveSideEffects: the block is gone, its contents spill out (Containers.dropContents) */
  removed(x: number, y: number, z: number, old = -1) {
    const k = key(x, y, z), e = this.map.get(k); if (!e) return;
    if (e.lootTable && e.type !== 'brushable') this.unpack(e);
    // SculkShriekerBlockEntity.preRemoveSideEffects: broken while it shrieks, it still answers
    if (e.type === 'sculk_shrieker' && old >= 0) this.game.sculk.preRemove(e, old);
    this.map.delete(k);
    if (e.type === 'sculk_sensor' || e.type === 'sculk_shrieker' || e.type === 'sculk_catalyst') { this.game.sculk.removed(e); this.changedAt(x, z); return; }
    // BeaconBlockEntity.setRemoved
    if (e.type === 'beacon') this.game.sounds.play('block.beacon.deactivate', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    // JukeboxBlockEntity: the disc jumps out on top and the music stops (setRemoved)
    if (e.type === 'jukebox') { this.jukeboxPop(e); this.game.recordEvent(e.x, e.y, e.z, null); this.changedAt(x, z); return; }
    // LecternBlockEntity.preRemoveSideEffects: the book drops in front of it
    if (e.type === 'lectern') { if (old >= 0) this.game.books.dropBook(e, old); this.changedAt(x, z); return; }
    // CreakingHeartBlockEntity.preRemoveSideEffects: its creaking crumbles
    if (e.type === 'creaking_heart') { this.game.hearts.removeProtector(e); return; }
    // a shulker box keeps what it holds: it went into the box that dropped (or into nothing)
    if (e.type === 'shulker_box') { this.changedAt(x, z); return; }
    const g = this.game, ents = g.survival.entities, R = Math.random, tri = (mode: number, dev: number) => mode + dev * (R() - R());
    for (const s of e.items ?? []) {
      if (!s) continue;
      const px = x + R() * 0.75 + 0.125, py = y + R() * 0.75 + 0.125, pz = z + R() * 0.75 + 0.125;
      while (s.count > 0) { const n = Math.min(s.count, Math.floor(R() * 21) + 10); s.count -= n; ents.spawn(px, py, pz, { ...s, count: n }, tri(0, 0.11485000171139836), tri(0.2, 0.11485000171139836), tri(0, 0.11485000171139836)); }
    }
    // AbstractFurnaceBlockEntity.getRecipesToAwardAndPopExperience: the stored points as orbs at the middle of the block
    if (e.xp) { let n = Math.floor(e.xp); if (e.xp - n > 0 && Math.random() < e.xp - n) n++; g.survival.orbs.award(x + 0.5, y + 0.5, z + 0.5, n); }
    this.changedAt(x, z);
  }
  private changedAt(x: number, z: number) { this.game.world.markUnsaved(x, z); }
  /** everything in a chunk, for saving */
  pack(cx: number, cz: number): BlockEntity[] | null { const out: BlockEntity[] = []; for (const e of this.map.values()) if (e.x >> 4 === cx && e.z >> 4 === cz) out.push(e); return out.length ? out : null; }
  /** the spawners there are (drawn with their mob inside) */
  *spawnerList(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'spawner') yield e; }
  *gateways(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'gateway') yield e; }
  *beacons(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'beacon') yield e; }
  *brushables(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'brushable') yield e; }
  *shelves(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'shelf') yield e; }
  /** the trial spawners and vaults (drawn with what turns inside them) */
  *trialList(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'trial_spawner' || e.type === 'vault') yield e; }
  *signs(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'sign') yield e; }
  *structureBlocks(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'structure_block') yield e; }
  *testInstances(): Iterable<BlockEntity> { for (const e of this.map.values()) if (e.type === 'test_instance_block') yield e; }
  restore(list: unknown) {
    if (Array.isArray(list)) for (const e of list) if (e && typeof e.type === 'string') {
      // BeaconBlockEntity.loadAdditional: the powers only; the pyramid and the beam are measured again
      if (e.type === 'beacon') { e.levels = 0; delete e.beam; delete e.checking; delete e.lastCheckY; }
      this.map.set(key(e.x, e.y, e.z), e as BlockEntity); this.added(e as BlockEntity);
    }
  }
  dropChunk(cx: number, cz: number) { for (const [k, e] of this.map) if (e.x >> 4 === cx && e.z >> 4 === cz) { if (e.song) this.game.recordEvent(e.x, e.y, e.z, null); this.game.sculk?.removed(e); this.map.delete(k); } }
  clear() { this.map.clear(); this.game.sculk?.clear(); }

  // ---------------- jukeboxes (JukeboxBlockEntity and JukeboxSongPlayer)
  /** JukeboxSong.fromStack: the song of an item, if it can be played */
  songOf(s: ItemStack | null): string | null { const p = s ? this.game.itemData.get(s.id, 'jukebox_playable') : null; return p ? short(String(p)) : null; }
  /** the song's sound event, length in seconds, comparator output and title (data built by an older setup knows no songs: the disc's own sound then, at a guessed length) */
  songData(id: string | null | undefined): { sound: string; length: number; comparator: number; name: string } | null {
    if (!id) return null;
    const all = this.game.survival.gameData.jukeboxSongs;
    return all ? all[id] ?? null : { sound: 'music_disc.' + id, length: 180, comparator: 1, name: 'jukebox_song.minecraft.' + id };
  }
  /**
   * JukeboxBlockEntity.onSongChanged: (26.4) a song that stopped in playlist mode goes on with the next disc of the chest over
   * it, or plays again; the blocks around hear about the signal, comparators read again
   */
  private songChanged(e: BlockEntity) {
    const g = this.game;
    if (!e.song && this.shouldLoop(e)) this.advancePlaylist(e, true);
    g.sim.updateNeighborsAt(e.x, e.y, e.z, g.blocks.stateBlock[g.blocks.id('jukebox')]); this.changed(e);
  }
  /** JukeboxBlockEntity.isInPlaylistMode (26.4): a single chest (of jukebox_containers) with its container over the jukebox */
  private playlistMode(x: number, y: number, z: number): boolean {
    const g = this.game;
    return inPlaylistMode(g.blocks, g.info, (n) => g.sim.rules.tag(n), (a, b, c) => g.world.getState(a, b, c), x, y, z) && !!this.get(x, y + 1, z)?.items;
  }
  /** JukeboxBlockEntity.shouldLoop: a disc in it, in playlist mode */
  private shouldLoop(e: BlockEntity): boolean { return !!this.songOf(e.items?.[0] ?? null) && this.playlistMode(e.x, e.y, e.z); }
  /** JukeboxBlockEntity.findNextPlaylistPosition: the next slot after the one given (round to it again) that holds a disc */
  findNextPlaylistPos(items: (ItemStack | null)[], start: number): number | null {
    const n = items.length, from = Math.min(Math.max(start, -1), n);
    for (let off = 1; off <= n; off++) { const slot = (from + off) % n; if (this.songOf(items[slot])) return slot; }
    return null;
  }
  /**
   * JukeboxBlockEntity.tryToAdvancePlaylist: with a container over it, the next disc of it changes places with the one in the
   * jukebox (which then plays); with none, the disc there plays again if asked
   */
  private advancePlaylist(e: BlockEntity, replay: boolean) {
    const c = this.get(e.x, e.y + 1, e.z); if (!c?.items) return;
    const pos = this.findNextPlaylistPos(c.items, e.playlistPos ?? -1);
    if (pos === null) { delete e.playlistPos; if (replay) this.jukeboxSet(e, e.items![0]); return; }
    e.playlistPos = pos;
    const rec = c.items[pos]; c.items[pos] = e.items![0]; this.changed(c);
    this.jukeboxSet(e, rec);
  }
  /** JukeboxBlockEntity.setTheItem: a disc goes in and plays, or the slot is emptied and the music stops */
  jukeboxSet(e: BlockEntity, st: ItemStack | null) {
    const g = this.game, b = g.blocks; e.items![0] = st;
    // notifyItemChangedInJukebox (not when the block itself is already gone; 26.4: no block change heard for a disc that a
    // playlist puts in)
    const state = g.world.getState(e.x, e.y, e.z);
    if (g.info.isA(b.name(state), 'JukeboxBlock')) { const ns = b.with(state, 'has_record', st ? 'true' : 'false'); g.sim.setBlock(e.x, e.y, e.z, ns, 2); if (!st || !this.playlistMode(e.x, e.y, e.z)) g.vibes.atBlock('block_change', e.x, e.y, e.z, null, ns); }
    const song = this.songOf(st);
    if (song && this.songData(song)) {
      // JukeboxSongPlayer.play
      e.song = song; e.songTicks = 0; g.recordEvent(e.x, e.y, e.z, song); this.songChanged(e);
    } else this.jukeboxStop(e);
  }
  /** JukeboxSongPlayer.stop */
  private jukeboxStop(e: BlockEntity) {
    if (!e.song) return;
    // (GameEvent.JUKEBOX_STOP_PLAY: dancing allays stop)
    delete e.song; e.songTicks = 0; this.game.mobs?.gameEvent('jukebox_stop_play', e.x, e.y, e.z); this.game.recordEvent(e.x, e.y, e.z, null); this.songChanged(e);
  }
  /** JukeboxBlockEntity.popOutTheItem: the disc jumps out on top (26.4: on top of the chest of a playlist) */
  jukeboxPop(e: BlockEntity) {
    const st = e.items![0]; if (!st) return;
    const g = this.game, R = Math.random;
    this.jukeboxSet(e, null);
    if (this.playlistMode(e.x, e.y, e.z)) g.survival.entities.spawn(e.x + 0.5, e.y + Math.fround(2.2), e.z + 0.5, { ...st });
    else { const x = e.x + 0.5 + (Math.fround(R()) - 0.5) * 0.7, z = e.z + 0.5 + (Math.fround(R()) - 0.5) * 0.7; g.survival.entities.spawn(x, e.y + 1.01, z, { ...st }); }
    this.songChanged(e);
  }
  /** what the jukebox at a position tells redstone: 15 while a song plays, and the number of its disc for comparators */
  jukeboxSignal(x: number, y: number, z: number, analog: boolean): number {
    const e = this.map.get(key(x, y, z)); if (!e || e.type !== 'jukebox') return 0;
    return analog ? this.songData(this.songOf(e.items![0]))?.comparator ?? 0 : e.song ? 15 : 0;
  }
  /** JukeboxSongPlayer.tick: the song ends a second after its length; a note rises every second */
  private tickJukebox(e: BlockEntity) {
    const g = this.game, d = this.songData(e.song), t = e.songTicks ?? 0;
    const len = d ? Math.fround(Math.fround(d.length) * 20) : 0;
    if (!d || t >= Math.ceil(len) + 20) { this.jukeboxStop(e); return; }
    // (GameEvent.JUKEBOX_PLAY every second: allays within ten blocks dance)
    // (26.4: the notes rise from the chest of a playlist)
    if (t % 20 === 0) { g.mobs?.gameEvent('jukebox_play', e.x, e.y, e.z); g.effects.spawn('note', e.x + 0.5, e.y + Math.fround(1.2 + (this.shouldLoop(e) ? 1 : 0)), e.z + 0.5, Math.floor(Math.random() * 4) / 24, 0, 0); }
    e.songTicks = t + 1;
  }
  /**
   * JukeboxBlock.getTicker (26.4): with a disc in it the song plays on (or, ended in playlist mode, the next one comes); empty
   * in playlist mode it takes the next disc of the chest over it
   */
  private tickJukeboxBlock(e: BlockEntity) {
    const g = this.game, st = g.world.getState(e.x, e.y, e.z), b = g.blocks;
    if (b.get(st, 'has_record') === 'true') { if (e.song) this.tickJukebox(e); else if (this.shouldLoop(e)) this.advancePlaylist(e, true); }
    else if (b.get(st, 'playlist_mode') === 'true') this.advancePlaylist(e, false);
  }

  // ---------------- furnaces (AbstractFurnaceBlockEntity)
  private recipeType(block: string): string { return block === 'blast_furnace' ? 'blasting' : block === 'smoker' ? 'smoking' : block.endsWith('campfire') ? 'campfire_cooking' : 'smelting'; }
  /** the cooking recipe of a furnace kind for an item (RecipeManager.CachedCheck) */
  cookingRecipe(block: string, id: string): { id: string; result: ItemStack; time: number; xp: number } | null {
    const type = this.recipeType(block); let m = this.cooking.get(type);
    if (!m) { m = new Map(); this.cooking.set(type, m); }
    if (m.has(id)) return m.get(id)!;
    const sv = this.game.survival, recipes = sv.gameData.recipes; let found: { id: string; result: ItemStack; time: number; xp: number } | null = null;
    for (const rid of Object.keys(recipes).sort()) {
      const r = recipes[rid]; if (short(r.type) !== type) continue;
      if (!sv.items.matches(id, r.ingredient)) continue;
      found = { id: rid, result: { id: short(typeof r.result === 'string' ? r.result : r.result.id), count: (typeof r.result === 'string' ? 1 : r.result.count) ?? 1 }, time: r.cookingtime ?? 200, xp: r.experience ?? 0 };
      break;
    }
    m.set(id, found); return found;
  }
  /** a named or inline number from the game data (context_int_provider, context_float_provider) for a furnace block */
  private number(p: any, block: string, int: boolean): number {
    const data = this.game.survival.gameData;
    if (typeof p === 'number') return p;
    if (typeof p === 'string') return this.number(data.numbers?.[short(p)] ?? 0, block, int);
    if (!p) return 0;
    switch (short(p.type ?? 'constant')) {
      case 'constant': return p.value ?? 0;
      case 'div': { const v = this.number(p.left, block, int) / this.number(p.right, block, int); return int ? Math.trunc(v) : v; }
      case 'conditional': {
        // the only condition used for fuel is block/fast_cooking: smokers and blast furnaces
        const pred = typeof p.condition === 'string' ? data.predicates[short(p.condition)] : p.condition, list: string[] = pred?.blocks ? (Array.isArray(pred.blocks) ? pred.blocks : [pred.blocks]) : [];
        return this.number(list.some((b) => short(b) === block) ? p.on_true : p.on_false, block, int);
      }
    }
    return 0;
  }
  /** fuel burn time of an item in a furnace block (0: not a fuel) */
  burnTime(id: string, block: string): number { const f = this.game.itemData.get(id, 'cooking_fuel'); return f ? this.number(f.burn_time, block, true) : 0; }
  isFuel(id: string): boolean { return this.game.itemData.has(id, 'cooking_fuel'); }
  private totalCookTime(e: BlockEntity, block: string): number {
    const r = e.items![0] ? this.cookingRecipe(block, e.items![0]!.id) : null; if (!r) return 200;
    return (e.speed ?? 0) > 0 ? Math.ceil(r.time / e.speed!) : r.time;
  }
  /** AbstractFurnaceBlockEntity.setItem for the ingredient slot: a different item starts cooking from zero */
  ingredientChanged(e: BlockEntity) { e.cookTotal = this.totalCookTime(e, this.game.blocks.name(this.game.world.getState(e.x, e.y, e.z))); e.cook = 0; this.changed(e); }
  /** AbstractFurnaceBlockEntity.serverTick */
  private tickFurnace(e: BlockEntity) {
    const g = this.game, b = g.blocks, sv = g.survival, items = e.items!, state = g.world.getState(e.x, e.y, e.z), block = b.name(state);
    if (!g.info.isA(block, 'AbstractFurnaceBlock')) return;
    let changed = false, isLit: boolean, wasLit: boolean;
    if ((e.lit ?? 0) > 0) { wasLit = true; e.lit!--; isLit = e.lit! > 0; } else { wasLit = false; isLit = false; }
    const fuel = items[1], ing = items[0];
    if (isLit || (fuel && ing)) {
      if (ing) {
        const recipe = this.cookingRecipe(block, ing.id);
        if (recipe) {
          const out = items[2], max = sv.items.maxStack(recipe.result.id);
          const canBurn = !out || (sv.items.same(out, recipe.result) && out.count + recipe.result.count <= max);
          if (canBurn) {
            if (!isLit) {
              const time = fuel ? this.burnTime(fuel.id, block) : 0, f = fuel ? g.itemData.get(fuel.id, 'cooking_fuel') : null;
              e.lit = time; e.litTotal = time; e.speed = f ? this.number(f.speed_multiplier ?? 1, block, false) : 1;
              if ((e.cookTotal ?? 0) > 0 && (e.cook ?? 0) < e.cookTotal!) { const ratio = Math.fround((e.cook ?? 0) / e.cookTotal!); e.cookTotal = this.totalCookTime(e, block); e.cook = Math.ceil(ratio * e.cookTotal); }
              if (time > 0 && fuel) {
                // consumeFuel: a lava bucket leaves its bucket
                const rest = sv.recipes.remainder(fuel.id);
                if (--fuel.count <= 0) items[1] = rest ? { id: rest, count: 1 } : null; else if (rest) sv.entities.spawn(e.x + 0.5, e.y + 0.5, e.z + 0.5, { id: rest, count: 1 });
                isLit = true; changed = true;
              }
            }
            if (isLit) {
              e.cook = (e.cook ?? 0) + 1;
              if ((e.cookTotal ?? 0) <= 0) e.cookTotal = this.totalCookTime(e, block);
              if (e.cook >= e.cookTotal!) {
                e.cook = 0;
                if (!out) items[2] = { ...recipe.result }; else out.count += recipe.result.count;
                if (ing.id === 'wet_sponge' && items[1]?.id === 'bucket') items[1] = { id: 'water_bucket', count: 1 };
                if (--ing.count <= 0) items[0] = null;
                e.cookTotal = this.totalCookTime(e, block);
                e.xp = (e.xp ?? 0) + recipe.xp; changed = true;
                // AbstractFurnaceBlockEntity.setRecipeUsed: the recipes smelted, for whoever takes the result
                (e.used ??= {})[recipe.id] = (e.used[recipe.id] ?? 0) + 1;
              }
            } else e.cook = 0;
          } else e.cook = 0;
        }
      } else e.cook = 0;
    } else if ((e.cook ?? 0) > 0) e.cook = Math.min(Math.max(e.cook! - 2, 0), e.cookTotal ?? 0);
    if (wasLit !== isLit) { changed = true; g.sim.setBlock(e.x, e.y, e.z, b.with(state, 'lit', isLit ? 'true' : 'false'), 3); }
    if (changed) this.changed(e); else if (isLit) this.touch(e);
  }
  // ---------------- brewing stands (BrewingStandBlockEntity)
  private brews: Brew[] | null = null;
  /** the recipes were read again: the cooking and brewing lists go */
  recipesChanged() { this.cooking.clear(); this.brews = null; }
  /** the brewing recipes of the game data, in the order of their ids (RecipeManager) */
  private brewRecipes(): Brew[] {
    if (this.brews) return this.brews;
    const all = this.game.survival.gameData.recipes, list: Brew[] = [];
    for (const id of Object.keys(all).sort()) {
      const r = all[id]; if (short(String(r.type ?? '')) !== 'brewing' || !r.input || !r.reagent || !r.output) continue;
      const p = r.input.potion_contents?.potions, potion = r.output.components?.['minecraft:potion_contents']?.potion;
      const out: ItemStack = { id: short(String(r.output.id)), count: r.output.count ?? 1 }; if (potion) out.potion = short(String(potion));
      list.push({ input: String(r.input.item), potions: p === undefined ? null : (Array.isArray(p) ? p : [p]).map((x: string) => short(String(x))), reagent: String(r.reagent.item), out });
    }
    return (this.brews = list);
  }
  /** RecipeManager.getRecipeFor(BREWING): the first recipe for a bottle and a reagent */
  brewRecipe(input: ItemStack, reagent: ItemStack): Brew | null {
    const items = this.game.survival.items;
    for (const r of this.brewRecipes()) if (items.matches(input.id, r.input) && (!r.potions || (!!input.potion && r.potions.includes(input.potion))) && items.matches(reagent.id, r.reagent)) return r;
    return null;
  }
  /** RecipePropertySet.BREWING_REAGENTS: what goes into the top slot */
  isReagent(id: string): boolean { const items = this.game.survival.items; return this.brewRecipes().some((r) => items.matches(id, r.reagent)); }
  /** PotionIngredient.isPotionInput: what goes into the bottle slots (the recipes' bottles, and glass bottles) */
  isPotionInput(id: string): boolean { const items = this.game.survival.items; return this.brewRecipes().some((r) => items.matches(id, r.input)) || items.inTag(id, 'brewing_potion_inputs'); }
  /** the brewing_fuel component: blaze powder */
  isBrewingFuel(id: string): boolean { return this.game.itemData.has(id, 'brewing_fuel'); }
  /** whether any of the bottles brews with the reagent there is (BrewingStandBlockEntity.isBrewable) */
  private brewable(e: BlockEntity): boolean {
    const it = e.items!, ing = it[3]; if (!ing || !this.isReagent(ing.id)) return false;
    for (let i = 0; i < 3; i++) if (it[i] && this.brewRecipe(it[i]!, ing)) return true;
    return false;
  }
  /** Containers.dropItemStack: something falls out of the block (what a used up fuel or reagent leaves when the slot is taken) */
  private dropAt(e: BlockEntity, st: ItemStack) { const R = Math.random; this.game.survival.entities.spawn(e.x + R() * 0.75 + 0.125, e.y + R() * 0.75 + 0.125, e.z + R() * 0.75 + 0.125, st); }
  /** BrewingStandBlockEntity.doBrew: every bottle the reagent works on is turned, the reagent is used up, the stand bubbles */
  private doBrew(e: BlockEntity) {
    const g = this.game, it = e.items!, ing = it[3]!;
    for (let i = 0; i < 3; i++) { const c = it[i]; if (!c) continue; const r = this.brewRecipe(c, ing); if (r) it[i] = { ...r.out }; }
    const rest = g.survival.recipes.remainder(ing.id);
    if (--ing.count <= 0) it[3] = rest ? { id: rest, count: 1 } : null; else if (rest) this.dropAt(e, { id: rest, count: 1 });
    // level event 1035
    g.sounds.play('block.brewing_stand.brew', 1, 1, [e.x + 0.5, e.y + 0.5, e.z + 0.5]);
  }
  /** BrewingStandBlockEntity.serverTick */
  private tickBrewing(e: BlockEntity) {
    const g = this.game, b = g.blocks, it = e.items!, state = g.world.getState(e.x, e.y, e.z), name = b.name(state);
    if (!g.info.isA(name, 'BrewingStandBlock')) return;
    let changed = false;
    // a new piece of fuel is taken when the last one is used up
    const fuel = it[4], bf = fuel ? g.itemData.get(fuel.id, 'brewing_fuel') : null;
    if ((e.uses ?? 0) <= 0 && fuel && bf) {
      e.uses = this.number(bf.uses, name, true); e.usesTotal = e.uses; e.brewSpeed = this.number(bf.speed_multiplier, name, false);
      const rest = g.survival.recipes.remainder(fuel.id);
      if (--fuel.count <= 0) it[4] = rest ? { id: rest, count: 1 } : null; else if (rest) this.dropAt(e, { id: rest, count: 1 });
      changed = true;
    }
    const brewable = this.brewable(e), ing = it[3];
    if ((e.brew ?? 0) > 0) {
      e.brew!--;
      if (e.brew === 0 && brewable) this.doBrew(e);
      else if (!brewable || ing?.id !== e.reagent) e.brew = 0;
      changed = true;
    } else if (brewable && (e.uses ?? 0) > 0) {
      // twenty seconds a brew, less with a faster fuel; each brew uses up one use of the fuel
      const sp = (e.brewSpeed ?? 1) > 0 ? e.brewSpeed! : 1;
      e.uses!--; e.brew = Math.ceil(Math.fround(400 / sp)); e.brewTotal = e.brew; e.reagent = ing!.id;
      changed = true;
    }
    // the stand shows a bottle where there is one
    let shown = state; for (let i = 0; i < 3; i++) shown = b.with(shown, 'has_bottle_' + i, it[i] ? 'true' : 'false');
    if (shown !== state) g.sim.setBlock(e.x, e.y, e.z, shown, 2);
    if (changed) this.changed(e);
  }
  /**
   * BeaconBlockEntity.tick: ten blocks a tick, the beam is measured up to the surface (coloured by stained glass, stopped
   * by what blocks light, bedrock aside); every four seconds the pyramid is counted, and the powers go to the players near
   */
  private tickBeacon(e: BlockEntity) {
    const g = this.game, w = g.world, b = g.blocks, x = e.x, y = e.y, z = e.z;
    let cy: number;
    if ((e.lastCheckY ?? 0) < y) { cy = y; e.checking = []; e.lastCheckY = y - 1; } else cy = e.lastCheckY! + 1;
    const ch = (e.checking ??= []);
    const top = w.topY(x, z) + 1;
    for (let i = 0; i < 10 && cy <= top; i++) {
      const st = w.getState(x, cy, z), n = b.name(st), dye = n === 'beacon' ? 'white' : (n.match(/^(\w+?)_stained_glass(_pane)?$/)?.[1] ?? null), color = dye ? DYE[dye] ?? -1 : -1;
      if (color >= 0) {
        if (ch.length <= 2) ch.push(color, 1);
        else if (ch[ch.length - 2] === color) ch[ch.length - 1]++;
        else { const a = ch[ch.length - 2], avg = (s: number) => (((a >> s) & 255) + ((color >> s) & 255)) >> 1; ch.push((avg(16) << 16) | (avg(8) << 8) | avg(0), 1); }
      } else {
        if (!ch.length || (g.info.opacity[st] >= 15 && n !== 'bedrock')) { ch.length = 0; e.lastCheckY = top; break; }
        ch[ch.length - 1]++;
      }
      cy++; e.lastCheckY!++;
    }
    const before = e.levels ?? 0, beam = e.beam ?? [];
    if (g.sim.gameTime % 80 === 0) {
      if (beam.length) e.levels = this.beaconBase(x, y, z);
      if ((e.levels ?? 0) > 0 && beam.length) { this.beaconEffects(e); g.sounds.play('block.beacon.ambient', 1, 1, [x + 0.5, y + 0.5, z + 0.5]); }
    }
    if ((e.lastCheckY ?? 0) >= top) {
      e.lastCheckY = w.minY - 1;
      e.beam = ch.slice(); e.checking = [];
      const now = (e.levels ?? 0) > 0;
      if (before <= 0 && now) {
        g.sounds.play('block.beacon.activate', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
        // CONSTRUCT_BEACON for a player within ten blocks around, five above and nine below
        const p = g.player, pb = p.box();
        if (pb[3] > x - 10 && pb[0] < x + 10 && pb[4] > y - 9 && pb[1] < y + 5 && pb[5] > z - 10 && pb[2] < z + 10) g.advancements.constructBeacon(e.levels ?? 0);
      }
      else if (before > 0 && !now) g.sounds.play('block.beacon.deactivate', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    }
  }
  /** BeaconBlockEntity.updateBase: the full layers of beacon base blocks under it, up to four */
  private beaconBase(x: number, y: number, z: number): number {
    const g = this.game, base = (this.beaconBaseSet ??= g.blocks.stateSet(g.worldgen.blockTags['minecraft:beacon_base_blocks'] ?? []));
    let levels = 0;
    for (let step = 1; step <= 4; levels = step++) {
      const ly = y - step; if (ly < g.world.minY) break;
      for (let lx = x - step; lx <= x + step; lx++) for (let lz = z - step; lz <= z + step; lz++) if (!base[g.world.getState(lx, ly, lz)]) return levels;
    }
    return levels;
  }
  private beaconBaseSet: Uint8Array | null = null;
  /** BeaconBlockEntity.applyEffects: the players within ten blocks a level (and any height above) get its powers for a while */
  private beaconEffects(e: BlockEntity) {
    const g = this.game, sv = g.survival, lv = e.levels ?? 0, prim = e.primary ?? null, sec = e.secondary ?? null;
    if (!prim || sv.dead || sv.spectator) return;
    const r = lv * 10 + 10, dur = (9 + lv * 2) * 20, amp = lv >= 4 && prim === sec ? 1 : 0, pb = g.player.box();
    if (!(pb[3] > e.x - r && pb[0] < e.x + 1 + r && pb[5] > e.z - r && pb[2] < e.z + 1 + r && pb[4] > e.y - r && pb[1] < e.y + 1 + r + (g.world.buildTop - g.world.minY))) return;
    sv.effects.add({ id: prim, amp, dur, ambient: true, particles: true, icon: true });
    if (lv >= 4 && prim !== sec && sec) sv.effects.add({ id: sec, amp: 0, dur, ambient: true, particles: true, icon: true });
  }
  // ---------------- campfires (CampfireBlockEntity)
  /**
   * CampfireBlockEntity.placeFood: food that cooks on a campfire goes into its first free place (lit or not), with the time
   * its recipe takes; false when there is no room
   */
  placeFood(e: BlockEntity, st: ItemStack, creative: boolean, src: GSource | null = null): boolean {
    const items = e.items!;
    for (let i = 0; i < items.length; i++) {
      if (items[i]) continue;
      const r = this.cookingRecipe('campfire', st.id); if (!r) return false;
      (e.cookTotals ??= [0, 0, 0, 0])[i] = r.time; (e.cookTimes ??= [0, 0, 0, 0])[i] = 0;
      items[i] = { ...st, count: 1 }; if (!creative) st.count--;
      this.changed(e);
      this.game.vibes.atBlock('block_change', e.x, e.y, e.z, src, this.game.world.getState(e.x, e.y, e.z));
      return true;
    }
    return false;
  }
  /**
   * CampfireBlockEntity.cookTick (lit) and cooldownTick (out): food cooks a tick at a time and pops off done; on a dead fire
   * what it had cooked fades two ticks at a time. particleTick: a lit fire sends up its column of smoke now and then, and
   * what cooks on it smokes
   */
  private tickCampfire(e: BlockEntity) {
    const g = this.game, st = g.world.getState(e.x, e.y, e.z), b = g.blocks, items = e.items!, times = (e.cookTimes ??= [0, 0, 0, 0]), totals = (e.cookTotals ??= [0, 0, 0, 0]);
    if (!g.info.isA(b.name(st), 'CampfireBlock')) return;
    const lit = b.get(st, 'lit') === 'true', R = Math.random;
    let changed = false;
    if (lit) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i]; if (!it) continue;
        changed = true;
        if (++times[i] >= totals[i]) {
          const r = this.cookingRecipe('campfire', it.id), out: ItemStack = r ? { ...r.result } : it;
          // Containers.dropItemStack at the block's corner: somewhere in it, tossed up a little
          const tri = (mode: number, dev: number) => mode + dev * (R() - R());
          g.survival.entities.spawn(e.x + R() * 0.75 + 0.125, e.y + R() * 0.75, e.z + R() * 0.75 + 0.125, out, tri(0, 0.11485000171139836), tri(0.2, 0.11485000171139836), tri(0, 0.11485000171139836));
          items[i] = null;
          g.vibes.atBlock('block_change', e.x, e.y, e.z, null, st);
        }
      }
    } else for (let i = 0; i < items.length; i++) if (times[i] > 0) { changed = true; times[i] = Math.min(Math.max(times[i] - 2, 0), totals[i]); }
    if (changed) this.changed(e);
    if (!lit) return;
    // (the client's particleTick)
    const fx = g.effects, signal = b.get(st, 'signal_fire') === 'true';
    if (Math.fround(R()) < 0.11) for (let n = Math.floor(R() * 2) + 2; n > 0; n--) campfireSmoke(fx, e.x, e.y, e.z, signal, false);
    const rot = ['south', 'west', 'north', 'east'].indexOf(b.get(st, 'facing')!);
    for (let i = 0; i < items.length; i++) {
      if (!items[i] || !(Math.fround(R()) < 0.2)) continue;
      const d = (((i + rot) % 4) + 4) % 4, step = [[0, 1], [-1, 0], [0, -1], [1, 0]][d], cw = [[-1, 0], [0, -1], [1, 0], [0, 1]][d];
      const x = e.x + 0.5 - step[0] * 0.3125 + cw[0] * 0.3125, z = e.z + 0.5 - step[1] * 0.3125 + cw[1] * 0.3125;
      for (let k = 0; k < 4; k++) fx.spawn('smoke', x, e.y + 0.5, z, 0, 5.0e-4, 0);
    }
  }
  private pose = new Pose();
  /**
   * CampfireRenderer: each food lies flat over its corner of the fire, turned with the fire's facing, at three eighths
   * of its size (the FIXED item transform)
   */
  drawCampfires(cx: number, cy: number, cz: number) {
    const g = this.game, P = this.pose, b = g.blocks, out = g.effects.solid;
    for (const e of this.map.values()) {
      if (e.type !== 'campfire' || !e.items?.some((i) => i)) continue;
      const x = e.x - cx, y = e.y - cy, z = e.z - cz; if (x * x + y * y + z * z > 64 * 64) continue;
      const st = g.world.getState(e.x, e.y, e.z); if (!g.info.isA(b.name(st), 'CampfireBlock')) continue;
      const l = g.world.getLight(e.x, e.y, e.z), light = l < 0 ? 0xf0 : l, rot = ['south', 'west', 'north', 'east'].indexOf(b.get(st, 'facing')!);
      e.items.forEach((it, i) => {
        if (!it) return;
        P.reset(); P.translate(x + 0.5, y + 0.44921875, z + 0.5);
        P.rotate(1, -[0, 90, 180, 270][(i + rot) % 4]); P.rotate(0, 90); P.translate(-0.3125, -0.3125, 0); P.scale(0.375, 0.375, 0.375);
        g.hand.emitFixed(P, out, g.special.batches, it.id, light, it);
      });
    }
  }

  // ---------------- chiseled bookshelves (ChiseledBookShelfBlockEntity)
  /**
   * ChiseledBookShelfBlockEntity.setItem and removeItem: a book into a slot or out of it; the block shows which slots hold
   * one, and comparators read the slot touched last
   */
  bookshelfSet(e: BlockEntity, slot: number, st: ItemStack | null) {
    const g = this.game, b = g.blocks;
    e.items![slot] = st; e.last = slot;
    let s = g.world.getState(e.x, e.y, e.z);
    if (!g.info.isA(b.name(s), 'ChiseledBookShelfBlock')) return;
    for (let i = 0; i < 6; i++) s = b.with(s, `slot_${i}_occupied`, String(!!e.items![i]));
    g.sim.setBlock(e.x, e.y, e.z, s, 3);
    // (updateState: GameEvent.BLOCK_CHANGE with the new state)
    g.vibes.atBlock('block_change', e.x, e.y, e.z, null, s);
    this.changed(e);
  }

  tick() {
    const g = this.game, transfer = g.survival.transfer, wb = g.border;
    for (const e of this.map.values()) {
      // (LevelChunk.isTicking: nothing ticks outside the world border)
      if (!wb.within(e.x, e.z)) continue;
      if (e.type === 'brewing') this.tickBrewing(e);
      else if (e.type === 'furnace') { if ((e.lit ?? 0) > 0 || (e.cook ?? 0) > 0 || (e.items![0] && e.items![1])) this.tickFurnace(e); }
      else if (e.type === 'hopper') transfer.tickHopper(e);
      else if (e.type === 'crafter') { if (e.craftTicks) g.crafters.tick(e); }
      else if (e.type === 'jukebox') this.tickJukeboxBlock(e);
      else if (e.type === 'spawner') this.game.spawners.tick(e);
      else if (e.type === 'beacon') this.tickBeacon(e);
      else if (e.type === 'conduit') g.conduits.tick(e);
      else if (e.type === 'potent_sulfur') g.geysers.tick(e);
      else if (e.type === 'beehive') g.beehives.tick(e);
      else if (e.type === 'campfire') this.tickCampfire(e);
      else if (e.type === 'creaking_heart') this.game.hearts.tick(e);
      else if (e.type === 'trial_spawner') this.game.trials.tickSpawner(e);
      else if (e.type === 'vault') this.game.trials.tickVault(e);
      else if (e.type === 'sculk_sensor' || e.type === 'sculk_shrieker' || e.type === 'sculk_catalyst') this.game.sculk.tick(e);
      // TheEndGatewayBlockEntity.portalTick: it ages, its cooldown runs out, and every two minutes it flashes anyway
      else if (e.type === 'gateway') { const cool = (e.cooldown ?? 0) > 0; e.age = (e.age ?? 0) + 1; if (cool) e.cooldown!--; else if (e.age % 2400 === 0) e.cooldown = 40; }
      // DaylightDetectorBlock.tickEntity: a look at the sky once a second
      else if (e.type === 'daylight' && g.sim.gameTime % 20 === 0) { const st = g.world.getState(e.x, e.y, e.z); if (g.info.isA(g.blocks.name(st), 'DaylightDetectorBlock')) g.sim.redstone.daylight(st, e.x, e.y, e.z); }
    }
  }
}
