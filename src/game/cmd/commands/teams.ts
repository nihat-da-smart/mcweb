// TagCommand (the tags kept on entities), TeamCommand (teams, who is on them and their options) and TeamMsgCommand (a
// message to the team of whoever sends it).
import { decorateChat } from '../../chattypes';
import { command, Tracker, formatList, formatGreenList, messageText, type Cmd } from '../engine';
import { getEntities, type Selector } from '../selector';
import type { Ent } from '../ents';
import type { Team } from '../../scoreboard';
import { withHover } from '../../../ui/hover';
import { TEAM_CODES } from '../text';
import { holdersOf, type Holder } from './scoreboard';

// ---------------- /tag
const MAX_TAGS = 1024;
command('tag targets add name', (c) => {
  const name = c.get<string>('name'), t = new Tracker<Ent>();
  // Entity.addTag: no more than 1024, and not one it has
  for (const e of getEntities(c.get<Selector>('targets'), c.src)) { const tags = e.tags, ok = tags.size < MAX_TAGS && !tags.has(name); if (ok) tags.add(name); t.track(e, ok); }
  return t.send(c, true, (e) => c.tr('commands.tag.add.success.single', name, e.display()), (n) => c.tr('commands.tag.add.success.multiple', name, n), () => c.fail('commands.tag.add.failed'));
});
command('tag targets remove name', (c) => {
  const name = c.get<string>('name'), t = new Tracker<Ent>();
  for (const e of getEntities(c.get<Selector>('targets'), c.src)) t.track(e, e.tags.delete(name));
  return t.send(c, true, (e) => c.tr('commands.tag.remove.success.single', name, e.display()), (n) => c.tr('commands.tag.remove.success.multiple', name, n), () => c.fail('commands.tag.remove.failed'));
});
command('tag targets list', (c) => {
  const t = new Tracker<Ent>(), all = new Set<string>();
  for (const e of getEntities(c.get<Selector>('targets'), c.src)) { for (const x of e.tags) all.add(x); t.track(e, e.tags.size); }
  const list = formatGreenList([...all]);
  if (!all.size) t.send(c, false, (e) => c.tr('commands.tag.list.single.empty', e.display()), (n) => c.tr('commands.tag.list.multiple.empty', n));
  else t.send(c, false, (e) => c.tr('commands.tag.list.single.success', e.display(), all.size, list), (n) => c.tr('commands.tag.list.multiple.success', n, all.size, list));
  return all.size;
});

