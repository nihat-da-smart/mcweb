// The commands as the game's server runs them (Commands.performPrefixedCommand over the command tree): parse with the
// game's grammar, then the stages of the chain, each source through the modifiers of /execute (a fork goes on for every
// entity it found, quietly), and the command itself for every source left. The tree is the data generator's report cut
// down to what has a command here behind it, so suggestions and errors match what runs.
import type { Game } from '../../engine/game';
import { Dispatcher, CSE, TYPES, readSelector, type CmdNode, type Ctx as ParseCtx, type Source as ParseSource } from '../brigadier';
import { selectorParser, renderText } from './text';
import { EFFECTS } from '../effects';
import { BOAT_ITEMS } from '../boats';
import { DISPLAY_TYPES } from '../displays';
import { OTHER_SUMMONABLE } from './summon';
import { DISPLAY_SLOTS } from '../scoreboard';
import { CUSTOM_STATS } from '../stats';
import { CmdError, Source, type Output, type ResultCallback } from './source';
import type { Selector } from './selector';
import type { Ent } from './ents';
import { findEntities } from './selector';

/** CommandContext: the source, and what each argument read */
export class Cmd {
  /** `isReturn`: run under /return run (ChainModifiers.isReturn): what it gives back ends the frame; `forked`: after a fork (its failures go untold) */
  constructor(readonly src: Source, private args: Map<string, { value: unknown }>, readonly input: string, readonly isReturn = false, readonly forked = false) {}
  get g(): Game { return this.src.game; }
  has(name: string) { return this.args.has(name); }
  get<T>(name: string): T { const a = this.args.get(name); if (!a) throw new Error('no argument ' + name); return a.value as T; }
  opt<T>(name: string, def: T): T { const a = this.args.get(name); return a ? (a.value as T) : def; }
  tr(key: string, ...a: (string | number)[]) { return this.g.uiAssets.tr(key, ...a); }
  /** sendSuccess of a translated message */
  ok(key: string, broadcast: boolean, ...a: (string | number)[]) { this.src.sendSuccess(() => this.tr(key, ...a), broadcast); }
  /** the text an argument was read from */
  raw(name: string): string { const a = this.args.get(name) as { start?: number; end?: number } | undefined; return a && a.start !== undefined ? this.input.slice(a.start, a.end) : ''; }
  /** a text component argument as formatted text, for this source */
  text(name: string, scoreEntity?: Ent | null): string { return renderText(this.get(name), { source: this.src, tr: (k, ...a) => this.tr(k, ...a), scoreEntity }); }
  /** a CommandSyntaxException of a translated message */
  fail(key: string, ...a: (string | number)[]): CmdError { return new CmdError(this.tr(key, ...a)); }
}
/** a command's result */
type Exec = (c: Cmd) => number;
/** CustomCommandExecutor: a command that works with the queue itself (/function, /return); it costs nothing of its own */
export type CustomExec = (c: Cmd, ctx: ExecContext, frame: Frame) => void;
/** CustomModifierExecutor: a stage that takes over the rest of the chain (return run, execute if function) */
export interface ChainState { input: string; chain: ParseCtx[]; at: number; original: Source; sources: Source[]; mods: Mods }
export type CustomMod = (s: ChainState, ctx: ExecContext, frame: Frame) => void;
selectorParser.parseSelector = (r, src) => readSelector(r, parseSource(src.game, src.perm));
type Modifier = (c: Cmd) => Source[];
const EXECS = new Map<string, Exec | CustomExec>(), CUSTOM_EXECS = new Map<string, CustomExec>();
const MODS = new Map<string, { fn?: Modifier; custom?: CustomMod; fork: boolean }>();
/** Command for the nodes at these paths (the names from the root, as the report has them) */
export function command(paths: string | string[], fn: Exec) { for (const p of ([] as string[]).concat(paths)) EXECS.set(p, fn); }
export function customCommand(paths: string | string[], fn: CustomExec) { for (const p of ([] as string[]).concat(paths)) { EXECS.set(p, fn); CUSTOM_EXECS.set(p, fn); } }
/** RedirectModifier (or a fork) for the nodes at these paths */
export function modifier(paths: string | string[], fn: Modifier, fork = false) { for (const p of ([] as string[]).concat(paths)) MODS.set(p, { fn, fork }); }
export function customModifier(paths: string | string[], fn: CustomMod, fork = false) { for (const p of ([] as string[]).concat(paths)) MODS.set(p, { custom: fn, fork }); }
/** the level each command asks for (Commands.hasPermission); 2 for those not named */
const LEVEL: Record<string, number> = { help: 0, list: 0, me: 0, msg: 0, tell: 0, w: 0, teammsg: 0, tm: 0, trigger: 0, random: 0, seed: 0, version: 0, debug: 3, publish: 4, unpublish: 4, jfr: 4, kick: 3 };
export const levelOf = (command: string) => LEVEL[command] ?? 2;

