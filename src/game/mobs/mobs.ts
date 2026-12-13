// All mobs of the world: ticking, spawning at chunk generation (NaturalSpawner.spawnMobsForChunkGeneration), the player's
// attacks and interactions, saving. Mobs in chunks that are not loaded stay in the list and simply wait.
import { exactBases } from '../attributes';
import { mobUuidIfAny, mobUuid, tagsOf } from '../cmd/ents';
import { ArmorStand } from './armorstand';
import { Trading } from '../trading';
import type { Boat, BoatPeer } from '../boats';
import { Villager, startCure, type GroundItem } from './villager';
import { IronGolem, SnowGolem } from './golem';
import { Knot, canBeLeashed, elasticPull, QUAD_LEASH, type Holder, type HolderInfo } from './leash';
import { BOAT_WIDTH, BOAT_HEIGHT } from '../boats';
import { WanderingTrader, traderSpawnTick, type TraderSpawnData } from './trader';
import { FISH_BUCKETS, BUCKET_SOUNDS } from './aquatic';
import { Wolf } from './wolf';
import { Horse } from './equine';
import { Cat, Ocelot } from './feline';
import { Goat } from './goat';
import { Armadillo } from './armadillo';
import { Panda } from './panda';
import { Axolotl } from './axolotl';
import { Allay } from './allay';
import { Creaking } from './creaking';
import { Tadpole } from './frog';
import { Parrot, imitateNearby, parrotAmbient, parrotPitch } from './parrot';
import type { Game } from '../../engine/game';
import { parseSeed } from '../../engine/game';
import { F } from '../../shared/stateinfo';
import { LegacyRandom, WorldgenRandom } from '../../gen/random';
import type { ItemStack } from '../items';
import { FLOWER_STEW, setStewEffects, type StewEffect } from '../stew';
import { Mob, MobDef, MobWorld, PlayerRef, HurtSource, Target, NOT_IN_PEACEFUL, type SpawnReason } from './entity';
import { Raider } from './raider';
import { EvokerFangs } from './illager';
import { ominousBanner } from '../raids';
import { pathTypes } from './path';
import { noCollision, clearLine, collectBoxes, clipLine } from './physics';
import type { PrimedTnt } from '../projectiles';
import type { GSource } from '../vibrations';
import { MOON_PHASES } from '../../engine/env';
// DimensionType.MOON_BRIGHTNESS_PER_PHASE
const MOON_BRIGHTNESS = [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75];
import { species, SHEEP_COLORS } from './species';
import { pickVariant, randomVariant, placeOf, useBiomeTags } from './variants';
import { isVillagePoi } from '../poi';
import { deathMessageOf } from '../survival';
import { Piglin } from './piglin';
import { EnderDragon, partBox, type DragonPart } from './dragon';
import { Shulker } from './shulker';
import { END } from '../portal';
import { SteerableMob } from './steerable';
import { HappyGhast } from './happyghast';
import { AbstractNautilus } from './nautilus';
import { CopperGolem, connectedChest } from './coppergolem';
import { SulfurCube, cubeArchetype, type CubeArchetype } from './sulfurcube';

