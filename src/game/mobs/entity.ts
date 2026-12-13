// Mobs: one class for what the game spreads over Entity, LivingEntity, Mob, PathfinderMob, AgeableMob and Animal.
// Movement follows Entity.move and LivingEntity.travel / aiStep, the AI plumbing follows Mob.serverAiStep.
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';
import { sinT, cosT } from '../../gen/num';
import type { FluidInfo } from '../entities';
import type { ItemStack } from '../items';
import type { Rules } from '../gamerules';
import type { ItemData } from '../../shared/itemdata';
import { attributeValue } from '../../shared/itemdata';
import { Attrs, attrsOf, sanitize, kindBase, knowsAttributes, attributeInfo, type Mod } from '../attributes';
import { BYPASSES_ARMOR, NO_KNOCKBACK, IS_FIRE, afterArmor } from '../combat';
import { PathLevel, PathMob, PT_MALUS } from './path';
import { snowCtx, moverCtx, collide, noCollision, clearLine, clipLine, clipBox, Box } from './physics';
import { limitPistonMovement } from '../pistonpush';
import { clampToBorder } from '../worldborder';
import { GoalSelector, MOVE, JUMP, LOOK } from './goals';
import type { GroundItem } from './villager';
import { EffectHolder, EFFECT_ADDED_SOUNDS, EFFECT_PARTICLES, type Effect } from '../effects';
import { plainText, stackFromNbt } from '../snbt';
import { GroundNavigation, MoveControl, LookControl, BodyRotationControl } from './nav';
import { fallOn, fallDamage, landingDust, powderSnowSound } from '../falls';
import { movesTouch, recordMove, finalMoves } from '../../shared/fall';

const f = Math.fround, DEG = f(Math.PI / 180);
/** LivingEntity.computeModifiedFriction: a friction scaled towards none (0) or towards stopping dead (above 1) */
/** the kinds of TamableAnimal (a horse's taming is another thing) */
const TAMABLE = new Set(['wolf', 'cat', 'parrot', 'nautilus', 'zombie_nautilus']);
export const modifiedFriction = (friction: number, modifier: number) => Math.min(Math.max(f(1 - f(f(1 - friction) * f(modifier))), 0), 1);
/** what is known of a blow for its knockback: who struck it, how hard, and whether it is the extra knockback of the weapon */
export interface KnockCtx { by?: Target | null; damage?: number; effect?: boolean }
/** the armour slots of data.armor, and Mob.getEquipmentForSlot: leather, copper, golden, chainmail, iron and diamond */
const ARMOR_SLOTS = ['head', 'chest', 'legs', 'feet'], ARMOR_PIECES = ['helmet', 'chestplate', 'leggings', 'boots'];
const ARMOR_KINDS = ['leather', 'copper', 'golden', 'chainmail', 'iron', 'diamond'];
/**
 * the kinds that are a Monster (EntityTypes, by class): the hostile swim, splash and fall sounds (Monster.getSwimSound,
 * getSwimSplashSound, getFallSounds)
 */
export const MONSTERS = new Set(('blaze bogged breeze cave_spider creaking creeper drowned elder_guardian enderman endermite evoker frostbite giant guardian husk ' +
  'illusioner parched piglin piglin_brute pillager ravager silverfish skeleton spider stray vex vindicator warden witch wither wither_skeleton zoglin ' +
  'zombie zombie_villager zombified_piglin').split(' '));
export const wrapDegrees = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
/** Mth.rotateIfNecessary */
export const rotateIfNecessary = (base: number, target: number, max: number) => target - Math.min(Math.max(wrapDegrees(target - base), -max), max);

/** what a mob can be after, or hurt by: the player or another mob */
export interface Target {
  x: number; y: number; z: number; readonly eyeY: number; readonly width: number; readonly height: number;
  /** alive and in the world; a player that takes no damage (creative, spectator); TargetingConditions visibility of a sneaking player */
  readonly alive: boolean; readonly creative: boolean; readonly sneaking: boolean; readonly isPlayer: boolean;
}
/** the player as mobs see it */
export interface PlayerRef extends Target { eyeY: number; width: number; height: number; yaw: number; pitch: number; alive: boolean; creative: boolean; sneaking: boolean; held: string | null; offhand: string | null; isPlayer: true; /** what it wears on its head */ head: string | null;
  /** the armour it wears, feet to head */
  armor: (string | null)[];
  /** under the Invisibility effect (Entity.isInvisible) */
  invisible?: boolean;
  /** how far it moved in the last tick (Entity.getKnownMovement) */
  motion: number[];
  /** LivingEntity.getLastHurtByMob and getLastHurtMob with their timestamps (what tame animals take up) */
  lastHurtBy: Target | null; lastHurtByStamp: number; lastHurt: Target | null; lastHurtStamp: number;
  /** the movement keys (Player.xxa and zza: left and forward, as one vector no longer than one) */
  moveX: number; moveZ: number;
  /** Player.isSleeping and getSleepTimer (100 after a night's sleep) */
  sleeping: boolean; sleepTimer: number;
  /** flying (creative), in water */
  flying: boolean; inWater: boolean;
  /** a spectator (EntitySelector.NO_SPECTATORS leaves it out); sprinting (on a camel it goes faster) */
  spectator?: boolean; sprinting?: boolean;
  /** riding something (an armadillo fears that) */
  passenger?: boolean;
  /** in adventure mode (an allay brings nothing to such a player) */
  adventure?: boolean;
  /** the jump key held (LivingEntity.isJumping), and what it rides (Entity.getVehicle) */
  jumping?: boolean; vehicle?: unknown; }
