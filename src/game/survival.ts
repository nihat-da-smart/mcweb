// What makes the world a game: the player's inventory, health, hunger and air, mining with progress, block drops,
// item pickup, damage and death. One instance lives for the page; per world state is reset by attach().
import type { Game, Hit } from '../engine/game';
import { F } from '../shared/stateinfo';
import { EV_DROPS, EV_MENU, EV_BE_REMOVED, EV_BELL, EV_BED, EV_SPARKLE, EV_HIVE_FIRE } from '../sim/sim';
import { BlockEntities } from './blockentity';
import { Transfer } from './transfer';
import { Inventory, Items, type GameData, type ItemStack } from './items';
import { Loot, type Rng, type LootCtx } from './loot';
import { Entities, type ItemEntity } from './entities';
import { Orbs } from './xporbs';
import { Enchantments } from './enchant';
import { Recipes } from './recipes';
import { EffectHolder, EFFECT_ADDED_SOUNDS, EFFECT_PARTICLES, INSTANT_EFFECTS, potionEffects, type Effect } from './effects';
import { stewEffects } from './stew';
import type { MenuHost } from './menu';
import type { HurtSource, Mob } from './mobs/entity';
import { teleportTrail } from './mobs/entity';
import { attributeValue, type AttributeModifier } from '../shared/itemdata';
import { Attrs, sanitize } from './attributes';
import { noCollision } from './mobs/physics';
import { fluidProp, propsMatch } from '../gen/feat/rules';
import { fallOn, fallDamage, landingDust, powderSnowSound, gaussian, splashEffect } from './falls';
import type { GSource } from './vibrations';
import { StatsCounter } from './stats';
import { Bundles } from './bundles';
import { ARMOR_SLOTS, BYPASSES_ARMOR, BYPASSES_INVULNERABILITY, BYPASSES_SHIELD, IS_FIRE, IS_PROJECTILE, NO_KNOCKBACK, afterArmor, bowPower } from './combat';

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator';
export const GAME_MODES: GameMode[] = ['survival', 'creative', 'adventure', 'spectator'];
/** the port's names for kinds of damage that the damage type registry knows by another id */
const DAMAGE_IDS: Record<string, string> = { mob: 'mob_attack' };
/** DamageEffects: the sound a player makes when a kind of damage hurts them */
const EFFECT_SOUNDS: Record<string, string> = { hurt: 'entity.player.hurt', thorns: 'enchant.thorns.hit', drowning: 'entity.player.hurt_drown', burning: 'entity.player.hurt_on_fire', poking: 'entity.player.hurt_sweet_berry_bush', freezing: 'entity.player.hurt_freeze' };
/** an entry of the damage type registry (DamageType: its message, exhaustion, scaling, effects and kind of death message) */
export interface DamageTypeInfo { message_id?: string; exhaustion?: number; scaling?: string; effects?: string; death_message_type?: string }
/** the inventory slot of every equipment slot */
const EQUIPMENT: Record<string, number> = { feet: 36, legs: 37, chest: 38, head: 39, offhand: 40 };
/** ItemUseAnimation of the item in use */
export type UseKind = '' | 'eat' | 'bow' | 'block' | 'crossbow' | 'spear' | 'spyglass' | 'trident' | 'horn' | 'brush' | 'bundle';
/** CrossbowItem.DEFAULT_SOUNDS: the charging sounds when no enchantment has its own */
const XBOW_SOUNDS: { start?: string; mid?: string; end?: string } = { start: 'item.crossbow.loading_start', mid: 'item.crossbow.loading_middle', end: 'item.crossbow.loading_end' };
const noNs = (id: string) => id.replace(/^minecraft:/, '');
/** AbstractHorse: what counts as riding a horse (horse_one_cm) */
const HORSES = new Set(['horse', 'donkey', 'mule', 'llama', 'trader_llama', 'skeleton_horse', 'zombie_horse', 'camel', 'camel_husk']);
/**
 * DamageSource.getLocalizedDeathMessage: "death.attack." and the damage type's message id, with the one behind it (killer:
 * the one whose damage it was) or else the one with the credit for the kill (the ".player" form); the bad respawn point's
 * message with its link. (A blow or arrow of a mob no longer known is the generic message.)
 */
export function deathMessageOf(g: { uiAssets: { tr(k: string, ...a: (string | number)[]): string } }, d: DamageTypeInfo, type: string, me: string, killer: string, credit: string, item = ''): string {
  const tr = (k: string, ...a: string[]) => g.uiAssets.tr(k, ...a), key = 'death.attack.' + (d.message_id ?? 'generic');
  if (d.death_message_type === 'intentional_game_design') return tr('death.attack.badRespawnPoint.message', me, '[' + tr('death.attack.badRespawnPoint.link') + ']');
  if ((type === 'mob' || type === 'mob_attack_no_aggro' || type === 'arrow') && !killer) return tr('death.attack.generic', me);
  // (a hot sulfur cube is behind its heat: the ".player" form of the message names it)
  if (type === 'sulfur_cube_hot' && killer) return tr(key + '.player', me, killer);
  // (the ".item" form when the one behind it holds an item with a name of its own)
  if (killer) return item ? tr(key + '.item', me, killer, item) : tr(key, me, killer);
  return credit ? tr(key + '.player', me, credit) : tr(key, me);
}

const RARITY: Record<string, string> = { common: '', uncommon: '§e', rare: '§b', epic: '§d' };
/** ItemStack.getDisplayName: the name in brackets, in the colour of its rarity (a given name in italics) */
export function stackDisplay(g: Game, st: ItemStack): string {
  const ench = !!(st.ench && Object.keys(st.ench).length);
  let r = st.rarity ?? g.itemData.get(st.id, 'rarity') ?? 'common';
  if (ench) r = r === 'common' || r === 'uncommon' ? 'rare' : r === 'rare' ? 'epic' : r;
  const col = RARITY[r] ?? '';
  return col + '[' + (st.name !== undefined ? '§o' + st.name + '§r' + col : g.stackName(st)) + ']' + (col ? '§r' : '');
}
/** CombatEntry: a blow, with the climbable block or water the player fell from and how far they had fallen */
interface CombatEntry { type: string; src: HurtSource | null; damage: number; fallLocation: string | null; fallDistance: number }
/** FallLocation.blockToFallLocation */
function fallLocationOf(name: string, trapdoor: boolean): string {
  if (name === 'ladder' || trapdoor) return 'ladder';
  if (name === 'vine') return 'vines';
  if (name === 'weeping_vines' || name === 'weeping_vines_plant') return 'weeping_vines';
  if (name === 'twisting_vines' || name === 'twisting_vines_plant') return 'twisting_vines';
  return name === 'scaffolding' ? 'scaffolding' : 'other_climbable';
}

let selfRef: Survival | null = null;
const self = () => selfRef!;
/** a consumable's effect entry: { id, duration, amplifier, ambient, show_particles, show_icon } */
const effectOf = (x: any): Effect => ({ id: String(x.id).replace(/^minecraft:/, ''), dur: x.duration ?? 0, amp: x.amplifier ?? 0, ambient: !!x.ambient, particles: x.show_particles !== false, icon: x.show_icon !== false });
export class Survival {
  mode: GameMode = 'survival'; /** MultiPlayerGameMode.previousLocalPlayerMode: what F3+N and the switcher go back to */ previousMode: GameMode | null = null; gameData: GameData;
  /** PlayerEnderChestContainer */
  enderItems: (ItemStack | null)[] = new Array(27).fill(null);
  items: Items; inv: Inventory; loot!: Loot; entities!: Entities; orbs!: Orbs; bundles: Bundles;
  /** Player.takeXpDelay: an orb can be taken every other tick */
  takeXpDelay = 0;
  ench: Enchantments;
  /** Player.enchantmentSeed: the seed of the offers an enchanting table makes, changed by every enchanting */
  enchantSeed = (Math.random() * 2 ** 31) | 0;
  /** a random source for enchantment rolls */
  erand = { nextInt: (n: number) => Math.floor(Math.random() * n), nextFloat: () => Math.random() }; recipes: Recipes; host: MenuHost; blockEntities: BlockEntities; transfer: Transfer;
  private rng: Rng = { nextFloat: () => Math.random(), nextInt: (n) => Math.floor(Math.random() * n) };
  // LivingEntity / Player state
  health = 20; food = 20; saturation = 5; exhaustion = 0; private foodTimer = 0; air = 300;
  /** the status effects on the player, and the extra hearts of absorption */
  absorption = 0;
  effects = new EffectHolder({
    get health() { return self().health; }, set health(v: number) { self().health = v; },
    get maxHealth() { return self().maxHealth; }, undead: false,
    hurt: (type, amount, src) => { this.hurt(type, amount, src ?? null); }, heal: (n) => this.heal(n),
    exhaust: (n) => this.exhaust(n), feed: (food, sat) => this.eat(food, sat),
    get absorption() { return self().absorption; }, set absorption(v: number) { self().absorption = Math.max(0, Math.min(v, self().maxAbsorption)); },
    // (MobEffect.createParticleOptions: the omens, wind charged, weaving, oozing, infested and freezing have particles of their
    // own, not tinted)
    particle: (id, color, ambient) => { const g = this.game, p = g.player, own = EFFECT_PARTICLES[id]; g.effects.spawn(own ?? 'entity_effect', p.x + (Math.random() * 2 - 1) * 0.3, p.y + Math.random() * p.height, p.z + (Math.random() * 2 - 1) * 0.3, 1, 1, 1, own ? undefined : [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, ambient ? 0.15 : 1]); },
    added: (id) => { const s = EFFECT_ADDED_SOUNDS[id]; if (s) { const p = this.game.player; this.game.sounds.play(s, 1, 1, [p.x, p.y, p.z]); } },
    special: (id, amp) => this.omenTick(id, amp),
    freeze: (n) => this.freezeForTicks(n),
  });
  /** Player.raidOmenPosition: where the Raid Omen was taken up (the raid starts there when it runs out) */
  raidOmenPos: number[] | null = null;
  /**
   * BadOmenMobEffect.applyEffectTick: in a village (not in Peaceful or as a spectator) Bad Omen turns into thirty seconds
   * of Raid Omen of its level, unless a raid there is already as strong as it gets; RaidOmenMobEffect: as it runs out the
   * raid starts (or grows) where it began
   */
  private omenTick(id: string, amp: number): boolean {
    const g = this.game, p = g.player, x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
    if (this.spectator) return true;
    if (id === 'bad_omen') {
      if (!g.raids.isVillage(x, y, z)) return true;
      const r = g.raids.raidAt(x, y, z);
      if (r && r.omenLevel >= r.maxOmen) return true;
      this.effects.add({ id: 'raid_omen', dur: 600, amp });
      this.raidOmenPos = [x, y, z];
      return false;
    }
    if (id === 'raid_omen' && this.raidOmenPos) { g.raids.createOrExtend(this.raidOmenPos); this.raidOmenPos = null; return false; }
    return true;
  }
  /** the max health attribute: twenty, four more per level of health boost */
  /** the max_health attribute (health boost adds four a level: MobEffect.addAttributeModifier) */
  get maxHealth(): number { return this.attribute('max_health', 20); }
  /** the player's own part of its attributes: base values set by /attribute and the modifiers added (AttributeMap) */
  attrs = new Attrs();
  /** the max absorption attribute */
  get maxAbsorption(): number { const a = this.effects.amp('absorption'); return a >= 0 ? 4 * (a + 1) : 0; }
  hurtTime = 0; hurtDuration = 0; private invulnerableTime = 0; private lastHurt = 0; dead = false; deathTime = 0; deathMessage = '';
  /** Player.hurtDir: where the last blow that pushed the player came from, in degrees from the view (the damage tilt) */
  hurtDir = 0;
  fireTicks = 0; private tickCount = 0;
  /** Entity.ticksFrozen (powder snow: fully frozen at 140) and isInPowderSnow */
  ticksFrozen = 0; inPowderSnow = false;
  /** Entity.extinguishSoundCooldown (26.4): the hiss of a fire put out is heard at most once a second */
  private extinguishCooldown = 0;
  /** Entity.playEntityOnFireExtinguishedSound (26.4): not again within a second */
  extinguishedSound() {
    if (this.extinguishCooldown > 0) return;
    this.extinguishCooldown = 20;
    const p = this.game.player; this.game.sounds.play('entity.generic.extinguish_fire', 0.7, 1.6 + (Math.random() - Math.random()) * 0.4, [p.x, p.y, p.z]);
  }
  /** Entity.getPercentFrozen */
  get percentFrozen(): number { return Math.fround(Math.min(this.ticksFrozen, 140) / 140); }
  /** LivingEntity.canFreeze: not a spectator, and nothing of leather worn */
  /**
   * LivingEntity.canFreeze: not a spectator, nor one wearing something of freeze_immune_wearables (leather); then
   * Entity.canFreeze (26.4): not while on fire
   */
  canFreeze(): boolean {
    if (this.spectator) return false;
    for (const slot of [36, 37, 38, 39]) { const it = this.inv.items[slot]; if (it && this.items.inTag(it.id, 'freeze_immune_wearables')) return false; }
    return !(this.fireTicks > 0);
  }
  /** Entity.freezeForTicks: powder snow and the freezing effect add to the cold, up to fully frozen */
  freezeForTicks(n: number) { if (this.canFreeze()) this.ticksFrozen = Math.min(140, this.ticksFrozen + n); }
  /** Player.attackStrengthTicker: ticks since the last swing, a miss or a change of the item in the main hand */
  attackTicker = 0; private lastMain: ItemStack | null = null; private lastMainId: string | null = null;
  /** ItemCooldowns: the tick a cooldown started and ends at, by item */
  private cooldowns = new Map<string, [number, number]>();
  /** what sat in the armour slots and the off hand a tick ago (LivingEntity.onEquipItem plays the equip sound) */
  private worn: (ItemStack | null)[] = [null, null, null, null, null]; private wornKnown = false;
  /** LivingEntity.invulnerableTime: counts down from 20 after a hit */
  get hurtCooldown() { return this.invulnerableTime; }
  /** health shown by the HUD blink logic (Gui.displayHealth), the game time until which hearts blink, the last health */
  xpLevel = 0; xpProgress = 0; xpTotal = 0;
  /** ServerStatsCounter: the player's statistics */
  readonly stats = new StatsCounter();
  /** the statistic time_since_rest: ticks since the player last lay in a bed or died (phantoms come after three days) */
  get timeSinceRest(): number { return this.stats.get('custom', 'time_since_rest'); }
  set timeSinceRest(v: number) { this.stats.set('custom', 'time_since_rest', v); }
  // MultiPlayerGameMode
  destroying = false; destroyX = 0; destroyY = 0; destroyZ = 0; destroyFace = 0; destroyProgress = 0; private destroyTicks = 0; destroyDelay = 0; private destroyingItem: ItemStack | null = null; private destroyStart = 0;
  constructor(private game: Game, private data: GameData) {
    selfRef = this;
    this.gameData = data;
    // ServerPlayer.onEffectAdded, onEffectUpdated, onEffectsRemoved: EFFECTS_CHANGED
    this.effects.onChange = (source) => game.advancements.effectsChanged(source);
    this.items = new Items(game.itemData, data.itemTags); this.bundles = new Bundles(this.items);
    this.ench = new Enchantments(data as never, this.items);
    this.inv = new Inventory(this.items, () => this.creative);
    this.recipes = new Recipes(data, this.items);
    this.recipes.mapScale = (st) => game.maps?.of(st)?.scale ?? -1;
    this.recipes.curse = (id) => this.ench.inTag(id, 'curse');
    this.blockEntities = new BlockEntities(game);
    this.transfer = new Transfer(game);
    this.host = { items: this.items, inventory: this.inv, give: (s) => this.inv.add(s), drop: (s, thrown) => { const r = this.game.remote; if (r) { if (this.creative && r.boxes.creativeShown()) r.boxes.creativeDrop(s); return; } this.throwItem(s, false, thrown); }, creative: () => this.creative,
      // (on a server the statistics, the advancements and what a crafted map becomes are the server's: LocalPlayer.awardStat does nothing)
      bound: (s) => this.ench.has(s, 'prevent_armor_change'), crafted: (s) => { if (!game.remote) game.maps?.postProcess(s); }, stat: (t, id, n) => { if (!game.remote) this.stats.award(t, id, n); }, get adv() { return game.remote ? undefined : game.advancements; },
      // ResultContainer.setRecipeUsed: with limited crafting only the recipes the player knows make anything
      canUseRecipe: (id) => !game.rules.limitedCrafting || this.recipes.isSpecial(id) || game.advancements.recipes.has(id),
      bundles: this.bundles, sound: (k, v, p) => { const pl = game.player; game.sounds.play(k, v, p, [pl.x, pl.y, pl.z]); } };
  }
  get creative() { return this.mode === 'creative'; }
  get spectator() { return this.mode === 'spectator'; }
  /** Abilities.mayBuild: adventure players and spectators change no blocks */
  get mayBuild() { return this.mode === 'survival' || this.mode === 'creative'; }
  /** Abilities.invulnerable */
  get invulnerable() { return this.mode === 'creative' || this.mode === 'spectator'; }
  /** LivingEntity.isUsingItem */
  get usingItem() { return this.useRemaining > 0; }
  /** RecipeManager after a reload: the recipes built again from the data, and what was built of them */
  recipesChanged() {
    const old = this.recipes;
    this.recipes = new Recipes(this.gameData, this.items);
    this.recipes.mapScale = old.mapScale; this.recipes.curse = old.curse;
    this.blockEntities.recipesChanged();
    this.game.recipeBook.reload();
  }
  /** a world was opened: fresh entity list, loot tables bound to its blocks */
  attach() {
    const g = this.game;
    this.loot = new Loot(this.data, g.blocks, g.info, this.items, this.rng, (x, y, z) => g.world.getState(x, y, z), g.worldgen.blockTags);
    // explorer maps in chests (the world's maps make them)
    this.loot.explore = (st, d, dec, z, r, x, y, zz) => g.maps.explore(st, d, dec, z, r, x, y, zz);
    // furnace_smelt in loot tables: animals that die burning drop cooked meat
    this.loot.smelt = (id) => this.blockEntities.cookingRecipe('furnace', id)?.result.id ?? null;
    // copy_components from the block entity (a shulker box's contents, a container's name)
    this.loot.blockEntityAt = (x, y, z) => { const e = this.blockEntities.get(x, y, z); if (e?.lootTable) this.blockEntities.ensure(x, y, z); return e; };
    this.loot.ench = this.ench;
    // the conditions and number providers the loot code leaves to the game's predicates (weather, time, scores, storage,
    // environment attributes, value checks), with the loot's origin and score holders
    const lctx = (c: LootCtx) => ({ origin: [c.x + (c.mob ? 0 : 0.5), c.y + (c.mob ? 0 : 0.5), c.z + (c.mob ? 0 : 0.5)] as [number, number, number], state: c.state, tool: c.tool, holder: c.holder ?? (c.mob ? null : g.playerName), targetHolder: c.killerHolder ?? null });
    this.loot.predicate = (cond, c) => g.advancements.cond(cond, lctx(c));
    this.loot.number = (p, c, int) => g.advancements.num(p, lctx(c), int);
    this.entities = new Entities(g.sim, this.items, this.rng, g.player);
    this.orbs = new Orbs(g.sim, this.rng, g.player); this.takeXpDelay = 0;
    this.entities.blockDrops = this.orbs.blockDrops = () => g.rules.blockDrops;
    // ItemEntity.playerTouch: the sound, and the picked_up statistic of what went into the inventory
    // (LivingEntity.take with the count it had: the stack flies to the player as it was; ITEM_PICKED_UP counts all of it)
    this.entities.onPickup = (e, n) => {
      const before = e.stack.count + n;
      g.sounds.play('entity.item.pickup', 0.2, (Math.random() - Math.random()) * 1.4 + 2.0, [e.x, e.y, e.z]);
      g.pickedUp({ kind: 'item', e, count: before }, g.player);
      this.stats.award('picked_up', e.stack.id, before);
      // ServerPlayer.onItemPickup: THROWN_ITEM_PICKED_UP_BY_PLAYER with whoever threw it (the whole stack when all of it was taken)
      const by = e.thrower ? g.player : e.owner; if (by) g.advancements.itemEntity('thrown_item_picked_up_by_player', { ...e.stack, count: e.stack.count > 0 ? e.stack.count : before }, g.advancements.ent(by));
    };
    // a stack that lands, or lies on a sculk sensor or shrieker (ItemEntity: wool dampens; the thrower is its owner)
    const itemSrc = (e: ItemEntity) => ({ thing: 'item' as const, owner: e.thrower ? g.mobs.player : null, dampens: this.items.inTag(e.stack.id, 'dampens_vibrations'), gone: () => e.dead });
    this.entities.onLand = (e) => g.vibes.post('hit_ground', e.x, e.y, e.z, itemSrc(e), g.world.getState(Math.floor(e.x), Math.floor(e.y - 1.0e-5), Math.floor(e.z)));
    this.entities.onSplash = (e, surface) => splashEffect(g, e.x, e.y, e.z, e.vx, e.vy, e.vz, 0.25, 0.2, 'entity.generic.splash', 'entity.generic.splash', itemSrc(e), surface);
    this.entities.onBounce = (e) => g.vibes.post('bounce', e.x, e.y, e.z, itemSrc(e));
    this.entities.onHurt = (e, by) => g.vibes.post('entity_damage', e.x, e.y, e.z, (by as GSource | null) ?? null);
    // Entity.handlePortal for an experience orb
    this.orbs.onPortal = (o) => g.portals.entityTick({ x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz, yaw: 0, width: 0.5, height: 0.5, box: [o.x - 0.25, o.y, o.z - 0.25, o.x + 0.25, o.y + 0.5, o.z + 0.25], place: (x, y, z) => { o.x = o.ox = x; o.y = o.oy = y; o.z = o.oz = z; } },
      o.portalCooldown ?? 0, (n) => { o.portalCooldown = n; }, true, 'orb', () => ({ v: o.value, c: o.count, a: o.age }), () => { o.dead = true; });
    // Entity.handlePortal for a stack (no transition time, 300 ticks of cooldown after)
    this.entities.onPortal = (e) => g.portals.entityTick({ x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, yaw: 0, width: 0.25, height: 0.25, box: [e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125], place: (x, y, z) => { e.x = e.ox = x; e.y = e.oy = y; e.z = e.oz = z; } },
      e.portalCooldown ?? 0, (n) => { e.portalCooldown = n; }, !e.dead, 'item', () => ({ s: e.stack, age: e.age, pd: e.pickupDelay }), () => { e.dead = true; });
    this.entities.onStand = (e) => g.sculk.stepOn(Math.floor(e.x), Math.floor(e.y - 0.2), Math.floor(e.z), itemSrc(e), e.x, e.y, e.z);
    g.sim.playerStat = (id) => this.stats.custom(id);
    g.sim.onLoot = (table, state, x, y, z) => { for (const s of this.loot.table(table, { state, x, y, z, tool: this.inv.held, entity: true })) this.entities.popResource(x, y, z, s); };
    this.blockEntities.clear(); this.enderItems.fill(null); g.special.clear();
    // saved with a chunk: its block entities, and the blocks that pistons were moving in it
    g.world.packExtra = (c) => {
      const be = this.blockEntities.pack(c.cx, c.cz), moving = g.sim.pistons.pack(c.cx, c.cz);
      const carts = g.carts ? g.carts.carts.pack(c.cx, c.cz) : [];
      if (!moving && !carts.length) return be;
      const out: any[] = [...(be ?? [])]; if (moving) out.push({ pistons: moving }); if (carts.length) out.push({ carts });
      return out;
    };
    g.world.onRestoreExtra = (_c, extra) => {
      if (!Array.isArray(extra)) return;
      for (const e of extra) if (e && Array.isArray(e.pistons)) g.sim.pistons.unpack(e.pistons);
      for (const e of extra) if (e && Array.isArray(e.carts)) g.carts?.carts.unpack(e.carts);
      this.blockEntities.restore(extra);
    };
    const unload = g.world.onUnload; g.world.onUnload = (c) => { unload(c); this.blockEntities.dropChunk(c.cx, c.cz); g.carts?.carts.dropChunk(c.cx, c.cz); };
    this.reset(); this.inv.clear(); this.inv.selected = 0;
    this.destroying = false; this.destroyDelay = 0;
    g.player.onLand = (dist, state, shift) => this.landed(dist, state, shift);
    // ServerPlayer.jumpFromGround: the jump statistic, and the exhaustion of a jump (more for a sprinting one)
    g.player.onJump = () => { this.stats.custom('jump'); this.exhaust(g.player.sprinting ? 0.2 : 0.05); };
    this.applyMode();
  }
  private reset() {
    this.health = 20; this.food = 20; this.saturation = 5; this.exhaustion = 0; this.foodTimer = 0; this.air = 300; this.effects.clear(); this.absorption = 0;
    this.hurtTime = 0; this.invulnerableTime = 0; this.lastHurt = 0; this.dead = false; this.deathTime = 0; this.fireTicks = 0; this.ticksFrozen = 0;
    this.attackTicker = 0; this.cooldowns.clear(); this.hurtDir = 0; this.wornKnown = false;
  }
  setMode(m: GameMode) {
    if (m !== this.mode) this.previousMode = this.mode; this.mode = m; this.applyMode();
    // (ServerPlayer.setGameMode: a spectator lets go of the parrots; anyone else sees through their own eyes again)
    if (m === 'spectator') this.game.mobs?.releaseShoulders?.(); else this.game.setCamera?.(null);
  }
  /** GameType.updatePlayerAbilities */
  private applyMode() {
    const p = this.game.player; if (!p) return;
    p.mayFly = this.creative || this.spectator; p.spectator = this.spectator;
    if (this.spectator) p.flying = true; else if (!this.creative) p.flying = false;
    if (!this.spectator) p.flySpeed = Math.fround(0.05);
    this.stopDestroy(); this.stopUse();
  }
  /** the swap key (ServerGamePacketListenerImpl, SWAP_ITEM_WITH_OFFHAND): the held stack and the off hand change places */
  swapOffhand() {
    if (this.dead) return;
    const it = this.inv.items, sel = this.inv.selected, off = it[40];
    it[40] = it[sel]; it[sel] = off; this.stopUse();
  }
  /** ServerPlayer.postEffects: the post effects /posteffect put over the player's view, in the order added */
  postEffects: string[] = [];
  /** LivingEntity.locatorBarIcon: how the player shows on the locator bar of others (kept through death) */
  waypointIcon: { style?: string; color?: number } = {};
  /** ServerPlayer.shoulderEntityLeft and shoulderEntityRight: the saved parrots on the shoulders, and when the last one sat down */
  shoulder: [any, any] = [null, null]; shoulderSince = 0;
  save(): unknown {
    return { sh: this.shoulder[0] || this.shoulder[1] ? this.shoulder : undefined, eff: this.effects.save(), abs: this.absorption || undefined, rest: this.timeSinceRest, st: this.stats.toJSON(), mode: this.mode, prev: this.previousMode ?? undefined, inv: this.inv.toJSON(), sel: this.inv.selected, health: this.health, food: this.food, sat: this.saturation, exh: this.exhaustion, air: this.air, fire: this.fireTicks, frz: this.ticksFrozen || undefined,
      xp: [this.xpLevel, this.xpProgress, this.xpTotal], score: this.score || undefined, ld: this.lastDeath ?? undefined, wst: this.game.sculk.saveTracker(), items: this.entities.save(), orbs: this.orbs.save(), es: this.enchantSeed, dead: this.dead, ender: this.enderItems.some((i) => i) ? this.enderItems : undefined, rop: this.raidOmenPos ?? undefined, at: this.attrs.empty ? undefined : this.attrs.save(), pe: this.postEffects.length ? this.postEffects : undefined, wi: this.waypointIcon.style !== undefined || this.waypointIcon.color !== undefined ? this.waypointIcon : undefined };
  }
  load(o: any) {
    if (!o) return;
    this.raidOmenPos = Array.isArray(o.rop) ? o.rop : null;
    this.attrs.load(o.at);
    this.postEffects = Array.isArray(o.pe) ? o.pe.filter((s: unknown) => typeof s === 'string') : [];
    this.waypointIcon = o.wi && typeof o.wi === 'object' ? { style: typeof o.wi.style === 'string' ? o.wi.style : undefined, color: typeof o.wi.color === 'number' ? o.wi.color : undefined } : {};
    if (GAME_MODES.includes(o.mode)) this.mode = o.mode;
    this.previousMode = GAME_MODES.includes(o.prev) ? o.prev : null;
    this.inv.load(o.inv); this.inv.selected = o.sel ?? 0;
    // (worlds from before the statistics kept only the time since the last rest)
    this.stats.load(o.st); if (!o.st) this.timeSinceRest = o.rest ?? 0;
    this.effects.load(o.eff); this.absorption = o.abs ?? 0;
    this.health = o.health ?? 20; this.food = o.food ?? 20; this.saturation = o.sat ?? 5; this.exhaustion = o.exh ?? 0; this.air = o.air ?? 300; this.fireTicks = o.fire ?? 0; this.ticksFrozen = o.frz ?? 0;
    if (Array.isArray(o.xp)) [this.xpLevel, this.xpProgress, this.xpTotal] = o.xp;
    this.score = typeof o.score === 'number' ? o.score : 0;
    this.lastDeath = o.ld && typeof o.ld.dim === 'string' && Array.isArray(o.ld.pos) ? { dim: o.ld.dim, pos: [o.ld.pos[0], o.ld.pos[1], o.ld.pos[2]] } : null;
    this.game.sculk.loadTracker(o.wst);
    this.entities.load(o.items);
    this.orbs.load(o.orbs);
    if (typeof o.es === 'number') this.enchantSeed = o.es;
    this.shoulder = Array.isArray(o.sh) ? [o.sh[0] ?? null, o.sh[1] ?? null] : [null, null];
    if (Array.isArray(o.ender)) for (let i = 0; i < 27; i++) this.enderItems[i] = o.ender[i] ?? null;
    // a player who left the world dead is still dead (the death screen comes back)
    if (o.dead || this.health <= 0) { this.dead = true; this.health = 0; this.deathTime = 20; this.deathMessage = ''; }
    this.applyMode();
  }

