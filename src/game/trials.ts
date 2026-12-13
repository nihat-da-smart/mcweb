// Trial spawners and vaults (TrialSpawner with its states, data and configurations; VaultBlockEntity with its server,
// shared and client data), the ominous trials they turn into for a player with Trial Omen, and the ominous item spawners
// (OminousItemSpawner) that drop potions and charges on the fighters of an ominous trial.
//
// A trial spawner waits for players it can see within fourteen blocks, then sends its mobs (more for more players) a few
// at a time. Once all are dead it opens its shutter and ejects a reward for every player who took part, then cools down
// for half an hour. A vault takes a trial key (an ominous one for an ominous vault) once from each player and ejects its
// loot one item at a time; it shows the kind of thing it holds while someone is near.
import { randomUuid } from './cmd/ents';
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { ItemStack } from './items';
import type { Mob } from './mobs/entity';
import { clipLine, noCollision } from './mobs/physics';
import { Pose } from '../engine/pose';
import { sampleFloat } from '../gen/providers';

const f = Math.fround;
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** the one player of this game, as the uuids the vanilla data keeps */
const PLAYER = 'player';
type W<T> = { data: T; weight: number };
/** SpawnData: the entity to spawn, the light it may spawn in, and the equipment it gets */
interface SpawnData { entity: Record<string, any>; custom_spawn_rules?: { block_light_limit?: any; sky_light_limit?: any }; equipment?: { loot_table: string; slot_drop_chances?: number | Record<string, number> } }
/** TrialSpawnerConfig */
export interface TrialConfig {
  spawnRange: number; totalMobs: number; simultaneousMobs: number; totalPerPlayer: number; simultaneousPerPlayer: number; ticksBetweenSpawn: number;
  potentials: W<SpawnData>[]; eject: W<string>[]; ominousItems: string;
}
/** TrialSpawner (the configurations and what TrialSpawnerStateData keeps), in the block entity */
export interface TrialData {
  /** the normal and the ominous configuration: a key of the trial_spawner registry or one written out */
  normal: unknown; ominous: unknown;
  /** target_cooldown_length and required_player_range */
  cooldownLength: number; range: number;
  /** registered_players and current_mobs (the uuids of the mobs it sent) */
  players: string[]; mobs: string[];
  cooldownEndsAt: number; nextMobSpawnsAt: number; total: number;
  /** spawn_data: what comes next; ejecting_loot_table: the reward of this round */
  next: SpawnData | null; ejecting: string | null;
}
/** VaultBlockEntity: its config, VaultServerData and VaultSharedData */
export interface VaultData {
  lootTable: string; activation: number; deactivation: number; key: ItemStack | null; displayTable: string | null;
  rewarded: string[]; resumesAt: number; toEject: ItemStack[]; ejections: number; lastFail: number;
  display: ItemStack | null; connected: string[]; particlesRange: number;
}
/** OminousItemSpawner: an item that appears over a fighter and drops (or is shot down) when its time comes */
export interface ItemSpawner { x: number; y: number; z: number; item: ItemStack | null; spawnAt: number; tickCount: number; dead: boolean }

const DEFAULT_EJECT: W<string>[] = [{ data: 'spawners/trial_chamber/consumables', weight: 1 }, { data: 'spawners/trial_chamber/key', weight: 1 }];
/** WeightedList.getRandom */
function pick<T>(list: W<T>[]): T | null {
  let total = 0; for (const e of list) total += e.weight; if (total <= 0) return null;
  let i = Math.floor(Math.random() * total);
  for (const e of list) { i -= e.weight; if (i < 0) return e.data; }
  return null;
}
/** BlockPos.asLong */
const posLong = (x: number, y: number, z: number) => BigInt.asIntN(64, (BigInt(x & 0x3ffffff) << 38n) | (BigInt(z & 0x3ffffff) << 12n) | BigInt(y & 0xfff));
/** the triangle distribution of RandomSource.triangle */
const tri = (mode: number, dev: number) => mode + dev * (Math.random() - Math.random());
/** an inclusive int range as data writes it (a number, or min_inclusive and max_inclusive) */
const range = (r: any, lo: number, hi: number): [number, number] => (typeof r === 'number' ? [r, r] : r && typeof r === 'object' ? [r.min_inclusive ?? lo, r.max_inclusive ?? hi] : [lo, hi]);

interface SpinState { spin: number; oSpin: number; display: Mob | null; displayKey: string; dispensing: W<ItemStack>[] | null }

export class Trials {
  private client = new WeakMap<BlockEntity, SpinState>();
  private vaultSpin = new WeakMap<BlockEntity, { spin: number; oSpin: number }>();
  private configs = new Map<string, TrialConfig>();
  /** the ominous item spawners in the world */
  itemSpawners: ItemSpawner[] = [];
  private pose = new Pose();
  constructor(private g: Game) {}

