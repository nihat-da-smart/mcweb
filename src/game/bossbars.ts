// Custom boss bars (CustomBossEvents, CustomBossEvent): the bars /bossbar makes, kept with the world (whichever dimension
// the player is in) and shown to the players they list while they are visible.

/** BossBarColor, in its order */
export const BAR_COLORS = ['pink', 'blue', 'red', 'green', 'yellow', 'purple', 'white'];
/** BossBarOverlay, in its order */
export const BAR_STYLES = ['progress', 'notched_6', 'notched_10', 'notched_12', 'notched_20'];
/** BossBarColor.getFormatting: the chat colour a bar's name in brackets takes */
export const BAR_TEXT: Record<string, string> = { pink: 'c', blue: '9', red: '4', green: 'a', yellow: 'e', purple: '1', white: 'f' };

export interface CustomBar {
  /** the bar's id (a namespaced name) and the name it shows (formatted text) */
  id: string; name: string;
  color: string; style: string; value: number; max: number; visible: boolean;
  /** BossEvent.progress: the value over the maximum, held to 0..1 (as a float) */
  progress: number;
  /** the players it is shown to, by UUID */
  players: Set<string>;
  /** what only saved data sets: the world darkened, the boss music, the fog */
  darken: boolean; music: boolean; fog: boolean;
}

/** String.hashCode */
const strHash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; };
/** HashMap.hash of an Identifier (31 times the namespace's hash plus the path's), spread */
function idHash(id: string): number {
  const i = id.indexOf(':'), h = (Math.imul(31, strHash(id.slice(0, i))) + strHash(id.slice(i + 1))) | 0;
  return h ^ (h >>> 16);
}
const f = Math.fround;

export class CustomBars {
  private map = new Map<string, CustomBar>();
  /** the HashMap's table: 16, doubled whenever three quarters of it are used, never smaller again */
  private cap = 16;
  dirty = false;
  get(id: string): CustomBar | undefined { return this.map.get(id); }
  get size() { return this.map.size; }
  /** CustomBossEvents.getEvents: in the order the HashMap goes through them (by bucket, then as they came) */
  list(): CustomBar[] {
    const mask = this.cap - 1;
    return [...this.map.values()].map((b, i) => ({ b, i, k: idHash(b.id) & mask })).sort((a, c) => a.k - c.k || a.i - c.i).map((e) => e.b);
  }
  ids(): string[] { return this.list().map((b) => b.id); }
  /** CustomBossEvents.create: white, a plain progress bar, visible, at 0 of 100, shown to nobody */
  create(id: string, name: string): CustomBar {
    const b: CustomBar = { id, name, color: 'white', style: 'progress', value: 0, max: 100, visible: true, progress: 0, players: new Set(), darken: false, music: false, fog: false };
    this.map.set(id, b);
    while (this.map.size > this.cap * 0.75) this.cap *= 2;
    this.dirty = true;
    return b;
  }
  remove(b: CustomBar) { if (this.map.delete(b.id)) this.dirty = true; }
  /** CustomBossEvent.setValue and setMax: the progress follows */
  setValue(b: CustomBar, v: number) { b.value = v; b.progress = Math.min(Math.max(f(f(v) / f(b.max)), 0), 1); this.dirty = true; }
  setMax(b: CustomBar, v: number) { b.max = v; b.progress = Math.min(Math.max(f(f(b.value) / f(v)), 0), 1); this.dirty = true; }
  save(): unknown[] { return [...this.map.values()].map((b) => ({ ...b, players: [...b.players] })); }
  load(data: unknown) {
    this.map.clear(); this.cap = 16; this.dirty = false;
    if (!Array.isArray(data)) return;
    for (const d of data as Record<string, unknown>[]) {
      if (!d || typeof d.id !== 'string') continue;
      const b = this.create(d.id, typeof d.name === 'string' ? d.name : d.id);
      b.visible = d.visible !== false;
      this.setValue(b, typeof d.value === 'number' ? d.value : 0); this.setMax(b, typeof d.max === 'number' && d.max > 0 ? d.max : 100);
      if (BAR_COLORS.includes(d.color as string)) b.color = d.color as string;
      if (BAR_STYLES.includes(d.style as string)) b.style = d.style as string;
      b.darken = d.darken === true; b.music = d.music === true; b.fog = d.fog === true;
      if (Array.isArray(d.players)) for (const u of d.players) if (typeof u === 'string') b.players.add(u);
    }
    this.dirty = false;
  }
}
