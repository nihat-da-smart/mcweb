// The data of an entity as the game saves it (Entity.saveWithoutId and what each kind adds, NbtPredicate.getEntityTagToCompare),
// and Entity.load: data written back into the entity (what /data merge and modify, and execute store, change).
import type { Game } from '../../engine/game';
import type { Ent } from './ents';
import type { Mob } from '../mobs/entity';
import type { ItemStack } from '../items';
import type { Effect } from '../effects';
import {
  type Tag, type Compound, compound, put, str, int, byte, short, float, double, long, list, intArray, isNumeric,
  getNum, getBool, getInt, getShort, getFloat, getDouble, getString, getCompound, getList, intValue, doubleValue, floatValue, byteValue,
  uuidInts, toJson, fromJson,
} from './tag';
import { stackTag, stackOf, textOf } from './itemnbt';
import { mobEquipment } from './slots';
import { type Display, isDisplayType, BILLBOARDS, ITEM_CONTEXTS, ALIGNS, identity, decompose, axisAngle, normalizeQ, type Transform, type V3, type Q4, type PlayerAction } from '../displays';
import { renderText } from './text';
import { readStew } from '../stew';
import type { Cushion } from '../cushions';
import { type Mannequin, MODEL_PARTS, ALL_PARTS, MANNEQUIN_POSES } from '../mobs/mannequin';
import { DEFAULT_POSE as DEFAULT_STAND_POSE } from '../mobs/armorstand';
import { Source } from './source';
import { plain } from './tag';
import { attributeInfo, kindBase, knowsAttributes, type Attrs } from '../attributes';

export const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short_ = (id: string) => id.replace(/^minecraft:/, '');
const vec = (a: number, b: number, c: number) => list([double(a), double(b), double(c)]);
const dye = (name: string | undefined, d: string) => byte(Math.max(0, DYES.indexOf(name ?? d)));
const dyeOf = (t: Tag | undefined, d: string) => (isNumeric(t) ? DYES[intValue(t) & 15] ?? d : t?.t === 'string' ? short_(t.v) : d);
const MODES = ['survival', 'creative', 'adventure', 'spectator'];
export const PLAYER_UUID = '00000000-0000-4000-8000-000000000001';
/** the item an entity of this port carries: its own data's custom compound (Entity.customData), kept typed */
type Custom = { customData?: unknown };

/** a list of the stacks of a container with their slots (ItemStackWithSlot: Slot first) */
function slotted(items: (ItemStack | null)[], from = 0, n = items.length): Tag {
  const out: Tag[] = [];
  for (let i = from; i < from + n; i++) { const s = items[i]; if (s && s.count > 0) { const c = compound({ Slot: byte(i - from) }); for (const [k, v] of stackTag(s).v) put(c, k, v); out.push(c); } }
  return list(out);
}
/** MobEffectInstance.CODEC */
function effectTag(e: Effect): Compound {
  const c = compound({ id: str(ns(e.id)) });
  if (e.amp) put(c, 'amplifier', byte(e.amp));
  if (e.dur) put(c, 'duration', int(e.dur));
  if (e.ambient) put(c, 'ambient', byte(1));
  if (e.particles === false) put(c, 'show_particles', byte(0));
  put(c, 'show_icon', byte(e.icon === false ? 0 : 1));
  return c;
}
function effectOf(t: Tag): Effect | null {
  if (t.t !== 'compound') return null;
  const id = getString(t, 'id'); if (!id) return null;
  const e: Effect = { id: short_(id), amp: getInt(t, 'amplifier', 0) & 255, dur: getInt(t, 'duration', 0) };
  if (getBool(t, 'ambient', false)) e.ambient = true;
  if (!getBool(t, 'show_particles', true)) e.particles = false;
  if (!getBool(t, 'show_icon', true)) e.icon = false;
  return e;
}
/** Waypoint.Icon.CODEC: the style (minecraft:default unless set) and the colour if one was set */
function iconTag(i: { style?: string; color?: number }): Tag { const t = compound({ style: str(i.style ?? 'minecraft:default') }); if (i.color !== undefined) put(t, 'color', int(i.color)); return t; }
/**
 * AttributeInstance.Packed: the attributes a living thing has looked at, with their base values (its own where it has one)
 * and the modifiers added to them (with any others it has a part of its own in)
 */
function attributesTag(list_: [string, number][], own?: Attrs, kind?: string): Tag {
  const all: [string, number][] = list_.map(([id, b]) => [id, own?.base.get(id) ?? b]);
  if (own) for (const id of new Set([...own.base.keys(), ...own.mods.keys()])) if (!list_.some(([k]) => k === id)) all.push([id, own.base.get(id) ?? kindBase(kind ?? '', id) ?? attributeInfo(id)?.default ?? 0]);
  return list(all.map(([id, base]) => {
    const t = compound({ id: str(ns(id)), base: double(base) }), mods = own?.mods.get(id);
    if (mods?.size) put(t, 'modifiers', list([...mods].map(([k, m]) => compound({ id: str(k), amount: double(m.amount), operation: str(m.operation ?? 'add_value') }))));
    return t;
  }));
}
/** the base fields every entity saves (Entity.saveWithoutId up to addAdditionalSaveData) */
function base(e: Ent, o: { fireImmune?: number; vx?: number; vy?: number; vz?: number; fall?: number; fire?: number; air?: number; onGround?: boolean; invulnerable?: boolean; invulTime?: number; name?: string; nameVisible?: boolean; silent?: boolean; noGravity?: boolean; glowing?: boolean; frozen?: number; custom?: unknown }): Compound {
  const c = compound({
    Pos: vec(e.x, e.y, e.z), Motion: vec(o.vx ?? 0, o.vy ?? 0, o.vz ?? 0), Rotation: list([float(e.yaw), float(e.pitch)]),
    // (Entity.remainingFireTicks starts at minus the ticks it shrugs fire off for: -1, a player's -20)
    fall_distance: double(o.fall ?? 0), Fire: short(o.fire && o.fire > 0 ? o.fire : o.fireImmune ?? -1), Air: short(o.air ?? 300), OnGround: byte(!!o.onGround),
    Invulnerable: byte(!!o.invulnerable), PortalCooldown: int(0),
  });
  if (o.invulTime && o.invulTime > 0) put(c, 'invulnerable_time', int(o.invulTime));
  put(c, 'UUID', intArray(uuidInts(e.uuid) ?? [0, 0, 0, 0]));
  if (o.name !== undefined) put(c, 'CustomName', str(o.name));
  if (o.nameVisible) put(c, 'CustomNameVisible', byte(1));
  if (o.silent) put(c, 'Silent', byte(1));
  if (o.noGravity) put(c, 'NoGravity', byte(1));
  if (o.glowing) put(c, 'Glowing', byte(1));
  if (o.frozen && o.frozen > 0) put(c, 'TicksFrozen', int(o.frozen));
  if (e.tags.size) put(c, 'Tags', list([...e.tags].map(str)));
  const custom = o.custom ? fromJson(o.custom) : null;
  if (custom && custom.t === 'compound' && custom.v.size) put(c, 'data', custom);
  return c;
}

/** NbtPredicate.getEntityTagToCompare: what an entity saves, and a player's selected item */
export function entityData(g: Game, e: Ent): Compound {
  if (e.isPlayer) return playerData(g, e);
  const ref = e.ref as Record<string, any>;
  if ('def' in ref) return mobData(g, e, ref as unknown as Mob);
  if (isDisplayType(e.type)) return displayData(g, e, ref as unknown as Display);
  if (e.type === 'cushion') {
    // BlockAttachedEntity and Cushion.addAdditionalSaveData: the block it is in, its colour
    const cu = ref as unknown as Cushion, c = base(e, { custom: cu.customData, name: cu.name });
    put(c, 'block_pos', intArray([Math.floor(cu.x), Math.floor(cu.y), Math.floor(cu.z)])); put(c, 'color', str(cu.color));
    return c;
  }
  switch (e.type) {
    case 'item': {
      const c = base(e, { vx: ref.vx, vy: ref.vy, vz: ref.vz, fall: ref.fall, fire: ref.fireTicks, onGround: ref.onGround, custom: (ref as Custom).customData });
      put(c, 'Health', short(ref.health ?? 5)); put(c, 'Age', short(ref.age)); put(c, 'PickupDelay', short(ref.pickupDelay));
      if (ref.thrower) put(c, 'Thrower', intArray(uuidInts(PLAYER_UUID)!));
      put(c, 'Item', stackTag(ref.stack));
      return c;
    }
    case 'experience_orb': {
      const c = base(e, { vx: ref.vx, vy: ref.vy, vz: ref.vz, custom: (ref as Custom).customData });
      put(c, 'Health', short(5)); put(c, 'Age', short(ref.age)); put(c, 'Value', short(ref.value)); put(c, 'Count', int(ref.count ?? 1));
      return c;
    }
    case 'tnt': {
      const c = base(e, { vx: ref.vx, vy: ref.vy, vz: ref.vz, custom: (ref as Custom).customData });
      put(c, 'fuse', short(ref.fuse ?? 80)); put(c, 'block_state', compound({ Name: str('minecraft:tnt'), Properties: compound({ unstable: str('false') }) }));
      return c;
    }
    case 'arrow': case 'spectral_arrow': case 'trident': {
      const c = base(e, { vx: ref.vx, vy: ref.vy, vz: ref.vz, custom: (ref as Custom).customData });
      if (ref.owner === 'player') put(c, 'Owner', intArray(uuidInts(PLAYER_UUID)!));
      put(c, 'HasBeenShot', byte(1));
      put(c, 'life', short(ref.life ?? 0)); put(c, 'shake', byte(ref.shake ?? 0)); put(c, 'inGround', byte(!!ref.inGround));
      put(c, 'pickup', byte(ref.pickup ?? 1)); put(c, 'damage', double(ref.damage ?? 2)); put(c, 'crit', byte(!!ref.crit)); put(c, 'PierceLevel', byte(ref.pierce ?? 0));
      put(c, 'SoundEvent', str(e.type === 'trident' ? 'minecraft:item.trident.hit_ground' : 'minecraft:entity.arrow.hit'));
      put(c, 'item', stackTag(ref.stack ?? { id: e.type === 'trident' ? 'trident' : e.type, count: 1 }));
      return c;
    }
    default: break;
  }
  const c = base(e, { vx: ref.vx, vy: ref.vy, vz: ref.vz, custom: (ref as Custom).customData, name: typeof ref.name === 'string' ? ref.name : undefined });
  // (Painting.addAdditionalSaveData: the way it faces by its 2D value, south, west, north, east)
  if (e.type === 'painting') { put(c, 'block_pos', intArray([Math.floor(ref.x), Math.floor(ref.y), Math.floor(ref.z)])); if (ref.dir >= 2) put(c, 'facing', byte([0, 0, 2, 0, 1, 3][ref.dir])); if (ref.variant) put(c, 'variant', str(ns(ref.variant))); }
  if (e.type === 'item_frame' || e.type === 'glow_item_frame') {
    put(c, 'block_pos', intArray([ref.x, ref.y, ref.z]));
    if (ref.item) put(c, 'Item', stackTag(ref.item));
    put(c, 'ItemRotation', byte(ref.rotation ?? 0)); put(c, 'ItemDropChance', float(1)); put(c, 'Facing', byte(ref.dir ?? 0)); put(c, 'Invisible', byte(!!ref.invisible)); put(c, 'Fixed', byte(!!ref.fixed));
  }
  if (e.type.endsWith('minecart')) { put(c, 'FlippedRotation', byte(!!ref.flipped)); put(c, 'HasTicked', byte(1)); }
  return c;
}

