// Stats and the ServerStatsCounter: what the player has done, counted by statistic and kept with the world, and the
// StatFormatter that shows each value (a number, tenths of a heart, a distance or a time).

/** StatFormatter: DEFAULT, DIVIDE_BY_TEN, DISTANCE (centimetres) and TIME (ticks) */
export type StatFormat = 'default' | 'divide_by_ten' | 'distance' | 'time';
/** StatType: the kinds of statistic, by their registry name (the custom ones are the general statistics) */
export type StatType = 'custom' | 'mined' | 'crafted' | 'used' | 'broken' | 'picked_up' | 'dropped' | 'killed' | 'killed_by';
/** Stats: the custom statistics in the order the game registers them, with how each is shown */
export const CUSTOM_STATS: [string, StatFormat][] = [
  ['leave_game', 'default'], ['play_time', 'time'], ['total_world_time', 'time'], ['time_since_death', 'time'], ['time_since_rest', 'time'],
  ['sneak_time', 'time'], ['walk_one_cm', 'distance'], ['crouch_one_cm', 'distance'], ['sprint_one_cm', 'distance'],
  ['walk_on_water_one_cm', 'distance'], ['fall_one_cm', 'distance'], ['climb_one_cm', 'distance'], ['fly_one_cm', 'distance'],
  ['walk_under_water_one_cm', 'distance'], ['minecart_one_cm', 'distance'], ['boat_one_cm', 'distance'], ['pig_one_cm', 'distance'],
  ['happy_ghast_one_cm', 'distance'], ['horse_one_cm', 'distance'], ['aviate_one_cm', 'distance'], ['swim_one_cm', 'distance'],
  ['strider_one_cm', 'distance'], ['nautilus_one_cm', 'distance'], ['jump', 'default'], ['drop', 'default'],
  ['damage_dealt', 'divide_by_ten'], ['damage_dealt_absorbed', 'divide_by_ten'], ['damage_dealt_resisted', 'divide_by_ten'],
  ['damage_taken', 'divide_by_ten'], ['damage_blocked_by_shield', 'divide_by_ten'], ['damage_absorbed', 'divide_by_ten'],
  ['damage_resisted', 'divide_by_ten'], ['deaths', 'default'], ['mob_kills', 'default'], ['animals_bred', 'default'],
  ['player_kills', 'default'], ['fish_caught', 'default'], ['talked_to_villager', 'default'], ['traded_with_villager', 'default'],
  ['eat_cake_slice', 'default'], ['fill_cauldron', 'default'], ['use_cauldron', 'default'], ['clean_armor', 'default'],
  ['clean_banner', 'default'], ['clean_shulker_box', 'default'], ['interact_with_brewingstand', 'default'],
  ['interact_with_beacon', 'default'], ['inspect_dropper', 'default'], ['inspect_hopper', 'default'], ['inspect_dispenser', 'default'],
  ['play_noteblock', 'default'], ['tune_noteblock', 'default'], ['pot_flower', 'default'], ['trigger_trapped_chest', 'default'],
  ['open_enderchest', 'default'], ['enchant_item', 'default'], ['play_record', 'default'], ['interact_with_furnace', 'default'],
  ['interact_with_crafting_table', 'default'], ['open_chest', 'default'], ['sleep_in_bed', 'default'], ['sleep_in_straw_bed', 'default'],
  ['open_shulker_box', 'default'], ['open_barrel', 'default'], ['interact_with_blast_furnace', 'default'], ['interact_with_smoker', 'default'],
  ['interact_with_lectern', 'default'], ['interact_with_campfire', 'default'], ['interact_with_cartography_table', 'default'],
  ['interact_with_loom', 'default'], ['interact_with_stonecutter', 'default'], ['bell_ring', 'default'], ['raid_trigger', 'default'],
  ['raid_win', 'default'], ['interact_with_anvil', 'default'], ['interact_with_grindstone', 'default'], ['target_hit', 'default'],
  ['interact_with_smithing_table', 'default'],
];
const FORMAT_OF = new Map(CUSTOM_STATS);

