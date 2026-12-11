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
import { CmdError, Source, type Output } from './source';
import type { Selector } from './selector';
import type { Ent } from './ents';
import { findEntities } from './selector';

/** CommandContext: the source, and what each argument read */
export class Cmd {
  constructor(readonly src: Source, private args: Map<string, { value: unknown }>, readonly input: string) {}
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
type Exec = (c: Cmd) => number;
selectorParser.parseSelector = (r, src) => readSelector(r, parseSource(src.game, src.perm));
type Modifier = (c: Cmd) => Source[];
const EXECS = new Map<string, Exec>(), MODS = new Map<string, { fn: Modifier; fork: boolean }>();
/** Command for the nodes at these paths (the names from the root, as the report has them) */
export function command(paths: string | string[], fn: Exec) { for (const p of ([] as string[]).concat(paths)) EXECS.set(p, fn); }
/** RedirectModifier (or a fork) for the nodes at these paths */
export function modifier(paths: string | string[], fn: Modifier, fork = false) { for (const p of ([] as string[]).concat(paths)) MODS.set(p, { fn, fork }); }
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
  const items = Object.keys(g.assets.items ?? {}).filter((i) => i !== 'air').map(ns);
  const itemTags = Object.keys(g.survival.gameData.itemTags ?? {}).map(ns);
  const blockNames = g.blocks.names.map(ns), blockTags = Object.keys(g.worldgen.blockTags ?? {}).map(ns);
  const mobs = g.mobs.types();
  const entityTypes = registries['minecraft:entity_type'] ?? ['player', 'item', ...mobs].map(ns);
  const summonable = [...mobs, 'lightning_bolt', 'end_crystal', ...BOAT_ITEMS, ...DISPLAY_TYPES, 'cushion', ...OTHER_SUMMONABLE].map((id) => ({ id: ns(id), name: tr('entity.minecraft.' + id) }));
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
    'minecraft:damage_type': () => registries['minecraft:damage_type'] ?? [],
    'minecraft:world_clock': () => registries['minecraft:world_clock'] ?? ['minecraft:overworld', 'minecraft:the_end'],
    'minecraft:dialog': () => registries['minecraft:dialog'] ?? [],
    'minecraft:block': () => blockNames, 'minecraft:item': () => items,
    'minecraft:loot_table': () => Object.keys(g.survival.gameData.loot ?? {}).map(ns),
    'minecraft:worldgen/feature': () => Object.keys(g.worldgen.features ?? {}).map(ns),
    'minecraft:worldgen/template_pool': () => g.world.structInfo?.pools ?? [],
    // StructureTemplateManager.listTemplates (not a registry: what /place template suggests)
    'minecraft:structure_template': () => Object.keys(g.world.structInfo?.templates ?? {}),
    'minecraft:item_modifier': () => [], 'minecraft:slot_source': () => [],
  };
  const tags: Record<string, () => string[]> = {
    'minecraft:worldgen/structure': () => Object.keys(g.worldgen.structureTags ?? {}).map(ns),
    'minecraft:worldgen/biome': () => Object.keys(g.worldgen.biomeTags ?? {}).map(ns),
    'minecraft:entity_type': () => Object.keys(g.survival.gameData.entityTags ?? {}).map(ns),
  };
  const cache = new Map<string, string[]>();
  const hitText = (abs: boolean): [string, string, string] | null => {
    const h = g.hit; if (!h) return null;
    return abs ? [h.px.toFixed(2), h.py.toFixed(2), h.pz.toFixed(2)] : [String(h.x), String(h.y), String(h.z)];
  };
  const sb = g.scoreboard;
  return {
    tr, playerName: g.playerName,
    canUse: (c) => perm >= levelOf(c),
    items, itemTags, blockNames, blockTags,
    blockProps: (id) => { const n = short(id); if (!id.startsWith('minecraft:') || !g.blocks.has(n)) return null; return g.blocks.props[g.blocks.block(n)]; },
    // (the registries the setup wrote and the port has no list of its own for come from the command data)
    registry: (id) => { const f = regs[id] ?? (registries[id] ? () => registries[id] : null); if (!f) return null; let l = cache.get(id); if (!l) cache.set(id, (l = f())); return l; },
    registryTags: (id) => tags[id]?.() ?? [],
    entityTypes, summonable,
    relevant: () => hitText(false), absolute: () => hitText(true),
    timeMarkers: ['day', 'midnight', 'night', 'noon'].map(ns),
    storageIds: () => g.commandStorage.keys(),
    bossbarIds: () => g.customBars.ids(), stopwatchIds: () => [...g.stopwatches.map.keys()], postEffectIds: () => g.renderer?.post?.ids() ?? [],
    timelines: Object.keys(g.worldgen.timelines ?? { day: 1 }).map(ns),
    criteria: (id) => Object.keys(g.advancements.nodes.get(short(id))?.criteria ?? {}),
    entityTypeTags: Object.keys(g.survival.gameData.entityTags ?? {}).map(ns),
    blockEntities: new Set(g.blocks.names.filter((n) => BLOCK_ENTITY.test(n)).map(ns)),
    dimensions: ['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'],
    objectives: () => [...sb.objectives.keys()], scoreHolders: () => [...new Set([g.playerName, ...sb.holders()])], teams: () => [...sb.teams.keys()],
    criteriaNames: () => criteriaNames(g), displaySlots: DISPLAY_SLOTS,
    slotNames: () => SLOT_NAMES,
  };
}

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
/**
 * Commands.performPrefixedCommand: parse (a failure is shown with where it went wrong), then run the chain from the
 * source. Returns what the command returned (in a fork, how many runs went through).
 */