  /** Entity.kill (the /kill command): damage that nothing shields from */
  kill() {
    if (this.dead) return;
    if (this.game.sleep.sleeping) this.game.sleep.stop(true);
    this.health = 0; this.die('generic_kill');
  }
  // ---------------- experience (Player.giveExperiencePoints)
  private xpNeeded(): number { const l = this.xpLevel; return l >= 30 ? 112 + (l - 30) * 9 : l >= 15 ? 37 + (l - 15) * 5 : 7 + l * 2; }
  /** Player.getXpNeededForNextLevel */
  xpForLevel(): number { return this.xpNeeded(); }
  /** Player.giveExperienceLevels */
  addLevels(n: number) {
    this.xpLevel = Math.min(Math.max(this.xpLevel + n, -2147483648), 2147483647);
    if (this.xpLevel < 0) { this.xpLevel = 0; this.xpProgress = 0; this.xpTotal = 0; }
    const g = this.game, p = g.player;
    if (n > 0 && this.xpLevel % 5 === 0) g.sounds.play('entity.player.levelup', Math.min(this.xpLevel > 30 ? 1 : this.xpLevel / 30, 1) * 0.75, 1, [p.x, p.y, p.z]);
  }
  /** Player.score: the experience points gained since the last respawn (shown on the death screen) */
  score = 0;
  /** Player.getLastDeathLocation: where the player last died (the recovery compass points there) */
  lastDeath: { dim: string; pos: [number, number, number] } | null = null;
  /** Player.giveExperiencePoints without the pickup sound (the /experience command) */
  addPoints(n: number) {
    this.score = (this.score + n) | 0;
    this.xpProgress += n / this.xpNeeded(); this.xpTotal = Math.min(Math.max(this.xpTotal + n, 0), 2147483647);
    while (this.xpProgress < 0) { const f = this.xpProgress * this.xpNeeded(); if (this.xpLevel > 0) { this.addLevels(-1); this.xpProgress = 1 + f / this.xpNeeded(); } else { this.addLevels(-1); this.xpProgress = 0; } }
    while (this.xpProgress >= 1) { this.xpProgress = (this.xpProgress - 1) * this.xpNeeded(); this.addLevels(1); this.xpProgress /= this.xpNeeded(); }
  }
  /** ServerPlayer.setExperienceLevels and setExperiencePoints */
  setLevels(n: number) { this.xpLevel = n; }
  setPoints(n: number) { const need = this.xpNeeded(), max = (need - 1) / need; this.xpProgress = Math.min(Math.max(n / need, 0), max); }
  giveXp(amount: number) {
    if (amount <= 0) return;
    const g = this.game, p = g.player;
    this.score = (this.score + amount) | 0;
    this.xpProgress += amount / this.xpNeeded(); this.xpTotal += amount;
    g.sounds.play('entity.experience_orb.pickup', 0.1, (Math.random() - Math.random()) * 0.35 + 0.9, [p.x, p.y, p.z]);
    while (this.xpProgress >= 1) {
      this.xpProgress = (this.xpProgress - 1) * this.xpNeeded(); this.xpLevel++; this.xpProgress /= this.xpNeeded();
      if (this.xpLevel % 5 === 0) g.sounds.play('entity.player.levelup', Math.min(this.xpLevel > 30 ? 1 : this.xpLevel / 30, 1) * 0.75, 1, [p.x, p.y, p.z]);
    }
  }

