// GameRules: the game rules of 26.3 with their categories, defaults and bounds (GameRules.register*), where the world keeps
// each one, and the access of the /gamerule command and the Edit Game Rules screens to them.
import type { Game } from '../engine/game';

export type RuleValue = boolean | number;
/** GameRuleCategory, in the order of their description ids (the order of the screens) */
export const RULE_CATEGORIES = ['chat', 'drops', 'misc', 'mobs', 'player', 'spawning', 'updates'] as const;
export type RuleCategory = (typeof RULE_CATEGORIES)[number];
export interface GameRuleDef {
  id: string; category: RuleCategory; def: RuleValue; min?: number; max?: number;
  /** the feature flag the rule needs (max_minecart_speed: the experimental minecart movement) */
  feature?: string;
}
const B = (id: string, category: RuleCategory, def: boolean): GameRuleDef => ({ id, category, def });
const I = (id: string, category: RuleCategory, def: number, min: number, max = 2147483647, feature?: string): GameRuleDef => ({ id, category, def, min, max, feature });

/** BuiltInRegistries.GAME_RULE in registration order */
export const GAME_RULES: GameRuleDef[] = [
  B('advance_time', 'updates', true), B('advance_weather', 'updates', true), B('allow_entering_nether_using_portals', 'misc', true),
  B('block_drops', 'drops', true), B('block_explosion_drop_decay', 'drops', true), B('command_blocks_work', 'misc', true),
  B('command_block_output', 'chat', true), B('drowning_damage', 'player', true), B('elytra_movement_check', 'player', true),
  B('ender_pearls_vanish_on_death', 'player', true), B('entity_drops', 'drops', true), B('fall_damage', 'player', true),
  B('fire_damage', 'player', true), I('fire_spread_radius_around_player', 'updates', 128, -1), B('forgive_dead_players', 'mobs', true),
  B('freeze_damage', 'player', true), B('global_sound_events', 'misc', true), B('immediate_respawn', 'player', false),
  B('keep_inventory', 'player', false), B('lava_source_conversion', 'updates', false), B('limited_crafting', 'player', false),
  B('locator_bar', 'player', true), B('log_admin_commands', 'chat', true), I('max_block_modifications', 'misc', 32768, 1),
  I('max_command_forks', 'misc', 65536, 0), I('max_command_sequence_length', 'misc', 65536, 0), I('max_entity_cramming', 'mobs', 24, 0),
  I('max_minecart_speed', 'misc', 8, 1, 1000, 'minecraft:minecart_improvements'), I('max_snow_accumulation_height', 'updates', 1, 0, 8), B('mob_drops', 'drops', true),
  B('mob_explosion_drop_decay', 'drops', true), B('mob_griefing', 'mobs', true), B('natural_health_regeneration', 'player', true),
  B('player_movement_check', 'player', true), I('players_nether_portal_creative_delay', 'player', 0, 0), I('players_nether_portal_default_delay', 'player', 80, 0),
  I('players_sleeping_percentage', 'player', 100, 0), B('projectiles_can_break_blocks', 'drops', true), B('pvp', 'player', true),
  B('raids', 'mobs', true), I('random_tick_speed', 'updates', 3, 0), B('reduced_debug_info', 'misc', false),
  I('respawn_radius', 'player', 10, 0), B('send_command_feedback', 'chat', true), B('show_advancement_messages', 'chat', true),
  B('show_death_messages', 'chat', true), B('spawner_blocks_work', 'misc', true), B('spawn_mobs', 'spawning', true),
  B('spawn_monsters', 'spawning', true), B('spawn_patrols', 'spawning', true), B('spawn_phantoms', 'spawning', true),
  B('spawn_wandering_traders', 'spawning', true), B('spawn_wardens', 'spawning', true), B('spectators_generate_chunks', 'player', true),
  B('spread_vines', 'updates', true), B('tnt_explodes', 'misc', true), B('tnt_explosion_drop_decay', 'drops', false),
  B('universal_anger', 'mobs', false), B('water_source_conversion', 'updates', true),
];
/** the rules a world without experiments has (GameRules(enabledFeatures): none behind a feature flag) */
export const AVAILABLE_RULES = GAME_RULES.filter((r) => !r.feature);
/** GameRules(enabledFeatures): the rules of a world with these feature flags */
export const rulesFor = (features: readonly string[]) => GAME_RULES.filter((r) => !r.feature || features.includes(r.feature));
export const RULE_BY_ID = new Map(GAME_RULES.map((r) => [r.id, r]));

