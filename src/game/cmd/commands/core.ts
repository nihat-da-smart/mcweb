// The commands of talk, information and the world's settings: /help, /me, /say, /msg, /list, /seed, /difficulty,
// /gamemode, /defaultgamemode, /gamerule, /weather and /time, as the game's command classes run them.
import { decorateChat } from '../../chattypes';
import { command, loadedTree, parseSource, messageText, javaFloat, Tracker, type Cmd } from '../engine';
import { CmdError } from '../source';
import { getPlayers, type Selector } from '../selector';
import type { Ent } from '../ents';
import { sample, RAIN_DELAY, RAIN_DURATION, THUNDER_DURATION } from '../../weather';
import { GAME_RULES, getRule, setRule, serializeRule } from '../../gamerules';
import type { GameMode } from '../../survival';

// ---------------- HelpCommand: the usage of every command, or of one
command('help', (c) => {
  const t = loadedTree()!, usage = t.smartUsage(t.root, parseSource(c.g, c.src.perm));
  for (const line of usage.values()) c.src.sendSuccess(() => '/' + line, false);
  return usage.size;
});
command('help command', (c) => {
  const t = loadedTree()!, ps = parseSource(c.g, c.src.perm), text = c.get<string>('command'), p = t.parse(text, 0, ps);
  if (!p.ctx.nodes.length) throw c.fail('commands.help.failed');
  const usage = t.smartUsage(p.ctx.nodes[p.ctx.nodes.length - 1].node, ps);
  for (const line of usage.values()) c.src.sendSuccess(() => '/' + text + ' ' + line, false);
  return usage.size;
});

// ---------------- EmoteCommands, SayCommand: a chat message from the source (the player's name, or @ for a command block)
command('me action', (c) => { c.g.chatHud.add(decorateChat(c.g, 'emote_command', c.src.display, messageText(c, 'action')), false, 'player'); return 1; });
command('say message', (c) => { c.g.chatHud.add(decorateChat(c.g, 'say_command', c.src.display, messageText(c, 'message')), false, 'player'); return 1; });
// MsgCommand: "You whisper to ..." for the sender, "... whispers to you" for each target (grey, in italics)
command('msg targets message', (c) => {
  const players = getPlayers(c.get<Selector>('targets'), c.src), text = messageText(c, 'message');
  for (const p of players) {
    c.src.sendSystem(decorateChat(c.g, 'msg_command_outgoing', c.src.display, text, p.display()));
    if (p.isPlayer) c.g.chatHud.add(decorateChat(c.g, 'msg_command_incoming', c.src.display, text, p.display()), false, 'player');
  }
  return players.length;
});
// ListPlayersCommand: the one player of a world (of the eight an integrated server takes)
command('list', (c) => { c.ok('commands.list.players', false, 1, 8, c.g.playerName); return 1; });
command('list uuids', (c) => { c.ok('commands.list.players', false, 1, 8, c.tr('commands.list.nameAndId', c.g.playerName, c.g.cmdEntities.player().uuid)); return 1; });
// SeedCommand: the seed, in brackets in green (to copy)
command('seed', (c) => {
  const seed = String(c.g.save_?.seed ?? '0');
  c.ok('commands.seed.success', false, '[§a' + seed + '§r]');
  return Number(BigInt.asIntN(32, BigInt(seed)));
});

// ---------------- DifficultyCommand: the difficulty, or a new one (even where it is locked)
const DIFFS = ['peaceful', 'easy', 'normal', 'hard'];
command('difficulty', (c) => { c.ok('commands.difficulty.query', false, c.tr('options.difficulty.' + DIFFS[c.g.difficulty])); return c.g.difficulty; });
for (const [i, d] of DIFFS.entries()) command('difficulty ' + d, (c) => {
  if (c.g.difficulty === i) throw c.fail('commands.difficulty.failure', c.tr('options.difficulty.' + d));
  c.g.setDifficulty(i, true);
  c.ok('commands.difficulty.success', true, c.tr('options.difficulty.' + d));
  return 0;
});