let tree: Dispatcher | null = null, registries: Record<string, string[]> = {}, loading: Promise<Dispatcher | null> | null = null;
/** the command tree (public/commands.json, made by the setup), cut down to what runs here */
export function commandTree(): Promise<Dispatcher | null> {
  return (loading ??= fetch('commands.json').then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j) return null;
    registries = j.registries ?? {}; tree = new Dispatcher(j); prune(tree); return tree;
  }).catch(() => null));
}
export const loadedTree = () => tree;
/** the ids of a registry as the command data lists them */
export const registryIds = (id: string): string[] => registries[id] ?? [];
/** the redirects that change nothing (a command's other name, execute run) */
const IDENTITY = new Set(['tp', 'xp', 'tell', 'w', 'tm', 'execute run']);
/** what has no command here behind it goes (arguments the port cannot read, nodes that run nothing and lead nowhere) */
function prune(d: Dispatcher) {
  const keep = (n: CmdNode): boolean => {
    if (n.kind === 'argument' && !TYPES[n.parser ?? '']) return false;
    n.children = n.children.filter(keep);
    n.literals = new Map(n.children.filter((c) => c.kind === 'literal').map((c) => [c.name, c])); n.args = n.children.filter((c) => c.kind === 'argument');
    if (n.kind === 'root') return true;
    n.exec = n.exec && EXECS.has(n.path);
    // (the other names of a command and execute run lead on as they are; any other redirect needs its modifier)
    if (n.redirect && !MODS.has(n.path) && !IDENTITY.has(n.path)) n.redirect = null;
    return n.exec || !!n.redirect || n.children.length > 0;
  };
  keep(d.root);
}