  // ---------------- data
  static createTrial(nbt: any = {}): TrialData {
    const n = nbt && typeof nbt === 'object' ? nbt : {};
    return { normal: n.normal_config ?? null, ominous: n.ominous_config ?? null, cooldownLength: n.target_cooldown_length ?? 36000, range: Math.min(Math.max(n.required_player_range ?? 14, 1), 128), players: [], mobs: [], cooldownEndsAt: 0, nextMobSpawnsAt: 0, total: 0, next: null, ejecting: null };
  }
  static createVault(nbt: any = {}): VaultData {
    const c = nbt?.config ?? {}, key = c.key_item;
    return {
      lootTable: short(String(c.loot_table ?? 'chests/trial_chambers/reward')), activation: c.activation_range ?? 4, deactivation: c.deactivation_range ?? 4.5,
      key: key === undefined ? { id: 'trial_key', count: 1 } : key && typeof key.id === 'string' ? { id: short(key.id), count: key.count ?? 1 } : null,
      displayTable: c.override_loot_table_to_display ? short(String(c.override_loot_table_to_display)) : null,
      rewarded: [], resumesAt: 0, toEject: [], ejections: 0, lastFail: 0, display: null, connected: [], particlesRange: c.deactivation_range ?? 4.5,
    };
  }
  trial(e: BlockEntity): TrialData { return (e.trial ??= Trials.createTrial()); }
  vault(e: BlockEntity): VaultData { return (e.vault ??= Trials.createVault()); }
  /** a TrialSpawnerConfig from the registry or written out, with the defaults of TrialSpawnerConfig.Builder where unset */
  config(ref: unknown): TrialConfig {
    const key = typeof ref === 'string' ? short(ref) : ref ? JSON.stringify(ref) : '';
    let c = this.configs.get(key); if (c) return c;
    const raw = typeof ref === 'string' ? this.g.survival.gameData.trialSpawners?.[short(ref)] : ref, j: any = raw && typeof raw === 'object' ? raw : {};
    const sd = (d: any): SpawnData => ({ entity: d?.entity ?? {}, custom_spawn_rules: d?.custom_spawn_rules, equipment: d?.equipment ? { loot_table: short(String(d.equipment.loot_table)), slot_drop_chances: d.equipment.slot_drop_chances } : undefined });
    c = {
      spawnRange: j.spawn_range ?? 4, totalMobs: f(j.total_mobs ?? 6), simultaneousMobs: f(j.simultaneous_mobs ?? 2), totalPerPlayer: f(j.total_mobs_added_per_player ?? 2),
      simultaneousPerPlayer: f(j.simultaneous_mobs_added_per_player ?? 1), ticksBetweenSpawn: j.ticks_between_spawn ?? 40,
      potentials: Array.isArray(j.spawn_potentials) ? j.spawn_potentials.map((e: any) => ({ data: sd(e.data), weight: e.weight ?? 1 })) : [],
      eject: Array.isArray(j.loot_tables_to_eject) ? j.loot_tables_to_eject.map((e: any) => ({ data: short(String(e.data)), weight: e.weight ?? 1 })) : DEFAULT_EJECT,
      ominousItems: short(String(j.items_to_drop_when_ominous ?? 'spawners/trial_chamber/items_to_drop_when_ominous')),
    };
    this.configs.set(key, c); return c;
  }
  /** TrialSpawner.activeConfig */
  private active(d: TrialData, ominous: boolean): TrialConfig { return this.config(ominous ? d.ominous : d.normal); }
  private blockState(e: BlockEntity): number { return this.g.world.getState(e.x, e.y, e.z); }
  private prop(e: BlockEntity, p: string): string | undefined { return this.g.blocks.get(this.blockState(e), p); }
  private setProp(e: BlockEntity, p: string, v: string) {
    const s = this.blockState(e), n = this.g.blocks.with(s, p, v);
    if (n !== s) this.g.sim.setBlock(e.x, e.y, e.z, n, 3);
    this.g.world.markUnsaved(e.x, e.z);
  }
  private event(type: number, x: number, y: number, z: number, data: number) { this.levelEvent(type, x, y, z, data); }
  private now(): number { return this.g.gameTime; }
  /** the mobs a trial spawner sent, found again by their uuids */
  private mobOf(uuid: string): Mob | null { for (const m of this.g.mobs.list) if (!m.removed && m.data.uuid === uuid) return m; return null; }