/** DamageSource: who is behind a blow and where it came from */
export interface HurtSource {
  /** the living cause (DamageSource.getEntity) */
  by?: Target | null;
  /** where it came from (getSourcePosition): the knockback points away from it, a shield has to face it */
  x?: number; y?: number; z?: number;
  /** the motion of the projectile that delivered it: the knockback follows that instead */
  mx?: number; mz?: number;
  /** delivered by a large fireball (a ghast's own, sent back by a player, kills a ghast outright) */
  fireball?: boolean;
  /** delivered by an arrow (DamageSource.getDirectEntity): a sitting dragon sets it alight */
  arrow?: { fireTicks: number };
  /** delivered by a shulker's bullet (an open shulker it hits may split) */
  bullet?: boolean;
  /** EnchantmentHelper.modifyArmorEffectiveness of the weapon: what it adds to the share the armour takes (breach) */
  armorEffect?: number;
  /** DamageSource.getDirectEntity when it is not `by` nor told by the damage type: its entity type */
  direct?: string;
  /** DamageSource.getWeaponItem: the item the blow came with (a thrown snowball's own) */
  weapon?: string;
}
/** LivingEntity.canBeAffected (26.4): the entity type tag that keeps each effect off */
const IMMUNITY_TAGS: Record<string, string> = {
  infested: 'immune_to_infested', freezing: 'immune_to_freezing', oozing: 'immune_to_oozing', regeneration: 'immune_to_regeneration',
  poison: 'immune_to_poison', wither: 'immune_to_wither', weakness: 'immune_to_weakness',
};
export interface MobWorld extends PathLevel {
  /** Entity.getFluidInteractionBox of a passenger: what its vehicle makes of its box (null: it feels no fluid) */
  fluidBox?(vehicle: unknown, q: number[]): number[] | null;
  blocks: Blocks; info: StateInfo; fluids: FluidInfo; types: Uint8Array;
  /** the sea level of the dimension (63 in the overworld) */
  seaLevel?: number;
  isLoaded(x: number, z: number): boolean;
  /** Entity.isInRain for a box from y to top at (x, z) */
  inRain(x: number, y: number, z: number, top: number): boolean;
  /** the player has a status effect (a nautilus renews its breath on its rider only when it is gone, or every two seconds) */
  playerHasEffect?(id: string): boolean;
  /** HappyGhast.continuousHeal: a box from y to top at (x, z) is in the clouds (Entity.isInClouds), or rain or snow falls there (Level.precipitationAt) */
  fastHealing?(x: number, y: number, z: number, top: number): boolean;
  /** packed light (sky << 4 | block) or -1 */
  getLight(x: number, y: number, z: number): number;
  skyDarken(): number; gameTime(): number;
  /** Level.isThundering */
  thundering(): boolean;
  /** the game rule mob_griefing */
  mobGriefing(): boolean;
  /** the dimension's gameplay/fast_lava (lava pushes harder) */
  fastLava?(): boolean;
  /** the value of a game rule */
  rule<K extends keyof Rules>(k: K): Rules[K];
  /** Entity.isAlliedTo by teams: both on the same team */
  allied?(a: Target, b: Target): boolean;
  /** Entity.getTeam: whether it is on a team */
  inTeam?(t: Target): boolean;
  /** LivingEntity.triggerOnDeathMobEffects (killed): weaving, oozing, wind charged */
  deathEffects?(m: Mob): void;
  /** InfestedMobEffect.onMobHurt */
  infested?(m: Mob): void;
  /** Creeper.spawnLingeringCloud: a cloud of the mob's effects where it is */
  effectCloud?(m: Mob): void;
  /** EntitySelector.pushableBy by the collision rules of their teams */
  pushOk?(a: Target, b: Target): boolean;
  /** the player can be pushed (alive, not a spectator, not on a ladder), and whether it rides something */
  playerPushable?(): boolean; playerRiding?(): boolean;
  /** whether a damage type is in a damage type tag (the armour stand's harms) */
  damageIs?(type: string, tag: string): boolean;
  /** ServerLevel.isSpawningMonsters: the game rules spawn_mobs and spawn_monsters */
  spawningMonsters(): boolean;
  /** Level.setBlock (with block updates); Level.destroyBlock (with its drops, the sound and the fragments); level event 2001 alone */
  /** the biome at a block, without the namespace */
  biomeAt(x: number, y: number, z: number): string;
  /** a mob died (for the mods' entityDeath event) */
  modDeath?(m: Mob): void;
  /** EnvironmentAttributeSystem.getValue at a place: the dimension's value, the biome's modifier there, the timelines */
  envAt?(name: string, x: number, y: number, z: number): any;
  setBlock(x: number, y: number, z: number, state: number): void; destroyBlock(x: number, y: number, z: number, drop: boolean, by?: unknown): void; breakEffect(x: number, y: number, z: number, state: number, silent?: boolean): void;
  /** Heightmap MOTION_BLOCKING at a column: the first free y */
  heightAt(x: number, z: number): number;
  /** a straight line from a point to the middle of a block meets nothing before that block */
  clipReaches(x: number, y: number, z: number, bx: number, by: number, bz: number): boolean;
  player: PlayerRef; mobs: Mob[]; itemData: ItemData;
  /** what villagers need: points of interest, trades, the time of day */
  villagers?: import('./villager').VillagerHooks;
  /** what copper golems need: chests, who has them open, statues */
  golems?: import('./coppergolem').CopperGolemHooks;
  /** sulfur cubes: the archetypes of what they swallow, their explosions */
  cubes?: import('./sulfurcube').SulfurCubeHooks;
  /** Level.levelEvent at a block (the particles of waxing and scraping) */
  levelEvent?(type: number, x: number, y: number, z: number, data?: number): void;
  /** what raiders need: raids, villages, homes, the ominous banner */
  raids?: import('./raider').RaidHooks;
  /** Heightmap MOTION_BLOCKING_NO_LEAVES: the first y above the column's top block that is not leaves */
  heightNoLeaves?(x: number, z: number): number;
  /** EnchantmentHelper.processEquipmentDropChance for a mob's killer; and whether a stack has prevent_equipment_drop (Vanishing) */
  equipmentDropChance?(mob: Mob, chance: number): number;
  vanishes?(s: ItemStack): boolean;
  /** EnchantmentEffectComponents.PREVENT_ARMOR_CHANGE (Curse of Binding) */
  bound?(s: ItemStack): boolean;
  /** a translation of the language in use */
  tr?(key: string): string;
  sound(name: string | undefined, x: number, y: number, z: number, volume: number, pitch: number): void;
  inTag(item: string | null, tag: string): boolean;
  /** drops of an entity loot table */
  loot(table: string, mob: Mob): ItemStack[];
  /** `lasting`: ItemEntity.setExtendedLifetime (a nether star: ten minutes before it is gone) */
  spawnItem(x: number, y: number, z: number, stack: ItemStack, lasting?: boolean): void;
  /** WitherSkull: from a point towards a direction; a blue one is dangerous */
  witherSkull?(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, dangerous: boolean): void;
  /** Level.globalLevelEvent: a sound heard from anywhere, two blocks from the camera in the direction of the block it comes from */
  globalSound?(name: string, bx: number, by: number, bz: number): void;
  /** ServerPlayer.awardStat: a statistic of the player goes up */
  stat?(type: 'custom' | 'killed' | 'used', id: string, count?: number): void;
  /** the player's advancements, whose triggers hear of what mobs go through */
  readonly adv?: import('../advancements').Advancements;
  /** LivingEntity.createWitherRose: what a wither kills leaves a wither rose where it died (placed, or dropped) */
  witherRose?(x: number, y: number, z: number): void;
  /** experience orbs at a spot (ExperienceOrb.award), or one orb of that value (breeding) */
  giveXp(amount: number, x: number, y: number, z: number, single?: boolean): void;
  particle(kind: string, x: number, y: number, z: number, vx: number, vy: number, vz: number, rgb?: number[], power?: number): void;
  /** a crumb of an item's texture flying off (ItemParticleOption: the slime's slime balls) */
  itemCrumb(id: string, x: number, y: number, z: number): void;
  spawn(type: string, x: number, y: number, z: number, baby: boolean, reason?: SpawnReason): Mob | null;
  /** Entity.startRiding for a mob on a mob */
  ride?(rider: Mob, vehicle: Mob): void;
  /** a lightning bolt at a spot (visual only: it burns and hurts nothing) */
  lightning?(x: number, y: number, z: number, visualOnly: boolean): void;
  /** Mob.convertTo: the mob becomes one of another kind in its place (same age, look and equipment), with a sound */
  /** Mob.convertTo; `keep`: ConversionParams.keepEquipment, `keepLoot`: preserveCanPickUpLoot */
  /** `sound`: a sound by name (at the mob), or the level event of the change (its sound at the mob's block) */
  convert(mob: Mob, type: string, sound?: string | number, keep?: boolean, keepLoot?: boolean): Mob | null;
  /** LivingEntity.hurtServer on the player */
  hurtPlayer(type: string, amount: number, src?: HurtSource | null): boolean;
  /** a push on the player: upwards (an iron golem's blow), and sideways (a hoglin's toss) */
  launchPlayer?(vy: number, vx?: number, vz?: number): void;
  /** a thrown item from a mob (a snow golem's snowball): Projectile.shoot from a point */
  throwProjectile?(owner: Mob, item: string, x: number, y: number, z: number, dx: number, dy: number, dz: number, pow: number, uncertainty: number): void;
  /** a biome in a biome tag */
  biomeTag?(biome: string, tag: string): boolean;
  /** BlockState.canSurvive for a block placed at a position */
  canSurvive?(x: number, y: number, z: number, block: string): boolean;
  /** Level.explode with ExplosionInteraction.MOB: blocks break, everything nearby is hurt and pushed */
  explode(source: Mob | null, x: number, y: number, z: number, radius: number): void;
  /** a mob looses an arrow: from where, towards where (Projectile.shoot), how fast and how wide of the mark, and its base damage */
  shootArrow(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number, power: number, uncertainty: number, baseDamage: number, effects?: Effect[]): void;
  /** Drowned.performRangedAttack: a trident thrown at a target (nobody may pick it up) */
  throwTrident(owner: Mob, t: Target): void;
  /** CrossbowAttackMob.performCrossbowAttack: the loaded bolt (three with multishot) at a target, so far off the mark */
  crossbow?(owner: Mob, t: Target, uncertainty: number, multishot?: boolean, piercing?: number): void;
  /** EvokerFangs rising at a spot, facing a way (degrees), after a delay */
  fangs?(x: number, y: number, z: number, yRot: number, delay: number, owner: Mob | null): void;
  /** Level.destroyBlockProgress: the cracks a mob makes in a block (-1: none) */
  breakProgress?(id: number, x: number, y: number, z: number, stage: number): void;
  /** LivingEntity.knockback on the player */
  knockPlayer?(power: number, xd: number, zd: number): void;
  /** LivingEntity.applyItemBlocking for the player: how much of a blow from a mob the item held up takes */
  playerBlocks?(type: string, damage: number, src: HurtSource): number | null;
  /** LivingEntity.addEffect on a target (the player or a mob) */
  giveEffect(t: Target, e: Effect, source?: Mob): void;
  /** the player has an effect; the player's health */
  playerHas(id: string): boolean; playerHealth(): number;
  /** the amplifier and ticks left of an effect on the player (-1: for ever), or null */
  playerEffect?(id: string): { amp: number; dur: number } | null;
  /** LivingEntity.removeEffect on the player */
  removePlayerEffect?(id: string): void;
  /** Zombie.hurtServer: another of its kind turns up somewhere dark nearby, after the target */
  reinforce?(m: Mob, target: Target): void;
  /** a sound that loops while it is steered (AbstractTickableSoundInstance), heard everywhere unless given a place */
  loopSound?(name: string, repeat?: boolean): import('./guardian').LoopSound | null;
  /** ClientboundGameEventPacket.GUARDIAN_ELDER_EFFECT: the elder guardian's ghost before the eyes, and its curse */
  elderCurse?(): void;
  /** ItemStack.isSameItemSameComponents */
  sameStack?(a: ItemStack, b: ItemStack): boolean;
  /** VibrationParticleOption: the signal flying from a point to where a listener is (null: gone), arriving in so many ticks */
  vibration?(x: number, y: number, z: number, target: () => number[] | null, ticks: number): void;
  /** VibrationSystem.Listener.isOccluded: wool (occludes_vibration_signals) in the way along every side of the line */
  vibrationOccluded?(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean;
  /** Level.gameEvent: something happened at a point (a step, a landing, a death), set off by a mob, the player or nothing, at a block */
  gameEvent?(event: string, x: number, y: number, z: number, src?: unknown, state?: number): void;
  /** a bit of a block (ParticleTypes.BLOCK) flying off from a point, tinted for the block at (bx, by, bz) */
  blockDust?(state: number, x: number, y: number, z: number, bx: number, by: number, bz: number, xa?: number, ya?: number, za?: number): void;
  /** BlockState.useWithoutItem with a mob behind it (a fox picking glow berries) */
  useBlockBy?(x: number, y: number, z: number, by: Mob): void;
  /** FarmlandBlock.turnToBaseBlock: trampled back to dirt */
  turnToBase?(state: number, x: number, y: number, z: number, src: unknown): void;
  /** ParticleTypes.BLOCK_CRUMBLE of a block state (by name, with properties in brackets) */
  crumble?(x: number, y: number, z: number, state: string): void;
  /** Entity.hasLineOfSight with ClipContext.Block.VISUAL: nothing in the way but glass, panes, bars and powder snow */
  visualClear?(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean;
  /** CreakingHeartBlockEntity at a position: whether it guards a creaking (isProtector), and its call when one is struck (creakingHurt) */
  hearts?: { protects(x: number, y: number, z: number, m: Mob): boolean; hurt(x: number, y: number, z: number): void };
  /** what bees need: hives, the weather, plants */
  bees?: import('./bee').BeeHooks;
  /** LivingEntity.setStingerCount on the player: one more stinger stuck in it */
  stingPlayer?(): void;
  /** a thrown splash potion (ThrownSplashPotion) from a mob towards a direction */
  throwPotion(owner: Mob, potion: string, dx: number, dy: number, dz: number, power: number, uncertainty: number): void;
  /** Entity.ejectPassengers: the player gets off this mob; the player on a mob that fell takes its own fall damage (propagateFallToPassengers) */
  eject?(mob: Mob): void; riderFall?(dist: number, mult: number, type: string): void;
  /** Entity.stopRiding: the player off what it rides, a mob off the mob it rides */
  dismountPlayer?(): void; dismount?(mob: Mob): void;
  /** the player swims (Player.isSwimming) */
  playerSwimming?(): boolean;
  /** ServerLevel.findNearestMapStructure for a structure tag: the start nearest a spot, answered later (null: none) */
  locateStructure?(tag: string, x: number, y: number, z: number): Promise<number[] | null>;
  /** LlamaSpit from a mob toward a point */
  spit?(owner: Mob, x: number, y: number, z: number): void;
  /** ServerPlayer.setEntityOnShoulder: the parrot leaves the world for a free shoulder */
  sitOnShoulder?(m: Mob): boolean;
  /** a block tag holds the block of a state; a chest at a spot is open (ChestBlockEntity.getOpenCount) */
  blockTag(state: number, tag: string): boolean; chestOpen?(x: number, y: number, z: number): boolean;
  /** a structure of a structure tag stands at a spot; the moon's brightness tonight (1 at full moon); DyeColor.getMixedColor */
  inStructure?(x: number, y: number, z: number, tag: string, byId?: boolean): boolean;
  /** TamableAnimal.die: a tame one's death message goes to its owner (the game rule show_death_messages) */
  petDied?(m: Mob, type: string, killer: Target | null): void; moonBrightness?(): number; mixDyes?(a: string, b: string): string;
  /** Level.isBrightOutside: daytime without a thunderstorm */
  brightOutside(): boolean;
  /**
   * DifficultyInstance.getEffectiveDifficulty: on Normal 1.5 in a new world, rising with its age and the moon, and at a
   * position with the time players have spent in its chunk (none on Peaceful, less on Easy, more on Hard)
   */
  difficulty(x?: number, z?: number): number;
  /** Level.getDifficulty: 0 Peaceful, 1 Easy, 2 Normal, 3 Hard */
  difficultyId(): number;
  /** EnchantmentProvider by_cost_with_difficulty (mob_spawn_equipment): enchantments on a stack a mob spawns with */
  enchantSpawn?(m: Mob, st: ItemStack, special: number): void;
  /** ItemStack.hurtAndBreak on what a mob wears runs out: the break sound and the bits of the item */
  itemBroke?(m: Mob, id: string): void;
  /** Entity.igniteForSeconds on the player */
  ignitePlayer(seconds: number): void;
  /** the dragon fight of the dimension (ServerLevel.getDragonFight: the End's only); the crystals in the world */
  dragonFight?(): import('../endfight').DragonFightRef | null; endCrystals?(): import('../endfight').Crystal[];
  /** Level.removeBlock: air, or the fluid that was in the block */
  removeBlock?(x: number, y: number, z: number): boolean;
  /** Block.fallOn for the block a mob landed on (turtle eggs) */
  landedOn?(m: Mob, x: number, y: number, z: number): void;
  /** a DragonFireball from a point along a direction; an AreaEffectCloud of dragon's breath (instant damage of an amplifier) */
  dragonFireball?(owner: Mob, x: number, y: number, z: number, dx: number, dy: number, dz: number): void;
  dragonCloud?(owner: Mob, x: number, y: number, z: number, radius: number, duration: number, perTick: number, amp: number): { dead: boolean } | null;
  /** the sky is visible from a block (no light blocking block above) */
  canSeeSky(x: number, y: number, z: number): boolean;
  /** the timeline says the undead burn (daytime) */
  monstersBurn(): boolean;
}
/** EntitySpawnReason, where it matters: placed with a structure, in a patrol, by a raid, called up by a mob, a command (natural when unset) */
export type SpawnReason = 'structure' | 'patrol' | 'event' | 'summoned' | 'command' | 'natural' | 'jockey' | 'triggered' | 'bucket' | 'reinforcement' | 'trial_spawner';
/** what a spawn rule (SpawnPlacements predicate) can look at: the spot, its surroundings and the default rules */
/** EntityType.Builder.notInPeaceful: the kinds that never spawn on Peaceful and vanish when it is set */
export const NOT_IN_PEACEFUL = new Set(['blaze', 'bogged', 'breeze', 'cave_spider', 'creaking', 'creeper', 'drowned', 'elder_guardian', 'enderman', 'endermite', 'evoker', 'frostbite', 'ghast', 'giant', 'guardian', 'hoglin', 'husk', 'illusioner', 'magma_cube', 'parched', 'phantom', 'piglin_brute', 'pillager', 'ravager', 'silverfish', 'skeleton', 'slime', 'spider', 'stray', 'vex', 'vindicator', 'warden', 'witch', 'wither', 'wither_skeleton', 'zoglin', 'zombie', 'zombie_villager', 'zombified_piglin']);
export interface SpawnCheck {
  x: number; y: number; z: number; biome: string; seaLevel: number;
  /** Monster.checkMonsterSpawnRules, Animal.checkAnimalSpawnRules and Monster.isDarkEnoughToSpawn at the spot */
  monster(): boolean; animal(): boolean; dark(): boolean;
  /** Mob.checkMobSpawnRules: the block below is one mobs may spawn on; LevelReader.getMaxLocalRawBrightness at the spot */
  monsterGround(): boolean; rawLight(): number;
  /** the block light at the spot */
  blockLight(): number;
  /** the spot is at or above the WORLD_SURFACE heightmap (nothing but air above it) */
  seeSkyOrAbove(): boolean;
  /** a player within so many blocks of the middle of the spot */
  playerWithin(r: number): boolean;
  /** the name of the block and the fluid kind (1 water, 2 lava) at an offset from the spot */
  block(dx: number, dy: number, dz: number): string; fluid(dx: number, dy: number, dz: number): number;
  /** LevelReader.canSeeSky at an offset; the raw light (block and sky without the darkening) */
  seeSky(dx: number, dy: number, dz: number): boolean; light(dx: number, dy: number, dz: number): number;
  /** LevelReader.canSeeSkyFromBelowWater at the spot: the sky over the sea above it, nothing but water or clear blocks in between */
  seeSkyFromBelowWater(): boolean;
  /** a block tag holds the block at an offset */
  tag(dx: number, dy: number, dz: number, tag: string): boolean;
  /** a biome tag holds the biome of the spot */
  biomeTag(tag: string): boolean;
  rnd(n: number): number;
}
export interface MobDef {
  /** Animal.getWalkTargetValue: the block it likes best to stand on (grass when unset; mycelium for mooshrooms) */
  homeBlock?: string;
  /** Animal.playEatingSound for the kinds that make one when fed (pigs, foxes, cats) */
  eatSound?(mob: Mob): string;
  /** Animal.canMate: whether two in love may pair (tame wolves only) */
  canMate?(a: Mob, b: Mob): boolean;
  /** Animal.getBreedOffspring: what a young one takes from its parents (and the place it is born) */
  breed?(child: Mob, parent: Mob, partner: Mob, biome: string): void;
  /** BreedGoal.partnerClass: kinds of the same breed family pair (horses and donkeys); the kind of the young one */
  breedFamily?: string; childType?(a: Mob, b: Mob): string;
  /** AgeableMobGroupData.babySpawnChance (0.05 when unset); the height of the seat of a mob a player rides (passengerAttachments) */
  babyChance?: number; seat?: number;
  /** the seat's offset back from the middle (EntityType passengerAttachments: a chicken's 0.1, a ravager's 0.0625) */
  seatBack?: number;
  /** Mob.chargeSpeedModifier: how much faster a rider's spear charge carries it (zombie horses) */
  chargeSpeed?: number;
  /** LivingEntity.getMaxAirSupply (300 when unset), and increaseAirSupply filling it at once (dolphins) */
  maxAir?: number; fullBreath?: boolean;
  /** a young one attacks nothing (Dolphin.canAttack) */
  babyHarmless?: boolean;
  /** Mob.sunProtectionSlot: what keeps the sun off (the head, or the body armour of a zombie horse) */
  sunSlot?: 'head' | 'body';
  /** AbstractSkeleton.rideTick: its body turns with the mob it rides and steers */
  bodyFollowsMount?: boolean;
  /** Attributes.FLYING_SPEED */
  flyingSpeed?: number;
  /** AgeableMob.getBabyStartAge: how young a new young one is (-24000 unless the kind says otherwise) */
  babyAge?: number;
  type: string; width: number; height: number; eye: number; babyWidth: number; babyHeight: number; babyEye: number;
  maxHealth: number; speed: number; stepHeight?: number;
  /** it moves by rules of its own: its movement speed attribute is its kind's and goes unused (a bat, a shulker) */
  speedApart?: boolean; soundVolume?: number; fallImmune?: boolean; ambientInterval?: number;
  /** MobCategory: monsters despawn and count against their own cap */
  /** the radius of the blob shadow (the renderer's shadowRadius) */
  shadow?: number;
  /** EntityType.Builder.ridingOffset, as the height of the seat above the feet (0.7 for zombies and skeletons) */
  ridingOffset?: number;
  monster?: boolean; attackDamage?: number; followRange?: number; armor?: number; sunSensitive?: boolean; climbs?: boolean; xp?: number; babySpeed?: number;
  /** Mob.getPreferredWeaponType: the item tag of weapons it takes over any other (a skeleton's bows) */
  preferredWeapons?: string;
  /** Entity.isPushedByFluid false (turtles) */
  notPushedByFluid?: boolean;
  /** what its arrows carry (Stray, Bogged, Parched getArrow) */
  arrowEffects?: Effect[];
  /** ticks between a skeleton's shots below Hard difficulty (AbstractSkeleton.getAttackInterval; 70 means 50 on Hard, else 20) */
  attackInterval?: number;
  /** work at the start of every tick (the creeper's fuse) */
  tick?(mob: Mob): void;
  /** after it took a blow (Zombie.hurtServer calls for help) */
  onHurt?(mob: Mob, type: string, amount: number, src: HurtSource | null): void;
  /** after a blow landed on its target; after a fall of some blocks; how far it is willing to drop while chasing */
  onHit?(mob: Mob, target: Target): void; onFall?(mob: Mob, dist: number): void; chaseFall?(mob: Mob): number;
  /** Mob.finalizeSpawn: what a newly spawned one carries (populateDefaultEquipmentSlots) */
  equip?(mob: Mob, reason?: SpawnReason): void;
  /** the model holds its arms like a humanoid (items show in its hand) */
  humanoid?: boolean;
  /** sound events: ambient, hurt, death, step */
  sounds: Record<string, string>;
  /** item tag of the food that tempts and breeds it */
  food: string;
  goals(mob: Mob): void;
  /** extra work at the end of aiStep */
  aiStep?(mob: Mob): void;
  /** right click with an item; true when it was used */
  interact?(mob: Mob, item: string | null): boolean;
  /** MobCategory: monster, creature, ambient, water_creature, water_ambient, underground_water_creature, axolotls (default: monster or creature) */
  category?: string;
  /** SpawnPlacements: where natural spawning may put it (on the ground, in water, anywhere) */
  placement?: 'ground' | 'water' | 'any' | 'lava';
  /** its own spawn rules (SpawnPlacements predicate) instead of the monster or animal ones */
  spawnRule?(c: SpawnCheck): boolean;
  /** Mob.finalizeSpawn after the equipment: the look it takes from where it appears; `group` is the SpawnGroupData shared by a spawn group */
  finalize?(mob: Mob, biome: string, group?: Record<string, any>, reason?: SpawnReason): void;
  /** LivingEntity.getWaterSlowDown (0.8 when unset): a skeleton horse keeps its pace under water */
  waterSlowDown?: number;
  /** WaterAnimal and AgeableWaterCreature: air runs out on land, the current does not push it, any spot is as good as another */
  waterAnimal?: boolean;
  /** not an AgeableMob: never spawns as a baby */
  ageable?: boolean;
  /** no AgeableMob: a baby stays a baby (zombies, piglins, zoglins) */
  fixedAge?: boolean;
  /** the KNOCKBACK_RESISTANCE attribute (iron golems shrug off every push) */
  knockbackResistance?: number;
  /** never runs out of air (IronGolem.decreaseAirSupply) */
  noDrown?: boolean;
  /** TamableAnimal.canFlyToOwner: it may land on leaves when it jumps back to its owner (parrots) */
  fliesToOwner?: boolean;
  /** SpawnPlacements heightmap MOTION_BLOCKING: generated chunks start it on top of the trees (parrots, ocelots) */
  heightmap?: 'motion_blocking';
  /** Mob.getMaxSpawnClusterSize (4 when unset); AbstractSchoolingFish: it schools */
  maxCluster?: number; school?: boolean;
  /** Mob.isMaxGroupSizeReached: no more of its spawn group after this one */
  groupReached?(mob: Mob, count: number): boolean;
  /** Entity.getSwimSound (entity.generic.swim when unset); quiet: MovementEmission.EVENTS, no step or swim sounds */
  swimSound?: string; quiet?: boolean;
  /** Entity.getSwimSplashSound (entity.generic.splash when unset) */
  splashSound?: string;
  /** Entity.isFlapping, with what onFlap does: a wing beat now, over nothing (GameEvent.FLAP) */
  flaps?(mob: Mob): boolean;
  /** the safe_fall_distance and fall_damage_multiplier attributes (3 and 1 when unset; a fox's five blocks, a horse's six at half) */
  safeFall?: number; fallMult?: number;
  /** the kind whose model code and look it shares in the renderer (husks and drowned are zombies) */
  family?: string;
  /** Zombie.convertsInWater: after half a minute with its eyes under water it shakes, and fifteen seconds later becomes this */
  drownsInto?: string;
  /** Skeleton's and (26.4) Zombie.convertsWhenFreezing: what it becomes after seven seconds in powder snow and fifteen of shaking */
  freezesInto?: string;
  /** the level events of those changes (Zombie.getConversionSound and getFreezingConversionSound: 1040 and 1048 unless set) */
  drownEvent?: number; freezeEvent?: number;
  /** Frostbite.makeStuckInBlock (26.4): powder snow does not hold it back */
  freeInPowderSnow?: boolean;
  /** a new mob of this kind, for the kinds with a class of their own */
  create?(w: MobWorld, def: MobDef): Mob;
  /** the entity type tags that hold this kind (filled in from the game data) */
  tags?: Set<string>;
  /** EntityType.fireImmune */
  fireImmune?: boolean;
  /** getLightLevelDependentMagicValue is always 1 (blazes, magma cubes); the renderer's getBlockLightLevel is 15 */
  bright?: boolean; fullBright?: boolean;
  /** LivingEntity.isSensitiveToWater: water and rain hurt it (blazes) */
  waterSensitive?: boolean;
  /** Zombie.ZombieGroupData: a spawn group may be all babies (the Zombie kinds) */
  zombieGroup?: boolean;
  /** the sound a mob makes while it swims, and its ambient, hurt and death sounds when they depend on its state */
  sound?(mob: Mob, kind: 'ambient' | 'hurt' | 'death'): string | undefined;
  /** the step sound when it depends on the mob (its sound variant, its age) */
  stepSound?(mob: Mob): string;
}
const rnd = { int: (n: number) => Math.floor(Math.random() * n), float: () => f(Math.random()), double: () => Math.random(), gaussian: () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); } };
export type Rnd = typeof rnd;