/** ClientSuggestionProvider and the server's own view for parsing: the names, registries and rights of a source of this level */
export function parseSource(g: Game, perm: number): ParseSource {
  const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id), short = (id: string) => id.replace(/^minecraft:/, '');
  const tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  // (the item registry, air too: `/item replace ... with air` empties a slot)
  const items = Object.keys(g.assets.items ?? {}).map(ns);
  const itemTags = Object.keys(g.survival.gameData.itemTags ?? {}).map(ns);
  const blockNames = g.blocks.names.map(ns), blockTags = Object.keys(g.worldgen.blockTags ?? {}).map(ns);
  const mobs = g.mobs.types();
  const entityTypes = registries['minecraft:entity_type'] ?? ['player', 'item', ...mobs].map(ns);
  // (SuggestSummonableEntities: every entity type but those that cannot be summoned, EntityType.Builder.noSummon)
  const summonable = (registries['minecraft:entity_type'] ?? [...mobs, 'lightning_bolt', 'end_crystal', ...BOAT_ITEMS, ...DISPLAY_TYPES, 'cushion', ...OTHER_SUMMONABLE].map(ns))
    .filter((id) => id !== 'minecraft:player' && id !== 'minecraft:fishing_bobber').map((id) => ({ id: ns(id), name: tr('entity.minecraft.' + short(id)) }));
  const regs: Record<string, () => string[]> = {
    'minecraft:entity_type': () => entityTypes,
    'minecraft:mob_effect': () => Object.keys(EFFECTS).map(ns),
    'minecraft:enchantment': () => Object.keys(g.survival.ench.defs).map(ns),
    'minecraft:timeline': () => Object.keys(g.worldgen.timelines ?? { day: 1 }).map(ns),
    'minecraft:advancement': () => [...g.advancements.nodes.keys()].map(ns),
    'minecraft:recipe': () => Object.keys(g.survival.gameData.recipes ?? {}).filter((id) => !g.survival.recipes.isSpecial(id)).map(ns),
    // (the structures, template pools and templates are the generator's: its workers tell what they have)
    'minecraft:worldgen/structure': () => g.world.structInfo?.structures ?? [],
    'minecraft:worldgen/biome': () => Object.keys(g.worldgen.biomes ?? {}).map(ns),
    'minecraft:particle_type': () => registries['minecraft:particle_type'] ?? [],
    'minecraft:sound_event': () => registries['minecraft:sound_event'] ?? [],
    'minecraft:attribute': () => registries['minecraft:attribute'] ?? [],
    // (the damage types of the world: the game's and its data packs')
    'minecraft:damage_type': () => { const d = (g.survival.gameData as { damageTypes?: Record<string, unknown> }).damageTypes; return d ? Object.keys(d).map(ns) : registries['minecraft:damage_type'] ?? []; },
    'minecraft:world_clock': () => registries['minecraft:world_clock'] ?? ['minecraft:overworld', 'minecraft:the_end'],
    'minecraft:dialog': () => registries['minecraft:dialog'] ?? [],
    'minecraft:block': () => blockNames, 'minecraft:item': () => items,
    'minecraft:loot_table': () => Object.keys(g.survival.gameData.loot ?? {}).map(ns),
    'minecraft:worldgen/feature': () => Object.keys(g.worldgen.features ?? {}).map(ns),
    'minecraft:worldgen/template_pool': () => g.world.structInfo?.pools ?? [],
    // StructureTemplateManager.listTemplates (not a registry: what /place template suggests)
    // (StructureTemplateManager.listTemplates: the world's own, the packs' and the game's)
    'minecraft:structure_template': () => g.templates.list(),
    'minecraft:item_modifier': () => Object.keys((g.survival.gameData as { itemModifiers?: Record<string, unknown> }).itemModifiers ?? {}).map(ns), 'minecraft:slot_source': () => [],
    'minecraft:predicate': () => Object.keys(g.survival.gameData.predicates ?? {}).map(ns),
    // the named numbers (ContextIntProviders, ContextFloatProviders)
    'minecraft:context_int_provider': () => Object.entries((g.survival.gameData as { numberKinds?: Record<string, string> }).numberKinds ?? {}).filter(([, k]) => k === 'int').map(([id]) => ns(id)),
    'minecraft:context_float_provider': () => Object.entries((g.survival.gameData as { numberKinds?: Record<string, string> }).numberKinds ?? {}).filter(([, k]) => k === 'float').map(([id]) => ns(id)),
    'minecraft:point_of_interest_type': () => POI_TYPES.map(ns),
    // (the game's tests and their environments, with those of the world's data packs)
    'minecraft:test_instance': () => [...g.gameTests.tests().keys()],
    'minecraft:test_environment': () => Object.keys((g.survival.gameData as { testEnvironments?: Record<string, unknown> }).testEnvironments ?? {}).map(ns),
  };
  const tags: Record<string, () => string[]> = {
    'minecraft:worldgen/structure': () => Object.keys(g.worldgen.structureTags ?? {}).map(ns),
    'minecraft:worldgen/biome': () => Object.keys(g.worldgen.biomeTags ?? {}).map(ns),
    'minecraft:entity_type': () => Object.keys(g.survival.gameData.entityTags ?? {}).map(ns),
    'minecraft:point_of_interest_type': () => Object.keys(POI_TAGS).map(ns),
    // (26.4: /effect takes a tag of effects; the game has none, a pack's)
    'minecraft:mob_effect': () => Object.keys((g.survival.gameData as { mobEffectTags?: Record<string, string[]> }).mobEffectTags ?? {}).map(ns),
  };
  const cache = new Map<string, string[]>();
  const hitText = (abs: boolean): [string, string, string] | null => {
    const h = g.hit; if (!h) return null;
    return abs ? [h.px.toFixed(2), h.py.toFixed(2), h.pz.toFixed(2)] : [String(h.x), String(h.y), String(h.z)];
  };
  const sb = g.scoreboard;
  return {
    tr, playerName: g.playerName,
    canUse: (c) => perm >= levelOf(c), features: g.datapacks.features,
    items, itemTags, blockNames, blockTags,
    blockProps: (id) => { const n = short(id); if (!id.startsWith('minecraft:') || !g.blocks.has(n)) return null; return g.blocks.props[g.blocks.block(n)]; },
    // (the registries the setup wrote and the port has no list of its own for come from the command data)
    registry: (id) => { const f = regs[id] ?? (registries[id] ? () => registries[id] : null); if (!f) return null; let l = cache.get(id); if (!l) cache.set(id, (l = f())); return l; },
    registryTags: (id) => tags[id]?.() ?? [],
    entityTypes, summonable,
    relevant: () => hitText(false), absolute: () => hitText(true),
    timeMarkers: ['day', 'midnight', 'night', 'noon'].map(ns),
    storageIds: () => g.commandStorage.keys(),
    bossbarIds: () => g.customBars.ids(), stopwatchIds: () => [...g.stopwatches.map.keys()], postEffectIds: () => g.renderer?.post?.ids() ?? [], availableSounds: () => g.sounds.availableSounds(), functionIds: () => [...(g.functionLib?.functions.keys() ?? [])], functionTags: () => [...(g.functionLib?.tags.keys() ?? [])],
    scheduleIds: () => [...new Set(g.schedule.events.map((e) => e.name))], packsEnabled: () => g.datapacks.enabled, packsAvailable: () => g.datapacks.ids().filter((p) => !g.datapacks.enabled.includes(p) && !g.datapacks.missingFlags(p).length),
    timelines: Object.keys(g.worldgen.timelines ?? { day: 1 }).map(ns),
    criteria: (id) => Object.keys(g.advancements.nodes.get(short(id))?.criteria ?? {}),
    entityTypeTags: Object.keys(g.survival.gameData.entityTags ?? {}).map(ns),
    blockEntities: new Set(g.blocks.names.filter((n) => BLOCK_ENTITY.test(n)).map(ns)),
    // (the game's three, then a data pack's: the levels of the world; a Debug Mode world has its overworld alone, with
    // what its packs add)
    dimensions: ['minecraft:overworld', ...Object.keys(g.worldgen.dims ?? {}).filter((d) => !(g.save_?.worldGen?.preset === 'debug_all_block_states' && !(g.worldgen as { overworldStem?: boolean }).overworldStem && !(g.worldgen.dims as Record<string, { generator?: string }>)[d]?.generator))],
    objectives: () => [...sb.objectives.keys()], scoreHolders: () => [...new Set([g.playerName, ...sb.holders()])], teams: () => [...sb.teams.keys()],
    criteriaNames: () => criteriaNames(g), displaySlots: DISPLAY_SLOTS,
    slotNames: () => SLOT_NAMES,
  };
}