function playerData(g: Game, e: Ent): Compound {
  const sv = g.survival, p = g.player, inv = sv.inv;
  const c = base(e, { fireImmune: -20, vx: p.vx, vy: p.vy, vz: p.vz, fall: p.fallDistance, fire: sv.fireTicks, air: sv.air, onGround: p.onGround, frozen: sv.ticksFrozen });
  put(c, 'Health', float(sv.health)); put(c, 'HurtTime', short(sv.hurtTime)); put(c, 'DeathTime', short(sv.deathTime));
  put(c, 'AbsorptionAmount', float(sv.absorption)); put(c, 'current_impulse_context_reset_grace_time', int(0));
  put(c, 'attributes', attributesTag(([['max_health', 20], ['movement_speed', 0.1], ['attack_damage', 1], ['attack_speed', 4], ['luck', 0], ['block_interaction_range', 4.5], ['entity_interaction_range', 3], ['step_height', 0.6], ['gravity', 0.08], ['scale', 1], ['safe_fall_distance', 3], ['fall_damage_multiplier', 1], ['jump_strength', 0.42], ['movement_efficiency', 0], ['water_movement_efficiency', 0], ['oxygen_bonus', 0], ['burning_time', 1], ['sneaking_speed', 0.3], ['mining_efficiency', 0], ['submerged_mining_speed', 0.2], ['block_break_speed', 1], ['camera_distance', 4], ['waypoint_transmit_range', 60000000], ['waypoint_receive_range', 60000000]] as [string, number][]).map(([id, b]) => [id, kindBase('player', id) ?? b] as [string, number]), g.survival.attrs, 'player'));
  { const wi = g.survival.waypointIcon; if (wi.style !== undefined || wi.color !== undefined) put(c, 'locator_bar_icon', iconTag(wi)); }
  if (sv.effects.list.size) put(c, 'active_effects', list([...sv.effects.list.values()].map(effectTag)));
  put(c, 'FallFlying', byte(!!(p as { fallFlying?: boolean }).fallFlying));
  put(c, 'Brain', compound({ memories: compound() }));
  const eq = compound();
  if (inv.items[40]) put(eq, 'offhand', stackTag(inv.items[40]!));
  for (const [slot, i] of [['feet', 36], ['legs', 37], ['chest', 38], ['head', 39]] as const) if (inv.items[i]) put(eq, slot, stackTag(inv.items[i]!));
  if (eq.v.size) put(c, 'equipment', eq);
  put(c, 'DataVersion', int(5136));
  put(c, 'Inventory', slotted(inv.items, 0, 36));
  put(c, 'SelectedItemSlot', int(inv.selected)); put(c, 'SleepTimer', short(0));
  put(c, 'XpP', float(sv.xpProgress)); put(c, 'XpLevel', int(sv.xpLevel)); put(c, 'XpTotal', int(sv.xpTotal)); put(c, 'XpSeed', int(sv.enchantSeed)); put(c, 'Score', int(sv.xpTotal));
  put(c, 'foodLevel', int(sv.food)); put(c, 'foodTickTimer', int(0)); put(c, 'foodSaturationLevel', float(sv.saturation)); put(c, 'foodExhaustionLevel', float(sv.exhaustion));
  const creative = sv.mode === 'creative', spect = sv.mode === 'spectator';
  put(c, 'abilities', compound({ invulnerable: byte(creative || spect), flying: byte(p.flying), mayfly: byte(creative || spect), instabuild: byte(creative), mayBuild: byte(sv.mode !== 'adventure' && !spect), flySpeed: float(0.05), walkSpeed: float(0.1) }));
  put(c, 'EnderItems', slotted(sv.enderItems));
  put(c, 'warden_spawn_tracker', compound({ ticks_since_last_warning: int(0), warning_level: int(0), cooldown_ticks: int(0) }));
  put(c, 'playerGameType', int(MODES.indexOf(sv.mode)));
  if (sv.previousMode) put(c, 'previousPlayerGameType', int(MODES.indexOf(sv.previousMode)));
  put(c, 'seenCredits', byte(0));
  put(c, 'recipeBook', compound({ recipes: list([]), toBeDisplayed: list([]) }));
  put(c, 'Dimension', str(ns(g.dim)));
  put(c, 'spawn_extra_particles_on_fall', byte(0));
  if (sv.raidOmenPos) put(c, 'raid_omen_position', intArray(sv.raidOmenPos.map(Math.floor)));
  put(c, 'post_effects', list(g.survival.postEffects.map((s) => str(s))));
  const held = inv.items[inv.selected];
  if (held) put(c, 'SelectedItem', stackTag(held));
  return c;
}