export class Mob implements PathMob, Target {
  static nextId = 1;
  readonly isPlayer = false; get creative(): boolean { return false; } get sneaking(): boolean { return false; }
  id = Mob.nextId++; tickCount = 0; removed = false; rnd = rnd;
  /** Entity.RemovalReason.CHANGED_DIMENSION: it went to another dimension (its scores stay) */
  changedDim = false;
  x = 0; y = 0; z = 0; ox = 0; oy = 0; oz = 0; vx = 0; vy = 0; vz = 0;
  yRot = 0; xRot = 0; yRotO = 0; xRotO = 0; yBodyRot = 0; yBodyRotO = 0; yHeadRot = 0; yHeadRotO = 0;
  onGround = false; horizontalCollision = false; verticalCollision = false; fallDistance = 0;
  inWater = false; inLava = false; waterHeight = 0; lavaHeight = 0; eyeInWater = false;
  health: number; deathTime = 0; hurtTime = 0; hurtDuration = 0; invulnerableTime = 0; lastHurt = 0; lastDamageType: string | null = null; lastDamageStamp = 0;
  /** DamageSource.getEntity of the last blow (getLastDamageSource) */
  lastDamageBy: Target | null = null;
  /** the source of the last blow (what dealt it), for the kill's advancement triggers */
  lastSource: HurtSource | null = null;
  /** LivingEntity.speed (set through setSpeed) and the travel input */
  speed = 0; xxa = 0; yya = 0; zza = 0; jumping = false; noJumpDelay = 0; noActionTime = 0;
  walkSpeed = 0; walkSpeedO = 0; walkPos = 0;
  ambientSoundTime = 0; airSupply = 300; fireTicks = 0;
  /** AgeableMob: negative while a baby, positive while it cannot breed again */
  age = 0; forcedAge = 0; inLove = 0;
  /** what this mob is after, the arms-up state of zombies and the attack swing (6 ticks) */
  target: Target | null = null; aggressive = false; swingTime = -1; hurtByPlayerStamp = -1; climbing = false;
  /** LivingEntity.lastHurtByMob and the tick it was set at (forgotten after a hundred ticks) */
  lastHurtByMob: Target | null = null; lastHurtByMobStamp = 0;
  /** the item in the main hand, and LivingEntity.getTicksUsingItem (-1: not in use) */
  hand: string | null = null; useTicks = -1;
  /**
   * a mob a server runs (multiplayer): the session sets where it is and its data, and it is ticked as a client sees it
   * (remoteTick), with no mind of its own; its shared flags (Entity.DATA_SHARED_FLAGS_ID) and the head's turn on its way
   * (LivingEntity.lerpHeadTo)
   */
  remote = false; remoteId = 0; remoteFlags = 0; lerpHeadSteps = 0; lerpYHeadRot = 0;
  goals = new GoalSelector(); targets = new GoalSelector(); lookCtl: LookControl; bodyCtl: BodyRotationControl; jumpNext = false;
  private ownNav!: GroundNavigation; private ownMoveCtl!: MoveControl;
  /** Mob.getNavigation and getMoveControl: a mob that steers what it rides (a zombie on its horse) uses the mount's */
  get nav(): GroundNavigation { const v = this.controlledVehicle; return v ? v.ownNav : this.ownNav; }
  set nav(n: GroundNavigation) { this.ownNav = n; }
  get moveCtl(): MoveControl { const v = this.controlledVehicle; return v ? v.ownMoveCtl : this.ownMoveCtl; }
  set moveCtl(c: MoveControl) { this.ownMoveCtl = c; }
  /** Mob.getControllingPassenger: the first mob riding it steers it, unless it is one that cannot (slimes and their kin) */
  get controller(): Mob | null { const r = this.riders[0]; return r && !r.def.tags?.has('non_controlling_rider') ? r : null; }
  /** Entity.getControlledVehicle: the mob it rides and steers */
  get controlledVehicle(): Mob | null { const v = this.vehicle; return v instanceof Mob && v.controller === this ? v : null; }
  /** Entity.getRootVehicle */
  get rootVehicle(): Mob { let m: Mob = this; while (m.vehicle instanceof Mob) m = m.vehicle; return m; }
  /** the body armour that keeps the sun off a kind whose sunSlot is the body; it takes the wear. False when there is none */
  protected sunShield(_wear: number): boolean { return false; }
  /** Mob.chargeSpeedModifier: how much faster a rider's charge carries it (a zombie horse's 1.4) */
  get chargeSpeed(): number { return this.def.chargeSpeed ?? 1; }
  /** Entity.lastKnownSpeed (computeSpeed): how far it moved in the last tick */
  knownSpeed = [0, 0, 0];
  /** LivingEntity.recentKineticEnemies: what its spear struck lately, and when */
  private stabbed = new Map<Target, number>();
  malus = (t: number) => this.malusOverride.get(t) ?? PT_MALUS[t];
  malusOverride = new Map<number, number>();
  /** the status effects on the mob, and its absorption hearts */
  absorption = 0;
  effects: EffectHolder;
  /** EntityTypeTags.UNDEAD: healing hurts, harming heals */
  get undead(): boolean { return !!this.def.tags?.has('undead'); }
  /** LivingEntity.canBeAffected (26.4): an entity type tag of immunity for each of these effects */
  canBeAffected(id: string): boolean {
    const t = this.def.tags, tag = IMMUNITY_TAGS[id];
    return !(tag && t?.has(tag));
  }
  /** free per species state (chicken wings, sheep wool...) */
  data: Record<string, any> = {};
  private moveDist = 0; private nextStep = 1; protected flyDist = 0; protected stuck: number[] | null = null;

