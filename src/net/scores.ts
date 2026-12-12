// The server's scoreboard (the client's Scoreboard as ClientPacketListener fills it): objectives with their display
// names, how they show and their number formats, the display slots, the scores (with their own display names and
// formats) and the teams with their members. The port's own Scoreboard holds them, so the sidebar, the names of
// players and mobs and the player list show them as on a world of its own.
import type { RemoteSession } from './session';
import type { Reader } from './buf';
import { DISPLAY_SLOTS, type Team } from '../game/scoreboard';
import { readTag } from './nbt';
import { nbtJson } from './proto';

/** Team.Visibility and Team.CollisionRule by their ids, as the port names them */
const VISIBILITY = ['always', 'never', 'hideForOtherTeams', 'hideForOwnTeam'];
const COLLISION = ['always', 'never', 'pushOtherTeams', 'pushOwnTeam'];
/** TeamColor by its id */
const COLORS = ['black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray', 'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white'];

export class RemoteScores {
  constructor(readonly s: RemoteSession) {}
  private get sb() { return this.s.g.scoreboard; }
  private comp(r: Reader): string { return this.s.text(this.s.component(r)); }
  /** NumberFormatTypes.STREAM_CODEC: blank, styled (a style) or fixed (a component) */
  private numberFormat(r: Reader): unknown {
    const t = r.varInt();
    if (t === 0) return { type: 'blank' };
    if (t === 1) { const tag = readTag(r); return { type: 'styled', style: tag ? nbtJson(tag) : {} }; }
    return { type: 'fixed', text: this.comp(r) };
  }

  /** ClientboundSetObjectivePacket: 0 added, 1 removed, 2 changed */
  objective(r: Reader) {
    const name = r.str(), method = r.i8(), sb = this.sb;
    if (method === 1) { sb.removeObjective(name); return; }
    const display = this.comp(r), render = r.varInt() === 1 ? 'hearts' : 'integer', format = r.opt(() => this.numberFormat(r)) ?? undefined;
    const o = sb.objectives.get(name);
    if (method === 0 && !o) sb.addObjective({ name, criteria: 'dummy', display, render, autoUpdate: false, format });
    else if (o) { o.display = display; o.render = render; o.format = format; sb.onChange(); }
  }
  /** ClientboundSetDisplayObjectivePacket: an empty name clears the slot */
  display(r: Reader) {
    const slot = DISPLAY_SLOTS[r.varInt()] ?? 'list', name = r.str(), sb = this.sb;
    if (name) sb.slots.set(slot, name); else sb.slots.delete(slot);
    sb.onChange();
  }
  /** ClientboundSetScorePacket: the value, and the score's own display name and number format */
  score(r: Reader) {
    const owner = r.str(), objective = r.str(), value = r.varInt();
    const display = r.opt(() => this.comp(r)), format = r.opt(() => this.numberFormat(r));
    const sb = this.sb; if (!sb.objectives.has(objective)) return;
    const s = sb.getOrCreate(owner, objective);
    s.value = value; s.display = display ?? undefined; s.format = format ?? undefined;
    sb.onChange();
  }
  /** ClientboundResetScorePacket: one objective's score of the holder, or all of them */
  reset(r: Reader) {
    const owner = r.str(), objective = r.opt(() => r.str());
    this.sb.reset(owner, objective ?? undefined);
  }
  /** ClientboundSetPlayerTeamPacket: 0 added (with members), 1 removed, 2 changed, 3 members join, 4 members leave */
  team(r: Reader) {
    const name = r.str(), method = r.i8(), sb = this.sb;
    if (method === 1) { sb.removeTeam(name); return; }
    // (ADD makes the team, or keeps the one of that name; anything else for a team not known is let go)
    const t: Team | undefined = method === 0 ? sb.teams.get(name) ?? sb.addTeam(name) : sb.teams.get(name);
    if (method === 0 || method === 2) {
      const display = this.comp(r), prefix = this.comp(r), suffix = this.comp(r);
      const vis = VISIBILITY[r.varInt()] ?? 'always', coll = COLLISION[r.varInt()] ?? 'always', color = r.opt(() => COLORS[r.varInt()] ?? 'white'), options = r.u8();
      if (t) {
        t.display = display; t.prefix = prefix; t.suffix = suffix; t.nametagVisibility = vis; t.collisionRule = coll;
        t.color = color ?? 'reset'; t.friendlyFire = (options & 1) !== 0; t.seeFriendlyInvisibles = (options & 2) !== 0;
        sb.onChange();
      }
    }
    if (method === 0 || method === 3 || method === 4) {
      const players = r.list(() => r.str());
      if (t) for (const p of players) { if (method === 4) { if (sb.teamOfHolder(p) === t) sb.leave(p); } else sb.join(p, name); }
    }
  }
}