export function perform(src: Source, command: string): number {
  const g = src.game, tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
  const input = command.startsWith('/') ? command.slice(1) : command;
  if (!tree) { src.sendFailure(tr('command.unknown.command')); return 0; }
  const p = tree.parse(input, 0, parseSource(g, src.perm));
  const err = Dispatcher.parseException(p, tr);
  if (err) { failWithContext(src, err, input); return 0; }
  const chain = stages(p.ctx), final = chain[chain.length - 1];
  if (!final.exec || !lastNode(final)) { failWithContext(src, new CSE(tr('command.unknown.command'), input, p.reader.cursor), input); return 0; }
  try { return run(src, chain, input); }
  catch (e) {
    if (e instanceof CmdError || e instanceof CSE) { src.sendFailure(e.message); return 0; }
    console.error(e); src.sendFailure(tr('command.failed')); return 0;
  }
}
/**
 * ClientPacketListener.verifyCommand, for a command a click wants to run: it must read whole and run as the player may
 * run it; one that sends a message in the player's name (a message argument) or needs more than the least rights asks first
 */
export type CommandCheck = 'ok' | 'parse' | 'signature' | 'permission';
export function checkCommand(g: Game, command: string): CommandCheck {
  const input = command.startsWith('/') ? command.slice(1) : command, tr = (k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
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
/** BuildContexts.execute and ExecuteCommand: the modifiers stage by stage, then the command for every source left */
function run(src: Source, chain: ParseCtx[], input: string): number {
  let sources = [src], forked = false;
  for (let i = 0; i < chain.length - 1; i++) {
    const st = chain[i], node = lastNode(st)!, m = MODS.get(node.path);
    if (!m) continue;
    if (m.fork) forked = true;
    const next: Source[] = [];
    for (const s of sources) {
      try {
        const got = m.fn(new Cmd(s, st.args, input));
        if (next.length + got.length >= forkLimit(src.game)) { src.sendFailure(src.game.uiAssets.tr('command.forkLimit', forkLimit(src.game))); return 0; }
        next.push(...got);
      } catch (e) {
        if (!(e instanceof CmdError || e instanceof CSE)) throw e;
        if (!forked) { s.sendFailure(e.message); return 0; }
      }
    }
    sources = next;
  }
  const st = chain[chain.length - 1], ex = EXECS.get(lastNode(st)!.path)!;
  let total = 0;
  for (const s of sources) {
    try { const r = ex(new Cmd(s, st.args, input)); s.callback?.(true, r); total += forked ? 1 : r; }
    catch (e) {
      if (!(e instanceof CmdError || e instanceof CSE)) throw e;
      s.callback?.(false, 0);
      if (!forked) throw e;
    }
  }
  return total;
}

/** the player's own source (ServerPlayer.createCommandSourceStack): its place, its rights, the chat for its messages */
export function playerSource(g: Game): Source {
  const p = g.player, out: Output = { acceptsSuccess: () => g.rules.sendCommandFeedback, acceptsFailure: () => true, informAdmins: () => true, send: (m) => g.chat(m), isPlayer: true };
  const me = g.cmdEntities.player();
  return new Source(g, out, [p.x, p.y, p.z], [p.yaw, p.pitch], g.dim, g.cheats ? 4 : 0, g.playerName, me.display(), me);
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