/** DecimalFormat("########0.00"): two decimals, rounded half to even on the exact value of the double */
export function twoDecimals(x: number): string {
  const s = Math.abs(x).toFixed(20), dot = s.indexOf('.'), int = s.slice(0, dot), dec = s.slice(dot + 1);
  let keep = BigInt(int + dec.slice(0, 2));
  const rest = dec.slice(2), half = '5'.padEnd(rest.length, '0');
  if (rest > half || (rest === half && keep % 2n === 1n)) keep += 1n;
  const t = keep.toString().padStart(3, '0');
  return (x < 0 && keep !== 0n ? '-' : '') + t.slice(0, -2) + '.' + t.slice(-2);
}
/** Double.toString for the seconds of a short time: always with a decimal point */
const javaDouble = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
/** StatFormatter.format */
export function formatStat(fmt: StatFormat, value: number): string {
  switch (fmt) {
    case 'divide_by_ten': return twoDecimals(value * 0.1);
    case 'distance': {
      const m = value / 100, km = m / 1000;
      return km > 0.5 ? twoDecimals(km) + ' km' : m > 0.5 ? twoDecimals(m) + ' m' : value + ' cm';
    }
    case 'time': {
      const s = value / 20, min = s / 60, h = min / 60, d = h / 24, y = d / 365;
      return y > 0.5 ? twoDecimals(y) + ' y' : d > 0.5 ? twoDecimals(d) + ' d' : h > 0.5 ? twoDecimals(h) + ' h' : min > 0.5 ? twoDecimals(min) + ' min' : javaDouble(s) + ' s';
    }
    default: return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
}
/** how a statistic is shown: the custom ones by their formatter, the rest as plain counts */
export function statFormat(type: StatType, id: string): StatFormat { return type === 'custom' ? FORMAT_OF.get(id) ?? 'default' : 'default'; }
const MAX_INT = 2147483647;

/** StatsCounter (ServerStatsCounter): the values, saved as the game saves world/stats/<uuid>.json */
export class StatsCounter {
  private readonly values = new Map<string, number>();
  /** told of every change (statistics-based scores and the tutorial follow these) */
  onChange: ((type: StatType, id: string, value: number) => void) | null = null;
  private key(type: StatType, id: string) { return type + ' ' + id; }
  get(type: StatType, id: string): number { return this.values.get(this.key(type, id)) ?? 0; }
  /** StatsCounter.setValue */
  set(type: StatType, id: string, value: number) {
    const k = this.key(type, id);
    if (value === 0) this.values.delete(k); else this.values.set(k, value);
    this.onChange?.(type, id, value);
  }
  /** StatsCounter.increment: adds up to the largest int */
  award(type: StatType, id: string, count = 1) { this.set(type, id, Math.min(this.get(type, id) + count, MAX_INT)); }
  /** Player.awardStat for a custom statistic */
  custom(id: string, count = 1) { this.award('custom', id, count); }
  /** Player.resetStat */
  reset(type: StatType, id: string) { this.set(type, id, 0); }
  /** every statistic of a type with a value */
  entries(type: StatType): [string, number][] {
    const out: [string, number][] = [], pre = type + ' ';
    for (const [k, v] of this.values) if (k.startsWith(pre)) out.push([k.slice(pre.length), v]);
    return out;
  }
  /** ServerStatsCounter.toJson: {"stats": {"minecraft:custom": {"minecraft:jump": 1}, ...}} */
  toJSON(): { stats: Record<string, Record<string, number>> } {
    const stats: Record<string, Record<string, number>> = {};
    for (const [k, v] of this.values) {
      const sp = k.indexOf(' '), type = 'minecraft:' + k.slice(0, sp), id = k.slice(sp + 1);
      (stats[type] ??= {})[id.includes(':') ? id : 'minecraft:' + id] = v;
    }
    return { stats };
  }
  /** ServerStatsCounter.parse */
  load(o: unknown) {
    this.values.clear();
    const stats = (o as { stats?: Record<string, Record<string, number>> } | null)?.stats;
    if (!stats || typeof stats !== 'object') return;
    for (const [type, group] of Object.entries(stats)) {
      if (!group || typeof group !== 'object') continue;
      const t = type.replace('minecraft:', '');
      for (const [id, v] of Object.entries(group)) if (typeof v === 'number' && v !== 0) this.values.set(t + ' ' + id.replace('minecraft:', ''), Math.trunc(v));
    }
  }
}