/** a mob: Entity, LivingEntity and Mob, then what its kind adds */
function mobData(g: Game, e: Ent, m: Mob): Compound {
  const d = m.data;
  const c = base(e, { vx: m.vx, vy: m.vy, vz: m.vz, fall: m.fallDistance, fire: m.fireTicks, air: m.airSupply, onGround: m.onGround, invulnerable: !!d.invulnerable, name: typeof d.customName === 'string' ? d.customName : undefined, nameVisible: !!d.nameVisible, silent: !!d.silent, noGravity: !!d.noGravity, glowing: !!d.glowing, frozen: (m as { ticksFrozen?: number }).ticksFrozen, custom: d.customData, invulTime: m.invulnerableTime });
  // LivingEntity
  put(c, 'Health', float(m.health)); put(c, 'HurtTime', short(m.hurtTime)); put(c, 'DeathTime', short(m.deathTime));
  put(c, 'AbsorptionAmount', float(m.absorption)); put(c, 'current_impulse_context_reset_grace_time', int(0));
  // (the base values: its kind's, or those the game set for it, a slime's by its size)
  const def = m.def, ids = ['max_health', 'movement_speed', 'step_height', 'gravity', 'scale', 'safe_fall_distance', 'fall_damage_multiplier', 'jump_strength', 'movement_efficiency', 'water_movement_efficiency'];
  if (def.followRange !== undefined) ids.push('follow_range');
  if (def.attackDamage !== undefined) ids.push('attack_damage');
  if (def.armor) ids.push('armor');
  if (def.flyingSpeed !== undefined) ids.push('flying_speed');
  const fallback: Record<string, number> = { max_health: m.kindHealth, movement_speed: def.speed, step_height: def.stepHeight ?? 0.6, gravity: 0.08, scale: 1, safe_fall_distance: 3, fall_damage_multiplier: 1, jump_strength: 0.42, movement_efficiency: 0, water_movement_efficiency: 0, follow_range: def.followRange ?? 16, attack_damage: def.attackDamage ?? 2, armor: def.armor ?? 0, flying_speed: def.flyingSpeed ?? 0.4 };
  const attrs: [string, number][] = [];
  for (const id of ids) { const b = knowsAttributes() ? m.attrBase(id) : fallback[id]; if (b !== undefined) attrs.push([id, b]); }
  put(c, 'attributes', attributesTag(attrs, m.attrs, m.def.type));
  const wi = m.data.waypoint as { style?: string; color?: number } | undefined;
  if (wi && (wi.style !== undefined || wi.color !== undefined)) put(c, 'locator_bar_icon', iconTag(wi));
  if (m.effects.list.size) put(c, 'active_effects', list([...m.effects.list.values()].map(effectTag)));
  put(c, 'FallFlying', byte(0));
  put(c, 'Brain', compound({ memories: compound() }));
  const eq = equipmentOf(g, m);
  if (eq.v.size) put(c, 'equipment', eq);
  // (an armour stand and a mannequin are living things but no Mobs)
  if (m.def.type === 'armor_stand' || m.def.type === 'mannequin') { notMobData(g, m, c); return c; }
  // Mob
  put(c, 'CanPickUpLoot', byte(!!d.pickUpLoot)); put(c, 'PersistenceRequired', byte(!!d.persistent));
  if (d.leash === 'player' || d.leash === g.player) put(c, 'leash', intArray(uuidInts(PLAYER_UUID)!));
  else if (d.leash && typeof d.leash === 'object' && 'px' in d.leash) put(c, 'leash', intArray([Math.floor(d.leash.px), Math.floor(d.leash.py), Math.floor(d.leash.pz)]));
  if (Array.isArray(d.home) && d.home.length === 3) { put(c, 'home_radius', int(d.homeR ?? 16)); put(c, 'home_pos', intArray(d.home)); }
  put(c, 'LeftHanded', byte(!!d.leftHanded));
  if (typeof d.loot === 'string') put(c, 'DeathLootTable', str(ns(d.loot)));
  if (d.noAi) put(c, 'NoAI', byte(1));
  kindData(g, m, c);
  // Passengers (Entity.saveAsPassenger: with the id of each)
  const riders = (m as { riders?: unknown[] }).riders ?? [];
  const pass: Tag[] = [];
  for (const r of riders) { const re = g.cmdEntities.of(r); if (re && !re.isPlayer) { const rc = compound({ id: str(ns(re.type)) }); for (const [k, v] of entityData(g, re).v) put(rc, k, v); pass.push(rc); } }
  if (pass.length) put(c, 'Passengers', list(pass));
  return c;
}
/** ArmorStand and Mannequin.addAdditionalSaveData */
const STAND_POSE: [string, string][] = [['Head', 'head'], ['Body', 'body'], ['LeftArm', 'left_arm'], ['RightArm', 'right_arm'], ['LeftLeg', 'left_leg'], ['RightLeg', 'right_leg']];
function notMobData(g: Game, m: Mob, c: Compound) {
  const d = m.data;
  if (m.def.type === 'armor_stand') {
    put(c, 'Invisible', byte(!!d.invisible)); put(c, 'Small', byte(!!d.small)); put(c, 'ShowArms', byte(!!d.showArms));
    put(c, 'DisabledSlots', int(d.disabledSlots ?? 0)); put(c, 'NoBasePlate', byte(!!d.noBasePlate));
    if (d.marker) put(c, 'Marker', byte(1));
    // (ArmorStandPose.CODEC: the parts that are not in their default pose)
    const pose = compound(), own = (d.pose ?? {}) as Record<string, number[]>;
    for (const [k, part] of STAND_POSE) { const v = own[part], dv = DEFAULT_STAND_POSE[part]; if (v && (v[0] !== dv[0] || v[1] !== dv[1] || v[2] !== dv[2])) put(pose, k, floats(v)); }
    put(c, 'Pose', pose);
    return;
  }
  const k = m as unknown as Mannequin;
  put(c, 'profile', k.profile);
  put(c, 'hidden_layers', list(MODEL_PARTS.flatMap((p, i) => ((k.parts & (1 << i)) === 0 ? [str(p)] : []))));
  put(c, 'main_hand', str(k.leftMain ? 'left' : 'right')); put(c, 'pose', str(k.poseName)); put(c, 'immovable', byte(k.immovable));
  if (k.description === null) put(c, 'hide_description', byte(1)); else if (k.description) put(c, 'description', k.description);
}
/** EntityEquipment: what is in each slot (only the full ones), in the order of EquipmentSlot */
const EQUIPMENT_SLOTS = ['mainhand', 'offhand', 'feet', 'legs', 'chest', 'head', 'body', 'saddle'];
function equipmentOf(g: Game, m: Mob): Compound {
  const eq = compound();
  for (const slot of EQUIPMENT_SLOTS) { const s = mobEquipment(g, m, slot)?.get(); if (s && s.count > 0) put(eq, slot, stackTag(s)); }
  return eq;
}
const AXOLOTL = ['lucy', 'wild', 'gold', 'cyan', 'blue'], PARROT = ['red_blue', 'blue', 'green', 'yellow_blue', 'gray'], LLAMA = ['creamy', 'white', 'brown', 'gray'];
const RABBIT: Record<string, number> = { brown: 0, white: 1, black: 2, white_splotched: 3, gold: 4, salt: 5, evil: 99 };
const HORSE_COLORS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'dark_brown'], HORSE_MARKINGS = ['none', 'white', 'white_field', 'white_dots', 'black_dots'];
const VARIANT_TYPES = new Set(['pig', 'cow', 'chicken', 'cat', 'frog', 'wolf', 'zombie_nautilus']);
const SOUND_VARIANT_TYPES = new Set(['pig', 'cow', 'chicken', 'cat', 'wolf']);
/** what each kind of mob adds (AgeableMob, Animal, TamableAnimal and the kinds themselves) */
function kindData(g: Game, m: Mob, c: Compound) {
  const d = m.data, t = m.def.type, owner = () => intArray(uuidInts(PLAYER_UUID)!);
  // AgeableMob
  if (m.def.ageable !== false && !m.def.fixedAge && isAgeable(t)) { put(c, 'Age', int(m.age)); put(c, 'ForcedAge', int(m.forcedAge)); put(c, 'AgeLocked', byte(!!d.ageLocked)); }
  // Animal
  if (isAnimal(t)) { put(c, 'InLove', int(m.inLove)); }
  // TamableAnimal
  if (t === 'wolf' || t === 'cat' || t === 'parrot') { if (d.tame) put(c, 'Owner', owner()); put(c, 'Sitting', byte(!!d.sitting)); }
  if (VARIANT_TYPES.has(t) && d.variant) put(c, 'variant', str(ns(d.variant)));
  // (the sound variant of wolves, cats, pigs, cows and chickens: older saves kept a wolf's as a number)
  if (SOUND_VARIANT_TYPES.has(t)) { const s = t === 'wolf' ? (m as unknown as { soundVariant: string }).soundVariant : t === 'cat' ? d.voice : d.sound; if (typeof s === 'string') put(c, 'sound_variant', str(ns(s))); }
  // AgeableMob for the kinds the port keeps grown (frogs, parrots, camel husks, zombie nautiluses, cube mobs, wandering traders)
  if (GROWN_AGEABLE.has(t)) { put(c, 'Age', int(m.age)); put(c, 'ForcedAge', int(m.forcedAge)); put(c, 'AgeLocked', byte(!!d.ageLocked)); }
  // TamableAnimal's Sitting for nautiluses too
  if (t === 'nautilus' || t === 'zombie_nautilus') { if (d.tame) put(c, 'Owner', owner()); put(c, 'Sitting', byte(!!d.sitting)); }
  // AbstractFish (and the axolotl, the tadpole): FromBucket
  if (FISH.has(t)) put(c, 'FromBucket', byte(!!d.fromBucket));
  // InventoryCarrier: the inventory, always written (empty for the kinds whose inventory the port does not keep)
  if (INVENTORY.has(t)) {
    const inv = t === 'allay' ? (d.inv ? [d.inv] : []) : ((d.inv ?? []) as (ItemStack | null)[]);
    put(c, 'Inventory', list((inv as (ItemStack | null)[]).filter((s): s is ItemStack => !!s && s.count > 0).map(stackTag)));
  }
  // SpellcasterIllager: the ticks of the spell being cast
  if (t === 'evoker' || t === 'illusioner') put(c, 'SpellTicks', int((m as unknown as { castTicks?: number }).castTicks ?? 0));
  // AbstractPiglin
  if (t === 'piglin' || t === 'piglin_brute') { put(c, 'IsImmuneToZombification', byte(!!d.immune)); put(c, 'TimeInOverworld', int(d.overworld ?? 0)); }
  // AbstractHorse (EatingHaystack, Bred, Temper, Tame, Owner) and AbstractChestedHorse (ChestedHorse and the chest's Items)
  if (EQUINES.has(t)) {
    put(c, 'EatingHaystack', byte(!!d.eating)); put(c, 'Bred', byte(!!d.bred)); put(c, 'Temper', int(d.temper ?? 0)); put(c, 'Tame', byte(!!d.tame));
    if (d.tame) put(c, 'Owner', owner());
    if (CHESTED.has(t)) {
      put(c, 'ChestedHorse', byte(!!d.chest));
      if (d.chest) { const out: Tag[] = []; ((d.items ?? []) as (ItemStack | null)[]).forEach((s, i) => { if (s && s.count > 0) { const e = compound({ Slot: byte(i) }); for (const [k, v] of stackTag(s).v) put(e, k, v); out.push(e); } }); put(c, 'Items', list(out)); }
    }
  }
  // PatrollingMonster and Raider
  if (RAIDERS.has(t)) {
    if (Array.isArray(d.patrolTarget) && d.patrolTarget.length === 3) put(c, 'patrol_target', intArray(d.patrolTarget));
    put(c, 'PatrolLeader', byte(!!d.patrolLeader)); put(c, 'Patrolling', byte(!!d.patrolling));
    put(c, 'Wave', int(d.wave ?? 0)); put(c, 'CanJoinRaid', byte(!!d.canJoinRaid));
    if (typeof d.raidId === 'number') put(c, 'RaidId', int(d.raidId));
  }
  switch (t) {
    case 'sheep': put(c, 'Sheared', byte(!!d.sheared)); put(c, 'Color', dye(d.color, 'white')); break;
    case 'wolf': put(c, 'CollarColor', dye(d.collar, 'red')); break;
    case 'cat': put(c, 'CollarColor', dye(d.collar, 'red')); break;
    case 'chicken': put(c, 'IsChickenJockey', byte(!!d.jockey)); put(c, 'EggLayTime', int(d.egg ?? 6000)); break;
    case 'mooshroom': put(c, 'Type', str(d.variant ?? 'red')); if (d.stew) put(c, 'stew_effects', list((d.stew as { id: string; duration: number }[]).map((e) => compound(e.duration === 160 ? { id: str('minecraft:' + e.id) } : { id: str('minecraft:' + e.id), duration: int(e.duration) })))); break;
    case 'axolotl': put(c, 'Variant', int(Math.max(0, AXOLOTL.indexOf(d.variant ?? 'lucy')))); put(c, 'FromBucket', byte(!!d.fromBucket)); break;
    case 'parrot': put(c, 'Variant', int(Math.max(0, PARROT.indexOf(d.variant ?? 'red_blue')))); break;
    case 'rabbit': put(c, 'RabbitType', int(RABBIT[d.variant ?? 'brown'] ?? 0)); put(c, 'MoreCarrotTicks', int(d.carrots ?? 0)); break;
    case 'llama': case 'trader_llama': put(c, 'Variant', int(Math.max(0, LLAMA.indexOf(d.coat ?? 'creamy')))); put(c, 'Strength', int(d.strength ?? 1)); if (t === 'trader_llama') put(c, 'DespawnDelay', int(d.despawn ?? 0)); break;
    case 'horse': put(c, 'Variant', int(Math.max(0, HORSE_COLORS.indexOf(d.coat ?? 'white')) | (Math.max(0, HORSE_MARKINGS.indexOf(d.markings ?? 'none')) << 8))); break;
    case 'fox': put(c, 'Sleeping', byte(!!d.sleeping)); put(c, 'Type', str(d.variant ?? 'red')); put(c, 'Sitting', byte(!!d.sitting)); put(c, 'Crouching', byte(!!d.crouching)); break;
    case 'panda': put(c, 'MainGene', str(d.mainGene ?? 'normal')); put(c, 'HiddenGene', str(d.hiddenGene ?? 'normal')); break;
    case 'goat': put(c, 'IsScreamingGoat', byte(!!d.screaming)); put(c, 'HasLeftHorn', byte(d.leftHorn !== false)); put(c, 'HasRightHorn', byte(d.rightHorn !== false)); break;
    case 'salmon': put(c, 'type', str(d.variant ?? 'medium')); break;
    case 'pufferfish': put(c, 'PuffState', int(d.puff ?? 0)); break;
    case 'dolphin': put(c, 'GotFish', byte(!!d.gotFish)); put(c, 'Moistness', int(d.moist ?? 2400)); break;
    case 'iron_golem': put(c, 'PlayerCreated', byte(!!d.playerCreated)); break;
    case 'snow_golem': put(c, 'Pumpkin', byte(d.pumpkin !== false)); break;
    case 'creeper': put(c, 'powered', byte(!!d.powered)); put(c, 'Fuse', short(d.fuse ?? 30)); put(c, 'ExplosionRadius', byte(d.radius ?? 3)); put(c, 'ignited', byte(!!d.ignited)); break;
    case 'slime': case 'magma_cube': put(c, 'Size', int((d.size ?? 1) - 1)); put(c, 'wasOnGround', byte(m.onGround)); break;
    case 'phantom': put(c, 'size', int(d.size ?? 0)); break;
    case 'endermite': put(c, 'Lifetime', int(d.life ?? 0)); break;
    case 'enderman': if (d.carried) put(c, 'carriedBlockState', compound({ Name: str(ns(d.carried)) })); break;
    case 'zombie': case 'husk': case 'drowned': put(c, 'IsBaby', byte(m.baby)); put(c, 'CanBreakDoors', byte(!!d.breakDoors)); break;
    case 'zombie_villager':
      put(c, 'IsBaby', byte(m.baby)); put(c, 'CanBreakDoors', byte(!!d.breakDoors));
      put(c, 'VillagerData', compound({ type: str(ns(d.vtype ?? 'plains')), profession: str(ns(d.prof ?? 'none')), level: int(d.vlevel ?? 1) }));
      put(c, 'VillagerDataFinalized', byte(d.vtype !== undefined)); put(c, 'Xp', int(d.xp ?? 0));
      if (d.gossip) put(c, 'Gossips', gossipsTag(d.gossip));
      break;
    case 'piglin': put(c, 'IsBaby', byte(m.baby)); put(c, 'CannotHunt', byte(!!d.cannotHunt)); break;
    case 'zoglin': put(c, 'IsBaby', byte(m.baby)); break;
    case 'hoglin': put(c, 'IsImmuneToZombification', byte(!!d.immune)); put(c, 'TimeInOverworld', int(d.overworld ?? 0)); put(c, 'CannotBeHunted', byte(!!d.cannotBeHunted)); break;
    case 'bee': put(c, 'HasNectar', byte(!!d.nectar)); put(c, 'HasStung', byte(!!d.stung)); put(c, 'TicksSincePollination', int(d.tsp ?? 0)); put(c, 'CannotEnterHiveTicks', int(d.stayOut ?? 0)); put(c, 'CropsGrownSincePollination', int(d.crops ?? 0)); break;
    case 'turtle': if (Array.isArray(d.home)) put(c, 'home_pos', intArray(d.home)); put(c, 'has_egg', byte(!!d.egg)); break;
    case 'villager': {
      put(c, 'VillagerData', compound({ type: str(ns(d.vtype ?? 'plains')), profession: str(ns(d.prof ?? 'none')), level: int(d.vlevel ?? 1) }));
      put(c, 'FoodLevel', byte(d.food ?? 0)); put(c, 'Xp', int(d.xp ?? 0));
      put(c, 'Inventory', list(((d.inv ?? []) as (ItemStack | null)[]).filter((s): s is ItemStack => !!s).map(stackTag)));
      put(c, 'VillagerDataFinalized', byte(d.vtype !== undefined));
      put(c, 'Gossips', gossipsTag(d.gossip));
      put(c, 'LastRestock', long(BigInt(Math.trunc(d.lastRestock ?? 0)))); put(c, 'LastGossipDecay', long(BigInt(Math.trunc(d.gossipDecay ?? 0)))); put(c, 'RestocksToday', int(d.restocks ?? 0));
      break;
    }
    case 'bogged': put(c, 'sheared', byte(!!d.sheared)); break;
    case 'allay': put(c, 'DuplicationCooldown', long(BigInt(Math.trunc(d.dupCooldown ?? 0)))); break;
    case 'bat': put(c, 'BatFlags', byte(d.resting ? 1 : 0)); break;
    case 'camel': case 'camel_husk': put(c, 'LastPoseTick', long(BigInt(Math.trunc(d.poseTick ?? 0)))); break;
    case 'copper_golem': {
      const gm = m as unknown as { weather: number; nextWeather: number };
      put(c, 'next_weather_age', long(BigInt(Math.trunc(gm.nextWeather)))); put(c, 'weather_state', str(['unaffected', 'exposed', 'weathered', 'oxidized'][gm.weather] ?? 'unaffected')); break;
    }
    case 'ender_dragon': put(c, 'DragonPhase', int(d.phase ?? 0)); put(c, 'DragonDeathTime', int(d.deathTime ?? 0)); put(c, 'sitting_damage_received', float(d.sitting ?? 0)); break;
    case 'ghast': put(c, 'ExplosionPower', byte(d.power ?? 1)); break;
    case 'glow_squid': put(c, 'DarkTicksRemaining', int(d.dark ?? 0)); break;
    case 'happy_ghast': put(c, 'still_timeout', int(d.still ?? 0)); break;
    case 'ocelot': put(c, 'Trusting', byte(!!d.trusting)); break;
    case 'ravager': { const r = m as unknown as { attackTick: number; stunnedTick: number; roarTick: number }; put(c, 'AttackTick', int(r.attackTick ?? 0)); put(c, 'StunTick', int(r.stunnedTick ?? 0)); put(c, 'RoarTick', int(r.roarTick ?? 0)); break; }
    case 'skeleton_horse': put(c, 'SkeletonTrap', byte(!!d.trap)); put(c, 'SkeletonTrapTime', int(d.trapTime ?? 0)); break;
    case 'sulfur_cube': put(c, 'Size', int((d.size ?? 1) - 1)); put(c, 'wasOnGround', byte(m.onGround)); put(c, 'from_bucket', byte(!!d.fromBucket)); put(c, 'fuse', int(d.fuse ?? -1)); put(c, 'pickup_timer', int(d.pickupTimer ?? 0)); break;
    case 'wandering_trader': put(c, 'DespawnDelay', int(d.despawn ?? 0)); if (Array.isArray(d.wander) && d.wander.length === 3) put(c, 'wander_target', intArray(d.wander.map((v: number) => Math.floor(v)))); break;
    case 'vex': {
      const v = m as unknown as { boundOrigin: number[] | null };
      if (v.boundOrigin) put(c, 'bound_pos', intArray(v.boundOrigin.map((q) => Math.floor(q))));
      if (d.life !== undefined) put(c, 'life_ticks', int(d.life));
      break;
    }
    case 'tropical_fish': {
      const pi = TROPICAL.indexOf(d.pattern ?? 'kob'), packed = (pi < 0 ? 0 : (pi >= 6 ? 1 : 0) | ((pi % 6) << 8)) | (Math.max(0, DYES.indexOf(d.base ?? 'white')) << 16) | (Math.max(0, DYES.indexOf(d.patternColor ?? 'white')) << 24);
      put(c, 'Variant', int(packed)); break;
    }
    case 'tadpole': put(c, 'Age', int(d.tadAge ?? 0)); put(c, 'AgeLocked', byte(d.ageLocked === true)); break;
    case 'zombified_piglin': put(c, 'IsBaby', byte(m.baby)); put(c, 'CanBreakDoors', byte(!!d.breakDoors)); break;
    case 'vindicator': if (d.johnny) put(c, 'Johnny', byte(true)); break;
    case 'wither': put(c, 'Invul', int(d.invul ?? 0)); break;
    case 'shulker': put(c, 'AttachFace', byte(d.face ?? 0)); put(c, 'Peek', byte(d.peek ?? 0)); put(c, 'Color', byte(d.color ? DYES.indexOf(d.color) : 16)); break;
    case 'armadillo': put(c, 'state', str(d.state ?? 'idle')); put(c, 'scute_time', int(d.scuteTime ?? 0)); break;
  }
  void g;
}
const AGEABLE = new Set(['pig', 'cow', 'sheep', 'chicken', 'wolf', 'cat', 'ocelot', 'horse', 'donkey', 'mule', 'llama', 'trader_llama', 'rabbit', 'fox', 'panda', 'polar_bear', 'turtle', 'bee', 'goat', 'axolotl', 'frog', 'camel', 'sniffer', 'armadillo', 'mooshroom', 'hoglin', 'strider', 'villager', 'wandering_trader', 'dolphin', 'squid', 'glow_squid', 'parrot', 'skeleton_horse', 'zombie_horse', 'happy_ghast', 'nautilus', 'zombie_nautilus', 'camel_husk']);
const isAgeable = (t: string) => AGEABLE.has(t);
/** the kinds that are AgeableMob in the game but always grown here (Age 0 unless their data says otherwise) */
const GROWN_AGEABLE = new Set(['frog', 'parrot', 'camel_husk', 'zombie_nautilus', 'slime', 'magma_cube', 'sulfur_cube', 'wandering_trader']);
/** AbstractFish and the others that keep FromBucket (the axolotl writes its own) */
const FISH = new Set(['cod', 'salmon', 'pufferfish', 'tropical_fish', 'tadpole']);
/** InventoryCarrier (the villager writes its own) */
const INVENTORY = new Set(['allay', 'piglin', 'pillager', 'wandering_trader']);
/** TropicalFish.Pattern in order: the small ones, then the large */
const TROPICAL = ['kob', 'sunstreak', 'snooper', 'dasher', 'brinely', 'spotty', 'flopper', 'stripey', 'glitter', 'blockfish', 'betty', 'clayfish'];
/** GossipContainer.CODEC: what the player is known for, as the entries of the player's uuid */
function gossipsTag(g: Record<string, number> | undefined): Tag {
  return list(Object.entries(g ?? {}).filter(([, v]) => v > 0).map(([type, v]) => compound({ Target: intArray(uuidInts(PLAYER_UUID)!), Type: str(type), Value: int(v) })));
}
/** GossipContainer.CODEC read back: the entries about the player (by its uuid), summed by kind */
function readGossips(tag: Compound): Record<string, number> | null {
  const l = getList(tag, 'Gossips'); if (!l) return null;
  const me = uuidInts(PLAYER_UUID)!, out: Record<string, number> = {};
  for (const e of l) {
    if (e.t !== 'compound') continue;
    const tg = e.v.get('Target'), type = getString(e, 'Type'), v = getInt(e, 'Value', 0);
    if (!type || v <= 0 || tg?.t !== 'int_array' || tg.v.some((x: number, i: number) => x !== me[i])) continue;
    out[type] = (out[type] ?? 0) + v;
  }
  return out;
}
/** AbstractHorse, and of them AbstractChestedHorse */
const EQUINES = new Set(['horse', 'donkey', 'mule', 'skeleton_horse', 'zombie_horse', 'llama', 'trader_llama', 'camel', 'camel_husk']);
const CHESTED = new Set(['donkey', 'mule', 'llama', 'trader_llama']);
/** the raiders (PatrollingMonster and Raider) */
const RAIDERS = new Set(['pillager', 'vindicator', 'evoker', 'illusioner', 'ravager', 'witch']);
const isAnimal = (t: string) => AGEABLE.has(t) && !['villager', 'wandering_trader', 'dolphin', 'squid', 'glow_squid'].includes(t);