const MIN_Y = -64;
/** a new uuid for what something is tied to */
const newUuid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
/** the Zombie kinds (Zombie and its subclasses): one in twenty a baby, and spawn eggs make babies of them */
const zombieKind = (d: MobDef) => d.type === 'zombie' || d.family === 'zombie' || !!d.zombieGroup;
/** Level.explode: where, how strong, and whose doing */
export interface Blast {
  x: number; y: number; z: number; radius: number;
  /**
   * ExplosionInteraction: a mob that blows up (blocks go only where mobs may change the world, drops are thinned out) or TNT;
   * 'trigger' (a gust of wind): no block breaks, the ones a hand would work are worked (doors, buttons, levers, bells, candles)
   */
  kind: 'mob' | 'tnt' | 'block' | 'none' | 'trigger';
  /**
   * SimpleExplosionDamageCalculator of a gust (a wind charge, wind burst): no harm to anything, a push scaled by `knockback`,
   * barrier and bedrock stop it; the gust's particles and sound; `windCharge`: a wind charge set it off (the player it lifts
   * takes no fall damage from above where it was pushed)
   */
  wind?: { knockback: number; small: string; large: string; sound: string; windCharge?: boolean };
  /** the mob or the primed TNT that went off (its own blast does not touch it) */
  source?: Mob | null; tnt?: PrimedTnt | null;
  /** MinecartTNT: its blast spares rails and the blocks they lie on */
  keepRails?: boolean;
  /** PrimedTnt.USED_PORTAL_DAMAGE_CALCULATOR: TNT that came through a portal neither breaks nor is held back by portal blocks */
  usedPortal?: boolean;
  /** a wither skull went off (WitherSkull, one of the blasts that let bees out of a hive) */
  witherSkull?: boolean;
  /** Explosion.createFire: fire is left on a third of the blown spots that have solid ground (beds out of place, fireballs) */
  fire?: boolean;
  /** Explosion.getIndirectSourceEntity: who is behind it (the creeper itself, whoever lit the fuse) */
  owner?: Target | null;
  /** WitherSkull.getBlockExplosionResistance of a blue skull: no block resists more than this, but what a wither cannot break */
  maxResistance?: number;
  /** the damage type it deals, other than explosion and player_explosion (a bed or anchor out of place: bad_respawn_point) */
  damage?: string;
}
/** the player's RandomSource where a mob's own would be used */
const MATH_RND = { int: (n: number) => Math.floor(Math.random() * n), float: () => Math.random() };
/** the level events of the changes of kind: their sound, and whether its pitch is the narrow one (26.4's frostbite changes) */
const CONVERSION_EVENTS: Record<number, [string, boolean]> = {
  1040: ['entity.zombie.converted_to_drowned', false], 1041: ['entity.husk.converted_to_zombie', false], 1048: ['entity.skeleton.converted_to_stray', false],
  1056: ['entity.zombie.converted_to_frostbite', true], 1057: ['entity.frostbite.converted_to_zombie', true], 1058: ['entity.drowned.converted_to_zombie', false],
};
export class Mobs {
  list: Mob[] = []; defs: Record<string, MobDef>; world: MobWorld;
  /** the evoker fangs about (EvokerFangs entities) */
  fangs: EvokerFangs[] = [];
  readonly player: PlayerRef = { x: 0, y: 0, z: 0, eyeY: 0, width: 0.6, height: 1.8, yaw: 0, pitch: 0, alive: true, creative: false, sneaking: false, held: null, offhand: null, isPlayer: true, head: null, armor: [null, null, null, null], motion: [0, 0, 0], lastHurtBy: null, lastHurtByStamp: 0, lastHurt: null, lastHurtStamp: 0, moveX: 0, moveZ: 0, sleeping: false, sleepTimer: 0, flying: false, inWater: false };
  private noLeaves: Uint8Array; private spawnable: Uint8Array; private coldBiomes: Set<string>; private warmBiomes: Set<string>;
  /** TrackingEmitter: particles that keep coming from a mob for a few ticks */
  private emitters: { mob: Mob; kind: string; life: number }[] = [];
  /** the villager trades, made when the first villager asks for them */
  trading: Trading | null = null;
  constructor(private game: Game) {
    const g = game, b = g.blocks, info = g.info, tags = g.worldgen.blockTags, sv = () => g.survival, tagSets: Record<string, Uint8Array> = {};
    this.noLeaves = b.stateSet(tags['minecraft:blocks_motion_in_heightmap_no_leaves'] ?? []);
    this.spawnable = b.stateSet(tags['minecraft:animals_spawnable_on'] ?? []);
    const bt = g.worldgen.biomeTags ?? {}, set = (t: string) => new Set<string>((bt['minecraft:' + t] ?? []).map((n: string) => n.replace('minecraft:', '')));
    this.coldBiomes = set('spawns_cold_variant_farm_animals'); this.warmBiomes = set('spawns_warm_variant_farm_animals');
    const self = this;
    this.world = {
      blocks: b, info, fluids: g.player, types: pathTypes(b, info, tags), get minY() { return g.world?.minY ?? MIN_Y; },
      get seaLevel() { return g.dim === 'minecraft:the_nether' ? 32 : 63; },
      getState: (x, y, z) => g.world.getState(x, y, z), isLoaded: (x, z) => g.world.isLoaded(x, z), getLight: (x, y, z) => g.world.getLight(x, y, z),
      skyDarken: () => Math.trunc(15 - (g.env.get('gameplay/sky_light_level', 1) as number)), gameTime: () => g.gameTime,
      thundering: () => g.weather.isThundering(),
      mobGriefing: () => g.rules.mobGriefing !== false,
      fastLava: () => g.sim.fastLava,
      rule: (k) => g.rules[k],
      allied: (a, b) => this.allied(a, b), inTeam: (t) => !!this.teamOf(t), pushOk: (a, b) => this.pushOk(a, b),
      deathEffects: (m) => this.deathEffects(m, m.effects), infested: (m) => this.infested(m),
      effectCloud: (m) => { const fx = [...m.effects.list.values()].map((e) => [e.id, e.dur, e.amp] as [string, number, number]); if (fx.length) g.projectiles.creeperCloud(m as never, m.x, m.y, m.z, fx); },
      playerPushable: () => !sv().dead && !sv().spectator && !g.player.onClimbable(),
      playerRiding: () => !!g.player.vehicle,
      damageIs: (type, tag) => g.survival.ench.damageIs(type, tag),
      spawningMonsters: () => g.rules.spawnMobs && g.rules.spawnMonsters,
      setBlock: (x, y, z, st) => { g.sim.setBlock(x, y, z, st, 3); }, destroyBlock: (x, y, z, drop, by) => { const was = g.sim.actor; g.sim.actor = by ?? null; try { g.sim.destroyBlock(x, y, z, drop); } finally { g.sim.actor = was; } },
      breakEffect: (x, y, z, st, silent) => g.sim.event(silent ? 2014 : 2001, x, y, z, st), biomeAt: (x, y, z) => this.biomeAt(x, y, z),
      heightAt: (x, z) => g.weather.height(x, z),
      clipReaches: (x, y, z, bx, by, bz) => { const h = clipLine(g.world, b, info, x, y, z, bx + 0.5, by + 0.5, bz + 0.5); return !h || (h.bx === bx && h.by === by && h.bz === bz); },
      get player() { return self.player; }, get mobs() { return self.list; }, itemData: g.itemData,
      sound: (name, x, y, z, volume, pitch) => { if (name) g.sounds.play(name, volume, pitch, [x, y, z]); },
      inTag: (item, tag) => !!item && sv().items.inTag(item, tag),
      loot: (table, mob) => sv().loot.table(table, { state: 0, x: Math.floor(mob.x), y: Math.floor(mob.y), z: Math.floor(mob.z), tool: sv().inv.held, entity: true, byPlayer: mob.killedByPlayer, damageType: mob.recentDamage() ?? undefined, attacker: mob.killer?.isPlayer ? (id) => sv().ench.level(sv().inv.held, id) : undefined, killer: mob.killer ? (mob.killer.isPlayer ? 'player' : (mob.killer as Mob).def.type) : null, killerComponents: mob.killer && !mob.killer.isPlayer ? self.componentsOf(mob.killer as Mob) : undefined,
        holder: mobUuidIfAny(mob), name: mob.data.customName as string | undefined, killerIsPlayer: !!mob.killer?.isPlayer,
        killerHolder: mob.killer ? (mob.killer.isPlayer ? g.playerName : mobUuidIfAny(mob.killer as Mob)) : null,
        killerName: mob.killer ? (mob.killer.isPlayer ? g.playerName : ((mob.killer as Mob).data.customName as string | undefined)) : undefined, mob: { type: mob.def.type, onFire: mob.fireTicks > 0, baby: mob.baby, sheared: !!mob.data.sheared, size: mob.data.size, components: self.componentsOf(mob), captain: mob instanceof Raider && mob.isCaptain(), inRaid: mob instanceof Raider && !!mob.raid } }),
      spawnItem: (x, y, z, stack, lasting) => { const e = sv().entities.spawn(x, y, z, stack); if (lasting) e.age = -6000; },
      witherSkull: (owner, x, y, z, dx, dy, dz, dangerous) => { g.projectiles.shootWitherSkull(owner, x, y, z, dx, dy, dz, dangerous); },
      stat: (type, id, n = 1) => sv().stats.award(type, id, n),
      get adv() { return g.advancements; },
      globalSound: (name, bx, by, bz) => {
        // (ServerLevel.globalLevelEvent: without the game rule global_sound_events it is a plain level event, which plays nothing)
        if (!g.rules.globalSoundEvents) return;
        // ClientLevel.globalLevelEvent: Vec3.atCenterOf(pos) seen from the camera, the sound two blocks along that way
        const c = g.sounds.listenerTransform(), ex = bx + 0.5 - c.x, ey = by + 0.5 - c.y, ez = bz + 0.5 - c.z, l = Math.hypot(ex, ey, ez);
        const k = l < 1.0e-5 ? 0 : 2 / l;
        g.sounds.play(name, 1, 1, [c.x + ex * k, c.y + ey * k, c.z + ez * k]);
      },
      witherRose: (x, y, z) => this.witherRose(x, y, z),
      giveXp: (n, x, y, z, single) => { if (single) sv().orbs.spawn(x, y, z, n); else sv().orbs.award(x, y, z, n); },
      particle: (kind, x, y, z, vx, vy, vz, rgb, power) => g.effects.spawn(kind, x, y, z, vx, vy, vz, rgb, power),
      itemCrumb: (id, x, y, z) => g.effects.item(id, x, y, z, 0, 0, 0, 1),
      spawn: (type, x, y, z, baby, reason) => this.spawn(type, x, y, z, baby, undefined, undefined, reason),
      ride: (r, v) => this.ride(r, v), lightning: (x, y, z, vis) => g.weather.strike(x, y, z, vis),
      convert: (mob, type, sound, keep, keepLoot) => this.convert(mob, type, sound, keep, keepLoot),
      hurtPlayer: (type, amount, src) => sv().hurt(type, amount, src ?? null),
      launchPlayer: (vy, vx = 0, vz = 0) => { g.player.vy += vy; g.player.vx += vx; g.player.vz += vz; },
      throwProjectile: (owner, item, x, y, z, dx, dy, dz, pow, unc) => g.projectiles.throwFromMob(owner, item, x, y, z, dx, dy, dz, pow, unc),
      biomeTag: (biome, tag) => (g.worldgen.biomeTags['minecraft:' + tag] ?? []).includes('minecraft:' + biome),
      modDeath: (m) => { if (g.mods) g.mods.emit('entityDeath', { type: 'minecraft:' + m.def.type, x: m.x, y: m.y, z: m.z, uuid: mobUuid(m), name: (m.data.customName as string | undefined) ?? null, byPlayer: m.killedByPlayer, damage: m.lastDamageType ? (m.lastDamageType.includes(':') ? '' : 'minecraft:') + m.lastDamageType : null }); },
      envAt: (name, x, y, z) => { try { return g.env.point(name, g.biomeIndexAt(Math.floor(x), Math.floor(y), Math.floor(z)), g.dayTime); } catch { return undefined; } },
      canSurvive: (x, y, z, block) => g.sim.rules.canSurvive(b.id(block), x, y, z, g.sim),
      eject: (m) => { if (g.player.vehicle === m) g.mounts.dismount(); }, riderFall: (dist, mult, type) => sv().riderFall(dist, mult, type),
      dismountPlayer: () => { const bt = g.boats?.riding(); if (bt) g.boats.boats.stopRiding(bt, g.player as unknown as BoatPeer); else if (g.player.vehicle) g.mounts.dismount(); },
      dismount: (m) => { if (g.boats?.carries(m)) g.boats.boats.stopRiding(m.vehicle as Boat, m as unknown as BoatPeer); else this.dismount(m); },
      fluidBox: (v, q) => (g.boats ? g.boats.fluidBox(v, q) : q),
      playerSwimming: () => g.player.swimming,
      locateStructure: async (tag, x, y, z) => {
        const ids: string[] = g.worldgen.structureTags?.['minecraft:' + tag] ?? []; if (!ids.length) return null;
        const res = await g.world.ask({ type: 'locateStructure', ids, x, y, z });
        const pos = res?.pos as number[] | null | undefined; return pos ? [pos[0], pos[1], pos[2]] : null;
      },
      blockTag: (state, tag) => !!(tagSets[tag] ??= b.stateSet(tags['minecraft:' + tag] ?? []))[state],
      chestOpen: (x, y, z) => g.chestOpeners.count(x, y, z) > 0,
      levelEvent: (type, x, y, z, data) => g.sim.event(type, x, y, z, data ?? 0),
      golems: {
        chests: (x0, y0, z0, x1, y1, z1) => this.chestBlocks(x0, y0, z0, x1, y1, z1),
        // (ChestBlock.getContainer: nothing for a chest that cannot open)
        container: (x, y, z) => {
          const c = sv().transfer.containerAt(x, y, z, false), s = g.world.getState(x, y, z); if (!c || !info.isA(b.name(s), 'ChestBlock')) return null;
          const parts = [[x, y, z]], o = c.size > 27 ? connectedChest(self.world, s, x, y, z) : null;
          if (o) { if (b.get(s, 'type') === 'right') parts.push(o); else parts.unshift(o); }
          return { size: c.size, get: (i) => c.get(i), set: (i, st) => c.set(i, st), changed: () => c.changed(), parts };
        },
        blockEntity: (x, y, z) => sv().blockEntities.get(x, y, z),
        blocked: (x, y, z) => sv().transfer.chestBlocked(x, y, z),
        startOpen: (x, y, z, m) => g.chestOpeners.start(x, y, z, m), stopOpen: (x, y, z, m) => g.chestOpeners.stop(x, y, z, m),
        users: (x, y, z) => g.chestOpeners.users(x, y, z),
        clipBlock: (x0, y0, z0, x1, y1, z1) => { const h = clipLine(g.world, b, info, x0, y0, z0, x1, y1, z1); return h ? [h.bx, h.by, h.bz] : null; },
        statue: (m, x, y, z, st) => {
          // CopperGolemStatueBlockEntity.createStatue: the block entity takes the golem's name
          g.sim.setBlock(x, y, z, st, 3);
          const be = sv().blockEntities.ensure(x, y, z); if (!be) return false;
          if (m.data.customName !== undefined) be.customName = m.data.customName;
          sv().blockEntities.changed(be);
          return true;
        },
        dropLeash: (m) => this.dropLeash(m, true),
      },
      cubes: (() => {
        // SulfurCube.matchingArchetypes: the archetypes whose items hold the item (each swallowable item is in one; the last decides)
        const arch = new Map<string, CubeArchetype>(), data = g.survival.gameData.sulfurCubeArchetypes ?? {}, tags = g.survival.gameData.itemTags;
        for (const k of Object.keys(data).sort()) {
          const a = cubeArchetype(data[k]), items = data[k].items, ids: string[] = Array.isArray(items) ? items : typeof items === 'string' && items.startsWith('#') ? tags[items.slice(1).replace('minecraft:', '')] ?? [] : [String(items)];
          for (const id of ids) arch.set(id.replace('minecraft:', ''), a);
        }
        return {
          archetype: (id) => arch.get(id) ?? null,
          tntExplodes: () => g.rules.tntExplodes,
          // (ExplosionInteraction.TNT, or NONE without mob griefing)
          explode: (m, x, y, z, power, fire) => this.explode({ x, y, z, radius: power, kind: g.rules.mobGriefing ? 'tnt' : 'none', source: m, owner: m, fire }),
          signal: (x, y, z) => g.sim.redstone.getBestOwnOrNeighbourSignal(x, y, z),
          dropLeash: (m) => this.dropLeash(m, true),
          locationCond: (m, req, active) => {
            const self = { onGround: m.onGround, vehicle: !!m.vehicle, flying: false, movedBy: g.blocks.name(g.world.getState(Math.floor(m.x), Math.floor(m.y - 0.500001), Math.floor(m.z))), hSpeed: Math.hypot(m.x - m.ox, m.z - m.oz), tick: m.tickCount };
            return sv().ench.cond(req, 1, { self, active }, sv().erand);
          },
          locationEffect: (m, e, became) => sv().locationEffectAt(e, 1, m.x, m.y, m.z, m, became),
        };
      })(),
      // StructureManager.getStructureWithPieceAt for a structure tag
      inStructure: (x, y, z, tag, byId) => (byId ? [tag.includes(':') ? tag : 'minecraft:' + tag] : (g.worldgen.structureTags?.[tag.includes(':') ? tag : 'minecraft:' + tag] ?? [])).some((id: string) => g.world.structureAt(Math.floor(x), Math.floor(y), Math.floor(z), id, true)),
      moonBrightness: () => MOON_BRIGHTNESS[Math.max(0, MOON_PHASES.indexOf(g.env.get('visual/moon_phase', 1)))],
      // TamableAnimal.die: the pet's death message to its owner (the one player)
      petDied: (m, type, killer) => {
        if (!g.rules.showDeathMessages) return;
        const name = g.cmdEntities.mob(m).display(), by = killer ? ((killer as { isPlayer?: boolean }).isPlayer ? g.cmdEntities.player().display() : g.cmdEntities.mob(killer as Mob).display()) : '';
        g.chat(deathMessageOf(g, sv().damageType(type), type, name, by, ''));
      },
      // DyeColor.getMixedColor: the dye the two dyes craft into, else one of them
      mixDyes: (a, c) => { const r = sv().recipes.craft([{ id: a + '_dye', count: 1 }, { id: c + '_dye', count: 1 }], 2, 1)?.result.id; return r?.endsWith('_dye') ? r.slice(0, -4) : Math.random() < 0.5 ? a : c; },
      explode: (source, x, y, z, radius) => this.explode({ x, y, z, radius, kind: 'mob', source, owner: source }),
      shootArrow: (owner, x, y, z, dx, dy, dz, power, uncertainty, baseDamage, effects) => { g.projectiles.shootFrom(owner, x, y, z, dx, dy, dz, power, uncertainty, baseDamage, effects); },
      // (14 less 4 degrees of spread a step of difficulty)
      throwTrident: (owner, t) => g.projectiles.mobTrident(owner, t, g.difficulty),
      // CrossbowAttackMob.shootCrossbowProjectile: aimed a fifth of the distance high at a third of the target's height,
      // the side bolts of multishot ten degrees off
      crossbow: (owner, t, uncertainty, multishot = false, piercing = 0) => {
        const f = Math.fround, y0 = owner.eyeY - f(0.1), xd = t.x - owner.x, zd = t.z - owner.z, dist = Math.sqrt(xd * xd + zd * zd), yd = t.y + t.height * f(0.33333334) - y0 + dist * f(0.2);
        for (const ang of multishot ? [0, -10, 10] : [0]) {
          const c = Math.cos((ang * Math.PI) / 180), sn = Math.sin((ang * Math.PI) / 180);
          const a = g.projectiles.shootFrom(owner, owner.x, y0, owner.z, xd * c - zd * sn, yd, xd * sn + zd * c, 1.6, uncertainty, 2);
          a.hitSound = 'item.crossbow.hit'; if (piercing > 0) a.pierce = piercing;
        }
        g.sounds.play('item.crossbow.shoot', 1, 1 / (Math.random() * 0.4 + 0.8), [owner.x, owner.y, owner.z]);
      },
      fangs: (x, y, z, yRot, delay, owner) => { self.fangs.push(new EvokerFangs(x, y, z, yRot, delay, owner, self.world)); },
      breakProgress: (id, x, y, z, stage) => { if (stage < 0 || stage >= 10) g.mobCracks.delete(id); else g.mobCracks.set(id, [x, y, z, stage]); },
      knockPlayer: (power, xd, zd) => sv().knockback(power, xd, zd),
      playerBlocks: (type, damage, src) => sv().applyItemBlocking(type, damage, src),
      raids: {
        raidAt: (x, y, z) => g.raids.raidAt(x, y, z),
        isVillage: (x, y, z) => g.raids.isVillage(x, y, z),
        sectionsToVillage: (x, y, z, max) => g.raids.sectionsToVillage(x, y, z, max),
        villagePoi: (x, y, z, d, ok) => { for (const p of g.pois.near(isVillagePoi, x, y, z, d, (q) => q.owners.length > 0)) if ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 <= d * d && ok([p.x, p.y, p.z])) return [p.x, p.y, p.z]; return null; },
        randomHome: (x, y, z, d, ok) => g.raids.randomHome(x, y, z, d, ok),
        ominousBanner: () => ominousBanner(),
        ringBell: (x, y, z) => g.sim.ringBell(x, y, z),
        celebrationRocket: (x, y, z, color, flight) => g.projectiles.mobRocket({ id: 'firework_rocket', count: 1, fireworks: { flight, explosions: [{ shape: 'burst', colors: [color], fade: [], trail: false, twinkle: false }] } }, x, y, z),
        items: (box) => self.world.villagers!.items(box),
      },
      heightNoLeaves: (x, z) => self.heightNoLeavesAt(x, z),
      equipmentDropChance: (m, chance) => {
        // (only the player's gear has enchantments that act on it here; a mob's own Looting would need its weapon's)
        if (!m.killer?.isPlayer) return chance;
        const inv = sv().inv, ctx = { entity: m.def.type, attacker: 'player', directAttacker: 'player', damage: m.recentDamage() ?? undefined, tool: inv.held };
        return sv().ench.equipmentDrops([[inv.held, 'mainhand'], [inv.items[40], 'offhand'], [inv.items[39], 'head'], [inv.items[38], 'chest'], [inv.items[37], 'legs'], [inv.items[36], 'feet']], ctx, sv().erand, chance);
      },
      vanishes: (s) => sv().ench.has(s, 'prevent_equipment_drop'),
      bound: (s) => sv().ench.has(s, 'prevent_armor_change'),
      tr: (k) => g.uiAssets.tr(k),
      playerHas: (id) => sv().effects.has(id), playerHealth: () => sv().health,
      playerEffect: (id) => { const e = sv().effects.list.get(id); return e ? { amp: e.amp, dur: e.dur } : null; },
      removePlayerEffect: (id) => sv().effects.remove(id),
      reinforce: (m, t) => self.reinforce(m, t),
      loopSound: (name, repeat) => g.sounds.loop(name, repeat),
      stingPlayer: () => { sv().stingerCount++; },
      bees: {
        stayInHive: () => !!g.env.get('gameplay/bees_stay_in_hive', 1),
        raining: () => g.weather.rainLevel > 0.2,
        hive: (x, y, z) => {
          if (!g.mobs.world.blockTag(g.world.getState(x, y, z), 'beehives')) return null;
          const e = g.beehives.entity(x, y, z); return e ? { full: (e.bees?.length ?? 0) >= 3, nearFire: g.beehives.fireNear(x, y, z) } : null;
        },
        enterHive: (bee, x, y, z) => g.beehives.addOccupant(bee, x, y, z),
        hivesNear: (x, y, z, r) => g.pois.near((t) => t === 'beehive' || t === 'bee_nest', x + 0.5, y + 0.5, z + 0.5, r).map((p) => [p.x, p.y, p.z]),
        growParticles: (x, y, z) => g.itemUse.growthParticles(x, y, z, 15),
      },
      elderCurse: () => g.elderCurse(),
      sameStack: (a, b) => sv().items.same(a, b),
      vibration: (x, y, z, target, ticks) => g.effects.vibration(x, y, z, target, ticks),
      vibrationOccluded: (x0, y0, z0, x1, y1, z1) => self.vibrationOccluded(x0, y0, z0, x1, y1, z1),
      gameEvent: (event, x, y, z, src, state) => g.vibes?.post(event, x, y, z, (src ?? null) as GSource | null, state ?? -1),
      visualClear: (x0, y0, z0, x1, y1, z1) => clearLine(g.world, g.info, x0, y0, z0, x1, y1, z1, self.visualShapes()),
      crumble: (x, y, z, state) => g.effects.crumble(x, y, z, b.parse(state)),
      blockDust: (state, x, y, z, bx, by, bz, xa = 0, ya = 0, za = 0) => g.effects.blockDust(state, x, y, z, xa, ya, za, bx, by, bz),
      turnToBase: (state, x, y, z, src) => g.sim.turnToBase(state, x, y, z, src),
      useBlockBy: (x, y, z, by) => { const was = g.sim.actor; g.sim.actor = by; try { g.sim.useBlock(x, y, z, { facing: 2, emptyHand: true }); } finally { g.sim.actor = was; } },
      hearts: { protects: (x, y, z, m) => m instanceof Creaking && g.hearts.protects(x, y, z, m), hurt: (x, y, z) => g.hearts.creakingHurt(x, y, z) },
      throwPotion: (owner, potion, dx, dy, dz, power, uncertainty) => g.projectiles.throwPotion(owner, potion, dx, dy, dz, power, uncertainty),
      spit: (owner, x, y, z) => g.projectiles.spit(owner, x, y, z),
      sitOnShoulder: (m) => self.sitOnShoulder(m),
      giveEffect: (t, e, source) => { if (t.isPlayer) { if (!sv().invulnerable) sv().effects.add(e, source); } else (t as Mob).effects.add(e); },
      inRain: (x, y, z, top) => g.weather.inRain(x, y, z, top),
      playerHasEffect: (id) => sv().effects.has(id),
      // Entity.isInClouds (clouds of some colour, the box within their four blocks of height) or Level.precipitationAt
      fastHealing: (x, y, z, top) => {
        const b = g.biomeIndexAt(Math.floor(x), Math.floor(y), Math.floor(z)), col = g.env.point('visual/cloud_color', b) as number[], ch = g.env.point('visual/cloud_height', b) as number;
        if (col[3] !== 0 && top >= ch && y <= ch + 4) return true;
        return g.weather.precipitating(Math.floor(x), Math.floor(y), Math.floor(z));
      },
      // Level.isBrightOutside: fifteen minus the darkening of the sky (night and weather) is at least eleven
      brightOutside: () => Math.trunc(15 - (g.env.get('gameplay/sky_light_level', 1) as number)) < 4,
      difficulty: (x, z) => {
        // DifficultyInstance.calculateDifficulty: the age of the world (the overworld's clock, ServerLevel.getOverworldClockTime),
        // the time players have spent in the chunk (more of it on Hard), the moon; halved on Easy, none on Peaceful
        const base = g.difficulty; if (base === 0) return 0;
        const f = Math.fround, gs = f(Math.min(Math.max(f((g.dayTime - 72000) / 1440000), 0), 1) * 0.25), moon = MOON_BRIGHTNESS[Math.max(0, MOON_PHASES.indexOf(g.env.get('visual/moon_phase', 1)))];
        const c = x !== undefined && z !== undefined ? g.world.get(Math.floor(x) >> 4, Math.floor(z) >> 4) : null;
        let local = f(f(Math.min(Math.max(f((c?.inhabited ?? 0) / 3600000), 0), 1) * (base === 3 ? 1 : 0.75)) + Math.min(Math.max(f(moon * 0.25), 0), gs));
        if (base === 1) local = f(local * 0.5);
        return f(base * f(f(0.75 + gs) + local));
      },
      difficultyId: () => g.difficulty,
      // VanillaEnchantmentProviders.MOB_SPAWN_EQUIPMENT: by_cost_with_difficulty over #on_mob_spawn_equipment, a cost of 5 to 5 + 17 x the difficulty
      enchantSpawn: (m, st, special) => {
        const e = sv().ench, r = { nextInt: (n: number) => m.rnd.int(n), nextFloat: () => m.rnd.float() };
        const cost = 5 + m.rnd.int(Math.trunc(special * 17) + 1);
        e.enchantItem(r, st, cost, e.source('#on_mob_spawn_equipment'));
      },
      itemBroke: (m, id) => {
        // LivingEntity.breakItem: the sound and the bits of the item
        g.sounds.play(g.itemData.get(id, 'break_sound') ?? 'entity.item.break', 0.8, 0.8 + Math.random() * 0.4, [m.x, m.y, m.z]);
        const R = Math.random, yr = (-m.yRot * Math.PI) / 180, cy = Math.cos(yr), sy = Math.sin(yr);
        for (let i = 0; i < 5; i++) {
          const dx = (R() - 0.5) * 0.1, dy = R() * 0.1 + 0.1, qx = (R() - 0.5) * 0.3, qy = -R() * 0.6 - 0.3, qz = 0.6;
          g.effects.item(id, m.x + qx * cy + qz * sy, m.eyeY + qy, m.z + qz * cy - qx * sy, dx * cy, dy + 0.05, -dx * sy);
        }
      },
      ignitePlayer: (seconds) => { const v = sv(); if (!v.invulnerable) v.fireTicks = Math.max(v.fireTicks, seconds * 20); },
      dragonFight: () => (g.dim === END ? g.endFight : null), endCrystals: () => g.endFight.list,
      removeBlock: (x, y, z) => g.sim.removeBlock(x, y, z),
      // TurtleEggBlock.fallOn: anything but a zombie landing on eggs cracks one a third of the time
      landedOn: (m, x, y, z) => { if ((m.def.family ?? m.def.type) !== 'zombie' && m.def.type !== 'zombified_piglin') g.turtleEggs.tread(x, y, z, m, 3); },
      dragonFireball: (owner, x, y, z, dx, dy, dz) => { g.projectiles.shootDragonFireball(owner, x, y, z, dx, dy, dz); },
      dragonCloud: (owner, x, y, z, radius, duration, perTick, amp) => g.projectiles.dragonCloud(owner, x, y, z, radius, duration, perTick, amp),
      canSeeSky: (x, y, z) => { for (let yy = y + 1, top = g.world.topY(x, z); yy <= top; yy++) { const s = g.world.getState(x, yy, z); if (info.opacity[s] > 0 || (info.fluid[s] & 3)) return false; } return true; },
      monstersBurn: () => !!g.env.get('gameplay/monsters_burn', 1),
      villagers: {
        get pois() { return g.pois; },
        get trading() {
          if (!self.trading) { const t = (self.trading = new Trading(sv().gameData as any, sv().items, sv().ench)); t.explore = (st, d, dec, z, r, x, y, zz) => g.maps.explore(st, d, dec, z, r, x, y, zz); }
          return self.trading;
        },
        dayTime: () => g.dayTime, day: () => Math.floor(g.dayTime / 24000),
        hero: () => sv().effects.amp('hero_of_the_village'),
        // BedBlock: both halves show the sleeper
        setBedOccupied: (x, y, z, occ) => {
          const s = g.world.getState(x, y, z); if (!info.isA(b.name(s), 'BedBlock')) return;
          g.sim.setBlock(x, y, z, b.with(s, 'occupied', occ ? 'true' : 'false'), 3);
          const f = ['north', 'east', 'south', 'west'].indexOf(b.get(s, 'facing') ?? 'north'), d = [[0, 1], [-1, 0], [0, -1], [1, 0]][f] ?? [0, 0];
          const fx = x + d[0], fz = z + d[1], fs = g.world.getState(fx, y, fz);
          if (info.isA(b.name(fs), 'BedBlock')) g.sim.setBlock(fx, y, fz, b.with(fs, 'occupied', occ ? 'true' : 'false'), 3);
        },
        tradingWith: (v) => g.tradingVillager === v,
        standUp: (x, y, z, facing, yaw) => g.sleep.standUp(x, y, z, facing, yaw),
        // the item entities in a box that may be picked up; LivingEntity.take plays the pickup sound
        // (`all`: also those that may not be picked up yet, as the brains of piglins see them; their places follow the items)
        items: (box, all = false) => {
          const out: GroundItem[] = [];
          for (const e of sv().entities.items) {
            if (e.dead || (!all && e.pickupDelay !== 0) || e.stack.count <= 0) continue;
            if (e.x + 0.125 <= box[0] || e.x - 0.125 >= box[3] || e.y + 0.25 <= box[1] || e.y >= box[4] || e.z + 0.125 <= box[2] || e.z - 0.125 >= box[5]) continue;
            out.push({
              stack: e.stack, get x() { return e.x; }, get y() { return e.y; }, get z() { return e.z; }, get gone() { return e.dead || e.stack.count <= 0; }, delayed: e.pickupDelay !== 0, thrown: !!e.thrower,
              take: (n, by) => {
                if (n <= 0) return;
                g.pickedUp({ kind: 'item', e, count: e.stack.count }, by);
                e.stack.count -= n; if (e.stack.count <= 0) e.dead = true; g.sounds.play('entity.item.pickup', 0.2, (Math.random() - Math.random()) * 1.4 + 2.0, [e.x, e.y, e.z]);
              },
            });
          }
          return out;
        },
        throwItem: (x, y, z, stack, vx, vy, vz, delay = 10, owner) => { const e = sv().entities.spawn(x, y, z, stack, vx, vy, vz, delay); if (owner) e.owner = owner; },
        compost: (x, y, z, st, id, by) => g.composter.insert(x, y, z, st, id, by),
        extractCompost: (x, y, z, st, by) => g.composter.extract(x, y, z, st, by),
        compostEffects: (x, y, z, ok) => g.composter.fillEffects(x, y, z, ok),
        // DoorBlock.setOpen: the door's own sound (BlockSetType)
        setDoorOpen: (x, y, z, open) => {
          const s = g.world.getState(x, y, z); if (!info.isA(b.name(s), 'DoorBlock') || (b.get(s, 'open') === 'true') === open) return;
          g.sim.setBlock(x, y, z, b.with(s, 'open', open ? 'true' : 'false'), 10);
          const e = info.extras[b.name(s)] ?? {}, snd = open ? e.doorOpen : e.doorClose;
          if (snd) g.sounds.play(snd, 1, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
        },
      },
    };
    const holdable = new Set<string>((tags['minecraft:enderman_holdable'] ?? []).map((n: string) => n.replace('minecraft:', '')));
    const slimeBiomes = new Set<string>((g.worldgen.biomeTags?.['minecraft:allows_surface_slime_spawns'] ?? []).map((n: string) => n.replace('minecraft:', '')));
    const biomeHas = (biome: string, tag: string) => (g.worldgen.biomeTags[tag.includes(':') ? tag : 'minecraft:' + tag] ?? []).includes(biome.includes(':') ? biome : 'minecraft:' + biome);
    useBiomeTags(biomeHas);
    this.defs = species({
      biomeHas,
      silverfish: {
        // InfestedBlock: breaking one lets its silverfish out (mob griefing off: it just turns back into its host)
        open: (x, y, z) => {
          const s = g.world.getState(x, y, z), n = b.name(s); if (!n.startsWith('infested_')) return false;
          if (g.rules.mobGriefing !== false) g.sim.destroyBlock(x, y, z, true);
          else g.sim.setBlock(x, y, z, this.copyProps(s, b.id(n.slice(9))), 3);
          return true;
        },
        hide: (m, x, y, z) => {
          const s = g.world.getState(x, y, z), n = b.name(s); if (!b.has('infested_' + n)) return false;
          g.sim.setBlock(x, y, z, this.copyProps(s, b.id('infested_' + n)), 3);
          this.poof(m); m.removed = true; return true;
        },
      },
      slime: {
        seed: () => parseSeed(g.save_?.seed ?? '0'),
        // the moon timeline's gameplay/surface_slime_spawn_chance: a full moon brings the most
        surfaceChance: () => [0.5, 0.375, 0.25, 0.125, 0, 0.125, 0.25, 0.375][Math.max(0, MOON_PHASES.indexOf(g.env.get('visual/moon_phase', 1)))] ?? 0,
        surfaceBiomes: slimeBiomes,
      },
      enderman: {
        holdable,
        // (EndermanTakeBlockGoal and EndermanLeaveBlockGoal: GameEvent.BLOCK_DESTROY and BLOCK_PLACE, by the enderman)
        take: (x, y, z, by) => { const s = g.world.getState(x, y, z); g.sim.setBlock(x, y, z, 0, 3); g.vibes.atBlock('block_destroy', x, y, z, by, s); },
        place: (x, y, z, st, by) => {
          const sim = g.sim, s2 = sim.shapes.fromNeighbours(st, x, y, z, sim, sim, sim.random);
          if (!sim.rules.canSurvive(s2, x, y, z, sim)) return false;
          sim.setBlock(x, y, z, s2, 3); g.vibes.atBlock('block_place', x, y, z, by, s2); return true;
        },
      },
      // EatBlockGoal (26.4: LevelEvent.playParticlesAndSoundDestroyBlock, only the fragments for a silent one)
      eatBlock: (x, y, z, grassBlock, silent) => {
        const sim = g.sim;
        if (grassBlock) { sim.event(silent ? 2014 : 2001, x, y, z, b.id('grass_block')); sim.setBlock(x, y, z, b.id('dirt'), 2); } else sim.destroyBlock(x, y, z, false);
      },
      nether: {
        fireballs: {
          shoot: (owner, x, y, z, dx, dy, dz, small, power) => { g.projectiles.shootFireball(owner, x, y, z, dx, dy, dz, small, power); },
          levelSound: (name, x, y, z, volume) => g.sounds.play(name, volume, (Math.random() - Math.random()) * 0.2 + 1, [x, y, z]),
        },
      },
      shulker: {
        shulkers: () => this.shulkers(),
        shoot: (sh, avoidAxis) => { if (sh.target) g.projectiles.shootBullet(sh, sh.target, avoidAxis); },
        // Entity.move(MoverType.SHULKER): the player and the mobs in the way of the lid (not other shulkers)
        push: (box, dx, dy, dz, self) => {
          const hit = (q: number[]) => box[0] < q[3] && box[3] > q[0] && box[1] < q[4] && box[4] > q[1] && box[2] < q[5] && box[5] > q[2];
          if (!g.survival.dead && !g.survival.spectator && !g.player.vehicle && hit(g.player.box())) g.player.moveBy(dx, dy, dz);
          for (const m of this.list) if (m !== self && m.alive && !m.noPhysics && !(m instanceof Shulker) && hit(m.box())) m.move(dx, dy, dz);
        },
        trail: (fx, fy, fz, tx, ty, tz) => g.teleportTrail(fx, fy, fz, tx, ty, tz),
        inBorder: (x: number, z: number) => g.border.within(x, z),
      },
      breeze: {
        charge: (owner, x, y, z, dx, dy, dz, power, uncertainty) => { g.projectiles.shootBreezeCharge(owner, x, y, z, dx, dy, dz, power, uncertainty); },
      },
      warden: {
        vibes: () => g.vibes ?? null,
        darkness: (x, y, z, source, radius) => g.sculk.darknessAround(x, y, z, source, radius),
        playerKnockbackResistance: () => sv().attribute('knockback_resistance', 0),
      },
      piglins: {
        // CrossbowItem.shootProjectile at a target: from just under the eyes, aimed at a third of its height and lifted by a fifth of the distance
        crossbow: (owner, t, uncertainty) => {
          const y0 = owner.eyeY - Math.fround(0.1), xd = t.x - owner.x, zd = t.z - owner.z, dist = Math.sqrt(xd * xd + zd * zd);
          const a = g.projectiles.shootFrom(owner, owner.x, y0, owner.z, xd, t.y + t.height * Math.fround(0.33333334) - y0 + dist * Math.fround(0.2), zd, 1.6, uncertainty, 2);
          a.hitSound = 'item.crossbow.hit';
          g.sounds.play('item.crossbow.shoot', 1, 1, [owner.x, owner.y, owner.z]);
        },
        // EnvironmentAttributes.PIGLINS_ZOMBIFY: everywhere but where the dimension says otherwise (the Nether)
        zombify: () => g.dimAttr('gameplay/piglins_zombify') !== false,
      },
    });
    // the entity type tags of every kind (can_breathe_under_water, undead, ...)
    const etags: Record<string, string[]> = g.survival.gameData.entityTags ?? {};
    for (const def of Object.values(this.defs)) { def.tags = new Set(); for (const t in etags) if (etags[t].includes(def.type)) def.tags.add(t); }
    // (the base values as the game has them: a float's value as a double, 0.23000000417232513 for the 0.23F of a zombie)
    for (const def of Object.values(this.defs)) exactBases(def);
  }
  /** data components that loot tables test (variant, wool colour) */
  componentsOf(m: Mob): Record<string, string> {
    const c: Record<string, string> = {};
    if (m.data.variant) c[m.def.type + '/variant'] = m.data.variant;
    if (m.data.color) c['sheep/color'] = m.data.color;
    return c;
  }
  clear() { for (const m of this.list) m.silence(); this.list = []; }
  private shulkerCache: Shulker[] = []; private shulkerStamp = -1;
  /** the shulkers in the world, gathered once a tick (their boxes are solid to everything else) */
  shulkers(): Shulker[] {
    const t = this.game.gameTime;
    if (this.shulkerStamp !== t) { this.shulkerStamp = t; this.shulkerCache = this.list.filter((m): m is Shulker => m instanceof Shulker && !m.removed); }
    return this.shulkerCache;
  }
  private ghastCache: HappyGhast[] = []; private ghastStamp = -1;
  /** the happy ghasts in the world, gathered once a tick (a grown one may be solid: HappyGhast.canBeCollidedWith) */
  happyGhasts(): HappyGhast[] {
    const t = this.game.gameTime;
    if (this.ghastStamp !== t) { this.ghastStamp = t; this.ghastCache = this.list.filter((m): m is HappyGhast => m instanceof HappyGhast && !m.removed && !m.baby); }
    return this.ghastCache;
  }
  /** the properties of one state carried over to another block that has them (infested deepslate keeps its axis) */
  private copyProps(from: number, to: number): number {
    const b = this.game.blocks, ps = b.props[b.stateBlock[from]];
    for (const [k] of ps) { const v = b.get(from, k); if (v !== undefined && b.get(to, k) !== undefined) to = b.with(to, k, v); }
    return to;
  }
  /** Mob.spawnAnim: the puff of a mob that came or went */
  poof(m: Mob) {
    for (let i = 0; i < 20; i++) {
      const xa = m.rnd.gaussian() * 0.02, ya = m.rnd.gaussian() * 0.02, za = m.rnd.gaussian() * 0.02;
      this.world.particle('poof', m.x + (Math.random() * 2 - 1) * m.width - xa * 10, m.y + Math.random() * m.height - ya * 10, m.z + (Math.random() * 2 - 1) * m.width - za * 10, xa, ya, za);
    }
  }
  /**
   * InfestedBlock.spawnAfterBreak: a silverfish comes out of a broken infested block, unless the game rule block_drops is off
   * or the tool has an enchantment that prevents it (silk touch)
   */
  infestedBroken(x: number, y: number, z: number, state: number, tool: ItemStack | null = null) {
    if (!this.game.blocks.name(state).startsWith('infested_') || !this.game.rules.blockDrops) return;
    const ench = this.game.survival.ench;
    if (tool?.ench && Object.keys(tool.ench).some((e) => ench.inTag(e, 'prevents_infested_spawns'))) return;
    const m = this.spawn('silverfish', x + 0.5, y, z + 0.5, false, 0); if (m) this.poof(m);
  }
  /** the team of a mob (by the uuid its scores and team are kept under) or of the player */
  teamOf(t: Target): import('../scoreboard').Team | undefined {
    const sb = this.game.scoreboard; if (!sb.teams.size) return undefined;
    if (t.isPlayer) return sb.teamOfHolder(this.game.playerName);
    // (another player on a server: by its name)
    if (t instanceof Mob && typeof t.data.remoteName === 'string') return sb.teamOfHolder(t.data.remoteName);
    const id = t instanceof Mob ? mobUuidIfAny(t) : null; return id ? sb.teamOfHolder(id) : undefined;
  }
  /**
   * InfestedMobEffect.onMobHurt: one blow in ten that gets through lets one or two silverfish out of the middle of the one
   * hurt (null: the player), thrown along the way it looks at a third of a block a tick (half again upwards), turned up
   * to a right angle either way, each with a silverfish's hurt sound
   */
  infested(m: Mob | null) {
    const p = this.game.player, rnd = m ? m.rnd : MATH_RND;
    if (rnd.float() > 0.1) return;
    const n = 1 + rnd.int(2), yaw = m ? m.yRot : p.yaw, pitch = m ? m.xRot : p.pitch;
    const x = m ? m.x : p.x, y = m ? m.y + m.height / 2 : p.y + p.height / 2, z = m ? m.z : p.z;
    // (Entity.calculateViewVector)
    const pr = pitch * Math.PI / 180, yr = -yaw * Math.PI / 180, lx = Math.sin(yr) * Math.cos(pr), ly = -Math.sin(pr), lz = Math.cos(yr) * Math.cos(pr);
    for (let i = 0; i < n; i++) {
      const a = rnd.float() * Math.PI - Math.PI / 2, vx = lx * 0.3, vy = ly * 0.3 * 1.5, vz = lz * 0.3;
      const s = this.spawn('silverfish', x, y, z, false, Math.random() * 360); if (!s) continue;
      // (Vector3f.rotateY)
      s.vx = vx * Math.cos(a) + vz * Math.sin(a); s.vy = vy; s.vz = -vx * Math.sin(a) + vz * Math.cos(a);
      s.playSound('entity.silverfish.hurt', 1, 1);
    }
  }
  /**
   * LivingEntity.triggerOnDeathMobEffects with RemovalReason.KILLED (MobEffect.onMobRemoved), for a mob whose body is gone or
   * the player taken away to respawn (null): weaving spreads two or three cobwebs on sturdy ground about the block it lay in
   * (a player's always, a mob's with mob griefing), oozing lets out two slimes of size two (none beyond max_entity_cramming
   * slimes close by), wind charged bursts like a wind charge of strength 3 to 5
   */
  deathEffects(m: Mob | null, fx: { has(id: string): boolean }) {
    const g = this.game, p = g.player, rnd = m ? m.rnd : MATH_RND, w = g.world, info = g.info;
    const x = m ? m.x : p.x, y = m ? m.y : p.y, z = m ? m.z : p.z, h = m ? m.height : p.height;
    if (fx.has('weaving') && (!m || this.world.mobGriefing())) {
      const want = 2 + rnd.int(2), bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z), picked: number[][] = [];
      // (BlockPos.randomInCube: fifteen tries in the cube a block out every way)
      for (let i = 0; i < 15 && picked.length < want; i++) {
        const cx = bx - 1 + rnd.int(3), cy = by - 1 + rnd.int(3), cz = bz - 1 + rnd.int(3);
        if (picked.some((q) => q[0] === cx && q[1] === cy && q[2] === cz)) continue;
        if (!(info.flags[w.getState(cx, cy, cz)] & F.REPLACEABLE) || ((info.sturdy[w.getState(cx, cy - 1, cz)] >> 1) & 1) !== 1) continue;
        picked.push([cx, cy, cz]);
      }
      // (level event 3018: ten puffs of smoke about each, and the cobweb's place sound)
      const gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
      for (const [cx, cy, cz] of picked) { g.sim.setBlock(cx, cy, cz, g.blocks.id('cobweb'), 3); for (let i = 0; i < 10; i++) this.world.particle('poof', cx + Math.random(), cy + Math.random(), cz + Math.random(), gs() * 0.02, gs() * 0.02, gs() * 0.02); g.sounds.play('block.cobweb.place', 1, (Math.random() - Math.random()) * 0.2 + 1, [cx + 0.5, cy + 0.5, cz + 0.5]); }
    }
    if (fx.has('oozing')) {
      const max = g.rules.maxEntityCramming as number, b = m ? m.box() : p.box();
      const near = this.list.filter((o) => o !== m && o.alive && o.def.type === 'slime' && o.x - o.width / 2 < b[3] + 2 && o.x + o.width / 2 > b[0] - 2 && o.y < b[4] + 2 && o.y + o.height > b[1] - 2 && o.z - o.width / 2 < b[5] + 2 && o.z + o.width / 2 > b[2] - 2).length;
      const n = max < 1 ? 2 : Math.min(Math.max(0, max - Math.min(near, max)), 2);
      for (let i = 0; i < n; i++) { const s = this.spawn('slime', x, y + 0.5, z, false, Math.random() * 360); if (s) (s as unknown as { setSize(n: number, heal: boolean): void }).setSize(2, true); }
    }
    if (fx.has('wind_charged')) {
      const power = 3 + rnd.float() * 2;
      this.explode({ x, y: y + h / 2, z, radius: power, kind: 'trigger', owner: m, wind: { knockback: 1.22, small: 'gust_emitter_small', large: 'gust_emitter_large', sound: 'entity.breeze.wind_burst' } });
    }
  }
  /** Entity.isAlliedTo: one and the same, or either takes the other for an ally */
  allied(a: Target, b: Target): boolean { return a === b || this.considersAlly(a, b) || this.considersAlly(b, a); }
  /**
   * Entity.considersEntityAsAlly: the same team. TamableAnimal: a tame one (the player's) takes the player and what the player
   * takes for allies, its own team aside. AbstractIllager: the other illagers too (ILLAGER_FRIENDS) while neither is on a
   * team. Evoker: the vexes of itself or of an ally. Allay: the player it likes
   */
  private considersAlly(a: Target, b: Target): boolean {
    if (a instanceof Mob) {
      if (a.data.tame) return b.isPlayer || this.considersAlly(this.player, b);
      if (a.def.type === 'allay' && b.isPlayer && a.data.liked) return true;
      const illager = (t: Target) => t instanceof Mob && !!t.def.tags?.has('illager_friends');
      const friend = (t: Target) => { const ta = this.teamOf(a); return (!!ta && ta === this.teamOf(t)) || (illager(a) && illager(t) && !ta && !this.teamOf(t)); };
      if (illager(a)) {
        if (friend(b)) return true;
        if (a.def.type === 'evoker' && b instanceof Mob && b.def.type === 'vex') { const root = (b as unknown as { owner: Mob | null }).owner; return !!root && (root === a || friend(root)); }
        return false;
      }
    }
    const ta = this.teamOf(a); return !!ta && ta === this.teamOf(b);
  }
  /** EntitySelector.pushableBy: what the collision rules of their teams let push each other */
  pushOk(a: Target, b: Target): boolean {
    if (!this.game.scoreboard.teams.size) return true;
    const ta = this.teamOf(a), tb = this.teamOf(b), ra = ta?.collisionRule ?? 'always', rb = tb?.collisionRule ?? 'always';
    if (ra === 'never' || rb === 'never') return false;
    const same = !!ta && ta === tb;
    if ((ra === 'pushOwnTeam' || rb === 'pushOwnTeam') && same) return false;
    return (ra !== 'pushOtherTeams' && rb !== 'pushOtherTeams') || same;
  }
  /** Entity.isInvisibleTo the player: invisible, unless the player is a spectator or on its team and the team sees friendly invisibles */
  invisibleToPlayer(m: Mob): boolean {
    if (!m.invisible) return false;
    if (this.game.survival.spectator) return false;
    const t = this.teamOf(m); return !(t && t.seeFriendlyInvisibles && t === this.teamOf(this.player));
  }
  /** a new mob of a kind (some kinds have a class of their own) */
  private make(def: MobDef): Mob { return def.create ? def.create(this.world, def) : new Mob(this.world, def); }
  /** a mob of a kind for a server to run (multiplayer): made, not spawned, and moved and ticked by the session only */
  puppet(type: string, x: number, y: number, z: number): Mob | null {
    const def = this.defs[type]; if (!def) return null;
    const m = this.make(def); m.remote = true; m.setPos(x, y, z); m.ox = x; m.oy = y; m.oz = z;
    this.list.push(m);
    return m;
  }
  /** Mob.convertTo: the mob is replaced by one of another kind with its age, rotation, health share, equipment and data */
  convert(mob: Mob, type: string, sound?: string | number, keep = true, keepLoot = keep): Mob | null {
    const def = this.defs[type]; if (!def || mob.removed) return null;
    const n = this.make(def); n.setPos(mob.x, mob.y, mob.z); n.yRot = n.yRotO = mob.yRot; n.yBodyRot = n.yBodyRotO = mob.yBodyRot; n.yHeadRot = n.yHeadRotO = mob.yHeadRot; n.xRot = mob.xRot;
    n.age = mob.age; if (keep) n.hand = mob.hand; n.vx = mob.vx; n.vy = mob.vy; n.vz = mob.vz; n.fireTicks = mob.fireTicks;
    if (mob.data.persistent) n.data.persistent = true;
    // (ConversionType.SINGLE: the equipment and what may drop of it where the conversion keeps it, whether it picks up loot where
    // that is kept, and its name)
    const keys = [...(keep ? ['armor', 'gearDrop', 'dropChances', 'handStack', 'handEnch', 'offhand', 'offStack'] : []), ...(keepLoot ? ['pickUpLoot'] : []), 'customName'];
    for (const k of keys) if (mob.data[k] !== undefined) n.data[k] = JSON.parse(JSON.stringify(mob.data[k]));
    // (its tags, and its team: the new mob joins the team the old one leaves)
    if (Array.isArray(mob.data.tags) || (mob as { cmdTags?: Set<string> }).cmdTags?.size) for (const t of tagsOf(mob)) tagsOf(n).add(t);
    const was = mobUuidIfAny(mob), team = was ? this.game.scoreboard.teamOfHolder(was) : undefined;
    if (team) { this.game.scoreboard.join(this.game.cmdEntities.mob(n).uuid, team.name); this.game.scoreboard.leave(was!); }
    mob.removed = true; this.list.push(n);
    if (typeof sound === 'number') {
      // LevelEventHandler: the sounds of the changes (1056 and 1057, 26.4's, with their own pitch), at the block of the new mob
      // (ConversionTracker: not when it is silent)
      const ev = CONVERSION_EVENTS[sound];
      if (ev && !n.data.silent) this.world.sound(ev[0], Math.floor(n.x) + 0.5, Math.floor(n.y) + 0.5, Math.floor(n.z) + 0.5, 2, ev[1] ? Math.fround(Math.random()) * 0.1 + 0.9 : (Math.random() - Math.random()) * 0.2 + 1);
    } else if (sound) this.world.sound(sound, mob.x, mob.y, mob.z, 2, (Math.random() - Math.random()) * 0.2 + 1);
    return n;
  }
  // ---------------- leads (Leashable, LeadItem, LeashFenceKnotEntity)
  knots: Knot[] = [];
  /** where a holder of a lead is, its size and how it moves (Entity.getKnownMovement) */
  holderInfo(h: Holder): HolderInfo {
    const g = this.game, sv = g.survival;
    if (h === 'player') { const p = g.player; return { x: p.x, y: p.y, z: p.z, w: 0.6, h: p.height, vx: p.x - p.ox, vy: p.y - p.oy, vz: p.z - p.oz, yRot: p.yaw, gone: sv.dead || sv.spectator }; }
    if (h instanceof Knot) return { x: h.px, y: h.py, z: h.pz, w: 0.375, h: 0.5, vx: 0, vy: 0, vz: 0, yRot: 0, gone: h.removed };
    if (!(h instanceof Mob)) return { x: h.x, y: h.y, z: h.z, w: BOAT_WIDTH, h: BOAT_HEIGHT, vx: h.vx, vy: h.vy, vz: h.vz, yRot: h.yRot, gone: h.dead };
    // (Entity.getKnownMovement: nothing for a mob without AI; HappyGhast.supportQuadLeashAsHolder)
    const still = !!h.data.noAi;
    return { x: h.x, y: h.y, z: h.z, w: h.width, h: h.height, vx: still ? 0 : h.vx, vy: still ? 0 : h.vy, vz: still ? 0 : h.vz, yRot: h.yRot, gone: !h.alive || h.removed, quad: h.def.type === 'happy_ghast' };
  }
  /** how a lead's holder is saved: the player, a fence position, a mob's or a boat's uuid */
  holderSave(h: Holder): unknown {
    if (h === 'player') return 'p';
    if (h instanceof Knot) return [h.x, h.y, h.z];
    if (h instanceof Mob) { h.data.uuid ??= newUuid(); return 'u:' + h.data.uuid; }
    const b = h as Boat; b.uuid ??= newUuid(); return 'b:' + b.uuid;
  }
  /** Leashable.restoreLeashFromSave: the holder a saved lead names, if it is there */
  holderFromSave(d: unknown): Holder | null {
    if (d === 'p') return 'player';
    if (Array.isArray(d)) return this.getOrCreateKnot(d[0], d[1], d[2]);
    if (typeof d === 'string' && d.startsWith('u:')) return this.list.find((q) => q.data.uuid === d.slice(2) && q.alive) ?? null;
    if (typeof d === 'string' && d.startsWith('b:')) return this.game.boats?.boats.list.find((b) => b.uuid === d.slice(2) && !b.dead) ?? null;
    return null;
  }
  /** everything on the lead of a holder within the 32 blocks around (Leashable.leashableLeashedTo): the mobs, then the boats */
  leashablesOf(h: Holder, x: number, y: number, z: number): (Mob | Boat)[] { return [...this.leashedTo(h, x, y, z), ...(this.game.boats?.leashedTo(h, x, y, z) ?? [])]; }
  canAttachAny(l: Mob | Boat, h: Holder): boolean { return l instanceof Mob ? this.canAttach(l, h) : this.game.boats!.canAttach(l, h); }
  setLeashAny(l: Mob | Boat, h: Holder) { if (l instanceof Mob) this.setLeash(l, h); else this.game.boats!.setLeash(l, h); }
  dropLeashAny(l: Mob | Boat, drop: boolean) { if (l instanceof Mob) this.dropLeash(l, drop); else this.game.boats!.dropLeash(l, drop); }
  /** Leashable.leashDistanceTo: from the middle of one box to the middle of the other */
  private leashDist(m: Mob, h: HolderInfo): number { return Math.hypot(m.x - h.x, m.y + m.height / 2 - (h.y + h.h / 2), m.z - h.z); }
  /** Leashable.setLeashedTo (and the saved form of the holder: p, a fence position, or a mob's uuid) */
  setLeash(m: Mob, h: Holder) {
    const old = m.leash;
    m.leash = h;
    m.data.leash = this.holderSave(h);
    if (old instanceof Knot && old !== h) this.knotLeft(old);
    if (this.game.player.vehicle === m) this.game.mounts.dismount();
  }
  /** Leashable.dropLeash (with a lead item) or removeLeash (without) */
  dropLeash(m: Mob, drop: boolean) {
    const h = m.leash; if (!h) return;
    m.leash = null; m.data.leash = undefined; m.leashMom.v = 0;
    m.goals.disabled = 0;
    // Mob.onLeashRemoved: no more home
    m.data.homeR = undefined;
    if (drop) this.world.spawnItem(m.x, m.y, m.z, { id: 'lead', count: 1 });
    if (h instanceof Knot) this.knotLeft(h);
  }
  /** LeashFenceKnotEntity.notifyLeasheeRemoved: a knot with nothing on it goes */
  knotLeft(k: Knot) { if (!this.list.some((o) => o.leash === k) && !this.game.boats?.boats.list.some((b) => b.leash === k && !b.dead)) k.removed = true; }
  getOrCreateKnot(x: number, y: number, z: number): Knot {
    let k = this.knots.find((q) => !q.removed && q.x === x && q.y === y && q.z === z);
    if (!k) { k = new Knot(x, y, z); this.knots.push(k); }
    return k;
  }
  /** the mobs on the lead of a holder, within the 32 blocks around (Leashable.leashableLeashedTo) */
  leashedTo(h: Holder, x: number, y: number, z: number): Mob[] { return this.list.filter((m) => m.leash === h && !m.removed && Math.abs(m.x - x) <= 16 && Math.abs(m.y - y) <= 16 && Math.abs(m.z - z) <= 16); }
  /** Leashable.canHaveALeashAttachedTo */
  private canAttach(m: Mob, h: Holder): boolean { return m !== h && canBeLeashed(m) && this.leashDist(m, this.holderInfo(h)) <= 12; }
  /** Leashable.tickLeash: the saved holder found again, a gone holder drops the lead, too far it snaps, a little far it pulls */
  private leashTick(m: Mob) {
    const g = this.game;
    if (!m.leash) {
      // restoreLeashFromSave: the player, a knot on its fence, or a mob or a boat by its uuid; after five seconds without it
      // the lead drops
      const o = this.holderFromSave(m.data.leash); if (o) this.setLeash(m, o);
      if (!m.leash) { if (m.tickCount > 100) { m.data.leash = undefined; this.world.spawnItem(m.x, m.y, m.z, { id: 'lead', count: 1 }); } return; }
    }
    // (canInteractWithLevel of the mob or its holder: the lead drops only with the game rule entity_drops)
    if (!m.alive) { this.dropLeash(m, this.game.rules.entityDrops); return; }
    const h = this.holderInfo(m.leash);
    if (h.gone) { this.dropLeash(m, this.game.rules.entityDrops); return; }
    const dist = this.leashDist(m, h);
    // HappyGhast.notifyLeashHolder: towing a mount by four ropes, a harnessed one shows them
    if (m.leash instanceof Mob && m.leash.def.type === 'happy_ghast' && QUAD_LEASH[m.def.type]) m.leash.data.ropes = 5;
    // PathfinderMob.whenLeashedTo: its home is where the holder is, as far as the lead stretches before it pulls
    m.data.homeR = [Math.floor(h.x), Math.floor(h.y), Math.floor(h.z), Math.trunc(m.leashElastic()) - 1];
    if (dist > m.leashSnap()) {
      // leashTooFarBehaviour
      g.sounds.play('item.lead.break', 1, 1, [h.x, h.y, h.z]);
      this.dropLeash(m, true); m.goals.disabled |= 1;
      return;
    }
    if (dist > m.leashElastic() - h.w - m.width && elasticPull(m, h, m.leashMom, m.leashElastic(), !!h.quad && !!QUAD_LEASH[m.def.type])) {
      // onElasticLeashPull: the fall so far counts again from here, and it may not walk while it is pulled
      m.fallDistance = 0; m.goals.disabled |= 1; m.elasticPulled();
    } else if (m.staysNearLeashHolder()) {
      // PathfinderMob.closeRangeLeashBehaviour: towards the holder until two blocks off (not while it panics)
      if (!m.isPanicking()) {
        m.goals.disabled &= ~1;
        const dx = h.x - m.x, dy = h.y - m.y, dz = h.z - m.z, l = Math.hypot(dx, dy, dz) || 1, k = Math.max(Math.hypot(m.x - h.x, m.y - h.y, m.z - h.z) - 2, 0) / l;
        m.nav.moveTo(m.x + dx * k, m.y + dy * k, m.z + dz * k, 1.0);
      }
    }
    m.yRot -= m.leashMom.v;
    // Leashable.angularFriction
    const w = g.world, below = w.getState(Math.floor(m.x), Math.floor(m.y - 0.5000001), Math.floor(m.z));
    m.leashMom.v *= m.onGround ? (g.info.blockData.get(g.blocks.name(below))?.friction ?? 0.6) * 0.91 : m.inWater ? 0.8 : 0.91;
  }
  /** BlockAttachedEntity.tick: every five seconds a knot whose fence is gone is too (the leads on it drop with their mobs' next tick) */
  private knotTick() {
    if (!this.knots.length) return;
    const g = this.game, fences = g.worldgen.blockTags['minecraft:fences'] ?? [];
    for (const k of this.knots) {
      if (k.removed) continue;
      if (++k.check >= 100) {
        k.check = 0;
        if (!fences.includes('minecraft:' + g.blocks.name(g.world.getState(k.x, k.y, k.z)))) { k.removed = true; g.sounds.play('item.lead.untied', 1, 1, [k.px, k.py, k.pz]); }
      }
    }
    this.knots = this.knots.filter((k) => !k.removed);
  }
  /**
   * Entity.interact for leads, before the mob's own use: sneaking with mobs on a lead ties them to this one; shears cut every
   * lead it has; the player's own lead is taken off again; a lead in the hand puts it on (from whatever held it before)
   */
  leashInteract(m: Mob): boolean | null {
    const g = this.game, sv = g.survival, held = sv.inv.held, p = g.player;
    if (g.input.shift && canBeLeashed(m) && m.alive && !m.baby) {
      const mine = this.leashablesOf('player', m.x, m.y + m.height / 2, m.z);
      let any = false;
      for (const o of mine) if (this.canAttachAny(o, m)) { this.setLeashAny(o, m); any = true; }
      // (GameEvent.ENTITY_ACTION at the middle of its block)
      if (any) { this.interactQuiet = true; g.vibes.atBlock('entity_action', Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), this.player); m.playSound('item.lead.tied', 1, 1); return true; }
    }
    if (held?.id === 'shears') {
      // Entity.shearOffAllLeashConnections
      const on = this.leashablesOf(m, m.x, m.y, m.z);
      if (m.leash || on.length) {
        if (m.leash) this.dropLeash(m, true);
        for (const o of on) this.dropLeashAny(o, true);
        // (Entity.dropAllLeashConnections: GameEvent.SHEAR)
        this.interactQuiet = true; g.vibes.post('shear', m.x, m.y, m.z, this.player);
        g.sounds.play('item.shears.snip', 1, 1, [m.x, m.y, m.z]);
        if (!sv.creative) sv.damageHeld(1);
        return true;
      }
    }
    if (!m.alive) return null;
    if (m.leash === 'player') { this.dropLeash(m, !sv.creative); m.playSound('item.lead.untied', 1, 1); return true; }
    if (held?.id === 'lead' && this.canAttach(m, 'player')) {
      if (m.leash) this.dropLeash(m, true);
      this.setLeash(m, 'player'); this.interactQuiet = true;
      m.playSound('item.lead.tied', 1, 1);
      if (!sv.creative) sv.consumeHeld(1);
      void p; return true;
    }
    return null;
  }
  /** Entity.shearOffAllLeashConnections by a dispenser's shears: every lead on a mob or a knot in the block cut (GameEvent.SHEAR) */
  cutLeashesIn(box: number[]): boolean {
    const g = this.game, meets = (q: number[]) => box[0] < q[3] && box[3] > q[0] && box[1] < q[4] && box[4] > q[1] && box[2] < q[5] && box[5] > q[2];
    const cut = (x: number, y: number, z: number, list: (Mob | Boat)[]) => { for (const o of list) this.dropLeashAny(o, true); g.vibes.post('shear', x, y, z, null); g.sounds.play('item.shears.snip', 1, 1, [x, y, z]); return true; };
    for (const m of this.list) {
      if (m.removed || !meets(m.box())) continue;
      const on = this.leashablesOf(m, m.x, m.y, m.z);
      if (m.leash || on.length) { if (m.leash) this.dropLeash(m, true); return cut(m.x, m.y, m.z, on); }
    }
    if (g.boats) for (const b of g.boats.boats.list) {
      if (b.dead || !meets(g.boats.boats.box(b))) continue;
      const on = this.leashablesOf(b, b.x, b.y, b.z);
      if (b.leash || on.length) { if (b.leash) g.boats.dropLeash(b, true); return cut(b.x, b.y, b.z, on); }
    }
    for (const k of this.knots) {
      if (k.removed || !meets(k.box())) continue;
      const on = this.leashablesOf(k, k.px, k.py, k.pz); if (on.length) return cut(k.px, k.py, k.pz, on);
    }
    return false;
  }
  /** LeadItem.bindPlayerMobs: the player's mobs within the 32 blocks around are tied to a knot on the fence */
  bindPlayerMobs(x: number, y: number, z: number): boolean {
    const mine = this.leashablesOf('player', x + 0.5, y + 0.5, z + 0.5); if (!mine.length) return false;
    const had = this.knots.find((q) => !q.removed && q.x === x && q.y === y && q.z === z), k = had ?? this.getOrCreateKnot(x, y, z);
    let any = false;
    for (const m of mine) if (this.canAttachAny(m, k)) { this.setLeashAny(m, k); any = true; }
    if (any) { this.game.sounds.play('item.lead.tied', 1, 1, [k.px, k.py, k.pz]); this.game.vibes.atBlock('block_attach', x, y, z, this.player); return true; }
    if (!had) k.removed = true;
    return false;
  }
  /** LeashFenceKnotEntity.interact: the player's mobs onto it, else its mobs back to the player (not when sneaking) */
  knotInteract(k: Knot): boolean {
    const g = this.game, sv = g.survival, held = sv.inv.held;
    if (held?.id === 'shears') {
      const on = this.leashablesOf(k, k.px, k.py, k.pz);
      if (on.length) { for (const o of on) this.dropLeashAny(o, true); g.vibes.post('shear', k.px, k.py, k.pz, this.player); g.sounds.play('item.shears.snip', 1, 1, [k.px, k.py, k.pz]); if (!sv.creative) sv.damageHeld(1); return true; }
    }
    let attached = false;
    for (const m of this.leashablesOf('player', k.px, k.py, k.pz)) if (this.canAttachAny(m, k)) { this.setLeashAny(m, k); attached = true; }
    let back = false;
    if (!attached && !g.input.shift) for (const m of this.leashablesOf(k, k.px, k.py, k.pz)) if (this.canAttachAny(m, 'player')) { this.setLeashAny(m, 'player'); back = true; }
    if (!attached && !back) return false;
    g.vibes.post('block_attach', k.px, k.py, k.pz, this.player);
    g.sounds.play('item.lead.tied', 1, 1, [k.px, k.py, k.pz]);
    return true;
  }
  /** BlockAttachedEntity.hurtServer: a punched knot is gone, with the untie sound */
  attackKnot(k: Knot) { k.removed = true; this.game.sounds.play('item.lead.untied', 1, 1, [k.px, k.py, k.pz]); }
  /** the knot under the crosshair */
  pickKnot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { knot: Knot; dist: number } | null {
    let best: Knot | null = null, bd = reach;
    for (const k of this.knots) {
      if (k.removed) continue;
      const b = k.box(); let t0 = 0, t1 = bd, hit = true; const o = [ox, oy, oz], d = [dx, dy, dz];
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = k; }
    }
    return best ? { knot: best, dist: bd } : null;
  }
  /** WanderingTraderSpawner: its countdown and chance, saved with the world */
  traderData: TraderSpawnData = { delay: 24000, chance: 25, tick: 1200 };
  /**
   * WanderingTraderSpawner.spawn: one time in ten, near the player or the bell of a village within 48 blocks, where there is
   * room, with two trader llamas within four blocks of it
   */
  private spawnTrader(): boolean {
    const g = this.game, p = g.player, w = g.world, info = g.info;
    if (Math.floor(Math.random() * 10) !== 0) return false;
    const bell = g.pois.near((t) => t === 'meeting', p.x, p.y, p.z, 48)[0];
    const ref: [number, number, number] = bell ? [bell.x, bell.y, bell.z] : [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
    const md = this.defs.wandering_trader;
    const near = (cx: number, cz: number, r: number): [number, number, number] | null => {
      for (let i = 0; i < 10; i++) {
        const x = cx + Math.floor(Math.random() * r * 2) - r, z = cz + Math.floor(Math.random() * r * 2) - r;
        if (!w.isLoaded(x, z)) continue;
        const y = this.heightNoLeaves(x, z);
        if (this.placementOk(md, x, y, z)) return [x, y, z];
      }
      return null;
    };
    const pos = near(ref[0], ref[2], 48); if (!pos) return false;
    // hasEnoughSpace: nothing with a collision shape in the two by three blocks it stands in
    for (let x = pos[0]; x <= pos[0] + 1; x++) for (let y = pos[1]; y <= pos[1] + 2; y++) for (let z = pos[2]; z <= pos[2] + 1; z++) if (info.collision[w.getState(x, y, z)] !== 0) return false;
    const bt = g.worldgen.biomeTags?.['minecraft:without_wandering_trader_spawns'] ?? [];
    if (bt.includes('minecraft:' + this.biomeAt(pos[0], pos[1], pos[2]))) return false;
    const t = this.spawn('wandering_trader', pos[0] + 0.5, pos[1], pos[2] + 0.5, false);
    if (!t) return false;
    for (let i = 0; i < 2; i++) {
      const q = near(Math.floor(t.x), Math.floor(t.z), 4); if (!q) continue;
      // TraderLlama on the trader's lead (Leashable.setLeashedTo)
      const l = this.spawn('trader_llama', q[0] + 0.5, q[1], q[2] + 0.5, false);
      if (l) { l.age = 0; l.data.trader = t.id; this.setLeash(l, t); }
    }
    t.data.despawn = 48000; t.data.wander = ref; t.data.home = ref;
    return true;
  }
  /**
   * CarvedPumpkinBlock.trySpawnGolem: a T of iron blocks under the pumpkin (air beside the head and the foot), standing or lying
   * in any direction, becomes an iron golem built by a player; the blocks break away
   */
  pumpkinPlaced(x: number, y: number, z: number, build = true): boolean {
    const g = this.game, w = g.world, b = g.blocks, D: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const name = (p: number[]) => b.name(w.getState(p[0], p[1], p[2]));
    const add = (p: number[], d: number[], k: number) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
    // (CarvedPumpkinBlock.canSpawnGolem, `build` false: only whether the body of one stands there, under no head yet)
    const head = [x, y, z]; if (build && name(head) !== 'carved_pumpkin' && name(head) !== 'jack_o_lantern') return false;
    // the snow golem first: two snow blocks under the pumpkin, in any direction
    for (const up of D) {
      const body = add(head, up, -1), foot = add(head, up, -2);
      if (name(body) !== 'snow_block' || name(foot) !== 'snow_block') continue;
      if (!build) return true;
      for (const p of [head, body, foot]) { const st = w.getState(p[0], p[1], p[2]); g.sim.setBlock(p[0], p[1], p[2], 0, 2); g.sim.event(2001, p[0], p[1], p[2], st); }
      const m = this.spawn('snow_golem', foot[0] + 0.5, foot[1] + 0.05, foot[2] + 0.5, false, 0);
      if (m) m.data.persistent = true;
      this.summoned(m, 5);
      for (const p of [head, body, foot]) g.sim.updateNeighborsAt(p[0], p[1], p[2], b.stateBlock[0]);
      return true;
    }
    for (const up of D) for (const right of D) {
      if (right[0] * up[0] + right[1] * up[1] + right[2] * up[2] !== 0) continue;
      const body = add(head, up, -1), foot = add(head, up, -2);
      const iron = [body, add(body, right, -1), add(body, right, 1), foot], air = [add(head, right, -1), add(head, right, 1), add(foot, right, -1), add(foot, right, 1)];
      if (!iron.every((p) => name(p) === 'iron_block') || !air.every((p) => b.name(w.getState(p[0], p[1], p[2])) === 'air' || name(p) === 'cave_air' || name(p) === 'void_air')) continue;
      if (!build) return true;
      // clearPatternBlocks: each block breaks with its particles
      for (const p of [head, ...iron]) { const st = w.getState(p[0], p[1], p[2]); g.sim.setBlock(p[0], p[1], p[2], 0, 2); g.sim.event(2001, p[0], p[1], p[2], st); }
      const m = this.spawn('iron_golem', foot[0] + 0.5, foot[1] + 0.05, foot[2] + 0.5, false, 0);
      if (m) { m.data.playerCreated = true; m.data.persistent = true; }
      this.summoned(m, 5);
      // updatePatternBlocks: the neighbours learn of the change
      for (const p of [head, ...iron]) g.sim.updateNeighborsAt(p[0], p[1], p[2], b.stateBlock[0]);
      return true;
    }
    // the copper golem last: a block of copper (BlockTags.COPPER) under the pumpkin, or beside or over it (south, north, east,
    // west, above, below: the order the pattern is looked for in)
    const copper = g.worldgen.blockTags['minecraft:copper'] ?? [];
    for (const d of [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) {
      const cp = add(head, d, 1), cs = w.getState(cp[0], cp[1], cp[2]), cn = b.name(cs);
      if (!copper.includes('minecraft:' + cn)) continue;
      if (!build) return true;
      const pumpkin = w.getState(x, y, z);
      for (const p of [head, cp]) { const st = w.getState(p[0], p[1], p[2]); g.sim.setBlock(p[0], p[1], p[2], 0, 2); g.sim.event(2001, p[0], p[1], p[2], st); }
      const m = this.spawn('copper_golem', x + 0.5, y + 0.05, z + 0.5, false, 0, undefined, 'triggered', undefined, false);
      this.summoned(m, 5);
      for (const p of [head, cp]) g.sim.updateNeighborsAt(p[0], p[1], p[2], b.stateBlock[0]);
      // CarvedPumpkinBlock.replaceCopperBlockWithChest: the copper becomes the copper chest of its stage, facing the way the
      // pumpkin did, joined to a copper chest beside it that faces the same way
      g.sim.setBlock(cp[0], cp[1], cp[2], this.copperChestFor(cn, b.get(pumpkin, 'facing') ?? 'north', cp[0], cp[1], cp[2]), 2);
      // CopperGolem.spawn: the stage of the copper it was made of (waxed copper's own stage)
      if (m instanceof CopperGolem) m.spawnWith(Math.max(0, g.sim.copper.ageOf(b.id(cn.replace(/^waxed_/, '')))));
      return true;
    }
    return false;
  }
  /**
   * CopperChestBlock.getFromCopperBlock: the copper chest of a block of copper's stage and wax, its type from a single copper
   * chest beside it that faces the same way (ChestBlock.getChestType), the pair taking the cleaner of the two
   * (getLeastOxidizedChestOfConnectedBlocks: unwaxed unless both are waxed)
   */
  private copperChestFor(copper: string, facing: string, x: number, y: number, z: number): number {
    const g = this.game, b = g.blocks, w = g.world, waxed = copper.startsWith('waxed_'), base = copper.replace(/^waxed_/, '');
    const stage = base === 'copper_block' ? '' : base.slice(0, base.length - 6);
    const name = (waxed ? 'waxed_' : '') + stage + 'copper_chest', isCopperChest = (n: string) => g.info.isA(n, 'CopperChestBlock');
    const DIRS: Record<string, number[]> = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] }, CW: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' }, CCW: Record<string, string> = { north: 'west', west: 'south', south: 'east', east: 'north' };
    const partner = (dir: string) => { const d = DIRS[dir], st = w.getState(x + d[0], y, z + d[1]); return isCopperChest(b.name(st)) && b.get(st, 'type') === 'single' ? b.get(st, 'facing') : null; };
    const type = facing === partner(CW[facing]) ? 'left' : facing === partner(CCW[facing]) ? 'right' : 'single';
    let out = name;
    if (type !== 'single') {
      const d = DIRS[type === 'left' ? CW[facing] : CCW[facing]], other = b.name(w.getState(x + d[0], y, z + d[1]));
      const stageOf = (n: string) => { const u = n.replace('waxed_', ''); return u.startsWith('exposed') ? 1 : u.startsWith('weathered') ? 2 : u.startsWith('oxidized') ? 3 : 0; };
      let mine = name, theirs = other;
      if (mine.startsWith('waxed_') !== theirs.startsWith('waxed_')) { mine = mine.replace('waxed_', ''); theirs = theirs.replace('waxed_', ''); }
      out = stageOf(name) <= stageOf(other) ? mine : theirs;
    }
    return b.id(out, { facing, type, waterlogged: 'false' });
  }
  /**
   * LivingEntity.createWitherRose: where mobs may change the world, a wither rose takes the spot (if it is air and the rose
   * can stand there), else one drops
   */
  witherRose(x: number, y: number, z: number) {
    const g = this.game, w = g.world, bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z), rose = g.blocks.id('wither_rose');
    if (g.rules.mobGriefing !== false && g.info.flags[w.getState(bx, by, bz)] & F.AIR && g.sim.rules.canSurvive(rose, bx, by, bz, g.sim)) { g.sim.setBlock(bx, by, bz, rose, 3); return; }
    g.survival.entities.spawn(x, y, z, { id: 'wither_rose', count: 1 });
  }
  /**
   * WitherSkullBlock.checkSpawn: a wither skeleton skull placed to finish a T of soul sand or soul soil (in any direction)
   * topped by three skulls, with nothing under the arms, builds a wither: the blocks break away and it appears where the
   * stem ends, swelling (not where the world is peaceful)
   */
  /** WitherSkullBlock.canSpawnMob (getOrCreateWitherBase): a T of soul sand or soul soil with a free top row through this spot */
  witherBase(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, b = g.blocks, D: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const base = (p: number[]) => (g.worldgen.blockTags['minecraft:wither_summon_base_blocks'] ?? ['minecraft:soul_sand', 'minecraft:soul_soil']).includes('minecraft:' + b.name(w.getState(p[0], p[1], p[2])));
    const air = (p: number[]) => (g.info.flags[w.getState(p[0], p[1], p[2])] & F.AIR) !== 0;
    const add = (p: number[], d: number[], k: number) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
    for (const up of D) for (const right of D) {
      if (right[0] * up[0] + right[1] * up[1] + right[2] * up[2] !== 0) continue;
      for (const c of [-1, 0, 1]) {
        const top = add([x, y, z], right, -c), mid = add(top, up, -1), foot = add(top, up, -2);
        if ([add(mid, right, -1), mid, add(mid, right, 1), foot].every(base) && [add(foot, right, -1), add(foot, right, 1)].every(air)) return true;
      }
    }
    return false;
  }
  witherSkullPlaced(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, b = g.blocks, D: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const name = (p: number[]) => b.name(w.getState(p[0], p[1], p[2]));
    const skull = (p: number[]) => { const n = name(p); return n === 'wither_skeleton_skull' || n === 'wither_skeleton_wall_skull'; };
    const base = (p: number[]) => (g.worldgen.blockTags['minecraft:wither_summon_base_blocks'] ?? ['minecraft:soul_sand', 'minecraft:soul_soil']).includes('minecraft:' + name(p));
    const air = (p: number[]) => (g.info.flags[w.getState(p[0], p[1], p[2])] & F.AIR) !== 0;
    const add = (p: number[], d: number[], k: number) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
    if (!skull([x, y, z]) || y < w.minY) return false;
    for (const up of D) for (const right of D) {
      if (right[0] * up[0] + right[1] * up[1] + right[2] * up[2] !== 0) continue;
      for (const c of [-1, 0, 1]) {
        const top = add([x, y, z], right, -c), mid = add(top, up, -1), foot = add(top, up, -2);
        const skulls = [add(top, right, -1), top, add(top, right, 1)], blocks = [add(mid, right, -1), mid, add(mid, right, 1), foot], gaps = [add(foot, right, -1), add(foot, right, 1)];
        if (!skulls.every(skull) || !blocks.every(base) || !gaps.every(air)) continue;
        // CarvedPumpkinBlock.clearPatternBlocks: each breaks with its particles
        for (const p of [...skulls, ...blocks]) { const st = w.getState(p[0], p[1], p[2]); g.sim.setBlock(p[0], p[1], p[2], 0, 2); g.sim.event(2001, p[0], p[1], p[2], st); }
        // facing along x (BlockPattern's forwards: the direction across the T) gives a yaw of 0, along z one of 90
        const fwd = [up[1] * right[2] - up[2] * right[1], up[2] * right[0] - up[0] * right[2], up[0] * right[1] - up[1] * right[0]], yaw = fwd[0] !== 0 ? 0 : 90;
        const m = this.spawn('wither', foot[0] + 0.5, foot[1] + 0.55, foot[2] + 0.5, false, yaw) as (Mob & { makeInvulnerable(): void }) | null;
        if (m) { m.yBodyRot = m.yBodyRotO = yaw; m.makeInvulnerable(); }
        this.summoned(m, 50);
        for (const p of [...skulls, ...blocks]) g.sim.updateNeighborsAt(p[0], p[1], p[2], b.stateBlock[0]);
        return true;
      }
    }
    return false;
  }
  /** CarvedPumpkinBlock.spawnGolemInWorld and WitherSkullBlock.checkSpawn: SUMMONED_ENTITY for a player within reach of the new mob's box */
  summoned(m: Mob | null, inflate: number) {
    const p = this.game.player; if (!m) return;
    const b = m.box();
    if (p.x >= b[0] - inflate && p.x <= b[3] + inflate && p.y >= b[1] - inflate && p.y <= b[4] + inflate && p.z >= b[2] - inflate && p.z <= b[5] + inflate) this.game.advancements.entityOnly('summoned_entity', this.game.advancements.mobEnt(m));
  }
  /** the kinds of mob that exist here (what /summon and entity selectors accept) */
  types(): string[] { return Object.keys(this.defs); }
  /** the biome at a block, without its namespace */
  biomeAt(x: number, y: number, z: number): string { return this.game.biomeNameAt(x, y, z).replace('minecraft:', ''); }
  /** climate of the farm animal variants at a position */
  private climate(x: number, y: number, z: number): string {
    const name = this.biomeAt(x, y, z);
    return this.coldBiomes.has(name) ? 'cold' : this.warmBiomes.has(name) ? 'warm' : 'temperate';
  }
  /** `reason`: EntitySpawnReason.STRUCTURE for the mobs of a structure's template (whose saved data comes first) */
  spawn(type: string, x: number, y: number, z: number, baby = false, yRot = Math.random() * 360, group?: Record<string, any>, reason?: SpawnReason, nbt?: any, finalize = true): Mob | null {
    const def = this.defs[type]; if (!def) return null;
    const m = this.make(def); m.setPos(x, y, z); m.setRot(yRot);
    // (the kinds that are no AgeableMob, or that cannot be young like parrots, are always grown)
    if (baby && def.ageable !== false) m.age = def.babyAge ?? -24000;
    if (nbt) {
      // Zombie and Piglin.readAdditionalSaveData: IsBaby; AgeableMob: Age
      if (nbt.IsBaby && def.ageable !== false) m.age = def.babyAge ?? -24000;
      if (typeof nbt.Age === 'number' && def.ageable !== false && !def.fixedAge) m.age = nbt.Age;
      m.readBaseNbt(nbt); m.readNbt(nbt); this.fromNbt?.(m, nbt);
    }
    // Mob.finalizeSpawn (not for a mob whose data said more than what it is: a trial spawner's baby zombie or slime)
    if (finalize) {
      def.equip?.(m, reason);
      def.finalize?.(m, this.biomeAt(Math.floor(x), Math.floor(y), Math.floor(z)), group, reason);
      // PatrollingMonster and Raider finalizeSpawn: leaders with the banner, patrols, who may join raids
      if (m instanceof Raider) m.finalizeRaider(reason);
    }
    if (type !== 'pig' && type !== 'cow' && type !== 'chicken' && type !== 'sheep') { this.list.push(m); return m; }
    if (type === 'sheep') {
      const climate = this.climate(Math.floor(x), Math.floor(y), Math.floor(z));
      // SheepColorSpawnRules: the common colour of the climate, one in 500 of those is pink
      const list = SHEEP_COLORS[climate]; let r = Math.floor(Math.random() * 100), color = list[list.length - 1][0];
      for (const [c, wgt] of list) { r -= wgt; if (r < 0) { color = c; break; } }
      if (color === list[list.length - 1][0] && Math.floor(Math.random() * 500) === 0) color = 'pink';
      m.data.color = color;
    } else if (finalize) {
      // Pig, Cow and Chicken.finalizeSpawn: the variant of the place (VariantUtils.selectVariantToSpawn) and a voice of their kind at random
      const r = (n: number) => Math.floor(Math.random() * n);
      m.data.variant = pickVariant(type + '_variant', placeOf(m, this.biomeAt(Math.floor(x), Math.floor(y), Math.floor(z))), r) ?? m.data.variant ?? 'temperate';
      m.data.sound = randomVariant(type + '_sound_variant', r) ?? 'classic';
    }
    this.list.push(m);
    return m;
  }

  /**
   * SculkShriekerBlockEntity.trySummonWarden (SpawnUtil.trySpawnMob with ON_TOP_OF_COLLIDER): twenty tries at a spot within five
   * blocks across and six up or down from the shrieker, on top of a block with a full top and nothing solid above it; the
   * warden must have no liquid or other creature where it comes up and room to stand. False when none could come
   */
  summonWarden(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, info = g.info, ri = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
    for (let i = 0; i < 20; i++) {
      const sx = x + ri(-5, 5), sz = z + ri(-5, 5);
      // moveToPossibleSpawnPosition: down from six above to the first top fit to come up on
      let sy = y + 6, above = w.getState(sx, sy, sz), found = false;
      for (let k = 6; k >= -6; k--) {
        sy--;
        const cur = w.getState(sx, sy, sz);
        if (info.collision[above] === 0 && this.topFull(cur)) { sy++; found = true; break; }
        above = cur;
      }
      if (!found) continue;
      // EntityType.create (finalizeSpawn makes it come up, with a growl even if it then cannot stay)
      const m = this.spawn('warden', sx + 0.5, sy, sz + 0.5, false, Math.random() * 360, undefined, 'triggered');
      if (!m) continue;
      if (this.wardenFits(m)) return true;
      m.removed = true;
    }
    return false;
  }
  /** Block.isFaceFull of a block's collision shape on top: its boxes cover the whole top of the block */
  private topFullCache = new Map<number, boolean>();
  private topFull(s: number): boolean {
    const info = this.game.info, sh = info.collision[s]; if (sh === 0) return false;
    let full = this.topFullCache.get(sh);
    if (full === undefined) {
      const a = info.shapes[sh], rects: number[][] = [];
      for (let i = 0; i < a.length; i += 6) if (a[i + 4] >= 1 - 1.0e-7) rects.push([a[i], a[i + 2], a[i + 3], a[i + 5]]);
      const cuts = (k: number, l: number) => [...new Set([0, 1, ...rects.flatMap((r) => [r[k], r[l]])])].filter((v) => v >= 0 && v <= 1).sort((p, q) => p - q);
      const xs = cuts(0, 2), zs = cuts(1, 3);
      full = rects.length > 0;
      for (let i = 0; full && i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
        const mx = (xs[i] + xs[i + 1]) / 2, mz = (zs[j] + zs[j + 1]) / 2;
        if (!rects.some((r) => r[0] <= mx && mx <= r[2] && r[1] <= mz && mz <= r[3])) { full = false; break; }
      }
      this.topFullCache.set(sh, full);
    }
    return full;
  }
  /** Mob.checkSpawnObstruction for a warden coming up: no liquid in its box, no living thing in the way, room for its full height */
  private wardenFits(m: Mob): boolean {
    const g = this.game, w = g.world, info = g.info, b = m.box();
    for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) if (info.fluid[w.getState(x, y, z)] & 3) return false;
    const meets = (q: number[]) => b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2];
    for (const o of this.list) if (o !== m && !o.removed && meets(o.box())) return false;
    const p = g.player;
    if (!g.survival.spectator && meets(p.box())) return false;
    return noCollision(w, g.blocks, info, [m.x - m.def.width / 2, m.y, m.z - m.def.width / 2, m.x + m.def.width / 2, m.y + m.def.height, m.z + m.def.width / 2]);
  }

  // ---------------- chunk generation spawns
  /** Heightmap MOTION_BLOCKING_NO_LEAVES: the first free y above the highest block that stops movement and is not leaves */
  /** Entity.startRiding for a mob on a mob (a raider on a ravager): GameEvent.ENTITY_MOUNT where the mount is (not when a save is loaded) */
  ride(rider: Mob, vehicle: Mob, events = true) {
    if (rider.vehicle instanceof Mob) rider.vehicle.riders = rider.vehicle.riders.filter((r) => r !== rider);
    rider.vehicle = vehicle; vehicle.riders.push(rider);
    if (events) this.game.vibes.post('entity_mount', vehicle.x, vehicle.y, vehicle.z, rider);
    this.positionRider(vehicle, rider); rider.ox = rider.x; rider.oy = rider.y; rider.oz = rider.z;
  }
  /** a mob that was just spawned taken back, with whoever rides it */
  private unspawn(m: Mob) {
    const gone = new Set<Mob>(); const add = (q: Mob) => { gone.add(q); for (const r of q.riders) add(r); }; add(m.rootVehicle);
    for (const q of gone) q.removed = true;
    this.list = this.list.filter((q) => !gone.has(q));
  }
  /** Entity.stopRiding for a mob on a mob: it gets off where it is (GameEvent.ENTITY_DISMOUNT where the mount is) */
  dismount(r: Mob) {
    const v = r.vehicle; if (!(v instanceof Mob)) return;
    v.riders = v.riders.filter((q) => q !== r); r.vehicle = null;
    this.game.vibes.post('entity_dismount', v.x, v.y, v.z, r);
  }
  /** Entity.rideTick for the passengers of a mob: each ticks after it, then goes where it sits (positionRider); the dead get off */
  private tickRiders(v: Mob) {
    // (Entity.removeVehicle: a rider that is gone, or whose mount is, gets off with GameEvent.ENTITY_DISMOUNT)
    const off = (r: Mob) => { r.vehicle = null; v.riders = v.riders.filter((q) => q !== r); this.game.vibes.post('entity_dismount', v.x, v.y, v.z, r); };
    for (const r of v.riders.slice()) {
      if (r.removed || v.removed) { off(r); continue; }
      r.vx = r.vy = r.vz = 0; r.tick();
      if (r.removed) { off(r); continue; }
      this.positionRider(v, r);
    }
  }
  /** Entity.positionRider: the vehicle's passenger attachment (turned with it) less the rider's vehicle attachment */
  private positionRider(v: Mob, r: Mob) {
    // EntityType passengerAttachments (scaled for a young one): a ravager's and a chicken's seat is a little behind the middle
    const sc = v.baby ? v.def.babyHeight / v.def.height : 1, seat = (v.def.seat ?? v.def.height) * sc, back = -(v.def.seatBack ?? 0) * sc, a = (-v.yRot * Math.PI) / 180;
    // (a horse's seat moves back and up as it rears)
    if (v instanceof Horse) { const s = v.seat(Math.max(0, v.riders.indexOf(r)), r); r.setPos(v.x + s[0], v.y + s[1] - r.ridingOffset, v.z + s[2]); }
    else r.setPos(v.x + back * Math.sin(a), v.y + seat - r.ridingOffset, v.z + back * Math.cos(a));
    // AbstractSkeleton.rideTick: the body turns with the mount it steers
    if (r.def.bodyFollowsMount && r.controlledVehicle === v) r.yBodyRot = v.yBodyRot;
  }
  /** Level.getHeight with a heightmap (by its name): one above the highest block it counts */
  heightAt(type: string, x: number, z: number): number {
    const w = this.game.world, info = this.game.info, b = this.game.blocks;
    if (type === 'motion_blocking_no_leaves') return this.heightNoLeaves(x, z);
    if (type === 'motion_blocking') return this.heightMotionBlocking(x, z);
    if (type === 'ocean_floor') { for (let y = w.topY(x, z); y >= w.minY; y--) { const s = w.getState(x, y, z); if (this.noLeaves[s] || (s !== 0 && info.isA(b.name(s), 'LeavesBlock'))) return y + 1; } return w.minY; }
    return Math.max(w.topY(x, z) + 1, w.minY);
  }
  /** Heightmap MOTION_BLOCKING_NO_LEAVES for those outside (patrols) */
  heightNoLeavesAt(x: number, z: number): number { return this.heightNoLeaves(x, z); }
  private heightNoLeaves(x: number, z: number): number {
    const w = this.game.world, info = this.game.info;
    for (let y = w.topY(x, z); y >= w.minY; y--) { const s = w.getState(x, y, z); if (this.noLeaves[s] || (info.fluid[s] & 3)) return y + 1; }
    return w.minY;
  }
  /** Heightmap MOTION_BLOCKING: the same, with leaves */
  private heightMotionBlocking(x: number, z: number): number {
    const w = this.game.world, info = this.game.info, b = this.game.blocks;
    for (let y = w.topY(x, z); y >= w.minY; y--) { const s = w.getState(x, y, z); if (this.noLeaves[s] || (info.fluid[s] & 3) || (s !== 0 && info.isA(b.name(s), 'LeavesBlock'))) return y + 1; }
    return w.minY;
  }
  /** NaturalSpawner.isValidEmptySpawnBlock */
  private emptySpawnBlock(s: number): boolean {
    const info = this.game.info;
    if ((info.flags[s] & F.FULL_COLLISION) || (info.flags[s] & F.SIGNAL_SOURCE) || (info.fluid[s] & 3)) return false;
    // the prevent_mob_spawning_inside tag (rails) and EntityType.isBlockDangerous
    const b = this.game.blocks, n = b.name(s);
    if (n.endsWith('rail') || n === 'fire' || n === 'soul_fire' || n === 'magma_block' || n === 'lava_cauldron' || n === 'wither_rose' || n === 'sweet_berry_bush' || n === 'cactus' || n === 'powder_snow') return false;
    return !(n.endsWith('campfire') && b.get(s, 'lit') === 'true');
  }
  /** runs once for every newly generated chunk, with the game's own random sequence for that chunk */
  /** StructureTemplate.placeEntities: the mobs a structure brought (Mob.finalizeSpawn with the STRUCTURE reason) */
  fromStructure(list: { x: number; y: number; z: number; yaw: number; nbt: any; finalize?: boolean }[]) {
    for (const e of list) {
      const type = String(e.nbt?.id ?? '').replace('minecraft:', '');
      if (!this.defs[type]) { this.pendingStructure.push(e); continue; }
      // StructureTemplate.addEntitiesToWorld: the saved data, then Mob.finalizeSpawn with EntitySpawnReason.STRUCTURE (unless
      // the placement settings say not to: an igloo's, a template placed by command)
      const fin = e.finalize !== false;
      const m = this.spawn(type, e.x, e.y, e.z, (e.nbt.Age ?? 0) < 0, e.yaw, undefined, 'structure', e.nbt, fin);
      if (m) {
        if (e.nbt.PersistenceRequired) m.data.persistent = true;
        // the variant a structure gives it (the black cat of a swamp hut)
        if (typeof e.nbt.variant === 'string') m.data.variant = e.nbt.variant.replace('minecraft:', '');
        // Villager.readAdditionalSaveData: the profession and level of the template (the type comes from the biome in finalizeSpawn)
        const vd = e.nbt.VillagerData;
        if (m instanceof Villager && vd) { const p = String(vd.profession ?? 'minecraft:none').replace('minecraft:', ''); m.setProfession(p); m.data.vlevel = vd.level ?? 1; if (!fin && typeof vd.type === 'string') m.data.vtype = vd.type.replace('minecraft:', ''); }
      }
    }
  }
  /**
   * BlockBehaviour.getVisualShape of every state (ClipContext.Block.VISUAL): glass, panes and bars and powder snow are
   * nothing, fences and snow their outline, mud and soul sand a whole block, the rest their collision
   */
  private visual: Uint16Array | null = null;
  visualShapes(): Uint16Array {
    if (this.visual) return this.visual;
    const g = this.game, info = g.info, b = g.blocks, a = new Uint16Array(info.count), full = info.outline[b.id('stone')];
    for (let s = 0; s < info.count; s++) {
      const n = b.name(s), is = (c: string) => info.isA(n, c);
      a[s] = is('TransparentBlock') || is('IronBarsBlock') || is('PowderSnowBlock') ? 0 : is('FenceBlock') || is('SnowLayerBlock') ? info.outline[s] : is('MudBlock') || is('SoulSandBlock') ? full : info.collision[s];
    }
    return (this.visual = a);
  }
  /** entities of kinds that do not exist yet (kept for whoever wants them) */
  pendingStructure: { x: number; y: number; z: number; yaw: number; nbt: any }[] = [];
  /** applies saved entity data that a kind understands (villager data, variants) */
  fromNbt: ((m: Mob, nbt: any) => void) | null = null;
  spawnForChunk(cx: number, cz: number, seed: bigint) {
    const g = this.game, w = g.world, info = g.info, xo = cx << 4, zo = cz << 4;
    // (NoiseBasedChunkGenerator.spawnOriginalMobs: the attributes at the chunk's corner, at the top of the world)
    const biome = g.biomeNameAt(xo, w.buildTop - 1, zo), def = g.worldgen.biomes[biome]?.attributes ?? {};
    const spawns: any[] = def['minecraft:gameplay/natural_mob_spawns']?.argument?.spawns_by_category?.creature ?? [];
    if (!spawns.length) return;
    const prob = def['minecraft:gameplay/creature_world_gen_spawn_probability']?.argument ?? def['minecraft:gameplay/creature_world_gen_spawn_probability'] ?? 0.1;
    const probability = typeof prob === 'number' ? prob : 0.1;
    const random = new WorldgenRandom(new LegacyRandom(0n)); random.setDecorationSeed(seed, xo, zo);
    let total = 0; for (const s of spawns) total += s.weight ?? 1;
    while (random.nextFloat() < probability) {
      let pick = spawns[0], r = random.nextIntB(total);
      for (const s of spawns) { r -= s.weight ?? 1; if (r < 0) { pick = s; break; } }
      const cnt = pick.count, count = typeof cnt === 'number' ? cnt : cnt.min_inclusive + random.nextIntB(cnt.max_inclusive - cnt.min_inclusive + 1);
      const type = String(pick.type).replace('minecraft:', ''), md = this.defs[type], width = md?.width ?? 0.9, height = md?.height ?? 1.3;
      let x = xo + random.nextIntB(16), z = zo + random.nextIntB(16), members = 0; const startX = x, startZ = z, group: Record<string, any> = {};
      for (let i = 0; i < count; i++) {
        let success = false;
        for (let attempts = 0; !success && attempts < 4; attempts++) {
          // getTopNonCollidingPos (on top of the trees for the kinds that use MOTION_BLOCKING); under a ceiling, the first
          // block under the first gap below the roof
          let y = md?.heightmap ? this.heightMotionBlocking(x, z) : this.heightNoLeaves(x, z);
          if (g.dimType()?.has_ceiling) {
            do y--; while (y > w.minY && !(info.flags[w.getState(x, y, z)] & F.AIR));
            do y--; while ((info.flags[w.getState(x, y, z)] & F.AIR) && y > w.minY);
          }
          let ok: boolean;
          // SpawnPlacementTypes.IN_LAVA (striders), else ON_GROUND with its adjustSpawnPosition (both inside the world border)
          if (!g.border.within(x, z)) ok = false;
          else if (md?.placement === 'lava') ok = (info.fluid[w.getState(x, y, z)] & 3) === 2;
          else {
            if (info.flags[w.getState(x, y - 1, z)] & F.PATH_LAND) y--;
            const below = w.getState(x, y - 1, z);
            ok = this.validSpawnOn(md, below) && this.emptySpawnBlock(w.getState(x, y, z)) && this.emptySpawnBlock(w.getState(x, y + 1, z));
          }
          if (ok) {
            const fx = Math.min(Math.max(x, xo + width), xo + 16 - width), fz = Math.min(Math.max(z, zo + width), zo + 16 - width), hw = width / 2;
            const box = [fx - hw, y, fz - hw, fx + hw, y + height, fz + hw];
            // the spawn rules of the kind, else Animal.checkAnimalSpawnRules: grass below (the light is fine on the surface of a fresh chunk)
            if (noCollision(w, g.blocks, info, box) && (md?.spawnRule ? this.spawnRuleOk(md, Math.floor(fx), y, Math.floor(fz)) : this.spawnable[w.getState(Math.floor(fx), y - 1, Math.floor(fz))])) {
              const yRot = random.nextFloat() * 360;
              // AgeableMob.finalizeSpawn: later members of a group are babies one time in twenty
              if (md) this.spawn(type, fx, y, fz, members > 0 && Math.random() <= (md.babyChance ?? 0.05), yRot, group);
              members++; success = true;
            }
          }
          x += random.nextIntB(5) - random.nextIntB(5);
          for (z += random.nextIntB(5) - random.nextIntB(5); x < xo || x >= xo + 16 || z < zo || z >= zo + 16; z = startZ + random.nextIntB(5) - random.nextIntB(5)) x = startX + random.nextIntB(5) - random.nextIntB(5);
        }
      }
    }
  }

  /** LivingEntity.pushEntities for the player: squeezed among more mobs than the game rule max_entity_cramming allows */
  private playerCramming() {
    const g = this.game, sv = g.survival, max = g.rules.maxEntityCramming;
    if (max <= 0 || sv.dead || sv.spectator) return;
    const b = g.player.box(); let all = 0, free = 0;
    for (const m of this.list) {
      if (m.removed || !m.alive || !m.pushable() || !this.pushOk(this.player, m)) continue;
      const q = m.box(); if (!(b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2])) continue;
      all++; if (!m.vehicle) free++;
    }
    if (all > max - 1 && Math.floor(Math.random() * 4) === 0 && free > max - 1) sv.hurt('cramming', 6);
  }

  // ---------------- tick
  /**
   * Entity.handlePortal for a mob: Entity.canUsePortal (not a passenger, alive), LivingEntity's (not asleep), and never the
   * ender dragon, the wither or a creaking its heart holds; the player's mount stays with the player. It takes its riders
   * along (teleportCrossDimension) and lets go of its leash (removeAfterChangingDimensions). True when it left.
   */
  private portalTick(m: Mob): boolean {
    const g = this.game, t = m.def.type;
    const canUse = !m.vehicle && m.alive && t !== 'ender_dragon' && t !== 'wither' && !(m as { heartBound?: boolean }).heartBound && !(m as { sleeping?: boolean }).sleeping && g.player.vehicle !== m && !g.boats?.carries(m);
    const box = m.box();
    // (the player's mount takes the player along through a nether or end portal)
    if (g.player.vehicle === m) {
      const ok = !m.vehicle && m.alive && t !== 'ender_dragon' && t !== 'wither';
      return ok && g.portals.vehicleTrip({ x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, yaw: m.yRot, width: m.width, height: m.height, box, place: (x, y, z) => m.setPos(x, y, z) }, 'mob',
        () => { delete m.data.leash; m.leash = null; return this.saveOne(m); },
        () => { g.mounts.dismount(); const gone = (q: Mob) => { q.removed = true; q.changedDim = true; for (const r of q.riders) gone(r); }; gone(m); });
    }
    return g.portals.entityTick({ x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, yaw: m.yRot, width: m.width, height: m.height, box, place: (x, y, z) => m.setPos(x, y, z) },
      typeof m.data.portalCooldown === 'number' ? m.data.portalCooldown : 0, (n) => { if (n > 0) m.data.portalCooldown = n; else delete m.data.portalCooldown; }, canUse, 'mob',
      () => { delete m.data.leash; m.leash = null; return this.saveOne(m); },
      () => { const gone = (q: Mob) => { q.removed = true; q.changedDim = true; for (const r of q.riders) gone(r); }; gone(m); });
  }
  /** AbstractBedBlock.kickVillagerOutOfBed: a villager asleep in the bed at a spot wakes up; false when there is none */
  wakeVillagerIn(x: number, y: number, z: number): boolean {
    for (const m of this.list) if (m instanceof Villager && m.alive && m.sleeping) { const p = m.data.bed as number[]; if (p[0] === x && p[1] === y && p[2] === z) { m.stopSleeping(); return true; } }
    return false;
  }
  /** `frozen`: the world does not run this tick (TickRateManager.isEntityFrozen: only what the player rides goes on) */
  tick(frozen = false) {
    const g = this.game, p = g.player, sv = g.survival, pl = this.player;
    this.syncPlayer();
    this.shoulderTick();
    if (!frozen) this.playerCramming();
    this.tickRest(frozen, g, p, sv, pl);
  }
  /** the player as the mobs see it, brought up to date (where it is and looks, what it holds and wears, its keys) */
  syncPlayer() {
    const g = this.game, p = g.player, sv = g.survival, pl = this.player;
    pl.x = p.x; pl.y = p.y; pl.z = p.z; pl.eyeY = p.y + p.eyeHeight; pl.yaw = p.yaw; pl.pitch = p.pitch; pl.alive = !sv.dead; pl.creative = sv.invulnerable; pl.spectator = sv.spectator; pl.adventure = sv.mode === 'adventure'; pl.sprinting = p.sprinting; pl.passenger = !!p.vehicle;
    pl.lastHurtBy = sv.lastHurtBy && (sv.lastHurtBy as Mob).alive ? (sv.lastHurtBy as Mob) : null; pl.lastHurtByStamp = sv.lastHurtByStamp;
    pl.lastHurt = sv.lastHurtMob && (sv.lastHurtMob as Mob).alive ? (sv.lastHurtMob as Mob) : null; pl.lastHurtStamp = sv.lastHurtMobStamp;
    pl.held = sv.inv.held?.id ?? null; pl.offhand = sv.inv.items[40]?.id ?? null; pl.head = sv.inv.items[39]?.id ?? null; for (let i = 0; i < 4; i++) pl.armor[i] = sv.inv.items[36 + i]?.id ?? null; pl.motion[0] = p.x - p.ox; pl.motion[1] = p.y - p.oy; pl.motion[2] = p.z - p.oz; pl.sneaking = p.crouching; pl.invisible = sv.effects.has('invisibility'); pl.height = p.height; pl.width = p.width; pl.moveX = p.xxa; pl.moveZ = p.zza; pl.jumping = !!p.keys?.jump; pl.vehicle = p.vehicle; pl.sleeping = g.sleep.sleeping; pl.sleepTimer = g.sleep.counter; pl.flying = p.flying; pl.inWater = p.inWater;
  }
  private tickRest(frozen: boolean, g: Game, p: Game['player'], sv: Game['survival'], pl: Mobs['player']) {
    // the custom spawners of the overworld (WanderingTraderSpawner, PhantomSpawner, CatSpawner, VillageSiege) run only there,
    // and only with mobs spawning (ServerChunkCache.tickChunks)
    if (g.dim === 'minecraft:overworld' && !frozen && g.rules.spawnMobs) traderSpawnTick(this.traderData, () => this.spawnTrader(), g.rules.spawnWanderingTraders !== false && !sv.dead);
    // (a sleeping player's box is 0.2 by 0.2: LivingEntity.SLEEPING_DIMENSIONS, so a cat can lie on the bed with it)
    const range = g.simulationDistance * 16, pb = g.sleep.sleeping ? [p.x - 0.1, p.y, p.z - 0.1, p.x + 0.1, p.y + 0.2, p.z + 0.1] : p.box();
    let removed = false;
    for (const m of this.list) {
      if (m.removed) { removed = true; continue; }
      if (frozen && p.vehicle !== m) continue;
      // Mob.checkDespawn also catches the monsters that were left behind in chunks that no longer tick
      if (m.despawns() && m.distSq(p.x, p.y, p.z) > m.despawnDistance() ** 2) { m.removed = true; removed = true; continue; }
      // (beyond the simulation distance only where a ticket keeps the chunks: the dragon over the middle of the End)
      if ((Math.abs(m.x - p.x) > range || Math.abs(m.z - p.z) > range) && !g.world.ticketed(Math.floor(m.x) >> 4, Math.floor(m.z) >> 4)) { m.silence(); continue; }
      // a passenger is ticked by its vehicle (ServerLevel.tickPassenger)
      if (m.vehicle instanceof Mob && !m.vehicle.removed) continue;
      if (m.vehicle instanceof Mob) m.vehicle = null;
      if (m.leash || m.data.leash !== undefined) this.leashTick(m);
      m.tick();
      if (m.riders.length) this.tickRiders(m);
      // Entity.positionRider: the player on it goes along
      if (p.vehicle === m && !m.removed) g.mounts.positionRider(m as Horse | SteerableMob | HappyGhast);
      // Entity.applyEffectsFromBlocks: the blocks a mob stands in hear about it (pressure plates)
      if (!m.removed) {
        g.touchBox(m.box(), m, m.onGround);
        // Entity.handlePortal: through a portal into another dimension (or a gateway's exit)
        if (this.portalTick(m)) { removed = true; continue; }
        // (and TurtleEggBlock.stepOn: a mob may crack a turtle egg it stands on)
        if (m.onGround) {
          const fx = Math.floor(m.x), fy = Math.floor(m.y - 0.2), fz = Math.floor(m.z);
          g.sim.redstone.touchOre(fx, fy, fz); g.turtleEggs.tread(fx, fy, fz, m, 100); g.sculk.stepOn(fx, fy, fz, m, m.x, m.y, m.z);
          // MagmaBlock.stepOn: the floor burns what walks on it (a mob never steps carefully)
          if (g.blocks.name(g.world.getState(fx, fy, fz)) === 'magma_block') m.hurt('hot_floor', 1);
          // BrittleIceBlock.stepOn (26.4): a mob cracks brittle ice when mobs may grief, unless it is of the cold's own kinds
          if (g.rules.mobGriefing !== false && !m.def.tags?.has('does_not_break_brittle_ice')) g.sim.brittleStep(fx, fy, fz);
        } else if (m instanceof Shulker && m.face === 0 && g.rules.mobGriefing !== false && !m.def.tags?.has('does_not_break_brittle_ice')) {
          // (Shulker.tick, 26.4: one that clings to the floor steps on brittle ice under it all the time)
          const fx = Math.floor(m.x), fy = Math.floor(m.y) - 1, fz = Math.floor(m.z);
          if (g.blocks.name(g.world.getState(fx, fy, fz)) === 'brittle_ice') g.sim.brittleStep(fx, fy, fz);
        }
      }
      // Entity.push between the player and a mob it touches
      // (the player and the mob it rides do not push each other, a ridden mob is not pushed, a riding player is not)
      if (m.alive && !sv.dead && p.vehicle !== m && !m.noPhysics && this.pushOk(this.player, m)) {
        const b = m.box();
        if (pb[0] < b[3] && pb[3] > b[0] && pb[1] < b[4] && pb[4] > b[1] && pb[2] < b[5] && pb[5] > b[2]) {
          let xa = m.x - p.x, za = m.z - p.z, dd = Math.max(Math.abs(xa), Math.abs(za));
          if (dd >= 0.01) { dd = Math.sqrt(dd); xa /= dd; za /= dd; const pow = Math.min(1 / dd, 1); xa *= pow * 0.05; za *= pow * 0.05; if (!m.isVehicle && m.pushable()) { m.vx += xa; m.vz += za; } if (!p.vehicle) { p.vx -= xa; p.vz -= za; } }
        }
      }
    }
    if (removed) {
      for (const m of this.list) if (m.removed) {
        g.projectiles.forget(m); m.silence();
        // ServerLevel.EntityCallbacks.onDestroyed: Scoreboard.entityRemoved (not for one gone to another dimension)
        const id = mobUuidIfAny(m); if (id && !m.changedDim) g.scoreboard.entityRemoved(id);
      }
      this.list = this.list.filter((m) => !m.removed);
    }
    if (frozen) return;
    this.knotTick();
    // EvokerFangs.tick: the bite, then gone
    if (this.fangs.length) { for (const fa of this.fangs) fa.tick((x, y, z) => g.sounds.play('entity.evoker_fangs.attack', 1, Math.random() * 0.2 + 0.85, [x, y, z])); this.fangs = this.fangs.filter((fa) => !fa.dead); }
    if (this.emitters.length) {
      for (const e of this.emitters) {
        const m = e.mob;
        for (let i = 0; i < 16; i++) {
          const xa = Math.random() * 2 - 1, ya = Math.random() * 2 - 1, za = Math.random() * 2 - 1;
          if (xa * xa + ya * ya + za * za > 1) continue;
          this.world.particle(e.kind, m.x + (m.width * xa) / 4, m.y + m.height * (0.5 + ya / 4), m.z + (m.width * za) / 4, xa, ya + 0.2, za);
        }
        e.life++;
      }
      this.emitters = this.emitters.filter((e) => e.life < 3);
    }
    this.tickInhabited();
    this.naturalSpawn();
    this.phantomSpawner();
    if (g.dim === 'minecraft:overworld' && g.rules.spawnMobs) { this.catSpawner(); this.villageSiege(); }
  }
  /**
   * CatSpawner: once a minute, 8 to 32 blocks off the player on each side, where a cat may stand: in a village with more than
   * four claimed beds within 48 blocks and fewer than five cats about, a cat; in a swamp hut with none, a cat that stays. (In
   * this version the cat is made ready before it is put in place: its coat is chosen as if at the world's origin, so the hut
   * does not make it black.)
   */
  private catTick = 0;
  private catSpawner() {
    const g = this.game, sv = g.survival, p = g.player;
    if (--this.catTick > 0) return;
    this.catTick = 1200;
    if (sv.dead) return;
    const r = Math.random, sx = (8 + Math.floor(r() * 24)) * (r() < 0.5 ? -1 : 1), sz = (8 + Math.floor(r() * 24)) * (r() < 0.5 ? -1 : 1);
    const x = Math.floor(p.x) + sx, y = Math.floor(p.y), z = Math.floor(p.z) + sz, w = g.world;
    if (!w.isLoaded(x - 10, z - 10) || !w.isLoaded(x + 10, z + 10) || !w.isLoaded(x - 10, z + 10) || !w.isLoaded(x + 10, z - 10)) return;
    if (!this.placementOk(this.defs.cat, x, y, z)) return;
    const cats = (dx: number, dy: number, dz: number) => this.list.filter((m) => m.def.type === 'cat' && m.alive && !m.removed && m.x + m.width / 2 > x - dx && m.x - m.width / 2 < x + 1 + dx && m.y + m.height > y - dy && m.y < y + 1 + dy && m.z + m.width / 2 > z - dz && m.z - m.width / 2 < z + 1 + dz).length;
    let persistent: boolean;
    if (g.raids.sectionsToVillage(x, y, z, 2) <= 2) {
      // spawnInVillage: PoiManager.getCountInRange(HOME, 48, IS_OCCUPIED)
      if (g.pois.near((t) => t === 'home', x, y, z, 48, (q) => q.owners.length > 0).length <= 4 || cats(48, 8, 48) >= 5) return;
      persistent = false;
    } else if (this.world.inStructure?.(x, y, z, 'cats_spawn_in')) {
      if (cats(16, 8, 16) > 0) return;
      persistent = true;
    } else return;
    const m = this.spawn('cat', x + 0.5, y, z + 0.5, false, 0, undefined, 'natural');
    if (!m) return;
    const v = pickVariant('cat_variant', placeOf({ x: 0, y: 0, z: 0, world: this.world }, this.biomeAt(0, 0, 0)), (n) => m.rnd.int(n));
    if (v) m.data.variant = v;
    if (persistent) m.data.persistent = true;
  }
  /**
   * VillageSiege: at midnight (the time marker roll_village_siege) one night in ten turns into a siege. While it is dark, the
   * first time the player stands in a village (not in a biome without zombie sieges) a spot 32 blocks off is looked for (ten
   * tries); from there twenty zombies come, one every three ticks, each at the surface of a dark spot in the village within
   * eight blocks of it where a zombie may spawn. Daylight ends it.
   */
  private siege = { state: 'done' as 'tonight' | 'done', setUp: false, toSpawn: 0, next: 0, x: 0, y: 0, z: 0 };
  private villageSiege() {
    const g = this.game, s = this.siege, enemies = g.rules.spawnMonsters && g.difficulty !== 0;
    if (this.world.brightOutside() || !enemies) { s.state = 'done'; s.setUp = false; return; }
    if (((g.dayTime % 24000) + 24000) % 24000 === 18000) s.state = Math.floor(Math.random() * 10) === 0 ? 'tonight' : 'done';
    if (s.state === 'done') return;
    if (!s.setUp) { if (!this.setUpSiege()) return; s.setUp = true; }
    if (s.next > 0) { s.next--; return; }
    s.next = 2;
    if (s.toSpawn > 0) {
      const at = this.siegeSpot(s.x, s.y, s.z);
      if (at) this.spawn('zombie', at[0] + 0.5, at[1], at[2] + 0.5, false, Math.random() * 360, undefined, 'event');
      s.toSpawn--;
    } else s.state = 'done';
  }
  private setUpSiege(): boolean {
    const g = this.game, sv = g.survival, p = g.player, s = this.siege;
    if (sv.spectator || sv.dead) return false;
    const cx = Math.floor(p.x), cy = Math.floor(p.y), cz = Math.floor(p.z);
    if (!g.raids.isVillage(cx, cy, cz) || g.worldgen.biomeTags?.['minecraft:without_zombie_sieges']?.includes('minecraft:' + this.biomeAt(cx, cy, cz))) return false;
    for (let i = 0; i < 10; i++) {
      const a = Math.fround(Math.random() * Math.PI * 2);
      s.x = cx + Math.floor(Math.cos(a) * 32); s.y = cy; s.z = cz + Math.floor(Math.sin(a) * 32);
      if (this.siegeSpot(s.x, s.y, s.z)) { s.next = 0; s.toSpawn = 20; break; }
    }
    return true;
  }
  /** VillageSiege.findRandomSpawnPos: ten tries within eight blocks, at the surface, in the village, where a zombie may spawn */
  private siegeSpot(x: number, _y: number, z: number): number[] | null {
    const g = this.game, w = g.world, md = this.defs.zombie;
    for (let i = 0; i < 10; i++) {
      const tx = x + Math.floor(Math.random() * 16) - 8, tz = z + Math.floor(Math.random() * 16) - 8;
      if (!w.isLoaded(tx, tz)) continue;
      const ty = w.topY(tx, tz) + 1;
      if (g.raids.isVillage(tx, ty, tz) && md && this.spawnRuleOk(md, tx, ty, tz)) return [tx, ty, tz];
    }
    return null;
  }
  /** PhantomSpawner: at night, over a player out under the sky who has not slept for three days, a few phantoms high up */
  private phantomTick = 0;
  private phantomSpawner() {
    const g = this.game, sv = g.survival, p = g.player;
    if (g.dim !== 'minecraft:overworld' || !g.rules.spawnMonsters || !g.rules.spawnPhantoms || !g.rules.spawnMobs) return;
    if (--this.phantomTick > 0) return;
    this.phantomTick += (60 + Math.floor(Math.random() * 60)) * 20;
    if (g.skyDarken() < 5 || sv.dead || sv.spectator) return;
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
    if (by < 63 || !this.world.canSeeSky(bx, by, bz)) return;
    // DifficultyInstance.isHarderThan(random * 3) where the player is
    if (!(this.world.difficulty(p.x, p.z) > Math.random() * 3)) return;
    const value = Math.max(sv.timeSinceRest, 1);
    if (Math.floor(Math.random() * value) < 72000) return;
    const sx = bx - 10 + Math.floor(Math.random() * 21), sy = by + 20 + Math.floor(Math.random() * 15), sz = bz - 10 + Math.floor(Math.random() * 21);
    if (!this.emptySpawnBlock(g.world.getState(sx, sy, sz))) return;
    // one, and up to one more for every step of difficulty
    const n = 1 + Math.floor(Math.random() * (g.difficulty + 1));
    for (let i = 0; i < n; i++) this.spawn('phantom', sx + 0.5, sy, sz + 0.5, false, 0);
  }

  // ---------------- natural spawning (ServerChunkCache.tickChunks and NaturalSpawner.spawnForChunk, every tick)
  /** MobCategory.getMaxInstancesPerChunk: one player's share of the world (17 x 17 chunks) holds this many */
  private static CAPS: Record<string, number> = { monster: 70, creature: 10, ambient: 15, axolotls: 5, underground_water_creature: 5, water_creature: 5, water_ambient: 20 };
  private counts: Record<string, number> = {};
  /**
   * ServerChunkCache.tickSpawningChunk: LevelChunk.incrementInhabitedTime for the chunks within 128 blocks of the player
   * (their regional difficulty rises with it); kept with the chunk, saved now and then
   */
  private tickInhabited() {
    const g = this.game, w = g.world, p = g.player; if (g.survival.spectator) return;
    const pcx = Math.floor(p.x / 16), pcz = Math.floor(p.z / 16);
    for (let dz = -8; dz <= 8; dz++) for (let dx = -8; dx <= 8; dx++) {
      const cx = pcx + dx, cz = pcz + dz, ex = cx * 16 + 8 - p.x, ez = cz * 16 + 8 - p.z;
      if (ex * ex + ez * ez >= 16384) continue;
      const c = w.get(cx, cz); if (!c || !c.live) continue;
      if (++c.inhabited % 6000 === 0) c.unsaved = true;
    }
  }
  /**
   * ServerChunkCache.getLastSpawnState for the debug screen: the chunks mobs spawn in around the player (17 by 17) and the
   * mobs of each category that count against its cap
   */
  spawnState(): { chunks: number; counts: Record<string, number> } {
    const w = this.game.world, counts: Record<string, number> = {};
    for (const m of this.list) if (m.alive && !m.data.persistent && !m.customPersistence() && !m.vehicle && !m.leash && w.isLoaded(Math.floor(m.x), Math.floor(m.z))) counts[m.category] = (counts[m.category] ?? 0) + 1;
    return { chunks: 17 * 17, counts };
  }
  private naturalSpawn() {
    const g = this.game, w = g.world, p = g.player, pcx = Math.floor(p.x / 16), pcz = Math.floor(p.z / 16), counts = this.counts;
    // game rule spawn_mobs; a spectator does not count as a player mobs spawn around
    if (g.survival.dead || !g.rules.spawnMobs || g.survival.spectator) return;
    // NaturalSpawner.createState: every mob in a loaded chunk counts against the cap of its category
    for (const k in Mobs.CAPS) counts[k] = 0;
    // (not the persistent ones, nor riders and mobs on a lead: Mob.requiresCustomPersistence)
    for (const m of this.list) if (m.alive && !m.data.persistent && !m.customPersistence() && !m.vehicle && !m.leash && w.isLoaded(Math.floor(m.x), Math.floor(m.z))) counts[m.category]++;
    // the persistent categories (animals) only get a turn every 400 ticks
    const cats: string[] = [];
    for (const k in Mobs.CAPS) {
      if (counts[k] >= Mobs.CAPS[k] || (k === 'monster' && !g.rules.spawnMonsters) || (k === 'creature' && g.gameTime % 400 !== 0)) continue;
      cats.push(k);
    }
    if (!cats.length) return;
    // ChunkMap.collectSpawningChunks: ticking chunks within 8 chunks whose centre is less than 128 blocks from the player, in random order
    const chunks: number[] = [];
    for (let dz = -8; dz <= 8; dz++) for (let dx = -8; dx <= 8; dx++) {
      const cx = pcx + dx, cz = pcz + dz, ex = cx * 16 + 8 - p.x, ez = cz * 16 + 8 - p.z;
      if (ex * ex + ez * ez >= 16384) continue;
      const c = w.get(cx, cz); if (c && c.live && c.light) chunks.push(cx, cz);
    }
    for (let i = chunks.length / 2 - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)), tx = chunks[i * 2], tz = chunks[i * 2 + 1];
      chunks[i * 2] = chunks[j * 2]; chunks[i * 2 + 1] = chunks[j * 2 + 1]; chunks[j * 2] = tx; chunks[j * 2 + 1] = tz;
    }
    // the cap is checked again for every chunk (LocalMobCapCalculator), so one tick never overshoots it
    // (ServerLevel.canSpawnEntitiesInChunk: only chunks wholly inside the world border)
    for (let i = 0; i < chunks.length; i += 2) if (g.border.withinChunk(chunks[i], chunks[i + 1])) for (const cat of cats) if (counts[cat] < Mobs.CAPS[cat]) this.spawnCategoryForChunk(cat, chunks[i], chunks[i + 1]);
  }
  private spawnCategoryForChunk(cat: string, cx: number, cz: number) {
    const g = this.game, w = g.world, info = g.info, p = g.player, ri = (n: number) => Math.floor(Math.random() * n);
    // getRandomPosWithin: anywhere between the bottom of the world and just above the surface
    const sx = (cx << 4) + ri(16), sz = (cz << 4) + ri(16), top = w.topY(sx, sz) + 1, sy = w.minY + ri(top - w.minY + 1);
    if (sy < w.minY + 1 || (info.flags[w.getState(sx, sy, sz)] & F.CONDUCTOR)) return;
    let cluster = 0;
    for (let group = 0; group < 3; group++) {
      let x = sx, z = sz, pick: any = null, md: MobDef | undefined, max = Math.ceil(Math.random() * 4), members = 0, babies = false;
      // the SpawnGroupData of this group (the leader of a school of fish, the look of tropical fish)
      const group: Record<string, any> = {};
      for (let ll = 0; ll < max; ll++) {
        x += ri(6) - ri(6); z += ri(6) - ri(6);
        const xx = x + 0.5, zz = z + 0.5, dist = (xx - p.x) ** 2 + (sy - p.y) ** 2 + (zz - p.z) ** 2;
        // isRightDistanceToPlayerAndSpawnPoint: not within 24 blocks of the player or of the world spawn
        if (dist <= 576 || !w.isLoaded(x, z)) continue;
        const ws = g.worldSpawn; if (ws && (xx - ws[0] - 0.5) ** 2 + (sy - ws[1] - 0.5) ** 2 + (zz - ws[2] - 0.5) ** 2 < 576) continue;
        const biome = g.biomeNameAt(x, sy, z), list = this.mobsAt(cat, x, sy, z, biome);
        if (!pick) {
          let total = 0; for (const e of list) total += e.weight ?? 1;
          if (total <= 0) break;
          let r = ri(total); pick = list[0]; for (const e of list) { r -= e.weight ?? 1; if (r < 0) { pick = e; break; } }
          const cnt = pick.count; max = typeof cnt === 'number' ? cnt : cnt.min_inclusive + ri(cnt.max_inclusive - cnt.min_inclusive + 1);
          md = this.defs[String(pick.type).replace('minecraft:', '')];
          // Zombie.ZombieGroupData: one group in twenty is made of babies
          babies = !!md && zombieKind(md) && Math.random() < 0.05;
        }
        // a kind of mob that does not exist here yet: nothing of this group can appear
        if (!md) break;
        // canSpawnMobAt: the biome under this member must list the same entry
        if (dist > 128 * 128 || !list.some((e) => e.type === pick.type && e.weight === pick.weight)) continue;
        // SpawnPlacements: the placement type of the kind, then its spawn rules
        if (!this.placementOk(md, x, sy, z) || !this.spawnRuleOk(md, x, sy, z)) continue;
        const hw = md.width / 2, box = [xx - hw, sy, zz - hw, xx + hw, sy + md.height, zz + hw];
        if (!noCollision(w, g.blocks, info, box)) continue;
        // Mob.checkSpawnObstruction: no liquid (water mobs and drowned may be in it) and nobody in the way
        if (this.obstructed(md, box)) continue;
        const m = this.spawn(md.type, xx, sy, zz, zombieKind(md) ? babies : !md.monster && md.ageable !== false && members > 0 && Math.random() <= (md.babyChance ?? 0.05), undefined, group, 'natural');
        // PathfinderMob.checkSpawnRules: the spot must suit it (dark for monsters); what it brought along goes with it
        if (m && m.walkTargetValue(x, sy, z) < 0) { this.unspawn(m); continue; }
        cluster++; members++; this.counts[cat]++;
        // Mob.getMaxSpawnClusterSize, Mob.isMaxGroupSizeReached
        if (cluster >= (md.maxCluster ?? 4)) return;
        if (m && md.groupReached?.(m, members)) break;
      }
    }
  }

  /**
   * NaturalSpawner.mobsAt: on nether bricks inside a fortress its monsters; inside a structure that has spawns of its own for
   * the category (where its pieces are, or anywhere in its box) those (ChunkGenerator.getMobsAt); else the biome's
   */
  private mobsAt(cat: string, x: number, y: number, z: number, biome: string): any[] {
    const g = this.game, w = g.world, refs = w.structureRefs(x >> 4, z >> 4) ?? [];
    const inside = (b: number[]) => x >= b[0] && x <= b[3] && y >= b[1] && y <= b[4] && z >= b[2] && z <= b[5];
    if (cat === 'monster' && g.blocks.name(w.getState(x, y - 1, z)) === 'nether_bricks') {
      const fort = refs.find((r) => r.id === 'minecraft:fortress' && inside(r.box));
      if (fort?.so?.monster) return fort.so.monster.spawns;
    }
    for (const r of refs) {
      const o = r.so?.[cat]; if (!o) continue;
      if (o.bounding_box === 'piece' ? r.pieces.some(inside) : inside(r.box)) return o.spawns;
    }
    return g.worldgen.biomes[biome]?.attributes?.['minecraft:gameplay/natural_mob_spawns']?.argument?.spawns_by_category?.[cat] ?? [];
  }
  /** Mob.checkSpawnObstruction: liquid in the box (but for water mobs), or a living thing in the way (Level.isUnobstructed) */
  obstructed(md: MobDef, box: number[]): boolean {
    const w = this.game.world, info = this.game.info;
    if (md.placement !== 'water' && md.placement !== 'lava') for (let bx = Math.floor(box[0]); bx <= Math.floor(box[3]); bx++) for (let by = Math.floor(box[1]); by <= Math.floor(box[4]); by++) for (let bz = Math.floor(box[2]); bz <= Math.floor(box[5]); bz++) if (info.fluid[w.getState(bx, by, bz)] & 3) return true;
    for (const o of this.list) { if (!o.alive) continue; const ob = o.box(); if (box[0] < ob[3] && box[3] > ob[0] && box[1] < ob[4] && box[4] > ob[1] && box[2] < ob[5] && box[5] > ob[2]) return true; }
    return false;
  }
  /**
   * SpawnPlacements.checkSpawnRules with EntitySpawnReason.SPAWNER: monsters only need the dark (Mob.checkMobSpawnRules lets a
   * spawner put them on any block, and the sky does not matter); silverfish and blazes take any light (a silverfish not
   * with a player within five blocks); the other kinds keep their own rules
   */
  spawnerRuleOk(md: MobDef, x: number, y: number, z: number): boolean {
    if (!md.monster || !this.canSpawnType(md.type)) return this.spawnRuleOk(md, x, y, z);
    if (md.type === 'silverfish') { const p = this.game.player; return this.game.survival.dead || (p.x - x - 0.5) ** 2 + (p.y - y - 0.5) ** 2 + (p.z - z - 0.5) ** 2 > 25; }
    if (md.type === 'blaze' || md.type === 'slime' || md.type === 'magma_cube' || md.type === 'endermite') return true;
    return this.darkEnough(x, y, z);
  }
  /**
   * Zombie.hurtServer on Hard: fifty tries at a spot seven to forty blocks off along each axis where one of its kind could
   * spawn (in the dark), not within seven blocks of the player and with nothing in the way; the one that turns up goes after
   * the target, and the chances of both to call again drop
   */
  reinforce(m: Mob, target: Target) {
    const md = m.def, g = this.game, p = g.player, R = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
    const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
    for (let i = 0; i < 50; i++) {
      const x = bx + R(7, 40) * R(-1, 1), y = by + R(7, 40) * R(-1, 1), z = bz + R(7, 40) * R(-1, 1);
      if (!this.placementOk(md, x, y, z) || !this.spawnRuleOk(md, x, y, z)) continue;
      if (!g.survival.dead && !g.survival.spectator && (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < 49) continue;
      const hw = md.width / 2, box = [x - hw, y, z - hw, x + hw, y + md.height, z + hw];
      if (this.obstructed(md, box) || !noCollision(g.world, g.blocks, g.info, box)) continue;
      // (a ZombieGroupData of its own: young one time in twenty)
      const r = this.spawn(md.type, x, y, z, Math.random() < 0.05, undefined, undefined, 'reinforcement'); if (!r) return;
      r.target = target;
      m.data.reinfCharge = (m.data.reinfCharge ?? 0) - 0.05; r.data.reinfCharge = (r.data.reinfCharge ?? 0) - 0.05;
      return;
    }
  }
  /** EntityType.canSpawn: on Peaceful not the kinds that are not allowed there */
  canSpawnType(type: string): boolean { return this.game.difficulty !== 0 || !NOT_IN_PEACEFUL.has(type); }
  /** PiglinAi.angerNearbyPiglins: the idle piglins within sixteen blocks of the player (that see the player, when that matters) turn on the player */
  angerPiglins(onlyIfSeen: boolean) {
    const pb = this.game.player.box();
    for (const m of this.list) {
      if (!(m instanceof Piglin) || m.brute || !m.alive) continue;
      const b = m.box();
      if (b[3] < pb[0] - 16 || b[0] > pb[3] + 16 || b[4] < pb[1] - 16 || b[1] > pb[4] + 16 || b[5] < pb[2] - 16 || b[2] > pb[5] + 16) continue;
      m.angerAt(this.player, onlyIfSeen);
    }
  }
  /** a mob of a kind that is only drawn (the one inside a spawner): not in the world */
  display(type: string): Mob | null { const def = this.defs[type]; if (!def) return null; const m = this.make(def); m.setPos(0, 0, 0); return m; }
  /**
   * EquipmentUser.equip with an EquipmentTable: the items of a loot table each into the slot it is worn in (the main hand
   * for the rest), the first of a slot only, with the drop chances given (one for every slot, or slot by slot)
   */
  equipFromTable(m: Mob, table: string, chances?: number | Record<string, number>) {
    const g = this.game, items = g.survival.loot.table(table, { state: 0, x: Math.floor(m.x), y: Math.floor(m.y), z: Math.floor(m.z), tool: null, entity: true });
    const SLOTS = ['head', 'chest', 'legs', 'feet', 'mainhand', 'offhand'], used = new Set<number>();
    const drop = (m.data.dropChances ??= [-1, -1, -1, -1, -1, -1]) as number[];
    for (const st of items) {
      const es = g.itemData.get(st.id, 'equippable')?.slot as string | undefined;
      let slot = es ? SLOTS.indexOf(es) : 4; if (slot < 0) continue;
      if (used.has(slot)) continue;
      used.add(slot);
      const one: ItemStack = { ...st, count: slot < 4 ? 1 : st.count };
      if (slot < 4) ((m.data.armor ??= [null, null, null, null]) as (ItemStack | null)[])[slot] = one;
      else if (slot === 4) { m.hand = one.id; m.data.handStack = one; m.data.handEnch = one.ench ? { ...one.ench } : undefined; }
      else { m.data.offhand = one.id; m.data.offStack = one; }
      const c = typeof chances === 'number' ? chances : chances?.[SLOTS[slot]];
      if (typeof c === 'number') drop[slot] = c;
    }
  }
  /** Mob.dropPreservedEquipment: what it picked up itself (a drop chance over one) falls where it is */
  dropPreserved(m: Mob) {
    const g = this.game, kept = m.data.gearDrop as boolean[] | undefined; if (!kept) return;
    const ar = m.data.armor as (ItemStack | null)[] | undefined;
    for (let i = 0; i < 4; i++) if (kept[i] && ar?.[i]) { g.survival.entities.spawn(m.x, m.y, m.z, { ...ar[i]! }); ar[i] = null; }
    if (kept[4] && m.hand) { g.survival.entities.spawn(m.x, m.y, m.z, (m.data.handStack as ItemStack | undefined) ?? { id: m.hand, count: 1 }); m.hand = null; m.data.handStack = undefined; }
    if (kept[5] && m.data.offhand) { g.survival.entities.spawn(m.x, m.y, m.z, (m.data.offStack as ItemStack | undefined) ?? { id: m.data.offhand, count: 1 }); m.data.offhand = undefined; m.data.offStack = undefined; }
  }
  /** SpawnPlacementTypes.ON_GROUND, IN_WATER and NO_RESTRICTIONS */
  private placementOk(md: MobDef, x: number, y: number, z: number): boolean {
    const w = this.game.world, info = this.game.info, pl = md.placement ?? 'ground';
    if (pl === 'any') return true;
    // (every kind but NO_RESTRICTIONS: inside the world border)
    if (!this.game.border.within(x, z)) return false;
    // SpawnPlacementTypes.IN_LAVA
    if (pl === 'lava') return (info.fluid[w.getState(x, y, z)] & 3) === 2;
    if (pl === 'water') return (info.fluid[w.getState(x, y, z)] & 3) === 1 && !(info.flags[w.getState(x, y + 1, z)] & F.CONDUCTOR);
    const below = w.getState(x, y - 1, z);
    return this.validSpawnOn(md, below) && this.emptySpawnBlock(w.getState(x, y, z)) && this.emptySpawnBlock(w.getState(x, y + 1, z));
  }
  /** BlockState.isValidSpawn of a block for a kind of mob */
  validSpawnOnBlock(type: string, s: number): boolean { return this.validSpawnOn(this.defs[type], s); }
  /** BlockState.isValidSpawn: a sturdy top for most kinds; leaves only for ocelots and parrots (Blocks.ocelotOrParrot); magma only for what fire does not hurt */
  private validSpawnOn(md: MobDef | undefined, s: number): boolean {
    const info = this.game.info, name = this.game.blocks.name(s);
    if (name === 'magma_block') return !!md?.fireImmune;
    // ice, frost walker's ice and brittle ice: polar bears only
    if (name === 'ice' || name === 'frosted_ice' || name === 'brittle_ice') return md?.type === 'polar_bear';
    if (info.flags[s] & F.VALID_SPAWN) return true;
    return (md?.type === 'parrot' || md?.type === 'ocelot') && info.isA(this.game.blocks.name(s), 'LeavesBlock');
  }
  /**
   * Monster.isDarkEnoughToSpawn: the dimension's monster_spawn_block_light_limit (none in the Nether) and its
   * monster_spawn_light_level (any light up to 7 in the overworld, 7 in the Nether, 15 in the End); in a thunderstorm the sky counts as ten darker
   */
  darkEnough(x: number, y: number, z: number): boolean {
    const l = this.game.world.getLight(x, y, z); if (l < 0) return false;
    const dt = this.game.dimType(), limit = dt?.monster_spawn_block_light_limit ?? 0, test = dt?.monster_spawn_light_level ?? { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 };
    const ri = (n: number) => Math.floor(Math.random() * n), sky = l >> 4, blk = l & 15, raw = Math.max(blk, sky - (this.world.thundering() ? 10 : this.world.skyDarken()));
    if (sky > ri(32)) return false;
    if (limit < 15 && blk > limit) return false;
    const sample = typeof test === 'number' ? test : test.min_inclusive + ri(test.max_inclusive - test.min_inclusive + 1);
    return sample >= raw;
  }
  /** the spawn rules of a kind at a spot: its own, or those of monsters (dark) and animals (grass and light) */
  spawnRuleOk(md: MobDef, x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, info = g.info, b = g.blocks;
    // SpawnPlacements.checkSpawnRules: nothing that is not allowed on Peaceful
    if (!this.canSpawnType(md.type)) return false;
    const below = w.getState(x, y - 1, z);
    const monster = () => this.darkEnough(x, y, z) && (info.flags[below] & F.VALID_SPAWN) !== 0;
    const animal = () => { const l = w.getLight(x, y, z); return !!this.spawnable[below] && (l < 0 || Math.max(l >> 4, l & 15) > 8); };
    if (!md.spawnRule) return md.monster ? monster() : animal();
    const tags = g.worldgen.blockTags;
    return md.spawnRule({
      x, y, z, biome: this.biomeAt(x, y, z), seaLevel: 63, monster, animal, dark: () => this.darkEnough(x, y, z),
      monsterGround: () => (info.flags[below] & F.VALID_SPAWN) !== 0,
      seeSkyOrAbove: () => y >= w.topY(x, z) + 1,
      playerWithin: (r) => { const p = g.player; return !g.survival.dead && (p.x - x - 0.5) ** 2 + (p.y - y - 0.5) ** 2 + (p.z - z - 0.5) ** 2 < r * r; },
      rawLight: () => { const l = w.getLight(x, y, z); return l < 0 ? 15 : Math.max(l & 15, (l >> 4) - this.world.skyDarken()); },
      blockLight: () => { const l = w.getLight(x, y, z); return l < 0 ? 0 : l & 15; },
      block: (dx, dy, dz) => b.name(w.getState(x + dx, y + dy, z + dz)), fluid: (dx, dy, dz) => info.fluid[w.getState(x + dx, y + dy, z + dz)] & 3,
      seeSky: (dx, dy, dz) => this.world.canSeeSky(x + dx, y + dy, z + dz),
      seeSkyFromBelowWater: () => {
        const sea = 63;
        if (y >= sea) return this.world.canSeeSky(x, y, z);
        if (!this.world.canSeeSky(x, sea, z)) return false;
        for (let yy = sea - 1; yy > y; yy--) { const s = w.getState(x, yy, z); if (info.opacity[s] > 0 && !(info.fluid[s] & 3)) return false; }
        return true;
      },
      light: (dx, dy, dz) => { const l = w.getLight(x + dx, y + dy, z + dz); return l < 0 ? 15 : Math.max(l >> 4, l & 15); },
      tag: (dx, dy, dz, tag) => (tags['minecraft:' + tag] ?? []).includes('minecraft:' + b.name(w.getState(x + dx, y + dy, z + dz))),
      biomeTag: (tag) => (g.worldgen.biomeTags['minecraft:' + tag] ?? []).includes('minecraft:' + this.biomeAt(x, y, z)),
      rnd: (n) => Math.floor(Math.random() * n),
    });
  }

  // ---------------- explosions (ServerExplosion)
  explode(o: Blast) {
    const g = this.game, w = g.world, info = g.info, b = g.blocks, sv = g.survival, sim = g.sim, cx = o.x, cy = o.y, cz = o.z, radius = o.radius;
    // ServerExplosion.explode: GameEvent.EXPLODE, from what went off (a mob; primed TNT is no one a warden could chase)
    g.vibes.post('explode', cx, cy, cz, o.source ?? null);
    const barrier = b.has('barrier') ? b.id('barrier') : -1, bedrock = b.has('bedrock') ? b.id('bedrock') : -1, wind = o.wind;
    const immune = g.worldgen.blockTags['minecraft:wither_immune'] ?? [], witherImmune = (s: number) => immune.includes('minecraft:' + b.name(s));
    const portalBlock = o.usedPortal ? b.stateBlock[b.id('nether_portal')] : -1;
    // calculateExplodedPositions: 1352 rays from the centre lose power in every block they cross
    const blown = new Map<string, number[]>(), touched = new Set<number>();
    for (let xx = 0; xx < 16; xx++) for (let yy = 0; yy < 16; yy++) for (let zz = 0; zz < 16; zz++) {
      if (!(xx === 0 || xx === 15 || yy === 0 || yy === 15 || zz === 0 || zz === 15)) continue;
      let xd = (xx / 15) * 2 - 1, yd = (yy / 15) * 2 - 1, zd = (zz / 15) * 2 - 1; const d = Math.sqrt(xd * xd + yd * yd + zd * zd);
      xd /= d; yd /= d; zd /= d;
      let power = radius * (0.7 + Math.random() * 0.6), xp = cx, yp = cy, zp = cz;
      while (power > 0) {
        const bx = Math.floor(xp), by = Math.floor(yp), bz = Math.floor(zp);
        if (by < w.minY || by >= w.buildTop) break;
        const s = w.getState(bx, by, bz), air = (info.flags[s] & F.AIR) !== 0, fluid = (info.fluid[s] & 3) !== 0;
        // (USED_PORTAL_DAMAGE_CALCULATOR: a portal block neither slows the ray nor goes)
        if (b.stateBlock[s] === portalBlock) { xp += xd * 0.3; yp += yd * 0.3; zp += zd * 0.3; power -= 0.22500001; continue; }
        if (o.wind && (s === barrier || s === bedrock)) power -= (3600000 + 0.3) * 0.3;
        else if (!air || fluid) {
          let res = Math.max(info.blockData.get(b.name(s))?.resistance ?? 0, fluid ? 100 : 0);
          if (o.maxResistance !== undefined && !air && !witherImmune(s)) res = Math.min(res, o.maxResistance);
          power -= (res + 0.3) * 0.3;
        }
        if (power > 0) { touched.add((bx - Math.floor(cx) + 64) | ((by - Math.floor(cy) + 64) << 8) | ((bz - Math.floor(cz) + 64) << 16)); if (!air) blown.set(bx + ',' + by + ',' + bz, [bx, by, bz]); }
        xp += xd * 0.3; yp += yd * 0.3; zp += zd * 0.3; power -= 0.22500001;
      }
    }
    // hurtEntities: damage and a push that fall off with distance and cover. The damage counts as somebody's doing when a
    // living thing is behind the blast (DamageSources.explosion).
    const dr = radius * 2, type = o.damage ?? (o.owner ? 'player_explosion' : 'explosion'), src: HurtSource = { by: o.owner ?? null, x: cx, y: cy, z: cz };
    const seen = (bb: number[]) => {
      // getSeenPercent: the share of sample points of the box with a clear line to the centre
      const xs = 1 / ((bb[3] - bb[0]) * 2 + 1), ys = 1 / ((bb[4] - bb[1]) * 2 + 1), zs = 1 / ((bb[5] - bb[2]) * 2 + 1);
      const xo = (1 - Math.floor(1 / xs) * xs) / 2, zo = (1 - Math.floor(1 / zs) * zs) / 2; let hits = 0, count = 0;
      for (let ax = 0; ax <= 1; ax += xs) for (let ay = 0; ay <= 1; ay += ys) for (let az = 0; az <= 1; az += zs) {
        if (clearLine(w, info, bb[0] + (bb[3] - bb[0]) * ax + xo, bb[1] + (bb[4] - bb[1]) * ay, bb[2] + (bb[5] - bb[2]) * az + zo, cx, cy, cz)) hits++;
        count++;
      }
      return count ? hits / count : 0;
    };
    /** the damage and the push for something at a position: its eye height gives the direction of the push, its box the cover */
    const hit = (x: number, y: number, z: number, eyeY: number, bb: number[]): [number, number, number, number] | null => {
      const dist = Math.hypot(x - cx, y - cy, z - cz) / dr; if (dist > 1) return null;
      let dx = x - cx, dy = eyeY - cy, dz = z - cz; const l = Math.hypot(dx, dy, dz); if (l < 1.0e-5) { dx = dy = dz = 0; } else { dx /= l; dy /= l; dz /= l; }
      const exposure = seen(bb), impact = (1 - dist) * exposure, dmg = wind ? 0 : ((impact * impact + impact) / 2) * 7 * dr + 1, k = (1 - dist) * exposure * (wind ? wind.knockback : 1);
      return [dmg, dx * k, dy * k, dz * k];
    };
    if (wind) {
      // a gust harms nothing: it only pushes (ServerExplosion.hurtEntities with shouldDamageEntity false)
      for (const e of sv.entities.items) { if (e.dead) continue; const h = hit(e.x, e.y, e.z, e.y + 0.2125, [e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125]); if (h) { e.vx += h[1]; e.vy += h[2]; e.vz += h[3]; } }
      for (const m of this.list) {
        if (m === o.source || m.removed || !m.alive || m.ignoresExplosion()) continue;
        // (Entity.isPushedByExplosions, 26.4: not one that rides something)
        const h = hit(m.x, m.y, m.z, m.eyeY, m.box()); if (h && !m.vehicle) { m.vx += h[1]; m.vy += h[2]; m.vz += h[3]; }
      }
      for (const a of g.projectiles.arrows) { if (a.dead || a.inGround) continue; const h = hit(a.x, a.y, a.z, a.y + 0.13, [a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]); if (h) { a.vx += h[1]; a.vy += h[2]; a.vz += h[3]; } }
      for (const t of g.projectiles.tnt) { if (t.dead) continue; const h = hit(t.x, t.y, t.z, t.y, [t.x - 0.49, t.y, t.z - 0.49, t.x + 0.49, t.y + 0.98, t.z + 0.49]); if (h) { t.vx += h[1]; t.vy += h[2]; t.vz += h[3]; } }
      for (const e of sim.entities) { if (e.dead) continue; const h = hit(e.x, e.y, e.z, e.y + 0.98 * 0.85, [e.x - 0.49, e.y, e.z - 0.49, e.x + 0.49, e.y + 0.98, e.z + 0.49]); if (h) { e.vx += h[1]; e.vy += h[2]; e.vz += h[3]; } }
      const p = g.player;
      if (!sv.dead && !sv.spectator) {
        const h = hit(p.x, p.y, p.z, p.y + p.eyeHeight, p.box());
        if (h) {
          if (!(sv.creative && p.flying) && !p.vehicle) { p.vx += h[1]; p.vy += h[2]; p.vz += h[3]; }
          // ServerPlayer.onExplosionHit: a wind charge's push spares the fall from above where it struck; a fall that starts
          // above where the push came counts for FALL_AFTER_EXPLOSION (from the charge)
          sv.ignoreFallFromImpulse(!!wind.windCharge, p.y);
          g.advancements.explosionKnock(p.x, p.y, p.z, { type: wind.windCharge ? 'wind_charge' : 'breeze_wind_charge', x: o.x, y: o.y, z: o.z });
        }
      }
      // ServerExplosion.interactWithBlocks in random order: BlockBehaviour.onExplosionHit with TRIGGER_BLOCK
      const list = [...blown.values()];
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), t = list[i]; list[i] = list[j]; list[j] = t; }
      for (const pos of list) {
        sim.triggerBlock(pos[0], pos[1], pos[2]);
        // BeehiveBlock.onExplosionHit: even a gust stirs up the bees around a hive
        if (this.world.blockTag(w.getState(pos[0], pos[1], pos[2]), 'beehives')) g.beehives.angerNearby(pos[0], pos[1], pos[2]);
      }
      // ServerExplosion.isSmall: below a radius of two the small gust
      g.sounds.play(wind.sound, 4, (1 + (Math.random() - Math.random()) * 0.2) * 0.7, [cx, cy, cz]);
      this.world.particle(radius < 2 ? wind.small : wind.large, cx, cy, cz, 1, 0, 0);
      return;
    }
    // ItemEntity.hurtServer: five points of damage destroy a dropped stack (the ones lying there before the blast: what its
    // victims drop comes after)
    // (no harm from a mob's blast without mob griefing)
    const mobBlast = (o.owner ?? o.source) instanceof Mob && g.rules.mobGriefing === false;
    for (const e of sv.entities.items) {
      if (e.dead) continue;
      const h = hit(e.x, e.y, e.z, e.y + 0.2125, [e.x - 0.125, e.y, e.z - 0.125, e.x + 0.125, e.y + 0.25, e.z + 0.125]); if (!h) continue;
      if (!mobBlast) sv.entities.hurt(e, h[0], false, o.owner ?? o.source ?? null);
      if (!e.dead) { e.vx += h[1]; e.vy += h[2]; e.vz += h[3]; }
    }
    for (const m of this.list) {
      if (m === o.source || m.removed || m.ignoresExplosion()) continue;
      const h = hit(m.x, m.y, m.z, m.eyeY, m.box());
      // the dragon's parts are hit each on its own (Level.getEntities takes them in): the head and neck feel the full blast
      if (m instanceof EnderDragon) for (const part of m.parts) { const ph = hit(part.x, part.y, part.z, part.y + part.h * 0.85, partBox(part)); if (ph) { m.hitPart = part; m.hurt(type, ph[0], src); } }
      if (!h) continue;
      // (the explosion_knockback_resistance attribute takes its share of the push)
      const kr = 1 - Math.min(Math.max(m.explosionKbResist(), 0), 1);
      // (Entity.isPushedByExplosions, 26.4: not one that rides something)
      m.hurt(type, h[0], src); if (!m.vehicle) { m.vx += h[1] * kr; m.vy += h[2] * kr; m.vz += h[3] * kr; }
    }
    // end crystals go up in the blast (without another explosion of their own)
    g.endFight.blast(hit, o.owner ? (o.owner.isPlayer ? 'player' : (o.owner as Mob)) : null);
    // arrows in flight, other primed TNT (pushed from its feet) and falling blocks are thrown about but take no harm
    for (const a of g.projectiles.arrows) {
      if (a.dead || a.inGround) continue;
      const h = hit(a.x, a.y, a.z, a.y + 0.13, [a.x - 0.25, a.y, a.z - 0.25, a.x + 0.25, a.y + 0.5, a.z + 0.25]); if (h) { a.vx += h[1]; a.vy += h[2]; a.vz += h[3]; }
    }
    for (const t of g.projectiles.tnt) {
      if (t.dead || t === o.tnt) continue;
      const h = hit(t.x, t.y, t.z, t.y, [t.x - 0.49, t.y, t.z - 0.49, t.x + 0.49, t.y + 0.98, t.z + 0.49]); if (h) { t.vx += h[1]; t.vy += h[2]; t.vz += h[3]; }
    }
    // minecarts break (a TNT cart goes off in its turn), and boats (not in a mob's blast without mob griefing)
    g.carts?.blast(hit, null);
    g.boats?.blast(hit, (o.owner ?? o.source) instanceof Mob);
    // item frames break with what they hold (BlockAttachedEntity.ignoreExplosion: not in a blast that leaves the blocks be)
    if (!(o.kind === 'none' || (o.kind === 'mob' && !g.rules.mobGriefing))) { g.itemFrames?.blast(hit, o.owner?.isPlayer ? 'player' : null); g.paintings?.blast(hit, o.owner?.isPlayer ? 'player' : null); g.cushions?.blast(hit, o.owner?.isPlayer ? 'player' : null); }
    for (const e of sim.entities) {
      if (e.dead) continue;
      const h = hit(e.x, e.y, e.z, e.y + 0.98 * 0.85, [e.x - 0.49, e.y, e.z - 0.49, e.x + 0.49, e.y + 0.98, e.z + 0.49]); if (h) { e.vx += h[1]; e.vy += h[2]; e.vz += h[3]; }
    }
    const p = g.player;
    if (!sv.dead && !sv.spectator) {
      const h = hit(p.x, p.y, p.z, p.y + p.eyeHeight, p.box());
      if (h) { sv.hurt(type, h[0], src); if (!(sv.creative && p.flying) && !p.vehicle) { p.vx += h[1]; p.vy += h[2]; p.vz += h[3]; } sv.ignoreFallFromImpulse(false, p.y); g.advancements.explosionKnock(p.x, p.y, p.z, o.source ? g.advancements.mobEnt(o.source) : o.tnt ? { type: 'tnt', x: o.x, y: o.y, z: o.z } : null); }
    }
    // interactWithBlocks: in random order every block drops its loot and turns to air. A mob's explosion leaves the blocks
    // alone without the game rule mob_griefing and thins the drops out by mob_explosion_drop_decay; TNT's by
    // tnt_explosion_drop_decay (off unless set).
    // (ServerLevel.explode, ExplosionInteraction.BLOCK, an end crystal's or a bed's: the blocks always go, the drops thinned
    // out by block_explosion_drop_decay)
    const list = o.kind === 'none' || (o.kind === 'mob' && !g.rules.mobGriefing) ? [] : [...blown.values()];
    const decay = o.kind === 'mob' ? g.rules.mobExplosionDropDecay : o.kind === 'block' ? g.rules.blockExplosionDropDecay : g.rules.tntExplosionDropDecay;
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), t = list[i]; list[i] = list[j]; list[j] = t; }
    const drops: { stack: ItemStack; pos: number[] }[] = [], tntBlock = b.has('tnt') ? b.block('tnt') : -1;
    for (const pos of list) {
      const s = w.getState(pos[0], pos[1], pos[2]); if (info.flags[s] & F.AIR) continue;
      if (o.keepRails && (sim.rails.shape[s] >= 0 || sim.rails.shape[w.getState(pos[0], pos[1] + 1, pos[2])] >= 0)) continue;
      const isTnt = b.stateBlock[s] === tntBlock, hive = this.world.blockTag(s, 'beehives');
      // BeehiveBlock.getDrops: blown up by TNT, a creeper, the wither or its skull, or a TNT minecart, the bees come out
      if (hive && (o.tnt || o.source || o.keepRails || o.witherSkull)) { const be = sv.blockEntities.get(pos[0], pos[1], pos[2]); if (be) g.beehives.releaseAll(be, s, 'emergency', false); }
      // TntBlock.dropFromExplosion: TNT leaves no item, it goes off itself
      if (!isTnt && (!(info.fluid[s] & 3) || b.hasProp(s, 'waterlogged'))) for (const st of sv.loot.blockDrops({ state: s, x: pos[0], y: pos[1], z: pos[2], tool: null, entity: false, explosionRadius: decay ? radius : undefined })) {
        // addOrAppendStack: equal items pile up at one position
        const e = drops.find((q) => q.stack.id === st.id && q.stack.count + st.count <= sv.items.maxStack(st.id)); if (e) e.stack.count += st.count; else drops.push({ stack: st, pos });
      }
      // CreakingHeartBlock.onExplosionHit: its creaking dies of the blast (a player who set it off gets the experience)
      if (g.hearts.isHeart(s)) g.hearts.exploded(pos[0], pos[1], pos[2], s, o.owner ?? null);
      sim.setBlock(pos[0], pos[1], pos[2], 0, 3);
      // BeehiveBlock.onExplosionHit: the bees around turn on the player
      if (hive) g.beehives.angerNearby(pos[0], pos[1], pos[2]);
      // TntBlock.wasExploded: the fuse of a block caught in a blast is short (half a second to a second and a half)
      if (isTnt) g.projectiles.prime(pos[0], pos[1], pos[2], o.owner ? (o.owner.isPlayer ? 'player' : (o.owner as Mob)) : null, Math.floor(Math.random() * 20) + 10, false);
    }
    for (const dq of drops) sv.entities.popResource(dq.pos[0], dq.pos[1], dq.pos[2], dq.stack);
    if (o.fire) for (const pos of [...blown.values()]) {
      if (Math.floor(Math.random() * 3) !== 0 || !(info.flags[w.getState(pos[0], pos[1], pos[2])] & F.AIR) || !(info.flags[w.getState(pos[0], pos[1] - 1, pos[2])] & F.SOLID_RENDER)) continue;
      sim.setBlock(pos[0], pos[1], pos[2], sim.fire.stateAt(pos[0], pos[1], pos[2]), 3);
    }
    g.sounds.play('entity.generic.explode', 4, (1 + (Math.random() - Math.random()) * 0.2) * 0.7, [cx, cy, cz]);
    // ClientboundExplodePacket: the big burst for an explosion of radius two or more, and debris flying out of the crater
    this.world.particle(radius >= 2 ? 'explosion_emitter' : 'explosion', cx, cy, cz, 1, 0, 0);
    g.effects.explosion(cx, cy, cz, radius, touched.size);
  }

  // ---------------- the player's hand
  /** the mob the player looks at within reach (ProjectileUtil.getEntityHitResult): the nearest box the view ray enters */
  /** the states that have a ChestBlockEntity (chests, trapped chests, copper chests) */
  private chestStates: Uint8Array | null = null;
  /**
   * the chest blocks in a box of block positions (TransportItemsBetweenContainers.getTransportTarget goes through the block
   * entities of the chunks that are loaded): the chunks' blocks are looked through
   */
  chestBlocks(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][] {
    const g = this.game, out: number[][] = [];
    if (!this.chestStates) { const cs = this.chestStates = new Uint8Array(g.info.count); for (let st = 0; st < g.info.count; st++) if (g.info.isA(g.blocks.name(st), 'ChestBlock')) cs[st] = 1; }
    const cs = this.chestStates, ylo = Math.max(y0, MIN_Y), yhi = Math.min(y1, MIN_Y + 383);
    for (let cx = x0 >> 4; cx <= x1 >> 4; cx++) for (let cz = z0 >> 4; cz <= z1 >> 4; cz++) {
      const c = g.world.at(cx << 4, cz << 4), bl = c?.blocks; if (!c || !bl || !c.live) continue;
      const xa = Math.max(x0, cx << 4), xb = Math.min(x1, (cx << 4) + 15), za = Math.max(z0, cz << 4), zb = Math.min(z1, (cz << 4) + 15);
      for (let y = ylo; y <= yhi; y++) for (let z = za; z <= zb; z++) {
        const row = ((y - MIN_Y) * 16 + (z & 15)) * 16;
        for (let x = xa; x <= xb; x++) if (cs[bl[row + (x & 15)]]) out.push([x, y, z]);
      }
    }
    return out;
  }
  /** ChestBlock.isCatSittingOnChest: a cat sits on the lid (and the chest will not open) */
  catSittingOn(x: number, y: number, z: number): boolean {
    for (const m of this.list) if (m instanceof Cat && m.alive && m.data.pose) { const b = m.box(); if (b[3] > x && b[0] < x + 1 && b[4] > y + 1 && b[1] < y + 2 && b[5] > z && b[2] < z + 1) return true; }
    return false;
  }
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number, except: Mob | null = null): { mob: Mob; dist: number; part?: DragonPart } | null {
    let best: Mob | null = null, bd = reach, bestPart: DragonPart | undefined; const riding = this.game.player.vehicle;
    const o = [ox, oy, oz], d = [dx, dy, dz];
    const clip = (b: number[]): number => {
      let t0 = 0, t1 = bd;
      for (let a = 0; a < 3; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) return -1; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) return -1;
      }
      return t0;
    };
    for (const m of this.list) {
      if (!m.alive || m === riding || m === except || !m.pickable()) continue;
      // the dragon is not picked itself: its parts are (EnderDragon.isPickable, EnderDragonPart.isPickable)
      if (m instanceof EnderDragon) {
        for (const part of m.parts) { const t = clip(partBox(part)); if (t >= 0 && t < bd) { bd = t; best = m; bestPart = part; } }
        continue;
      }
      // (not the mob the player rides: ProjectileUtil.getEntityHitResult leaves out the shooter's own vehicle)
      if (Math.abs(m.x - ox) > reach + 2 || Math.abs(m.z - oz) > reach + 2) continue;
      const t = clip(m.box());
      if (t >= 0 && t < bd) { bd = t; best = m; bestPart = undefined; }
    }
    return best ? { mob: best, dist: bd, part: bestPart } : null;
  }
  /**
   * Player.attack: the attack damage attribute scaled by how far the swing has recharged; a full swing knocks back when
   * sprinting, is critical when falling, and sweeps with a sword when standing on the ground.
   */
  /** the post_attack effects of the weapon in the player's hand on a mob it hit (fire aspect sets it alight) */
  afterPlayerHit(held: ItemStack | null | undefined, m: Mob) { this.postAttack(held, m); }
  /** Player.magicCrit: the sparkles of an enchanted blow */
  magicCrit(m: Mob) { this.emitters.push({ mob: m, kind: 'enchanted_hit', life: 0 }); }
  /**
   * MaceItem.hurtEnemy: the smasher hangs in the air (and takes no fall damage from above where it struck), the blow is
   * heard on the ground or in the air, dust rises around the victim and everything alive within three and a half blocks
   * of it is thrown back, twice as hard after a fall of more than five blocks
   */
  private maceSmash(m: Mob) {
    const g = this.game, p = g.player, sv = g.survival, heavy = p.fallDistance > 5;
    p.vy = Math.fround(0.01);
    sv.ignoreFallFromImpulse(true, sv.impulseY !== null && sv.impulseY <= p.y ? sv.impulseY : p.y);
    g.sounds.play(m.onGround ? (heavy ? 'item.mace.smash_ground_heavy' : 'item.mace.smash_ground') : 'item.mace.smash_air', 1, 1, [p.x, p.y, p.z]);
    // level event 2013 (ParticleUtils.spawnSmashAttackParticles) at the block under the victim
    const ox = Math.floor(m.x), oy = Math.floor(m.y - 0.2), oz = Math.floor(m.z), state = g.world.getState(ox, oy, oz);
    if (state) g.effects.smashDust(ox, oy, oz, state, 750);
    const mb = m.box(), q = [mb[0] - 3.5, mb[1] - 3.5, mb[2] - 3.5, mb[3] + 3.5, mb[4] + 3.5, mb[5] + 3.5];
    for (const o of this.list) {
      if (o === m || !o.alive || o.removed) continue;
      const ob = o.box(); if (!(q[0] < ob[3] && q[3] > ob[0] && q[1] < ob[4] && q[4] > ob[1] && q[2] < ob[5] && q[5] > ob[2])) continue;
      const dx = o.x - m.x, dy = o.y - m.y, dz = o.z - m.z, len = Math.hypot(dx, dy, dz); if (len * len > 3.5 * 3.5) continue;
      const power = (3.5 - len) * Math.fround(0.7) * (heavy ? 2 : 1) * (1 - o.kbResist());
      if (power > 0 && len > 0) { o.vx += (dx / len) * power; o.vy += Math.fround(0.7); o.vz += (dz / len) * power; }
    }
  }
  private postAttack(held: ItemStack | null | undefined, m: Mob, damage = 'player') {
    const sv = this.game.survival;
    const p = this.game.player;
    sv.ench.postAttack(held, 'mainhand', 'attacker', { damage, direct: true, entity: m.def.type, attacker: 'player', tool: held ?? null, attackerFall: p.fallDistance, attackerFlying: p.fallFlying || p.flying }, sv.erand, (affected, e, l) => {
      const t0 = String(e.type).replace(/^minecraft:/, '');
      // ExplodeEffect (wind burst): a gust at the attacker's feet that harms nothing and throws it up
      if (t0 === 'explode' && affected === 'attacker') {
        const kb = e.knockback_multiplier !== undefined ? sv.ench.value(e.knockback_multiplier, l) : 1, noNs = (v: unknown) => String(v ?? '').replace(/^minecraft:/, '');
        const part = (v: any) => noNs(typeof v === 'string' ? v : v?.type);
        this.explode({ x: p.x, y: p.y, z: p.z, radius: Math.max(sv.ench.value(e.radius, l), 0), kind: 'trigger', owner: null, wind: { knockback: kb, small: part(e.small_particle), large: part(e.large_particle), sound: noNs(typeof e.sound === 'string' ? e.sound : e.sound?.sound_id) } });
        return;
      }
      if (affected !== 'victim' || !m.alive) return;
      const run = (q: any) => {
        const t = String(q.type).replace(/^minecraft:/, '');
        if (t === 'all_of') { for (const x of q.effects ?? []) run(x); return; }
        if (t === 'ignite') m.fireTicks = Math.max(m.fireTicks, Math.floor(sv.ench.value(q.duration, l) * 20));
        // ApplyMobEffect (Bane of Arthropods): one of the effects, for a random time and strength between the bounds
        else if (t === 'apply_mob_effect') {
          const ids = (Array.isArray(q.to_apply) ? q.to_apply : [q.to_apply]).filter((x: unknown) => typeof x === 'string' && !x.startsWith('#'));
          if (!ids.length) return;
          const id = String(ids[ids.length > 1 ? m.rnd.int(ids.length) : 0]).replace(/^minecraft:/, '');
          const between = (lo: number, hi: number) => lo + m.rnd.float() * (hi - lo);
          const dur = Math.round(between(sv.ench.value(q.min_duration, l), sv.ench.value(q.max_duration, l)) * 20);
          const amp = Math.max(0, Math.round(between(sv.ench.value(q.min_amplifier, l), sv.ench.value(q.max_amplifier, l))));
          m.effects.add({ id, dur, amp });
        }
      };
      run(e);
    });
  }
  /** `spin`: a riptide spin's blow (LivingEntity.doAutoAttackOnTouch), with its own damage and the trident that flung the player */
  attack(m: Mob, spin?: { dmg: number; item: ItemStack | null }) {
    const g = this.game, p = g.player, sv = g.survival, held = spin ? spin.item : sv.inv.items[sv.inv.selected];
    let dmg = spin ? spin.dmg : sv.attribute('attack_damage', 1);
    // MaceItem.canSmashAttack: a mace swung while falling more than a block and a half (not gliding) smashes, a blow of its
    // own kind (MaceItem.getItemDamageSource)
    const smash = !!held && held.id === 'mace' && p.fallDistance > 1.5 && !p.fallFlying, dtype = smash ? 'mace_smash' : 'player';
    // getAttackStrengthScale(0.5): the swing recharges over 20 / attack speed ticks
    const scale = sv.attackStrengthScale(0.5);
    // getEnchantedDamage: what the weapon's enchantments add (sharpness, smite against the undead...), scaled by the charge
    const ectx = (o: Mob) => ({ damage: dtype, direct: true, entity: o.def.type, attacker: 'player', tool: held, onFire: o.fireTicks > 0 });
    const magic = scale * (sv.ench.modify(held, 'damage', dmg, ectx(m), sv.erand) - dmg);
    dmg *= 0.2 + scale * scale * 0.8;
    // Player.onAttack
    sv.attackTicker = 0;
    if (!(dmg > 0 || magic > 0)) return;
    const full = scale > 0.9, sprintHit = p.sprinting && full, at: [number, number, number] = [p.x, p.y, p.z];
    if (sprintHit) g.sounds.play('entity.player.attack.knockback', 1, 1, at);
    // MaceItem.getAttackDamageBonus: four a block for the first three blocks fallen, two for the next five, one beyond;
    // density adds its share for every block (EnchantmentHelper.modifyFallBasedDamage)
    if (smash) {
      const fd = p.fallDistance, bonus = fd <= 3 ? 4 * fd : fd <= 8 ? 12 + 2 * (fd - 3) : 22 + fd - 8;
      dmg += Math.fround(bonus + sv.ench.modify(held, 'smash_damage_per_fallen_block', 0, ectx(m), sv.erand) * fd);
    }
    // canCriticalAttack: falling, off the ground, not in water, not sprinting
    const crit = full && p.fallDistance > 0 && !p.onGround && !p.inWater && !p.sprinting && !p.flying;
    if (crit) dmg *= 1.5;
    // isSweepAttack: on the ground, no faster than a walk, with a sword
    const mx = p.x - p.ox, mz = p.z - p.oz, maxSpeed = 0.1 * 2.5;
    const sweep = full && !crit && !sprintHit && p.onGround && mx * mx + mz * mz < maxSpeed * maxSpeed && !!held && sv.items.inTag(held.id, 'swords');
    const before = m.health, yr = (p.yaw * Math.PI) / 180, sin = Math.sin(yr), cos = Math.cos(yr), src: HurtSource = { by: this.player, x: p.x, y: p.y, z: p.z };
    // CombatRules.getDamageAfterAbsorb: breach on the weapon takes some of the armour's share away
    const armorEffect = held ? sv.ench.modify(held, 'armor_effectiveness', 0, ectx(m), sv.erand) : 0; if (armorEffect) src.armorEffect = armorEffect;
    if (!m.hurt(dtype, dmg + magic, src)) { g.sounds.play('entity.player.attack.nodamage', 1, 1, at); return; }
    // LivingEntity.setLastHurtMob: tame animals take up the fight
    sv.lastHurtMob = m; sv.lastHurtMobStamp = g.gameTime;
    // causeExtraKnockback: the knockback of the weapon (attribute and enchantment, halved) and half a block for a sprinting hit
    // throw the victim where the player faces, and take the sprint out of the player
    const kb = sv.ench.modify(held, 'knockback', sv.attribute('attack_knockback', 0), ectx(m), sv.erand) / 2 + (sprintHit ? 0.5 : 0);
    if (kb > 0) { m.knockback(kb, sin, -cos, { by: this.player, damage: dmg + magic, effect: true }); p.vx *= 0.6; p.vz *= 0.6; p.sprinting = false; }
    if (sweep) {
      // doSweepAttack: everything alive within a block of the victim and three blocks of the player takes a point of damage
      g.sounds.play('entity.player.attack.sweep', 1, 1, at);
      const mb = m.box(), q = [mb[0] - 1, mb[1] - 0.25, mb[2] - 1, mb[3] + 1, mb[4] + 0.25, mb[5] + 1], sweepBase = 1 + sv.attribute('sweeping_damage_ratio', 0) * dmg;
      for (const o of this.list) {
        if (o === m || !o.alive) continue;
        const ob = o.box(); if (!(q[0] < ob[3] && q[3] > ob[0] && q[1] < ob[4] && q[4] > ob[1] && q[2] < ob[5] && q[5] > ob[2])) continue;
        if (o.distSq(p.x, p.y, p.z) >= 9) continue;
        const sweepDmg = sv.ench.modify(held, 'damage', sweepBase, ectx(o), sv.erand) * scale;
        if (o.hurt('player', sweepDmg, src)) { o.knockback(0.4, sin, -cos, { by: this.player, damage: sweepDmg }); this.postAttack(held, o); }
      }
      this.world.particle('sweep_attack', p.x - sin, p.y + p.height * 0.5, p.z + cos, 0, 0, 0);
    }
    // attackVisualEffects
    if (crit) { g.sounds.play('entity.player.attack.crit', 1, 1, at); this.emitters.push({ mob: m, kind: 'crit', life: 0 }); }
    if (!crit && !sweep) g.sounds.play(full ? 'entity.player.attack.strong' : 'entity.player.attack.weak', 1, 1, at);
    // magicCrit: the sparkles of an enchanted blow
    if (magic > 0) this.emitters.push({ mob: m, kind: 'enchanted_hit', life: 0 });
    // ItemStack.hurtEnemy: a smash stops the fall and throws everything around back
    if (smash) this.maceSmash(m);
    // EnchantmentHelper.doPostAttackEffectsWithItemSource: fire aspect and the like
    this.postAttack(held, m, dtype);
    // MaceItem.postHurtEnemy: the fall so far is forgotten
    if (smash) p.fallDistance = 0;
    // weapons wear (ItemStack.postHurtEnemy), and count as used (ItemStack.hurtEnemy)
    const weapon = held ? g.itemData.get(held.id, 'weapon') : null, wslot = spin ? sv.inv.items.indexOf(held) : sv.inv.selected;
    if (weapon && held) sv.stats.award('used', held.id);
    if (weapon && !sv.creative && wslot >= 0) sv.damageSlot(wslot, weapon.item_damage_per_attack ?? 1);
    // the dark hearts of a hit that took more than a heart (ServerLevel.sendParticles with DAMAGE_INDICATOR), and the
    // damage_dealt statistic (Player.damageStatsAndHearts)
    const dealt = before - Math.max(m.health, 0);
    sv.stats.custom('damage_dealt', Math.round(Math.fround(dealt * 10)));
    if (dealt > 2) for (let i = Math.trunc(dealt * 0.5); i > 0; i--) this.world.particle('damage_indicator', m.x + m.rnd.gaussian() * 0.1, m.y + m.height * 0.5, m.z + m.rnd.gaussian() * 0.1, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2);
    sv.exhaust(0.1);
  }
  /**
   * EntityType.spawn for a spawn egg (SpawnEggItem.spawnMob): the mob stands on whatever is in the block it was aimed at.
   * `movedUp`: the egg was used on top of a block, so the block below counts as ground too.
   */
  spawnFromEgg(type: string, bx: number, by: number, bz: number, tryMoveDown: boolean, movedUp: boolean): Mob | null {
    const def = this.defs[type]; if (!def) return null;
    const g = this.game; let yOff = 0;
    if (tryMoveDown) {
      // EntityType.getYOffset: the mob's box starts a block up and comes down until it meets a shape inside the block
      const hw = def.width / 2, box = [bx + 0.5 - hw, by + 1, bz + 0.5 - hw, bx + 0.5 + hw, by + 1 + def.height, bz + 0.5 + hw], region = [bx, movedUp ? by - 1 : by, bz, bx + 1, by + 1, bz + 1], boxes: number[] = [];
      collectBoxes(g.world, g.blocks, g.info, region, boxes);
      let d = movedUp ? -2 : -1;
      for (let i = 0; i < boxes.length; i += 6) {
        if (!(region[0] < boxes[i + 3] && region[3] > boxes[i] && region[1] < boxes[i + 4] && region[4] > boxes[i + 1] && region[2] < boxes[i + 5] && region[5] > boxes[i + 2])) continue;
        if (!(box[0] < boxes[i + 3] - 1.0e-7 && box[3] > boxes[i] + 1.0e-7 && box[2] < boxes[i + 5] - 1.0e-7 && box[5] > boxes[i + 2] + 1.0e-7)) continue;
        const nd = boxes[i + 4] - box[1]; if (nd <= 1.0e-7) d = Math.max(d, nd);
      }
      yOff = 1 + d;
    }
    // Zombie.finalizeSpawn: one in twenty is a baby
    const m = this.spawn(type, bx + 0.5, by + yOff, bz + 0.5, zombieKind(def) && Math.random() < 0.05);
    if (m) m.playSound(m.def.sounds.ambient);
    return m;
  }
  /**
   * Shearable.shear for a mob that is ready (readyForShearing): a sheep's wool hops away, a bogged loses its mushrooms, a
   * mooshroom its mushrooms (and becomes a cow), a snow golem its pumpkin
   */
  shear(m: Mob): boolean {
    const g = this.game;
    if (!m.alive) return false;
    if (m.def.type === 'mooshroom' && !m.baby) {
      m.playSound('entity.mooshroom.shear', 1, 1);
      const drops = this.world.loot('shearing/mooshroom/' + (m.data.variant ?? 'red'), m), cow = this.convert(m, 'cow', undefined, false);
      if (cow) {
        g.effects.spawn('explosion', m.x, m.y + m.height * 0.5, m.z);
        for (const s of drops) for (let i = 0; i < s.count; i++) g.survival.entities.spawn(m.x, m.y + m.height, m.z, { id: s.id, count: 1 });
      }
      return true;
    }
    if (m instanceof SnowGolem) return m.shear();
    // SulfurCube.shear (readyForShearing: a block in it, not lit)
    if (m instanceof SulfurCube) { if (!m.hasBody || m.primed) return false; m.shear(); return true; }
    // Bogged.shear: its mushrooms
    if (m.def.type === 'bogged' && !m.data.sheared) {
      g.sounds.play('entity.bogged.shear', 1, 1, [m.x, m.y, m.z]); m.data.sheared = true;
      for (const s of this.world.loot('shearing/bogged', m)) g.survival.entities.spawn(m.x, m.y + m.height, m.z, s);
      return true;
    }
    if (m.def.type !== 'sheep' || m.data.sheared || m.baby) return false;
    g.sounds.play('entity.sheep.shear', 1, 1, [m.x, m.y, m.z]);
    for (const s of this.world.loot('shearing/sheep', m)) for (let i = 0; i < s.count; i++) g.survival.entities.spawn(m.x, m.y + 1, m.z, { id: s.id, count: 1 });
    m.data.sheared = true;
    return true;
  }
  /** right click on a mob; true when something happened */
  /**
   * Mob.interact: GameEvent.ENTITY_INTERACT by the player when the interaction did something (the leads and the shearing of
   * what a mob wears are Entity.interact, with events of their own or none)
   */
  interact(m: Mob): boolean {
    this.interactQuiet = false;
    const done = this.interactWith(m);
    if (done && !this.interactQuiet) this.game.vibes.post('entity_interact', m.x, m.y, m.z, this.player);
    return done;
  }
  private interactQuiet = false;
  private interactWith(m: Mob): boolean {
    const g = this.game, sv = g.survival, held = sv.inv.held;
    // Player.interactOn (26.4): nothing while what is in the hand cools down
    if (held && sv.isOnCooldown(held.id)) return false;
    // AbstractNautilus.interact: whatever is done to it, it stays
    if (m instanceof AbstractNautilus) m.data.persistent = true;
    // Mob.checkAndHandleImportantInteractions and NameTagItem.interactLivingEntity: a name tag with a name names the mob, which
    // then never despawns
    if (held?.id === 'name_tag' && held.name !== undefined && m.alive) {
      m.data.customName = held.name; m.data.persistent = true;
      if (!sv.creative) sv.consumeHeld();
      return true;
    }
    // ArmorStand.interact: with an empty hand what is where it was clicked comes off, an item goes to its slot
    if (m instanceof ArmorStand) {
      if (sv.spectator) return true;
      const r = m.interactAt(held ?? null, g.mobHitY - m.y, sv.creative, (st) => { sv.inv.items[sv.inv.heldSlot] = st && st.count > 0 ? st : null; });
      if (r !== null) return r;
    }
    if (!held || g.itemData.get(held.id, 'entity_data') === undefined) { const r = this.leashInteract(m); if (r !== null) return r; }
    // Allay.mobInteract: an item for it to fetch more of, taken back with an empty hand; amethyst for a dancing one
    if (m instanceof Allay && m.alive) {
      const r = m.interactWith(held ?? null, sv.inv.hand === 0, (st) => { sv.inv.add(st); });
      if (r === 'consume' && !sv.creative) sv.consumeHeld();
      if (r) return true;
    }
    // CopperGolem.mobInteract: an empty hand takes what it carries; shears take its poppy; honeycomb waxes it, an axe takes the
    // wax off or scrapes it back a stage
    if (m instanceof CopperGolem && m.alive) {
      const r = m.interactWith(held ?? null, !!held && sv.items.inTag(held.id, 'axes'), [g.player.x, g.player.y, g.player.z]);
      if (r === 'shear') { g.vibes.post('shear', m.x, m.y, m.z, this.player); if (!sv.creative) sv.damageHeld(1); return true; }
      if (r === 'wax') { if (!sv.creative) sv.consumeHeld(); return true; }
      if (r === 'unwax' || r === 'scrape') { if (!sv.creative) sv.damageHeld(1); return true; }
      if (r === 'take') return true;
    }
    // SulfurCube.mobInteract: slime balls grow a young one; a grown one that is lit pays no heed; flint and steel or a fire
    // charge light the TNT in it, shears take its block out, a swallowable block goes in, an empty bucket takes it along
    if (m instanceof SulfurCube && m.alive) {
      const r = m.interactWith(held ?? null);
      if (r === 'feed' || r === 'swallow') { if (!sv.creative) sv.consumeHeld(); return true; }
      // (26.4: with the sound of what lit it, at its block: FlintAndSteelItem.playSound or FireChargeItem.playSound)
      if (r === 'light') {
        const at: [number, number, number] = [Math.floor(m.x) + 0.5, Math.floor(m.y) + 0.5, Math.floor(m.z) + 0.5], R = g.sim.random;
        if (held!.id === 'flint_and_steel') g.sounds.play('item.flintandsteel.use', 1, Math.fround(R.nextFloat() * 0.4 + 0.8), at, 'player');
        else g.sounds.play('item.firecharge.use', 1, Math.fround(Math.fround(R.nextFloat() - R.nextFloat()) * 0.2 + 1), at, 'block');
        if (!sv.creative) { if (held!.id === 'flint_and_steel') sv.damageHeld(1); else sv.consumeHeld(); }
        return true;
      }
      if (r === 'disabled') { g.overlayMessage(g.uiAssets.tr('block.minecraft.tnt.disabled')); return false; }
      if (r === 'shear') { g.vibes.post('shear', m.x, m.y, m.z, this.player); if (!sv.creative) sv.damageHeld(1); return true; }
      if (r === 'bucket') {
        // Bucketable.bucketMobPickup (ItemUtils.createFilledResult without the creative limit: a creative player keeps the
        // bucket and gets the full one too)
        m.playSound('item.bucket.fill_sulfur_cube', 1, 1);
        const full: ItemStack = { id: 'sulfur_cube_bucket', count: 1, mob: m.bucketData() };
        g.advancements.itemOnly('filled_bucket', full);
        g.itemUse.fillResult(full, false);
        m.removed = true;
        return true;
      }
      if (r === 'pass') return false;
    }
    if ((m.def.type === 'sheep' || m.def.type === 'bogged') && held?.id === 'shears') {
      if (!this.shear(m)) return false;
      g.vibes.post('shear', m.x, m.y, m.z, this.player);
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    // Sheep.mobInteract (26.4): a dye of sheep_wool_dyes colours the wool of one that is not shorn, with the dye's sound (and is
    // used up even in creative: ItemStack.shrink); the colour it already has takes the click and nothing more
    if (m.def.type === 'sheep' && held && sv.items.inTag(held.id, 'sheep_wool_dyes') && m.alive && !m.data.sheared) {
      const dye = g.itemData.get(held.id, 'dye') as string | undefined;
      if (dye && dye !== (m.data.color ?? 'white')) {
        g.sounds.play('item.dye.use', 1, 1, [m.x, m.y, m.z], 'player');
        m.data.color = dye;
        if (--held.count <= 0) sv.inv.items[sv.inv.heldSlot] = null;
      }
      return true;
    }
    // MushroomCow.mobInteract: a bowl fills with stew (a suspicious one with what a brown one was fed, which it then forgets);
    // shears take the mushrooms and leave a plain cow; a brown one eats a flower when it has not one in it already
    if (m.def.type === 'mooshroom' && !m.baby && held?.id === 'bowl') {
      const fed = m.data.stew as StewEffect[] | undefined, st: ItemStack = { id: fed ? 'suspicious_stew' : 'mushroom_stew', count: 1 };
      if (fed) { setStewEffects(st, fed); m.data.stew = undefined; }
      m.playSound(fed ? 'entity.mooshroom.suspicious_milk' : 'entity.mooshroom.milk', 1, 1);
      // (ItemUtils.createFilledResult: in creative one more only when there is none like it)
      if (sv.creative) { if (!sv.inv.items.some((s) => s && this.game.survival.items.same(s, st))) sv.inv.add(st); }
      else { sv.consumeHeld(); if (!sv.inv.held) sv.inv.items[sv.inv.heldSlot] = st; else if (!sv.inv.add(st)) sv.throwItem(st); }
      return true;
    }
    if (m.def.type === 'mooshroom' && !m.baby && m.data.variant === 'brown' && held && FLOWER_STEW[held.id]) {
      if (m.data.stew) for (let i = 0; i < 2; i++) this.world.particle('smoke', m.x + m.rnd.gaussian() * 0.5, m.y + m.height * 0.5, m.z + m.rnd.gaussian() * 0.5, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2);
      else {
        if (!sv.creative) sv.consumeHeld();
        for (let i = 0; i < 4; i++) this.world.particle('effect', m.x + m.rnd.gaussian() * 0.5, m.y + m.height * 0.5, m.z + m.rnd.gaussian() * 0.5, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2, m.rnd.gaussian() * 0.2, [1, 1, 1]);
        m.data.stew = [{ ...FLOWER_STEW[held.id] }];
        m.playSound('entity.mooshroom.eat', 2, 1);
      }
      return true;
    }
    if (m.def.type === 'mooshroom' && !m.baby && held?.id === 'shears') {
      this.shear(m); g.vibes.post('shear', m.x, m.y, m.z, this.player);
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    // Tadpole.mobInteract: a slimeball makes it grow sooner (not while it is held young)
    if (m instanceof Tadpole && held && sv.items.inTag(held.id, 'frog_food') && m.feed()) { if (!sv.creative) sv.consumeHeld(); return true; }
    // Panda.mobInteract: frightened it pays no heed, lying on its back it gets up; bamboo grows a young one, makes a grown one
    // fall in love, or else it sits down and eats it; a golden dandelion works on a young one only past all that (spawn eggs as ever)
    if (m instanceof Panda && (!held || g.itemData.get(held.id, 'entity_data') === undefined)) {
      const r = m.interactWith(held ?? null, sv.creative);
      if (r === 'consume' && !sv.creative) sv.consumeHeld();
      if (r !== 'pass' || held?.id !== 'golden_dandelion' || m.scared) return r !== 'pass';
    }
    // AgeableMob.canUseGoldenDandelion and setAgeLocked: a golden dandelion holds a young one young, or lets it grow again
    if (held?.id === 'golden_dandelion' && m.alive && m.canAgeLock() && (m instanceof Tadpole || m.baby)) {
      m.toggleAgeLock();
      if (!sv.creative) sv.consumeHeld();
      g.sounds.play(m.data.ageLocked ? 'item.golden_dandelion.use' : 'item.golden_dandelion.unuse', 1, 1, [Math.floor(m.x) + 0.5, Math.floor(m.y) + 0.5, Math.floor(m.z) + 0.5]);
      return true;
    }
    // Creeper.mobInteract: flint and steel or a fire charge (creeper_igniters) lights it, with the item's sound; the charge is
    // used up and the flint and steel wears (not in creative)
    if (m.def.type === 'creeper' && held && sv.items.inTag(held.id, 'creeper_igniters')) {
      g.sounds.play(held.id === 'fire_charge' ? 'item.firecharge.use' : 'item.flintandsteel.use', 1, Math.random() * 0.4 + 0.8, [m.x, m.y, m.z]);
      m.data.ignited = true;
      if (sv.items.damageable(held)) sv.damageHeld(1); else sv.consumeHeld();
      return true;
    }
    // Armadillo.mobInteract: a brush takes a scute off a grown one (and wears down by 16); rolled up, it takes nothing
    if (m instanceof Armadillo) {
      if (held?.id === 'brush' && m.brushOffScute()) { if (!sv.creative) sv.damageHeld(16); return true; }
      if (m.scared) return false;
    }
    // Cow.mobInteract and Goat.mobInteract: a bucket fills with milk (the sound at the player); ItemUtils.createFilledResult
    // keeps a creative player's bucket and gives them a milk bucket if they have none
    if ((m.def.type === 'cow' || m.def.type === 'mooshroom' || m instanceof Goat) && held?.id === 'bucket' && !m.baby) {
      g.sounds.play(m instanceof Goat ? m.milkingSound() : 'entity.cow.milk', 1, 1, [g.player.x, g.player.y, g.player.z]);
      const milk: ItemStack = { id: 'milk_bucket', count: 1 };
      if (sv.creative) { if (!sv.inv.items.some((s) => s && s.id === 'milk_bucket')) sv.inv.add(milk); }
      else { sv.consumeHeld(); if (!sv.inv.held) sv.inv.items[sv.inv.heldSlot] = milk; else if (!sv.inv.add(milk)) sv.throwItem(milk); }
      return true;
    }
    // Bucketable.bucketMobPickup: a water bucket scoops up a fish, with its health and look (ItemUtils.createFilledResult)
    const bucket = held?.id === 'water_bucket' && m.alive ? Object.keys(FISH_BUCKETS).find((k) => FISH_BUCKETS[k] === m.def.type) : undefined;
    if (bucket) {
      m.playSound('item.bucket.fill_' + (BUCKET_SOUNDS[m.def.type] ?? 'fish'), 1, 1);
      // (Tadpole.saveToBucketTag: how old it is and whether it is held young; Axolotl.saveToBucketTag: the same, and how long
      // it still rests from hunting)
      const d = m.data, now = this.world.gameTime(), st: ItemStack = { id: bucket, count: 1, mob: { health: m.health, ...(d.variant ? { variant: d.variant } : {}), ...(d.pattern ? { pattern: d.pattern, base: d.base, patternColor: d.patternColor } : {}), ...(m instanceof Tadpole ? { age: m.tadAge, ageLocked: m.ageLocked } : {}), ...(m instanceof Axolotl ? { age: m.age, ageLocked: !!d.ageLocked, ...((d.huntUntil ?? 0) > now ? { hunt: d.huntUntil - now } : {}) } : {}) } };
      // Bucketable.bucketMobPickup: FILLED_BUCKET with the bucket of the mob
      g.advancements.itemOnly('filled_bucket', st);
      if (sv.creative) { if (!sv.inv.items.some((s) => s && s.id === bucket)) sv.inv.add(st); }
      else { sv.consumeHeld(); if (!sv.inv.held) sv.inv.items[sv.inv.heldSlot] = st; else if (!sv.inv.add(st)) sv.throwItem(st); }
      m.removed = true;
      return true;
    }
    // Entity.interact: shears take off a mount's armour, then its saddle (Mob.attemptToShearEquipment)
    if (m instanceof Horse && held?.id === 'shears' && !g.input.shift) {
      const st = m.shearEquipment(sv.creative);
      // (Mob.shearItem: GameEvent.SHEAR)
      if (st) { g.advancements.itemEntity('player_sheared_equipment', st, g.advancements.mobEnt(m)); sv.entities.spawn(m.x, m.y + (m.def.seat ?? 0), m.z, st); g.vibes.post('shear', m.x, m.y, m.z, this.player); this.interactQuiet = true; if (!sv.creative) sv.damageHeld(1); return true; }
    }
    // Mob.attemptToShearEquipment: shears take a pig's or strider's saddle off
    if (m instanceof SteerableMob && held?.id === 'shears' && m.saddled && !g.input.shift && (sv.creative || !sv.ench.has(m.data.saddle, 'prevent_armor_change'))) {
      const st = m.data.saddle; m.data.saddle = undefined;
      g.advancements.itemEntity('player_sheared_equipment', st, g.advancements.mobEnt(m));
      sv.entities.spawn(m.x, m.y + 1, m.z, st); m.playSound('item.saddle.unequip', 1, 1);
      g.vibes.post('shear', m.x, m.y, m.z, this.player); this.interactQuiet = true;
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    // Mob.attemptToShearEquipment: shears take a happy ghast's harness off (not while it carries someone); it lands where its
    // riders sit
    if (m instanceof HappyGhast && held?.id === 'shears' && m.canShearHarness() && !g.input.shift) {
      const st = m.harness!; m.data.body = undefined;
      sv.entities.spawn(m.x, m.y + 4, m.z, st); m.playSound('entity.happy_ghast.unequip', 1, 1);
      g.vibes.post('shear', m.x, m.y, m.z, this.player); this.interactQuiet = true;
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    // Mob.attemptToShearEquipment: shears take a nautilus's armour off, then its saddle (not while it carries someone)
    // (what can be sheared, in the slot it is made for, not held on by Curse of Binding but in creative; 26.4: its shearing
    // sound if it has one)
    const shearable = (n: AbstractNautilus, i: number) => {
      const st = n.equip[i], e = st ? (g.itemData.get(st.id, 'equippable') as { can_be_sheared?: boolean; slot?: string; shearing_sound?: string } | undefined) : undefined;
      return st && e?.can_be_sheared && e.slot === (i === 1 ? 'body' : 'saddle') && (sv.creative || !sv.ench.has(st, 'prevent_armor_change')) ? e : null;
    };
    if (m instanceof AbstractNautilus && held?.id === 'shears' && !m.isVehicle && !g.input.shift && (shearable(m, 1) || shearable(m, 0))) {
      const slot = shearable(m, 1) ? 1 : 0, e = shearable(m, slot)!, st = m.equip[slot]!; m.equip[slot] = null;
      if (!sv.creative) sv.damageHeld(1);
      sv.entities.spawn(m.x, m.y + (m.baby ? 0.5 : 1.1375), m.z, st);
      if (e.shearing_sound) m.playSound(e.shearing_sound.replace('minecraft:', ''), 1, 1);
      g.vibes.post('shear', m.x, m.y, m.z, this.player); this.interactQuiet = true;
      return true;
    }
    // AbstractNautilus.mobInteract (a fish bucket fed to it leaves a water bucket: usePlayerItem, ItemUtils.createFilledResult)
    if (m instanceof AbstractNautilus) {
      const r = m.interactWith(held ?? null, g.input.shift, () => g.mounts.openNautilus(m), () => { if (!m.isVehicle) g.mounts.ride(m); });
      if (r === 'consume' && !sv.creative) sv.consumeHeld();
      if (r === 'bucket') {
        const water: ItemStack = { id: 'water_bucket', count: 1 };
        if (sv.creative) { if (!sv.inv.items.some((q) => q && q.id === 'water_bucket')) sv.inv.add(water); }
        else { sv.consumeHeld(); if (!sv.inv.held) sv.inv.items[sv.inv.heldSlot] = water; else if (!sv.inv.add(water)) sv.throwItem(water); }
      }
      if (r !== 'pass') return true;
    }
    // HappyGhast.mobInteract: a harness goes onto a grown one without one; a harnessed one is ridden unless the player sneaks;
    // a snowball makes a ghastling grow (Animal.mobInteract), and a grown one takes it without anything happening
    if (m instanceof HappyGhast) {
      if (held && m.canHarness(held.id)) { m.putHarness(held); if (!sv.creative) sv.consumeHeld(); return true; }
      if (!m.baby && m.harness && !g.input.shift) return m.ridden ? true : g.mounts.ride(m);
      if (held && sv.items.inTag(held.id, 'happy_ghast_food')) { if (m.interact(held.id) && !sv.creative) sv.consumeHeld(); return true; }
    }
    // Pig.mobInteract and Strider.mobInteract: a saddled one is ridden (not with its food in hand, not while sneaking); its
    // food breeds it as for any animal (a strider eats it with a sound of its own); a saddle goes onto a grown one
    if (m instanceof SteerableMob) {
      const food = !!held && this.world.inTag(held.id, m.def.food);
      if (!food && m.saddled && !m.ridden && !g.input.shift) return g.mounts.ride(m);
      if (m.interact(held?.id ?? null)) {
        if (food && m.def.type === 'strider') m.playSound('entity.strider.eat', 1, 1 + (m.rnd.float() - m.rnd.float()) * 0.2);
        if (!sv.creative) sv.consumeHeld();
        return true;
      }
      if (held?.id === 'saddle' && m.canSaddle()) { m.putSaddle(held); if (!sv.creative) sv.consumeHeld(); return true; }
    }
    // Wolf.mobInteract: taming, feeding, collars, sitting down
    // Mob.attemptToShearEquipment: shears take a tame wolf's armour off
    if (m instanceof Wolf && held?.id === 'shears' && m.tame && !g.input.shift) {
      const st = m.shearArmor(sv.creative);
      if (st) { g.advancements.itemEntity('player_sheared_equipment', st, g.advancements.mobEnt(m)); sv.entities.spawn(m.x, m.y + 0.81875, m.z, st); g.vibes.post('shear', m.x, m.y, m.z, this.player); this.interactQuiet = true; if (!sv.creative) sv.damageHeld(1); return true; }
    }
    if (m instanceof Wolf) { const r = m.interactWith(held?.id ?? null, held ?? null); if (r) { if (r === 'used' && !sv.creative) sv.consumeHeld(); return true; } }
    // SnowGolem.mobInteract: shears take its pumpkin off
    if (m instanceof SnowGolem && held?.id === 'shears') {
      if (!this.shear(m)) return false;
      g.vibes.post('shear', m.x, m.y, m.z, this.player);
      if (!sv.creative) sv.damageHeld(1);
      return true;
    }
    // ZombieVillager.mobInteract: a golden apple cures one that is weakened (and is kept otherwise)
    if (m.def.type === 'zombie_villager' && held?.id === 'golden_apple' && m.alive) {
      if (m.effects.has('weakness') && m.data.cure === undefined) { if (!sv.creative) sv.consumeHeld(); startCure(m); }
      return true;
    }
    // IronGolem.mobInteract: an iron ingot mends it
    if (m instanceof IronGolem && held?.id === 'iron_ingot') {
      if (!m.repair()) return false;
      if (!sv.creative) sv.consumeHeld();
      return true;
    }
    // WanderingTrader.mobInteract
    if (m instanceof WanderingTrader && held?.id !== 'villager_spawn_egg' && m.alive && !m.trading) {
      sv.stats.custom('talked_to_villager');
      if (m.offers.length) g.openTrading(m);
      return true;
    }
    // Villager.mobInteract: a young one only shakes its head, a villager without trades too; else the trading screen
    if (m instanceof Villager && held?.id !== 'villager_spawn_egg' && m.alive && !m.trading && !m.sleeping) {
      if (m.baby) { m.setUnhappy(); return true; }
      const none = m.offers.length === 0;
      sv.stats.custom('talked_to_villager');
      if (none) { m.setUnhappy(); return true; }
      g.openTrading(m);
      return true;
    }
    // Mob.checkAndHandleImportantInteractions: its own spawn egg makes a young one (of the kinds that have young)
    const egg = held ? g.itemData.get(held.id, 'entity_data')?.id : undefined;
    if (egg !== undefined) {
      if (String(egg).replace(/^minecraft:/, '') !== m.def.type || (m.def.monster && !zombieKind(m.def))) return false;
      // Parrot.getBreedOffspring: parrots have no young
      if (m instanceof Parrot) return false;
      const child = this.spawn(m.def.type, m.x, m.y, m.z, true, 0);
      // (Panda.getBreedOffspring with itself as the partner: the young one takes after it)
      if (child instanceof Panda) child.setGeneFromParents(m as Panda, m as Panda);
      if (child && !sv.creative) sv.consumeHeld();
      return !!child;
    }
    // Parrot.mobInteract: seeds to tame it, a cookie, sitting down
    if (m instanceof Parrot) {
      const r = m.interactWith(held?.id ?? null);
      if (r === 'used' && !sv.creative) sv.consumeHeld();
      return r !== null;
    }
    // Cat.mobInteract (collar, healing, taming, sitting) and Ocelot.mobInteract (trust); else breeding as for any animal
    if (m instanceof Cat || m instanceof Ocelot) {
      const r = m.interactWith(held?.id ?? null);
      if (r === 'used') { if (!sv.creative) sv.consumeHeld(); return true; }
      if (r === 'kept') return true;
    }
    // AbstractHorse.mobInteract: feeding, rearing, a chest, the inventory, a saddle or armour, else getting on
    if (m instanceof Horse) {
      const r = m.interactWith(held ?? null, g.input.shift);
      if (r === 'consume') { if (!sv.creative) sv.consumeHeld(); return true; }
      if (r === 'inventory') { g.mounts.openInventory(m); return true; }
      if (r === 'mount') return g.mounts.mount(m);
      return r === 'done';
    }
    if (m.interact(held?.id ?? null)) {
      // Axolotl.usePlayerItem: a bucket of tropical fish comes back with the water (ItemUtils.createFilledResult)
      if (m instanceof Axolotl && held?.id === 'tropical_fish_bucket') {
        const wb: ItemStack = { id: 'water_bucket', count: 1 };
        if (sv.creative) { if (!sv.inv.items.some((s) => s && s.id === 'water_bucket')) sv.inv.add(wb); }
        else { sv.consumeHeld(); if (!sv.inv.held) sv.inv.items[sv.inv.heldSlot] = wb; else if (!sv.inv.add(wb)) sv.throwItem(wb); }
      } else if (!sv.creative) sv.consumeHeld();
      return true;
    }
    return false;
  }

  /** Entity.saveWithoutId and Passengers: a mob's riders are saved inside it, and get back on when it is loaded */
  save(): unknown[] {
    const keep = (m: Mob) => m.alive || (m.def.type === 'ender_dragon' && !m.removed);
    // (a mob in a boat is saved with the boat)
    return this.list.filter((m) => keep(m) && !(m.vehicle instanceof Mob && keep(m.vehicle)) && !this.game.boats?.carries(m)).map((m) => this.saveOne(m));
  }
  /** one mob as it is saved, with its riders inside it */
  saveOne(m: Mob): any {
    const keep = (q: Mob) => q.alive || (q.def.type === 'ender_dragon' && !q.removed);
    const o = m.save(), ps = m.riders.filter(keep); if (ps.length) o.ps = ps.map((r) => this.saveOne(r)); return o;
  }
  load(list: unknown) {
    for (const m of this.list) m.silence();
    this.list = [];
    if (!Array.isArray(list)) return;
    for (const o of list as any[]) this.restoreWithRiders(o);
  }
  private restoreWithRiders(o: any): Mob | null {
    const m = this.restore(o); if (!m) return null;
    this.list.push(m);
    for (const p of Array.isArray(o.ps) ? o.ps : []) { const r = this.restoreWithRiders(p); if (r) this.ride(r, m, false); }
    return m;
  }
  /** a saved mob back in the world (a bee out of its hive) */
  fromSaved(o: any): Mob | null { const m = this.restore(o); if (m) this.list.push(m); return m; }
  /** a saved mob with its riders back in the world (the passenger of a boat) */
  restoreSaved(o: any): Mob | null { return this.restoreWithRiders(o); }
  /** a mob as it was saved (EntityType.create from its tag) */
  private restore(o: any): Mob | null {
    const def = this.defs[o?.t]; if (!def || !Array.isArray(o.p)) return null;
    const m = this.make(def); m.setPos(o.p[0], o.p[1], o.p[2]); m.setRot(o.r ?? 0); m.health = o.h ?? def.maxHealth; m.age = o.a ?? 0; m.data = o.d ?? {};
    // what it carried; skeletons saved before they had bows get one
    m.hand = typeof o.i === 'string' ? o.i : def.type === 'skeleton' && !('i' in o) ? 'bow' : null; m.fireTicks = o.f ?? 0; m.effects.load(o.e);
    // Raider.readAdditionalSaveData: back into its raid
    this.game.raids.restoreRaider(m);
    return m;
  }

  // ---------------- parrots on the shoulders (ServerPlayer.setEntityOnShoulder, handleShoulderEntities, removeEntitiesOnShoulder)
  /** setEntityOnShoulder: not while riding, off the ground or in water; the left shoulder first. The parrot is saved and leaves the world */
  private sitOnShoulder(m: Mob): boolean {
    const g = this.game, p = g.player, sv = g.survival, sh = sv.shoulder;
    if (p.vehicle || !p.onGround || p.inWater) return false;
    const i = !sh[0] ? 0 : !sh[1] ? 1 : -1; if (i < 0) return false;
    sh[i as 0 | 1] = m.save(); sv.shoulderSince = g.gameTime; m.removed = true;
    return true;
  }
  /** removeEntitiesOnShoulder: once they have sat for a second, the parrots hop off just above the player */
  releaseShoulders() {
    const g = this.game, sv = g.survival, sh = sv.shoulder, p = g.player;
    if (!(sv.shoulderSince + 20 < g.gameTime)) return;
    for (let i = 0; i < 2; i++) {
      const o = sh[i]; sh[i] = null;
      const m = o ? this.restore(o) : null; if (!m) continue;
      m.setPos(p.x, p.y + Math.fround(0.7), p.z); this.list.push(m);
    }
  }
  /** handleShoulderEntities: now and then a call or an imitation from each; a fall, water, flight or sleep sends them off */
  private shoulderTick() {
    const g = this.game, sv = g.survival, sh = sv.shoulder, p = g.player;
    if (!sh || (!sh[0] && !sh[1])) return;
    const r = { int: (n: number) => Math.floor(Math.random() * n), float: () => Math.fround(Math.random()) };
    for (let i = 0; i < 2; i++) {
      if (!sh[i] || sh[i].t !== 'parrot' || r.int(200) !== 0) continue;
      if (!imitateNearby(this.world, r, p.box(), p.x, p.y, p.z)) { const s = parrotAmbient(r, this.world.difficulty() === 0); if (s) this.world.sound(s, p.x, p.y, p.z, 1, parrotPitch(r)); }
    }
    if (p.fallDistance > 0.5 || p.inWater || p.flying || g.sleep.sleeping) this.releaseShoulders();
  }
  /**
   * GameEventDispatcher.post for the listeners mobs carry: allays hear note blocks (as vibrations) and dance to jukeboxes
   * (jukebox_play comes every second while a song plays)
   */
  gameEvent(event: string, x: number, y: number, z: number) {
    for (const m of this.list) if (!m.removed && m instanceof Allay) m.onGameEvent(event, x, y, z);
  }
  /**
   * VibrationSystem.Listener.isOccluded: from the middle of the source block to the middle of the listener's, nudged a hair
   * towards each of the six sides, every line meets wool (BlockGetter.isBlockInLine with occludes_vibration_signals)
   */
  vibrationOccluded(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const w = this.world, fx = Math.floor(x0) + 0.5, fy = Math.floor(y0) + 0.5, fz = Math.floor(z0) + 0.5, tx = Math.floor(x1) + 0.5, ty = Math.floor(y1) + 0.5, tz = Math.floor(z1) + 0.5;
    const wool = (x: number, y: number, z: number) => w.blockTag(w.getState(x, y, z), 'occludes_vibration_signals');
    for (const [ox, oy, oz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) {
      const e = Math.fround(1.0e-5);
      if (!blockInLine(fx + ox * e, fy + oy * e, fz + oz * e, tx, ty, tz, wool)) return false;
    }
    return true;
  }
  /** LevelEventHandler.notifyNearbyEntities: the mobs within three blocks of a jukebox hear a song start or stop */
  recordNearby(x: number, y: number, z: number, playing: boolean) {
    for (const m of this.list) {
      const b = m.box();
      if (!m.removed && b[3] > x - 3 && b[0] < x + 4 && b[4] > y - 3 && b[1] < y + 4 && b[5] > z - 3 && b[2] < z + 4) (m as Parrot).setRecordPlayingNearby?.(x, y, z, playing);
    }
  }
}

/**
 * BlockGetter.traverseBlocks: the blocks a line passes through, from the one it starts in (nudged a hair along the line at
 * both ends), until one is found
 */
function blockInLine(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, hit: (x: number, y: number, z: number) => boolean): boolean {
  if (x0 === x1 && y0 === y1 && z0 === z1) return false;
  const lerp = (t: number, a: number, b: number) => a + t * (b - a);
  const tx = lerp(-1.0e-7, x1, x0), ty = lerp(-1.0e-7, y1, y0), tz = lerp(-1.0e-7, z1, z0), fx = lerp(-1.0e-7, x0, x1), fy = lerp(-1.0e-7, y0, y1), fz = lerp(-1.0e-7, z0, z1);
  let bx = Math.floor(fx), by = Math.floor(fy), bz = Math.floor(fz);
  if (hit(bx, by, bz)) return true;
  const dx = tx - fx, dy = ty - fy, dz = tz - fz, sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
  const tdx = sx === 0 ? Number.MAX_VALUE : sx / dx, tdy = sy === 0 ? Number.MAX_VALUE : sy / dy, tdz = sz === 0 ? Number.MAX_VALUE : sz / dz;
  const frac = (v: number) => v - Math.floor(v);
  let ax = tdx * (sx > 0 ? 1 - frac(fx) : frac(fx)), ay = tdy * (sy > 0 ? 1 - frac(fy) : frac(fy)), az = tdz * (sz > 0 ? 1 - frac(fz) : frac(fz));
  for (let guard = 0; guard < 1024 && (ax <= 1 || ay <= 1 || az <= 1); guard++) {
    if (ax < ay) { if (ax < az) { bx += sx; ax += tdx; } else { bz += sz; az += tdz; } }
    else if (ay < az) { by += sy; ay += tdy; } else { bz += sz; az += tdz; }
    if (hit(bx, by, bz)) return true;
  }
  return false;
}