// ---------------- /team
/** PlayerTeam.getFormattedDisplayName: the display name in brackets (the team's name shown when pointed at), all in its colour */
export function teamShown(t: Team): string {
  const code = TEAM_CODES[t.color], col = code ? '§' + code : '';
  return col + '[' + withHover('team:' + t.name, t.name, t.display + '§r' + col) + ']§r';
}
/** TeamArgument.getTeam */
function teamOf(c: Cmd, name = 'team'): Team {
  const n = c.get<string>(name), t = c.g.scoreboard.teams.get(n);
  if (!t) throw c.fail('team.notFound', n);
  return t;
}
function addTeam(c: Cmd, display: string) {
  const sb = c.g.scoreboard, name = c.get<string>('team');
  if (sb.teams.has(name)) throw c.fail('commands.team.add.duplicate');
  const t = sb.addTeam(name); t.display = display;
  c.ok('commands.team.add.success', true, teamShown(t));
  return sb.teams.size;
}
command('team add team', (c) => addTeam(c, c.get<string>('team')));
command('team add team displayName', (c) => addTeam(c, c.text('displayName')));
command('team remove team', (c) => {
  const sb = c.g.scoreboard, t = teamOf(c);
  sb.removeTeam(t.name);
  c.ok('commands.team.remove.success', true, teamShown(t));
  return sb.teams.size;
});
command('team empty team', (c) => {
  const sb = c.g.scoreboard, t = teamOf(c), members = sb.members(t.name);
  if (!members.length) throw c.fail('commands.team.empty.unchanged');
  for (const m of members) sb.leave(m);
  c.ok('commands.team.empty.success', true, members.length, teamShown(t));
  return members.length;
});
// (ScoreHolderArgument with the default wildcard: * is every holder with a score)
function join(c: Cmd, members: Holder[]) {
  const sb = c.g.scoreboard, t = teamOf(c), tr = new Tracker<Holder>();
  for (const h of members) { sb.join(h.id, t.name); tr.track(h, true); }
  return tr.send(c, true, (h) => c.tr('commands.team.join.success.single', h.name, teamShown(t)), (n) => c.tr('commands.team.join.success.multiple', n, teamShown(t)));
}
command('team join team', (c) => {
  // (no members: whoever runs it, which must be an entity)
  const e = c.src.entity; if (!e) throw c.fail('permissions.requires.entity');
  return join(c, [{ id: c.g.scoreboard.holderOf(e, c.g.playerName), name: e.display() }]);
});
command('team join team members', (c) => join(c, holdersOf(c, 'members', true)));
command('team leave members', (c) => {
  const sb = c.g.scoreboard, tr = new Tracker<Holder>();
  for (const h of holdersOf(c, 'members', true)) tr.track(h, sb.leave(h.id));
  return tr.send(c, true, (h) => c.tr('commands.team.leave.success.single', h.name), (n) => c.tr('commands.team.leave.success.multiple', n));
});
command('team list', (c) => {
  const teams = [...c.g.scoreboard.teams.values()];
  if (!teams.length) c.ok('commands.team.list.teams.empty', false);
  else c.ok('commands.team.list.teams.success', false, teams.length, formatList(teams.map(teamShown)));
  return teams.length;
});
command('team list team', (c) => {
  const t = teamOf(c), members = c.g.scoreboard.members(t.name);
  if (!members.length) c.ok('commands.team.list.members.empty', false, teamShown(t));
  else c.ok('commands.team.list.members.success', false, teamShown(t), members.length, formatGreenList(members));
  return members.length;
});
command('team modify team displayName displayName', (c) => {
  const t = teamOf(c), d = c.text('displayName');
  if (t.display === d) throw c.fail('commands.team.option.name.unchanged');
  t.display = d; c.g.scoreboard.onChange();
  c.ok('commands.team.option.name.success', true, teamShown(t)); return 0;
});
command('team modify team color value', (c) => {
  const t = teamOf(c), v = c.get<string>('value');
  if (t.color === v) throw c.fail('commands.team.option.color.unchanged');
  t.color = v; c.g.scoreboard.onChange();
  c.ok('commands.team.option.color.success', true, teamShown(t), v); return 0;
});
command('team modify team color reset', (c) => {
  const t = teamOf(c);
  if (t.color === 'reset') throw c.fail('commands.team.option.color.unchanged');
  t.color = 'reset'; c.g.scoreboard.onChange();
  c.ok('commands.team.option.color.clear.success', true, teamShown(t)); return 0;
});
command('team modify team friendlyFire allowed', (c) => {
  const t = teamOf(c), v = c.get<boolean>('allowed');
  if (t.friendlyFire === v) throw c.fail(v ? 'commands.team.option.friendlyfire.alreadyEnabled' : 'commands.team.option.friendlyfire.alreadyDisabled');
  t.friendlyFire = v; c.g.scoreboard.onChange();
  c.ok(v ? 'commands.team.option.friendlyfire.enabled' : 'commands.team.option.friendlyfire.disabled', true, teamShown(t)); return 0;
});
command('team modify team seeFriendlyInvisibles allowed', (c) => {
  const t = teamOf(c), v = c.get<boolean>('allowed');
  if (t.seeFriendlyInvisibles === v) throw c.fail(v ? 'commands.team.option.seeFriendlyInvisibles.alreadyEnabled' : 'commands.team.option.seeFriendlyInvisibles.alreadyDisabled');
  t.seeFriendlyInvisibles = v; c.g.scoreboard.onChange();
  c.ok(v ? 'commands.team.option.seeFriendlyInvisibles.enabled' : 'commands.team.option.seeFriendlyInvisibles.disabled', true, teamShown(t)); return 0;
});
// Team.Visibility and CollisionRule: the option's value with its display name
for (const [opt, key, values, label] of [
  ['nametagVisibility', 'nametagVisibility', ['always', 'never', 'hideForOtherTeams', 'hideForOwnTeam'], 'team.visibility.'],
  ['deathMessageVisibility', 'deathMessageVisibility', ['always', 'never', 'hideForOtherTeams', 'hideForOwnTeam'], 'team.visibility.'],
  ['collisionRule', 'collisionRule', ['always', 'never', 'pushOtherTeams', 'pushOwnTeam'], 'team.collision.'],
] as const) for (const v of values) command(`team modify team ${opt} ${v}`, (c) => {
  const t = teamOf(c);
  if (t[key] === v) throw c.fail(`commands.team.option.${opt}.unchanged`);
  t[key] = v; c.g.scoreboard.onChange();
  c.ok(`commands.team.option.${opt}.success`, true, teamShown(t), c.tr(label + v)); return 0;
});
command('team modify team prefix prefix', (c) => { const t = teamOf(c), v = c.text('prefix'); t.prefix = v; c.g.scoreboard.onChange(); c.ok('commands.team.option.prefix.success', false, v); return 1; });
command('team modify team suffix suffix', (c) => { const t = teamOf(c), v = c.text('suffix'); t.suffix = v; c.g.scoreboard.onChange(); c.ok('commands.team.option.suffix.success', false, v); return 1; });

// ---------------- /teammsg (/tm): to everyone on the sender's team ("-> [Team] <sender> message" for the sender itself)
command('teammsg message', (c) => {
  const e = c.src.entity; if (!e) throw c.fail('permissions.requires.entity');
  const sb = c.g.scoreboard, t = sb.teamOfHolder(sb.holderOf(e, c.g.playerName));
  if (!t) throw c.fail('commands.teammsg.failed.noteam');
  // (the player is the only one who can read it: it gets it when it sent it or is on the team)
  const toPlayer = e.isPlayer || sb.teamOfHolder(c.g.playerName) === t;
  if (!toPlayer) return 0;
  const shown = withHover('teammsg', c.tr('chat.type.team.hover'), teamShown(t)), text = messageText(c, 'message');
  c.g.chat(decorateChat(c.g, e.isPlayer ? 'team_msg_command_outgoing' : 'team_msg_command_incoming', c.src.display, text, shown));
  return 1;
});