  constructor(public world: MobWorld, public def: MobDef) {
    this.health = def.maxHealth;
    const self = this;
    this.effects = new EffectHolder({
      get health() { return self.health; }, set health(v: number) { self.health = v; }, get maxHealth() { return self.maxHealth; }, get undead() { return self.undead; },
      canBeAffected: (id) => this.canBeAffected(id),
      hurt: (type, amount, src) => { this.hurt(type, amount, src ?? null); }, heal: (n) => { if (this.alive) this.health = Math.min(this.health + n, this.maxHealth); },
      get absorption() { return self.absorption; }, set absorption(v: number) { self.absorption = Math.max(0, v); },
      particle: (id, color, ambient) => { const own = EFFECT_PARTICLES[id]; this.world.particle(own ?? 'entity_effect', this.x + (Math.random() * 2 - 1) * this.width * 0.5, this.y + Math.random() * this.height, this.z + (Math.random() * 2 - 1) * this.width * 0.5, 1, 1, 1, own ? undefined : [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, ambient ? 0.15 : 1]); },
      // MobEffect.onEffectAdded: the sound some effects come with (at the mob's own volume and pitch: 1)
      added: (id) => { const s = EFFECT_ADDED_SOUNDS[id]; if (s) this.playSound(s, 1, 1); },
      freeze: (n) => this.freezeForTicks(n),
    });
    this.nav = new GroundNavigation(this); this.moveCtl = new MoveControl(this); this.lookCtl = new LookControl(this); this.bodyCtl = new BodyRotationControl(this);
    def.goals(this);
  }
  // ---------------- shape
  get baby(): boolean { return this.age < 0; }
  /** LivingEntity.getScale: the scale attribute (its box, eyes, model and shadow grow with it) */
  get scale(): number { return this.attrCache || this.data.attrs !== undefined ? Math.fround(this.attr('scale', 1)) : 1; }
  get width(): number { return (this.baby ? this.def.babyWidth : this.def.width) * this.scale; }
  get height(): number { return (this.baby ? this.def.babyHeight : this.def.height) * this.scale; }
  get eyeHeight(): number { return (this.baby ? this.def.babyEye : this.def.eye) * this.scale; }
  get eyeY(): number { return this.y + this.eyeHeight; }
  get alive(): boolean { return !this.removed && this.health > 0; }
  /** Entity.noPhysics: no collisions, and nothing pushes it or is pushed by it (the ender dragon) */
  get noPhysics(): boolean { return false; }
  /** EntityRenderer.shadowRadius (halved for the young) */
  get shadowRadius(): number { return this.invisible ? 0 : (this.def.shadow ?? 0) * (this.baby ? 0.5 : 1); }
  /** Entity.isInvisible: under the invisibility effect (LivingEntity.updateInvisibilityStatus) */
  get invisible(): boolean { return this.remote ? (this.remoteFlags & 32) !== 0 : this.effects.has('invisibility'); }
  /** LivingEntity.isPickable: what the crosshair and projectiles can hit */
  pickable(): boolean { return true; }
  /** Mob.isNoAi: a mob summoned without a mind neither thinks nor moves (Mob.isEffectiveAi) */
  get noAi(): boolean { return !!this.data.noAi; }
  /**
   * The mob's own part of its attributes (AttributeMap): base values set apart from its kind's and the modifiers added, by
   * /attribute or with its data (kept in its data as they change: saveAttrs)
   */
  private attrCache: Attrs | null = null;
  get attrs(): Attrs { return (this.attrCache ??= attrsOf(this.data.attrs)); }
  saveAttrs() { const a = this.attrs; if (a.empty) delete this.data.attrs; else this.data.attrs = a.save(); }
  /** LivingEntity.getAttributeValue: the base (its own, or the one given) with the modifiers given and its own, in range */
  attr(id: string, base: number, mods: Mod[] = []): number {
    if (!this.attrCache && this.data.attrs === undefined) return mods.length ? sanitize(id, attributeValue(base, mods)) : base;
    const a = this.attrs, own = a.modsOf(id);
    return sanitize(id, attributeValue(a.base.get(id) ?? base, own.length ? [...mods, ...own] : mods));
  }
  /** the max health attribute (a spawn bonus multiplies it: data.healthMul) */
  get maxHealth(): number { const m = this.data.healthMul ?? 1; return this.attr('max_health', this.kindHealth, m !== 1 ? [{ amount: m - 1, operation: 'add_multiplied_total' }] : []); }
  /**
   * The base values of its attributes as the game sets them for this mob (AttributeInstance.setBaseValue): its kind's, or
   * its own (a slime's by its size, a horse's at random, a tame wolf's); a base set by /attribute takes their place
   */
  get kindHealth(): number { return this.def.maxHealth; }
  get kindSpeed(): number { return this.def.speed; }
  get kindDamage(): number { return this.def.attackDamage ?? 2; }
  get kindArmor(): number { return this.def.armor ?? 0; }
  /** a base value of its own set by /attribute or with its data */
  ownBase(id: string): number | undefined { return this.attrCache || this.data.attrs !== undefined ? this.attrs.base.get(id) : undefined; }
  /** whether it has any part of its own in its attributes */
  get hasOwnAttrs(): boolean { return this.attrCache ? !this.attrCache.empty : this.data.attrs !== undefined; }
  /** AttributeInstance.getBaseValue as /attribute and its data show it (undefined: its kind has no such attribute) */
  attrBase(id: string): number | undefined {
    if (kindBase(this.def.type, id) === undefined && knowsAttributes()) return undefined;
    const own = this.ownBase(id); if (own !== undefined) return own;
    switch (id) {
      case 'max_health': return this.kindHealth;
      case 'movement_speed': return this.def.speedApart ? kindBase(this.def.type, id) : this.kindSpeed;
      case 'attack_damage': return this.kindDamage;
      case 'armor': return this.kindArmor;
      case 'follow_range': return this.def.followRange ?? kindBase(this.def.type, id) ?? 16;
      case 'knockback_resistance': return this.def.knockbackResistance ?? kindBase(this.def.type, id) ?? 0;
      case 'step_height': return this.def.stepHeight ?? kindBase(this.def.type, id) ?? 0.6;
    }
    return kindBase(this.def.type, id);
  }
  /** AttributeInstance.getValue as the game works it out for this mob: its base with every modifier it has */
  attrValue(id: string): number {
    switch (id) {
      case 'max_health': return this.maxHealth;
      case 'movement_speed': return this.def.speedApart ? this.attr(id, kindBase(this.def.type, id) ?? 0.7) * this.effects.speedFactor() * (this.sprinting ? 1.3 : 1) : this.speedAttr;
      case 'follow_range': return this.followRange;
      case 'knockback_resistance': return this.kbResist();
      case 'step_height': return this.maxUpStep();
      case 'attack_damage': return this.attackDamageAttr();
      case 'armor': return this.armorPoints();
      case 'armor_toughness': return this.armorToughness();
      // (Waypoint.addHideAttribute: a carved pumpkin or a head on it hides it from the locator bar)
      case 'waypoint_transmit_range': return this.wornAttribute(id, this.attrBase(id) ?? 0);
    }
    return this.attr(id, this.attrBase(id) ?? attributeInfo(id)?.default ?? 0);
  }
  /** Mob.xpReward */
  get xpReward(): number | undefined { return this.data.jockey ? 10 : this.def.xp; }
  box(x = this.x, y = this.y, z = this.z): Box { const w = this.width / 2; return [x - w, y, z - w, x + w, y + this.height, z + w]; }
  maxUpStep(): number { return this.attr('step_height', this.def.stepHeight ?? 0.6); }
  /** Mob.getMaxFallDistance: while chasing it accepts falls that leave it a third of its health (four less a step below Hard) */
  maxFallDistance(): number { return !this.target ? 3 : this.def.chaseFall ? this.def.chaseFall(this) : Math.floor(Math.max(this.health - this.def.maxHealth * 0.33 - (3 - this.world.difficultyId()) * 4, 0) + 3); }
  /** (a zombie may have a bonus on top: Zombie.handleAttributes) */
  get followRange(): number { const m = this.data.followMul ?? 1; return this.attr('follow_range', this.def.followRange ?? 16, m !== 1 ? [{ amount: m - 1, operation: 'add_multiplied_total' }] : []); }
  /** the movement speed attribute: its base, what its state adds (speedMods), the effects and sprinting */
  get speedAttr(): number {
    const v = this.attr('movement_speed', this.kindSpeed, this.speedMods()) * this.effects.speedFactor();
    return this.sprinting ? v * 1.3 : v;
  }
  /** the movement speed modifiers its state gives it (a baby zombie's half again on its base) */
  speedMods(): Mod[] { return this.baby && this.def.babySpeed ? [{ amount: this.def.babySpeed - 1, operation: 'add_multiplied_base' }] : []; }
  /** the FLYING_SPEED attribute */
  get flyingSpeedAttr(): number { return this.def.flyingSpeed ?? f(0.4); }
  /** LivingEntity.setSprinting: thirty percent faster (SPEED_MODIFIER_SPRINTING) */
  sprinting = false;
  /** LivingEntity.lastHurtByPlayerMemoryTime: a player hurt it within the last hundred ticks (with a weapon, an arrow or TNT) */
  get killedByPlayer(): boolean { return this.hurtByPlayerStamp >= 0 && this.tickCount - this.hurtByPlayerStamp < 100; }
  /** who dealt the last blow (the loot table's "attacker"): nobody when fire or a fall finished the mob */
  killer: Target | null = null;
  /** Leashable.LeashData: what holds this mob's lead, and the spin the rope gives it */
  leash: import('./leash').Holder | null = null; leashMom = { v: 0 };
  /** Level.getLightLevelDependentMagicValue at the eyes: 0 in the dark, above 0.5 in daylight */
  lightMagic(): number {
    if (this.def.bright) return 1;
    const w = this.world, l = w.getLight(Math.floor(this.x), Math.floor(this.eyeY), Math.floor(this.z)), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - w.skyDarken()), v = raw / 15;
    return v / (4 - 3 * v);
  }
  /** Mob.isWithinMeleeAttackRange: the box grown sideways by the default reach touches the target's hit box */
  inMeleeRange(t: Target): boolean {
    // AttackRange: a weapon's own reach for a mob (a spear's, scaled by its mob factor), with the least of it too close
    const ar = this.hand ? (this.world.itemData.get(this.hand, 'attack_range') as { min_reach?: number; max_reach?: number; mob_factor?: number } | undefined) : undefined;
    const max = ar ? (ar.max_reach ?? 3) * (ar.mob_factor ?? 1) : Math.sqrt(2.04) - 0.6, min = ar ? (ar.min_reach ?? 0) * (ar.mob_factor ?? 1) : 0;
    // Mob.getAttackBoundingBox: a rider reaches from around what it rides as well
    const b = this.box(), v = this.vehicle instanceof Mob ? this.vehicle.box() : null, w = t.width / 2;
    const x0 = v ? Math.min(b[0], v[0]) : b[0], z0 = v ? Math.min(b[2], v[2]) : b[2], x1 = v ? Math.max(b[3], v[3]) : b[3], z1 = v ? Math.max(b[5], v[5]) : b[5];
    const touch = (r: number) => x0 - r < t.x + w && x1 + r > t.x - w && b[1] < t.y + t.height && b[4] > t.y && z0 - r < t.z + w && z1 + r > t.z - w;
    return touch(max) && (min <= 0 || !touch(min));
  }
  /** the damage of its blows: the attack damage attribute and what sharpness on its weapon adds */
  attackDamage(): number {
    // (EnchantmentHelper.modifyDamage: sharpness on what it holds adds half a point a level and half a point more)
    const sh = (this.data.handEnch as Record<string, number> | undefined)?.sharpness ?? 0;
    return this.attackDamageAttr() + (sh > 0 ? 0.5 * sh + 0.5 : 0);
  }
  /** the attack damage attribute: its base with what the weapon in the hand and the effects add */
  attackDamageAttr(): number { return this.attr('attack_damage', this.kindDamage, this.world.itemData.modifiers(this.hand, 'attack_damage', 'mainhand')) + this.effects.attackBonus(); }
  /** Mob.doHurtTarget */
  attackTarget(t: Target): boolean {
    this.swingTime = 0;
    const src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z }, dmg = this.attackDamage();
    if (!(t.isPlayer ? this.world.hurtPlayer('mob', dmg, src) : (t as Mob).hurt('mob', dmg, src))) return false;
    // (fire aspect on its weapon: four seconds alight a level)
    const fa = (this.data.handEnch as Record<string, number> | undefined)?.fire_aspect ?? 0;
    if (fa > 0) { if (t.isPlayer) this.world.ignitePlayer(4 * fa); else (t as Mob).fireTicks = Math.max((t as Mob).fireTicks, 80 * fa); }
    this.def.onHit?.(this, t); return true;
  }
  /** LivingEntity.startUsingItem / stopUsingItem for the item in the hand (a bow being drawn) */
  startUsing() { if (this.useTicks < 0) this.useTicks = 0; }
  stopUsing() { this.useTicks = -1; }
  /** Mob.lookAt: body and head turn towards a target at once, by at most so many degrees */
  lookAt(t: Target, yMax: number, xMax: number) {
    const xd = t.x - this.x, zd = t.z - this.z, yd = t.eyeY - this.eyeY, sd = Math.sqrt(xd * xd + zd * zd);
    const turn = (a: number, b: number, max: number) => a + Math.min(Math.max(wrapDegrees(b - a), -max), max);
    this.xRot = turn(this.xRot, f(-(Math.atan2(yd, sd) * 180) / Math.PI), xMax); this.yRot = turn(this.yRot, f((Math.atan2(zd, xd) * 180) / Math.PI) - 90, yMax);
  }
  maxHeadXRot(): number { return 40; }
  maxHeadYRot(): number { return 75; }
  headRotSpeed(): number { return 10; }
  setPos(x: number, y: number, z: number) { this.x = this.ox = x; this.y = this.oy = y; this.z = this.oz = z; }
  setRot(yRot: number) { this.yRot = this.yRotO = this.yBodyRot = this.yBodyRotO = this.yHeadRot = this.yHeadRotO = yRot; }
  distSq(x: number, y: number, z: number): number { const dx = this.x - x, dy = this.y - y, dz = this.z - z; return dx * dx + dy * dy + dz * dz; }
  /** Mob.setSpeed: the wanted speed is also the forward input */
  setSpeed(s: number) { this.speed = s; this.zza = s; }
  /** Entity.getSwimSound (a kind's own, which may change with its age) */
  swimSoundName(): string { return this.def.swimSound ?? (MONSTERS.has(this.def.type) ? 'entity.hostile.swim' : 'entity.generic.swim'); }
  /** LivingEntity.canBreatheUnderwater of a kind (beyond the tag) */
  breathesUnderwater(): boolean { return !!this.def.noDrown; }
  /** Leashable.leashElasticDistance and leashSnapDistance (6 and 12 blocks); PathfinderMob.shouldStayCloseToLeashHolder */
  leashElastic(): number { return 6; }
  leashSnap(): number { return 12; }
  staysNearLeashHolder(): boolean { return true; }
  /** Leashable.onElasticLeashPull of a kind (beyond the fall counting again from here) */
  elasticPulled() {}
  /** Mob.stopInPlace: no path, no input, no motion, no swing on its lead */
  stopInPlace() { this.nav.stop(); this.xxa = 0; this.yya = 0; this.setSpeed(0); this.vx = this.vy = this.vz = 0; this.leashMom.v = 0; }
  isPanicking(): boolean { return this.data.panic === true; }
  /** Sensing.hasLineOfSight: eyes to eyes through collision shapes */
  /** Level.noCollision for a box of this mob (blocks only) */
  noCollisionAt(b: number[]): boolean { return noCollision(this.world, this.world.blocks, this.world.info, b); }
  /**
   * LivingEntity.randomTeleport (inside the world border): down from the spot to the first block of entities_can_teleport_to,
   * the height going down with it (the fraction kept), then checkPositionAndTeleport: the block landed on and every block
   * the box would be in not of `avoid` (a block tag), room for the box with no liquid in it, and canRandomlyTeleportTo.
   * `particles`: entity event 46, the portal particles between the two places. True when it went.
   */
  randomTeleport(x: number, y: number, z: number, particles: boolean, avoid: string | null): boolean {
    [x, z] = clampToBorder(x, z);
    const w = this.world, info = w.info, bx = Math.floor(x), bz = Math.floor(z);
    if (!w.isLoaded(bx, bz)) return false;
    let by = Math.floor(y), landing = -1;
    while (by > w.minY) { by--; const s = w.getState(bx, by, bz); if (w.blockTag(s, 'entities_can_teleport_to')) { landing = s; break; } y--; }
    if (landing < 0 || (avoid && w.blockTag(landing, avoid))) return false;
    const b = this.box(x, y, z);
    if (!this.noCollisionAt(b)) return false;
    for (let xx = Math.floor(b[0]); xx <= Math.floor(b[3] - 1.0e-7); xx++) for (let yy = Math.floor(b[1]); yy <= Math.floor(b[4] - 1.0e-7); yy++) for (let zz = Math.floor(b[2]); zz <= Math.floor(b[5] - 1.0e-7); zz++) {
      const s = w.getState(xx, yy, zz);
      if (info.fluid[s] & 3 || (avoid && w.blockTag(s, avoid))) return false;
    }
    if (!this.canRandomlyTeleportTo(x, y, z)) return false;
    const ox = this.x, oy = this.y, oz = this.z;
    this.setPos(x, y, z); this.vx = this.vy = this.vz = 0; this.nav.stop();
    if (particles) for (let i = 0; i < 128; i++) {
      const t = i / 127; w.particle('portal', ox + (x - ox) * t + (this.rnd.double() - 0.5) * this.width * 2, oy + (y - oy) * t + this.rnd.double() * this.height, oz + (z - oz) * t + (this.rnd.double() - 0.5) * this.width * 2, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2);
    }
    return true;
  }
  /** LivingEntity.canRandomlyTeleportTo (an enderman will not land over water) */
  canRandomlyTeleportTo(_x: number, _y: number, _z: number): boolean { return true; }
  canSee(x: number, y: number, z: number): boolean { return clearLine(this.world, this.world.info, this.x, this.eyeY, this.z, x, y, z); }
  /** PathfinderMob.getWalkTargetValue of Animal: grass is best, otherwise brighter is better */
  walkTargetValue(x: number, y: number, z: number): number {
    const w = this.world;
    const l = w.getLight(x, y, z), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - w.skyDarken()), v = raw / 15, cost = v / (4 - 3 * v) - 0.5;
    // Monster.getWalkTargetValue: the darker the better
    if (this.def.monster) return -cost;
    // PathfinderMob.getWalkTargetValue: water animals have no preference
    if (this.def.waterAnimal) return 0;
    return w.blocks.name(w.getState(x, y - 1, z)) === (this.def.homeBlock ?? 'grass_block') ? 10 : cost;
  }
  /** LivingEntity.getSoundVolume (a kind may change it with its age) */
  soundVolume(): number { return this.def.soundVolume ?? 1; }
  playSound(name: string | undefined, volume = this.soundVolume(), pitch = this.voicePitch()) { if (!this.data.silent) this.world.sound(name, this.x, this.y, this.z, volume, pitch); }
  /** Mob.playAmbientSound */
  protected playAmbientSound() { this.playSound(this.soundOf('ambient')); }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined { return this.def.sound ? this.def.sound(this, kind) : this.def.sounds[kind]; }
  voicePitch(): number { return (this.rnd.float() - this.rnd.float()) * 0.2 + (this.baby ? 1.5 : 1.0); }

  // ---------------- fluids (Entity.updateFluidInteraction, and with `eyes` updateFluidOnEyes)
  /** Entity.firstTick and wasTouchingWater: no splash on the tick it comes into the world */
  firstTick = true; protected wasTouchingWater = false;
  /**
   * Entity.updateFluidInteraction (EntityFluidInteraction.update, 26.4): how high each fluid reaches above its feet, whether
   * its eyes are in water (the camera's height of the fluid), and the currents of all fluids pushing together: a mob feels
   * each current's direction (normalised) at the fluid's flow scale (water 0.014, lava 0.0023333333 or 0.007 where it is fast)
   */
  protected updateFluids(eyes = true) {
    const w = this.world, info = w.info, b = this.box(), q0 = [b[0] + 0.001, b[1] + 0.001, b[2] + 0.001, b[3] - 0.001, b[4] - 0.001, b[5] - 0.001];
    // Entity.getFluidInteractionBox: a passenger feels what its vehicle lets through (in a boat only the water over its top)
    const q = this.vehicle && w.fluidBox ? w.fluidBox(this.vehicle, q0) : q0;
    const wasWater = this.inWater;
    if (!q) { this.waterHeight = 0; this.lavaHeight = 0; this.inWater = false; this.inLava = false; if (eyes) this.eyeInWater = false; this.wasTouchingWater = false; return; }
    const x0 = Math.floor(q[0]), y0 = Math.floor(q[1]), z0 = Math.floor(q[2]), x1 = Math.ceil(q[3]) - 1, y1 = Math.ceil(q[4]) - 1, z1 = Math.ceil(q[5]) - 1;
    const h = [0, 0, 0], fx = [0, 0, 0], fy = [0, 0, 0], fz = [0, 0, 0], cnt = [0, 0, 0], ch = [0, 0, 0];
    let eyeW = false, surface = Math.floor(this.y) + 1;
    const push = !this.def.waterAnimal && !this.def.notPushedByFluid;
    const eyeYv = this.eyeY, ex = Math.floor(this.x), ez = Math.floor(this.z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const st = w.getState(x, y, z), kind = info.fluid[st] & 3; if (!kind) continue;
      const hh = w.fluids.fluidHeightAt(x, y, z, kind), top = y + hh;
      if (top < q[1]) continue;
      if (kind === 1 && x === ex && z === ez && eyeYv >= y && eyeYv <= y + ((info.fluid[st] & 4) && (info.sturdy[w.getState(x, y + 1, z)] & 1) ? 1 : hh)) eyeW = true;
      // (the tracker's position: the last block of water it reaches, whose surface a splash comes up at)
      if (kind === 1) surface = top;
      h[kind] = Math.max(top - b[1], h[kind]);
      if (push) { const fl = w.fluids.flow(x, y, z, kind); ch[kind] = Math.max(h[kind], ch[kind]); const sc = ch[kind] < 0.4 ? ch[kind] : 1; fx[kind] += fl[0] * sc; fy[kind] += fl[1] * sc; fz[kind] += fl[2] * sc; cnt[kind]++; }
    }
    this.waterHeight = h[1]; this.lavaHeight = h[2]; this.inWater = h[1] > 0; this.inLava = h[2] > 0; if (eyes) this.eyeInWater = eyeW;
    if (this.inWater) { this.fireTicks = 0; if (!wasWater && !this.firstTick) this.waterSplash(surface); }
    this.wasTouchingWater = this.inWater;
    if (!push) return;
    let ix = 0, iy = 0, iz = 0;
    for (let k = 1; k <= 2; k++) {
      const l2 = fx[k] * fx[k] + fy[k] * fy[k] + fz[k] * fz[k];
      if (!cnt[k] || l2 < f(1.0e-5)) continue;
      const l = Math.sqrt(l2), sc = k === 1 ? 0.014 : w.fastLava?.() ? 0.007 : f(0.0023333333);
      ix += (fx[k] / l) * sc; iy += (fy[k] / l) * sc; iz += (fz[k] / l) * sc;
    }
    const il = Math.sqrt(ix * ix + iy * iy + iz * iz);
    if ((this.vx + ix) * (this.vx + ix) + (this.vz + iz) * (this.vz + iz) < 9.0e-6 && il > f(1.0e-5) && il < f(0.0045)) { ix = (ix / il) * f(0.0045); iy = (iy / il) * f(0.0045); iz = (iz / il) * f(0.0045); }
    this.vx += ix; this.vy += iy; this.vz += iz;
  }
  protected blockDataAt(x: number, y: number, z: number) { const w = this.world; return w.info.blockData.get(w.blocks.name(w.getState(x, y, z)))!; }
  /** HoneyBlock.entityInside: against the side of honey a fall slows to a slide, which ends it; now and then a sound and drips */
  protected honeySlide(x: number, y: number, z: number) {
    if (this.onGround || this.y > y + 0.9375 - 1.0e-7) return;
    const old = this.vy / f(0.98) + 0.08; if (old >= -0.08) return;
    const reach = 0.4375 + f(this.width / 2);
    if (!(Math.abs(x + 0.5 - this.x) + 1.0e-7 > reach || Math.abs(z + 0.5 - this.z) + 1.0e-7 > reach)) return;
    if (old < -0.13) { const h = -0.05 / old; this.vx *= h; this.vz *= h; }
    this.vy = (-0.05 - 0.08) * f(0.98);
    this.fallDistance = 0;
    const w = this.world;
    if (this.rnd.int(5) === 0) this.playSound('block.honey_block.slide', 1, 1);
    if (this.rnd.int(5) === 0) { const honey = w.blocks.id('honey_block'); for (let i = 0; i < 5; i++) w.blockDust?.(honey, this.x, this.y, this.z, Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); }
  }
  /**
   * Entity.doWaterSplashEffect: the sound of going into water (the high-speed splash from a quarter volume on), bubbles and
   * drops around, and GameEvent.SPLASH. With a rider that steers it the speed is the rider's own, which is none.
   */
  protected waterSplash(surface = Math.floor(this.y) + 1) {
    const w = this.world, steered = this.riders.length > 0 || (this as { ridden?: boolean }).ridden === true;
    const vx = steered ? 0 : this.vx, vy = steered ? 0 : this.vy, vz = steered ? 0 : this.vz, F2 = f(0.2);
    const sp = Math.min(1, f(f(Math.sqrt(vx * vx * F2 + vy * vy + vz * vz * F2)) * (steered ? f(0.9) : F2)));
    if (sp > 0) this.playSound(sp < 0.25 ? this.def.splashSound ?? (MONSTERS.has(this.def.type) ? 'entity.hostile.splash' : 'entity.generic.splash') : 'entity.generic.splash', sp, 1 + (this.rnd.float() - this.rnd.float()) * 0.4);
    // (26.4: at the surface of the water it went into)
    const yt = f(surface), wd = this.width, n = f(1 + f(f(wd) * 20));
    for (let i = 0; i < n; i++) w.particle('bubble', this.x + (Math.random() * 2 - 1) * wd, yt, this.z + (Math.random() * 2 - 1) * wd, vx, vy - Math.random() * F2, vz);
    for (let i = 0; i < n; i++) w.particle('splash', this.x + (Math.random() * 2 - 1) * wd, yt, this.z + (Math.random() * 2 - 1) * wd, vx, vy, vz);
    this.gameEvent('splash');
  }

  /** the minecart or boat this mob sits in (Entity.getVehicle), and how far its feet hang below the seat */
  vehicle: unknown | null = null;
  /** Entity.boardingCooldown: just out of a boat, three seconds before it is pushed into one again */
  boardingCooldown = 0;
  get ridingOffset(): number { return (this.def.ridingOffset ?? 0) * (this.baby ? this.def.babyHeight / this.def.height : 1); }
  /** Entity.isVehicle: something rides it (it is not pushed then) */
  get isVehicle(): boolean { return this.riders.length > 0; }
  /** the mobs that ride it (Entity.passengers: a raider on a ravager) */
  riders: Mob[] = [];
  pistonDeltas?: number[]; pistonTime?: number;
  /** Entity.move(MoverType.PISTON) */
  pistonMove(axis: number, amount: number, gameTime: number) {
    amount = limitPistonMovement(this, axis, amount, gameTime); if (amount === 0) return;
    const mv = [0, 0, 0]; mv[axis] = amount;
    const fx = this.x, fy = this.y, fz = this.z;
    this.move(mv[0], mv[1], mv[2]);
    // PistonMovingBlockEntity.moveEntityByPiston: applyEffectsFromBlocks(previousPos, position) at once, and the push is
    // taken out of the tick's moves (removeLatestMovementRecording)
    if (this.moves.length >= 9 && this.moves[this.moves.length - 6] === this.x && this.moves[this.moves.length - 5] === this.y && this.moves[this.moves.length - 4] === this.z) this.moves.length -= 9;
    this.applyFall([fx, fy, fz, this.x, this.y, this.z, NaN, NaN, NaN]);
  }
  setVel(axis: number, v: number) { if (axis === 0) this.vx = v; else if (axis === 1) this.vy = v; else this.vz = v; }
  // ---------------- movement (Entity.move)
  move(dx: number, dy: number, dz: number) {
    const w = this.world;
    if (this.stuck) { dx *= this.stuck[0]; dy *= this.stuck[1]; dz *= this.stuck[2]; this.stuck = null; this.vx = this.vy = this.vz = 0; }
    if (snowCtx.id === -1) snowCtx.id = w.blocks.has('powder_snow') ? w.blocks.id('powder_snow') : -2;
    snowCtx.on = true; snowCtx.fall = this.fallDistance; snowCtx.walk = !!this.def.tags?.has('powder_snow_walkable_mobs'); snowCtx.y = this.y;
    const was = moverCtx.mob, wasY = moverCtx.y; moverCtx.mob = this; moverCtx.y = this.y;
    let m: [number, number, number];
    try { m = collide(w, w.blocks, w.info, this.box(), dx, dy, dz, this.onGround, this.maxUpStep(), this.standsOnLava() ? this.y : NaN); } finally { moverCtx.mob = was; moverCtx.y = wasY; }
    const len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    snowCtx.on = false;
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { recordMove(this.moves, this.x, this.y, this.z, this.x + m[0], this.y + m[1], this.z + m[2], dx, dy, dz); this.x += m[0]; this.y += m[1]; this.z += m[2]; }
    const xc = Math.abs(dx - m[0]) >= 1.0e-5, zc = Math.abs(dz - m[2]) >= 1.0e-5;
    this.horizontalCollision = xc || zc; this.verticalCollision = dy !== m[1];
    this.onGround = this.verticalCollision && dy < 0;
    // (26.4: the fall is counted with the effects of the blocks after the mob has travelled: applyFall)
    // Entity.restituteMovementAfterCollisions: what runs into a wall stops, or bounces back by its own bounciness (a sulfur
    // cube's); a slime block, a bed or a shelf mushroom throws a fall back up by its restitution (not off honey, not a fall
    // slower than a tick's gravity), allowing for the rest of the tick; a bouncy mob bounces off a ceiling too
    const ownRest = this.bounciness();
    if (xc) this.vx = -this.vx * ownRest; if (zc) this.vz = -this.vz * ownRest;
    let bounced = ownRest > 0 && (xc || zc);
    const effect = w.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)), effectName = w.blocks.name(effect);
    if (this.verticalCollision) {
      const G = this.noGravity ? 0 : 0.08, grav = this.vy <= 0 && this.effects.has('slow_falling') ? Math.min(G, 0.01) : G;
      let rest = ownRest;
      if (this.onGround) rest = -this.vy > grav && !w.blockTag(effect, 'suppresses_bounce') ? Math.max(ownRest, w.info.bounceRestitution(effectName)) : 0;
      if (rest > 0 && this.vy !== 0) { const part = m[1] / this.vy; this.vy = (part * grav - this.vy) * (1 + part * (this.airDrag() - 1)) * rest; bounced = true; }
      else this.vy = 0;
    }
    if (bounced) {
      // ShelfMushroomBlock.bounceOn, at the block under it; GameEvent.BOUNCE
      if (effectName === 'shelf_mushroom') w.sound('block.shelf_mushroom.bounce', Math.floor(this.x) + 0.5, Math.floor(this.y - 0.500001) + 0.5, Math.floor(this.z) + 0.5, 1, 1);
      this.gameEvent('bounce');
    }
    // step sounds (Entity.applyMovementEmissionAndPlaySound): a step on something, a wing beat over nothing
    this.moveDist += Math.hypot(m[0], m[2]) * 0.6; this.flyDist += Math.hypot(m[0], m[1], m[2]) * 0.6;
    const on = w.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z));
    if (w.info.flags[on] & F.AIR) this.processFlapping();
    else if (this.moveDist > this.nextStep) {
      this.nextStep = this.nextStepAt(this.moveDist);
      // Entity.waterSwimSound: swimming makes a sound of its own; steps and strokes are game events (GameEvent.STEP and SWIM,
      // the step with the block it stands on: wool and carpets dampen it)
      if (!this.onGround && this.inWater && on !== 0) { if (!this.def.quiet) this.playSound(this.swimSoundName(), Math.min(1, Math.sqrt(this.vx * this.vx * 0.2 + this.vy * this.vy + this.vz * this.vz * 0.2) * 0.35), 1 + (this.rnd.float() - this.rnd.float()) * 0.4); w.gameEvent?.('swim', this.x, this.y, this.z, this); }
      else if (this.onGround && !this.inWater && on !== 0) { if (!this.def.quiet) this.playStepSound(on); w.gameEvent?.('step', this.x, this.y, this.z, this, w.getState(Math.floor(this.x), Math.floor(this.y - 1.0e-5), Math.floor(this.z))); }
    }
    // blocks the mob is inside of (cobwebs, berry bushes, fire); then rain puts a fire out, and a fire or a freeze that ended
    // is heard (Entity.applyEffectsFromBlocks)
    const wasOnFire = this.fireTicks > 0, wasFreezing = this.ticksFrozen > 0;
    this.extinguishCooldown--;
    this.insideBlocks();
    if (this.fireTicks > 0 && this.world.inRain(this.x, this.y, this.z, this.y + this.height)) this.fireTicks = 0;
    if ((wasOnFire && this.fireTicks <= 0) || (wasFreezing && this.ticksFrozen <= 0)) this.extinguishedSound();
    // LivingEntity.aiStep, freezing: out of the snow (and without the freezing effect) it thaws; frozen through it is hurt
    // every two seconds, half as much again with the effect (DamageSources.freeze: five times as much for the mobs of the
    // nether's heat, LivingEntity.getDamageAfterArmorAbsorb... in hurt)
    if (!this.canFreeze() || (!this.inPowderSnow && !this.effects.has('freezing'))) this.ticksFrozen = Math.max(0, this.ticksFrozen - 2);
    if (this.tickCount % 40 === 0 && this.ticksFrozen >= 140 && this.canFreeze() && this.alive) this.hurt('freeze', this.effects.has('freezing') ? 1.5 : 1);
    const here = this.blockDataAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).speed, sf = here === 1 ? this.blockDataAt(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z)).speed : here;
    this.vx *= sf; this.vz *= sf;
  }
  /** Entity.processFlappingMovement: a wing beat of a mob that flaps, with GameEvent.FLAP */
  protected processFlapping() { if (this.def.flaps?.(this)) this.gameEvent('flap'); }
  /** Chicken and Parrot.isFlapping and onFlap: a beat every so far of flight, sooner the faster the wings go */
  flapByDistance(flapSpeed: number): boolean {
    const next = this.data.nextFlap ?? 1;
    if (!(this.flyDist > next)) return false;
    this.data.nextFlap = f(this.flyDist + flapSpeed / 2);
    return true;
  }
  /** Entity.nextStep: the distance walked at which the next step sounds */
  protected nextStepAt(dist: number): number { return Math.trunc(dist) + 1; }
  /** Entity.canStandOnFluid: lava for a strider */
  standsOnLava(): boolean { return false; }
  /** Entity.playStepSound: the mob's own step sound, else the step sound of the block (creepers) */
  protected playStepSound(on: number) {
    const w = this.world;
    const step = this.def.stepSound?.(this) ?? this.def.sounds.step;
    if (step) this.playSound(step, 0.15, 1);
    else { const t = w.info.soundTypes[w.info.blockData.get(w.blocks.name(on))?.sound ?? 0]; if (t) this.playSound(t[3], t[0] * 0.15, t[1]); }
  }
  /** Entity.ticksFrozen, isInPowderSnow and wasInPowderSnow (last tick's) */
  ticksFrozen = 0; inPowderSnow = false; wasInPowderSnow = false;
  /** Entity.extinguishSoundCooldown (26.4): the hiss of a fire put out is heard at most once a second */
  private extinguishCooldown = 0;
  /** Mob.overrideLookControl (26.4): a command turned it this tick, and its look control leaves it so */
  lookOff = false;
  disableLookControlThisTick() { this.lookOff = true; }
  /** Entity.playEntityOnFireExtinguishedSound (26.4): not again within a second, and not from a silent one */
  extinguishedSound() {
    if (this.extinguishCooldown > 0) return;
    this.extinguishCooldown = 20;
    this.playSound('entity.generic.extinguish_fire', 0.7, 1.6 + (this.rnd.float() - this.rnd.float()) * 0.4);
  }
  /**
   * LivingEntity.canFreeze: not one wearing something of freeze_immune_wearables (leather); then Entity.canFreeze (26.4): not
   * of immune_to_freezing (polar bears, snow golems, the undead), nor while on fire
   */
  canFreeze(): boolean {
    if (this.wearsFreezeImmune()) return false;
    return !this.def.tags?.has('immune_to_freezing') && !(this.fireTicks > 0 && !this.def.fireImmune);
  }
  /** Entity.freezeForTicks: powder snow and the freezing effect add to the cold, up to fully frozen */
  freezeForTicks(n: number) { if (this.canFreeze()) this.ticksFrozen = Math.min(140, this.ticksFrozen + n); }
  protected insideBlocks() {
    const w = this.world, b = this.box();
    let snow = false; const melt: number[][] = [];
    this.wasInPowderSnow = this.inPowderSnow; this.inPowderSnow = false;
    for (let x = Math.floor(b[0] + 1.0e-5); x <= Math.floor(b[3] - 1.0e-5); x++) for (let y = Math.floor(b[1] + 1.0e-5); y <= Math.floor(b[4] - 1.0e-5); y++) for (let z = Math.floor(b[2] + 1.0e-5); z <= Math.floor(b[5] - 1.0e-5); z++) {
      const s = w.getState(x, y, z); if (s === 0) continue;
      const name = w.blocks.name(s);
      if (name === 'cobweb') { this.stuck = [0.25, 0.05, 0.25]; this.fallDistance = 0; }
      else if (name === 'sweet_berry_bush') { this.stuck = [0.8, 0.75, 0.8]; this.fallDistance = 0; if (+(w.blocks.get(s, 'age') ?? 0) > 0 && (Math.abs(this.x - this.ox) >= 0.003 || Math.abs(this.z - this.oz) >= 0.003)) this.hurt('sweet_berry_bush', 1); }
      else if (name === 'cactus') this.hurt('cactus', 1);
      else if (name === 'honey_block') this.honeySlide(x, y, z);
      // WitherRoseBlock.entityInside: withers; EyeblossomBlock: an open one poisons a bee that is not poisoned yet
      else if (name === 'wither_rose') this.effects.add({ id: 'wither', dur: 40, amp: 0 });
      else if (name === 'open_eyeblossom' && this.def.type === 'bee' && !this.effects.has('poison')) this.effects.add({ id: 'poison', dur: 25, amp: 0 });
      // CampfireBlock.entityInside: a lit campfire burns (1 a hit, a soul campfire 2)
      else if ((name === 'campfire' || name === 'soul_campfire') && w.blocks.get(s, 'lit') === 'true') this.hurt('campfire', name === 'campfire' ? 1 : 2);
      else if (name === 'fire' || name === 'soul_fire') { this.ticksFrozen = 0; this.hurt('in_fire', name === 'fire' ? 1 : 2); if (this.fireTicks < 160) this.fireTicks = 160; }
      else if (name === 'powder_snow') { snow = true; if (this.fireTicks > 0 && w.mobGriefing()) melt.push([x, y, z]); }
      else if (name === 'water_cauldron' || name === 'powder_snow_cauldron' || name === 'lava_cauldron') {
        // LayeredCauldronBlock and LavaCauldronBlock.entityInside: what fills a cauldron, up to how full it is
        const top = name === 'lava_cauldron' ? 0.9375 : (6 + 3 * +(w.blocks.get(s, 'level') ?? 1)) / 16;
        if (!(b[0] < x + 0.875 && b[3] > x + 0.125 && b[2] < z + 0.875 && b[5] > z + 0.125 && b[1] < y + top && b[4] > y + 0.25)) continue;
        if (name === 'lava_cauldron') { if (!this.fireImmune()) { this.fireTicks = Math.max(this.fireTicks, 300); if (this.hurt('lava', 4)) this.playSound('entity.generic.burn', 0.4, 2 + Math.random() * 0.4); } }
        else if (this.fireTicks > 0) {
          // a burning mob puts itself out, and a level of the water goes (powder snow melts into water as it does)
          this.fireTicks = 0;
          const lv = +(w.blocks.get(s, 'level') ?? 1) - 1, kind = name === 'powder_snow_cauldron' ? 'water_cauldron' : name, ns = lv <= 0 ? w.blocks.id('cauldron') : w.blocks.with(w.blocks.id(kind), 'level', String(lv));
          w.setBlock(x, y, z, ns); w.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, ns);
        }
      }
    }
    // PowderSnowBlock.entityInside: held back where its feet are in the snow; it freezes, and the snow a burning mob is in
    // melts (with mob griefing) as the fire goes out
    if (snow) {
      if (!this.def.freeInPowderSnow && w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))) === 'powder_snow') { this.stuck = [0.8999999761581421, 1.5, 0.8999999761581421]; this.fallDistance = 0; }
      for (const [x, y, z] of melt) w.destroyBlock(x, y, z, false);
      this.inPowderSnow = true;
      this.freezeForTicks(1);
      this.fireTicks = Math.min(0, this.fireTicks);
    }
  }
  /** Entity.movementThisTick: the moves of the tick, nine numbers a move (from, to, the movement asked for) */
  moves: number[] = [];
  /**
   * Entity.applyEffectsFromBlocks, the part about falls (26.4): the feet passing through a block of fall_damage_resetting
   * end the fall, water touched on the way counts; the tick's fall is added (updateFallDistanceAndCheckFallDamage) and a
   * fluid scales it (water touched or around ends it, lava around halves it: getFallDistanceMultiplier); on the ground it
   * lands. Given moves are a piston's push, counted at once
   */
  applyFall(moves?: number[]) {
    const w = this.world;
    if (this.removed) { if (!moves) this.moves.length = 0; return; }
    const list = moves ?? finalMoves(this.moves, this.ox, this.oy, this.oz, this.x, this.y, this.z);
    const r = movesTouch(list, (x, y, z) => this.box(x, y, z), (x, y, z) => w.getState(x, y, z), w.info.fluid, (x, y, z) => w.fluids.fluidHeightAt(x, y, z, 1), (st) => w.blockTag(st, 'fall_damage_resetting'), () => { this.fallDistance = 0; });
    if (!moves) this.moves.length = 0;
    if (r.dy < 0) this.fallDistance -= r.dy;
    this.fallDistance *= r.water || this.waterHeight > 0 ? 0 : this.lavaHeight > 0 ? 0.5 : 1;
    if (this.onGround) { if (this.fallDistance > 0) this.land(this.fallDistance); this.fallDistance = 0; }
  }
  /**
   * LivingEntity.checkFallDamage: the dust of a hard landing, then Block.fallOn for the block landed on (which calls
   * causeFallDamage as that block sees fit), then GameEvent.HIT_GROUND with the block it came down on
   */
  protected land(dist: number) {
    const w = this.world, bx = Math.floor(this.x), by = Math.floor(this.y - 0.2), bz = Math.floor(this.z), on = w.getState(bx, by, bz), name = w.blocks.name(on);
    if (!(w.info.flags[on] & F.AIR)) landingDust(this.x, this.y, this.z, dist, this.safeFall(), bx, bz, (x, y, z, xa, ya, za) => w.blockDust?.(on, x, y, z, Math.floor(x), Math.floor(y), Math.floor(z), xa, ya, za), () => this.rnd.gaussian());
    // FarmlandBlock.fallOn: with mob griefing, one big enough tramples it now and then; TurtleEggBlock.fallOn
    if (name === 'farmland' && this.rnd.float() < dist - 0.5 && w.mobGriefing() && f(f(this.width * this.width) * this.height) > 0.512) w.turnToBase?.(on, bx, by, bz, this);
    w.landedOn?.(this, bx, by, bz);
    const fo = fallOn(w.blocks, w.info, on, dist, false);
    if (name === 'powder_snow') { const s = powderSnowSound(dist, ...this.fallSounds()); if (s) this.playSound(s, 1, 1); }
    if (fo?.honey) {
      // HoneyBlock.fallOn: the slide sound and its particles (entity event 54)
      this.playSound('block.honey_block.slide', 1, 1);
      const honey = w.blocks.id('honey_block'); for (let i = 0; i < 10; i++) w.blockDust?.(honey, this.x, this.y, this.z, Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
    }
    if (fo && this.causeFallDamage(fo.dist, fo.mult, fo.type) && fo.honey) this.blockFallSound(on);
    w.gameEvent?.('hit_ground', this.x, this.y, this.z, this, w.getState(Math.floor(this.x), Math.floor(this.y - 1.0e-5), Math.floor(this.z)));
  }
  /** LivingEntity.causeFallDamage: true when the fall hurt */
  protected causeFallDamage(dist: number, mult: number, type: string): boolean {
    this.def.onFall?.(this, dist);
    // the fall_damage_immune entity tag (cats, ocelots, chickens, parrots...)
    if (this.def.fallImmune || this.def.tags?.has('fall_damage_immune')) return false;
    const dmg = this.fallDamage(dist, mult);
    if (dmg <= 0) return false;
    const [small, big] = this.fallSounds();
    this.playSound(dmg > 4 ? big : small, 1, 1);
    this.blockFallSound(this.world.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)));
    this.hurt(type, dmg);
    return true;
  }
  /** LivingEntity.getFallSounds (Monster: the hostile ones) */
  protected fallSounds(): [string, string] { return MONSTERS.has(this.def.type) ? ['entity.hostile.small_fall', 'entity.hostile.big_fall'] : ['entity.generic.small_fall', 'entity.generic.big_fall']; }
  /** LivingEntity.playBlockFallSound: the fall sound of the block under it */
  protected blockFallSound(s: number) {
    const w = this.world, t = w.info.soundTypes[w.info.blockData.get(w.blocks.name(s))?.sound ?? 0];
    if (t && !(w.info.flags[s] & F.AIR)) this.playSound(t[6], t[0] * 0.5, t[1] * 0.75);
  }
  /** the safe_fall_distance attribute: three blocks (and what the def says), and a block more for each level of jump boost */
  safeFall(): number { return (this.def.safeFall ?? 3) + this.effects.amp('jump_boost') + 1; }
  /** LivingEntity.calculateFallDamage: a point for every block past the safe distance, scaled */
  protected fallDamage(dist: number, mult = 1): number { return fallDamage(dist, mult, this.safeFall(), this.def.fallMult ?? 1); }
  moveRelative(speed: number, sx: number, sy: number, sz: number) {
    const l = sx * sx + sy * sy + sz * sz; if (l < 1.0e-7) return;
    if (l > 1) { const n = Math.sqrt(l); sx /= n; sy /= n; sz /= n; }
    sx *= speed; sy *= speed; sz *= speed;
    const s = sinT(f(this.yRot * DEG)), c = cosT(f(this.yRot * DEG));
    this.vx += sx * c - sz * s; this.vy += sy; this.vz += sz * c + sx * s;
  }
  /** LivingEntity.travel */
  protected travel() {
    // a passenger goes where its vehicle goes
    if (this.vehicle) { this.vx = this.vy = this.vz = 0; this.fallDistance = 0; this.onGround = false; return; }
    const w = this.world, G = this.noGravity || this.data.noGravity ? 0 : 0.08;
    // LivingEntity.shouldTravelInFluid: not for what stands on the fluid it is in
    if ((this.inWater || this.inLava) && !(this.standsOnLava() && (w.info.fluid[w.getState(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))] & 3) === 2)) {
      const falling = this.vy <= 0, oldY = this.y;
      this.moveRelative(f(0.02), this.xxa, this.yya, this.zza);
      this.move(this.vx, this.vy, this.vz);
      if (this.inWater) { const k = f(this.def.waterSlowDown ?? 0.8); this.vx *= k; this.vy *= f(0.8); this.vz *= k; this.fluidFall(G, falling); }
      else {
        if (this.lavaHeight <= this.fluidJumpThreshold()) { this.vx *= 0.5; this.vy *= f(0.8); this.vz *= 0.5; this.fluidFall(G, falling); } else { this.vx *= 0.5; this.vy *= 0.5; this.vz *= 0.5; }
        this.vy -= G / 4;
      }
      // LivingEntity.jumpOutOfFluid (26.4: only while it jumps, swims or a rider steers it)
      if ((this.jumping || this.swimmingNow() || (this as { ridden?: boolean }).ridden === true) && this.horizontalCollision) { const b = this.box(this.x + this.vx, this.y + this.vy + f(0.6) - this.y + oldY, this.z + this.vz); if (noCollision(w, w.blocks, w.info, b) && !this.containsLiquid(b)) this.vy = f(0.3); }
      this.afterFluidTravel();
    } else {
      // travelInAir
      const bx = Math.floor(this.x), by = Math.floor(this.y - 0.500001), bz = Math.floor(this.z);
      // (computeModifiedFriction: a sulfur cube's archetype changes how its ground and the air slow it)
      const bf = this.onGround ? modifiedFriction(this.blockDataAt(bx, by, bz).friction, this.frictionMod()) : 1;
      const sp = this.onGround ? (bf > 0.6 ? this.speed * f(f(0.21600002) / (bf * bf * bf)) : this.speed) : this.flyingSpeed();
      this.moveRelative(f(sp), this.xxa, this.yya, this.zza);
      // handleOnClimbable (spiders on walls)
      if (this.climbing) { this.fallDistance = 0; this.vx = Math.min(Math.max(this.vx, -0.15), 0.15); this.vz = Math.min(Math.max(this.vz, -0.15), 0.15); this.vy = Math.max(this.vy, -0.15); }
      this.move(this.vx, this.vy, this.vz);
      if ((this.horizontalCollision || this.jumping) && this.climbing) this.vy = 0.2;
      let my = this.vy;
      const lev = this.effects.amp('levitation');
      if (lev >= 0) my += (0.05 * (lev + 1) - my) * 0.2;
      else if (w.isLoaded(Math.floor(this.x), Math.floor(this.z))) { const slow = this.vy <= 0 && this.effects.has('slow_falling'); my -= slow ? Math.min(G, 0.01) : G; }
      else my = this.y > w.minY ? -0.1 : 0;
      const drag = modifiedFriction(f(0.91), this.airDragMod()), fr = f(bf * drag);
      // (a mob that moves the same way in every direction through the air slows down as much upwards: omnidirectionalAirMover;
      // one that discards friction, a goat on a leap, keeps its speed)
      if (this.discardFriction) this.vy = my;
      else { this.vx *= fr; this.vy = my * (this.omniAir() ? drag : modifiedFriction(f(0.98), this.airDragMod())); this.vz *= fr; }
    }
  }
  /** LivingEntity.discardFriction: no slowing down through the air or on the ground */
  discardFriction = false;
  /** the body control's turn (BodyRotationControl.clientTick; an armadillo rolled up keeps still) */
  protected tickBodyControl() { this.bodyCtl.tick(); }
  /** LivingEntity.getFlyingSpeed */
  protected flyingSpeed(): number { return f(0.02); }
  /** what a kind adds to LivingEntity.travelInFluid (a sulfur cube that floats bobs up) */
  protected afterFluidTravel() {}
  /** Mob.requiresCustomPersistence of a kind: it neither despawns nor counts against the mob cap (a sulfur cube with a block) */
  customPersistence(): boolean { return false; }
  /** Entity.omnidirectionalAirMover (parrots) */
  protected omniAir(): boolean { return false; }
  /** LivingEntity.getAirDrag: what the air leaves of its fall in a tick */
  protected airDrag(): number { return modifiedFriction(this.omniAir() ? f(0.91) : f(0.98), this.airDragMod()); }
  /** the knockback_resistance attribute (-2 to 1: below nothing a blow throws it further) */
  kbResist(): number { return this.attr('knockback_resistance', this.def.knockbackResistance ?? 0); }
  /** the explosion_knockback_resistance, bounciness, friction_modifier and air_drag_modifier attributes (a sulfur cube's archetype) */
  explosionKbResist(): number { return 0; }
  bounciness(): number { return 0; }
  frictionMod(): number { return 1; }
  airDragMod(): number { return 1; }
  /** Entity.isNoGravity: a flying move control turns gravity off while it flies */
  noGravity = false;
  protected fluidFall(g: number, falling: boolean) { if (falling && Math.abs(this.vy - 0.005) >= 0.003 && Math.abs(this.vy - g / 16) < 0.003) this.vy = -0.003; else this.vy -= g / 16; }
  protected containsLiquid(b: Box): boolean {
    const w = this.world;
    for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) if (w.info.fluid[w.getState(x, y, z)] & 3) return true;
    return false;
  }
  /** LivingEntity.getFluidJumpThreshold */
  fluidJumpThreshold(): number { return this.eyeHeight < 0.4 ? 0 : 0.4; }
  protected jumpFromGround() {
    const here = this.blockDataAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).jump, jf = here === 1 ? this.blockDataAt(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z)).jump : here;
    const jp = f(f(f(0.42) * f(this.jumpMultiplier())) * jf); if (jp <= 1.0e-5) return;
    this.vy = Math.max(jp, this.vy);
  }
  /** LivingEntity.getJumpPower(multiplier): kinds that jump higher or lower than the jump strength */
  protected jumpMultiplier(): number { return 1; }

  // ---------------- damage
  /** LivingEntity.hurtServer: false when nothing happened (dead, the cooldown of an earlier and harder blow) */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (!this.alive) return false;
    // Entity.isInvulnerableToBase: a mob made invulnerable feels only what passes through that, and a creative player's blows
    if (this.data.invulnerable && !this.world.damageIs?.(type, 'bypasses_invulnerability') && !(src?.by?.isPlayer && src.by.creative)) return false;
    if (IS_FIRE.has(type) && (this.effects.has('fire_resistance') || this.fireImmune())) return false;
    this.noActionTime = 0;
    if (!(amount > 0)) amount = 0;
    // (the cold hurts the mobs of the nether's heat five times as much)
    if ((this.world.damageIs?.(type, 'is_freezing') ?? type === 'freeze') && this.def.tags?.has('freeze_hurts_extra_types')) amount = Math.fround(amount * 5);
    let took = true;
    if (this.invulnerableTime > 10) {
      if (amount <= this.lastHurt) return false;
      this.actuallyHurt(type, amount - this.lastHurt, src); this.lastHurt = amount; took = false;
    } else { this.lastHurt = amount; this.invulnerableTime = 20; this.actuallyHurt(type, amount, src); this.hurtDuration = 10; this.hurtTime = 10; }
    // resolveMobResponsibleForDamage and resolvePlayerResponsibleForDamage
    const by = src?.by;
    // (the damage types of the no_anger tag, a goat's ram, make nobody the attacker to take revenge on)
    // (a wind charge angers none of the no_anger_from_wind_charge kinds, but who threw it still counts as having hurt it)
    if (by && by !== this && type !== 'mob_attack_no_aggro') {
      if (!(type === 'wind_charge' && this.def.tags?.has('no_anger_from_wind_charge'))) { this.lastHurtByMob = by; this.lastHurtByMobStamp = this.tickCount; }
      if (by.isPlayer) this.hurtByPlayerStamp = this.tickCount;
    }
    if (took) {
      // handleDamageEvent: the limbs flail
      this.walkSpeed = 1.5;
      if (!NO_KNOCKBACK.has(type)) {
        // dealDefaultKnockback: along a projectile's flight, or away from where the blow came from
        let xd = 0, zd = 0;
        if (src && src.mx !== undefined && src.mz !== undefined) { xd = -src.mx; zd = -src.mz; } else if (src && src.x !== undefined && src.z !== undefined) { xd = src.x - this.x; zd = src.z - this.z; }
        this.knockback(0.4, xd, zd, { by: by ?? null, damage: amount });
      }
    }
    this.lastDamageType = type; this.lastDamageBy = by ?? null; this.lastDamageStamp = this.world.gameTime(); this.lastSource = src;
    // (LivingEntity.playSecondaryHurtSound: thorns are heard as well, at full volume, not from a silent one)
    if (this.health <= 0) { this.health = 0; this.killer = by && by !== this ? by : null; if (took) { this.playSound(this.soundOf('death')); if (type === 'thorns') this.playSound('enchant.thorns.hit', 1, 1); } this.die(); }
    // (26.4: LivingEntity.getHurtSoundForDamage, none for a damage type of no_hurt_sound)
    else if (took) { if (!this.world.damageIs?.(type, 'no_hurt_sound')) this.playSound(this.soundOf('hurt')); if (type === 'thorns') this.playSound('enchant.thorns.hit', 1, 1); }
    // (MobEffect.onMobHurt for a blow that got through: infested)
    if (this.effects.has('infested')) this.world.infested?.(this);
    this.def.onHurt?.(this, type, amount, src);
    // LivingEntity.hurtServer: PLAYER_HURT_ENTITY for a blow the player is behind
    const adv = this.world.adv;
    if (adv && by?.isPlayer) adv.playerHurtEntity(adv.mobEnt(this), adv.dmgOf(type, src), amount, amount, false);
    return true;
  }
  /** LivingEntity.actuallyHurt: what is left of a blow after the armour (CombatRules.getDamageAfterAbsorb) comes off the health */
  protected actuallyHurt(type: string, amount: number, src?: HurtSource | null) {
    // LivingEntity.getDamageAfterArmorAbsorb: the armour wears down first (LivingEntity.hurtArmor)
    if (!BYPASSES_ARMOR.has(type)) this.hurtArmor(amount);
    const armor = this.armorPoints();
    if (armor > 0 && !BYPASSES_ARMOR.has(type)) amount = afterArmor(amount, armor, this.armorToughness(), src?.armorEffect ?? 0);
    const unresisted = amount; amount = this.effects.resist(amount, type);
    // getDamageAfterMagicAbsorb and actuallyHurt: what resistance and absorption took off a player's blow is counted for them
    const byPlayer = !!src?.by?.isPlayer, resisted = unresisted - amount;
    if (byPlayer && resisted > 0 && resisted < 3.4028235e37) this.world.stat?.('custom', 'damage_dealt_resisted', Math.round(Math.fround(resisted * 10)));
    const before = amount; amount = Math.max(amount - this.absorption, 0); this.absorption -= before - amount;
    const absorbed = before - amount;
    if (byPlayer && absorbed > 0 && absorbed < 3.4028235e37) this.world.stat?.('custom', 'damage_dealt_absorbed', Math.round(Math.fround(absorbed * 10)));
    // (GameEvent.ENTITY_DAMAGE comes from the one hurt)
    if (amount !== 0) { this.health -= amount; this.world.gameEvent?.('entity_damage', this.x, this.y, this.z, this); }
  }
  /** Entity.dampensVibrations: a warden makes none */
  dampensVibrations(): boolean { return false; }
  /** the ARMOR and ARMOR_TOUGHNESS attributes: its own and those of the armour it wears */
  protected armorPoints(): number { return this.wornAttribute('armor', this.kindArmor); }
  protected armorToughness(): number { return this.wornAttribute('armor_toughness', 0); }
  protected wornAttribute(attr: string, base: number, mods: Mod[] = []): number {
    const ar = this.data.armor as (ItemStack | null)[] | undefined;
    if (ar) for (let i = 0; i < 4; i++) { const st = ar[i]; if (st) for (const m of this.world.itemData.modifiers(st.id, attr, ARMOR_SLOTS[i])) mods.push({ amount: m.amount, operation: m.operation ?? 'add_value' }); }
    return this.attr(attr, base, mods);
  }
  // ---------------- what it wears (Mob.getItemBySlot for HEAD, CHEST, LEGS and FEET: data.armor, in that order)
  /** DifficultyInstance.getSpecialMultiplier where it stands: nothing below an effective difficulty of 2, all of it at 4 */
  specialMultiplier(): number { const e = this.world.difficulty(this.x, this.z); return e < 2 ? 0 : e > 4 ? 1 : (e - 2) / 2; }
  /**
   * Mob.populateDefaultEquipmentSlots: by the regional difficulty, now and then a set of armour of one kind (the better
   * kinds less often), helmet first; each further piece is left off a quarter of the time
   */
  populateArmor() {
    if (!(this.rnd.float() < 0.15 * this.specialMultiplier())) return;
    let type = this.rnd.int(3);
    for (let i = 1; i <= 3; i++) if (this.rnd.float() < 0.1087) type++;
    const ar = (this.data.armor ??= [null, null, null, null]) as (ItemStack | null)[];
    let first = true;
    for (let i = 0; i < 4; i++) {
      if (!first && this.rnd.float() < 0.25) break;
      first = false;
      if (!ar[i]) ar[i] = { id: ARMOR_KINDS[type] + '_' + ARMOR_PIECES[i], count: 1 };
    }
  }
  /** Mob.populateDefaultEquipmentEnchantments: the weapon a quarter of the time, each piece of armour half (feet first), by the difficulty */
  enchantEquipment() {
    const sp = this.specialMultiplier(), w = this.world;
    if (this.hand && this.rnd.float() < 0.25 * sp) { const st: ItemStack = { id: this.hand, count: 1 }; w.enchantSpawn?.(this, st, sp); if (st.ench && Object.keys(st.ench).length) this.data.handEnch = { ...st.ench }; }
    const ar = this.data.armor as (ItemStack | null)[] | undefined;
    if (ar) for (let i = 3; i >= 0; i--) { const st = ar[i]; if (st && this.rnd.float() < 0.5 * sp) w.enchantSpawn?.(this, st, sp); }
  }
  /** Mob.aiStep with CanPickUpLoot: what lies within reach (its box grown a block sideways) is taken up when it is better (mob_griefing permitting) */
  private pickUpLoot() {
    const w = this.world, h = w.villagers; if (!this.alive || !h || !w.mobGriefing()) return;
    const b = this.box();
    for (const it of h.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) {
      // Zombie.wantsToPickUp: never glow ink sacs
      if (it.gone || it.stack.count <= 0 || (this.def.family ?? this.def.type) === 'zombie' && it.stack.id === 'glow_ink_sac') continue;
      this.pickUpGear(it);
    }
  }
  /** LivingEntity.getMainHandItem */
  mainHandItem(): ItemStack | null { return this.gearAt(4); }
  /** what it has in a slot: 0..3 the armour, 4 the main hand, 5 the other hand */
  private gearAt(slot: number): ItemStack | null {
    if (slot < 4) return (this.data.armor as (ItemStack | null)[] | undefined)?.[slot] ?? null;
    if (slot === 4) return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1, ench: this.data.handEnch } : null;
    return this.data.offhand ? (this.data.offStack as ItemStack | undefined) ?? { id: this.data.offhand, count: 1 } : null;
  }
  /**
   * Mob.equipItemIfPossible: into the slot of its kind (armour, the other hand) or the main hand when that is better than
   * what is there (the old one dropped now and then, always when it was picked up itself); a piece of armour that is not
   * better goes into an empty main hand. What it took always drops when it dies.
   */
  private pickUpGear(it: GroundItem) {
    const w = this.world, s = it.stack, es = w.itemData.get(s.id, 'equippable')?.slot as string | undefined;
    let slot: number;
    if (!es || es === 'mainhand') slot = 4; else if (es === 'offhand') slot = 5; else { slot = ARMOR_SLOTS.indexOf(es); if (slot < 0) return; }
    let cur = this.gearAt(slot), ok = this.canReplaceGear(s, cur, slot);
    if (slot < 4 && !ok) { slot = 4; cur = this.gearAt(4); ok = !cur; }
    if (!ok) return;
    const drops = (this.data.gearDrop ??= [false, false, false, false, false, false]) as boolean[];
    if (cur && Math.max(this.rnd.float() - 0.1, 0) < (drops[slot] ? 2 : 0.085)) w.spawnItem(this.x, this.y, this.z, { ...cur });
    // (EquipmentSlot.limit: one piece of armour; a hand takes the whole stack)
    const n = slot < 4 ? 1 : s.count, eq: ItemStack = { ...s, count: n };
    if (slot < 4) ((this.data.armor ??= [null, null, null, null]) as (ItemStack | null)[])[slot] = eq;
    else if (slot === 4) { this.hand = eq.id; this.data.handStack = eq; this.data.handEnch = eq.ench ? { ...eq.ench } : undefined; }
    else { this.data.offhand = eq.id; this.data.offStack = eq; }
    drops[slot] = true; this.data.persistent = true;
    it.take(n, this);
  }
  /** Mob.canReplaceCurrentItem: anything into an empty slot; armour by armour, then toughness; weapons by damage (a skeleton's bow first) */
  private canReplaceGear(s: ItemStack, cur: ItemStack | null, slot: number): boolean {
    if (!cur) return true;
    const w = this.world, D = w.itemData;
    // (canReplaceEqualItem: more enchantments, then less wear, then a name)
    const equal = () => { const a = Object.keys(s.ench ?? {}).length, b = Object.keys(cur.ench ?? {}).length; if (a !== b) return a > b; const da = s.damage ?? 0, db = cur.damage ?? 0; return da !== db ? da < db : s.name !== undefined && cur.name === undefined; };
    if (slot < 4) {
      // (Mob.compareArmor: curse of binding keeps it on)
      if (w.bound ? w.bound(cur) : cur.ench?.binding_curse) return false;
      const sl = ARMOR_SLOTS[slot], a = (st: ItemStack) => attributeValue(this.def.armor ?? 0, D.modifiers(st.id, 'armor', sl)), t = (st: ItemStack) => attributeValue(0, D.modifiers(st.id, 'armor_toughness', sl));
      if (a(s) !== a(cur)) return a(s) > a(cur);
      return t(s) !== t(cur) ? t(s) > t(cur) : equal();
    }
    if (slot !== 4) return false;
    const pref = this.def.preferredWeapons;
    if (pref) { const cp = w.inTag(cur.id, pref), np = w.inTag(s.id, pref); if (cp && !np) return false; if (!cp && np) return true; }
    const d = (st: ItemStack) => attributeValue(this.def.attackDamage ?? 2, D.modifiers(st.id, 'attack_damage', 'mainhand'));
    return d(s) !== d(cur) ? d(s) > d(cur) : equal();
  }
  /** Mob.doHurtEquipment on the armour: a quarter of the damage (at least one) off each damageable piece; one that runs out breaks */
  protected hurtArmor(amount: number) {
    const ar = this.data.armor as (ItemStack | null)[] | undefined; if (!ar || amount <= 0) return;
    const dur = Math.trunc(Math.max(1, amount / 4));
    for (let i = 0; i < 4; i++) this.wearOut(i, dur);
  }
  /** ItemStack.hurtAndBreak for a piece of armour it wears (unbreaking spares some of the wear) */
  protected wearOut(slot: number, amount: number) {
    const ar = this.data.armor as (ItemStack | null)[] | undefined, st = ar?.[slot]; if (!st || amount <= 0) return;
    const D = this.world.itemData, max = D.get(st.id, 'max_damage') ?? 0; if (max <= 0 || D.has(st.id, 'unbreakable') || !D.get(st.id, 'equippable')) return;
    // (unbreaking on armour spares a point of wear with a chance of 60 % / (level + 1))
    const ub = st.ench?.unbreaking ?? 0;
    if (ub > 0) { let spared = 0; for (let k = 0; k < amount; k++) if (this.rnd.float() < 0.6 / (ub + 1)) spared++; amount -= spared; }
    if (amount <= 0) return;
    st.damage = (st.damage ?? 0) + amount;
    if (st.damage >= max) { ar![slot] = null; this.world.itemBroke?.(this, st.id); }
  }
  /** LivingEntity.knockback: half of the old motion is kept, the push comes on top, and a mob on the ground hops */
  knockback(power: number, xd: number, zd: number, _ctx?: KnockCtx) {
    power *= 1 - this.kbResist();
    if (power <= 0) return;
    while (xd * xd + zd * zd < 1.0e-5) { xd = (Math.random() - Math.random()) * 0.01; zd = (Math.random() - Math.random()) * 0.01; }
    const l = Math.hypot(xd, zd), kx = (xd / l) * power, kz = (zd / l) * power;
    this.vx = this.vx / 2 - kx; this.vy = this.onGround ? Math.min(0.4, this.vy / 2 + power) : this.vy; this.vz = this.vz / 2 - kz;
  }
  /**
   * LivingEntity.die: the player with the kill credit (one who hurt it in the last five seconds) counts a mob kill
   * (awardKillScore, with PLAYER_KILLED_ENTITY for the blow that killed it), and the player who dealt the blow the kill of
   * its kind (killedEntity)
   */
  protected awardKill() {
    const w = this.world;
    if (this.killedByPlayer) {
      w.stat?.('custom', 'mob_kills');
      if (w.adv) w.adv.killed('player_killed_entity', w.adv.mobEnt(this), w.adv.dmgOf(this.lastDamageType ?? 'generic', this.lastSource ?? null));
    }
    if (this.killer?.isPlayer) w.stat?.('killed', this.def.type);
  }
  /** the damage of the last 40 ticks (LivingEntity.getLastDamageSource) */
  recentDamage(): string | null { if (this.world.gameTime() - this.lastDamageStamp > 40) this.lastDamageType = null; return this.lastDamageType; }
  /** NeutralMob.playerDied: a neutral mob near the player when they died forgives them (game rule forgive_dead_players) */
  playerDied() {}
  /** LivingEntity.shouldDropLoot: the game rule mob_drops (what it wears and carries as equipment drops regardless) */
  protected dropsLoot(): boolean { return !!this.world.rule('mobDrops'); }
  /** LivingEntity.die: loot and experience (babies drop nothing) */
  protected die() {
    const w = this.world;
    this.useTicks = -1;
    // (the mods hear of it)
    w.modDeath?.(this);
    // (TamableAnimal: wolves, cats, parrots and nautiluses)
    if (this.data.tame && TAMABLE.has(this.def.type)) w.petDied?.(this, this.lastDamageType ?? 'generic', this.killer);
    this.awardKill();
    // LivingEntity.die: GameEvent.ENTITY_DIE before the loot (the sculk catalyst near takes the experience)
    w.gameEvent?.('entity_die', this.x, this.y, this.z, this);
    if ((this.killer as Mob | null)?.def?.type === 'wither') w.witherRose?.(this.x, this.y, this.z);
    // baby animals leave nothing behind, monsters always do (Monster.shouldDropLoot / shouldDropExperience); without the game
    // rule mob_drops no loot and no experience (shouldDropLoot, dropExperience)
    const loot = this.dropsLoot();
    if (!this.baby || this.def.monster) {
      if (loot) for (const s of w.loot('entities/' + this.def.type, this)) w.spawnItem(this.x, this.y, this.z, s);
      // a guaranteed drop in the other hand (the drowned's nautilus shell)
      if (loot && this.data.offhand) { w.spawnItem(this.x, this.y, this.z, (this.data.offStack as ItemStack | undefined) ?? { id: this.data.offhand, count: 1 }); this.data.offhand = undefined; this.data.offStack = undefined; }
      // Fox.dropAllDeathLoot: whatever is in a fox's mouth always drops
      if (this.def.type === 'fox' && this.hand) { w.spawnItem(this.x, this.y, this.z, { id: this.hand, count: 1 }); this.hand = null; }
      // Mob.dropCustomDeathLoot: what it carried drops 8.5 % of the time when a player is behind the kill, worn down by a random
      // amount; what it picked up itself always drops, as it was. The hand, then the armour from the feet up.
      const drops = this.data.gearDrop as boolean[] | undefined;
      const dropGear = (slot: number, st: ItemStack | null): boolean => {
        // (a slot's own drop chance, set by the equipment of a trial spawner's mob)
        const kept = !!drops?.[slot], own = (this.data.dropChances as number[] | undefined)?.[slot] ?? -1;
        let chance = kept ? 2 : own >= 0 ? own : 0.085;
        if (chance === 0) return false;
        // (EnchantmentHelper.processEquipmentDropChance: the killer's Looting adds to it; nothing with Curse of Vanishing drops)
        if (this.killer && w.equipmentDropChance) chance = w.equipmentDropChance(this, chance);
        if (!st || (w.vanishes && w.vanishes(st)) || !(this.killedByPlayer || kept) || !(this.rnd.float() < chance)) return false;
        const out: ItemStack = { ...st };
        if (!kept) { const max = w.itemData.get(st.id, 'max_damage') ?? 0; if (max > 0) { const d = max - this.rnd.int(1 + this.rnd.int(Math.max(max - 3, 1))); if (d > 0) out.damage = d; else delete out.damage; } }
        w.spawnItem(this.x, this.y, this.z, out); return true;
      };
      if (loot && this.hand && !this.data.noHandDrop) {
        const st = this.gearAt(4)!; if (this.hand === 'potion' && this.data.potion) st.potion = this.data.potion as string;
        if (dropGear(4, st)) { this.hand = null; this.data.handStack = undefined; this.data.handEnch = undefined; }
      }
      const ar = this.data.armor as (ItemStack | null)[] | undefined;
      if (loot && ar) for (let i = 3; i >= 0; i--) if (dropGear(i, ar[i])) ar[i] = null;
      // Mob.getBaseExperienceReward: a little more for every piece of equipment it keeps; Zombie: two and a half times as much for a baby
      if (loot && this.killedByPlayer && !this.data.xpConsumed) w.giveXp(this.experienceReward(), this.x, this.y, this.z);
    }
  }
  /** Mob.getBaseExperienceReward: a little more for every piece of equipment it keeps; Zombie: two and a half times as much for a baby */
  experienceReward(): number {
    const ar = this.data.armor as (ItemStack | null)[] | undefined, drops = this.data.gearDrop as boolean[] | undefined;
    let xp = this.xpReward !== undefined ? Math.trunc(this.xpReward * (this.baby ? 2.5 : 1)) + (this.hand ? 1 + this.rnd.int(3) : 0) : 1 + this.rnd.int(3);
    if (this.xpReward !== undefined && ar) for (let i = 3; i >= 0; i--) if (ar[i] && !drops?.[i]) xp += 1 + this.rnd.int(3);
    return xp;
  }

  // ---------------- tick
  tick() {
    const w = this.world;
    this.tickCount++;
    this.knownSpeed[0] = this.x - this.ox; this.knownSpeed[1] = this.y - this.oy; this.knownSpeed[2] = this.z - this.oz;
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.yRotO = this.yRot; this.xRotO = this.xRot; this.yBodyRotO = this.yBodyRot; this.yHeadRotO = this.yHeadRot;
    this.walkSpeedO = this.walkSpeed;
    if (!w.isLoaded(Math.floor(this.x), Math.floor(this.z))) return;
    if (this.boardingCooldown > 0) this.boardingCooldown--;
    this.def.tick?.(this);
    if (this.removed) return;
    if (this.checkDespawn()) return;
    if (this.swingTime >= 0 && ++this.swingTime >= 6) this.swingTime = -1;
    // LivingEntity.baseTick: whoever hurt it is forgotten after five seconds, or when dead
    if (this.lastHurtByMob && (!this.lastHurtByMob.alive || this.tickCount - this.lastHurtByMobStamp > 100)) { this.lastHurtByMob = null; this.lastHurtByMobStamp = this.tickCount; }
    // LivingEntity.updatingUsingItem
    if (this.useTicks >= 0) { if (this.alive && this.hand) { this.useTicks++; this.kineticTick(); } else this.useTicks = -1; }
    this.climbing = !!this.def.climbs && this.horizontalCollision;
    // Entity.baseTick
    this.updateFluids();
    this.firstTick = false;
    if (this.fireImmune()) { this.fireTicks = 0; }
    else {
      if (this.inLava) { if (this.hurt('lava', 4)) this.playSound('entity.generic.burn', 0.4, 2 + Math.random() * 0.4); this.fireTicks = Math.max(this.fireTicks, 300); }
      if (this.fireTicks > 0) { if (this.fireTicks % 20 === 0 && !this.inLava) this.hurt('on_fire', 1); this.fireTicks--; }
    }
    if (this.y < w.minY - 64) this.hurt('out_of_world', 4);
    if (this.alive) this.effects.tick(this.tickCount);
    // LivingEntity.baseTick: air, suffocation, timers
    const preAir = this.airSupply;
    if (this.alive) {
      if (this.eyeInWater && !this.def.tags?.has('can_breathe_under_water') && !this.breathesUnderwater() && !this.effects.has('water_breathing')) { this.airSupply--; if (this.airSupply <= -20) { this.airSupply = 0; this.drownParticles(); this.hurt('drown', 2); } }
      // (LivingEntity.increaseAirSupply: four a tick; a dolphin fills its lungs at once)
      else if (this.airSupply < (this.def.maxAir ?? 300)) this.airSupply = this.def.fullBreath ? this.def.maxAir! : Math.min(this.airSupply + 4, this.def.maxAir ?? 300);
      const es = w.getState(Math.floor(this.x), Math.floor(this.eyeY), Math.floor(this.z));
      if ((w.info.flags[es] & F.SUFFOCATING) && !noCollision(w, w.blocks, w.info, [this.x - this.width * 0.4, this.eyeY - 5.0e-7, this.z - this.width * 0.4, this.x + this.width * 0.4, this.eyeY + 5.0e-7, this.z + this.width * 0.4])) this.hurt('in_wall', 1);
    }
    this.handleAirSupply(preAir);
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.invulnerableTime > 0) this.invulnerableTime--;
    if (this.health <= 0) this.tickDeath();
    // Mob.baseTick: ambient sound
    if (this.alive && this.rnd.int(1000) < this.ambientSoundTime++) { this.ambientSoundTime = -this.ambientInterval(); this.playAmbientSound(); }
    this.aiStep();
    // LivingEntity.tick: the body follows the movement (Mob.tickHeadTurn)
    this.tickBodyControl();
    while (this.yRot - this.yRotO < -180) this.yRotO -= 360; while (this.yRot - this.yRotO >= 180) this.yRotO += 360;
    while (this.yBodyRot - this.yBodyRotO < -180) this.yBodyRotO -= 360; while (this.yBodyRot - this.yBodyRotO >= 180) this.yBodyRotO += 360;
    while (this.yHeadRot - this.yHeadRotO < -180) this.yHeadRotO -= 360; while (this.yHeadRot - this.yHeadRotO >= 180) this.yHeadRotO += 360;
    // walk animation (LivingEntity.calculateEntityAnimation)
    if (this.alive) { const [target, k] = this.walkAnim(Math.hypot(this.x - this.ox, this.omniAir() ? this.y - this.oy : 0, this.z - this.oz)); this.walkSpeed += (target - this.walkSpeed) * k; this.walkPos += this.walkSpeed; }
    else { this.walkSpeed = this.walkSpeedO = 0; }
    if (this.tickCount % 5 === 0) this.updateControlFlags();
    this.lookOff = false;
    // Zombie.tick and Skeleton.tick: after the rest of the tick, the changes into another kind (ConversionTracker): half a minute
    // with the eyes under water, or seven seconds in powder snow without leather on, then fifteen seconds of shaking
    if (!this.removed && this.def.drownsInto && this.conversionTick('inWater', 'convert', this.eyeInWater, 600, this.def.drownsInto, this.def.drownEvent ?? 1040)) return;
    if (!this.removed && this.def.freezesInto) this.conversionTick('inSnow', 'freezeConvert', this.inPowderSnow && !this.wearsFreezeImmune(), 140, this.def.freezesInto, this.def.freezeEvent ?? 1048);
  }
  /**
   * ConversionTracker.tick: while afflicted the ticks count up to `total` (from 0, or from -1 once it was not), then the
   * fifteen seconds of change count down; not afflicted, both start over. True when it changed.
   */
  private conversionTick(aff: string, conv: string, afflicted: boolean, total: number, into: string, event: number): boolean {
    const d = this.data;
    if (!this.alive || d.noAi) return false;
    if (!afflicted) { d[aff] = -1; delete d[conv]; return false; }
    if (d[conv] !== undefined) { if (--d[conv] < 0) { this.world.convert(this, into, event); return true; } return false; }
    d[aff] = (d[aff] ?? 0) + 1;
    if (d[aff] >= total) d[conv] = 300;
    return false;
  }
  /** LivingEntity.isWearingFreezeImmuneWearables: something of freeze_immune_wearables (leather) worn */
  wearsFreezeImmune(): boolean {
    const ar = this.data.armor as (ItemStack | null)[] | undefined, w = this.world;
    if (ar) for (const st of ar) if (st && w.inTag(st.id, 'freeze_immune_wearables')) return true;
    const body = this.data.body as ItemStack | undefined;
    return !!body && w.inTag(body.id, 'freeze_immune_wearables');
  }
  /**
   * LivingEntity.tick on a client (ClientLevel.tickNonPassenger) for a mob a server runs: the session has moved it along
   * (Entity.commonTick's interpolation); the timers run down, the head turns towards where the server said, the legs swing
   * with how far it went and the body follows (Mob.tickHeadTurn, or LivingEntity's for a player); a dead one lies there
   * until the server takes it away
   */
  remoteTick() {
    this.tickCount++;
    this.yBodyRotO = this.yBodyRot; this.yHeadRotO = this.yHeadRot; this.walkSpeedO = this.walkSpeed;
    if (this.swingTime >= 0 && ++this.swingTime >= 6) this.swingTime = -1;
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.health <= 0) this.deathTime = Math.min(this.deathTime + 1, 20);
    if (this.useTicks >= 0) this.useTicks++;
    // LivingEntity.aiStep: the head's turn (lerpHeadRotationStep)
    if (this.lerpHeadSteps > 0) { this.yHeadRot = rotLerp(1 / this.lerpHeadSteps, this.yHeadRot, this.lerpYHeadRot); this.lerpHeadSteps--; }
    // LivingEntity.calculateEntityAnimation
    if (this.alive) { const [target, k] = this.walkAnim(Math.hypot(this.x - this.ox, this.omniAir() ? this.y - this.oy : 0, this.z - this.oz)); this.walkSpeed += (target - this.walkSpeed) * k; this.walkPos += this.walkSpeed; }
    else { this.walkSpeed = this.walkSpeedO = 0; }
    // LivingEntity.tick: the body (Mob.tickHeadTurn: BodyRotationControl.clientTick; a player turns its body towards where it walks)
    if (this.def.type === 'mannequin' || this.def.type === 'player') {
      const xd = this.x - this.ox, zd = this.z - this.oz;
      let t = this.yBodyRot;
      if (xd * xd + zd * zd > 0.0025000002) {
        const dir = (Math.atan2(zd, xd) * 180) / Math.PI - 90, diff = Math.abs(wrapDeg(this.yRot) - dir);
        t = 95 < diff && diff < 265 ? dir - 180 : dir;
      }
      if (this.swingTime >= 0) t = this.yRot;
      this.yBodyRot += wrapDeg(t - this.yBodyRot) * 0.3;
      const head = wrapDeg(this.yRot - this.yBodyRot);
      if (Math.abs(head) > 50) this.yBodyRot += head - Math.sign(head) * 50;
    } else this.tickBodyControl();
    while (this.yRot - this.yRotO < -180) this.yRotO -= 360; while (this.yRot - this.yRotO >= 180) this.yRotO += 360;
    while (this.yBodyRot - this.yBodyRotO < -180) this.yBodyRotO -= 360; while (this.yBodyRot - this.yBodyRotO >= 180) this.yBodyRotO += 360;
    while (this.yHeadRot - this.yHeadRotO < -180) this.yHeadRotO -= 360; while (this.yHeadRot - this.yHeadRotO >= 180) this.yHeadRotO += 360;
    while (this.xRot - this.xRotO < -180) this.xRotO -= 360; while (this.xRot - this.xRotO >= 180) this.xRotO += 360;
  }
  /**
   * a server's mount the player steers (multiplayer): it moves here as its rider drives it (LivingEntity.travelRidden, its
   * physics), and the server is told where it went
   */
  remoteDrive() {
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.yRotO = this.yRot; this.xRotO = this.xRot;
    this.updateFluids();
    this.travel();
  }
  /** LivingEntity.tickDeath: the body lies for a second, then goes up in smoke */
  protected tickDeath() {
    // (LivingEntity.remove with RemovalReason.KILLED: the effects that act on death go off as the body goes)
    if (++this.deathTime >= 20 && !this.removed) { this.removed = true; this.poof(); this.world.deathEffects?.(this); this.effects.list.clear(); }
  }
  /** LivingEntity.makePoofParticles */
  poof() {
    for (let i = 0; i < 20; i++) {
      const xa = this.rnd.gaussian() * 0.02, ya = this.rnd.gaussian() * 0.02, za = this.rnd.gaussian() * 0.02;
      this.world.particle('poof', this.x + (Math.random() * 2 - 1) * this.width - xa * 10, this.y + Math.random() * this.height - ya * 10, this.z + (Math.random() * 2 - 1) * this.width - za * 10, xa, ya, za);
    }
  }
  /** Entity.fireImmune: the kind's (EntityType.fireImmune), or one of its own (a creaking bound to a heart) */
  fireImmune(): boolean { return !!this.def.fireImmune; }
  /** Entity.isPushable: other mobs and the player move it when they touch (a creaking stands fast while watched) */
  pushable(): boolean { return true; }
  /** Entity.gameEvent: a game event where the mob is, set off by it (or by someone else) */
  gameEvent(event: string, src: unknown = this) { this.world.gameEvent?.(event, this.x, this.y, this.z, src); }
  /** Entity.ignoreExplosion: no harm nor push from a blast (a warden while it digs or comes up) */
  ignoresExplosion(): boolean { return false; }
  /** LivingEntity.updateWalkAnimation: how fast the walk animation goes for a distance moved, and how quickly it follows */
  protected walkAnim(dist: number): [number, number] { return [Math.min(dist * 4, 1), 0.4]; }
  /** Mob.updateControlFlags: a mob its rider steers leaves walking, jumping and looking to the rider (a ravager keeps them under a raider) */
  protected updateControlFlags() {
    const c = this.controller, free = !c || (this.def.type === 'ravager' && !!c.def.tags?.has('raiders')), bits = MOVE | JUMP | LOOK;
    this.goals.disabled = free ? this.goals.disabled & ~bits : this.goals.disabled | bits;
  }
  /**
   * KineticWeapon.damageEntities: while a spear is held out, what it runs into along its look is struck by the speed of the
   * charge (of what it rides, for a rider), knocked back or thrown off its own mount
   */
  protected kineticTick() {
    const kw = this.hand ? this.world.itemData.get(this.hand, 'kinetic_weapon') : null; if (!kw) return;
    let used = this.useTicks; const delay = kw.delay_ticks ?? 0; if (used < delay) return; used -= delay;
    const yr = (this.yHeadRot * Math.PI) / 180, xr = (this.xRot * Math.PI) / 180, lx = -Math.sin(yr) * Math.cos(xr), ly = -Math.sin(xr), lz = Math.cos(yr) * Math.cos(xr);
    // KineticWeapon.getMotion: a rider goes as fast as what it rides
    const ks = this.rootVehicle.knownSpeed, mine = (lx * ks[0] + ly * ks[1] + lz * ks[2]) * 20, factor = 0.2;
    const range = this.world.itemData.get(this.hand!, 'attack_range') ?? {}, mf = range.mob_factor ?? 1, margin = range.hitbox_margin ?? 0;
    const lo = (range.min_reach ?? 0) * mf, hi = (range.max_reach ?? 3) * mf;
    const ex = this.x, ey = this.eyeY, ez = this.z, w = this.world;
    // a block in the way before the reach begins stops it
    const block = clipLine(w, w.blocks, w.info, ex, ey, ez, ex + lx * hi, ey + ly * hi, ez + lz * hi);
    const end = block ? block.t * hi : hi; if (end < lo) return;
    const fx = ex + lx * lo, fy = ey + ly * lo, fz = ez + lz * lo, dx = lx * (end - lo), dy = ly * (end - lo), dz = lz * (end - lo);
    const now = w.gameTime(), test = (c: { max_duration_ticks?: number; min_speed?: number; min_relative_speed?: number } | undefined, rel: number) =>
      !!c && used <= (c.max_duration_ticks ?? 0) && mine >= (c.min_speed ?? 0) * factor && rel >= (c.min_relative_speed ?? 0) * factor;
    let hit = false;
    for (const o of [w.player as Target, ...w.mobs]) {
      if (o === this || !o.alive || (o.isPlayer && o.creative) || o === this.vehicle) continue;
      const hw = o.width / 2 + margin, b = [o.x - hw, o.y - margin, o.z - hw, o.x + hw, o.y + o.height + margin, o.z + hw];
      const inside = fx >= b[0] && fx <= b[3] && fy >= b[1] && fy <= b[4] && fz >= b[2] && fz <= b[5];
      if (!inside && clipBox(fx, fy, fz, dx, dy, dz, b) < 0) continue;
      const last = this.stabbed.get(o); if (last !== undefined && now - last < (kw.contact_cooldown_ticks ?? 10)) continue;
      this.stabbed.set(o, now);
      const om = o.isPlayer ? w.player.motion : ((o as Mob).rootVehicle.knownSpeed);
      const rel = Math.max(0, mine - (lx * om[0] + ly * om[1] + lz * om[2]) * 20);
      const dmg = test(kw.damage_conditions, rel), kb = test(kw.knockback_conditions, rel), off = test(kw.dismount_conditions, rel);
      if (!dmg && !kb && !off) continue;
      // LivingEntity.stabAttack: the mob's own damage and the speed of the charge
      const amount = (this.def.attackDamage ?? 0) + Math.floor(rel * (kw.damage_multiplier ?? 1)), src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
      if (dmg) { if (o.isPlayer) w.hurtPlayer('mob', amount, src); else (o as Mob).hurt('mob', amount, src); }
      if (kb) { const k = 0.4, px = lx * k, pz = lz * k; if (o.isPlayer) w.launchPlayer?.(0.1, px, pz); else { const m = o as Mob; m.vx += px; m.vy += 0.1; m.vz += pz; } }
      // a rider struck hard enough falls off what it rides
      if (off) { if (o.isPlayer) w.dismountPlayer?.(); else if ((o as Mob).vehicle) w.dismount?.(o as Mob); }
      hit = true;
    }
    if (hit && kw.hit_sound) this.playSound(String(kw.hit_sound).replace('minecraft:', ''), 1, 1);
    for (const [o, t] of this.stabbed) if (now - t > 200) this.stabbed.delete(o);
  }
  /**
   * Mob.getAmbientSoundInterval: four seconds (monsters, villagers, bats), six for animals, golems and water creatures
   * (Animal, AbstractGolem, WaterAnimal), or the kind's own
   */
  ambientInterval(): number { const t = this.def.type; return this.def.ambientInterval ?? (this.def.monster || this.category === 'ambient' || t === 'villager' || t === 'wandering_trader' ? 80 : 120); }
  /** the MobCategory: the default is monster or creature */
  get category(): string { return this.def.category ?? (this.def.monster ? 'monster' : 'creature'); }
  /** Mob.removeWhenFarAway and persistence: animals stay, so does a mob that was named or picked something up */
  /** the mob is no longer ticked here (gone, or out of range): the sounds it keeps going stop */
  silence() {}
  /** WaterAnimal.handleAirSupply: out of the water the air runs out, two hearts a second after that (an axolotl: its own) */
  protected handleAirSupply(preAir: number) {
    if (!this.def.waterAnimal) return;
    if (this.alive && !this.inWater) { this.airSupply = preAir - 1; if (this.airSupply <= -20) { this.airSupply = 0; this.hurt('drown', 2); } }
    else this.airSupply = 300;
  }
  /** AgeableMob.ageBoundaryReached: a young one has grown up */
  protected ageBoundaryReached() {}
  despawns(): boolean { return (this.category !== 'creature' || !!this.data.jockey) && !this.data.persistent && !this.customPersistence() && !this.vehicle && !this.leash && this.data.leash === undefined && !(this.def.type === 'zombie_villager' && (this.data.convert !== undefined || this.data.cure !== undefined || (this.data.xp ?? 0) > 0)); }
  /** MobCategory.getDespawnDistance */
  despawnDistance(): number { return this.category === 'water_ambient' ? 64 : 128; }
  /**
   * Mob.checkDespawn (every mob, every tick): beyond the despawn distance one that may despawn vanishes at once, beyond 32 blocks
   * by chance once it has been idle a while; within 32 blocks of the player any mob counts as busy (it keeps strolling about)
   */
  protected checkDespawn(): boolean {
    // (on Peaceful the kinds that are not allowed there go at once)
    if (this.world.difficultyId() === 0 && NOT_IN_PEACEFUL.has(this.def.type)) { this.removed = true; return true; }
    const p = this.world.player, d = this.distSq(p.x, p.y, p.z), far = this.despawnDistance(), may = this.despawns();
    if (may && (d > far * far || (this.noActionTime > 600 && this.rnd.int(800) === 0 && d > 32 * 32))) { this.removed = true; return true; }
    if (d < 32 * 32) this.noActionTime = 0;
    return false;
  }
  /** LivingEntity.aiStep */
  protected aiStep() {
    if ((this.def.monster || this.def.sunSensitive) && this.alive) {
      // Monster.updateNoActionTime, and Mob.burnUndead for the ones that fear the sun
      const br = this.lightMagic();
      if (br > 0.5 && this.def.monster) this.noActionTime += 2;
      if (this.def.sunSensitive && br > 0.5 && this.world.monstersBurn() && this.rnd.float() * 30 < (br - 0.4) * 2 && !this.inWater && !this.world.inRain(this.x, this.y, this.z, this.y + this.height) && this.world.canSeeSky(Math.floor(this.x), Math.floor(this.eyeY), Math.floor(this.z))) {
        // a helmet (or a zombie horse's armour) takes the sun instead, and wears down
        if (this.def.sunSlot === 'body') { if (!this.sunShield(this.rnd.int(2))) this.fireTicks = Math.max(this.fireTicks, 160); }
        else if ((this.data.armor as (ItemStack | null)[] | undefined)?.[0]) this.wearOut(0, this.rnd.int(2));
        else this.fireTicks = Math.max(this.fireTicks, 160);
      }
    }
    if (this.noJumpDelay > 0) this.noJumpDelay--;
    if (Math.abs(this.vx) < 0.003) this.vx = 0; if (Math.abs(this.vz) < 0.003) this.vz = 0; if (Math.abs(this.vy) < 0.003) this.vy = 0;
    this.xxa *= f(0.98); this.zza *= f(0.98);
    if (!this.alive) { this.jumping = false; this.xxa = 0; this.zza = 0; }
    else if (!this.noAi) this.serverAiStep();
    // LivingEntity.aiStep (26.4): jumping where fluids matter, any fluid deeper than the jump threshold (on the ground; any
    // depth off it) lifts it (jumpInLiquid), else a jump off the ground
    if (this.jumping && this.affectedByFluids()) {
      const thr = this.onGround ? this.fluidJumpThreshold() : 0;
      // (the argument: lava is the only fluid it jumps in, MagmaCube.jumpInLiquid, 26.4)
      if (this.waterHeight > thr || this.lavaHeight > thr) this.jumpInLiquid(this.lavaHeight > thr && !(this.waterHeight > thr));
      else if (this.onGround && this.noJumpDelay === 0) { this.jumpFromGround(); this.noJumpDelay = 10; }
    } else this.noJumpDelay = 0;
    if (this.effects.has('slow_falling') || this.effects.has('levitation')) this.fallDistance = 0;
    // (LivingEntity.aiStep: a mob without AI does not travel, but the blocks it is in still act on it: applyEffectsFromBlocks)
    if (!this.noAi) this.travel(); else this.insideBlocks();
    this.applyFall();
    // AgeableMob and Animal (growing up: ageBoundaryReached; a young one a golden dandelion locked stays young)
    if (this.alive && !this.def.fixedAge) { if (this.age < 0) { if (!this.data.ageLocked && ++this.age === 0) { this.age = this.forcedAge; this.ageBoundaryReached(); } } else if (this.age > 0) this.age--; }
    this.ageLockTimer = this.ageLockParticles(this.ageLockTimer, this.data.ageLocked === true);
    if (this.age !== 0) this.inLove = 0;
    if (this.inLove > 0 && --this.inLove % 10 === 0) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
    this.def.aiStep?.(this);
    this.pushEntities();
    if (this.data.pickUpLoot) this.pickUpLoot();
    // LivingEntity.aiStep: water and rain hurt what is sensitive to them
    if (this.def.waterSensitive && this.alive && (this.inWater || this.world.inRain(this.x, this.y, this.z, this.y + this.height))) this.hurt('drown', 1);
  }
  /** entity event 67, LivingEntity.makeDrownParticles (26.4: from its eyes): eight bubbles as it runs out of air */
  drownParticles() {
    for (let i = 0; i < 8; i++) this.world.particle('bubble', this.x + (Math.random() - Math.random()), this.eyeY + (Math.random() - Math.random()), this.z + (Math.random() - Math.random()), this.vx, this.vy, this.vz);
  }
  /** LivingEntity.jumpInLiquid: a little upwards through water or lava */
  protected jumpInLiquid(_lava: boolean) { this.vy += f(0.04); }
  /** Entity.isSwimming (a drowned after its target under water) */
  swimmingNow(): boolean { return false; }
  /** LivingEntity.isAffectedByFluids (what flies through fluids as through air, a happy ghast, is not) */
  protected affectedByFluids(): boolean { return true; }
  /** Entity.isOnFire as the renderer sees it: the flames drawn over it */
  showsFire(): boolean { return this.remote ? (this.remoteFlags & 1) !== 0 : this.fireTicks > 0; }
  /** Mob.serverAiStep */
  protected serverAiStep() {
    this.noActionTime++;
    if ((this.tickCount + this.id) % 2 !== 0 && this.tickCount > 1) { this.targets.tickRunning(false); this.goals.tickRunning(false); } else { this.targets.tick(); this.goals.tick(); }
    if (!this.navPaused()) this.ownNav.tick();
    this.customServerAiStep();
    // (Mob.isLookControlActive, 26.4: not in the tick a command turned it)
    this.ownMoveCtl.tick(); if (!this.lookOff) this.lookCtl.tick();
    this.jumpControlTick();
  }
  /** a kind's navigation that holds still for a while (a bee at its flower) */
  protected navPaused(): boolean { return false; }
  /** Mob.customServerAiStep: work of a kind between the navigation and the controls */
  protected customServerAiStep() {}
  /** JumpControl.tick: a jump asked for in this tick happens */
  protected jumpControlTick() { this.jumping = this.jumpNext; this.jumpNext = false; }
  /** LivingEntity.pushEntities / Entity.push: overlapping mobs drift apart, and push against the player */
  protected pushEntities() {
    const b = this.box(), w = this.world;
    this.cramming(b);
    for (const o of w.mobs) {
      if (o === this || o.removed || o.id < this.id || (w.pushOk && !w.pushOk(this, o))) continue;
      const ob = o.box();
      if (!(b[0] < ob[3] && b[3] > ob[0] && b[1] < ob[4] && b[4] > ob[1] && b[2] < ob[5] && b[5] > ob[2])) continue;
      let xa = o.x - this.x, za = o.z - this.z, dd = Math.max(Math.abs(xa), Math.abs(za));
      if (dd < 0.01) continue;
      dd = Math.sqrt(dd); xa /= dd; za /= dd;
      const pow = Math.min(1 / dd, 1); xa *= pow * 0.05; za *= pow * 0.05;
      // Entity.push: a mob something rides is not pushed, nor one that is not pushable
      if (!this.isVehicle && this.pushable()) { this.vx -= xa; this.vz -= za; } if (!o.isVehicle && o.pushable()) { o.vx += xa; o.vz += za; }
    }
  }
  /**
   * LivingEntity.pushEntities: squeezed among more pushable things than the game rule max_entity_cramming allows (those that
   * ride something not counted), one tick in four it takes six points of cramming damage
   */
  protected cramming(b: number[]) {
    const w = this.world, max = w.rule('maxEntityCramming') as number;
    if (max <= 0 || !this.alive) return;
    let all = 0, free = 0;
    const touch = (q: number[]) => b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2];
    for (const o of w.mobs) if (o !== this && !o.removed && o.alive && o.pushable() && touch(o.box()) && (!w.pushOk || w.pushOk(this, o))) { all++; if (!o.vehicle) free++; }
    const p = w.player;
    if (p && w.playerPushable?.() && (!w.pushOk || w.pushOk(this, p)) && touch([p.x - p.width / 2, p.y, p.z - p.width / 2, p.x + p.width / 2, p.y + p.height, p.z + p.width / 2])) { all++; if (!w.playerRiding?.()) free++; }
    if (all > max - 1 && this.rnd.int(4) === 0 && free > max - 1) this.hurt('cramming', 6);
  }
  /** readAdditionalSaveData for the saved data of a structure's template (what a kind understands of it) */
  readNbt(_nbt: any) {}
  /**
   * Entity.load, then LivingEntity and Mob.readAdditionalSaveData: what the data of any mob may say when it is summoned with
   * some (or comes from a spawner's), before its own kind reads the rest
   */
  readBaseNbt(nbt: any) {
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const mo = nbt.Motion;
    if (Array.isArray(mo) && mo.length === 3) { const c = (v: unknown) => { const n = num(v) ?? 0; return Math.abs(n) > 10 ? 0 : n; }; this.vx = c(mo[0]); this.vy = c(mo[1]); this.vz = c(mo[2]); }
    const ro = nbt.Rotation;
    if (Array.isArray(ro) && ro.length === 2) { this.setRot(num(ro[0]) ?? 0); this.xRot = this.xRotO = Math.max(-90, Math.min(90, (num(ro[1]) ?? 0) % 360)); }
    if (num(nbt.Fire) !== undefined) this.fireTicks = nbt.Fire;
    if (nbt.Invulnerable) this.data.invulnerable = true;
    if (nbt.NoGravity) this.data.noGravity = true;
    if (nbt.Silent) this.data.silent = true;
    if (nbt.Glowing) this.data.glowing = true;
    if (nbt.CustomName !== undefined) { const n = plainText(nbt.CustomName); if (n) this.data.customName = n; }
    if (nbt.CustomNameVisible) this.data.nameVisible = true;
    // LivingEntity.readAdditionalSaveData: the attributes first (AttributeMap.load: what its kind does not have is passed over),
    // then the health, held to the max health they give
    if (Array.isArray(nbt.attributes)) {
      const a = this.attrs;
      for (const e of nbt.attributes) {
        if (!e || typeof e.id !== 'string') continue;
        const id = e.id.replace(/^minecraft:/, '');
        if (kindBase(this.def.type, id) === undefined) continue;
        if (num(e.base) !== undefined) a.base.set(id, e.base);
        a.mods.delete(id);
        if (Array.isArray(e.modifiers)) for (const md of e.modifiers) if (md && typeof md.id === 'string' && num(md.amount) !== undefined) a.add(id, md.id.includes(':') ? md.id : 'minecraft:' + md.id, { amount: md.amount, operation: typeof md.operation === 'string' ? md.operation : 'add_value' });
      }
      this.saveAttrs();
    }
    if (num(nbt.Health) !== undefined) this.health = Math.max(0, Math.min(nbt.Health, this.maxHealth));
    // (Waypoint.Icon: the style and colour it shows on the locator bar)
    const lb = nbt.locator_bar_icon;
    if (lb && typeof lb === 'object') {
      const style = typeof lb.style === 'string' ? (lb.style.includes(':') ? lb.style : 'minecraft:' + lb.style) : undefined, color = num(lb.color);
      if ((style && style !== 'minecraft:default') || color !== undefined) this.data.waypoint = { style: style === 'minecraft:default' ? undefined : style, color: color !== undefined ? color & 0xffffff : undefined };
    }
    if (nbt.PersistenceRequired) this.data.persistent = true;
    if (nbt.NoAI) this.data.noAi = true;
    if (nbt.CanPickUpLoot !== undefined) this.data.pickUpLoot = !!nbt.CanPickUpLoot;
    if (Array.isArray(nbt.active_effects)) for (const e of nbt.active_effects) if (e && typeof e.id === 'string') this.effects.add({ id: e.id.replace(/^minecraft:/, ''), dur: num(e.duration) ?? 1, amp: num(e.amplifier) ?? 0 });
    // Mob: equipment (EntityEquipment), each slot by its name
    const eq = nbt.equipment;
    if (eq && typeof eq === 'object') for (const slot of ['head', 'chest', 'legs', 'feet', 'mainhand', 'offhand', 'body'] as const) { const st = stackFromNbt(eq[slot]); if (st) this.equipNbt(slot, st); }
  }
  /** LivingEntity.setItemSlot for what the data puts on (a head item that is no armour is drawn as itself: CustomHeadLayer) */
  protected equipNbt(slot: 'head' | 'chest' | 'legs' | 'feet' | 'mainhand' | 'offhand' | 'body', st: ItemStack) {
    if (slot === 'mainhand') { this.hand = st.id; this.data.handStack = st; return; }
    // (the body slot: a wolf's armour, a happy ghast's harness)
    if (slot === 'body') { this.data.body = st; return; }
    if (slot === 'offhand') { this.data.offhand = st.id; this.data.offStack = st; return; }
    const ar = ((this.data.armor as (ItemStack | null)[] | undefined) ?? (this.data.armor = [null, null, null, null])) as (ItemStack | null)[];
    ar[{ head: 0, chest: 1, legs: 2, feet: 3 }[slot]] = st;
    if (slot === 'head' && !this.world.itemData.get(st.id, 'equippable')?.asset_id) this.data.head = st;
  }
  /** AgeableMob.ageLockParticleTimer: the two seconds after a golden dandelion */
  ageLockTimer = 0;
  /** AgeableMob.makeAgeLockedParticle: the sign of the change over its head every other tick while the timer runs */
  ageLockParticles(timer: number, locked: boolean): number {
    if (timer <= 0) return timer;
    if (timer % 2 === 0) this.world.particle(locked ? 'pause_mob_growth' : 'reset_mob_growth', this.x + (this.rnd.double() * 2 - 1) * this.width * 0.5, this.y + this.rnd.double() * this.height * 0.2 + this.height + (locked ? 0.2 : 0), this.z + (this.rnd.double() * 2 - 1) * this.width * 0.5, 0, 0, 0);
    return timer - 1;
  }
  /** AgeableMob.canUseGoldenDandelion: a young one that may be held young (not villagers or undead horses), not just after the last */
  canAgeLock(): boolean { return this.baby && this.ageLockTimer === 0 && this.def.ageable !== false && !this.def.fixedAge && !this.def.monster && !this.def.tags?.has('cannot_be_age_locked'); }
  /** AgeableMob.setAgeLockedData: locked or let go, its youth starts over */
  toggleAgeLock() { this.data.ageLocked = !this.data.ageLocked; this.age = -24000; this.ageLockTimer = 40; if (this.data.ageLocked) this.data.persistent = true; }
  /** Animal.canFallInLove: not while already in love */
  canFallInLove(): boolean { return this.inLove <= 0; }
  /** Animal.mobInteract: food makes an adult fall in love and a baby grow */
  interact(item: string | null): boolean {
    if (this.def.interact?.(this, item)) return true;
    if (!item || !this.world.inTag(item, this.def.food)) return false;
    if (this.age === 0 && this.canFallInLove()) { this.inLove = 600; this.playEatingSound(); for (let i = 0; i < 7; i++) this.world.particle('heart', this.x + (Math.random() * 2 - 1) * this.width, this.y + Math.random() * this.height + 0.5, this.z + (Math.random() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02); return true; }
    if (this.age < 0) { const secs = Math.trunc((-this.age / 20) * 0.1); this.age = Math.min(0, this.age + secs * 20); if (this.age === 0) this.ageBoundaryReached(); this.playEatingSound(); return true; }
    return false;
  }
  /** Animal.playEatingSound: most animals eat without a sound */
  protected playEatingSound() { const s = this.def.eatSound?.(this); if (s) this.playSound(s, 1, 1); }
  save(): any { return { t: this.def.type, p: [this.x, this.y, this.z], r: this.yRot, h: this.health, a: this.age, d: this.data, i: this.hand ?? undefined, f: this.fireTicks > 0 ? this.fireTicks : undefined, e: this.effects.list.size ? this.effects.save() : undefined }; }
}

