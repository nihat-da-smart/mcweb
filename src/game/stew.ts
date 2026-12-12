// SuspiciousStewEffects: what a suspicious stew gives when eaten (the suspicious_stew_effects component, kept among the
// stack's other components as SNBT, as commands write it), and SetStewEffectFunction for loot and trades.
import type { ItemStack } from './items';
import { compound, getInt, getString, int, list, readTag, snbt, str, type Tag } from './cmd/tag';

export const STEW_COMPONENT = 'minecraft:suspicious_stew_effects';
/** SuspiciousStewEffects.Entry: an effect and how many ticks it lasts */
export interface StewEffect { id: string; duration: number }
/** SuspiciousStewEffects.DEFAULT_DURATION */
const DEFAULT_DURATION = 160;
const short = (s: string) => s.replace(/^minecraft:/, '');

/** the entries of a component's tag */
export function readStew(t: Tag): StewEffect[] {
  if (t.t !== 'list') return [];
  const out: StewEffect[] = [];
  for (const e of t.v) {
    const id = e.t === 'compound' ? getString(e, 'id') : undefined;
    if (id) out.push({ id: short(id), duration: getInt(e.t === 'compound' ? e : null, 'duration', DEFAULT_DURATION) });
  }
  return out;
}
/** the effects a stack gives (none when it has no component) */
export function stewEffects(s: ItemStack | null | undefined): StewEffect[] {
  const raw = s?.extra?.[STEW_COMPONENT]; if (!raw) return [];
  try { return readStew(readTag(raw, 0).tag); } catch { return []; }
}
/** the component as the game writes it (the id, then the duration where it is not the default) */
export function setStewEffects(s: ItemStack, effects: StewEffect[]) {
  const tag = list(effects.map((e) => compound(e.duration === DEFAULT_DURATION ? { id: str('minecraft:' + e.id) } : { id: str('minecraft:' + e.id), duration: int(e.duration) })));
  (s.extra ??= {})[STEW_COMPONENT] = snbt(tag);
}
/** the component from data (a recipe's result): a list of { id, duration } */
export function stewFromJson(j: unknown): StewEffect[] {
  return Array.isArray(j) ? j.filter((e) => e && typeof e.id === 'string').map((e) => ({ id: short(e.id), duration: typeof e.duration === 'number' ? e.duration : DEFAULT_DURATION })) : [];
}
/**
 * SuspiciousEffectHolder: the flowers (FlowerBlock, WitherRoseBlock, EyeblossomBlock) and the effect each puts into a stew,
 * its seconds made ticks (FlowerBlock.makeEffectList), in the order of the items (getAllEffectHolders)
 */
export const FLOWER_STEW: Record<string, StewEffect> = {
  dandelion: { id: 'saturation', duration: 7 }, golden_dandelion: { id: 'saturation', duration: 7 }, open_eyeblossom: { id: 'blindness', duration: 220 },
  closed_eyeblossom: { id: 'nausea', duration: 140 }, poppy: { id: 'night_vision', duration: 100 }, blue_orchid: { id: 'saturation', duration: 7 },
  allium: { id: 'fire_resistance', duration: 60 }, azure_bluet: { id: 'blindness', duration: 220 }, red_tulip: { id: 'weakness', duration: 140 },
  orange_tulip: { id: 'weakness', duration: 140 }, white_tulip: { id: 'weakness', duration: 140 }, pink_tulip: { id: 'weakness', duration: 140 },
  oxeye_daisy: { id: 'regeneration', duration: 140 }, cornflower: { id: 'jump_boost', duration: 100 }, lily_of_the_valley: { id: 'poison', duration: 220 },
  wither_rose: { id: 'wither', duration: 140 }, torchflower: { id: 'night_vision', duration: 100 },
};
/** MobEffect.isInstantaneous */
const INSTANT = new Set(['instant_health', 'instant_damage', 'saturation']);
/**
 * SetStewEffectFunction: on a suspicious stew, one of the entries at random is added to its effects; its duration is in
 * seconds (ticks for an instantaneous effect)
 */
export function applySetStewEffect(s: ItemStack, f: any, nextInt: (n: number) => number, intOf: (p: unknown) => number): ItemStack {
  const entries: any[] = Array.isArray(f.effects) ? f.effects : [];
  if (s.id !== 'suspicious_stew' || !entries.length) return s;
  const e = entries[nextInt(entries.length)], id = short(String(e.type ?? e.id ?? ''));
  let duration = intOf(e.duration); if (!INSTANT.has(id)) duration *= 20;
  const out = { ...s, extra: { ...(s.extra ?? {}) } };
  setStewEffects(out, [...stewEffects(s), { id, duration }]);
  return out;
}