  // ---------------- food (FoodData) and health
  exhaust(amount: number) { if (!this.invulnerable) this.exhaustion = Math.min(this.exhaustion + amount, 40); }
  heal(amount: number) { if (this.health > 0) this.health = Math.min(this.health + amount, this.maxHealth); }
  eat(nutrition: number, saturation: number) { this.food = Math.min(Math.max(nutrition + this.food, 0), 20); this.saturation = Math.min(Math.max(saturation + this.saturation, 0), this.food); }
  private tickFood() {
    const diff = this.game.difficulty;
    // ServerPlayer.tickRegeneration: on Peaceful health, saturation and food come back by themselves
    if (diff === 0 && this.game.rules.naturalRegeneration) {
      if (this.tickCount % 20 === 0) { if (this.health < this.maxHealth) this.heal(1); if (this.saturation < 20) this.saturation += 1; }
      if (this.tickCount % 10 === 0 && this.food < 20) this.food++;
    }
    if (this.exhaustion > 4) {
      this.exhaustion -= 4;
      // (no hunger on Peaceful)
      if (this.saturation > 0) this.saturation = Math.max(this.saturation - 1, 0); else if (diff !== 0) this.food = Math.max(this.food - 1, 0);
    }
    // game rule natural_health_regeneration
    const hurt = this.health > 0 && this.health < 20 && this.game.rules.naturalRegeneration;
    if (this.saturation > 0 && hurt && this.food >= 20) {
      if (++this.foodTimer >= 10) { const spent = Math.min(this.saturation, 6); this.heal(spent / 6); this.exhaust(spent); this.foodTimer = 0; }
    } else if (this.food >= 18 && hurt) {
      if (++this.foodTimer >= 80) { this.heal(1); this.exhaust(6); this.foodTimer = 0; }
    } else if (this.food <= 0) {
      // starving stops at five hearts on Easy, at half a heart on Normal, never on Hard
      if (++this.foodTimer >= 80) { if (this.health > 10 || diff === 3 || (this.health > 1 && diff === 2)) this.hurt('starve', 1); this.foodTimer = 0; }
    } else this.foodTimer = 0;
  }
  // ---------------- attributes and equipment
  /** LivingEntity.getAttributeValue: the base value with the modifiers of everything held and worn */
  attribute(type: string, base: number): number {
    const it = this.inv.items, d = this.game.itemData, mods: AttributeModifier[] = [];
    const add = (slot: string, st: ItemStack | null) => { if (st) { for (const m of d.modifiers(st.id, type, slot)) mods.push(m); for (const m of this.ench.attributeMods(st, slot, type)) mods.push(m); } };
    add('mainhand', it[this.inv.selected]); add('offhand', it[40]);
    for (let i = 0; i < 4; i++) add(ARMOR_SLOTS[i], it[36 + i]);
    // the modifiers of the status effects (MobEffect.addAttributeModifier)
    const e = this.effects, lv = (id: string) => e.amp(id) + 1;
    if (type === 'max_health') { if (lv('health_boost')) mods.push({ type, amount: 4 * lv('health_boost'), operation: 'add_value' }); }
    // (ServerPlayer.updatePlayerAttributes: creative players reach half a block further, and two blocks further for entities)
    else if (type === 'block_interaction_range') { if (this.creative) mods.push({ type, amount: 0.5, operation: 'add_value' }); }
    else if (type === 'entity_interaction_range') { if (this.creative) mods.push({ type, amount: 2, operation: 'add_value' }); }
    else if (type === 'attack_damage') { if (lv('strength')) mods.push({ type, amount: 3 * lv('strength'), operation: 'add_value' }); if (lv('weakness')) mods.push({ type, amount: -4 * lv('weakness'), operation: 'add_value' }); }
    else if (type === 'attack_speed') { if (lv('haste')) mods.push({ type, amount: 0.1 * lv('haste'), operation: 'add_multiplied_total' }); if (lv('mining_fatigue')) mods.push({ type, amount: -0.1 * lv('mining_fatigue'), operation: 'add_multiplied_total' }); }
    else if (type === 'safe_fall_distance') { if (lv('jump_boost')) mods.push({ type, amount: lv('jump_boost'), operation: 'add_value' }); }
    else if (type === 'luck') { if (lv('luck')) mods.push({ type, amount: lv('luck'), operation: 'add_value' }); if (lv('unluck')) mods.push({ type, amount: -lv('unluck'), operation: 'add_value' }); }
    // (and what the location effects of enchantments have on: soul speed)
    for (const list of this.locAttrs.values()) for (const m of list) if (m.type === type) mods.push(m);
    // (the player's own: a base set apart, the modifiers added by /attribute; then RangedAttribute.sanitizeValue)
    const own = this.attrs.base.get(type);
    for (const m of this.attrs.modsOf(type)) mods.push({ type, amount: m.amount, operation: m.operation });
    return sanitize(type, attributeValue(own ?? base, mods));
  }
  // ---------------- enchantments that follow the player about (Enchantment.runLocationChangedEffects, Enchantment.tick)
  /** the location_changed entries that are on, by slot and enchantment */
  private locActive = new Map<string, Set<number>>();
  /** the attribute modifiers those effects added (EnchantmentAttributeEffect), by slot, enchantment and entry */
  private locAttrs = new Map<string, { type: string; amount: number; operation: string }[]>();
  /** the block position and the stacks the location effects last ran for */
  private locPos = ''; private locStacks: (ItemStack | null)[] = []; private locTags = false;
  /** the player as the location and tick effects see it */
  private selfCtx() {
    const g = this.game, p = g.player;
    return { onGround: p.onGround, vehicle: !!p.vehicle, flying: p.flying || p.fallFlying, movedBy: g.blocks.name(g.world.getState(Math.floor(p.x), Math.floor(p.y - 0.500001), Math.floor(p.z))), hSpeed: Math.hypot(p.x - p.ox, p.z - p.oz), tick: this.tickCount };
  }
  /** a new block position, or a change in what is worn (which stops the effects of what came off): the location effects run */
  private locationEffects(force = false) {
    const g = this.game, p = g.player, eq = this.equipped(), pos = Math.floor(p.x) + ',' + Math.floor(p.y) + ',' + Math.floor(p.z);
    // (the block tags movement_affected_by looks in)
    if (!this.locTags) { this.locTags = true; this.ench.blockTags = Object.fromEntries(Object.entries(g.worldgen.blockTags as Record<string, string[]>).map(([k, v]) => [k.replace(/^minecraft:/, ''), v])); }
    let changed = force || pos !== this.locPos;
    for (let i = 0; i < eq.length; i++) if (eq[i][0] !== this.locStacks[i]) { this.stopLocationEffects(eq[i][1]); this.locStacks[i] = eq[i][0]; changed = true; }
    if (!changed) return;
    this.locPos = pos;
    const self = this.selfCtx();
    for (const [s, slot] of eq) for (const [id, l, list] of this.ench.slotEffects(s, slot, 'location_changed')) {
      const key = slot + '/' + id; let on = this.locActive.get(key);
      list.forEach((e, i) => {
        const was = !!on?.has(i);
        if (this.ench.cond(e.requirements, l, { self, active: was }, this.erand)) {
          if (!was) { on ??= new Set(); on.add(i); this.locActive.set(key, on); }
          this.locationEffect(e.effect, l, key + '/' + i, slot, !was);
        } else if (was) { on!.delete(i); this.locAttrs.delete(key + '/' + i); }
      });
      if (on && !on.size) this.locActive.delete(key);
    }
  }
  /** EnchantmentHelper.stopLocationBasedEffects: what came off a slot ends its location effects */
  private stopLocationEffects(slot: string) {
    for (const k of [...this.locActive.keys()]) if (k.startsWith(slot + '/')) this.locActive.delete(k);
    for (const k of [...this.locAttrs.keys()]) if (k.startsWith(slot + '/')) this.locAttrs.delete(k);
  }
  /** EnchantmentLocationBasedEffect.onChangedBlock: attributes come on, the item wears, a disk of blocks is replaced */
  private locationEffect(e: any, l: number, key: string, slot: string, became: boolean) {
    const t = String(e?.type ?? '').replace(/^minecraft:/, '');
    if (t === 'all_of') { for (const q of e.effects ?? []) this.locationEffect(q, l, key, slot, became); return; }
    if (t === 'attribute') { if (became) { const list = this.locAttrs.get(key) ?? []; list.push({ type: String(e.attribute).replace(/^minecraft:/, ''), amount: this.ench.value(e.amount, l), operation: e.operation }); this.locAttrs.set(key, list); } return; }
    if (t === 'change_item_damage') { const idx = { feet: 36, legs: 37, chest: 38, head: 39, offhand: 40 }[slot] ?? this.inv.selected; this.damageSlot(idx, Math.trunc(this.ench.value(e.amount, l))); return; }
    if (t === 'replace_disk') { const p = this.game.player; this.replaceDisk(e, l, p.x, p.y, p.z, this.game.mobs.player); }
  }
  /** a location effect at another entity (a sulfur cube's archetype, 26.4): of these only replace_disk acts there */
  locationEffectAt(e: any, l: number, x: number, y: number, z: number, src: unknown, became: boolean) {
    void became;
    const t = String(e?.type ?? '').replace(/^minecraft:/, '');
    if (t === 'all_of') { for (const q of e.effects ?? []) this.locationEffectAt(q, l, x, y, z, src, became); return; }
    // (ReplaceDisk.apply, 26.4: a mob changes the blocks only where mobs may grief)
    if (t === 'replace_disk' && this.game.rules.mobGriefing !== false) this.replaceDisk(e, l, x, y, z, src);
  }
  /**
   * ReplaceDisk.apply: the blocks within the radius around (and offset from) the player's block that pass the predicate
   * become the given block, each with its game event (frost walker's ice)
   */
  private replaceDisk(e: any, l: number, px: number, py: number, pz: number, src: unknown) {
    const g = this.game, b = g.blocks, dist = Math.trunc(this.ench.value(e.radius, l)), height = Math.trunc(this.ench.value(e.height, l)), o = e.offset ?? [0, 0, 0];
    const bs = e.block_state?.state ?? e.block_state ?? {}, name = String(bs.Name ?? bs.id ?? '').replace(/^minecraft:/, '');
    if (!b.has(name)) return;
    let st = b.id(name); for (const [k, v] of Object.entries(bs.Properties ?? bs.properties ?? {})) st = b.with(st, k, String(v));
    const cx = Math.floor(px) + o[0], cy = Math.floor(py) + o[1], cz = Math.floor(pz) + o[2], ev = e.trigger_game_event ? String(e.trigger_game_event).replace(/^minecraft:/, '') : null;
    for (let z = cz - dist; z <= cz + dist; z++) for (let y = cy; y <= cy + Math.min(height - 1, 0); y++) for (let x = cx - dist; x <= cx + dist; x++) {
      const dx = x + 0.5 - px, dz = z + 0.5 - pz;
      if (!(dx * dx + dz * dz < dist * dist) || (e.predicate && !this.blockPred(e.predicate, x, y, z)) || g.world.getState(x, y, z) === st) continue;
      if (g.sim.setBlock(x, y, z, st, 3) && ev) g.vibes.atBlock(ev, x, y, z, src as never);
    }
  }
  /** BlockPredicate for the enchantment effects (the ones frost walker uses, and the plain combinations) */
  private blockPred(q: any, x: number, y: number, z: number): boolean {
    const g = this.game, o = q.offset ?? [0, 0, 0], s = g.world.getState(x + o[0], y + o[1], z + o[2]), name = g.blocks.name(s), short = (v: string) => String(v).replace(/^minecraft:/, '');
    const inList = (v: unknown, n: string) => typeof v === 'string' && v.startsWith('#') ? (g.worldgen.blockTags[short(v.slice(1)).replace(/^/, 'minecraft:')] ?? []).map(short).includes(n) : ([] as unknown[]).concat(v).map((w) => short(String(w))).includes(n);
    switch (short(q.type)) {
      case 'all_of': return (q.predicates ?? []).every((r: any) => this.blockPred(r, x, y, z));
      case 'any_of': return (q.predicates ?? []).some((r: any) => this.blockPred(r, x, y, z));
      case 'not': return !this.blockPred(q.predicate, x, y, z);
      case 'true': return true;
      case 'matching_block_tag': return (g.worldgen.blockTags['minecraft:' + short(q.tag)] ?? []).map(short).includes(name);
      case 'matching_blocks': return inList(q.blocks, name);
      case 'matching_fluids': {
        // (26.4: one fluid each, and the fluid state's properties, such as only sources)
        const fl = g.info.fluid[s], kind = fl & 3, want = q.state as Record<string, any> | undefined;
        const tagged = (v: unknown) => typeof v === 'string' && v.startsWith('#') ? (g.worldgen.fluidTags?.['minecraft:' + short(v.slice(1))] ?? []).map(short).includes(kind === 1 ? 'water' : 'lava') : inList(v, kind === 1 ? 'water' : 'lava');
        return kind !== 0 && tagged(q.fluids) && propsMatch(want, (k) => fluidProp(fl, k));
      }
      case 'unobstructed': {
        // (nothing that blocks building in the block: the player, the mobs)
        const bx = x + o[0], by = y + o[1], bz = z + o[2], meets = (bb: number[]) => bb[0] < bx + 1 && bb[3] > bx && bb[1] < by + 1 && bb[4] > by && bb[2] < bz + 1 && bb[5] > bz;
        if (!this.dead && !this.spectator && meets(g.player.box())) return false;
        return !g.mobs.list.some((m) => m.alive && meets(m.box()));
      }
      default: return false;
    }
  }
  /** Enchantment.tick: the tick effects of what is worn (soul speed's souls and their sound) */
  private enchantTicks() {
    let self: ReturnType<Survival['selfCtx']> | null = null;
    for (const [s, slot] of this.equipped()) for (const [, l, list] of this.ench.slotEffects(s, slot, 'tick')) for (const e of list) {
      self ??= this.selfCtx();
      if (this.ench.cond(e.requirements, l, { self }, this.erand)) this.tickEffect(e.effect, l);
    }
  }
  private tickEffect(e: any, l: number) {
    const g = this.game, p = g.player, t = String(e?.type ?? '').replace(/^minecraft:/, ''), R = Math.random;
    if (t === 'all_of') { for (const q of e.effects ?? []) this.tickEffect(q, l); return; }
    const num = (v: any): number => (typeof v === 'number' ? v : v && String(v.type).endsWith('uniform') ? v.min_inclusive + R() * (v.max_exclusive - v.min_inclusive) : this.ench.value(v, l));
    if (t === 'spawn_particles') {
      // SpawnParticlesEffect: one particle (sendParticles with no count), placed by the position sources, moving by the velocity ones
      const pos = (src: any, at: number, center: number, span: number) => (String(src?.type ?? '').endsWith('in_bounding_box') ? center + (R() - 0.5) * span * (src.scale ?? 1) : at) + (src?.offset ?? 0);
      const vel = (src: any, mv: number) => mv * (src?.movement_scale ?? 0) + num(src?.base ?? 0);
      const w = 0.6, h = p.height, sp = num(e.speed ?? 1), mx = p.x - p.ox, my = p.y - p.oy, mz = p.z - p.oz;
      g.effects.spawn(String(e.particle?.type ?? e.particle).replace(/^minecraft:/, ''), pos(e.horizontal_position, p.x, p.x, w), pos(e.vertical_position, p.y, p.y + h / 2, h), pos(e.horizontal_position, p.z, p.z, w),
        vel(e.horizontal_velocity, mx) * sp, vel(e.vertical_velocity, my) * sp, vel(e.horizontal_velocity, mz) * sp);
    } else if (t === 'play_sound') {
      const snd = String((typeof e.sound === 'string' ? e.sound : e.sound?.sound_id) ?? '').replace(/^minecraft:/, '');
      if (snd) g.sounds.play(snd, num(e.volume ?? 1), num(e.pitch ?? 1), [p.x, p.y, p.z]);
    }
  }
  /** the items the player has on, each with its slot (EquipmentSlot.VALUES order: hands, then feet to head) */
  equipped(): [ItemStack | null, string][] { const it = this.inv.items; return [[it[this.inv.selected], 'mainhand'], [it[40], 'offhand'], [it[36], 'feet'], [it[37], 'legs'], [it[38], 'chest'], [it[39], 'head']]; }
  /** LivingEntity.getArmorValue: the armour points the HUD shows */
  get armorValue(): number { return Math.floor(this.attribute('armor', 0)); }
  /** Player.getCurrentItemAttackStrengthDelay: ticks until a swing is fully charged again */
  attackDelay(): number { return Math.fround((1.0 / this.attribute('attack_speed', 4.0)) * 20.0); }
  /** Player.getAttackStrengthScale */
  attackStrengthScale(a: number): number { return Math.min(Math.max((this.attackTicker + a) / this.attackDelay(), 0), 1); }
  /** Player.resetAttackStrengthTicker: the swing starts to recharge and the hand dips (after an attack, a miss, a swap) */
  resetAttackStrength() { this.attackTicker = 0; this.game.hand?.resetAttackStrength(); }
  /** ItemCooldowns */
  isOnCooldown(id: string | null | undefined): boolean { const c = id ? this.cooldowns.get(id) : undefined; return !!c && c[1] > this.tickCount; }
  cooldownPercent(id: string, a: number): number { const c = this.cooldowns.get(id); return c ? Math.min(Math.max((c[1] - (this.tickCount + a)) / (c[1] - c[0]), 0), 1) : 0; }
  /** a client's tick on a server: the clock cooldowns run by, the hurt flash, the death animation (the server does the rest) */
  remoteTicks() { this.tickCount++; if (this.hurtTime > 0) this.hurtTime--; if (this.dead) { if (this.deathTime < 20) this.deathTime++; } else this.deathTime = 0; this.remoteTickUse(); }
  /**
   * Item.use on a client (MultiPlayerGameMode.useItem): what the client starts by itself while the server is told, so the
   * bow draws, the food is eaten and the shield goes up at once. 0: nothing, 1: used with a swing, 2: in use now
   */
  remoteStartUse(hand: number): number {
    const g = this.game, inv = this.inv, d = g.itemData;
    inv.hand = hand;
    try {
      const s = inv.held; if (!s || this.dead || this.useRemaining > 0 || this.isOnCooldown(s.id)) return 0;
      const c = d.get(s.id, 'consumable'), food = d.get(s.id, 'food'), p = g.player;
      if (s.id === 'bow') { if (!this.creative && !this.findProjectile()) return 0; this.beginUse(s, 72000, 'bow'); return 2; }
      if (s.id === 'trident') { if (this.nextDamageWillBreak(s) || (this.riptide(s) > 0 && !this.inWaterOrRain())) return 0; this.beginUse(s, 72000, 'trident'); return 2; }
      const ins = s.instrument ?? d.get(s.id, 'instrument');
      if (ins) {
        // (InstrumentItem.play: the horn sounds here for the player, the server plays it for the others)
        const def = this.gameData.instruments?.[ins]; if (!def) return 0;
        const ticks = Math.floor(def.duration * 20);
        this.beginUse(s, ticks, 'horn'); g.sounds.play(def.sound, def.range / 16, 1, [p.x, p.y, p.z]);
        if (ticks > 0) this.addCooldown(s.id, ticks);
        return 2;
      }
      if (this.bundles.is(s.id)) { this.beginUse(s, 200, 'bundle'); return 1; }
      if (s.id === 'spyglass') { g.sounds.play('item.spyglass.use', 1, 1, [p.x, p.y, p.z]); this.beginUse(s, 1200, 'spyglass'); return 2; }
      if (s.id === 'crossbow') {
        if (s.charged?.length) return 2;
        if (!this.creative && !this.findProjectile('crossbow')) return 0;
        this.beginUse(s, 72000, 'crossbow'); return 2;
      }
      if (c) {
        if (food && !(food.can_always_eat || this.creative || this.food < 20)) return 0;
        const ticks = Math.trunc(Math.fround(c.consume_seconds ?? 1.6) * 20);
        if (ticks > 0) this.beginUse(s, ticks, 'eat');
        return 2;
      }
      if (d.get(s.id, 'blocks_attacks')) { this.beginUse(s, 72000, 'block'); return 2; }
      const kw = d.get(s.id, 'kinetic_weapon');
      if (kw) { this.beginUse(s, 72000, 'spear'); if (kw.sound) g.sounds.play(noNs(String(kw.sound)), 1, 1, [p.x, p.y, p.z]); return 2; }
      return 0;
    } finally { inv.hand = 0; }
  }
  /**
   * LivingEntity.updatingUsingItem on a client: the use goes on (eating shows its crumbs and sounds); what it does at its end
   * is the server's (entity event 9), so the use here ends with its time
   */
  private remoteTickUse() {
    if (this.useRemaining <= 0) return;
    const inv = this.inv;
    inv.hand = this.useHand;
    try {
      const s = inv.held;
      if (!s || !this.useItem || s.id !== this.useItem.id) { this.stopUse(); return; }
      this.useItem = s;
      if (this.useKind === 'eat' && this.useTotal - this.useRemaining > Math.trunc(this.useTotal * 0.21875) && this.useRemaining % 4 === 0) this.consumeEffects(s);
      // (a meal is the server's to finish: entity event 9, or the flags it keeps; the rest end with their time)
      if (this.useKind === 'eat') { if (this.useRemaining > 1) this.useRemaining--; }
      else if (--this.useRemaining === 0) this.stopUse();
    } finally { inv.hand = 0; }
  }
  /** Player.handleEntityEvent(9): the server finished the use (LivingEntity.completeUsingItem: the last crumbs and sound) */
  remoteFinishUse() {
    const s = this.useItem;
    if (s && this.useKind === 'eat') this.consumeEffects(s);
    this.stopUse();
  }
  addCooldown(id: string, ticks: number) { this.cooldowns.set(id, [this.tickCount, this.tickCount + ticks]); }
  /** ItemStack.hurtAndBreak for a slot of the inventory: the item wears, and breaks when it is worn out */
  /** `becomes`: ItemStack.hurtAndConvertOnBreak, what is left in the hand when it breaks (a carrot on a stick's fishing rod) */
  damageSlot(slot: number, amount: number, becomes?: string) {
    const s = this.inv.items[slot]; if (!s || this.creative || amount <= 0 || !this.items.damageable(s)) return;
    // EnchantmentHelper.processDurabilityChange: unbreaking lets some of the wear pass
    amount = Math.trunc(this.ench.modify(s, 'item_damage', amount, { tool: s }, this.erand)); if (amount <= 0) return;
    // ItemStack.applyDamage: ITEM_DURABILITY_CHANGED with the damage it is about to have
    this.game.advancements.itemDurabilityChanged(s, (s.damage ?? 0) + amount);
    s.damage = (s.damage ?? 0) + amount;
    if (s.damage >= this.items.maxDamage(s.id)) {
      // LivingEntity.breakItem: the sound and a few splinters of the item (ServerPlayer.onEquippedItemBroken: the broken statistic)
      const g = this.game, p = g.player;
      this.stats.award('broken', s.id);
      this.inv.items[slot] = becomes ? { ...s, id: becomes, count: 1, damage: undefined } : null;
      g.sounds.play(g.itemData.get(s.id, 'break_sound') ?? 'entity.item.break', 0.8, 0.8 + Math.random() * 0.4, [p.x, p.y, p.z]);
      this.itemParticles(s.id, 5);
    }
  }
  /** LivingEntity.spawnItemParticles: crumbs of an item fly from in front of the face */
  itemParticles(id: string, count: number) {
    const g = this.game, p = g.player, DEG = Math.PI / 180, xr = -p.pitch * DEG, yr = -p.yaw * DEG, R = Math.random;
    const rot = (x: number, y: number, z: number): [number, number, number] => {
      // Vec3.xRot then Vec3.yRot
      const cx = Math.cos(xr), sx = Math.sin(xr), y1 = y * cx + z * sx, z1 = z * cx - y * sx, cy = Math.cos(yr), sy = Math.sin(yr);
      return [x * cy + z1 * sy, y1, z1 * cy - x * sy];
    };
    for (let i = 0; i < count; i++) {
      const d = rot((R() - 0.5) * 0.1, R() * 0.1 + 0.1, 0), q = rot((R() - 0.5) * 0.3, -R() * 0.6 - 0.3, 0.6);
      g.effects.item(id, p.x + q[0], p.y + p.eyeHeight + q[1], p.z + q[2], d[0], d[1] + 0.05, d[2]);
    }
  }
  /** LivingEntity.onEquipItem: armour (and a shield in the off hand) sounds when it is put on */
  private trackEquipment() {
    const g = this.game, p = g.player, names = ['feet', 'legs', 'chest', 'head', 'offhand'];
    for (let i = 0; i < 5; i++) {
      const cur = this.inv.items[36 + i], prev = this.worn[i]; if (cur === prev) continue;
      this.worn[i] = cur;
      // LivingEntity.onEquipItem: a piece of armour put on or taken off is GameEvent.EQUIP or UNEQUIP (doesEmitEquipEvent)
      if (i < 4 && this.wornKnown && !this.spectator && !(prev && cur && prev.id === cur.id && (prev.damage ?? 0) === (cur.damage ?? 0)) && (prev || cur) && g.mobs) g.vibes.post(cur && g.itemData.get(cur.id, 'equippable') ? 'equip' : 'unequip', p.x, p.y, p.z, g.mobs.player);
      if (!this.wornKnown || !cur || this.spectator || (prev && prev.id === cur.id && (prev.damage ?? 0) === (cur.damage ?? 0))) continue;
      const eq = g.itemData.get(cur.id, 'equippable');
      if (eq && eq.slot === names[i]) g.sounds.play(String(eq.equip_sound ?? 'item.armor.equip_generic').replace(/^minecraft:/, ''), 1, 1, [p.x, p.y, p.z]);
    }
    this.wornKnown = true;
  }