/**
 * LevelEventHandler.singleBlockTeleportationParticles (level events 2015 to 2017): 128 portal particles strewn along the line
 * from the block a teleport went to back to the block it left
 */
export function teleportTrail(w: { particle(kind: string, x: number, y: number, z: number, xa?: number, ya?: number, za?: number): void }, ox: number, oy: number, oz: number, nx: number, ny: number, nz: number, rnd: { double(): number; float(): number }) {
  const fx = Math.floor(ox), fy = Math.floor(oy), fz = Math.floor(oz), tx = Math.floor(nx), ty = Math.floor(ny), tz = Math.floor(nz);
  for (let i = 0; i < 128; i++) {
    const d = rnd.double(), xa = (rnd.float() - 0.5) * 0.2, ya = (rnd.float() - 0.5) * 0.2, za = (rnd.float() - 0.5) * 0.2;
    w.particle('portal', tx + (fx - tx) * d + (rnd.double() - 0.5) + 0.5, ty + (fy - ty) * d + rnd.double() - 0.5, tz + (fz - tz) * d + (rnd.double() - 0.5) + 0.5, xa, ya, za);
  }
}

/** Mth.wrapDegrees */
function wrapDeg(a: number): number { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; }
/** Mth.rotLerp */
function rotLerp(t: number, a: number, b: number): number { return a + t * wrapDeg(b - a); }
