// The scoreboard (Scoreboard, ServerScoreboard): objectives with their criteria, the scores of holders (a player by its
// name, any other entity by its uuid, or a made-up name), teams and their members, and the display slots. Kept with the world.
import type { Ent } from './cmd/ents';

export interface Objective { name: string; criteria: string; /** the display name (formatted text) */ display: string; render: 'integer' | 'hearts'; autoUpdate: boolean; /** NumberFormat: blank, fixed text, or styled */ format?: unknown }
export interface Score { value: number; /** a trigger objective's score stays locked until enabled */ locked: boolean; display?: string; format?: unknown }
export interface Team {
  name: string; display: string; color: string; prefix: string; suffix: string; friendlyFire: boolean; seeFriendlyInvisibles: boolean;
  nametagVisibility: string; deathMessageVisibility: string; collisionRule: string;
}
/** DisplaySlot names */
export const DISPLAY_SLOTS = ['list', 'sidebar', 'below_name', ...['black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray', 'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white'].map((c) => 'sidebar.team.' + c)];

export class Scoreboard {
  objectives = new Map<string, Objective>();
  /** the scores by holder, then by objective (in the order they came) */
  scores = new Map<string, Map<string, Score>>();
  teams = new Map<string, Team>(); private memberTeam = new Map<string, string>();
  /** the objective shown in each display slot */
  slots = new Map<string, string>();
  /** told when something shown may have changed */
  onChange: () => void = () => {};
  /** ScoreHolder.getScoreboardName: a player's name, any other entity's uuid */
  // (another player on a server is held by its name too)
  holderOf(e: Ent, playerName: string): string { const rn = (e.ref as { data?: { remoteName?: string } }).data?.remoteName; return e.isPlayer ? playerName : rn ?? e.uuid; }
  teamOf(e: Ent, playerName = 'Player'): string | undefined { return this.memberTeam.get(this.holderOf(e, playerName)); }
  teamOfHolder(h: string): Team | undefined { const t = this.memberTeam.get(h); return t ? this.teams.get(t) : undefined; }
  scoreOf(e: Ent, objective: string, playerName = 'Player'): number | undefined { return this.get(this.holderOf(e, playerName), objective)?.value; }
  get(holder: string, objective: string): Score | undefined { return this.scores.get(holder)?.get(objective); }
  /** getOrCreatePlayerScore: a new score starts at 0 (a trigger's locked) */
  getOrCreate(holder: string, objective: string): Score {
    let m = this.scores.get(holder); if (!m) this.scores.set(holder, (m = new Map()));
    let s = m.get(objective);
    if (!s) { s = { value: 0, locked: this.objectives.get(objective)?.criteria === 'trigger' }; m.set(objective, s); }
    return s;
  }
  set(holder: string, objective: string, value: number) { this.getOrCreate(holder, objective).value = value | 0; this.onChange(); }
  /** resetSinglePlayerScore / resetAllPlayerScores */
  reset(holder: string, objective?: string) {
    const m = this.scores.get(holder); if (!m) return;
    if (objective) m.delete(objective); else m.clear();
    if (!m.size) this.scores.delete(holder);
    this.onChange();
  }
  /** listPlayerScores */
  scoresOf(holder: string): [string, Score][] { return [...(this.scores.get(holder) ?? new Map()).entries()]; }
  holders(): string[] { return [...this.scores.keys()]; }
  addObjective(o: Objective) { this.objectives.set(o.name, o); this.onChange(); }
  removeObjective(name: string) {
    this.objectives.delete(name);
    for (const [h, m] of this.scores) { m.delete(name); if (!m.size) this.scores.delete(h); }
    for (const [slot, o] of [...this.slots]) if (o === name) this.slots.delete(slot);
    this.onChange();
  }
  addTeam(name: string): Team {
    const t: Team = { name, display: name, color: 'reset', prefix: '', suffix: '', friendlyFire: true, seeFriendlyInvisibles: true, nametagVisibility: 'always', deathMessageVisibility: 'always', collisionRule: 'always' };
    this.teams.set(name, t); this.onChange(); return t;
  }
  removeTeam(name: string) { this.teams.delete(name); for (const [h, t] of [...this.memberTeam]) if (t === name) this.memberTeam.delete(h); this.onChange(); }
  /** addPlayerToTeam: leaving any other team first; false when it was already in this one */
  join(holder: string, team: string): boolean { if (this.memberTeam.get(holder) === team) return false; this.memberTeam.set(holder, team); this.onChange(); return true; }
  leave(holder: string): boolean { const had = this.memberTeam.delete(holder); if (had) this.onChange(); return had; }
  /** entityRemoved: an entity other than the player that is gone for good loses its scores and its team */
  entityRemoved(holder: string) { if (this.scores.has(holder)) this.reset(holder); this.leave(holder); }
  members(team: string): string[] { return [...this.memberTeam].filter(([, t]) => t === team).map(([h]) => h); }
  save() {
    return {
      objectives: [...this.objectives.values()], slots: Object.fromEntries(this.slots),
      scores: [...this.scores].map(([h, m]) => [h, [...m].map(([o, s]) => [o, s])]), teams: [...this.teams.values()], members: Object.fromEntries(this.memberTeam),
    };
  }
  load(d: unknown) {
    this.objectives.clear(); this.scores.clear(); this.teams.clear(); this.memberTeam.clear(); this.slots.clear();
    const o = d as ReturnType<Scoreboard['save']> | undefined; if (!o || typeof o !== 'object') return;
    for (const ob of o.objectives ?? []) this.objectives.set(ob.name, ob);
    for (const [k, v] of Object.entries(o.slots ?? {})) this.slots.set(k, v as string);
    for (const [h, list] of o.scores ?? []) this.scores.set(h as string, new Map(list as [string, Score][]));
    for (const t of o.teams ?? []) this.teams.set(t.name, t);
    for (const [h, t] of Object.entries(o.members ?? {})) this.memberTeam.set(h, t as string);
  }
}
