// The rules of combat that the player and the mobs share: what a damage type does (the damage type tags of the data
// pack), how armour takes the edge off a blow (CombatRules), how far a bow is drawn (BowItem).
// Damage types carry the names of the data pack, except the two the port has always called 'player' (player_attack)
// and 'mob' (mob_attack).

const set = (s: string) => new Set(s.split(' '));
/** #minecraft:bypasses_armor */
export const BYPASSES_ARMOR = set('on_fire in_wall cramming drown fly_into_wall generic wither dragon_breath starve fall ender_pearl freeze stalagmite magic indirect_magic out_of_world generic_kill sonic_boom outside_border');
/** #minecraft:bypasses_shield: everything that goes through armour, and what comes from the ground or the air around */
export const BYPASSES_SHIELD = new Set([...BYPASSES_ARMOR, ...set('cactus campfire dry_out falling_anvil falling_stalactite hot_floor sulfur_cube_hot in_fire lava lightning_bolt sweet_berry_bush')]);
/** #minecraft:no_knockback */
export const NO_KNOCKBACK = set('explosion player_explosion bad_respawn_point in_fire lightning_bolt on_fire lava hot_floor sulfur_cube_hot in_wall cramming drown starve cactus fall ender_pearl fly_into_wall out_of_world generic magic wither dragon_breath dry_out sweet_berry_bush freeze stalagmite outside_border generic_kill campfire spear');
/** #minecraft:is_projectile */
export const IS_PROJECTILE = set('arrow trident mob_projectile unattributed_fireball fireball wither_skull thrown wind_charge');
/** #minecraft:is_fire */
export const IS_FIRE = set('in_fire campfire on_fire lava hot_floor sulfur_cube_hot unattributed_fireball fireball');
/** #minecraft:is_explosion */
export const IS_EXPLOSION = set('fireworks explosion player_explosion bad_respawn_point');
/** #minecraft:no_impact */
export const NO_IMPACT = set('drown');
/** #minecraft:bypasses_invulnerability */
export const BYPASSES_INVULNERABILITY = set('out_of_world generic_kill');
/** the damage types whose scaling is "always": the difficulty changes them whoever is behind them (the rest only from a mob) */
export const DIFFICULTY_ALWAYS = set('bad_respawn_point explosion player_explosion sonic_boom');

/** the equipment slots in the order of the inventory's armour slots 36 to 39, and LivingEntity.hurtArmor's order */
export const ARMOR_SLOTS = ['feet', 'legs', 'chest', 'head'] as const;

/**
 * CombatRules.getDamageAfterAbsorb: armour takes up to four fifths of a blow, heavy blows cut through unless it is tough.
 * `effectiveness`: what the weapon's enchantments add to the share armour takes (breach takes some off), kept within 0 and 1
 */
export function afterArmor(damage: number, armor: number, toughness: number, effectiveness = 0): number {
  const f = Math.fround, t = f(2 + toughness / 4), real = Math.min(Math.max(f(armor - damage / t), f(armor * f(0.2))), 20);
  let frac = f(real / 25); if (effectiveness) frac = Math.min(Math.max(f(frac + effectiveness), 0), 1);
  return f(damage * f(1 - frac));
}
/** BowItem.getPowerForTime: a bow is fully drawn after a second */
export function bowPower(ticks: number): number {
  let pow = Math.fround(ticks / 20);
  pow = Math.fround((pow * pow + pow * 2) / 3);
  return pow > 1 ? 1 : pow;
}
/** RandomSource.triangle: the sum of two uniform samples around a mode */
export const triangle = (mode: number, deviation: number) => mode + deviation * (Math.random() - Math.random());
/** Mth.wrapDegrees */
export const wrapDeg = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