/** PoiTypes, and the point of interest type tags */
export const POI_TYPES = ['armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'shepherd', 'toolsmith', 'weaponsmith', 'home', 'meeting', 'beehive', 'bee_nest', 'nether_portal', 'lodestone', 'test_instance', 'lightning_rod'];
export const POI_TAGS: Record<string, string[]> = {
  acquirable_job_site: ['armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'shepherd', 'toolsmith', 'weaponsmith'],
  village: ['armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'shepherd', 'toolsmith', 'weaponsmith', 'home', 'meeting'],
  bee_home: ['beehive', 'bee_nest'],
};
/** the blocks that keep data of their own (BlockEntityType.validBlocks), which a block state argument may give in braces */
const BLOCK_ENTITY = /(^|_)(chest|barrel|furnace|smoker|sign|banner|bed|skull|head|shulker_box|hopper|dispenser|dropper|brewing_stand|beacon|command_block|structure_block|jigsaw|spawner|vault|enchanting_table|end_portal|end_gateway|lectern|campfire|beehive|bee_nest|conduit|bell|jukebox|chiseled_bookshelf|crafter|decorated_pot|sculk_sensor|sculk_shrieker|sculk_catalyst|comparator|daylight_detector|suspicious_sand|suspicious_gravel|creaking_heart|shelf|test_block|test_instance_block)$/;
/** SlotRanges: the single slots a slot argument names */
const range = (p: string, n: number) => Array.from({ length: n }, (_, i) => p + i);
const SLOT_NAMES = ['contents', ...range('container.', 54), ...range('hotbar.', 9), ...range('inventory.', 27), ...range('enderchest.', 27), ...range('mob.inventory.', 8), ...range('horse.', 15),
  'weapon', 'weapon.mainhand', 'weapon.offhand', 'armor.head', 'armor.chest', 'armor.legs', 'armor.feet', 'armor.body', 'saddle', 'horse.chest', 'player.cursor', ...range('player.crafting.', 4)];
/** ObjectiveCriteria: the plain ones, the team colours, and a statistic of every kind and thing */
let criteriaCache: string[] | null = null;
function criteriaNames(g: Game): string[] {
  if (criteriaCache) return criteriaCache;
  const colors = ['black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray', 'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white'];
  const out = ['dummy', 'trigger', 'deathCount', 'playerKillCount', 'totalKillCount', 'health', 'xp', 'level', 'food', 'air', 'armor', ...colors.map((c) => 'teamkill.' + c), ...colors.map((c) => 'killedByTeam.' + c)];
  const items = Object.keys(g.assets.items ?? {}).filter((i) => i !== 'air'), types = registries['minecraft:entity_type'] ?? [];
  for (const b of g.blocks.names) out.push('minecraft.mined:minecraft.' + b);
  for (const t of ['crafted', 'used', 'broken', 'picked_up', 'dropped']) for (const i of items) out.push('minecraft.' + t + ':minecraft.' + i);
  for (const t of ['killed', 'killed_by']) for (const e of types) out.push('minecraft.' + t + ':' + e.replace(':', '.'));
  for (const [c] of CUSTOM_STATS) out.push('minecraft.custom:minecraft.' + c);
  return (criteriaCache = out);
}

/** the stages of a parsed command (ContextChain.tryFlatten): one per redirect, the last one runs */
function stages(c: ParseCtx): ParseCtx[] { const out: ParseCtx[] = []; for (let s: ParseCtx | null = c; s; s = s.child) out.push(s); return out; }
const lastNode = (c: ParseCtx): CmdNode | null => c.nodes.length ? c.nodes[c.nodes.length - 1].node : null;

/** a CommandSyntaxException shown as the game does: the message, then the input up to the error and what follows in red */
function failWithContext(src: Source, e: CSE, input: string) {
  src.sendFailure(e.message);
  if (e.input !== null && e.cursor >= 0) {
    const c = Math.min(e.input.length, e.cursor);
    src.sendFailure('§7' + (c > 10 ? '...' : '') + e.input.slice(Math.max(0, c - 10), c) + (c < e.input.length ? '§c§n' + e.input.slice(c) : '') + '§r§c§o' + src.game.uiAssets.tr('command.context.here'));
  }
  void input;
}
/** the game rule max_command_forks */
const forkLimit = (g: Game) => g.rules.maxCommandForks;

// ---------------- execution (ExecutionContext, Frame and the tasks of the command queue)
/**
 * Frame: a function being run (or a command run on its own) at its depth in the queue: what it returns goes to `result`,
 * and `discard` lets go of what is left of it (FrameControl)
 */
export class Frame {
  constructor(readonly depth: number, readonly result: ResultCallback | null, readonly discard: () => void) {}
  returnSuccess(v: number) { this.result?.(true, v); }
  returnFailure() { this.result?.(false, 0); }
}
/** EntryAction: a task of the queue, run in the frame it was queued in */
export type Action = (ctx: ExecContext, frame: Frame) => void;
/** TraceCallbacks: what /debug function writes down of a run (each command with its depth, its result, calls, errors) */
export interface Tracer { onCommand(depth: number, command: string): void; onReturn(depth: number, command: string, result: number): void; onCall(depth: number, id: string, size: number): void; onError(message: string): void; close?(): void }
interface Entry { frame: Frame; act: Action }
/**
 * ExecutionContext: the queue of a run of commands. What a task queues goes in front of what was there, in the order it
 * was queued (so the run goes depth first); each command and function call costs one of max_command_sequence_length,
 * and the run stops where it is when none is left.
 */
export class ExecContext {
  quota: number;
  /** the queue, its front at the end */
  private queue: Entry[] = [];
  private newTop: Entry[] = [];
  private overflow = false;
  /** the depth of the frame of the task running */
  depth = 0;
  /** the tracer of /debug function, while it runs */
  tracer: Tracer | null = null;
  constructor(readonly limit: number, readonly forkLimit: number) { this.quota = limit; }
  queueNext(e: Entry) {
    if (this.newTop.length + this.queue.length > 10000000) { this.overflow = true; this.newTop.length = 0; this.queue.length = 0; }
    if (!this.overflow) this.newTop.push(e);
  }
  /** ExecutionControl.queueNext: a task in this frame */
  next(frame: Frame, act: Action) { this.queueNext({ frame, act }); }
  discardAtDepthOrHigher(depth: number) { const q = this.queue; while (q.length && q[q.length - 1].frame.depth >= depth) q.pop(); }
  controlFor(depth: number): () => void { return () => this.discardAtDepthOrHigher(depth); }
  incrementCost() { this.quota--; }
  /** createTopFrame: the frame of a run that begins here (inside another's task: a frame below it) */
  topFrame(result: ResultCallback | null): Frame {
    if (this.depth === 0) return new Frame(0, result, () => { this.queue.length = 0; });
    const d = this.depth + 1; return new Frame(d, result, this.controlFor(d));
  }
  runQueue() {
    this.pushNew();
    for (;;) {
      // ("Command execution stopped due to limit")
      if (this.quota <= 0) break;
      const e = this.queue.pop(); if (!e) return;
      this.depth = e.frame.depth;
      e.act(this, e.frame);
      if (this.overflow) { console.warn('Command execution stopped due to command queue overflow (max 10000000)'); break; }
      this.pushNew();
    }
    this.depth = 0;
  }
  private pushNew() { const t = this.newTop; for (let i = t.length - 1; i >= 0; i--) this.queue.push(t[i]); t.length = 0; }
}
let current: ExecContext | null = null;
/** Commands.executeCommandInContext: queued in the run going on, or a run of its own (its own budget of commands) */
export function executeInContext(g: Game, config: (ctx: ExecContext) => void) {
  if (current) { config(current); return; }
  const ctx = new ExecContext(Math.max(1, g.rules.maxCommandSequenceLength), g.rules.maxCommandForks);
  current = ctx;
  // (ExecutionContext.close: a tracer's file is done with the run)
  try { config(ctx); ctx.runQueue(); } finally { current = null; ctx.tracer?.close?.(); }
}
/** CommandResultCallback.chain */
export const chainCallbacks = (a: ResultCallback | null, b: ResultCallback | null): ResultCallback | null => (!a ? b : !b ? a : (ok, v) => { a(ok, v); b(ok, v); });
/** ChainModifiers: after a fork (failures go untold), under /return run */
export interface Mods { forked: boolean; isReturn: boolean }
const DEFAULT_MODS: Mods = { forked: false, isReturn: false };
/** ExecutionCommandSource.handleError: a failure is told unless after a fork (and written down by a tracer) */
export function handleError(s: Source, message: string, forked: boolean) { current?.tracer?.onError(message); if (!forked) s.sendFailure(message); }
/** ContinuationTask.schedule: a task for each of the arguments in turn, each queued once the one before is done */
export function scheduleEach<P>(ctx: ExecContext, frame: Frame, args: readonly P[], make: (p: P) => Action) {
  if (!args.length) return;
  if (args.length <= 2) { for (const a of args) ctx.next(frame, make(a)); return; }
  let index = 0;
  const self: Action = (c, f) => { c.next(f, make(args[index])); if (++index < args.length) c.next(f, self); };
  ctx.next(frame, self);
}
/** FallthroughTask: the frame ends in failure */
export const fallthrough: Action = (_c, f) => { f.returnFailure(); f.discard(); };
/** IsolatedCall: what `producer` queues runs in a frame of its own, whose result goes to `output` */
export const isolatedCall = (producer: (ctx: ExecContext, frame: Frame) => void, output: ResultCallback | null): Action => (ctx, frame) => {
  const d = frame.depth + 1; producer(ctx, new Frame(d, output, ctx.controlFor(d)));
};
/** a command read in advance (a line of a function): the stages of its chain, and its text */
export interface Compiled { chain: ParseCtx[]; input: string }
/**
 * CallFunction: the cost of the call, then the lines from the source in a frame of their own, whose result goes to
 * `result`; with `returnParent` the frame lets go of its caller's too when it ends
 */
export const callFunction = (lines: readonly Compiled[], result: ResultCallback | null, returnParent: boolean, src: Source, id = ''): Action => (ctx, frame) => {
  ctx.incrementCost();
  ctx.tracer?.onCall(frame.depth, id, lines.length);
  const d = frame.depth + 1, nf = new Frame(d, result, returnParent ? frame.discard : ctx.controlFor(d));
  // (BuildContexts.Unbound: each line as it starts is written down by a tracer)
  scheduleEach(ctx, nf, lines, (l) => (c, f) => { c.tracer?.onCommand(f.depth, l.input); buildContexts(l.input, l.chain, 0, src, [src], c, f, DEFAULT_MODS); });
};
/**
 * CommandFunction.parseCommand: a line read with the rights functions are read with (level two); a CSE when it does not
 * read whole or leads to nothing that runs
 */
export function compileCommand(g: Game, input: string, perm = 2, ps?: ParseSource): Compiled {
  const tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  if (!tree) throw new CSE(tr('command.unknown.command'), input, 0);
  const p = tree.parse(input, 0, ps ?? parseSource(g, perm));
  const err = Dispatcher.parseException(p, tr); if (err) throw err;
  const chain = stages(p.ctx), last = chain[chain.length - 1];
  if (!last.exec || !lastNode(last)) throw new CSE(tr('command.unknown.command'), input, p.reader.cursor);
  return { chain, input };
}
/**
 * Commands.performPrefixedCommand: parse (a failure is shown with where it went wrong), then the command as the first
 * task of a run (ExecutionContext.queueInitialCommandExecution with BuildContexts.TopLevel)
 */
export function perform(src: Source, command: string): void {
  const g = src.game, tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  const input = command.startsWith('/') ? command.slice(1) : command;
  if (!tree) { src.sendFailure(tr('command.unknown.command')); return; }
  const p = tree.parse(input, 0, parseSource(g, src.perm));
  const err = Dispatcher.parseException(p, tr);
  if (err) { failWithContext(src, err, input); return; }
  const chain = stages(p.ctx), final = chain[chain.length - 1];
  if (!final.exec || !lastNode(final)) { failWithContext(src, new CSE(tr('command.unknown.command'), input, p.reader.cursor), input); return; }
  try { executeInContext(g, (ctx) => ctx.queueNext({ frame: ctx.topFrame(null), act: (c, f) => { c.tracer?.onCommand(f.depth, input); buildContexts(input, chain, 0, src, [src], c, f, DEFAULT_MODS); } })); }
  catch (e) { console.error(e); src.sendFailure(tr('command.failed')); }
}
/**
 * ClientPacketListener.verifyCommand, for a command a click wants to run: it must read whole and run as the player may
 * run it; one that sends a message in the player's name (a message argument) or needs more than the least rights asks first
 */
export type CommandCheck = 'ok' | 'parse' | 'signature' | 'permission';
export function checkCommand(g: Game, command: string): CommandCheck {
  const input = command.startsWith('/') ? command.slice(1) : command, tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  // (on a server: its tree, whose nodes say whether they need more than the least rights)
  const r = g.remote;
  if (r) {
    if (!r.commands) return 'parse';
    const src = parseSource(g, 4); src.canUse = () => true;
    const p = r.commands.parse(input, 0, src);
    if (Dispatcher.parseException(p, tr) || p.reader.canRead()) return 'parse';
    const nodes: CmdNode[] = []; for (let c: ParseCtx | null = p.ctx; c; c = c.child) for (const n of c.nodes) nodes.push(n.node);
    const last = p.ctx.lastChild; if (!last.nodes.length || !last.nodes[last.nodes.length - 1].node.exec) return 'parse';
    if (nodes.some((n) => n.parser === 'minecraft:message')) return 'signature';
    return nodes.some((n) => n.restricted) ? 'permission' : 'ok';
  }
  if (!tree) return 'parse';
  const valid = (perm: number): ParseCtx[] | null => {
    const p = tree!.parse(input, 0, parseSource(g, perm));
    if (Dispatcher.parseException(p, tr) || p.reader.canRead()) return null;
    const chain = stages(p.ctx), last = chain[chain.length - 1];
    return last.exec && lastNode(last) ? chain : null;
  };
  const full = valid(g.cheats ? 4 : 0);
  if (!full) return 'parse';
  if (full.some((st) => st.nodes.some((n) => n.node.parser === 'minecraft:message'))) return 'signature';
  return valid(0) ? 'ok' : 'permission';
}
/**
 * BuildContexts.execute: from stage `at`, the modifiers stage by stage (a custom one takes over from there), then the
 * command for every source left, each a task of its own. Under /return run an ordinary command runs for the first source
 * only, and what it gives back goes to the frame too; with no source left by then the frame ends in failure.
 */
export function buildContexts(input: string, chain: ParseCtx[], at: number, original: Source, initial: Source[], ctx: ExecContext, frame: Frame, mods: Mods) {
  let sources = initial, m = mods;
  const last = chain.length - 1, tr = (k: string, ...a: (string | number)[]) => original.game.uiAssets.tr(k, ...a);
  for (let i = at; i < last; i++) {
    const st = chain[i], mod = MODS.get(lastNode(st)!.path);
    if (!mod) continue;
    if (mod.fork && !m.forked) m = { ...m, forked: true };
    if (mod.custom) { mod.custom({ input, chain, at: i, original, sources, mods: m }, ctx, frame); return; }
    ctx.incrementCost();
    const forked = m.forked, next: Source[] = [];
    for (const s of sources) {
      try {
        const got = mod.fn!(new Cmd(s, st.args, input, m.isReturn, forked));
        if (next.length + got.length >= ctx.forkLimit) { handleError(original, tr('command.forkLimit', ctx.forkLimit), forked); return; }
        next.push(...got);
      } catch (e) {
        if (!(e instanceof CmdError || e instanceof CSE)) throw e;
        // (ContextChain.runModifier: after a fork the failure gives no sources and goes no further)
        if (!forked) { handleError(s, e.message, forked); return; }
      }
    }
    sources = next;
  }
  if (!sources.length) { if (m.isReturn) ctx.next(frame, fallthrough); return; }
  const st = chain[last], path = lastNode(st)!.path, custom = CUSTOM_EXECS.get(path);
  if (custom) { for (const s of sources) custom(new Cmd(s, st.args, input, m.isReturn, m.forked), ctx, frame); return; }
  if (m.isReturn) { const s = sources[0]; sources = [s.withCallback(chainCallbacks(s.callback, frame.result))]; }
  const ex = EXECS.get(path)! as Exec, forked = m.forked, isReturn = m.isReturn;
  // ExecuteCommand: the command for one source; what it gives back (or its failure) goes to the source's callback
  scheduleEach(ctx, frame, sources, (s) => (c, f) => {
    c.incrementCost();
    let r: number;
    try { r = ex(new Cmd(s, st.args, input, isReturn, forked)); }
    catch (e) {
      if (!(e instanceof CmdError || e instanceof CSE)) throw e;
      s.callback?.(false, 0);
      // (ContextChain.runExecutable: after a fork the failure is a result of zero)
      if (forked) c.tracer?.onReturn(f.depth, input, 0); else handleError(s, e.message, forked);
      return;
    }
    s.callback?.(true, r);
    c.tracer?.onReturn(f.depth, input, forked ? 1 : r);
  });
}

/** the player's own source (ServerPlayer.createCommandSourceStack): its place, its rights, the chat for its messages */
export function playerSource(g: Game): Source {
  const p = g.player, out: Output = { acceptsSuccess: () => g.rules.sendCommandFeedback, acceptsFailure: () => true, informAdmins: () => true, send: (m) => g.chat(m), isPlayer: true };
  const me = g.cmdEntities.player();
  return new Source(g, out, [p.x, p.y, p.z], [p.yaw, p.pitch], g.dim, g.cheats ? 4 : 0, g.playerName, me.display(), me);
}
/** a mod's commands (MODDING.md): as the player, with every permission, the output in the chat unless silent */
export function modSource(g: Game, silent: boolean): Source {
  const p = g.player, out: Output = { acceptsSuccess: () => !silent && g.rules.sendCommandFeedback, acceptsFailure: () => !silent, informAdmins: () => false, send: (m) => g.chat(m), isPlayer: true };
  const me = g.cmdEntities.player();
  return new Source(g, out, [p.x, p.y, p.z], [p.yaw, p.pitch], g.dim, 4, g.playerName, me.display(), me);
}
/** ComponentUtils.formatList: the parts apart by a grey comma */
export const formatList = (parts: string[]) => parts.join('\u00a77, \u00a7r');
/** ComponentUtils.formatAndSortList (of strings): sorted, each in green */
export const formatGreenList = (parts: string[]) => formatList([...parts].sort().map((p) => '\u00a7a' + p + '\u00a7r'));
/** MessageArgument.getMessage: the text, the selectors in it replaced by the names they find (only for those who may use them) */
export function messageText(c: Cmd, name: string): string {
  const m = c.get<{ text: string; parts: { start: number; end: number; sel: Selector }[] }>(name);
  if (!m.parts.length || !c.src.has(2)) return m.text;
  let out = '', at = 0;
  for (const p of m.parts) { out += m.text.slice(at, p.start) + formatList(findEntities(p.sel, c.src).map((e) => e.display())); at = p.end; }
  return out + m.text.slice(at);
}

/**
 * CommandResponseTracker: what a command did to each target, with the message for one target or for many, and the sum of
 * what it did as the result (a failure when nothing was done, where the command has one)
 */
export class Tracker<E> {
  total = 0; private count = 0; private only: E | null = null; private nz = 0; private onlyNz: E | null = null;
  track(e: E, v: number | boolean = 1) {
    const n = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    this.total += n;
    this.only = ++this.count === 1 ? e : null;
    if (n !== 0) this.onlyNz = ++this.nz === 1 ? e : null;
  }
  /** sendFeedback: the error for none (if any), else the single or the multiple message */
  send(c: Cmd, broadcast: boolean, single: (e: E, total: number) => string, multiple: (count: number, total: number) => string, onZero: (() => Error) | null = null, any = false): number {
    const n = any ? this.count : this.nz, first = any ? this.only : this.onlyNz;
    if (onZero && n === 0) throw onZero();
    c.src.sendSuccess(() => (first !== null ? single(first, this.total) : multiple(n, this.total)), broadcast);
    return this.total;
  }
  /** dispatch for an error: the one target, or how many */
  dispatch<R>(any: boolean, single: (e: E) => R, multiple: (count: number) => R): R { const f = any ? this.only : this.onlyNz; return f !== null ? single(f) : multiple(any ? this.count : this.nz); }
}

export { javaFloat, javaFixed, javaDouble } from './javanum';
