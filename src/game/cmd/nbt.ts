// The data of an entity as its save would hold it (Entity.saveWithoutId, the part the port can tell), and NbtUtils.compareNbt:
// what the nbt option of a selector and the data commands read.
import type { Game } from '../../engine/game';
import type { Ent } from './ents';
import type { Mob } from '../mobs/entity';
import type { ItemStack } from '../items';

type Tag = unknown;
/** NbtUtils.compareNbt: every key wanted is there with that value; with partial lists, each wanted element is somewhere in the list */
export function nbtMatches(want: Tag, have: Tag, partial: boolean): boolean {
  if (want === have || want === undefined || want === null) return true;
  if (have === undefined || have === null) return false;
  const num = (v: Tag) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
  if (Array.isArray(want)) {
    if (!Array.isArray(have)) return false;
    if (!partial) return want.length === have.length && want.every((w, i) => nbtMatches(w, have[i], partial));
    if (!want.length) return !have.length;
    if (have.length < want.length) return false;
    return want.every((w) => have.some((h) => nbtMatches(w, h, partial)));
  }
  if (typeof want === 'object') {
    if (typeof have !== 'object' || Array.isArray(have)) return false;
    const h = have as Record<string, Tag>;
    return Object.entries(want as Record<string, Tag>).every(([k, v]) => nbtMatches(v, h[k], partial));
  }
  return num(want) === num(have);
}
/** an ItemStack as the CODEC writes it */
export function stackNbt(s: ItemStack): Record<string, Tag> {
  const o: Record<string, Tag> = { id: 'minecraft:' + s.id, count: s.count };
  const comps: Record<string, Tag> = {};
  if (s.damage) comps['minecraft:damage'] = s.damage;
  if (s.name !== undefined) comps['minecraft:custom_name'] = s.name;
  if (s.ench && Object.keys(s.ench).length) comps['minecraft:enchantments'] = Object.fromEntries(Object.entries(s.ench).map(([k, v]) => ['minecraft:' + k, v]));
  if (s.stored && Object.keys(s.stored).length) comps['minecraft:stored_enchantments'] = Object.fromEntries(Object.entries(s.stored).map(([k, v]) => ['minecraft:' + k, v]));
  if (Object.keys(comps).length) o.components = comps;
  return o;
}
/** Entity.saveWithoutId (and the player's SelectedItem): the common fields, then what each kind adds */
export function entityNbt(g: Game, e: Ent): Record<string, Tag> {
  const o: Record<string, Tag> = {
    Pos: [e.x, e.y, e.z], Rotation: [e.yaw, e.pitch], UUID: uuidInts(e.uuid), Tags: [...e.tags],
  };
  const ref = e.ref as Record<string, unknown>;
  if (typeof ref.onGround === 'boolean') o.OnGround = ref.onGround ? 1 : 0;
  if (typeof ref.vx === 'number') o.Motion = [ref.vx, ref.vy, ref.vz];
  if (typeof ref.fallDistance === 'number') o.fall_distance = ref.fallDistance;
  if (e.isPlayer) {
    const sv = g.survival, inv = sv.inv;
    o.Health = sv.health; o.foodLevel = sv.food; o.foodSaturationLevel = sv.saturation; o.XpLevel = sv.xpLevel; o.XpP = sv.xpProgress;
    o.playerGameType = ['survival', 'creative', 'adventure', 'spectator'].indexOf(sv.mode); o.SelectedItemSlot = inv.selected;
    o.Dimension = g.dim; o.Air = sv.air; o.Fire = sv.fireTicks;
    o.Inventory = inv.items.map((s, i) => (s ? { ...stackNbt(s), Slot: i < 36 ? i : i === 40 ? -106 : 100 + (i - 36) } : null)).filter(Boolean);
    if (inv.held) o.SelectedItem = stackNbt(inv.held);
    o.active_effects = [...sv.effects.list.values()].map((x) => ({ id: 'minecraft:' + x.id, amplifier: x.amp, duration: x.dur }));
  } else if (e.type === 'item') {
    const it = e.ref as { stack: ItemStack; age: number; pickupDelay: number; health?: number };
    o.Item = stackNbt(it.stack); o.Age = it.age; o.PickupDelay = it.pickupDelay; o.Health = it.health ?? 5;
  } else if ('def' in ref) {
    const m = e.ref as Mob;
    o.Health = m.health; o.HurtTime = m.hurtTime; o.DeathTime = m.deathTime; o.Air = m.airSupply; o.Fire = m.fireTicks;
    if (typeof m.data.customName === 'string') o.CustomName = m.data.customName;
    o.NoAI = m.data.noAi ? 1 : 0; o.PersistenceRequired = m.data.persistent ? 1 : 0;
    if (m.age !== undefined) o.Age = m.age;
    o.active_effects = [...m.effects.list.values()].map((x) => ({ id: 'minecraft:' + x.id, amplifier: x.amp, duration: x.dur }));
  }
  return o;
}
/** UUIDUtil.uuidToIntArray */
function uuidInts(u: string): number[] { const h = u.replace(/-/g, '').padStart(32, '0'); return [0, 8, 16, 24].map((i) => parseInt(h.slice(i, i + 8), 16) | 0); }