  // ---------------- trial spawners
  tickSpawner(e: BlockEntity) {
    const st = this.prop(e, 'trial_spawner_state'); if (st === undefined) return;
    const d = this.trial(e);
    this.serverTick(e, d, this.prop(e, 'ominous') === 'true');
    this.clientTick(e, d, this.prop(e, 'ominous') === 'true');
  }
  /** TrialSpawner.tickServer */
  private serverTick(e: BlockEntity, d: TrialData, ominous: boolean) {
    const now = this.now();
    // shouldMobBeUntracked: gone, dead or further than 47 blocks away
    const n = d.mobs.length;
    d.mobs = d.mobs.filter((u) => { const m = this.mobOf(u); return !!m && m.alive && (Math.floor(m.x) - e.x) ** 2 + (Math.floor(m.y) - e.y) ** 2 + (Math.floor(m.z) - e.z) ** 2 <= 47 * 47; });
    if (d.mobs.length !== n) d.nextMobSpawnsAt = now + this.active(d, ominous).ticksBetweenSpawn;
    const cur = this.prop(e, 'trial_spawner_state')!, next = this.tickAndGetNext(e, d, cur, ominous);
    if (next !== cur) { this.setProp(e, 'trial_spawner_state', next); }
  }
  /** TrialSpawner.canSpawnInLevel */
  private canSpawn(): boolean { const g = this.g; return g.rules.spawnerBlocksWork && g.difficulty !== 0 && g.rules.spawnMobs; }
  /** TrialSpawnerStateData.resetStatistics and reset */
  private resetStatistics(d: TrialData) { d.players = []; d.total = 0; d.nextMobSpawnsAt = 0; d.cooldownEndsAt = 0; }
  private reset(e: BlockEntity, d: TrialData) { d.mobs = []; d.next = null; this.resetStatistics(d); this.dropDisplay(e); }
  /** getOrCreateNextSpawnData: the spawn data chosen next, picked from the active configuration when there is none */
  private nextSpawn(e: BlockEntity, d: TrialData, ominous: boolean): SpawnData {
    if (d.next) return d.next;
    const pot = this.active(d, ominous).potentials;
    d.next = (pot.length ? pick(pot) : null) ?? { entity: {} };
    this.dropDisplay(e); this.g.world.markUnsaved(e.x, e.z);
    return d.next;
  }
  private entityId(s: SpawnData): string | null { const id = s.entity?.id; return typeof id === 'string' ? short(id) : null; }
  /** hasMobToSpawn */
  private hasMob(e: BlockEntity, d: TrialData, ominous: boolean): boolean { return !!this.entityId(this.nextSpawn(e, d, ominous)) || this.active(d, ominous).potentials.length > 0; }
  /** TrialSpawnerState.tickAndGetNext */
  private tickAndGetNext(e: BlockEntity, d: TrialData, cur: string, ominous: boolean): string {
    const g = this.g, now = this.now(), cfg = this.active(d, ominous), pos = [e.x, e.y, e.z] as const;
    void pos;
    switch (cur) {
      case 'inactive': return this.displayMob(e, d, ominous) ? 'waiting_for_players' : cur;
      case 'waiting_for_players':
        if (!this.canSpawn()) { this.resetStatistics(d); return cur; }
        if (!this.hasMob(e, d, ominous)) return 'inactive';
        this.tryDetectPlayers(e, d, cur);
        return d.players.length ? 'active' : cur;
      case 'active': {
        if (!this.canSpawn()) { this.resetStatistics(d); return 'waiting_for_players'; }
        if (!this.hasMob(e, d, ominous)) return 'inactive';
        const extra = Math.max(0, d.players.length - 1);
        this.tryDetectPlayers(e, d, cur);
        if (this.prop(e, 'ominous') === 'true') this.ominousItemSpawner(e, d);
        if (d.total >= Math.floor(cfg.totalMobs + cfg.totalPerPlayer * extra)) {
          if (!d.mobs.length) { d.cooldownEndsAt = now + d.cooldownLength; d.total = 0; d.nextMobSpawnsAt = 0; return 'waiting_for_reward_ejection'; }
        } else if (now >= d.nextMobSpawnsAt && d.mobs.length < Math.floor(cfg.simultaneousMobs + cfg.simultaneousPerPlayer * extra)) {
          const m = this.spawnMob(e, d);
          if (m) {
            d.mobs.push(m.data.uuid as string); d.total++; d.nextMobSpawnsAt = now + cfg.ticksBetweenSpawn;
            const nx = pick(cfg.potentials); if (nx) { d.next = nx; this.dropDisplay(e); }
            g.world.markUnsaved(e.x, e.z);
          }
        }
        return cur;
      }
      case 'waiting_for_reward_ejection':
        // isReadyToOpenShutter: two seconds after the last mob died
        if (f(now) >= f(f(d.cooldownEndsAt - d.cooldownLength) + 40)) { g.sounds.play('block.trial_spawner.open_shutter', 1, 1, [e.x + 0.5, e.y + 0.5, e.z + 0.5]); return 'ejecting_reward'; }
        return cur;
      case 'ejecting_reward': {
        // isReadyToEjectItems: one reward every one and a half seconds
        if (f(now - (d.cooldownEndsAt - d.cooldownLength)) % 30 !== 0) return cur;
        if (!d.players.length) { g.sounds.play('block.trial_spawner.close_shutter', 1, 1, [e.x + 0.5, e.y + 0.5, e.z + 0.5]); d.ejecting = null; return 'cooldown'; }
        if (!d.ejecting) d.ejecting = pick(cfg.eject);
        if (d.ejecting) this.ejectReward(e, d.ejecting);
        d.players.shift();
        return cur;
      }
      case 'cooldown':
        this.tryDetectPlayers(e, d, cur);
        if (d.players.length) { d.total = 0; d.nextMobSpawnsAt = 0; return 'active'; }
        if (now >= d.cooldownEndsAt) { this.setProp(e, 'ominous', 'false'); this.reset(e, d); return 'waiting_for_players'; }
        return cur;
    }
    return cur;
  }
  /** PlayerDetector.NO_CREATIVE_PLAYERS (or INCLUDING_CREATIVE_PLAYERS): a player within the range (by blocks), seen from the middle when asked */
  private detect(x: number, y: number, z: number, r: number, sight: boolean, creative = false): string[] {
    const g = this.g, sv = g.survival, p = g.player;
    if (sv.dead || sv.spectator || (sv.creative && !creative)) return [];
    if ((Math.floor(p.x) - x) ** 2 + (Math.floor(p.y) - y) ** 2 + (Math.floor(p.z) - z) ** 2 >= r * r) return [];
    if (sight && !this.inSight(x, y, z, p.x, p.y + p.eyeHeight, p.z)) return [];
    return [PLAYER];
  }
  /** PlayerDetector.inLineOfSight: from the point to the middle of the block, through the visual shapes, it is that block or nothing that is met */
  private inSight(bx: number, by: number, bz: number, x: number, y: number, z: number): boolean {
    const g = this.g, h = clipLine(g.world, g.blocks, g.info, x, y, z, bx + 0.5, by + 0.5, bz + 0.5, g.mobs.visualShapes());
    return !h || (h.bx === bx && h.by === by && h.bz === bz);
  }
  /** TrialSpawnerStateData.tryDetectPlayers: once a second; a player with Trial Omen (or Bad Omen, which turns into it) makes the trial ominous */
  private tryDetectPlayers(e: BlockEntity, d: TrialData, cur: string) {
    const g = this.g, now = this.now(), sv = g.survival;
    if ((posLong(e.x, e.y, e.z) + BigInt(now)) % 20n !== 0n) return;
    let ominous = this.prop(e, 'ominous') === 'true';
    if (cur === 'cooldown' && ominous) return;
    const seen = this.detect(e.x, e.y, e.z, d.range, true);
    let became = false;
    if (!ominous && seen.length) {
      const trial = sv.effects.has('trial_omen'), bad = sv.effects.has('bad_omen');
      if (trial || bad) {
        // transformBadOmenIntoTrialOmen: fifteen minutes for each level
        if (!trial) { const amp = sv.effects.amp('bad_omen'); sv.effects.remove('bad_omen'); sv.effects.add({ id: 'trial_omen', dur: 18000 * (amp + 1), amp: 0 }); }
        const p = g.player; this.event(3020, Math.floor(p.x), Math.floor(p.y + p.eyeHeight), Math.floor(p.z), 0);
        this.applyOminous(e, d); ominous = true; became = true;
      }
    }
    if (cur !== 'cooldown' || became) {
      const found = d.players.length === 0 ? seen : this.detect(e.x, e.y, e.z, d.range, false);
      let added = false; for (const id of found) if (!d.players.includes(id)) { d.players.push(id); added = true; }
      if (added) {
        d.nextMobSpawnsAt = Math.max(now + 40, d.nextMobSpawnsAt);
        if (!became) this.event(ominous ? 3019 : 3013, e.x, e.y, e.z, d.players.length);
        g.world.markUnsaved(e.x, e.z);
      }
    }
  }
  /** TrialSpawner.applyOminous and TrialSpawnerStateData.resetAfterBecomingOminous: its mobs vanish, the ominous trial begins */
  private applyOminous(e: BlockEntity, d: TrialData) {
    const now = this.now();
    this.setProp(e, 'ominous', 'true'); this.event(3020, e.x, e.y, e.z, 1);
    for (const u of d.mobs) {
      const m = this.mobOf(u); if (!m) continue;
      this.event(3012, Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 0);
      this.g.mobs.dropPreserved(m); m.removed = true;
    }
    const om = this.config(d.ominous);
    if (om.potentials.length) { d.next = null; this.dropDisplay(e); }
    d.total = 0; d.mobs = []; d.nextMobSpawnsAt = now + om.ticksBetweenSpawn; d.cooldownEndsAt = now + 160;
  }
  /** TrialSpawner.spawnMob: a mob of the spawn data somewhere within the spawn range that the spawner can see */
  private spawnMob(e: BlockEntity, d: TrialData): Mob | null {
    const g = this.g, mobs = g.mobs, ominous = this.prop(e, 'ominous') === 'true', sd = this.nextSpawn(e, d, ominous), id = this.entityId(sd);
    const def = id ? mobs.defs[id] : undefined; if (!def) return null;
    const R = Math.random, cfg = this.active(d, ominous), p = sd.entity.Pos;
    const x = Array.isArray(p) ? p[0] : e.x + (R() - R()) * cfg.spawnRange + 0.5, y = Array.isArray(p) ? p[1] : e.y + Math.floor(R() * 3) - 1, z = Array.isArray(p) ? p[2] : e.z + (R() - R()) * cfg.spawnRange + 0.5;
    // EntityType.getSpawnAABB: room for it
    const hw = def.width / 2, box = [x - hw, y, z - hw, x + hw, y + def.height, z + hw];
    if (!noCollision(g.world, g.blocks, g.info, box)) return null;
    if (!this.inSight(e.x, e.y, e.z, x, y, z)) return null;
    // SpawnPlacements.checkSpawnRules with EntitySpawnReason.TRIAL_SPAWNER: monsters anywhere (but on Peaceful); the rest by their own rules
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (def.monster ? g.difficulty === 0 : !mobs.spawnRuleOk(def, bx, by, bz)) return null;
    // SpawnData.CustomSpawnRules: the light it asks for
    const rules = sd.custom_spawn_rules;
    if (rules) {
      const l = g.world.getLight(bx, by, bz), block = l < 0 ? 0 : l & 15, sky = l < 0 ? 15 : l >> 4;
      const [bl, bh] = range(rules.block_light_limit, 0, 15), [sl, sh] = range(rules.sky_light_limit, 0, 15);
      if (block < bl || block > bh || sky < sl || sky > sh) return null;
    }
    if (mobs.obstructed(def, box)) return null;
    // EntityType.loadEntityRecursive with the spawn data, looking a random way; finalizeSpawn only for a spawn data with the id alone
    const plain = Object.keys(sd.entity).length === 1;
    const m = mobs.spawn(def.type, x, y, z, false, f(R()) * 360, undefined, 'trial_spawner', plain ? undefined : sd.entity, plain);
    if (!m) return null;
    m.data.persistent = true;
    m.data.uuid ??= randomUuid();
    if (sd.equipment) mobs.equipFromTable(m, sd.equipment.loot_table, sd.equipment.slot_drop_chances);
    this.event(3011, e.x, e.y, e.z, ominous ? 1 : 0);
    this.event(3012, bx, by, bz, ominous ? 1 : 0);
    this.g.vibes.atBlock('entity_place', bx, by, bz, m);
    return m;
  }
  /** TrialSpawner.ejectReward: the reward table's items thrown up out of the top */
  private ejectReward(e: BlockEntity, table: string) {
    const g = this.g, items = g.survival.loot.table(table, { state: this.blockState(e), x: e.x, y: e.y, z: e.z, tool: null, entity: false });
    if (!items.length) return;
    for (const s of items) this.spawnItemUp(e, s);
    this.event(3014, e.x, e.y, e.z, 0);
  }
  /** DefaultDispenseItemBehavior.spawnItem with an accuracy of two, upwards out of the block (1.2 over its bottom middle) */
  private spawnItemUp(e: BlockEntity, s: ItemStack) {
    const R = Math.random, pow = R() * 0.1 + 0.2, u = 0.0172275 * 2;
    this.g.survival.entities.spawn(e.x + 0.5, e.y + 1.2 - 0.125, e.z + 0.5, s, tri(0 * pow, u), tri(0.2, u), tri(0 * pow, u), 0);
  }
  // ---- ominous item spawners
  /** getDispensingItems: what an ominous trial drops here, rolled once from a seed of the world and a coarse position */
  private dispensing(e: BlockEntity, d: TrialData): W<ItemStack>[] {
    const c = this.spinState(e); if (c.dispensing) return c.dispensing;
    const g = this.g, cfg = this.active(d, true);
    const seed = BigInt.asIntN(64, g.seed + posLong(Math.floor(e.x / 30), Math.floor(e.y / 20), Math.floor(e.z / 30)));
    const drops = g.survival.loot.seeded(cfg.ominousItems, seed === 0n ? 1n : seed, { state: this.blockState(e), x: e.x, y: e.y, z: e.z, tool: null, entity: false });
    c.dispensing = drops.map((s) => ({ data: { ...s, count: 1 }, weight: s.count }));
    return c.dispensing;
  }
  /** TrialSpawnerState.spawnOminousOminousItemSpawner: every eight seconds an item over one of the fighters (or of its mobs) */
  private ominousItemSpawner(e: BlockEntity, d: TrialData) {
    const g = this.g, now = this.now(), item = pick(this.dispensing(e, d));
    if (!item || now < d.cooldownEndsAt) return;
    const p = this.positionForItemSpawner(e, d); if (!p) return;
    this.itemSpawners.push({ x: p[0], y: p[1], z: p[2], item: { ...item }, spawnAt: 60 + Math.floor(Math.random() * 61), tickCount: 0, dead: false });
    g.sounds.play('block.trial_spawner.spawn_item_begin', 1, (Math.random() - Math.random()) * 0.2 + 1, [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5, Math.floor(p[2]) + 0.5]);
    d.cooldownEndsAt = now + 160;
  }
  /** calculatePositionToSpawnSpawner: over a player of the trial or one of its mobs (half the time each), two to five blocks over its head or under a ceiling */
  private positionForItemSpawner(e: BlockEntity, d: TrialData): number[] | null {
    const g = this.g, sv = g.survival, p = g.player, cx = e.x + 0.5, cy = e.y + 0.5, cz = e.z + 0.5, r2 = d.range * d.range;
    const players: { x: number; y: number; z: number; height: number }[] = [];
    if (d.players.includes(PLAYER) && !sv.creative && !sv.spectator && !sv.dead && (p.x - cx) ** 2 + (p.y - cy) ** 2 + (p.z - cz) ** 2 <= r2) players.push(p);
    if (!players.length) return null;
    const mobs = d.mobs.map((u) => this.mobOf(u)).filter((m): m is Mob => !!m && m.alive && (m.x - cx) ** 2 + (m.y - cy) ** 2 + (m.z - cz) ** 2 <= r2);
    const list: { x: number; y: number; z: number; height: number }[] = Math.random() < 0.5 ? mobs : players;
    if (!list.length) return null;
    const t = list.length === 1 ? list[0] : list[Math.floor(Math.random() * list.length)];
    // calculatePositionAbove
    const ty = t.y + f(t.height + 2 + Math.floor(Math.random() * 4)), h = clipLine(g.world, g.blocks, g.info, t.x, t.y, t.z, t.x, ty, t.z, g.mobs.visualShapes());
    const hx = h ? h.bx : Math.floor(t.x), hy = h ? h.by : Math.floor(ty), hz = h ? h.bz : Math.floor(t.z);
    const down = [hx + 0.5, hy + 0.5 - 1, hz + 0.5];
    if (g.info.collision[g.world.getState(Math.floor(down[0]), Math.floor(down[1]), Math.floor(down[2]))] !== 0) return null;
    return down;
  }
  /** OminousItemSpawner.tick */
  tickItemSpawners() {
    const g = this.g;
    for (const s of this.itemSpawners) {
      if (s.dead) continue;
      s.tickCount++;
      const bx = Math.floor(s.x), by = Math.floor(s.y), bz = Math.floor(s.z);
      if (s.tickCount === s.spawnAt - 36) g.sounds.play('block.trial_spawner.about_to_spawn_item', 1, 1, [bx + 0.5, by + 0.5, bz + 0.5]);
      if (s.tickCount >= s.spawnAt) { this.spawnItem(s); s.dead = true; continue; }
      // tickClient: specks drawn in towards it every quarter second
      if (g.gameTime % 5 === 0) {
        const n = 1 + Math.floor(Math.random() * 3), gs = () => { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); };
        for (let i = 0; i < n; i++) g.effects.spawn('ominous_spawning', s.x, s.y, s.z, 0.4 * (gs() - gs()), 0.4 * (gs() - gs()), 0.4 * (gs() - gs()));
      }
    }
    if (this.itemSpawners.some((s) => s.dead)) this.itemSpawners = this.itemSpawners.filter((s) => !s.dead);
  }
  /**
   * OminousItemSpawner.spawnItem: a projectile item (ProjectileItem) shot straight down from where it hung, as its first
   * shoot_projectile dispense behaviour says (26.4: its power, spread and sound; else ShootProjectileDispenseBehavior.DEFAULT:
   * 1.1 and 6, silent), owned by the spawner (an arrow from it cannot be picked up); anything else dropped
   */
  private spawnItem(s: ItemSpawner) {
    const g = this.g, pr = g.projectiles, it = s.item; if (!it) return;
    const bx = Math.floor(s.x), by = Math.floor(s.y), bz = Math.floor(s.z), id = it.id;
    const THROWN = ['splash_potion', 'lingering_potion', 'snowball', 'egg', 'blue_egg', 'brown_egg', 'experience_bottle', 'ice_ball'];
    const arrow = id === 'arrow' || id === 'tipped_arrow' || id === 'spectral_arrow';
    if (arrow || THROWN.includes(id) || id === 'fire_charge' || id === 'wind_charge' || id === 'firework_rocket') {
      const short = (v: unknown) => String(v ?? '').replace(/^minecraft:/, ''), reg = g.survival.gameData.dispenseBehaviors ?? {};
      const list = reg[short(g.itemData.get(id, 'dispense_behavior') ?? 'default')] ?? [];
      const sp = (list.find((b: { type: string }) => short(b.type) === 'shoot_projectile') ?? {}) as { power?: number; uncertainty?: number; sound?: { sound?: unknown; volume?: unknown; pitch?: unknown } };
      const pow = f(sp.power ?? 1.1), unc = f(sp.uncertainty ?? 6);
      if (sp.sound) {
        // (sampled from the spawner's own random)
        const R = { nextFloat: () => f(Math.random()), nextInt: () => 0, nextIntB: (n: number) => Math.floor(Math.random() * n), nextDouble: () => Math.random() } as never;
        const ev = typeof sp.sound.sound === 'string' ? sp.sound.sound : (sp.sound.sound as { sound_id?: string } | undefined)?.sound_id;
        g.sounds.play(short(ev), sampleFloat(sp.sound.volume ?? 1, R), sampleFloat(sp.sound.pitch ?? 1, R), [s.x, s.y, s.z], 'hostile');
      }
      if (arrow) { const a = pr.dispenseArrow(s.x, s.y, s.z, 0, -1, 0, id, pow, unc); if (it.potion) a.potion = it.potion; a.pickup = 0; }
      else if (THROWN.includes(id)) pr.dispenseThrown(it, s.x, s.y, s.z, 0, -1, 0, pow, unc);
      else if (id === 'fire_charge') pr.dispenseFireCharge(s.x, s.y, s.z, 0, -1, 0, pow, unc);
      else if (id === 'wind_charge') pr.dispenseWindCharge(s.x, s.y, s.z, 0, -1, 0, pow, unc);
      else pr.dispenseRocket(it, s.x, s.y, s.z, 0, -1, 0, pow, unc);
    } else g.survival.entities.spawn(s.x, s.y, s.z, { ...it }, Math.random() * 0.2 - 0.1, 0.2, Math.random() * 0.2 - 0.1, 0);
    this.event(3021, bx, by, bz, 1);
    // (GameEvent.ENTITY_PLACE where the spawner hung, by what came out: no one a warden could follow)
    g.vibes.post('entity_place', s.x, s.y, s.z, null);
    s.item = null;
  }
  // ---- the client side of a trial spawner
  private spinState(e: BlockEntity): SpinState {
    let c = this.client.get(e); if (!c) { c = { spin: 0, oSpin: 0, display: null, displayKey: '', dispensing: null }; this.client.set(e, c); }
    return c;
  }
  private dropDisplay(e: BlockEntity) { const c = this.client.get(e); if (c) { c.display = null; c.displayKey = ''; } }
  /** TrialSpawnerStateData.getOrCreateDisplayEntity: the mob of the next spawn data, drawn spinning inside */
  displayMob(e: BlockEntity, d: TrialData, ominous: boolean): Mob | null {
    const c = this.spinState(e), id = this.entityId(this.nextSpawn(e, d, ominous)); if (!id) return null;
    const key = id + JSON.stringify(d.next?.entity ?? {});
    if (c.display && c.displayKey === key) return c.display;
    c.display = this.g.mobs?.display(id) ?? null; c.displayKey = key;
    if (c.display && d.next?.entity?.Size !== undefined && 'setSize' in c.display) (c.display as unknown as { setSize(n: number, h: boolean): void }).setSize(d.next.entity.Size + 1, true);
    if (c.display && d.next?.entity?.IsBaby) c.display.age = -24000;
    return c.display;
  }
  /** TrialSpawner.tickClient: the particles of its state, the mob spinning faster as the next one comes, now and then its sound */
  private clientTick(e: BlockEntity, d: TrialData, ominous: boolean) {
    const g = this.g, fx = g.effects, R = Math.random, st = this.prop(e, 'trial_spawner_state')!, cx = e.x + 0.5, cy = e.y + 0.5, cz = e.z + 0.5;
    const off = (k: number) => [cx + (R() - 0.5) * 2 * k, cy + (R() - 0.5) * 2 * k, cz + (R() - 0.5) * 2 * k];
    switch (st) {
      case 'waiting_for_players': case 'waiting_for_reward_ejection': case 'ejecting_reward':
        if (R() < 0.5) { const v = off(f(0.9)); fx.spawn(ominous ? 'soul_fire_flame' : 'small_flame', v[0], v[1], v[2]); }
        break;
      case 'active': { const v = off(1); fx.spawn('smoke', v[0], v[1], v[2]); fx.spawn(ominous ? 'soul_fire_flame' : 'flame', v[0], v[1], v[2]); break; }
      case 'cooldown': {
        const v = off(f(0.9)); if (Math.floor(R() * 3) === 0) fx.spawn('smoke', v[0], v[1], v[2]);
        if (g.gameTime % 20 === 0) { const n = Math.floor(R() * 4) + 20; for (let i = 0; i < n; i++) fx.spawn('smoke', cx, cy + 0.5, cz); }
        break;
      }
    }
    const speed = st === 'waiting_for_players' ? 200 : st === 'active' ? 1000 : -1, c = this.spinState(e);
    if (speed >= 0) { const delay = Math.max(0, d.nextMobSpawnsAt - g.gameTime); c.oSpin = c.spin; c.spin = (c.spin + speed / (delay + 200)) % 360; }
    if ((st === 'waiting_for_players' || st === 'active') && f(R()) <= f(0.02)) g.sounds.play(ominous ? 'block.trial_spawner.ambient_ominous' : 'block.trial_spawner.ambient', f(R()) * 0.25 + 0.75, f(R()) + 0.5, [cx, cy, cz]);
  }
  /** a spawn egg used on a trial spawner (TrialSpawner.overrideEntityToSpawn): both of its trials send that kind from now on */
  setEntityId(e: BlockEntity, id: string) {
    const d = this.trial(e), w = (ref: unknown) => ({ ...(this.raw(ref) ?? {}), spawn_potentials: [{ data: { entity: { id: 'minecraft:' + id } }, weight: 1 }] });
    d.normal = w(d.normal); d.ominous = w(d.ominous);
    d.mobs = []; d.next = null; this.resetStatistics(d); this.dropDisplay(e);
    const c = this.client.get(e); if (c) c.dispensing = null;
    this.setProp(e, 'trial_spawner_state', 'inactive');
  }
  private raw(ref: unknown): any { return typeof ref === 'string' ? this.g.survival.gameData.trialSpawners?.[short(ref)] : ref && typeof ref === 'object' ? ref : null; }

  // ---------------- vaults
  tickVault(e: BlockEntity) {
    const st = this.prop(e, 'vault_state'); if (st === undefined) return;
    const v = this.vault(e);
    this.vaultServer(e, v, st);
    this.vaultClient(e, v);
  }
  /** VaultBlockEntity.Server.tick */
  private vaultServer(e: BlockEntity, v: VaultData, cur: string) {
    const now = this.now();
    if (now % 20 === 0 && cur === 'active') this.cycleDisplay(e, v, cur);
    if (now >= v.resumesAt) {
      const next = this.vaultNext(e, v, cur);
      if (next !== cur) this.setVaultState(e, v, cur, next);
    }
  }
  private canEject(v: VaultData, st: string): boolean { return !!v.key && st !== 'inactive'; }
  /** cycleDisplayItemFromLootTable: an item of the loot (or of the table it shows instead), each second while it is active */
  private cycleDisplay(e: BlockEntity, v: VaultData, st: string) {
    if (!this.canEject(v, st)) { this.setDisplay(e, v, null); return; }
    const items = this.g.survival.loot.table(v.displayTable ?? v.lootTable, { state: this.blockState(e), x: e.x, y: e.y, z: e.z, tool: null, entity: false });
    this.setDisplay(e, v, items.length ? items[Math.floor(Math.random() * items.length)] : null);
  }
  private setDisplay(e: BlockEntity, v: VaultData, s: ItemStack | null) {
    const same = (a: ItemStack | null, b: ItemStack | null) => (!a && !b) || (!!a && !!b && a.count === b.count && this.g.survival.items.same(a, b));
    if (!same(v.display, s)) { v.display = s ? { ...s } : null; this.g.world.markUnsaved(e.x, e.z); }
  }
  /** VaultState.tickAndGetNext */
  private vaultNext(e: BlockEntity, v: VaultData, cur: string): string {
    const now = this.now();
    switch (cur) {
      case 'inactive': return this.updateConnected(e, v, v.activation);
      case 'active': return this.updateConnected(e, v, v.deactivation);
      case 'unlocking': v.resumesAt = now + 20; return 'ejecting';
      case 'ejecting': {
        if (!v.toEject.length) { v.ejections = 0; return this.updateConnected(e, v, v.deactivation); }
        // ejectionProgress: the sound rises as the items come out
        const progress = v.ejections === 1 ? 1 : f(1 - f((v.toEject.length - 1) / (v.ejections - 1)));
        const s = v.toEject.pop()!;
        this.spawnItemUp(e, s); this.event(3017, e.x, e.y, e.z, 0);
        this.g.sounds.play('block.vault.eject_item', 1, f(0.8 + f(0.4 * progress)), [e.x + 0.5, e.y + 0.5, e.z + 0.5]);
        this.setDisplay(e, v, v.toEject[v.toEject.length - 1] ?? null);
        v.resumesAt = now + 20; return 'ejecting';
      }
    }
    return cur;
  }
  /** updateStateForConnectedPlayers: the players near enough (creative too) that it has not rewarded yet */
  private updateConnected(e: BlockEntity, v: VaultData, r: number): string {
    this.connect(e, v, r); v.resumesAt = this.now() + 20;
    return v.connected.length ? 'active' : 'inactive';
  }
  private connect(e: BlockEntity, v: VaultData, r: number) {
    const now = this.detect(e.x, e.y, e.z, r, false, true).filter((id) => !v.rewarded.includes(id));
    if (now.join() !== v.connected.join()) { v.connected = now; this.g.world.markUnsaved(e.x, e.z); }
  }
  /** setVaultState: the new state, what leaving the old and entering the new one do */
  private setVaultState(e: BlockEntity, v: VaultData, from: string, to: string) {
    const g = this.g, at: [number, number, number] = [e.x + 0.5, e.y + 0.5, e.z + 0.5], om = this.prop(e, 'ominous') === 'true';
    this.setProp(e, 'vault_state', to);
    if (from === 'ejecting') g.sounds.play('block.vault.close_shutter', 1, 1, at);
    switch (to) {
      case 'inactive': this.setDisplay(e, v, null); this.event(3016, e.x, e.y, e.z, om ? 1 : 0); break;
      case 'active': if (!v.display) this.cycleDisplay(e, v, to); this.event(3015, e.x, e.y, e.z, om ? 1 : 0); break;
      case 'unlocking': g.sounds.play('block.vault.insert_item', 1, 1, at); break;
      case 'ejecting': g.sounds.play('block.vault.open_shutter', 1, 1, at); break;
    }
  }
  /**
   * VaultBlock.useItemOn with VaultBlockEntity.Server.tryInsertKey: with something in hand at an active vault, a key unlocks it
   * once for each player (others are refused with a sound); 0 when the vault has nothing to say
   */
  useVault(h: { x: number; y: number; z: number; state: number }, held: ItemStack | null): number {
    const g = this.g, b = g.blocks;
    if (!held || !g.info.isA(b.name(h.state), 'VaultBlock') || b.get(h.state, 'vault_state') !== 'active') return 0;
    const e = g.survival.blockEntities.ensure(h.x, h.y, h.z); if (!e) return 0;
    const v = this.vault(e), now = this.now(), at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    const fail = (sound: string) => { if (now >= v.lastFail + 15) { g.sounds.play(sound, 1, 1, at); v.lastFail = now; } };
    if (!this.canEject(v, 'active')) return 1;
    if (!v.key || held.id !== v.key.id || !g.survival.items.same(held, { ...v.key, count: held.count }) || held.count < v.key.count) { fail('block.vault.insert_item_fail'); return 1; }
    if (v.rewarded.includes(PLAYER)) { fail('block.vault.reject_rewarded_player'); return 1; }
    const items = g.survival.loot.table(v.lootTable, { state: h.state, x: h.x, y: h.y, z: h.z, tool: held, entity: true });
    if (!items.length) return 1;
    g.survival.stats.award('used', held.id);
    g.survival.consumeHeld(v.key.count);
    // unlock: the items wait to come out, the last of them on show
    v.toEject = items; v.ejections = items.length;
    this.setDisplay(e, v, items[items.length - 1] ?? null);
    v.resumesAt = now + 14;
    this.setVaultState(e, v, 'active', 'unlocking');
    v.rewarded.push(PLAYER); if (v.rewarded.length > 128) v.rewarded.shift();
    this.connect(e, v, v.deactivation);
    return 1;
  }
  /** VaultBlockEntity.Client.tick: the item on show turns, the connection to the players near, smoke and flames in the cage */
  private vaultClient(e: BlockEntity, v: VaultData) {
    const g = this.g, fx = g.effects, R = Math.random, om = this.prop(e, 'ominous') === 'true';
    let s = this.vaultSpin.get(e); if (!s) { s = { spin: 0, oSpin: 0 }; this.vaultSpin.set(e, s); }
    s.oSpin = s.spin; s.spin = ((s.spin + 10 + 180) % 360 + 360) % 360 - 180;
    if (g.gameTime % 20 === 0) this.connectionParticles(e, v);
    if (f(R()) <= 0.5) {
      const x = e.x + 0.1 + R() * 0.8, y = e.y + 0.25 + R() * 0.5, z = e.z + 0.1 + R() * 0.8;
      fx.spawn('smoke', x, y, z);
      if (v.display) fx.spawn(om ? 'soul_fire_flame' : 'small_flame', x, y, z);
    }
    if (v.display && f(R()) <= f(0.02)) g.sounds.play('block.vault.ambient', f(R()) * 0.25 + 0.75, f(R()) + 0.5, [e.x + 0.5, e.y + 0.5, e.z + 0.5]);
  }
  /** emitConnectionParticlesForNearbyPlayers: specks from the keyhole towards each player it is waiting for */
  private connectionParticles(e: BlockEntity, v: VaultData) {
    const g = this.g, p = g.player, R = Math.random;
    if (!v.connected.includes(PLAYER) || (Math.floor(p.x) - e.x) ** 2 + (Math.floor(p.y) - e.y) ** 2 + (Math.floor(p.z) - e.z) ** 2 > v.particlesRange * v.particlesRange) return;
    const facing = this.prop(e, 'facing') ?? 'north', sx = facing === 'east' ? 1 : facing === 'west' ? -1 : 0, sz = facing === 'south' ? 1 : facing === 'north' ? -1 : 0;
    const kx = e.x + 0.5 + sx * 0.5, ky = e.y + 1.75, kz = e.z + 0.5 + sz * 0.5;
    const dx = p.x - kx, dy = p.y + p.height / 2 - ky, dz = p.z - kz, n = 2 + Math.floor(R() * 4);
    for (let i = 0; i < n; i++) g.effects.spawn('vault_connection', kx, ky, kz, dx + (R() - 0.5), dy + (R() - 0.5), dz + (R() - 0.5));
  }

  // ---------------- what the client shows for the level events of both
  levelEvent(type: number, x: number, y: number, z: number, data: number) {
    const g = this.g, fx = g.effects, R = Math.random, at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5], pitch = () => (R() - R()) * 0.2 + 1;
    const flame = data === 1 ? 'soul_fire_flame' : 'flame';
    /** TrialSpawner.addSpawnParticles */
    const spawnParticles = (kind: string) => { for (let i = 0; i < 20; i++) { const px = x + 0.5 + (R() - 0.5) * 2, py = y + 0.5 + (R() - 0.5) * 2, pz = z + 0.5 + (R() - 0.5) * 2; fx.spawn('smoke', px, py, pz); fx.spawn(kind, px, py, pz); } };
    /** addDetectPlayerParticles */
    const detectParticles = (n: number, kind: string) => { for (let i = 0; i < 30 + Math.min(n, 10) * 5; i++) { const sx = (2 * f(R()) - 1) * 0.65, sz = (2 * f(R()) - 1) * 0.65; fx.spawn(kind, x + 0.5 + sx, y + 0.1 + f(R()) * 0.8, z + 0.5 + sz); } };
    const gs = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    /** addEjectItemParticles */
    const ejectParticles = () => { for (let i = 0; i < 20; i++) { const px = x + 0.4 + R() * 0.2, py = y + 0.4 + R() * 0.2, pz = z + 0.4 + R() * 0.2, xa = gs() * 0.02, ya = gs() * 0.02, za = gs() * 0.02; fx.spawn('small_flame', px, py, pz, xa, ya, za * 0.25); fx.spawn('smoke', px, py, pz, xa, ya, za); } };
    switch (type) {
      case 3011: spawnParticles(flame); break;
      case 3012: g.sounds.play('block.trial_spawner.spawn_mob', 1, pitch(), at); spawnParticles(flame); break;
      case 3013: g.sounds.play('block.trial_spawner.detect_player', 1, pitch(), at); detectParticles(data, 'trial_spawner_detection'); break;
      case 3014: g.sounds.play('block.trial_spawner.eject_item', 1, pitch(), at); ejectParticles(); break;
      case 3015: {
        // emitActivationParticles: the connection to the players, smoke and flames inside the cage
        const e = g.survival.blockEntities.get(x, y, z); if (e?.vault) this.connectionParticles(e, e.vault);
        for (let i = 0; i < 20; i++) { const px = x + 0.1 + R() * 0.8, py = y + 0.25 + R() * 0.5, pz = z + 0.1 + R() * 0.8; fx.spawn('smoke', px, py, pz); fx.spawn(data === 0 ? 'small_flame' : 'soul_fire_flame', px, py, pz); }
        g.sounds.play('block.vault.activate', 1, pitch(), at); break;
      }
      case 3016: {
        // emitDeactivationParticles: flames out of the middle
        for (let i = 0; i < 20; i++) fx.spawn(data === 0 ? 'small_flame' : 'soul_fire_flame', x + 0.4 + R() * 0.2, y + 0.4 + R() * 0.2, z + 0.4 + R() * 0.2, gs() * 0.02, gs() * 0.02, gs() * 0.02);
        g.sounds.play('block.vault.deactivate', 1, pitch(), at); break;
      }
      case 3017: ejectParticles(); break;
      case 3019: g.sounds.play('block.trial_spawner.detect_player', 1, pitch(), at); detectParticles(data, 'trial_spawner_detection_ominous'); break;
      case 3020: {
        g.sounds.play('block.trial_spawner.ominous_activate', data === 0 ? 0.3 : 1, pitch(), at);
        detectParticles(0, 'trial_spawner_detection_ominous');
        // addBecomeOminousParticles
        for (let i = 0; i < 20; i++) { const px = x + 0.5 + (R() - 0.5) * 2, py = y + 0.5 + (R() - 0.5) * 2, pz = z + 0.5 + (R() - 0.5) * 2, xa = gs() * 0.02, ya = gs() * 0.02, za = gs() * 0.02; fx.spawn('trial_omen', px, py, pz, xa, ya, za); fx.spawn('soul_fire_flame', px, py, pz, xa, ya, za); }
        break;
      }
      case 3021: g.sounds.play('block.trial_spawner.spawn_item', 1, pitch(), at); spawnParticles(flame); break;
    }
  }

  // ---------------- drawing
  /**
   * TrialSpawnerRenderer (the mob turning in the middle, as in a spawner), VaultRenderer (the item on show, turning) and
   * OminousItemSpawnerRenderer (the item growing over its first two and a half seconds, spinning, at full light)
   */
  drawAll(cx: number, cy: number, cz: number, partial: number) {
    const g = this.g, P = this.pose;
    for (const e of g.survival.blockEntities.trialList()) {
      if (Math.abs(e.x + 0.5 - cx) > 64 || Math.abs(e.y + 0.5 - cy) > 64 || Math.abs(e.z + 0.5 - cz) > 64) continue;
      if (e.type === 'trial_spawner') {
        const st = this.prop(e, 'trial_spawner_state'); if (st !== 'waiting_for_players' && st !== 'active') continue;
        const m = e.trial ? this.displayMob(e, e.trial, this.prop(e, 'ominous') === 'true') : null; if (!m) continue;
        const c = this.spinState(e), spin = (c.oSpin + (c.spin - c.oSpin) * partial) * 10;
        let scale = 0.53125; const max = Math.max(m.width, m.height); if (max > 1) scale /= max;
        P.reset(); P.translate(e.x - cx + 0.5, e.y - cy + 0.4, e.z - cz + 0.5); P.rotate(1, spin); P.translate(0, -0.2, 0); P.rotate(0, -30); P.scale(scale, scale, scale);
        g.mobRenderer.draw(m, g.special.batches, 0, 0, 0, partial, g.world.getLight(e.x, e.y, e.z), { m: P.m.slice(), bodyRot: 0, headYaw: 0, xRot: 0 });
      } else if (e.vault?.display) {
        const s = this.vaultSpin.get(e), spin = s ? s.oSpin + ((((s.spin - s.oSpin) % 360) + 540) % 360 - 180) * partial : 0;
        P.reset(); P.translate(e.x - cx + 0.5, e.y - cy + 0.4, e.z - cz + 0.5); P.rotate(1, spin);
        g.hand.emitCluster(P, g.effects.solid, e.vault.display, g.world.getLight(e.x, e.y, e.z), g.special.batches);
      }
    }
    for (const s of this.itemSpawners) {
      if (!s.item || Math.abs(s.x - cx) > 64 || Math.abs(s.z - cz) > 64) continue;
      const age = s.tickCount + partial;
      P.reset(); P.translate(s.x - cx, s.y - cy, s.z - cz);
      if (age <= 50) { const k = Math.min(age, 50) / 50; P.scale(k, k, k); }
      P.rotate(1, ((age * 40) % 360 + 540) % 360 - 180);
      g.hand.emitCluster(P, g.effects.solid, s.item, 0xff, g.special.batches);
    }
  }
  save(): unknown { return this.itemSpawners.filter((s) => !s.dead && s.item).map((s) => ({ p: [s.x, s.y, s.z], i: s.item, a: s.spawnAt, t: s.tickCount })); }
  load(o: unknown) { this.itemSpawners = Array.isArray(o) ? o.filter((s) => s && Array.isArray(s.p) && s.i).map((s) => ({ x: s.p[0], y: s.p[1], z: s.p[2], item: s.i, spawnAt: s.a ?? 60, tickCount: s.t ?? 0, dead: false })) : []; }
}