// ---------------- GameModeCommand: each player that changes mode, told when someone else changed it
function setModes(c: Cmd, players: Ent[], mode: GameMode): number {
  let n = 0; const g = c.g;
  for (const p of players) {
    if (!p.isPlayer || g.survival.mode === mode) continue;
    g.setGameMode(mode, true); n++;
    const name = c.tr('gameMode.' + mode);
    if (c.src.entity === p) c.ok('commands.gamemode.success.self', true, name);
    else { if (g.rules.sendCommandFeedback) g.chat(c.tr('gameMode.changed', name)); c.ok('commands.gamemode.success.other', true, p.display(), name); }
  }
  return n;
}
command('gamemode gamemode', (c) => { if (!c.src.entity?.isPlayer) throw c.fail('permissions.requires.player'); return setModes(c, [c.src.entity], c.get('gamemode')); });
command('gamemode gamemode target', (c) => setModes(c, getPlayers(c.get<Selector>('target'), c.src), c.get('gamemode')));
// DefaultGameModeCommands: the mode new players start in (no one's mode is forced in a world of one's own)
command('defaultgamemode gamemode', (c) => {
  const m = c.get<GameMode>('gamemode'); if (c.g.save_) { c.g.save_.defaultMode = m; c.g.saves.persist(); }
  c.ok('commands.defaultgamemode.success', true, c.tr('gameMode.' + m)); return 0;
});

// ---------------- GameRuleCommand: each rule by its id, with or without the namespace
const ruleResult = (v: boolean | number) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
// (a rule behind a feature flag is in the command tree only for a world with the flag: CmdNode.feature)
for (const rule of GAME_RULES) for (const name of [rule.id, 'minecraft:' + rule.id]) {
  command('gamerule ' + name, (c) => { const v = getRule(c.g, rule.id); c.ok('commands.gamerule.query', false, rule.id, serializeRule(v)); return ruleResult(v); });
  command('gamerule ' + name + ' value', (c) => {
    const v = c.get<boolean | number>('value'), s = serializeRule(v);
    if (getRule(c.g, rule.id) === v) throw c.fail('commands.gamerule.not_set', rule.id, s);
    setRule(c.g, rule.id, v); c.g.saveRules();
    c.ok('commands.gamerule.set', true, rule.id, s); return ruleResult(v);
  });
}

// ---------------- WeatherCommand: clear, rain or thunder for a while (a random length unless one is given)
const dur = (c: Cmd, d: [number, number]) => (c.has('duration') ? c.get<number>('duration') : sample(d));
for (const w of ['clear', 'rain', 'thunder'] as const) command(['weather ' + w, 'weather ' + w + ' duration'], (c) => {
  const g = c.g;
  if (w === 'clear') { const t = dur(c, RAIN_DELAY); g.weather.set(t, 0, false, false); c.ok('commands.weather.set.clear', true); return t; }
  const t = dur(c, w === 'rain' ? RAIN_DURATION : THUNDER_DURATION); g.weather.set(0, t, true, w === 'thunder'); c.ok('commands.weather.set.' + w, true); return t;
});