  // ---------------- damage
  /** LivingEntity.getItemBlockingWith: the item held up against attacks, once it has been up for its delay */
  blockingItem(): ItemStack | null {
    if (this.useKind !== 'block' || !this.useItem) return null;
    const ba = this.game.itemData.get(this.useItem.id, 'blocks_attacks'); if (!ba) return null;
    return this.ticksUsing >= Math.round((ba.block_delay_seconds ?? 0) * 20) ? this.useItem : null;
  }
  /** LivingEntity.applyItemBlocking: how much of a blow the item held up takes (BlocksAttacks.resolveBlockedDamage), null for no block */
  applyItemBlocking(type: string, damage: number, src: HurtSource | null): number | null { return this.applyBlocking(type, damage, src); }
  /**
   * LivingEntity.applyItemBlocking: what the item held up stops, or null when it stops nothing (26.4: an Optional, so a blow
   * of nothing at all can be "blocked" too; an arrow that pierces goes through)
   */
  private applyBlocking(type: string, damage: number, src: HurtSource | null): number | null {
    const st = this.blockingItem(); if (!st) return null;
    const g = this.game, p = g.player, ba = g.itemData.get(st.id, 'blocks_attacks'), DEG = Math.PI / 180;
    if (ba.bypassed_by && BYPASSES_SHIELD.has(type)) return null;
    if (((src?.arrow as { pierce?: number } | undefined)?.pierce ?? 0) > 0) return null;
    // the angle between where the player looks (level with the ground) and where the blow comes from
    let angle = Math.PI;
    if (src && src.x !== undefined && src.z !== undefined) {
      let tx = src.x - p.x, tz = src.z - p.z; const l = Math.hypot(tx, tz);
      if (l < 1.0e-5) { tx = 0; tz = 0; } else { tx /= l; tz /= l; }
      angle = Math.acos(Math.min(Math.max(tx * -Math.sin(p.yaw * DEG) + tz * Math.cos(p.yaw * DEG), -1), 1));
    }
    // BlocksAttacks.resolveBlockedDamage: each reduction (within its angle, of its damage types) takes its share; nothing at
    // all is no block
    const resolve = (dealt: number): number | null => {
      let b = 0;
      for (const r of (ba.damage_reductions ?? [{ horizontal_blocking_angle: 90, base: 0, factor: 1 }]) as any[]) {
        if (angle > Math.fround(DEG) * (r.horizontal_blocking_angle ?? 90)) continue;
        if (r.type !== undefined && !this.damageIn(type, r.type)) continue;
        b = Math.fround(b + Math.min(Math.max(Math.fround((r.base ?? 0) + Math.fround((r.factor ?? 0) * dealt)), 0), dealt));
      }
      return b > 0 ? Math.min(b, dealt) : null;
    };
    // (26.4: a blow of nothing from a snowball is blocked as one of a point, and stops nothing)
    if (damage <= 0) return src?.weapon && this.items.inTag(src.weapon, 'knocks_back_players_even_with_zero_damage') && resolve(1) !== null ? 0 : null;
    const res = resolve(damage), blocked = res ?? 0;
    // BlocksAttacks.hurtBlockingItem: the item counts as used, and blows of some weight wear it
    this.stats.award('used', st.id);
    const wear = ba.item_damage ?? { threshold: 1, base: 0, factor: 1 }, itemDamage = blocked < (wear.threshold ?? 0) ? 0 : Math.floor((wear.base ?? 0) + (wear.factor ?? 0) * blocked);
    if (itemDamage > 0) this.damageSlot(this.useHand === 1 ? 40 : this.inv.selected, itemDamage);
    // blockUsingItem: a mob that struck the item itself
    const by = src?.by;
    if (blocked > 0 && !IS_PROJECTILE.has(type) && by && !by.isPlayer && (type === 'mob' || type === 'mob_attack_no_aggro')) {
      // LivingEntity.blockedByItem: what gets through a partial block tugs at the defender (a ravager is stunned or shoves instead)
      const own = (by as { blockedByItem?(): void }).blockedByItem;
      if (own) own.call(by); else if (!(blocked >= damage)) this.knockback(0.5, p.x - by.x, p.z - by.z);
      // Player.blockUsingItem: a weapon that disables blocking (an axe) knocks the item down for a while
      // (LivingEntity.getSecondsToDisableBlocking: a warden's own five seconds)
      const weapon = g.itemData.get((by as Mob).hand, 'weapon'), ownSecs = (by as { disableBlockingSeconds?(): number }).disableBlockingSeconds?.();
      const secs = (ownSecs ?? weapon?.disable_blocking_for_seconds ?? 0) * (ba.disable_cooldown_scale ?? 1);
      if (secs > 0) {
        this.addCooldown(st.id, Math.round(secs * 20)); this.stopUse();
        if (ba.disabled_sound) g.sounds.play(String(ba.disabled_sound).replace(/^minecraft:/, ''), 0.8, 0.8 + Math.random() * 0.4, [p.x, p.y, p.z]);
      }
    }
    return res;
  }
  /** a damage type in a HolderSet of damage types: a tag, one id or a list of ids */
  private damageIn(type: string, set: unknown): boolean {
    if (typeof set === 'string') return set.startsWith('#') ? this.ench.damageIs(type, set.slice(1).replace(/^minecraft:/, '')) : set.replace(/^minecraft:/, '') === type;
    return Array.isArray(set) && set.some((x) => typeof x === 'string' && x.replace(/^minecraft:/, '') === type);
  }
  /** LivingEntity.knockback on the player: half of the motion is kept, the push comes on top, and on the ground it lifts */
  knockback(power: number, xd: number, zd: number) {
    power *= 1 - this.attribute('knockback_resistance', 0);
    if (power <= 0) return;
    while (xd * xd + zd * zd < 1.0e-5) { xd = (Math.random() - Math.random()) * 0.01; zd = (Math.random() - Math.random()) * 0.01; }
    const p = this.game.player, l = Math.hypot(xd, zd);
    p.vx = p.vx / 2 - (xd / l) * power; p.vy = p.onGround ? Math.min(0.4, p.vy / 2 + power) : p.vy; p.vz = p.vz / 2 - (zd / l) * power;
  }
  /**
   * Player.hurtServer and LivingEntity.hurtServer: blocking, the damage cooldown, armour, knockback, death.
   * `src` says who is behind the damage and where it came from.
   */
  /** LivingEntity.lastHurtByMob and lastHurtMob with the game time they were set (for tame animals) */
  lastHurtBy: unknown = null; lastHurtByStamp = 0; lastHurtMob: unknown = null; lastHurtMobStamp = 0;
  // ---------------- CombatTracker
  private combat: CombatEntry[] = []; private combatLastDamage = 0; private inCombat = false; private takingDamage = false;
  /** CombatTracker.recordDamage: the blow as it came through armour and absorption, with the fall it came in */
  private recordDamage(type: string, src: HurtSource | null, damage: number) {
    this.recheckCombat();
    const g = this.game, p = g.player, c = p.lastClimbable;
    // FallLocation.getCurrentFallLocation: the climbable block last held (as it is now), or the water the player is in
    let loc: string | null = null;
    if (c) { const n = g.blocks.name(g.world.getState(c[0], c[1], c[2])); loc = fallLocationOf(n, n.endsWith('trapdoor')); } else if (p.inWater) loc = 'water';
    this.combat.push({ type, src, damage, fallLocation: loc, fallDistance: Math.fround(p.fallDistance) });
    this.combatLastDamage = this.tickCount; this.takingDamage = true;
    if (!this.inCombat && !this.dead && this.health > 0 && src?.by) this.inCombat = true;
  }
  /** CombatTracker.recheckStatus: the blows are forgotten five seconds after the last one (fifteen in a fight), or at death */
  private recheckCombat() {
    if (this.takingDamage && (this.dead || this.health <= 0 || this.tickCount - this.combatLastDamage > (this.inCombat ? 300 : 100))) { this.takingDamage = false; this.inCombat = false; this.combat = []; }
  }
  /** CombatTracker.getMostSignificantFall: the blow before the longest fall (over five blocks), else the hardest blow taken by a climbable block or in water (over five) */
  private mostSignificantFall(): CombatEntry | null {
    let result: CombatEntry | null = null, alt: CombatEntry | null = null, altDamage = 0, bestFall = 0;
    for (let i = 0; i < this.combat.length; i++) {
      const e = this.combat[i], fake = this.ench.damageIs(e.type, 'always_most_significant_fall'), dist = fake ? 3.4028234663852886e38 : e.fallDistance;
      if ((this.ench.damageIs(e.type, 'is_fall') || fake) && dist > 0 && (!result || dist > bestFall)) { result = i > 0 ? this.combat[i - 1] : e; bestFall = dist; }
      if (e.fallLocation !== null && (!alt || e.damage > altDamage)) { alt = e; altDamage = e.damage; }
    }
    return bestFall > 5 && result ? result : altDamage > 5 && alt ? alt : null;
  }
  /** the display name of whoever is behind a blow */
  private nameOf(by: unknown): string { const g = this.game; return (by as { isPlayer?: boolean }).isPlayer ? g.cmdEntities.player().display() : g.cmdEntities.mob(by as Mob).display(); }
  /** LivingEntity.getMainHandItem of whoever is behind a blow */
  private mainHandOf(by: unknown): ItemStack | null { return (by as { isPlayer?: boolean }).isPlayer ? this.inv.items[this.inv.selected] : (by as Mob).mainHandItem?.() ?? null; }
  /** a held item with a name of its own, as the ".item" forms of the messages show it */
  private namedItem(by: unknown): string { const st = by ? this.mainHandOf(by) : null; return st && st.name !== undefined ? stackDisplay(this.game, st) : ''; }
  /** CombatTracker.getFallMessage: knocked off by someone (and finished by someone else), or fell from a climbable block, out of water or from a high place */
  private fallMessage(knock: CombatEntry, killing: unknown, me: string): string {
    const tr = (k: string, ...a: string[]) => this.game.uiAssets.tr(k, ...a);
    if (!this.ench.damageIs(knock.type, 'is_fall') && !this.ench.damageIs(knock.type, 'always_most_significant_fall')) {
      // (each by its display name, which is the entity's own: the same name means the same one)
      const attacker = knock.src?.by ?? null, assist = (by: unknown, key: string) => { const item = this.namedItem(by); return item ? tr(key + '.item', me, this.nameOf(by), item) : tr(key, me, this.nameOf(by)); };
      if (attacker && attacker !== killing) return assist(attacker, 'death.fell.assist');
      return killing ? assist(killing, 'death.fell.finish') : tr('death.fell.killer', me);
    }
    return tr('death.fell.accident.' + (knock.fallLocation ?? 'generic'), me);
  }
  /** a kind of damage's entry of the damage type registry (the game's, or a data pack's), generic's for one it does not have */
  damageType(type: string): DamageTypeInfo {
    const all = (this.gameData as { damageTypes?: Record<string, DamageTypeInfo> }).damageTypes ?? {}, id = DAMAGE_IDS[type] ?? type;
    return all[id] ?? all[id.replace(/^minecraft:/, '')] ?? all.generic ?? { message_id: 'generic', exhaustion: 0, scaling: 'when_caused_by_living_non_player', effects: 'hurt' };
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const d = this.damageType(type), g = this.game, rules = g.rules, p = g.player;
    // Player.isInvulnerableTo: the game rules that switch off drowning, falling, fire and freezing damage (by the damage tags)
    const is = (tag: string) => this.ench.damageIs(type, tag);
    if ((!rules.drowningDamage && is('is_drowning')) || (!rules.fallDamage && is('is_fall')) || (!rules.fireDamage && (IS_FIRE.has(type) || is('is_fire'))) || (!rules.freezeDamage && is('is_freezing'))) return false;
    // EnchantmentHelper.isImmuneToDamage: what is worn may keep it off (frost walker on magma and campfires)
    if (this.ench.immune(this.equipped(), type, this.erand)) return false;
    // ServerPlayer.hurtServer: damage a player is behind (the player's own arrows, fireworks and TNT) only with the game rule pvp
    if (!rules.pvp && (src?.by as { isPlayer?: boolean } | null | undefined)?.isPlayer) return false;
    // LivingEntity.hurtServer: fire resistance
    const immune = this.invulnerable && !BYPASSES_INVULNERABILITY.has(type);
    // Player.hurtServer: anything that may hurt sends the parrots off the shoulders (not in creative, not once dying)
    if (!immune && !this.dead && this.health > 0) g.mobs?.releaseShoulders?.();
    // DamageSource.scalesWithDifficulty (the damage type's scaling: always, never, or when a living thing that is no player is
    // behind it): worth nothing on Peaceful, about half on Easy and half as much again on Hard
    const scales = d.scaling === 'always' ? true : d.scaling === 'never' ? false : !!src?.by && !src.by.isPlayer;
    if (!immune && scales) {
      const diff = g.difficulty;
      if (diff === 0) amount = 0; else if (diff === 1) amount = Math.min(amount / 2 + 1, amount); else if (diff === 3) amount = (amount * 3) / 2;
    }
    // (26.4: Player.hurtServer, a blow of nothing is nothing, unless its weapon knocks players back even so: a snowball)
    if (immune || this.dead || this.health <= 0) return false;
    if (!(amount > 0) && !(amount === 0 && src?.weapon && this.items.inTag(src.weapon, 'knocks_back_players_even_with_zero_damage'))) return false;
    if (IS_FIRE.has(type) && this.effects.has('fire_resistance')) return false;
    // whatever hurts a sleeper wakes them
    if (g.sleep.sleeping) g.sleep.stop(true);
    const original = amount, blockedAmount = this.applyBlocking(type, amount, src), blocked = blockedAmount !== null;
    if (blocked) amount -= blockedAmount;
    // LivingEntity.hurtServer: a blow from above (a falling anvil or block) wears the helmet, which takes a quarter of it
    if (this.ench.damageIs(type, 'damages_helmet') && this.inv.items[39]) { this.hurtEquipment([39], amount); amount *= 0.75; }
    // LivingEntity.setLastHurtByMob: whoever is behind the blow
    if (src?.by && !src.by.isPlayer && type !== 'mob_attack_no_aggro') { this.lastHurtBy = src.by; this.lastHurtByStamp = g.gameTime; }
    let full = true;
    if (this.invulnerableTime > 10) {
      if (amount <= this.lastHurt) return false;
      this.actuallyHurt(type, amount - this.lastHurt, d.exhaustion ?? 0, src); this.lastHurt = amount; full = false;
    } else {
      this.lastHurt = amount; this.invulnerableTime = 20; this.actuallyHurt(type, amount, d.exhaustion ?? 0, src);
      // a blow that an item stopped is no damage event: the view does not flinch
      if (!blocked) { this.hurtDuration = 10; this.hurtTime = 10; }
    }
    if (full) {
      // BlocksAttacks.onBlocked
      if (blocked) { const snd = g.itemData.get(this.useItem?.id, 'blocks_attacks')?.block_sound; if (snd) g.sounds.play(String(snd).replace(/^minecraft:/, ''), 1, 0.8 + Math.random() * 0.4, [p.x, p.y, p.z]); }
      if (!NO_KNOCKBACK.has(type) && !(blocked && amount <= 0)) {
        // dealDefaultKnockback: along a projectile's flight, or away from where the blow came from
        let xd = 0, zd = 0;
        if (src && src.mx !== undefined && src.mz !== undefined) { xd = -src.mx; zd = -src.mz; } else if (src && src.x !== undefined && src.z !== undefined) { xd = src.x - p.x; zd = src.z - p.z; }
        this.knockback(0.4, xd, zd);
        // ServerPlayer.indicateDamage
        if (!blocked) this.hurtDir = (Math.atan2(zd, xd) * 180) / Math.PI - p.yaw;
      }
    }
    // EnchantmentHelper.doPostAttackEffects: thorns on what the player wears hurts the mob behind the blow
    if (src?.by && !src.by.isPlayer && !blocked) this.postAttackOnMe(type, src.by as Mob);
    // LivingEntity.hurtServer: a totem of undying in a hand stops the death
    if (this.health <= 0 && !this.checkTotemDeathProtection(type)) this.die(type, src);
    // (26.4: LivingEntity.getHurtSoundForDamage, none for a damage type of no_hurt_sound)
    else if (full && !blocked && !this.ench.damageIs(type, 'no_hurt_sound')) g.sounds.play(EFFECT_SOUNDS[d.effects ?? 'hurt'] ?? EFFECT_SOUNDS.hurt, 1, (Math.random() - Math.random()) * 0.2 + 1.0, [p.x, p.y, p.z]);
    // (MobEffect.onMobHurt for a blow that got through: infested)
    if ((!blocked || amount > 0) && this.effects.has('infested')) g.mobs.infested(null);
    // LivingEntity.hurtServer: ENTITY_HURT_PLAYER, with the damage as it came and as it was after the shield
    g.advancements.entityHurtPlayer(g.advancements.dmgOf(type, src), original, amount, blocked);
    if (blockedAmount !== null && blockedAmount < 3.4028235e37) this.stats.custom('damage_blocked_by_shield', Math.round(Math.fround(blockedAmount * 10)));
    return !blocked || amount > 0;
  }
  /**
   * LivingEntity.checkTotemDeathProtection: the first hand holding something with death protection gives it up, the player
   * lives on with one heart and the item's death effects (entity event 35: the totem's sound, its particles for a second
   * and a half, and the item rising before the eyes)
   */
  private checkTotemDeathProtection(type: string): boolean {
    if (BYPASSES_INVULNERABILITY.has(type)) return false;
    const g = this.game, p = g.player;
    for (const slot of [this.inv.selected, 40]) {
      const it = this.inv.items[slot], dp = it ? g.itemData.get(it.id, 'death_protection') : null; if (!it || !dp) continue;
      const used = this.items.copy(it); this.inv.shrink(slot, 1);
      this.stats.award('used', used.id);
      g.advancements.itemOnly('used_totem', used);
      this.health = 1;
      for (const e of dp.death_effects ?? []) {
        const t = String(e.type).replace(/^minecraft:/, '');
        if (t === 'clear_all_effects') this.effects.clear();
        else if (t === 'apply_effects') { if (e.probability === undefined || Math.random() < e.probability) for (const x of e.effects ?? []) this.effects.add(effectOf(x)); }
        else if (t === 'remove_effects') for (const id of [].concat(e.effects ?? [])) this.effects.remove(String(id).replace(/^minecraft:/, ''));
      }
      g.sounds.play('item.totem.use', 1, 1, [p.x, p.y, p.z]);
      this.useVibration(used, 'item_interact_finish');
      g.effects.trackingEmitter('totem_of_undying', p, 30);
      g.hand.activate(used);
      return true;
    }
    return false;
  }
  /** ExperienceOrb.repairPlayerItems (mending): a random worn or held item that is damaged takes the points first, two durability a point */
  private repairWithXp(amount: number): number {
    const it = this.inv.items, cand = [this.inv.selected, 40, 36, 37, 38, 39].filter((i) => it[i] && (it[i]!.damage ?? 0) > 0 && this.ench.has(it[i], 'repair_with_xp'));
    if (!cand.length) return amount;
    const s = it[cand[Math.floor(Math.random() * cand.length)]]!, toRepair = Math.trunc(this.ench.modify(s, 'repair_with_xp', amount, { tool: s }, this.erand));
    const fix = Math.min(toRepair, s.damage ?? 0);
    s.damage = (s.damage ?? 0) - fix; if (!s.damage) delete s.damage;
    if (fix > 0) { const left = amount - Math.trunc((fix * amount) / toRepair); return left > 0 ? this.repairWithXp(left) : 0; }
    return 0;
  }
  private postAttackOnMe(type: string, by: Mob) {
    const it = this.inv.items, slots: [number, string][] = [[this.inv.selected, 'mainhand'], [40, 'offhand'], [36, 'feet'], [37, 'legs'], [38, 'chest'], [39, 'head']];
    for (const [i, slot] of slots) this.ench.postAttack(it[i], slot, 'victim', { damage: type, direct: true, entity: 'player', attacker: by.def.type }, this.erand, (affected, e, l) => {
      const run = (q: any) => {
        const t = String(q.type).replace(/^minecraft:/, '');
        if (t === 'all_of') { for (const x of q.effects ?? []) run(x); return; }
        if (t === 'damage_entity' && affected === 'attacker' && by.alive) { const lo = this.ench.value(q.min_damage, l), hi = this.ench.value(q.max_damage, l); by.hurt(String(q.damage_type).replace(/^minecraft:/, ''), lo + Math.random() * (hi - lo), { by: this.game.mobs.player, x: this.game.player.x, y: this.game.player.y, z: this.game.player.z }); }
        else if (t === 'change_item_damage') this.damageSlot(i, Math.trunc(this.ench.value(q.amount, l)));
        else if (t === 'ignite' && affected === 'attacker') by.fireTicks = Math.max(by.fireTicks, Math.floor(this.ench.value(q.duration, l) * 20));
      };
      run(e);
    });
  }
  /** Player.actuallyHurt: armour takes its share (and wears), the rest comes off the health and costs some food */
  private actuallyHurt(type: string, amount: number, exhaustion: number, src: HurtSource | null = null) {
    if (!BYPASSES_ARMOR.has(type)) {
      // LivingEntity.doHurtEquipment: every piece loses a quarter of the blow in durability, at least one point
      this.hurtEquipment([36, 37, 38, 39], amount, type);
      amount = afterArmor(amount, this.armorValue, this.attribute('armor_toughness', 0));
    }
    // getDamageAfterMagicAbsorb: resistance, then the protection of the enchantments worn (a point is 4 %, 80 % at most)
    const unresisted = amount; amount = this.effects.resist(amount, type);
    const resisted = unresisted - amount;
    if (resisted > 0 && resisted < 3.4028235e37) this.stats.custom('damage_resisted', Math.round(Math.fround(resisted * 10)));
    if (amount > 0 && !this.ench.damageIs(type, 'bypasses_enchantments')) {
      const prot = this.ench.protection(this.equipped(), type, 'player', this.erand);
      if (prot > 0) amount *= 1 - Math.min(Math.max(prot, 0), 20) / 25;
    }
    const before = amount; amount = Math.max(amount - this.absorption, 0); this.absorption -= before - amount;
    // Player.actuallyHurt: the damage_absorbed and damage_taken statistics, in tenths of a heart
    const absorbed = before - amount;
    if (absorbed > 0 && absorbed < 3.4028235e37) this.stats.custom('damage_absorbed', Math.round(Math.fround(absorbed * 10)));
    if (amount !== 0) {
      this.exhaust(exhaustion); this.recordDamage(type, src, amount);
      if (amount < 3.4028235e37) this.stats.custom('damage_taken', Math.round(Math.fround(amount * 10)));
      this.health = Math.max(this.health - amount, 0);
      // GameEvent.ENTITY_DAMAGE, from the one hurt
      const g = this.game, p = g.player; if (g.mobs) g.vibes.post('entity_damage', p.x, p.y, p.z, g.mobs.player);
    }
  }
  /** LivingEntity.doHurtEquipment: every piece loses a quarter of the blow in durability, at least one point */
  private hurtEquipment(slots: number[], amount: number, type = '') {
    if (!(amount > 0)) return;
    const wear = Math.trunc(Math.max(1, amount / 4)), d = this.game.itemData;
    for (const i of slots) {
      const st = this.inv.items[i]; if (!st) continue;
      const eq = d.get(st.id, 'equippable'), resist = d.get(st.id, 'damage_resistant');
      if (!eq || eq.damage_on_hurt === false || (resist && String(resist.types).includes('is_fire') && IS_FIRE.has(type))) continue;
      this.damageSlot(i, wear);
    }
  }
  private die(type: string, src: HurtSource | null = null) {
    const g = this.game, p = g.player;
    this.dead = true; this.deathTime = 0; this.stopDestroy(); this.stopUse(); g.mobs?.releaseShoulders?.();
    // ServerPlayer.die: killed_by the mob that has the credit (the last to hurt the player, within five seconds), the death
    // counted, and the times since the last death and rest start over
    const last = this.lastHurtBy as Mob | null, credit = src?.by && !src.by.isPlayer ? (src.by as Mob) : last && last.alive && g.gameTime - this.lastHurtByStamp <= 100 ? last : null;
    if (credit?.def?.type) this.stats.award('killed_by', credit.def.type);
    // LivingEntity.awardKillScore of the mob with the credit: ENTITY_KILLED_PLAYER
    if (credit) g.advancements.killed('entity_killed_player', g.advancements.mobEnt(credit), g.advancements.dmgOf(type, src));
    this.stats.custom('deaths');
    this.stats.reset('custom', 'time_since_death'); this.stats.reset('custom', 'time_since_rest');
    // DamageSource.getLocalizedDeathMessage: the victim, and whoever is behind the damage
    // (each by its display name: with the prefix, suffix and colour of its team)
    const me = g.cmdEntities.player().display();
    // CombatTracker.getDeathMessage: the killing blow, unless it was a fall that someone (or a ladder, vines, water) started
    const killing = this.combat[this.combat.length - 1], knock = killing ? this.mostSignificantFall() : null, d = this.damageType(killing?.type ?? type);
    if (!killing) this.deathMessage = g.uiAssets.tr('death.attack.generic', me);
    else if (d.death_message_type === 'fall_variants' && knock) this.deathMessage = this.fallMessage(knock, killing.src?.by ?? null, me);
    else {
      const by = killing.src?.by, killer = by ? this.nameOf(by) : '', creditName = credit ? g.cmdEntities.mob(credit).display() : '';
      this.deathMessage = deathMessageOf(g, d, killing.type, me, killer, creditName, this.namedItem(by));
    }
    // ServerPlayer.die: the death message goes to the chat (the game rule show_death_messages; without it the death screen
    // has no message either), unless the player's team hides it from its own team or from everyone
    const vis = g.scoreboard.teamOfHolder(g.playerName)?.deathMessageVisibility ?? 'always';
    if (g.rules.showDeathMessages) { if (vis === 'always' || vis === 'hideForOtherTeams') g.chat(this.deathMessage); } else this.deathMessage = '';
    g.mods.emit('playerDeath', { message: this.deathMessage, x: g.player.x, y: g.player.y, z: g.player.z });
    // tellNeutralMobsThatIDied: the neutral mobs within 32 blocks (10 up and down) of where the player died forgive them
    if (g.rules.forgiveDeadPlayers) {
      const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
      for (const m of g.mobs.list) if (!m.removed && m.x >= bx - 32 && m.x < bx + 33 && m.y >= by - 10 && m.y < by + 11 && m.z >= bz - 32 && m.z < bz + 33) m.playerDied();
    }
    g.sounds.play('entity.player.death', 1, (Math.random() - Math.random()) * 0.2 + 1.0, [p.x, p.y, p.z]);
    // LivingEntity.createWitherRose: a wither with the credit for the kill leaves a wither rose
    if (credit?.def?.type === 'wither') g.mobs.witherRose(p.x, p.y, p.z);
    // ServerPlayer.die: GameEvent.ENTITY_DIE before the loot (a sculk catalyst near takes the experience)
    g.vibes.post('entity_die', p.x, p.y, p.z, g.mobs.player);
    // Inventory.dropAll: every stack is thrown in a random direction (with the game rule keep_inventory all of it stays)
    if (!g.rules.keepInventory) {
      // Player.destroyVanishingCursedItems: what has Curse of Vanishing is gone, then the rest is thrown
      for (let i = 0; i < this.inv.items.length; i++) { const s = this.inv.items[i]; if (s && this.ench.has(s, 'prevent_equipment_drop')) this.inv.items[i] = null; }
      for (let i = 0; i < this.inv.items.length; i++) { const s = this.inv.items[i]; if (!s) continue; this.inv.items[i] = null; this.throwItem(s, true); }
      // Player.getBaseExperienceReward: seven points a level, a hundred at most, as orbs where the player died
      if (!this.spectator && !this.xpConsumed) this.orbs.award(p.x, p.y, p.z, Math.min(this.xpLevel * 7, 100));
      this.xpLevel = 0; this.xpProgress = 0; this.xpTotal = 0;
    }
    // ServerPlayer.die: setLastDeathLocation
    this.lastDeath = { dim: g.dim, pos: [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)] };
    g.onDeath();
  }
  /** LivingEntity.skipDropExperience: a sculk catalyst took the experience of this death */
  xpConsumed = false;
  /** the player pressed respawn */
  respawn() {
    const g = this.game, p = g.player;
    // (on a server the server brings the player back: ServerboundClientCommandPacket PERFORM_RESPAWN)
    if (g.remote) { g.remote.clientCommand(0); return; }
    // PlayerList.respawn: the old player is removed as killed, where it lay (LivingEntity.triggerOnDeathMobEffects: weaving,
    // oozing and wind charged go off there)
    if (this.dead) g.mobs.deathEffects(null, this.effects);
    this.reset(); this.xpConsumed = false;
    // ServerPlayer.restoreFrom after a death: the base values of the attributes stay, their modifiers and the post effects go
    this.attrs.mods.clear(); this.postEffects = [];
    // ServerPlayer.restoreFrom: the score stays only with the game rule keep_inventory (or for a spectator)
    if (!g.rules.keepInventory && !this.spectator) this.score = 0;
    p.fallDistance = 0; p.flying = false; p.spinTicks = 0; this.spinDmg = 0; this.spinItem = null; this.resetImpulse(); this.arrowCount = 0; this.removeArrowTime = 0; this.stingerCount = 0; this.removeStingerTime = 0;
    // (a new player entity: a new combat tracker, no climbable block held)
    this.combat = []; this.takingDamage = false; this.inCombat = false; p.lastClimbable = null;
    // (a new player entity: no splash on its first tick, and the location effects start afresh)
    p.firstTick = true; this.locActive.clear(); this.locAttrs.clear(); this.locStacks = []; this.locPos = '';
    // the respawn point is in the overworld (a bed) or where its anchor is: from another dimension the player is taken there
    // first, and placed on arrival
    const target = g.sleep.respawnDim;
    if (g.dim !== target) {
      const r = g.sleep.respawn, s = g.worldSpawn, at = r ? [r.x + 0.5, r.y + 0.6, r.z + 0.5] : s ? [s[0] + 0.5, s[1], s[2] + 0.5] : [0.5, 100, 0.5];
      void g.changeDimension({ dim: target, x: at[0], y: at[1], z: at[2], yaw: r?.yaw ?? p.yaw, pitch: 0, vx: 0, vy: 0, vz: 0, respawn: true, died: true });
      return;
    }
    // the bed the player last slept in, or else the world spawn
    if (!g.sleep.respawnAtBed()) this.toWorldSpawn();
    this.hardcoreRespawn();
  }
  /**
   * ServerGamePacketListenerImpl.handleClientCommand(PERFORM_RESPAWN) in a hardcore world: the player comes back as a
   * spectator, and spectators stop generating terrain (the game rule spectators_generate_chunks)
   */
  hardcoreRespawn() {
    const g = this.game; if (!g.save_?.hardcore) return;
    g.setGameMode('spectator', true); g.rules.spectatorsGenerateChunks = false;
  }
  /** the world spawn, or a free spot near it (PlayerSpawnFinder) */
  toWorldSpawn() { const g = this.game, s = g.worldSpawn; if (!s) return; const at = g.playerSpawnPos(s); g.player.setPos(at[0] + 0.5, at[1], at[2] + 0.5); }
  /** Entity.propagateFallToPassengers: a mount that took fall damage passes the fall on to its rider (LivingEntity.causeFallDamage) */
  riderFall(dist: number, mult = 1, type = 'fall') { this.causeFallDamage(dist, mult, type, 0); }
  /**
   * LivingEntity.checkFallDamage for the player: the dust of a hard landing, then Block.fallOn for the block landed on (with
   * LivingEntity.causeFallDamage), then GameEvent.HIT_GROUND with the block that holds the player up
   */
  private landed(dist: number, state: number, shift: boolean) {
    const g = this.game, b = g.blocks, name = b.name(state), info = g.info, p = g.player, at: [number, number, number] = [p.x, p.y, p.z];
    const bx = Math.floor(p.x), by = Math.floor(p.y - 0.2), bz = Math.floor(p.z), safe = this.attribute('safe_fall_distance', 3);
    // (LivingEntity.onChangedBlock: a landing runs the location effects of what is worn again)
    if (!this.dead && !this.spectator) this.locationEffects(true);
    if (!(info.flags[state] & F.AIR)) landingDust(p.x, p.y, p.z, dist, safe, bx, bz, (x, y, z, xa, ya, za) => g.effects.blockDust(state, x, y, z, xa, ya, za, Math.floor(x), Math.floor(y), Math.floor(z)), gaussian);
    // FarmlandBlock.fallOn: a fall of more than half a block may trample it (one big enough: a crawling player is not)
    if (name === 'farmland' && Math.random() < dist - 0.5 && Math.fround(0.6 * 0.6 * p.height) > 0.512) g.sim.turnToBase(state, bx, by, bz, g.mobs.player);
    // TurtleEggBlock.fallOn: landing on eggs cracks one a third of the time
    if (name === 'turtle_egg') g.turtleEggs.tread(bx, by, bz, 'player', 3);
    const fo = fallOn(b, info, state, dist, shift);
    if (name === 'powder_snow') { const s = powderSnowSound(dist, 'entity.player.small_fall', 'entity.player.big_fall'); if (s) g.sounds.play(s, 1, 1, at); }
    if (fo?.honey) {
      // HoneyBlock.fallOn: the slide sound and its particles (entity event 54)
      g.sounds.play('block.honey_block.slide', 1, 1, at);
      this.honeyParticles(10);
    }
    if (fo && this.causeFallDamage(fo.dist, fo.mult, fo.type, state) && fo.honey) {
      const t = info.soundTypes[info.blockData.get(name)?.sound ?? 0]; if (t) g.sounds.play(t[6], t[0] * 0.5, t[1] * 0.75, at);
    }
    g.vibes.post('hit_ground', p.x, p.y, p.z, g.mobs.player, g.world.getState(Math.floor(p.x), Math.floor(p.y - 1.0e-5), Math.floor(p.z)));
  }
  /**
   * HoneyBlock.entityInside: falling against the side of a honey block slows to a slide (the horizontal speed cut down with
   * the fall), which ends the fall; now and then its sound and a few drips
   */
  private honeySlide(x: number, y: number, z: number) {
    const g = this.game, p = g.player, f = Math.fround;
    if (p.onGround || p.y > y + 0.9375 - 1.0e-7) return;
    const old = p.vy / f(0.98) + 0.08; if (old >= -0.08) return;
    const reach = 0.4375 + f(0.6 / 2);
    if (!(Math.abs(x + 0.5 - p.x) + 1.0e-7 > reach || Math.abs(z + 0.5 - p.z) + 1.0e-7 > reach)) return;
    // maybeDoSlideAchievement: HONEY_BLOCK_SLIDE once a second
    if (g.gameTime % 20 === 0) g.advancements.slideDownBlock(g.world.getState(x, y, z));
    if (old < -0.13) { const h = -0.05 / old; p.vx *= h; p.vz *= h; }
    p.vy = (-0.05 - 0.08) * f(0.98);
    p.fallDistance = 0;
    if (Math.floor(Math.random() * 5) === 0) g.sounds.play('block.honey_block.slide', 1, 1, [p.x, p.y, p.z]);
    // (entity event 53: HoneyBlock.showSlideParticles)
    if (Math.floor(Math.random() * 5) === 0) this.honeyParticles(5);
  }
  /** HoneyBlock.showParticles: bits of honey where the player is */
  private honeyParticles(n: number) {
    const g = this.game, p = g.player, honey = g.blocks.id('honey_block');
    for (let i = 0; i < n; i++) g.effects.blockDust(honey, p.x, p.y, p.z, 0, 0, 0, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
  }
  /** LivingEntity.causeFallDamage: true when the fall hurt. After a mace smash only what fell below where it struck counts */
  private causeFallDamage(dist: number, mult: number, type: string, state: number): boolean {
    const g = this.game, info = g.info, p = g.player;
    // Player.causeFallDamage: one who may fly (creative, spectator) takes none; a fall of two blocks or more is counted
    if (this.invulnerable) return false;
    if (dist >= 2) this.stats.custom('fall_one_cm', Math.round(dist * 100));
    let fd = dist;
    if (this.impulseY !== null) { fd = Math.min(dist, this.impulseY - p.y); if (fd <= 0) this.resetImpulse(); else this.tryResetImpulse(); }
    const dmg = fallDamage(fd, mult, this.attribute('safe_fall_distance', 3), this.attribute('fall_damage_multiplier', 1));
    if (dmg <= 0) return false;
    this.resetImpulse();
    g.sounds.play(dmg > 4 ? 'entity.player.big_fall' : 'entity.player.small_fall', 1, 1, [p.x, p.y, p.z]);
    // LivingEntity.playBlockFallSound: the fall sound of the block under the feet
    const under = g.world.getState(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z)), t = info.soundTypes[info.blockData.get(g.blocks.name(under))?.sound ?? 0];
    if (t && !(info.flags[under] & F.AIR)) g.sounds.play(t[6], t[0] * 0.5, t[1] * 0.75, [p.x, p.y, p.z]);
    void state;
    this.hurt(type, dmg);
    return true;
  }

  // ---------------- per tick
  /** a tick of the player's; `runs`: the world runs this tick too (its dropped items, orbs and block entities) */
  tick(runs = true) {
    const g = this.game, p = g.player, info = g.info;
    this.tickCount++;
    this.inv.tick();
    // Player.tick: the swing recharges, and starts over when another item comes into the main hand
    this.attackTicker++;
    { const main = this.inv.items[this.inv.selected]; if (main !== this.lastMain || (main?.id ?? null) !== this.lastMainId) { if ((main?.id ?? null) !== this.lastMainId) this.attackTicker = 0; this.lastMain = main; this.lastMainId = main?.id ?? null; } }
    for (const [id, c] of this.cooldowns) if (c[1] <= this.tickCount) this.cooldowns.delete(id);
    this.trackEquipment();
    // LivingEntity.baseTick: a new block position (or something else worn) runs the location effects of what is worn;
    // EnchantmentHelper.tickEffects
    if (!this.dead && !this.spectator) { this.locationEffects(); this.enchantTicks(); }
    if (this.takeXpDelay > 0) this.takeXpDelay--;
    // ServerPlayer.tick: the warden spawn tracker (dead or alive)
    this.game.sculk.tickTracker();
    // ServerPlayer.doTick: the time statistics (the time since the last death only while alive, the time since the last rest
    // whenever the player is not asleep)
    const st = this.stats;
    st.custom('play_time'); st.custom('total_world_time');
    if (!this.dead) st.custom('time_since_death');
    if (p.keys.shift) st.custom('sneak_time');
    if (!g.sleep.sleeping) st.custom('time_since_rest');
    // (the world goes on while the player is dead: its block entities too)
    if (this.dead) { this.deathTime++; if (runs) { this.entities.tick(null, () => false); this.orbs.tick(null, null, () => false); this.blockEntities.tick(); } return; }
    // LivingEntity.tick: the combat tracker forgets old blows (checked every second)
    if (this.tickCount % 20 === 0) this.recheckCombat();
    // LivingEntity.tick: an arrow falls out every (30 - count) seconds
    if (this.arrowCount > 0) {
      if (this.removeArrowTime <= 0) this.removeArrowTime = 20 * (30 - this.arrowCount);
      if (--this.removeArrowTime <= 0) this.arrowCount--;
    }
    // and so does a bee's stinger
    if (this.stingerCount > 0) {
      if (this.removeStingerTime <= 0) this.removeStingerTime = 20 * (30 - this.stingerCount);
      if (--this.removeStingerTime <= 0) this.stingerCount--;
    }
    // Player.turtleHelmetTick: a turtle shell on the head gives ten seconds of water breathing above the water
    if (this.inv.items[39]?.id === 'turtle_helmet' && !p.eyeInWater) this.effects.add({ id: 'water_breathing', dur: 200, amp: 0, ambient: false, particles: false, icon: true });
    this.effects.tick(this.tickCount);
    if (this.health > this.maxHealth) this.health = this.maxHealth;
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.invulnerableTime > 0) this.invulnerableTime--;
    if (!this.invulnerable) {
      // LivingEntity.baseTick: suffocation, drowning
      const ex = Math.floor(p.x), ey = Math.floor(p.y + p.eyeHeight), ez = Math.floor(p.z), eyeState = g.world.getState(ex, ey, ez);
      if ((info.flags[eyeState] & F.SUFFOCATING) !== 0 && this.inWall()) this.hurt('in_wall', 1);
      else {
        // outside the world border: the blocks beyond its safe zone, times its damage per block
        const wb = g.border;
        if (!wb.withinBox(p.box())) { const dist = wb.distance(p.x, p.z) + wb.safeZone; if (dist < 0 && wb.damagePerBlock > 0) this.hurt('outside_border', Math.max(1, Math.floor(-dist * wb.damagePerBlock))); }
      }
      // (MobEffectUtil.hasWaterBreathing: water breathing, conduit power or a nautilus's breath; shouldEffectsRefillAirsupply:
      // under water the breath alone keeps the air as it is)
      const fx = this.effects, breathes = fx.has('water_breathing') || fx.has('conduit_power') || fx.has('breath_of_the_nautilus');
      if (p.eyeInWater && g.blocks.name(eyeState) !== 'bubble_column') {
        if (!breathes) {
          // LivingEntity.decreaseAirSupply: the oxygen bonus (respiration) saves breath now and then
          const ob = this.attribute('oxygen_bonus', 0);
          if (!(ob > 0 && Math.random() >= 1 / (ob + 1))) this.air -= 1;
          // (entity event 67, LivingEntity.makeDrownParticles, 26.4: eight bubbles from the eyes)
          if (this.air <= -20) { this.air = 0; for (let i = 0; i < 8; i++) g.effects.spawn('bubble', p.x + (Math.random() - Math.random()), p.y + p.eyeHeight + (Math.random() - Math.random()), p.z + (Math.random() - Math.random()), p.vx, p.vy, p.vz); this.hurt('drown', 2); }
        } else if (this.air < 300 && (!fx.has('breath_of_the_nautilus') || fx.has('water_breathing') || fx.has('conduit_power'))) this.air = Math.min(this.air + 4, 300);
      } else if (this.air < 300) this.air = Math.min(this.air + 4, 300);
      // Entity.baseTick: lava and fire
      this.extinguishCooldown--;
      if (p.inLava) { this.fireTicks = Math.max(this.fireTicks, 300); if (this.hurt('lava', 4)) g.sounds.play('entity.generic.burn', 0.4, 2.0 + Math.random() * 0.4, [p.x, p.y, p.z]); }
      if (this.fireTicks > 0) {
        if (p.inWater || (!p.inLava && g.weather.inRain(p.x, p.y, p.z, p.y + p.height))) { this.fireTicks = 0; this.extinguishedSound(); }
        else { if (this.fireTicks % 20 === 0 && !p.inLava) this.hurt('on_fire', 1); this.fireTicks--; }
      }
      if (p.y < g.world.minY - 64) this.hurt('out_of_world', 4);
      this.touch();
      this.tickFood();
    } else if (p.y < g.world.minY - 64) this.hurt('out_of_world', 4);
    this.movementStatistics();
    this.insideBlocks();
    // LivingEntity.aiStep, freezing: thawing out of powder snow, the slowness of the cold underfoot, and a hurt every two
    // seconds once frozen through
    // (26.4: the freezing effect keeps the cold on as powder snow does, its slowness holds in the air too, and it hurts half
    // as much again)
    if (!this.canFreeze() || (!this.inPowderSnow && !this.effects.has('freezing'))) this.ticksFrozen = Math.max(0, this.ticksFrozen - 2);
    p.frost = this.ticksFrozen > 0 ? Math.fround(-0.05 * this.percentFrozen) : 0;
    if (this.tickCount % 40 === 0 && this.ticksFrozen >= 140 && this.canFreeze()) this.hurt('freeze', this.effects.has('freezing') ? 1.5 : 1);
    // Player.aiStep: items within one block around the player (half a block above and below) are picked up
    this.pickUp(runs);
    this.tickDestroy();
    this.tickUse();
    if (runs) this.blockEntities.tick();
  }
  /**
   * Player.aiStep: items within one block around the player (half a block above and below) are picked up, and orbs one every
   * other tick (ExperienceOrb.playerTouch); `move`: the items and orbs themselves tick too
   */
  private pickUp(move: boolean) {
    const p = this.game.player, b = p.box(), pick = !this.dead && this.health > 0 && !this.spectator ? [b[0] - 1, b[1] - 0.5, b[2] - 1, b[3] + 1, b[4] + 0.5, b[5] + 1] : null;
    this.entities.tick(pick, (s) => this.inv.add(s), move);
    this.orbs.tick(pick ? { x: p.x, y: p.y, z: p.z, eyeHeight: p.eyeHeight } : null, pick, (o) => {
      if (this.takeXpDelay !== 0) return false;
      this.takeXpDelay = 2;
      this.game.pickedUp({ kind: 'orb', o }, p);
      const left = this.repairWithXp(o.value);
      if (left > 0) this.giveXp(left); else this.game.sounds.play('entity.experience_orb.pickup', 0.1, (Math.random() - Math.random()) * 0.35 + 0.9, [p.x, p.y, p.z]);
      return true;
    }, move);
  }
  /** a tick of the world between the player's (a tick rate above twenty): the dropped items, orbs and block entities */
  worldTick() { this.pickUp(true); this.blockEntities.tick(); }
  /** Entity.isInWall: the eyes are inside a suffocating block's shape */
  private inWall(): boolean {
    const g = this.game, p = g.player, w = 0.6 * 0.8 / 2, ey = p.y + p.eyeHeight, info = g.info;
    const x0 = p.x - w, x1 = p.x + w, y0 = ey - 5.0e-7, y1 = ey + 5.0e-7, z0 = p.z - w, z1 = p.z + w;
    for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let z = Math.floor(z0); z <= Math.floor(z1); z++) {
      const y = Math.floor(ey), s = g.world.getState(x, y, z);
      if (!(info.flags[s] & F.SUFFOCATING)) continue;
      const a = info.shapes[info.collision[s]];
      for (let i = 0; i < a.length; i += 6) if (x0 < x + a[i + 3] && x1 > x + a[i] && y0 < y + a[i + 4] && y1 > y + a[i + 1] && z0 < z + a[i + 5] && z1 > z + a[i + 2]) return true;
    }
    return false;
  }
  /**
   * Entity.applyEffectsFromBlocks for what holds the player back: cobwebs, berry bushes and powder snow slow the next move
   * (powder snow only around the feet); powder snow freezes, puts a fire out and melts under one who burns. A spectator
   * goes through it all.
   */
  private insideBlocks() {
    const g = this.game, p = g.player, blocks = g.blocks;
    this.inPowderSnow = false; p.wasInPowderSnow = false;
    if (this.spectator || this.dead) return;
    const b = p.box(), E = 1e-5, feet = blocks.name(g.world.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)));
    let snow = false; const melt: number[][] = [];
    for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
      const st = g.world.getState(x, y, z), name = blocks.name(st);
      // ServerPlayer.onInsideBlock: ENTER_BLOCK for every block the player is in
      g.advancements.enterBlock(st);
      // CobwebBlock.entityInside (weaving lets one through faster)
      if (name === 'cobweb') { if (this.effects.has('weaving')) p.makeStuck(0.5, 0.25, 0.5); else p.makeStuck(0.25, 0.05000000074505806, 0.25); }
      else if (name === 'sweet_berry_bush') p.makeStuck(0.800000011920929, 0.75, 0.800000011920929);
      else if (name === 'honey_block') this.honeySlide(x, y, z);
      else if (name === 'powder_snow') {
        snow = true;
        if (feet === 'powder_snow') {
          p.makeStuck(0.8999999761581421, 1.5, 0.8999999761581421);
          // flakes thrown up by one who moves through it
          if ((p.x !== p.ox || p.z !== p.oz) && Math.random() < 0.5) g.effects.spawn('snowflake', p.x, y + 1, p.z, (Math.random() * 2 - 1) * 0.083333336, 0.05000000074505806, (Math.random() * 2 - 1) * 0.083333336);
        }
        if (this.fireTicks > 0) melt.push([x, y, z]);
      }
    }
    // InsideBlockEffectType.FREEZE and EXTINGUISH, after the snow a burning player stands in has melted
    for (const [x, y, z] of melt) g.sim.destroyBlock(x, y, z, false);
    if (snow) {
      // (Entity.wasInPowderSnow for the next tick's move: the climb out with leather boots)
      this.inPowderSnow = true; p.wasInPowderSnow = true;
      this.freezeForTicks(1);
      // Entity.clearFire
      this.fireTicks = Math.min(0, this.fireTicks);
    }
  }
  /** blocks that hurt on contact: cactus and berry bushes the box reaches into, magma underfoot */
  private touch() {
    const g = this.game, p = g.player, b = p.box(), E = 1e-5, blocks = g.blocks;
    for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
      const name = blocks.name(g.world.getState(x, y, z));
      if (name === 'cactus') this.hurt('cactus', 1);
      // BaseFireBlock.entityInside: fire sets alight (the longer one stays, the longer one burns) and burns: 1 a hit, soul fire 2
      else if (name === 'fire' || name === 'soul_fire') {
        // (InsideBlockEffectType.CLEAR_FREEZE: a freeze that ends is heard as a fire put out)
        if (this.ticksFrozen > 0) { this.ticksFrozen = 0; this.extinguishedSound(); }
        if (this.invulnerable) this.fireTicks = Math.max(this.fireTicks, 1);
        else { let ft = this.fireTicks; if (ft < 0) ft++; else ft += 1 + Math.floor(Math.random() * 2); if (ft >= 0 && ft < 160) ft = 160; this.fireTicks = ft; }
        this.hurt('in_fire', name === 'fire' ? 1 : 2);
      }
      else if (name === 'sweet_berry_bush' && +blocks.get(g.world.getState(x, y, z), 'age')! > 0 && (Math.abs(p.x - p.ox) >= 0.003 || Math.abs(p.z - p.oz) >= 0.003)) this.hurt('sweet_berry_bush', 1);
      // WitherRoseBlock.entityInside: withers (not a player who cannot be hurt)
      else if (name === 'wither_rose' && !this.invulnerable) this.effects.add({ id: 'wither', dur: 40, amp: 0 });
      // CampfireBlock.entityInside: a lit campfire burns (1 a hit, a soul campfire 2), on it as much as in it
      else if ((name === 'campfire' || name === 'soul_campfire') && blocks.get(g.world.getState(x, y, z), 'lit') === 'true') this.hurt('campfire', name === 'campfire' ? 1 : 2);
      else if (name === 'water_cauldron' || name === 'lava_cauldron' || name === 'powder_snow_cauldron') {
        // the contents of a cauldron, up to how full it is: water puts out a fire (and a level of it goes), lava burns
        const st = g.world.getState(x, y, z), top = name === 'lava_cauldron' ? 0.9375 : (6 + 3 * +blocks.get(st, 'level')!) / 16;
        if (!(b[0] < x + 0.875 && b[3] > x + 0.125 && b[2] < z + 0.875 && b[5] > z + 0.125 && b[1] < y + top && b[4] > y + 0.25)) continue;
        if (name === 'lava_cauldron') { this.fireTicks = Math.max(this.fireTicks, this.invulnerable ? 1 : 300); if (this.hurt('lava', 4)) g.sounds.play('entity.generic.burn', 0.4, 2.0 + Math.random() * 0.4, [p.x, p.y, p.z]); }
        else if (this.fireTicks > 0) {
          this.fireTicks = 0; this.extinguishedSound();
          // LayeredCauldronBlock.handleEntityOnFireInside (powder snow melts into water as it does)
          const lv = +blocks.get(st, 'level')! - 1, kind = name === 'powder_snow_cauldron' ? 'water_cauldron' : name, ns = lv <= 0 ? blocks.id('cauldron') : blocks.with(blocks.id(kind), 'level', String(lv));
          g.sim.setBlock(x, y, z, ns, 3); g.vibes.atBlock('block_change', x, y, z, null, ns);
        }
      }
    }
    // cactus pricks from the side as well: its collision box is narrower than the block
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = Math.floor(p.x + dx * 0.31), z = Math.floor(p.z + dz * 0.31);
      for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) if (blocks.name(g.world.getState(x, y, z)) === 'cactus') this.hurt('cactus', 1);
    }
    if (p.onGround && !p.crouching && blocks.name(g.world.getState(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z))) === 'magma_block') this.hurt('hot_floor', 1);
    // TurtleEggBlock.stepOn: a player who does not sneak may crack a turtle egg
    if (p.onGround && !p.crouching) g.turtleEggs.tread(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z), 'player', 100);
  }
  /**
   * ServerPlayer.checkMovementStatistics: how far the player went this tick and how (swimming, under water, on water,
   * climbing, walking, sprinting, sneaking, gliding, through the air), in centimetres; swimming and sprinting make hungry.
   * checkRidingStatistics: a passenger counts the distance by what it rides.
   */
  private movementStatistics() {
    const g = this.game, p = g.player, st = this.stats, dx = p.x - p.ox, dy = p.y - p.oy, dz = p.z - p.oz;
    if (dx === 0 && dy === 0 && dz === 0) return;
    // (float)Math.sqrt(d) * 100.0F, rounded
    const cm = (d: number) => Math.round(Math.fround(Math.fround(Math.sqrt(d)) * 100));
    if (p.vehicle) {
      const v = p.vehicle as { isBoat?: boolean; onRails?: boolean; def?: { type: string } }, n = cm(dx * dx + dy * dy + dz * dz), type = v.def?.type;
      const stat = v.isBoat ? 'boat_one_cm' : v.onRails !== undefined ? 'minecart_one_cm' : type === 'pig' ? 'pig_one_cm' : type === 'strider' ? 'strider_one_cm' : type === 'happy_ghast' ? 'happy_ghast_one_cm'
        : type === 'nautilus' || type === 'zombie_nautilus' ? 'nautilus_one_cm' : type && HORSES.has(type) ? 'horse_one_cm' : null;
      if (stat) st.custom(stat, n);
      return;
    }
    if (p.swimming) { const n = cm(dx * dx + dy * dy + dz * dz); if (n > 0) { st.custom('swim_one_cm', n); this.exhaust(0.01 * n * 0.01); } }
    else if (p.eyeInWater) { const n = cm(dx * dx + dy * dy + dz * dz); if (n > 0) { st.custom('walk_under_water_one_cm', n); this.exhaust(0.01 * n * 0.01); } }
    else if (p.inWater) { const n = cm(dx * dx + dz * dz); if (n > 0) { st.custom('walk_on_water_one_cm', n); this.exhaust(0.01 * n * 0.01); } }
    else if (p.onClimbable()) { if (dy > 0) st.custom('climb_one_cm', Math.round(dy * 100)); }
    else if (p.onGround) {
      const n = cm(dx * dx + dz * dz);
      if (n > 0) {
        if (p.sprinting) { st.custom('sprint_one_cm', n); this.exhaust(0.1 * n * 0.01); }
        else if (p.crouching) st.custom('crouch_one_cm', n);
        else st.custom('walk_one_cm', n);
      }
    } else if (p.fallFlying) st.custom('aviate_one_cm', cm(dx * dx + dy * dy + dz * dz));
    else { const n = cm(dx * dx + dz * dz); if (n > 25) st.custom('fly_one_cm', n); }
  }

  // ---------------- items in the world
  /**
   * Player.drop: thrown from the eyes, or scattered when the player dies. `thrown`: thrown out by the player's own hand
   * (ServerPlayer.drop with thrownFromHand: the dropped statistics)
   */
  throwItem(s: ItemStack, randomly = false, thrown = false): ItemEntity {
    if (thrown && s.count > 0) { this.stats.award('dropped', s.id, s.count); this.stats.custom('drop'); }
    const p = this.game.player, DEG = Math.PI / 180;
    let vx: number, vy: number, vz: number;
    if (randomly) { const pow = Math.random() * 0.5, dir = Math.random() * Math.PI * 2; vx = -Math.sin(dir) * pow; vy = 0.2; vz = Math.cos(dir) * pow; }
    else {
      const sx = Math.sin(p.pitch * DEG), cx = Math.cos(p.pitch * DEG), sy = Math.sin(p.yaw * DEG), cy = Math.cos(p.yaw * DEG), dir = Math.random() * Math.PI * 2, pow = 0.02 * Math.random();
      vx = -sy * cx * 0.3 + Math.cos(dir) * pow; vy = -sx * 0.3 + 0.1 + (Math.random() - Math.random()) * 0.1; vz = cy * cx * 0.3 + Math.sin(dir) * pow;
    }
    const e = this.entities.spawn(p.x, p.y + p.eyeHeight - 0.3, p.z, s, vx, vy, vz, 40);
    // Player.drop with retainOwnership (not what spills out at death): the stack knows who threw it
    if (!randomly) e.thrower = true;
    return e;
  }
  /** the drop key: one item of the held stack, or the whole stack */
  dropHeld(all: boolean) {
    const s = this.inv.items[this.inv.selected]; if (!s || this.dead) return;
    const n = all ? s.count : 1;
    this.throwItem(this.items.copy(s, n), false, true);
    this.inv.shrink(this.inv.selected, n);
    this.game.hand.swing(6);
    // ServerPlayer.drop: the next blow starts from nothing (the hand itself only dips when the item is gone)
    this.attackTicker = 0;
  }
  /** simulation events: a block drops its items (EV_DROPS), a falling block broke (2011) */
  onSimEvent(type: number, x: number, y: number, z: number, data: number) {
    if (type === EV_DROPS) { for (const s of this.loot.blockDrops({ state: data, x, y, z, tool: null, entity: false })) this.entities.popResource(x, y, z, s); this.game.mobs.infestedBroken(x, y, z, data); }
    else if (type === EV_MENU) this.game.openMenu(x, y, z, data);
    else if (type === EV_BE_REMOVED) this.blockEntities.removed(x, y, z, data);
    else if (type === EV_BED) this.game.sleep.use(x, y, z, data);
    else if (type === EV_BELL) { this.game.special.ring(x, y, z, ['down', 'up', 'north', 'south', 'west', 'east'][data]); this.game.raids.bellRung(x, y, z); }
    else if (type === EV_HIVE_FIRE) this.game.beehives.fireNext(x, y, z);
    else if (type === EV_SPARKLE) {
      // RedStoneOreBlock.spawnParticles: red dust on every face that is not covered
      const g = this.game, R = Math.random, D = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
      for (const d of D) {
        if (g.info.flags[g.world.getState(x + d[0], y + d[1], z + d[2])] & F.SOLID_RENDER) continue;
        g.effects.spawn('dust', x + (d[0] ? 0.5 + 0.5625 * d[0] : R()), y + (d[1] ? 0.5 + 0.5625 * d[1] : R()), z + (d[2] ? 0.5 + 0.5625 * d[2] : R()), 0, 0, 0, [1, 0, 0]);
      }
    }
    else if (type === 2011 || type === 2012) {
      // Fallable.onBrokenAfterFall: an anvil that breaks after a fall makes its sound (level event 1029); a block that would
      // drop its item does neither without the game rule entity_drops
      const g = this.game, name = g.blocks.name(data);
      if (type === 2011 && !g.rules.entityDrops) return;
      if (g.info.isA(name, 'AnvilBlock')) g.sounds.play('block.anvil.destroy', 1, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
      // SpeleothemBlock.onBrokenAfterFall: a stalactite that comes down breaks with its own sound (level events 1045, 1052 and,
      // 26.4, 1055 for an icicle)
      else if (type === 2011 && g.info.isA(name, 'SpeleothemBlock')) g.sounds.play(name === 'sulfur_spike' ? 'block.sulfur_spike.land' : name === 'icicle' ? 'block.icicle.land' : 'block.pointed_dripstone.land', 2, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
      // a suspicious block that finds nowhere to land is simply gone (FallingBlockEntity.disableDrop: no item, and without
      // a drop no onBrokenAfterFall either)
      if (type === 2011 && g.info.isA(name, 'BrushableBlock')) return;
      // BrushableBlock.onBrokenAfterFall (a drop cancelled): it breaks where it is, with GameEvent.BLOCK_DESTROY at its middle
      if (type === 2012 && g.info.isA(name, 'BrushableBlock')) { g.sim.event(2001, x, y, z, data); g.vibes.post('block_destroy', x + 0.5, y + 0.49, z + 0.5, null, data); return; }
      const item = g.info.blockData.get(name)?.item; if (type === 2011 && item && item !== 'air') this.entities.spawn(x + 0.5, y, z + 0.5, { id: item, count: 1 });
    }
    // FallingBlockEntity.tick: falling for half a minute (or out of the world) it is gone, its item dropped (not a suspicious block's)
    else if (type === 2013) {
      const g = this.game, name = g.blocks.name(data), item = g.info.blockData.get(name)?.item;
      if (g.rules.entityDrops && !g.info.isA(name, 'BrushableBlock') && item && item !== 'air') this.entities.spawn(x + 0.5, y, z + 0.5, { id: item, count: 1 });
    }
    // AnvilBlock.onLand (level event 1031)
    else if (type === 2010 && this.game.info.isA(this.game.blocks.name(data), 'AnvilBlock')) this.game.sounds.play('block.anvil.land', 0.3, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
  }

  // ---------------- mining (MultiPlayerGameMode and ServerPlayerGameMode)
  /** Tool.getMiningSpeed / isCorrectForDrops for the held item */
  private toolRule(state: number, key: 'speed' | 'correct_for_drops'): number | boolean | undefined {
    const g = this.game, tool = g.itemData.get(this.inv.held?.id, 'tool'); if (!tool) return undefined;
    const name = g.blocks.name(state);
    for (const r of tool.rules ?? []) {
      if (r[key] === undefined) continue;
      const list: string[] = Array.isArray(r.blocks) ? r.blocks : [r.blocks];
      if (list.some((bk) => (bk.startsWith('#') ? (g.worldgen.blockTags[bk.slice(1)] ?? g.worldgen.blockTags['minecraft:' + bk.slice(1)] ?? []).some((n: string) => n.replace(/^minecraft:/, '') === name) : bk.replace(/^minecraft:/, '') === name))) return r[key];
    }
    return key === 'speed' ? tool.default_mining_speed ?? 1 : false;
  }
  hasCorrectTool(state: number): boolean { return !(this.game.info.flags[state] & F.NEEDS_TOOL) || this.toolRule(state, 'correct_for_drops') === true; }
  /** Player.getDestroySpeed */
  private digSpeed(state: number): number {
    const p = this.game.player;
    let speed = (this.toolRule(state, 'speed') as number | undefined) ?? 1;
    // the mining_efficiency attribute (efficiency) adds to a tool that is fast on the block
    if (speed > 1) speed += this.attribute('mining_efficiency', 0);
    // haste (or conduit power) a fifth faster per level; mining fatigue slows to a crawl
    const haste = Math.max(this.effects.amp('haste'), this.effects.amp('conduit_power'));
    if (haste >= 0) speed *= 1 + (haste + 1) * 0.2;
    const fat = this.effects.amp('mining_fatigue');
    if (fat >= 0) speed *= fat === 0 ? 0.3 : fat === 1 ? 0.09 : fat === 2 ? 0.0027 : 8.1e-4;
    // the block_break_speed attribute
    speed *= Math.fround(this.attribute('block_break_speed', 1));
    if (p.eyeInWater) speed *= this.attribute('submerged_mining_speed', 0.2);
    if (!p.onGround) speed /= 5;
    return Math.fround(speed);
  }
  /** BlockBehaviour.getDestroyProgress: the share of the block one tick of digging removes */
  progressPerTick(state: number): number {
    const hardness = this.game.info.destroySpeed[state];
    if (hardness === -1) return 0;
    return Math.fround(Math.fround(this.digSpeed(state) / hardness) / (this.hasCorrectTool(state) ? 30 : 100));
  }
  get destroyStage(): number { return this.destroying && this.destroyProgress > 0 ? Math.trunc(this.destroyProgress * 10) : -1; }
  private sameTarget(h: Hit): boolean { return h.x === this.destroyX && h.y === this.destroyY && h.z === this.destroyZ && (this.items.same(this.inv.held, this.destroyingItem) || (!this.inv.held && !this.destroyingItem)); }
  /** the attack key went down on a block. True when the block is gone already. */
  startDestroy(h: Hit): boolean {
    const g = this.game, state = g.world.getState(h.x, h.y, h.z);
    if (this.destroying && this.sameTarget(h)) return false;
    const air = (g.info.flags[state] & F.AIR) !== 0;
    // MultiPlayerGameMode.startDestroyBlock: the tutorial hears of the start
    g.tutorial.onDestroyBlock(state, 0);
    // (on a server: a dig of another block ends, this one starts; the server breaks it, this side only shows it)
    if (g.remote) { if (this.destroying) g.remote.dig(2, this.destroyX, this.destroyY, this.destroyZ, h.face); g.remote.dig(0, h.x, h.y, h.z, h.face); }
    if (!air && this.progressPerTick(state) >= 1) { if (g.remote) g.remote.predictBreak(h.x, h.y, h.z); else this.destroyBlock(h.x, h.y, h.z); return true; }
    this.destroying = true; this.destroyX = h.x; this.destroyY = h.y; this.destroyZ = h.z; this.destroyFace = h.face;
    this.destroyingItem = this.inv.held ? this.items.copy(this.inv.held) : null; this.destroyProgress = 0; this.destroyTicks = 0; this.destroyStart = g.gameTime;
    g.effects.hitBlock(h.x, h.y, h.z, h.face, state); this.hitSound(state, h.x, h.y, h.z);
    // Block.attack: redstone ore lights up when it is hit, a note block plays its note; the dragon egg gets away
    // (ServerPlayerGameMode: not in creative)
    g.sim.redstone.touchOre(h.x, h.y, h.z);
    if (g.sim.redstone.noteAttack(h.x, h.y, h.z)) this.stats.custom('play_noteblock');
    if (!this.creative && g.blocks.name(state) === 'dragon_egg') g.sim.eggTeleport(state, h.x, h.y, h.z);
    return false;
  }
  /** the attack key is held. Returns whether the arm swings. */
  continueDestroy(h: Hit): boolean {
    const g = this.game;
    if (this.destroyDelay > 0) { this.destroyDelay--; return true; }
    if (!this.destroying || !this.sameTarget(h)) { this.startDestroy(h); return true; }
    const state = g.world.getState(h.x, h.y, h.z);
    if (g.info.flags[state] & F.AIR) { this.destroying = false; return false; }
    this.destroyProgress += this.progressPerTick(state); this.destroyTicks++;
    // (on a server: MultiPlayerGameMode.continueDestroyBlock tells it of a new face while the block is not yet broken)
    const turned = this.destroyFace !== h.face; this.destroyFace = h.face;
    g.tutorial.onDestroyBlock(state, Math.min(Math.max(this.destroyProgress, 0), 1));
    if (this.destroyProgress >= 1) {
      this.destroying = false;
      if (g.remote) { g.remote.dig(3, h.x, h.y, h.z, h.face); g.remote.predictBreak(h.x, h.y, h.z); } else this.destroyBlock(h.x, h.y, h.z);
      this.destroyProgress = 0; this.destroyTicks = 0; this.destroyDelay = 5;
    } else if (turned && g.remote) g.remote.dig(1, h.x, h.y, h.z, h.face);
    return true;
  }
  stopDestroy() {
    if (!this.destroying) return;
    // (MultiPlayerGameMode.stopDestroyBlock: the abort names the face down)
    this.game.remote?.dig(2, this.destroyX, this.destroyY, this.destroyZ, 0);
    this.game.tutorial.onDestroyBlock(this.game.world.getState(this.destroyX, this.destroyY, this.destroyZ), -1);
    this.destroying = false; this.destroyProgress = 0; this.resetAttackStrength();
  }
  private hitSound(state: number, x: number, y: number, z: number) {
    const info = this.game.info, t = info.soundTypes[info.blockData.get(this.game.blocks.name(state))?.sound ?? 0];
    if (t) this.game.sounds.play(t[5], (t[0] + 1) / 8, t[1] * 0.5, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** ServerPlayerGameMode.tick: a chip flies off every tick, every fourth tick the block sounds */
  private tickDestroy() {
    if (!this.destroying) return;
    const g = this.game, state = g.world.getState(this.destroyX, this.destroyY, this.destroyZ);
    if (g.info.flags[state] & F.AIR) { this.destroying = false; return; }
    const spent = g.gameTime - this.destroyStart;
    if (spent <= 0) return;
    g.effects.hitBlock(this.destroyX, this.destroyY, this.destroyZ, this.destroyFace, state);
    if (spent % 4 === 0) this.hitSound(state, this.destroyX, this.destroyY, this.destroyZ);
  }
  /** ServerPlayerGameMode.destroyBlock for a survival player */
  private destroyBlock(x: number, y: number, z: number) {
    const g = this.game, info = g.info; let state = g.world.getState(x, y, z);
    if (info.flags[state] & F.AIR) return;
    // (a mod may keep the block)
    if (g.mods.emit('blockBreak', { x, y, z, block: 'minecraft:' + g.blocks.name(state), creative: false }).cancelled) return;
    const tool = this.inv.held ? this.items.copy(this.inv.held) : null, correct = this.hasCorrectTool(state);
    // ServerPlayerGameMode.destroyBlock: the block entity is taken before the block goes (its loot copies from it)
    let be = this.blockEntities.get(x, y, z);
    if (be?.lootTable) be = this.blockEntities.ensure(x, y, z);
    if (be) be = { ...be, items: be.items?.map((i) => (i ? this.items.copy(i) : null)), bees: be.bees ? JSON.parse(JSON.stringify(be.bees)) : be.bees };
    // DecoratedPotBlock.playerWillDestroy: a tool that breaks pots cracks it first (it shatters, into its sherds)
    state = g.archaeology.playerWillDestroy(x, y, z, state);
    g.playBreak(state, x, y, z);
    // Block.playerWillDestroy: breaking what piglins guard angers them, seen or not; GameEvent.BLOCK_DESTROY by the player
    if (g.mobs.world.blockTag(state, 'guarded_by_piglins')) g.mobs.angerPiglins(false);
    g.vibes.post('block_destroy', x + 0.5, y + 0.5, z + 0.5, g.mobs.player, state);
    // CreakingHeartBlock.playerWillDestroy: its creaking dies, and a natural heart gives experience
    if (g.hearts.isHeart(state)) g.hearts.playerWillDestroy(x, y, z, state, false);
    // TripWireBlock.playerWillDestroy: string cut with shears is disarmed first, so the hooks let go without a signal
    if (this.inv.held?.id === 'shears' && g.blocks.name(state) === 'tripwire') g.sim.setBlock(x, y, z, g.blocks.with(state, 'disarmed', 'true'), 260);
    const changed = g.sim.setBlock(x, y, z, g.sim.legacyBlock(info.fluid[state]), 3);
    // ItemStack.mineBlock: tools wear down on blocks that take time to break, and count as used
    const heldId = this.inv.held?.id, t = g.itemData.get(heldId, 'tool');
    if (t && info.destroySpeed[state] !== 0 && (t.damage_per_block ?? 1) > 0) this.damageHeld(t.damage_per_block ?? 1);
    if (t && heldId) this.stats.award('used', heldId);
    if (!changed || !correct) return;
    const name = g.blocks.name(state);
    // Block.playerDestroy: the mined statistic, and the exhaustion of breaking a block
    this.stats.award('mined', name);
    this.exhaust(0.005);
    // IceBlock.playerDestroy (ice, frost walker's ice, brittle ice): the drops, then unless the tool has an enchantment that
    // keeps ice from melting (prevents_ice_melting: silk touch) it melts: into nothing where water evaporates, else into what
    // it melts into (water; brittle ice into air) over a block of ice_melts_when_destroyed_above or a liquid
    if (info.isA(name, 'IceBlock')) {
      for (const s of this.loot.blockDrops({ state, x, y, z, tool, entity: true })) this.entities.popResource(x, y, z, s);
      if (tool?.ench && Object.keys(tool.ench).some((e) => this.ench.inTag(e, 'prevents_ice_melting'))) return;
      if (g.sim.waterEvaporates) { g.sim.setBlock(x, y, z, g.blocks.id('air'), 3); return; }
      const below = g.world.getState(x, y - 1, z);
      if (g.sim.rules.tag('ice_melts_when_destroyed_above')[below] === 1 || (info.flags[below] & F.LIQUID) !== 0) g.sim.setBlock(x, y, z, g.blocks.id(name === 'brittle_ice' ? 'air' : 'water'), 3);
      return;
    }
    for (const s of this.loot.blockDrops({ state, x, y, z, tool, entity: true, be })) this.entities.popResource(x, y, z, s);
    // BeehiveBlock.playerDestroy: without silk touch the bees come out after the player
    if (g.mobs.world.blockTag(state, 'beehives')) g.beehives.playerDestroy(x, y, z, state, be, tool);
    // TurtleEggBlock.playerDestroy: the eggs break one at a time (the rest are put back)
    if (name === 'turtle_egg') g.turtleEggs.decrease(x, y, z, state);
    // Block.spawnAfterBreak: ores, spawners and sculk give experience
    this.orbs.forBlock(name, x, y, z, (n) => Math.trunc(this.ench.modify(tool, 'block_experience', n, { tool }, this.erand)));
    // InfestedBlock.spawnAfterBreak
    g.mobs.infestedBroken(x, y, z, state, tool);
  }
  /** ItemStack.hurtAndBreak for the held item */
  damageHeld(amount: number, becomes?: string) { this.damageSlot(this.inv.heldSlot, amount, becomes); }
  // ---------------- using items (LivingEntity.startUsingItem, Consumable, BowItem, BlocksAttacks)
  /** ticks left of the item use in progress (0: none) and its full length */
  useRemaining = 0; useTotal = 0; private useItem: ItemStack | null = null; /** the hand that uses: 0 main, 1 off */ useHand = 0;
  /** what kind of use it is (ItemUseAnimation) */
  useKind: UseKind = '';
  /** LivingEntity.getTicksUsingItem */
  get ticksUsing(): number { return this.useRemaining > 0 ? this.useTotal - this.useRemaining : 0; }
  /** the id of the item in use */
  get usedItemId(): string | null { return this.useRemaining > 0 && this.useItem ? this.useItem.id : null; }
  private beginUse(s: ItemStack, ticks: number, kind: UseKind) {
    const g = this.game;
    this.useRemaining = this.useTotal = ticks; this.useItem = s; this.useHand = this.inv.hand; this.useKind = kind; g.player.usingItem = true;
    // LivingEntity.startUsingItem: GameEvent.ITEM_INTERACT_START (ItemStack.causeUseVibration: not for spears)
    this.useVibration(s, 'item_interact_start');
    // UseEffects: most items slow the player to a fifth and do not let a sprint start
    const fx = g.itemData.get(s.id, 'use_effects'); g.player.useCanSprint = !!fx?.can_sprint; g.player.useSpeed = fx?.speed_multiplier ?? 0.2;
  }
  /**
   * Player.getProjectile: what a bow or a crossbow would shoot. The hands come first, the off hand before the main hand (a
   * crossbow also takes a firework rocket from there), then the inventory in order, arrows only.
   */
  private findProjectile(weapon = 'bow'): { slot: number; stack: ItemStack } | null {
    const it = this.inv.items, ok = (st: ItemStack | null) => !!st && this.items.inTag(st.id, 'arrows');
    const held = (st: ItemStack | null) => ok(st) || (weapon === 'crossbow' && st?.id === 'firework_rocket');
    for (const slot of [40, this.inv.selected]) if (held(it[slot])) return { slot, stack: it[slot]! };
    for (let slot = 0; slot < it.length; slot++) if (ok(it[slot])) return { slot, stack: it[slot]! };
    return null;
  }
  // ---------------- crossbows (CrossbowItem)
  /** CrossbowItem.startSoundPlayed and midLoadSoundPlayed: fields of the item, so every crossbow shares them */
  private xbowStart = false; private xbowMid = false;
  /** CrossbowItem.getChargeDuration: 1.25 seconds, less with quick charge (EnchantmentHelper.modifyCrossbowChargingTime) */
  chargeDuration(s: ItemStack | null | undefined): number { return Math.floor(Math.fround(Math.max(0, this.ench.unfiltered(s, 'crossbow_charge_time', Math.fround(1.25), this.erand))) * 20); }
  /** CrossbowItem.ChargeType as the item model shows it: -3 loaded with an arrow, -4 with a rocket, -1 not loaded */
  static chargeLook(s: ItemStack | null | undefined): number { return !s?.charged?.length ? -1 : s.charged.some((x) => x.id === 'firework_rocket') ? -4 : -3; }
  /**
   * ProjectileWeaponItem.draw and useAmmo: what a crossbow takes in. One arrow (or rocket) is spent; multishot adds copies that
   * cost nothing, and so does everything a creative player loads (those can then only be picked up in creative).
   */
  private drawAmmo(weapon: ItemStack): ItemStack[] {
    const found = this.findProjectile('crossbow'), proj: ItemStack | null = found ? found.stack : this.creative ? { id: 'arrow', count: 1 } : null;
    if (!proj) return [];
    const n = Math.max(0, Math.trunc(this.ench.modify(weapon, 'projectile_count', 1, { tool: weapon }, this.erand)));
    const copy = this.items.copy(proj), out: ItemStack[] = [];
    for (let i = 0; i < n; i++) {
      const src: ItemStack = i === 0 ? proj : copy;
      const use = i === 0 && !this.creative ? Math.trunc(this.ench.modify(weapon, 'ammo_use', 1, { tool: src }, this.erand)) : 0;
      if (use > src.count) continue;
      if (use === 0) { const c = this.items.copy(src, 1); c.intangible = true; out.push(c); continue; }
      out.push(this.items.copy(src, use));
      if (found && src === proj) this.inv.shrink(found.slot, use); else src.count -= use;
    }
    return out;
  }
  /** CrossbowItem.onUseTick: the loading sounds at a fifth and at half of the charge, then the load itself once it is full */
  private crossbowTick(slot: number, remaining: number) {
    const g = this.game, p = g.player, s = this.inv.items[slot]; if (!s) return;
    const snd = this.ench.pickHighest(s, 'crossbow_charging_sounds') ?? XBOW_SOUNDS, at: [number, number, number] = [p.x, p.y, p.z];
    const pct = Math.fround(this.useTotal - remaining) / this.chargeDuration(s);
    if (pct < 0.2) this.xbowStart = this.xbowMid = false;
    if (pct >= 0.2 && !this.xbowStart) { this.xbowStart = true; if (snd.start) g.sounds.play(noNs(snd.start), 0.5, 1, at); }
    if (pct >= 0.5 && !this.xbowMid) { this.xbowMid = true; if (snd.mid) g.sounds.play(noNs(snd.mid), 0.5, 1, at); }
    if (pct >= 1 && !s.charged?.length) {
      const drawn = this.drawAmmo(s); if (!drawn.length) return;
      // a new stack, as the server would send it: the hand shows the change
      this.inv.items[slot] = { ...this.items.copy(s), charged: drawn };
      if (snd.end) g.sounds.play(noNs(snd.end), 1, 1 / (Math.random() * 0.5 + 1) + 0.2, at);
    }
  }
  /** CrossbowItem.performShooting: everything loaded leaves at once, fanned out by multishot; a player's bolts are critical */
  private shootCrossbow(slot: number) {
    const g = this.game, p = g.player, bow = this.inv.items[slot]; if (!bow?.charged?.length) return;
    const loaded = bow.charged, weapon = this.items.copy(bow); delete weapon.charged;
    this.inv.items[slot] = weapon;
    // CrossbowItem.use: a shot counts the crossbow as used
    this.stats.award('used', weapon.id);
    g.advancements.itemOnly('shot_crossbow', weapon);
    const power = loaded.some((x) => x.id === 'firework_rocket') ? 1.6 : 3.15;
    // ProjectileWeaponItem.shoot: the bolts are spread evenly over twice the spread angle, alternately to each side
    const max = Math.fround(Math.max(0, this.ench.modify(weapon, 'projectile_spread', 0, { tool: weapon }, this.erand)));
    const n = loaded.length, step = n === 1 ? 0 : Math.fround((2 * max) / (n - 1)), offset = Math.fround((((n - 1) % 2) * step) / 2);
    let dir = 1;
    for (let i = 0; i < n; i++) {
      const proj = loaded[i], angle = offset + dir * Math.trunc((i + 1) / 2) * step; dir = -dir;
      g.projectiles.shootCrossbow(proj, this.items.copy(weapon), power, 1, angle);
      // CrossbowItem.getShotPitch: the first at its own pitch, the others higher or lower by turns
      g.sounds.play('item.crossbow.shoot', 1, i === 0 ? 1 : 1 / (Math.random() * 0.5 + 1.8) + ((i & 1) === 1 ? 0.63 : 0.43), [p.x, p.y, p.z]);
      this.damageSlot(slot, proj.id === 'firework_rocket' ? 3 : 1);
      if (!this.inv.items[slot]) break;
    }
  }
  /**
   * Item.use for the held item (MultiPlayerGameMode.useItem): 0 nothing happened, 1 success (the arm swings), 2 the item is
   * in use now or was used up without a swing.
   */
  /** BrushItem.useOn: ten seconds of brushing (ItemUseAnimation.BRUSH) */
  startBrush() { const s = this.inv.held; if (s && this.useRemaining <= 0) this.beginUse(s, 200, 'brush'); }
  startUse(): number {
    const g = this.game, s = this.inv.held; if (!s || this.dead || this.useRemaining > 0 || this.isOnCooldown(s.id)) return 0;
    const d = g.itemData, c = d.get(s.id, 'consumable'), food = d.get(s.id, 'food');
    // BowItem.use: there must be an arrow somewhere (creative players need none)
    if (s.id === 'bow') { if (!this.creative && !this.findProjectile()) return 0; this.beginUse(s, 72000, 'bow'); return 2; }
    // TridentItem.use: not when the next use would break it, and one with riptide only in water or rain
    if (s.id === 'trident') {
      if (this.nextDamageWillBreak(s) || (this.riptide(s) > 0 && !this.inWaterOrRain())) return 0;
      this.beginUse(s, 72000, 'trident'); return 2;
    }
    // InstrumentItem.use: the horn is raised and sounds as far as its range reaches (a sixteenth of it is the volume), and it
    // cannot sound again until its time is up
    const ins = s.instrument ?? d.get(s.id, 'instrument');
    if (ins) {
      const def = this.gameData.instruments?.[ins]; if (!def) return 0;
      const p = g.player, ticks = Math.floor(def.duration * 20);
      this.beginUse(s, ticks, 'horn');
      this.stats.award('used', s.id);
      g.sounds.play(def.sound, def.range / 16, 1, [p.x, p.y, p.z]);
      g.vibes.post('instrument_play', p.x, p.y, p.z, g.mobs.player);
      if (ticks > 0) this.addCooldown(s.id, ticks);
      return 2;
    }
    // BundleItem.use: held out for up to ten seconds while what it holds is let out
    if (this.bundles.is(s.id)) { this.beginUse(s, 200, 'bundle'); return 1; }
    // SpyglassItem.use: up to the eye for a minute at the most
    if (s.id === 'spyglass') { const p = g.player; g.sounds.play('item.spyglass.use', 1, 1, [p.x, p.y, p.z]); this.stats.award('used', s.id); this.beginUse(s, 1200, 'spyglass'); return 2; }
    // CrossbowItem.use: a loaded crossbow shoots at once; an empty one is drawn when there is something to load
    if (s.id === 'crossbow') {
      if (s.charged?.length) { this.shootCrossbow(this.inv.heldSlot); return 2; }
      if (!this.creative && !this.findProjectile('crossbow')) return 0;
      this.xbowStart = this.xbowMid = false; this.beginUse(s, 72000, 'crossbow'); return 2;
    }
    if (c) {
      // food is eaten by the hungry (or when it can always be eaten)
      if (food && !(food.can_always_eat || this.creative || this.food < 20)) return 0;
      const ticks = Math.trunc(Math.fround(c.consume_seconds ?? 1.6) * 20);
      if (ticks <= 0) { this.finishUse(s); return 2; }
      this.beginUse(s, ticks, 'eat');
      return 2;
    }
    // Equippable.swapWithEquipmentSlot: armour goes on from the hand and what was worn comes back into it
    const eq = d.get(s.id, 'equippable'), slot: number | undefined = eq ? EQUIPMENT[eq.slot] : undefined;
    if (eq && eq.swappable !== false && slot !== undefined) {
      const inv = this.inv, worn = inv.items[slot];
      // (nothing worn with Curse of Binding comes off, but in creative)
      if (this.items.same(s, worn) || (worn && !this.creative && this.ench.has(worn, 'prevent_armor_change'))) return 0;
      this.stats.award('used', s.id);
      if (s.count <= 1) { inv.items[slot] = this.creative ? this.items.copy(s) : s; inv.items[inv.heldSlot] = worn ?? (this.creative ? s : null); }
      else {
        inv.items[slot] = this.items.copy(s, 1); if (!this.creative) inv.shrink(inv.heldSlot, 1);
        if (worn) { inv.add(worn); if (worn.count > 0) this.throwItem(worn); }
      }
      return 1;
    }
    // items that block attacks are held up for as long as the use key is down
    if (d.get(s.id, 'blocks_attacks')) { this.beginUse(s, 72000, 'block'); return 2; }
    // a kinetic weapon (a spear) is held out for a charge; it remembers whom it strikes for as long as it is held
    const kw = d.get(s.id, 'kinetic_weapon');
    if (kw) {
      this.beginUse(s, 72000, 'spear'); g.spears.recent = new Map();
      if (kw.sound) { const p = g.player; g.sounds.play(noNs(String(kw.sound)), 1, 1, [p.x, p.y, p.z]); }
      return 2;
    }
    return 0;
  }
  stopUse() {
    // LivingEntity.stopUsingItem: GameEvent.ITEM_INTERACT_FINISH when something was in use
    if (this.useItem && this.useKind) this.useVibration(this.useItem, 'item_interact_finish');
    this.useRemaining = 0; this.useItem = null; this.useKind = ''; if (this.game.player) this.game.player.usingItem = false; if (this.game.spears) this.game.spears.recent = null;
  }
  /** ItemStack.causeUseVibration: the use_effects of most items make the player's use of them a game event */
  useVibration(s: ItemStack, event: string) {
    const g = this.game, p = g.player;
    if (g.itemData.get(s.id, 'use_effects')?.interact_vibrations === false || !g.mobs) return;
    g.vibes.post(event, p.x, p.y, p.z, g.mobs.player);
  }
  /** LivingEntity.releaseUsingItem: the use key was let go (a drawn bow shoots, BowItem.releaseUsing) */
  releaseUse() {
    // (on a server: MultiPlayerGameMode.releaseUsingItem, the server shoots)
    if (this.game.remote) { this.game.remote.releaseUse(); this.stopUse(); return; }
    const g = this.game, p = g.player, s = this.useItem, slot = this.useHand === 1 ? 40 : this.inv.selected;
    // CrossbowItem.useOnRelease: the use ticks once more as it ends (it may just have reached full charge)
    if (s && this.useKind === 'crossbow' && this.inv.items[slot]?.id === s.id) this.crossbowTick(slot, this.useRemaining);
    if (s && this.useKind === 'bow' && this.inv.items[slot]?.id === s.id) {
      const ammo = this.findProjectile(), pow = bowPower(this.ticksUsing);
      if ((ammo || this.creative) && !(pow < 0.1)) {
        // ProjectileWeaponItem.draw: one arrow is used up, unless the player has no need of materials (then nobody can pick it up)
        const id = ammo?.stack.id ?? 'arrow', bow = this.inv.items[slot] ?? undefined;
        // EnchantmentHelper.processAmmoUse: infinity spends no plain arrow (that arrow can then only be picked up in creative)
        const use = Math.trunc(this.ench.modify(bow, 'ammo_use', 1, { tool: ammo?.stack ?? { id, count: 1 } }, this.erand));
        if (!this.creative && ammo && use > 0) this.inv.shrink(ammo.slot, 1);
        g.projectiles.shootFromPlayer(Math.fround(pow * 3), 1, pow === 1, ammo?.stack ?? { id, count: 1 }, this.creative || use === 0 ? 2 : 1, bow ? this.items.copy(bow) : undefined);
        this.damageSlot(slot, 1);
        g.sounds.play('entity.arrow.shoot', 1, 1 / (Math.random() * 0.4 + 1.2) + pow * 0.5, [p.x, p.y, p.z]);
        // BowItem.releaseUsing: the bow counts as used
        this.stats.award('used', s.id);
      }
    }
    // SpyglassItem.releaseUsing
    if (s && this.useKind === 'spyglass') g.sounds.play('item.spyglass.stop_using', 1, 1, [p.x, p.y, p.z]);
    const ticks = this.ticksUsing, trident = !!s && this.useKind === 'trident' && this.inv.items[slot]?.id === s.id;
    this.stopUse();
    if (trident) this.releaseTrident(slot, ticks);
  }
  /** ItemStack.nextDamageWillBreak */
  private nextDamageWillBreak(s: ItemStack): boolean { return this.items.damageable(s) && (s.damage ?? 0) >= this.items.maxDamage(s.id) - 1; }
  /** EnchantmentHelper.getTridentSpinAttackStrength: how hard riptide throws the player (0 without it) */
  private riptide(s: ItemStack): number { return this.ench.unfiltered(s, 'trident_spin_attack_strength', 0, this.erand); }
  /** Entity.isInWaterOrRain for the player */
  private inWaterOrRain(): boolean { const p = this.game.player; return p.inWater || this.game.weather.inRain(p.x, p.y, p.z, p.y + p.height); }
  /** ItemStack.hurtWithoutBreaking: wear (less with unbreaking) that stops one short of breaking the item; none in creative */
  private wearWithoutBreaking(s: ItemStack, amount: number) {
    if (this.creative || !this.items.damageable(s)) return;
    amount = Math.trunc(this.ench.modify(s, 'item_damage', amount, { tool: s }, this.erand)); if (amount === 0) return;
    s.damage = Math.min((s.damage ?? 0) + amount, this.items.maxDamage(s.id) - 1);
  }
  /**
   * TridentItem.releaseUsing: after half a second a trident is thrown (a creative player keeps it), or with riptide, in water or
   * rain and riding nothing, the player is flung along the look and spins for a second, striking the first thing it meets
   */
  private releaseTrident(slot: number, held: number) {
    const g = this.game, p = g.player, st = this.inv.items[slot];
    if (!st || held < 10) return;
    const rip = this.riptide(st);
    if (rip > 0 && !(this.inWaterOrRain() && !p.vehicle)) return;
    if (this.nextDamageWillBreak(st)) return;
    const sound = noNs(String(this.ench.pickHighest(st, 'trident_sound') ?? 'item.trident.throw'));
    this.wearWithoutBreaking(st, 1);
    // TridentItem.releaseUsing: thrown or spun with, it counts as used
    this.stats.award('used', st.id);
    if (rip === 0) {
      // ItemStack.consumeAndReturn: the trident leaves the hand, except for a player who needs no materials
      const thrown = this.items.copy(st, 1); if (!this.creative) this.inv.shrink(slot, 1);
      const t = g.projectiles.throwTrident(thrown, this.creative);
      g.sounds.play(sound, 1, 1, [t.x, t.y, t.z]);
      return;
    }
    const f = Math.fround, yr = f(p.yaw * (Math.PI / 180)), xr = f(p.pitch * (Math.PI / 180));
    let xd = f(-Math.sin(yr) * Math.cos(xr)), yd = f(-Math.sin(xr)), zd = f(Math.cos(yr) * Math.cos(xr));
    const k = f(rip / f(Math.sqrt(xd * xd + yd * yd + zd * zd)));
    xd = f(xd * k); yd = f(yd * k); zd = f(zd * k);
    p.vx += xd; p.vy += yd; p.vz += zd;
    this.startSpin(20, 8, st);
    if (p.onGround) p.moveSelf(0, f(1.1999999), 0);
    g.sounds.play(sound, 1, 1, [p.x, p.y, p.z]);
  }
  /**
   * LivingEntity.currentImpulseImpactPos (its height) and currentImpulseContextResetGraceTime: after a mace smash a fall
   * counts only from below where the blow was struck
   */
  impulseY: number | null = null; private impulseGrace = 0;
  /** LivingEntity.setIgnoreFallDamageFromCurrentImpulse */
  ignoreFallFromImpulse(ignore: boolean, y: number) { if (ignore) { this.impulseGrace = Math.max(this.impulseGrace, 40); this.impulseY = y; } else this.impulseGrace = 0; }
  /** LivingEntity.resetCurrentImpulseContext and tryResetCurrentImpulseContext (once the grace time is over) */
  resetImpulse() { this.impulseGrace = 0; this.impulseY = null; }
  tryResetImpulse() { if (this.impulseGrace === 0) this.resetImpulse(); }
  /** LivingEntity.getArrowCount and removeArrowTime: arrows stuck in the player, each falling out after a while */
  arrowCount = 0; private removeArrowTime = 0;
  /** LivingEntity.getStingerCount and removeStingerTime: the stingers bees left in the player */
  stingerCount = 0; private removeStingerTime = 0;
  /** LivingEntity.autoSpinAttackDmg and autoSpinAttackItemStack: what a riptide spin strikes with */
  private spinDmg = 0; private spinItem: ItemStack | null = null;
  /** Player.startAutoSpinAttack */
  startSpin(ticks: number, dmg: number, item: ItemStack) { this.game.player.spinTicks = ticks; this.spinDmg = dmg; this.spinItem = item; }
  /**
   * LivingEntity.aiStep and checkAutoSpinAttack: while the spin lasts, the first living thing in the space the player swept
   * through this tick takes the blow (Player.attack with the trident's 8 damage) and the player bounces back off it; running
   * into a wall ends the spin
   */
  tickSpin(before: number[]) {
    const g = this.game, p = g.player;
    // ServerGamePacketListenerImpl.handleMovePlayer: on the ground, in a liquid, on a ladder or gliding, the push is over
    // once its grace time is (and LivingEntity.aiStep counts the grace time down)
    if (this.impulseGrace > 0) this.impulseGrace--;
    if (p.onGround || (p.vy < 1.0e-5 && (p.inWater || p.inLava)) || p.onClimbable() || this.spectator || p.fallFlying || p.spinTicks > 0) this.tryResetImpulse();
    if (p.spinTicks <= 0) return;
    p.spinTicks--;
    const b = p.box(), q = [Math.min(before[0], b[0]), Math.min(before[1], b[1]), Math.min(before[2], b[2]), Math.max(before[3], b[3]), Math.max(before[4], b[4]), Math.max(before[5], b[5])];
    const hit = (o: number[]) => q[0] < o[3] && q[3] > o[0] && q[1] < o[4] && q[4] > o[1] && q[2] < o[5] && q[5] > o[2];
    const mob = g.mobs.list.find((m) => m.alive && !m.removed && m !== p.vehicle && hit(m.box()));
    if (mob) {
      g.mobs.attack(mob, { dmg: this.spinDmg, item: this.spinItem });
      p.spinTicks = 0; p.vx *= -0.2; p.vy *= -0.2; p.vz *= -0.2;
    } else if (!this.entities.items.some((it) => !it.dead && hit([it.x - 0.125, it.y, it.z - 0.125, it.x + 0.125, it.y + 0.25, it.z + 0.125])) && p.horizontalCollision) p.spinTicks = 0;
    if (p.spinTicks <= 0) { this.spinDmg = 0; this.spinItem = null; }
  }
  /** Player.isScoping: looking through a spyglass */
  get scoping(): boolean { return this.useRemaining > 0 && this.useKind === 'spyglass'; }
  private consumeEffects(s: ItemStack) {
    const g = this.game, p = g.player, c = g.itemData.get(s.id, 'consumable') ?? {}, drink = c.animation === 'drink';
    // (26.4: Consumable.sound is optional, nothing heard without one)
    const sound = (typeof c.sound === 'string' ? c.sound : c.sound?.sound_id ?? '').replace(/^minecraft:/, '');
    if (sound) g.sounds.play(sound, drink ? 0.5 : Math.random() < 0.5 ? 0.5 : 1.0, drink ? 0.9 + Math.random() * 0.1 : 1.0 + 0.2 * (Math.random() - Math.random()), [p.x, p.y + p.eyeHeight, p.z]);
    // Consumable.emitParticlesAndSounds: crumbs of what is eaten
    if (c.has_consume_particles !== false && !drink) this.itemParticles(s.id, 5);
  }
  /** LivingEntity.updatingUsingItem: once per tick while the item in the using hand stays the same (the use key lets go in Minecraft.handleKeybinds) */
  private tickUse() {
    if (this.useRemaining <= 0) return;
    const inv = this.inv, g = this.game;
    inv.hand = this.useHand;
    try {
      const s = inv.held;
      if (!s || !this.useItem || s.id !== this.useItem.id) { this.stopUse(); return; }
      this.useItem = s;
      // ServerPlayer.updateUsingItem: USING_ITEM every tick of the use
      g.advancements.usingItem(s);
      if (this.useKind === 'eat') {
        // Consumable.shouldEmitParticlesAndSounds: every fourth tick after the first fifth of the meal
        if (this.useTotal - this.useRemaining > Math.trunc(this.useTotal * 0.21875) && this.useRemaining % 4 === 0) this.consumeEffects(s);
        if (--this.useRemaining === 0) { this.finishUse(s); this.stopUse(); g.hand.itemUsed(this.useHand); }
      } else if (this.useKind === 'crossbow') {
        this.crossbowTick(inv.heldSlot, this.useRemaining); this.useItem = inv.held;
        if (--this.useRemaining === 0) this.stopUse();
      } else if (this.useKind === 'brush') {
        // BrushItem.onUseTick, which lets go when the crosshair leaves the blocks
        if (!g.archaeology.useTick(s, this.useRemaining)) { this.stopUse(); return; }
        this.useItem = inv.held;
        if (--this.useRemaining === 0) this.stopUse();
      } else if (this.useKind === 'bundle') {
        // BundleItem.onUseTick: a stack goes out at once, then one every other tick after the first half second
        if (this.useRemaining === this.useTotal || (this.useRemaining < this.useTotal - 10 && this.useRemaining % 2 === 0)) this.dropBundleContent(s);
        if (--this.useRemaining === 0) this.stopUse();
      } else if (this.useKind === 'spear') {
        // ItemStack.onUseTick: KineticWeapon.damageEntities
        g.spears.kineticTick(s, this.useTotal - this.useRemaining);
        if (--this.useRemaining === 0) this.stopUse();
      } else if (--this.useRemaining === 0) {
        // SpyglassItem.finishUsingItem
        if (this.useKind === 'spyglass') { const p = g.player; g.sounds.play('item.spyglass.stop_using', 1, 1, [p.x, p.y, p.z]); }
        this.stopUse();
      }
    } finally { inv.hand = 0; }
  }
  /** BundleItem.dropContent: the selected stack (or the newest) is thrown out ahead, with the bundle's sounds */
  private dropBundleContent(s: ItemStack) {
    const g = this.game, p = g.player, r = this.bundles.removeOne(s);
    if (!r) return;
    g.sounds.play('item.bundle.remove_one', 0.8, 0.8 + Math.random() * 0.4, [p.x, p.y, p.z]);
    this.throwItem(r, false, true);
    g.sounds.play('item.bundle.drop_contents', 0.8, 0.8 + Math.random() * 0.4, [Math.floor(p.x) + 0.5, Math.floor(p.y) + 0.5, Math.floor(p.z) + 0.5]);
    this.stats.award('used', s.id);
  }
  /** Consumable.onConsume and FoodProperties.onConsume */
  private finishUse(s: ItemStack) {
    const g = this.game, p = g.player, food = g.itemData.get(s.id, 'food'), rest = g.itemData.get(s.id, 'use_remainder');
    // Consumable.onConsume: the used statistic and CONSUME_ITEM
    this.stats.award('used', s.id);
    g.advancements.itemOnly('consume_item', s);
    this.consumeEffects(s);
    this.applyConsumeEffects(s);
    // Consumable.onConsume: GameEvent.DRINK or EAT
    g.vibes.post(g.itemData.get(s.id, 'consumable')?.animation === 'drink' ? 'drink' : 'eat', p.x, p.y, p.z, g.mobs.player);
    if (food) { this.eat(food.nutrition ?? 0, food.saturation ?? 0); g.sounds.play('entity.player.burp', 0.5, 0.9 + Math.random() * 0.1, [p.x, p.y, p.z]); }
    // ItemStack.applyAfterUseComponentSideEffects: the use_cooldown component (a chorus fruit: a second before the next)
    const cd = g.itemData.get(s.id, 'use_cooldown');
    if (cd) this.addCooldown(s.id, Math.round((cd.seconds ?? 0) * 20));
    if (this.creative) return;
    this.inv.shrink(this.inv.heldSlot, 1);
    if (rest?.id) { const r: ItemStack = { id: String(rest.id).replace(/^minecraft:/, ''), count: rest.count ?? 1 }; if (!this.inv.held) this.inv.items[this.inv.heldSlot] = r; else { this.inv.add(r); if (r.count > 0) this.throwItem(r); } }
  }
  /** Consumable.onConsumeEffects: apply_effects (with their chance), remove_effects, clear_all_effects; the potion's own */
  private applyConsumeEffects(s: ItemStack) {
    const g = this.game, c = g.itemData.get(s.id, 'consumable');
    // OminousBottleAmplifier.onConsume: an hour and forty minutes of Bad Omen of the bottle's level
    const omen = g.itemData.get(s.id, 'ominous_bottle_amplifier');
    if (typeof omen === 'number') this.effects.add({ id: 'bad_omen', dur: 120000, amp: s.omen ?? omen, ambient: false, particles: false, icon: true });
    // SuspiciousStewEffects.onConsume: each of its effects (an instantaneous one too lasts its ticks: saturation feeds every tick)
    for (const e of stewEffects(s)) this.effects.add({ id: e.id, dur: e.duration, amp: 0 });
    // PotionContents.onConsume: an instantaneous effect at once, the others for their time
    if (s.potion) for (const [id, dur, amp] of potionEffects(s.potion)) { if (INSTANT_EFFECTS.has(id)) this.effects.instant(id, amp, 1); else this.effects.add({ id, dur, amp }); }
    for (const e of c?.on_consume_effects ?? []) {
      const t = String(e.type).replace(/^minecraft:/, '');
      // PlaySoundConsumeEffect: at the player, for everyone around
      if (t === 'play_sound') { const p = g.player, snd = typeof e.sound === 'string' ? e.sound : e.sound?.sound_id; if (snd) g.sounds.play(String(snd).replace(/^minecraft:/, ''), 1, 1, [p.x, p.y, p.z]); continue; }
      if (t === 'apply_effects') { if (e.probability === undefined || Math.random() < e.probability) for (const x of e.effects ?? []) this.effects.add(effectOf(x)); }
      else if (t === 'remove_effects') for (const id of [].concat(e.effects ?? [])) this.effects.remove(String(id).replace(/^minecraft:/, ''));
      else if (t === 'clear_all_effects') this.effects.clear();
      else if (t === 'teleport_randomly') this.teleportRandomly(e.diameter ?? 16);
    }
  }
  /**
   * TeleportRandomlyConsumeEffect (chorus fruit): up to sixteen tries at a random place within the diameter, down to the
   * ground there (LivingEntity.randomTeleport: where the player fits and is dry), with the trail of portal particles
   */
  private teleportRandomly(diameter: number) {
    const g = this.game, p = g.player, w = g.world, info = g.info, minY = g.dimType().min_y ?? -64, logical = g.dimType().logical_height ?? 384;
    for (let i = 0; i < 16; i++) {
      let xx = p.x + (Math.random() - 0.5) * diameter, zz = p.z + (Math.random() - 0.5) * diameter;
      let y = Math.min(Math.max(p.y + (Math.random() - 0.5) * diameter, minY), minY + logical - 1);
      // (LivingEntity.randomTeleport: held inside the world border)
      [xx, zz] = g.border.clamp(xx, zz);
      if (p.vehicle) g.mounts?.dismount();
      const bx = Math.floor(xx), bz = Math.floor(zz); let by = Math.floor(y);
      if (!w.isLoaded(bx, bz)) continue;
      let landed = false;
      // (down to the first block of entities_can_teleport_to)
      while (!landed && by > minY) { if (g.mobs.world.blockTag(w.getState(bx, by - 1, bz), 'entities_can_teleport_to')) landed = true; else { y--; by--; } }
      if (!landed) continue;
      const box = p.box(xx, y, zz);
      if (!noCollision(w, g.blocks, info, box)) continue;
      let wet = false;
      for (let x = Math.floor(box[0]); x <= Math.floor(box[3] - 1e-7) && !wet; x++) for (let yy = Math.floor(box[1]); yy <= Math.floor(box[4] - 1e-7) && !wet; yy++) for (let z = Math.floor(box[2]); z <= Math.floor(box[5] - 1e-7); z++) if (info.fluid[w.getState(x, yy, z)] & 3) { wet = true; break; }
      if (wet) continue;
      const ox = p.x, oy = p.y, oz = p.z;
      p.setPos(xx, y, zz); p.ox = xx; p.oy = y; p.oz = zz;
      // entity event 46: 128 portal particles along the way
      for (let k = 0; k < 128; k++) {
        const d = k / 127, xa = (Math.random() - 0.5) * 0.2, ya = (Math.random() - 0.5) * 0.2, za = (Math.random() - 0.5) * 0.2;
        g.effects.spawn('portal', ox + (xx - ox) * d + (Math.random() - 0.5) * 0.6 * 2, oy + (y - oy) * d + Math.random() * p.height, oz + (zz - oz) * d + (Math.random() - 0.5) * 0.6 * 2, xa, ya, za);
      }
      g.sounds.play('item.chorus_fruit.teleport', 1, 1, [xx, y, zz]);
      // (directional_particles: level event 2017, a trail from the block left to the block reached)
      teleportTrail({ particle: (k, x, yy, z, xa, ya, za) => g.effects.spawn(k, x, yy, z, xa, ya, za) }, ox, oy, oz, xx, y, zz, { double: Math.random, float: Math.random });
      // TeleportRandomlyConsumeEffect: GameEvent.TELEPORT where the player was
      g.vibes.post('teleport', ox, oy, oz, g.mobs.player);
      p.fallDistance = 0;
      return;
    }
  }
  /** an item of the held stack was used up (placing a block, eating) */
  consumeHeld(n = 1) { if (!this.creative) this.inv.shrink(this.inv.heldSlot, n); }
}