/** the game rules as the world keeps them, under their old names (the numbers the port had before are fields of the game) */
export function defaultRules() {
  return {
    advanceTime: true, clockPaused: false, spawnMobs: true, spawnMonsters: true, keepInventory: false, fallDamage: true, fireDamage: true,
    drowningDamage: true, mobGriefing: true, naturalRegeneration: true, tntExplodes: true, tntExplosionDropDecay: false, advanceWeather: true,
    spawnPhantoms: true, spawnWanderingTraders: true, spawnerBlocksWork: true, raids: true, spawnPatrols: true, spawnWardens: true,
    showAdvancementMessages: true, limitedCrafting: false,
    allowEnteringNetherUsingPortals: true, blockDrops: true, blockExplosionDropDecay: true, commandBlocksWork: true, commandBlockOutput: true,
    elytraMovementCheck: true, enderPearlsVanishOnDeath: true, entityDrops: true, forgiveDeadPlayers: true, freezeDamage: true,
    globalSoundEvents: true, immediateRespawn: false, lavaSourceConversion: false, locatorBar: true, logAdminCommands: true,
    maxBlockModifications: 32768, maxCommandForks: 65536, maxCommandSequenceLength: 65536, maxEntityCramming: 24, maxMinecartSpeed: 8,
    maxSnowAccumulationHeight: 1, mobDrops: true, mobExplosionDropDecay: true, playerMovementCheck: true, playersSleepingPercentage: 100,
    projectilesCanBreakBlocks: true, pvp: true, reducedDebugInfo: false, respawnRadius: 10, sendCommandFeedback: true, showDeathMessages: true,
    spectatorsGenerateChunks: true, spreadVines: true, universalAnger: false, waterSourceConversion: true,
  };
}
export type Rules = ReturnType<typeof defaultRules>;
/** the rules kept as fields of the game rather than in its rules */
const FIELDS: Record<string, 'randomTickSpeed' | 'fireSpreadRadius' | 'netherPortalDelay' | 'netherPortalCreativeDelay'> = {
  random_tick_speed: 'randomTickSpeed', fire_spread_radius_around_player: 'fireSpreadRadius',
  players_nether_portal_default_delay: 'netherPortalDelay', players_nether_portal_creative_delay: 'netherPortalCreativeDelay',
};
const camel = (id: string) => (id === 'natural_health_regeneration' ? 'naturalRegeneration' : id.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()));

export function getRule(g: Game, id: string): RuleValue {
  const f = FIELDS[id]; if (f) return g[f];
  return (g.rules as Record<string, RuleValue>)[camel(id)] ?? RULE_BY_ID.get(id)!.def;
}
/** GameRules.set, then MinecraftServer.onGameRuleChanged */
export function setRule(g: Game, id: string, v: RuleValue) {
  const f = FIELDS[id];
  if (f) g[f] = v as number; else (g.rules as Record<string, RuleValue>)[camel(id)] = v;
}
/**
 * the values of the rules of a world as it keeps them (WorldOpenFlows.recreateWorldData reads them for Re-Create): the
 * rules, and the numbers kept beside them
 */
export function savedRuleValues(saved: { rules?: Record<string, unknown>; tickSpeed?: unknown; fireRadius?: unknown; portalDelay?: unknown; portalCreativeDelay?: unknown } | null): Record<string, RuleValue> {
  const fields: Record<string, unknown> = { random_tick_speed: saved?.tickSpeed, fire_spread_radius_around_player: saved?.fireRadius, players_nether_portal_default_delay: saved?.portalDelay, players_nether_portal_creative_delay: saved?.portalCreativeDelay };
  const out: Record<string, RuleValue> = {};
  for (const r of AVAILABLE_RULES) { const v = r.id in fields ? fields[r.id] : saved?.rules?.[camel(r.id)]; out[r.id] = typeof v === typeof r.def ? (v as RuleValue) : r.def; }
  return out;
}
/** the values of the rules a world has, by id */
export function ruleValues(g: Game): Record<string, RuleValue> { const o: Record<string, RuleValue> = {}; for (const r of rulesFor(g.datapacks.features)) o[r.id] = getRule(g, r.id); return o; }
/** GameRule.serialize */
export const serializeRule = (v: RuleValue) => String(v);
/**
 * GameRule.deserialize (the rule's argument type reading the text): a whole number within the bounds, or true or false.
 * Gives the value, or the error the command would show with where in the text it is.
 */
export function parseRule(r: GameRuleDef, text: string, tr: (key: string, ...a: (string | number)[]) => string): { value?: RuleValue; error?: string } {
  if (typeof r.def === 'boolean') {
    if (text === '') return { error: tr('parsing.bool.expected') };
    if (text !== 'true' && text !== 'false') return { error: tr('parsing.bool.invalid', text) };
    return { value: text === 'true' };
  }
  // StringReader.readInt: the characters of a number, then the bounds of IntegerArgumentType
  const m = /^[-+]?[0-9.]*/.exec(text)![0];
  if (m === '') return { error: tr('parsing.int.expected') };
  if (!/^[-+]?\d+$/.test(m) || m !== text || !Number.isSafeInteger(+m) || Math.abs(+m) > 2147483648) return { error: tr('parsing.int.invalid', m) };
  const n = +m;
  if (n < -2147483648 || n > 2147483647) return { error: tr('parsing.int.invalid', m) };
  if (r.min !== undefined && n < r.min) return { error: tr('argument.integer.low', r.min, n) };
  if (r.max !== undefined && n > r.max) return { error: tr('argument.integer.big', r.max, n) };
  return { value: n };
}