// ---------------- TimeCommand: the dimension's own clock (the Nether has none), or one named after "of"
interface ClockView { id: string; get total(): number; set total(v: number); paused: boolean; rate: number; markers: Record<string, number> }
function clockOf(c: Cmd, named: string | null): ClockView {
  const g = c.g, id = named ?? (c.src.dim === 'minecraft:the_end' ? 'minecraft:the_end' : c.src.dim === 'minecraft:the_nether' ? '' : 'minecraft:overworld');
  if (!id) throw c.fail('commands.time.no_default_clock', 'minecraft:the_nether');
  if (id === 'minecraft:the_end') { const e = g.endClock; return { id, get total() { return e.total; }, set total(v) { e.total = v; e.partial = 0; }, get paused() { return e.paused; }, set paused(v) { e.paused = v; }, get rate() { return e.rate; }, set rate(v) { e.rate = v; }, markers: {} }; }
  return {
    id, get total() { return g.dayTime; }, set total(v) { g.dayTime = v; g.dayPartial = 0; },
    get paused() { return g.rules.clockPaused; }, set paused(v) { g.rules.clockPaused = v; g.saveRules(); },
    get rate() { return g.dayRate; }, set rate(v) { g.dayRate = v; },
    markers: { 'minecraft:day': 1000, 'minecraft:noon': 6000, 'minecraft:night': 13000, 'minecraft:midnight': 18000 },
  };
}
const wrapTime = (t: number) => t % 2147483647;
function addClock(prefix: string, named: (c: Cmd) => string | null) {
  const at = (s: string) => (prefix ? prefix + ' ' + s : s);
  command(at('set time'), (c) => {
    const k = clockOf(c, named(c)), t = c.get<number>('time');
    if (k.total === t) throw c.fail('commands.time.set.already_at_time', k.id, t);
    k.total = t; c.ok('commands.time.set.absolute', true, k.id, t); return t;
  });
  command(at('set timemarker'), (c) => {
    const k = clockOf(c, named(c)), m = c.get<string>('timemarker'), ticks = k.markers[m];
    if (ticks === undefined) throw c.fail('commands.time.no_time_marker_found', m, k.id);
    // ClockTimeMarker.resolveTimeToMoveTo: on to the next time the clock shows it
    const cur = ((k.total % 24000) + 24000) % 24000;
    if (cur === ticks) throw c.fail('commands.time.set.already_at_time_marker', k.id, m);
    k.total = k.total + ((ticks - cur + 24000) % 24000);
    c.ok('commands.time.set.time_marker', true, k.id, m); return wrapTime(k.total);
  });
  command(at('add time'), (c) => { const k = clockOf(c, named(c)); k.total = Math.max(k.total + c.get<number>('time'), 0); c.ok('commands.time.set.absolute', true, k.id, k.total); return wrapTime(k.total); });
  for (const p of [true, false]) command(at(p ? 'pause' : 'resume'), (c) => {
    const k = clockOf(c, named(c));
    if (k.paused === p) throw c.fail(p ? 'commands.time.pause.already_paused' : 'commands.time.pause.already_running', k.id);
    k.paused = p; c.ok(p ? 'commands.time.pause' : 'commands.time.resume', true, k.id); return 1;
  });
  command(at('rate rate'), (c) => {
    const k = clockOf(c, named(c)), r = c.get<number>('rate');
    if (k.rate === r) throw c.fail('commands.time.rate.already_same', k.id, javaFloat(r));
    k.rate = r; c.ok('commands.time.rate', true, k.id, javaFloat(r)); return 1;
  });
  command(at('query time'), (c) => { const k = clockOf(c, named(c)); c.ok('commands.time.query.absolute', false, k.id, k.total); return wrapTime(k.total); });
  // queryTimelineTicks and queryTimelineRepetitions: where the clock is in the timeline's period, or how many periods have gone
  for (const rep of [false, true]) command(at('query timeline' + (rep ? ' repetition' : '')), (c) => {
    const k = clockOf(c, named(c)), id = c.get<string>('timeline'), tl = (c.g.worldgen.timelines?.[id] ?? c.g.worldgen.timelines?.[id.replace(/^minecraft:/, '')]) as { period_ticks?: number; clock?: string } | undefined;
    if ((tl?.clock ?? 'minecraft:overworld') !== k.id) throw c.fail('commands.time.wrong_timeline_for_clock', id, k.id);
    const p = tl?.period_ticks ?? 0, v = rep ? (p ? Math.floor(k.total / p) : 0) : p ? ((k.total % p) + p) % p : k.total;
    c.ok(rep ? 'commands.time.query.timeline.repetitions' : 'commands.time.query.timeline', false, id, v); return wrapTime(v);
  });
}
addClock('time', () => null);
addClock('time of clock', (c) => c.get<string>('clock'));
command('time query gametime', (c) => { c.ok('commands.time.query.gametime', false, c.g.gameTime); return wrapTime(c.g.gameTime); });

/** a CommandSyntaxException for the player a command needs as its source (CommandSourceStack.getPlayerOrException) */
export function needPlayer(c: Cmd): Ent { if (!c.src.entity?.isPlayer) throw new CmdError(c.tr('permissions.requires.player')); return c.src.entity; }
/** @s, or the entity a command needs as its source (getEntityOrException) */
export function needEntity(c: Cmd): Ent { if (!c.src.entity) throw new CmdError(c.tr('permissions.requires.entity')); return c.src.entity; }
void Tracker;