// ---------------- Entity.load: the data written back into the entity
/** EntityDataAccessor.setData: players are refused (the caller says so); the uuid stays what it was */
export function loadEntityData(g: Game, e: Ent, tag: Compound) {
  const ref = e.ref as Record<string, any>;
  const pos = getList(tag, 'Pos'), mo = getList(tag, 'Motion'), ro = getList(tag, 'Rotation');
  const num = (l: Tag[] | undefined, i: number, dflt: number) => { const x = l?.[i]; return isNumeric(x) ? doubleValue(x) : dflt; };
  const vx = Math.abs(num(mo, 0, 0)) > 10 ? 0 : num(mo, 0, 0), vy = Math.abs(num(mo, 1, 0)) > 10 ? 0 : num(mo, 1, 0), vz = Math.abs(num(mo, 2, 0)) > 10 ? 0 : num(mo, 2, 0);
  const x = Math.max(-3.0000512e7, Math.min(3.0000512e7, num(pos, 0, 0))), y = Math.max(-2e7, Math.min(2e7, num(pos, 1, 0))), z = Math.max(-3.0000512e7, Math.min(3.0000512e7, num(pos, 2, 0)));
  // (Entity.setYRot and setXRot: the yaw kept within a turn, the pitch within straight up and down)
  const yaw = wrapYaw(Math.fround(num(ro, 0, 0))), pitch = Math.max(-90, Math.min(90, Math.fround(num(ro, 1, 0)) % 360));
  const custom = getCompound(tag, 'data');
  const tags = (getList(tag, 'Tags') ?? []).flatMap((t) => (t.t === 'string' ? [t.v] : []));
  const setTags = () => { (e.tags as Set<string>).clear(); for (const t of tags) (e.tags as Set<string>).add(t); };
  if ('def' in ref) {
    const m = ref as unknown as Mob, d = m.data;
    m.vx = vx; m.vy = vy; m.vz = vz; m.setPos(x, y, z); m.setRot(yaw); m.xRot = m.xRotO = pitch;
    m.fallDistance = getDouble(tag, 'fall_distance', 0); m.fireTicks = getShort(tag, 'Fire', 0); m.airSupply = getInt(tag, 'Air', 300);
    m.onGround = getBool(tag, 'OnGround', false);
    setFlag(d, 'invulnerable', getBool(tag, 'Invulnerable', false)); m.invulnerableTime = getInt(tag, 'invulnerable_time', 0);
    const name = tag.v.get('CustomName'); if (name) d.customName = textOf(name); else delete d.customName;
    setFlag(d, 'nameVisible', getBool(tag, 'CustomNameVisible', false)); setFlag(d, 'silent', getBool(tag, 'Silent', false));
    setFlag(d, 'noGravity', getBool(tag, 'NoGravity', false)); setFlag(d, 'glowing', getBool(tag, 'Glowing', false));
    (m as { ticksFrozen?: number }).ticksFrozen = getInt(tag, 'TicksFrozen', 0);
    if (custom && custom.v.size) d.customData = toJson(custom); else delete d.customData;
    setTags();
    // LivingEntity
    m.absorption = Math.max(0, getFloat(tag, 'AbsorptionAmount', 0));
    const effects = (getList(tag, 'active_effects') ?? []).map(effectOf).filter((x): x is Effect => !!x);
    m.effects.list.clear(); for (const ef of effects) m.effects.list.set(ef.id, ef);
    m.health = Math.max(0, Math.min(getFloat(tag, 'Health', m.maxHealth), m.maxHealth));
    m.hurtTime = getShort(tag, 'HurtTime', 0); m.deathTime = getShort(tag, 'DeathTime', 0);
    loadEquipment(g, m, getCompound(tag, 'equipment'));
    if (m.def.type === 'mannequin') { loadMannequin(g, e, m as unknown as Mannequin, tag); return; }
    // ArmorStand.readAdditionalSaveData (what is not there goes back to its default)
    if (m.def.type === 'armor_stand') { for (const k of ['invisible', 'small', 'showArms', 'noBasePlate', 'marker', 'disabledSlots', 'pose']) delete d[k]; (m as unknown as { readNbt(n: unknown): void }).readNbt(plain(tag)); return; }
    // Mob
    setFlag(d, 'pickUpLoot', getBool(tag, 'CanPickUpLoot', false)); setFlag(d, 'persistent', getBool(tag, 'PersistenceRequired', false));
    setFlag(d, 'leftHanded', getBool(tag, 'LeftHanded', false)); setFlag(d, 'noAi', getBool(tag, 'NoAI', false));
    const loot = getString(tag, 'DeathLootTable'); if (loot) d.loot = short_(loot); else delete d.loot;
    loadKind(m, tag);
    return;
  }
  if (e.type === 'cushion') {
    const cu = ref as unknown as Cushion;
    cu.x = x; cu.y = y; cu.z = z; cu.yRot = yaw;
    const name = tag.v.get('CustomName'); if (name) cu.name = textOf(name); else delete cu.name;
    if (custom && custom.v.size) cu.customData = toJson(custom); else delete cu.customData;
    setTags();
    const col = getString(tag, 'color'); cu.color = col && DYES.includes(col) ? col : 'white';
    return;
  }
  if (isDisplayType(e.type)) {
    const d = ref as unknown as Display;
    d.moveTo(x, y, z, yaw, pitch);
    const name = tag.v.get('CustomName'); if (name) d.name = textOf(name); else delete d.name;
    d.nameVisible = getBool(tag, 'CustomNameVisible', false); d.silent = getBool(tag, 'Silent', false); d.noGravity = getBool(tag, 'NoGravity', false);
    d.glowing = getBool(tag, 'Glowing', false); d.invulnerable = getBool(tag, 'Invulnerable', false);
    if (custom && custom.v.size) d.customData = toJson(custom); else delete d.customData;
    setTags();
    loadDisplay(g, e, d, tag);
    return;
  }
  ref.vx = vx; ref.vy = vy; ref.vz = vz;
  if ('ox' in ref) { ref.x = ref.ox = x; ref.y = ref.oy = y; ref.z = ref.oz = z; }
  else if ('xo' in ref) { ref.x = ref.xo = x; ref.y = ref.yo = y; ref.z = ref.zo = z; }
  if ('yRot' in ref) ref.yRot = yaw; if ('xRot' in ref) ref.xRot = pitch;
  if (custom && custom.v.size) (ref as Custom).customData = toJson(custom); else delete (ref as Custom).customData;
  setTags();
  if (e.type === 'item') {
    const st = stackOf(tag.v.get('Item'), (id) => !!g.assets.items?.[id]);
    if (st) ref.stack = st; else ref.dead = true;
    ref.health = getShort(tag, 'Health', 5); ref.age = getShort(tag, 'Age', 0); ref.pickupDelay = getShort(tag, 'PickupDelay', 0);
    ref.fireTicks = getShort(tag, 'Fire', 0); ref.fall = getDouble(tag, 'fall_distance', 0);
  } else if (e.type === 'experience_orb') {
    ref.age = getShort(tag, 'Age', 0); ref.value = getShort(tag, 'Value', 0); ref.count = Math.max(1, getInt(tag, 'Count', 1));
  } else if (e.type === 'tnt') ref.fuse = getShort(tag, 'fuse', 80);
}
// ---------------- display entities, interactions and markers (Display, Interaction, Marker)
const floats = (v: number[]) => list(v.map(float));
/** BlockState.CODEC: the name, and the properties of a block that has any */
function blockStateTag(g: Game, s: number): Compound {
  const b = g.blocks, bi = b.stateBlock[s], c = compound({ Name: str(ns(b.names[bi])) }), props = b.props[bi] ?? [];
  if (props.length) put(c, 'Properties', compound(props.map(([k]): [string, Tag] => [k, str(b.get(s, k) ?? '')])));
  return c;
}
function blockStateOf(g: Game, t: Tag | undefined): number {
  const b = g.blocks, name = t?.t === 'compound' ? getString(t, 'Name') : undefined;
  if (!name || !b.has(name)) return 0;
  let s = b.id(short_(name));
  const props = getCompound(t as Compound, 'Properties');
  if (props) for (const [k, v] of props.v) if (v.t === 'string') { const n = b.with(s, k, v.v); if (n >= 0) s = n; }
  return s;
}
const playerAction = (a: PlayerAction) => compound({ player: intArray(uuidInts(a.player) ?? [0, 0, 0, 0]), timestamp: long(a.timestamp) });
/** UUIDUtil.CODEC: a uuid from its four ints */
export function uuidOfTag(p: Tag | undefined): string | null {
  if (p?.t !== 'int_array' || p.v.length !== 4) return null;
  const h = p.v.map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function actionOf(t: Tag | undefined): PlayerAction | null {
  if (t?.t !== 'compound') return null;
  const player = uuidOfTag(t.v.get('player')), ts = getNum(t, 'timestamp');
  if (!player || !ts) return null;
  return { player, timestamp: ts.t === 'long' ? ts.v : BigInt(intValue(ts)) };
}
function displayData(g: Game, e: Ent, d: Display): Compound {
  const c = base(e, { custom: d.customData, name: d.name, nameVisible: d.nameVisible, silent: d.silent, noGravity: d.noGravity, glowing: d.glowing, invulnerable: d.invulnerable });
  if (d.type === 'marker') return c;
  if (d.type === 'interaction') {
    put(c, 'width', float(d.iw)); put(c, 'height', float(d.ih));
    if (d.attack) put(c, 'attack', playerAction(d.attack));
    if (d.interaction) put(c, 'interaction', playerAction(d.interaction));
    put(c, 'response', byte(d.response));
    return c;
  }
  put(c, 'transformation', compound([['translation', floats(d.tr.t)], ['left_rotation', floats(d.tr.l)], ['scale', floats(d.tr.s)], ['right_rotation', floats(d.tr.r)]]));
  put(c, 'billboard', str(BILLBOARDS[d.billboard]));
  put(c, 'interpolation_duration', int(d.interpDuration)); put(c, 'teleport_duration', int(d.teleportDuration));
  put(c, 'view_range', float(d.viewRange)); put(c, 'shadow_radius', float(d.shadowRadius)); put(c, 'shadow_strength', float(d.shadowStrength));
  put(c, 'width', float(d.width)); put(c, 'height', float(d.height)); put(c, 'glow_color_override', int(d.glow));
  if (d.brightness !== -1) put(c, 'brightness', compound([['block', int((d.brightness >> 4) & 15)], ['sky', int((d.brightness >> 20) & 15)]]));
  if (d.type === 'block_display') put(c, 'block_state', blockStateTag(g, d.state));
  else if (d.type === 'item_display') { if (d.item) put(c, 'item', stackTag(d.item)); put(c, 'item_display', str(ITEM_CONTEXTS[d.itemDisplay])); }
  else {
    put(c, 'text', d.text); put(c, 'line_width', int(d.lineWidth)); put(c, 'background', int(d.background)); put(c, 'text_opacity', byte(d.textOpacity));
    put(c, 'shadow', byte((d.flags & 1) !== 0)); put(c, 'see_through', byte((d.flags & 2) !== 0)); put(c, 'default_background', byte((d.flags & 4) !== 0));
    put(c, 'alignment', str(ALIGNS[(d.flags & 8) !== 0 ? 1 : (d.flags & 16) !== 0 ? 2 : 0]));
  }
  return c;
}
/** ExtraCodecs.VECTOR3F and QUATERNIONF (four numbers, normalised, or an angle about an axis) */
function vec3Of(t: Tag | undefined): V3 | null { return t?.t === 'list' && t.v.length === 3 && t.v.every(isNumeric) ? (t.v.map((n) => floatValue(n as never)) as V3) : null; }
function quatOf(t: Tag | undefined): Q4 | null {
  if (t?.t === 'list' && t.v.length === 4 && t.v.every(isNumeric)) return normalizeQ(t.v.map((n) => floatValue(n as never)) as Q4);
  if (t?.t === 'compound') { const a = getNum(t, 'angle'), ax = vec3Of(t.v.get('axis')); if (a && ax) return axisAngle(floatValue(a), ax[0], ax[1], ax[2]); }
  return null;
}
/** Transformation.EXTENDED_CODEC: its four parts, or sixteen numbers of a matrix row by row */
function transformOf(t: Tag | undefined): Transform {
  if (t?.t === 'compound') {
    const tr = vec3Of(t.v.get('translation')), l = quatOf(t.v.get('left_rotation')), s = vec3Of(t.v.get('scale')), r = quatOf(t.v.get('right_rotation'));
    if (tr && l && s && r) return { t: tr, l, s, r };
  }
  if (t?.t === 'list' && t.v.length === 16 && t.v.every(isNumeric)) return decompose(t.v.map((n) => floatValue(n as never)));
  return identity();
}
/** Display, BlockDisplay, ItemDisplay, TextDisplay and Interaction.readAdditionalSaveData; what changes how it is drawn is told to the client */
function loadDisplay(g: Game, e: Ent, d: Display, tag: Compound) {
  if (d.type === 'marker') return;
  if (d.type === 'interaction') {
    d.iw = getFloat(tag, 'width', 1); d.ih = getFloat(tag, 'height', 1);
    d.attack = actionOf(tag.v.get('attack')); d.interaction = actionOf(tag.v.get('interaction'));
    d.response = getBool(tag, 'response', false);
    return;
  }
  const look = () => JSON.stringify([d.tr, d.billboard, d.brightness, d.shadowRadius, d.shadowStrength, d.state, d.item, d.itemDisplay, d.shown, d.lineWidth, d.background, d.textOpacity, d.flags]);
  const before = look(), duration = d.interpDuration;
  d.tr = transformOf(tag.v.get('transformation'));
  d.interpDuration = getInt(tag, 'interpolation_duration', 0); d.startInterp = getInt(tag, 'start_interpolation', 0);
  d.teleportDuration = Math.max(0, Math.min(59, getInt(tag, 'teleport_duration', 0)));
  const bb = BILLBOARDS.indexOf(getString(tag, 'billboard') ?? ''); d.billboard = bb < 0 ? 0 : bb;
  d.viewRange = getFloat(tag, 'view_range', 1); d.shadowRadius = getFloat(tag, 'shadow_radius', 0); d.shadowStrength = getFloat(tag, 'shadow_strength', 1);
  d.width = getFloat(tag, 'width', 0); d.height = getFloat(tag, 'height', 0); d.glow = getInt(tag, 'glow_color_override', -1);
  // (Brightness.CODEC: both levels from 0 to 15, or none)
  const br = getCompound(tag, 'brightness'), bl = getNum(br, 'block'), sk = getNum(br, 'sky');
  d.brightness = bl && sk && intValue(bl) >= 0 && intValue(bl) <= 15 && intValue(sk) >= 0 && intValue(sk) <= 15 ? (intValue(bl) << 4) | (intValue(sk) << 20) : -1;
  if (d.type === 'block_display') d.state = blockStateOf(g, tag.v.get('block_state'));
  else if (d.type === 'item_display') {
    d.item = stackOf(tag.v.get('item'), (id) => !!g.assets.items?.[id]);
    const ctx = ITEM_CONTEXTS.indexOf(getString(tag, 'item_display') ?? ''); d.itemDisplay = ctx < 0 ? 0 : ctx;
  } else {
    d.lineWidth = getInt(tag, 'line_width', 200); d.textOpacity = (getNum(tag, 'text_opacity') ? byteValue(getNum(tag, 'text_opacity')!) : -1);
    d.background = getInt(tag, 'background', 0x40000000);
    let flags = (getBool(tag, 'shadow', false) ? 1 : 0) | (getBool(tag, 'see_through', false) ? 2 : 0) | (getBool(tag, 'default_background', false) ? 4 : 0);
    const al = ALIGNS.indexOf(getString(tag, 'alignment') ?? ''); if (al === 1) flags |= 8; else if (al === 2) flags |= 16;
    d.flags = flags;
    // (the text is resolved as it is loaded, by a source at the entity with the game master's level)
    const t = tag.v.get('text');
    if (t) {
      d.text = t;
      const src = new Source(g, { send: () => {}, acceptsSuccess: () => false, acceptsFailure: () => false, informAdmins: () => false, isPlayer: false } as never, [d.x, d.y, d.z], [d.yRot, d.xRot], g.dim, 2, e.name(), e.display(), e);
      d.shown = renderText(t.t === 'string' ? t.v : plain(t), { source: src, tr: (k, ...a) => g.uiAssets.tr(k, ...a) });
    }
  }
  if (look() !== before) d.dirty |= 1;
  if (d.interpDuration !== duration) d.dirty |= 4;
  d.dirty |= 2;
}
/** Mannequin.readAdditionalSaveData: the profile when there is one, the rest to their defaults when not */
export function loadMannequin(g: Game, e: Ent, k: Mannequin, tag: Compound) {
  const p = tag.v.get('profile'); if (p && (p.t === 'string' || p.t === 'compound')) k.profile = p;
  // (LAYERS_CODEC: the parts that do not show)
  const hidden = getList(tag, 'hidden_layers');
  let parts = ALL_PARTS;
  if (hidden) for (const h of hidden) { const i = h.t === 'string' ? MODEL_PARTS.indexOf(h.v) : -1; if (i >= 0) parts &= ~(1 << i); }
  k.parts = parts;
  k.leftMain = getString(tag, 'main_hand') === 'left';
  const pose = getString(tag, 'pose'); k.poseName = pose && MANNEQUIN_POSES.includes(pose) ? pose : 'standing';
  k.immovable = getBool(tag, 'immovable', false);
  const desc = tag.v.get('description');
  k.description = getBool(tag, 'hide_description', false) ? null : desc ?? undefined;
  const src = new Source(g, { send: () => {}, acceptsSuccess: () => false, acceptsFailure: () => false, informAdmins: () => false, isPlayer: false } as never, [e.x, e.y, e.z], [e.yaw, e.pitch], g.dim, 2, e.name(), e.display(), e);
  const dt = k.description;
  k.descriptionText = dt ? renderText(dt.t === 'string' ? dt.v : plain(dt), { source: src, tr: (key, ...a) => g.uiAssets.tr(key, ...a) }) : undefined;
}
const wrapYaw = (v: number) => { const r = v % 360; return r >= 180 ? r - 360 : r < -180 ? r + 360 : r; };
const setFlag = (d: Record<string, any>, k: string, v: boolean) => { if (v) d[k] = true; else delete d[k]; };
function loadEquipment(g: Game, m: Mob, eq: Compound | undefined) {
  const ok = (id: string) => !!g.assets.items?.[id];
  for (const slot of EQUIPMENT_SLOTS) mobEquipment(g, m, slot)?.set(stackOf(eq?.v.get(slot), ok));
}
/** the data of a mob's own kind (readAdditionalSaveData past Mob's): its variant, age, profession and the rest */
export function loadKind(m: Mob, tag: Compound) {
  const d = m.data, t = m.def.type;
  if (isAgeable(t) && m.def.ageable !== false && !m.def.fixedAge) { m.age = getInt(tag, 'Age', 0); m.forcedAge = getInt(tag, 'ForcedAge', 0); setFlag(d, 'ageLocked', getBool(tag, 'AgeLocked', false)); }
  if (isAnimal(t)) m.inLove = getInt(tag, 'InLove', 0);
  if (t === 'wolf' || t === 'cat' || t === 'parrot') { setFlag(d, 'tame', !!tag.v.get('Owner')); setFlag(d, 'sitting', getBool(tag, 'Sitting', false)); }
  const variant = getString(tag, 'variant'); if (VARIANT_TYPES.has(t) && variant) d.variant = short_(variant);
  const sound = getString(tag, 'sound_variant'); if (SOUND_VARIANT_TYPES.has(t) && sound) { if (t === 'cat') d.voice = short_(sound); else d.sound = short_(sound); }
  if (GROWN_AGEABLE.has(t)) setFlag(d, 'ageLocked', getBool(tag, 'AgeLocked', false));
  if (t === 'nautilus' || t === 'zombie_nautilus') { setFlag(d, 'tame', !!tag.v.get('Owner')); setFlag(d, 'sitting', getBool(tag, 'Sitting', false)); }
  if (FISH.has(t)) setFlag(d, 'fromBucket', getBool(tag, 'FromBucket', false));
  if (t === 'piglin' || t === 'pillager' || t === 'wandering_trader') {
    const inv: ItemStack[] = []; for (const it of getList(tag, 'Inventory') ?? []) { const st = stackOf(it, () => true); if (st) inv.push(st); }
    if (t === 'piglin') d.inv = inv;
  }
  if (t === 'allay') { const it = getList(tag, 'Inventory')?.[0], st = it ? stackOf(it, () => true) : null; d.inv = st ?? undefined; d.dupCooldown = Number(getNum(tag, 'DuplicationCooldown') ?? 0) || undefined; }
  if (t === 'evoker' || t === 'illusioner') (m as unknown as { castTicks: number }).castTicks = getInt(tag, 'SpellTicks', 0);
  if (t === 'piglin' || t === 'piglin_brute') { setFlag(d, 'immune', getBool(tag, 'IsImmuneToZombification', false)); d.overworld = getInt(tag, 'TimeInOverworld', 0) || undefined; }
  // AbstractHorse and AbstractChestedHorse (the chest holds three rows of the kind's columns: five, or a llama's strength)
  if (EQUINES.has(t)) {
    setFlag(d, 'eating', getBool(tag, 'EatingHaystack', false)); setFlag(d, 'bred', getBool(tag, 'Bred', false));
    d.temper = getInt(tag, 'Temper', 0) || undefined; setFlag(d, 'tame', getBool(tag, 'Tame', false));
    if (CHESTED.has(t)) {
      setFlag(d, 'chest', getBool(tag, 'ChestedHorse', false));
      if (d.chest) {
        const n = (t === 'llama' || t === 'trader_llama' ? Math.max(1, Math.min(5, getInt(tag, 'Strength', d.strength ?? 3))) : 5) * 3, inv: (ItemStack | null)[] = new Array(n).fill(null);
        for (const it of getList(tag, 'Items') ?? []) if (it.t === 'compound') { const slot = getInt(it, 'Slot', 0) & 255, st = stackOf(it, () => true); if (slot < n && st) inv[slot] = st; }
        d.items = inv;
      } else d.items = undefined;
    }
  }
  // PatrollingMonster and Raider (a raid it was in is joined again only from the world's own save)
  if (RAIDERS.has(t)) {
    const pt = tag.v.get('patrol_target'); d.patrolTarget = pt?.t === 'int_array' && pt.v.length === 3 ? [...pt.v] : undefined;
    setFlag(d, 'patrolLeader', getBool(tag, 'PatrolLeader', false)); setFlag(d, 'patrolling', getBool(tag, 'Patrolling', false));
    d.wave = getInt(tag, 'Wave', 0) || undefined; setFlag(d, 'canJoinRaid', getBool(tag, 'CanJoinRaid', false));
  }
  switch (t) {
    case 'sheep': setFlag(d, 'sheared', getBool(tag, 'Sheared', false)); d.color = dyeOf(tag.v.get('Color'), 'white'); break;
    case 'wolf': case 'cat': d.collar = dyeOf(tag.v.get('CollarColor'), 'red'); break;
    case 'vindicator': setFlag(d, 'johnny', getBool(tag, 'Johnny', false)); break;
    case 'armor_stand': setFlag(d, 'marker', getBool(tag, 'Marker', false)); break;
    case 'bat': setFlag(d, 'resting', (getInt(tag, 'BatFlags', 0) & 1) !== 0); break;
    case 'camel': case 'camel_husk': d.poseTick = Number(getNum(tag, 'LastPoseTick') ?? 0) || undefined; break;
    case 'copper_golem': {
      const gm = m as unknown as { weather: number; nextWeather: number }, ws = getString(tag, 'weather_state');
      if (ws) gm.weather = Math.max(0, ['unaffected', 'exposed', 'weathered', 'oxidized'].indexOf(short_(ws)));
      const nw = getNum(tag, 'next_weather_age'); if (nw !== undefined) d.nextWeather = Number(nw);
      break;
    }
    case 'ghast': d.power = Math.max(0, Math.min(127, getInt(tag, 'ExplosionPower', 1))); break;
    case 'glow_squid': d.dark = getInt(tag, 'DarkTicksRemaining', 0) || undefined; break;
    case 'happy_ghast': d.still = getInt(tag, 'still_timeout', 0) || undefined; break;
    case 'ocelot': setFlag(d, 'trusting', getBool(tag, 'Trusting', false)); break;
    case 'ravager': { const r = m as unknown as { attackTick: number; stunnedTick: number; roarTick: number }; r.attackTick = getInt(tag, 'AttackTick', 0); r.stunnedTick = getInt(tag, 'StunTick', 0); r.roarTick = getInt(tag, 'RoarTick', 0); break; }
    case 'skeleton_horse': setFlag(d, 'trap', getBool(tag, 'SkeletonTrap', false)); d.trapTime = getInt(tag, 'SkeletonTrapTime', 0) || undefined; break;
    case 'sulfur_cube': setFlag(d, 'fromBucket', getBool(tag, 'from_bucket', false)); { const fu = getInt(tag, 'fuse', -1); d.fuse = fu >= 0 ? fu : undefined; } d.pickupTimer = getInt(tag, 'pickup_timer', 0) || undefined; break;
    case 'wandering_trader': { d.despawn = getInt(tag, 'DespawnDelay', 0) || undefined; const wt = tag.v.get('wander_target'); d.wander = wt?.t === 'int_array' && wt.v.length === 3 ? [...wt.v] : undefined; break; }
    case 'vex': {
      const v = m as unknown as { boundOrigin: number[] | null }, bp = tag.v.get('bound_pos');
      v.boundOrigin = bp?.t === 'int_array' && bp.v.length === 3 ? [...bp.v] : null;
      const lt = tag.v.get('life_ticks'); d.life = lt && isNumeric(lt) ? getInt(tag, 'life_ticks', 0) : undefined;
      break;
    }
    case 'tropical_fish': {
      const v = getInt(tag, 'Variant', 0), size = v & 255, idx = (v >> 8) & 255;
      d.pattern = TROPICAL[(size ? 6 : 0) + Math.min(idx, 5)] ?? 'kob'; d.base = DYES[(v >> 16) & 15] ?? 'white'; d.patternColor = DYES[(v >> 24) & 15] ?? 'white';
      break;
    }
    case 'tadpole': d.tadAge = getInt(tag, 'Age', 0) || undefined; if (getBool(tag, 'AgeLocked', false)) d.ageLocked = true; else delete d.ageLocked; break;
    case 'mooshroom': { d.variant = getString(tag, 'Type') ?? 'red'; const se = tag.v.get('stew_effects'); d.stew = se ? readStew(se) : undefined; break; }
    case 'axolotl': d.variant = AXOLOTL[getInt(tag, 'Variant', 0)] ?? 'lucy'; setFlag(d, 'fromBucket', getBool(tag, 'FromBucket', false)); break;
    case 'parrot': d.variant = PARROT[getInt(tag, 'Variant', 0)] ?? 'red_blue'; break;
    case 'rabbit': { const n = getInt(tag, 'RabbitType', 0); d.variant = Object.keys(RABBIT).find((k) => RABBIT[k] === n) ?? 'brown'; break; }
    case 'llama': case 'trader_llama': d.coat = LLAMA[getInt(tag, 'Variant', 0)] ?? 'creamy'; d.strength = Math.max(1, Math.min(5, getInt(tag, 'Strength', 1))); if (t === 'trader_llama') d.despawn = getInt(tag, 'DespawnDelay', 0) || undefined; break;
    case 'horse': { const v = getInt(tag, 'Variant', 0); d.coat = HORSE_COLORS[(v & 255) % 7]; d.markings = HORSE_MARKINGS[((v & 65280) >> 8) % 5]; break; }
    case 'fox': d.variant = getString(tag, 'Type') === 'snow' ? 'snow' : 'red'; setFlag(d, 'sleeping', getBool(tag, 'Sleeping', false)); setFlag(d, 'sitting', getBool(tag, 'Sitting', false)); setFlag(d, 'crouching', getBool(tag, 'Crouching', false)); break;
    case 'panda': d.mainGene = getString(tag, 'MainGene') ?? 'normal'; d.hiddenGene = getString(tag, 'HiddenGene') ?? 'normal'; break;
    case 'goat': setFlag(d, 'screaming', getBool(tag, 'IsScreamingGoat', false)); d.leftHorn = getBool(tag, 'HasLeftHorn', true); d.rightHorn = getBool(tag, 'HasRightHorn', true); break;
    case 'salmon': d.variant = getString(tag, 'type') ?? 'medium'; break;
    case 'iron_golem': setFlag(d, 'playerCreated', getBool(tag, 'PlayerCreated', false)); break;
    case 'snow_golem': d.pumpkin = getBool(tag, 'Pumpkin', true); break;
    case 'creeper': {
      setFlag(d, 'powered', getBool(tag, 'powered', false)); setFlag(d, 'ignited', getBool(tag, 'ignited', false));
      const fu = getShort(tag, 'Fuse', 30), ra = getInt(tag, 'ExplosionRadius', 3);
      d.fuse = fu !== 30 ? fu : undefined; d.radius = ra !== 3 ? (ra << 24) >> 24 : undefined; break;
    }
    case 'slime': case 'magma_cube': { const s = Math.max(1, Math.min(127, getInt(tag, 'Size', 0) + 1)); (m as unknown as { setSize?: (n: number, heal: boolean) => void }).setSize?.(s, false); d.size = s; break; }
    case 'phantom': d.size = Math.max(0, Math.min(64, getInt(tag, 'size', 0))); break;
    case 'endermite': d.life = getInt(tag, 'Lifetime', 0); break;
    case 'zombie': case 'husk': case 'drowned': case 'zombie_villager': case 'zombified_piglin': case 'piglin': case 'zoglin':
      if (tag.v.has('IsBaby')) m.age = getBool(tag, 'IsBaby', false) ? -24000 : 0; setFlag(d, 'breakDoors', getBool(tag, 'CanBreakDoors', false));
      // ZombieVillager: its villager data, experience and gossips
      if (t === 'zombie_villager') {
        const vd = getCompound(tag, 'VillagerData');
        if (vd) { d.vtype = short_(getString(vd, 'type') ?? 'plains'); d.prof = short_(getString(vd, 'profession') ?? 'none'); d.vlevel = Math.max(1, Math.min(5, getInt(vd, 'level', 1))); }
        d.xp = getInt(tag, 'Xp', 0) || undefined; const go = readGossips(tag); if (go) d.gossip = go;
      }
      break;
    case 'villager': { const vd = getCompound(tag, 'VillagerData'); if (vd) { d.vtype = short_(getString(vd, 'type') ?? 'plains'); const p = short_(getString(vd, 'profession') ?? 'none'); const v = m as unknown as { setProfession?: (p: string) => void }; if (v.setProfession) v.setProfession(p); else d.prof = p; d.vlevel = Math.max(1, Math.min(5, getInt(vd, 'level', 1))); } d.xp = getInt(tag, 'Xp', 0);
      // the gossips about the player, the restocks of the day and the last decay of gossip
      { const go = readGossips(tag); if (go) d.gossip = go; }
      d.lastRestock = Number(getNum(tag, 'LastRestock') ?? 0) || undefined; d.gossipDecay = Number(getNum(tag, 'LastGossipDecay') ?? 0) || undefined; d.restocks = getInt(tag, 'RestocksToday', 0) || undefined;
      break; }
    case 'bogged': setFlag(d, 'sheared', getBool(tag, 'sheared', false)); break;
    case 'bee': setFlag(d, 'nectar', getBool(tag, 'HasNectar', false)); setFlag(d, 'stung', getBool(tag, 'HasStung', false)); d.tsp = getInt(tag, 'TicksSincePollination', 0) || undefined; d.stayOut = getInt(tag, 'CannotEnterHiveTicks', 0) || undefined; d.crops = getInt(tag, 'CropsGrownSincePollination', 0) || undefined; break;
  }
  void float; void long; void byteValue; void floatValue; void getNum;
}
