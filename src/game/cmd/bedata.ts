// The data of a block entity as the game saves it (BlockEntity.saveWithFullMetadata: what its kind saves, its components,
// then its id and position), and loadWithComponents: data written back into it (/data merge and modify block).
import type { Game } from '../../engine/game';
import type { BlockEntity, SignText } from '../blockentity';
import type { ItemStack } from '../items';
import {
  type Tag, type Compound, compound, put, str, int, byte, short, float, long, list, intArray, isNumeric, intValue,
  getBool, getInt, getShort, getFloat, getString, getCompound, getList, plain, uuidInts, double, fromPlain, getNum, getDouble,
  parseTag, snbt,
} from './tag';
import { renderText } from './text';
import { stackTag, stackOf, textOf } from './itemnbt';
import { DYES, PLAYER_UUID } from './entitydata';
import { Trials } from '../trials';
import { saveStructureData, freshStructure, type StructMode } from '../structureblocks';
import { saveJigsawData, freshJigsaw } from '../jigsaws';
import { saveTestBlockData, loadTestBlockData, saveTestInstanceData, loadTestInstanceData, freshTestInstance, type TestMode } from '../gametests';

const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short_ = (id: string) => id.replace(/^minecraft:/, '');
/** BlockEntityType of a block: most are named after their block, some kinds share one */
export function blockEntityId(block: string, kind: string): string {
  if (kind === 'spawner') return 'mob_spawner';
  if (kind === 'brushable') return 'brushable_block';
  if (kind === 'gateway') return 'end_gateway';
  if (kind === 'daylight') return 'daylight_detector';
  if (kind === 'brewing') return 'brewing_stand';
  if (kind === 'chest') return block === 'trapped_chest' ? 'trapped_chest' : 'chest';
  if (kind === 'furnace') return block;
  if (kind === 'dispenser') return block;
  if (kind === 'sign') return block.endsWith('hanging_sign') ? 'hanging_sign' : 'sign';
  if (kind === 'sculk_sensor') return block === 'calibrated_sculk_sensor' ? 'calibrated_sculk_sensor' : 'sculk_sensor';
  if (kind === 'beehive') return 'beehive';
  return kind;
}
/** a uuid of the port's lists as the game writes one (the player as its uuid) */
const uuidTag = (u: string): Tag => intArray(uuidInts(u === 'player' ? PLAYER_UUID : u) ?? uuidInts(PLAYER_UUID)!);
const uuidOf = (t: Tag): string | null => { if (t.t !== 'int_array' || t.v.length !== 4) return null; const me = uuidInts(PLAYER_UUID)!; if (t.v.every((x: number, i: number) => x === me[i])) return 'player'; const h = t.v.map((x: number) => (x >>> 0).toString(16).padStart(8, '0')).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
/**
 * VaultBlockEntity.saveAdditional: config, shared_data and server_data, each with only what is not its default
 * (optionalFieldOf leaves a default out)
 */
function vaultTag(c: Compound, v: import('../trials').VaultData) {
  const cfg = compound(), sd = compound(), sv = compound();
  if (v.lootTable !== 'chests/trial_chambers/reward') put(cfg, 'loot_table', str(ns(v.lootTable)));
  if (v.activation !== 4) put(cfg, 'activation_range', double(v.activation));
  if (v.deactivation !== 4.5) put(cfg, 'deactivation_range', double(v.deactivation));
  if (v.key) put(cfg, 'key_item', stackTag(v.key));
  if (v.displayTable) put(cfg, 'override_loot_table_to_display', str(ns(v.displayTable)));
  if (v.display) put(sd, 'display_item', stackTag(v.display));
  if (v.connected.length) put(sd, 'connected_players', list(v.connected.map(uuidTag)));
  if (v.particlesRange !== 4.5) put(sd, 'connected_particles_range', double(v.particlesRange));
  if (v.rewarded.length) put(sv, 'rewarded_players', list(v.rewarded.map(uuidTag)));
  if (v.resumesAt) put(sv, 'state_updating_resumes_at', long(BigInt(Math.trunc(v.resumesAt))));
  if (v.toEject.length) put(sv, 'items_to_eject', list(v.toEject.map(stackTag)));
  if (v.ejections) put(sv, 'total_ejections_needed', int(v.ejections));
  put(c, 'config', cfg); put(c, 'shared_data', sd); put(c, 'server_data', sv);
}
function loadVault(e: BlockEntity, tag: Compound) {
  const cfg = getCompound(tag, 'config'), sd = getCompound(tag, 'shared_data'), sv = getCompound(tag, 'server_data'), ok = () => true;
  const v = Trials.createVault(cfg ? { config: plain(cfg) } : {});
  if (cfg?.v.has('key_item')) v.key = stackOf(cfg.v.get('key_item'), ok);
  if (sd) { v.display = sd.v.has('display_item') ? stackOf(sd.v.get('display_item'), ok) : null; v.connected = (getList(sd, 'connected_players') ?? []).map(uuidOf).filter((u): u is string => !!u); v.particlesRange = getDouble(sd, 'connected_particles_range', 4.5); }
  if (sv) {
    v.rewarded = (getList(sv, 'rewarded_players') ?? []).map(uuidOf).filter((u): u is string => !!u);
    v.resumesAt = Number(getNum(sv, 'state_updating_resumes_at') ?? 0); v.toEject = (getList(sv, 'items_to_eject') ?? []).map((t) => stackOf(t, ok)).filter((s): s is ItemStack => !!s);
    v.ejections = getInt(sv, 'total_ejections_needed', 0);
  }
  e.vault = v;
}
/**
 * TrialSpawner.store: TrialSpawnerStateData.Packed and TrialSpawner.FullConfig at the top of the block entity, each without
 * what is at its default
 */
function trialTag(c: Compound, d: import('../trials').TrialData) {
  if (d.players.length) put(c, 'registered_players', list(d.players.map(uuidTag)));
  if (d.mobs.length) put(c, 'current_mobs', list(d.mobs.map(uuidTag)));
  if (d.cooldownEndsAt) put(c, 'cooldown_ends_at', long(BigInt(Math.trunc(d.cooldownEndsAt))));
  if (d.nextMobSpawnsAt) put(c, 'next_mob_spawns_at', long(BigInt(Math.trunc(d.nextMobSpawnsAt))));
  if (d.total) put(c, 'total_mobs_spawned', int(d.total));
  if (d.next) put(c, 'spawn_data', fromPlain(d.next));
  if (d.ejecting) put(c, 'ejecting_loot_table', str(ns(d.ejecting)));
  if (d.normal !== null && d.normal !== undefined) put(c, 'normal_config', typeof d.normal === 'string' ? str(ns(d.normal)) : fromPlain(d.normal));
  if (d.ominous !== null && d.ominous !== undefined) put(c, 'ominous_config', typeof d.ominous === 'string' ? str(ns(d.ominous)) : fromPlain(d.ominous));
  if (d.cooldownLength !== 36000) put(c, 'target_cooldown_length', int(d.cooldownLength));
  if (d.range !== 14) put(c, 'required_player_range', int(d.range));
}
function loadTrial(e: BlockEntity, tag: Compound) {
  const d = Trials.createTrial(plain(tag));
  d.players = (getList(tag, 'registered_players') ?? []).map(uuidOf).filter((u): u is string => !!u);
  d.mobs = (getList(tag, 'current_mobs') ?? []).map(uuidOf).filter((u): u is string => !!u);
  d.cooldownEndsAt = Number(getNum(tag, 'cooldown_ends_at') ?? 0); d.nextMobSpawnsAt = Number(getNum(tag, 'next_mob_spawns_at') ?? 0); d.total = getInt(tag, 'total_mobs_spawned', 0);
  const sp = tag.v.get('spawn_data'); d.next = sp && sp.t === 'compound' ? (plain(sp) as never) : null;
  d.ejecting = getString(tag, 'ejecting_loot_table') ? getString(tag, 'ejecting_loot_table')!.replace(/^minecraft:/, '') : null;
  e.trial = d;
}
/** ContainerHelper.saveAllItems: the full slots with their numbers */
function itemsTag(items: (ItemStack | null)[] | undefined): Tag {
  const out: Tag[] = [];
  (items ?? []).forEach((s, i) => { if (s && s.count > 0) { const c = compound({ Slot: byte(i) }); for (const [k, v] of stackTag(s).v) put(c, k, v); out.push(c); } });
  return list(out);
}
function signTextTag(t: SignText | undefined): Compound {
  const lines = t?.lines ?? ['', '', '', ''];
  // (a line as it came goes back as its component; one written since, as its text)
  const msg = (i: number): Tag => { const r = t?.raw?.[i], l = lines[i] ?? ''; if (r && r.text === l) { try { return parseTag(r.snbt); } catch { /* not SNBT */ } } return str(l); };
  return compound({ messages: list([0, 1, 2, 3].map(msg)), color: str(t?.color ?? 'black'), has_glowing_text: byte(!!t?.glow) });
}
/** RandomizableContainer.trySaveLootTable */
function lootTable(c: Compound, e: BlockEntity): boolean {
  if (!e.lootTable) return false;
  put(c, 'LootTable', str(ns(e.lootTable)));
  if (e.lootSeed && e.lootSeed !== '0') put(c, 'LootTableSeed', long(BigInt(e.lootSeed)));
  return true;
}
/** BlockEntity.saveWithFullMetadata */
export function blockEntityData(g: Game, e: BlockEntity): Compound {
  const c = compound(), block = g.blocks.name(g.world.getState(e.x, e.y, e.z)).replace(/^minecraft:/, '');
  // (BaseContainerBlockEntity.saveAdditional: LockCode.addToTag, then the name)
  const lockTag = () => { if (e.lock !== undefined) put(c, 'lock', fromPlain(e.lock)); };
  const container = () => { lockTag(); if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); };
  switch (e.type) {
    case 'vault': vaultTag(c, e.vault ?? Trials.createVault()); break;
    // EnchantingTableBlockEntity: its name; SkullBlockEntity: its name (custom_name); ComparatorBlockEntity: OutputSignal
    case 'enchanting_table': if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); break;
    // SkullBlockEntity.saveAdditional (ResolvableProfile.CODEC writes a bare name as {name:...})
    case 'skull': {
      if (e.profile) { try { const p = parseTag(e.profile); put(c, 'profile', p.t === 'string' ? compound([['name', p]]) : p); } catch { /* (an unreadable profile is left out) */ } }
      if (e.noteSound) put(c, 'note_block_sound', str(ns(e.noteSound)));
      if (e.customName !== undefined) put(c, 'custom_name', str(e.customName));
      break;
    }
    case 'comparator': put(c, 'OutputSignal', int(g.sim.redstone.comparatorSignal?.(e.x, e.y, e.z) ?? 0)); break;
    case 'trial_spawner': trialTag(c, e.trial ?? Trials.createTrial()); break;
    case 'chest': case 'barrel': case 'dispenser': container(); if (!lootTable(c, e)) put(c, 'Items', itemsTag(e.items)); break;
    case 'shulker_box': container(); if (!lootTable(c, e) && (e.items ?? []).some(Boolean)) put(c, 'Items', itemsTag(e.items)); break;
    case 'hopper': container(); if (!lootTable(c, e)) put(c, 'Items', itemsTag(e.items)); put(c, 'TransferCooldown', int(e.cooldown ?? -1)); break;
    case 'furnace':
      container();
      put(c, 'cooking_time_spent', int(e.cook ?? 0)); put(c, 'cooking_total_time', int(e.cookTotal ?? 0)); put(c, 'lit_time_remaining', int(e.lit ?? 0)); put(c, 'lit_total_time', int(e.litTotal ?? 0)); put(c, 'speed_multiplier', float(e.speed ?? 1));
      put(c, 'Items', itemsTag(e.items)); put(c, 'RecipesUsed', compound(Object.entries(e.used ?? {}).map(([k, v]): [string, Tag] => [ns(k), int(v)])));
      break;
    case 'brewing':
      container();
      put(c, 'BrewTime', int(e.brew ?? 0)); put(c, 'total_brew_time', int(e.brewTotal ?? 0)); put(c, 'Items', itemsTag(e.items)); put(c, 'Fuel', int(e.uses ?? 0)); put(c, 'total_fuel', int(e.usesTotal ?? 0)); put(c, 'speed_multiplier', float(e.brewSpeed ?? 1));
      break;
    case 'crafter': container(); put(c, 'crafting_ticks_remaining', int(e.craftTicks ?? 0)); if (!lootTable(c, e)) put(c, 'Items', itemsTag(e.items)); put(c, 'disabled_slots', intArray([0, 1, 2, 3, 4, 5, 6, 7, 8].filter((i) => (e.disabled ?? 0) & (1 << i)))); put(c, 'triggered', int(0)); break;
    case 'banner': if (e.patterns?.length) put(c, 'patterns', list(e.patterns.map((l) => compound({ pattern: str(ns(l.pattern)), color: str(l.color) })))); if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); break;
    case 'beacon': if (e.primary) put(c, 'primary_effect', str(ns(e.primary))); if (e.secondary) put(c, 'secondary_effect', str(ns(e.secondary))); put(c, 'Levels', int(e.levels ?? 0)); if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); lockTag(); break;
    case 'beehive': put(c, 'bees', list((e.bees ?? []).map((b) => compound({ entity_data: compound({ id: str('minecraft:bee') }), ticks_in_hive: int(b.ticks), min_ticks_in_hive: int(b.min) })))); if (e.flowerPos) put(c, 'flower_pos', intArray(e.flowerPos)); break;
    case 'campfire': put(c, 'Items', itemsTag(e.items)); put(c, 'CookingTimes', intArray(e.cookTimes ?? [0, 0, 0, 0])); put(c, 'CookingTotalTimes', intArray(e.cookTotals ?? [0, 0, 0, 0])); break;
    case 'chiseled_bookshelf': put(c, 'Items', itemsTag(e.items)); put(c, 'last_interacted_slot', int(e.last ?? -1)); break;
    case 'shelf': put(c, 'Items', itemsTag(e.items)); put(c, 'align_items_to_bottom', byte(!!e.alignBottom)); break;
    case 'command_block': {
      const d = e.cb ?? g.commandBlocks.data(e.x, e.y, e.z)!;
      put(c, 'Command', str(d.command)); put(c, 'SuccessCount', int(d.success));
      if (d.name !== undefined) put(c, 'CustomName', str(d.name));
      put(c, 'TrackOutput', byte(d.track)); if (d.track && d.output !== null) put(c, 'LastOutput', str(d.output));
      put(c, 'UpdateLastExecution', byte(d.updateLast)); if (d.updateLast && d.lastExec !== -1) put(c, 'LastExecution', long(d.lastExec));
      put(c, 'powered', byte(d.powered)); put(c, 'conditionMet', byte(d.condMet)); put(c, 'auto', byte(d.auto));
      break;
    }
    case 'creaking_heart': if (e.creaking) { const u = e.creaking.replace(/-/g, ''); if (u.length === 32) put(c, 'creaking', intArray([0, 8, 16, 24].map((i) => parseInt(u.slice(i, i + 8), 16) | 0))); } break;
    case 'decorated_pot': {
      const sh = e.sherds ?? [], deco = compound();
      ['back', 'left', 'right', 'front'].forEach((k, i) => { if (sh[i] && sh[i] !== 'brick') put(deco, k, compound({ id: str(ns(sh[i])) })); });
      if (deco.v.size) put(c, 'sherds', deco);
      if (!lootTable(c, e) && e.items?.[0]) put(c, 'item', stackTag(e.items[0]));
      break;
    }
    case 'brushable': if (!lootTable(c, e) && e.item) put(c, 'item', stackTag(e.item)); break;
    case 'gateway': put(c, 'Age', long(e.age ?? 0)); if (e.exit) put(c, 'exit_portal', intArray(e.exit)); if (e.exact) put(c, 'ExactTeleport', byte(1)); break;
    case 'jukebox': if (e.items?.[0]) put(c, 'RecordItem', stackTag(e.items[0])); if (e.song) put(c, 'ticks_since_song_started', long(e.songTicks ?? 0)); if (e.playlistPos !== undefined) put(c, 'playlist_position', int(e.playlistPos)); break;
    case 'lectern': if (e.item) { put(c, 'Book', stackTag(e.item)); put(c, 'Page', int(e.page ?? 0)); } break;
    case 'sign': put(c, 'front_text', signTextTag(e.front)); put(c, 'back_text', signTextTag(e.back)); put(c, 'is_waxed', byte(!!e.waxed)); break;
    case 'spawner': {
      const s = e.spawner;
      put(c, 'Delay', short(s?.delay ?? 20)); put(c, 'MinSpawnDelay', short(s?.min ?? 200)); put(c, 'MaxSpawnDelay', short(s?.max ?? 800)); put(c, 'SpawnCount', short(s?.count ?? 4));
      put(c, 'MaxNearbyEntities', short(s?.maxNear ?? 6)); put(c, 'RequiredPlayerRange', short(s?.range ?? 16)); put(c, 'SpawnRange', short(s?.spawnRange ?? 4));
      if (s?.id) put(c, 'SpawnData', compound({ entity: compound({ id: str(ns(s.id)) }) }));
      put(c, 'SpawnPotentials', list([]));
      break;
    }
    case 'sculk_sensor': put(c, 'last_vibration_frequency', int(e.freq ?? 0)); put(c, 'listener', compound({ selector: compound({ tick: long(-1) }), event_delay: int(0) })); break;
    case 'sculk_shrieker': put(c, 'warning_level', int(e.warning ?? 0)); put(c, 'listener', compound({ selector: compound({ tick: long(-1) }), event_delay: int(0) })); break;
    case 'sculk_catalyst': put(c, 'cursors', list([])); break;
    // ConduitBlockEntity.saveAdditional: the monster it hunts (EntityReference.store)
    case 'conduit': { const ints = e.conduitTarget ? uuidInts(e.conduitTarget) : null; if (ints) put(c, 'Target', intArray(ints)); break; }
    case 'potent_sulfur': put(c, 'countdown', int(e.countdown ?? -1)); break;
    case 'jigsaw': saveJigsawData(e.jig ?? freshJigsaw(), c); break;
    case 'structure_block': saveStructureData(e.sb ?? freshStructure((g.blocks.get(g.world.getState(e.x, e.y, e.z), 'mode') ?? 'load') as StructMode), c); break;
    case 'test_block': saveTestBlockData(e.tb ?? { mode: (g.blocks.get(g.world.getState(e.x, e.y, e.z), 'mode') ?? 'start') as TestMode, message: '', powered: false }, c); break;
    case 'test_instance_block': saveTestInstanceData(e.ti ?? freshTestInstance(), c); break;
  }
  put(c, 'components', compound());
  put(c, 'id', str(ns(blockEntityId(block, e.type)))); put(c, 'x', int(e.x)); put(c, 'y', int(e.y)); put(c, 'z', int(e.z));
  return c;
}

/** BlockEntity.loadWithComponents: each kind reads what it saves (the slots refilled from the list given) */
export function loadBlockEntityData(g: Game, e: BlockEntity, tag: Compound) {
  const ok = (id: string) => !!g.assets.items?.[id];
  const items = (n: number) => { const out: (ItemStack | null)[] = new Array(n).fill(null); for (const it of getList(tag, 'Items') ?? []) if (it.t === 'compound') { const slot = getInt(it, 'Slot', 0) & 255, st = stackOf(it, ok); if (slot < n && st) out[slot] = st; } return out; };
  const name = () => { const n = tag.v.get('CustomName'); if (n) e.customName = textOf(n); else delete e.customName; };
  // LockCode.fromTag: a lock that is no predicate at all (NO_LOCK) is none
  const lock = () => { const l = tag.v.get('lock'); const p = l?.t === 'compound' ? (plain(l) as Record<string, unknown>) : null; if (p && Object.keys(p).length) e.lock = p; else delete e.lock; };
  const loot = () => { const lt = getString(tag, 'LootTable'); if (lt) { e.lootTable = short_(lt); const s = tag.v.get('LootTableSeed'); e.lootSeed = isNumeric(s) ? String(s.t === 'long' ? s.v : intValue(s)) : '0'; return true; } delete e.lootTable; delete e.lootSeed; return false; };
  const n = e.items?.length ?? 0;
  switch (e.type) {
    case 'vault': loadVault(e, tag); break;
    case 'enchanting_table': name(); break;
    case 'skull': {
      const n = tag.v.get('custom_name'); if (n) e.customName = textOf(n); else delete e.customName;
      const p = tag.v.get('profile'); if (p && (p.t === 'string' || p.t === 'compound')) e.profile = snbt(p); else delete e.profile;
      const s = tag.v.get('note_block_sound'); if (s?.t === 'string' && s.v) e.noteSound = ns(s.v); else delete e.noteSound;
      break;
    }
    case 'trial_spawner': loadTrial(e, tag); break;
    case 'chest': case 'barrel': case 'dispenser': case 'shulker_box': case 'hopper': case 'crafter':
      name(); lock(); if (!loot()) e.items = items(n);
      if (e.type === 'hopper') e.cooldown = getInt(tag, 'TransferCooldown', -1);
      if (e.type === 'crafter') { e.craftTicks = getInt(tag, 'crafting_ticks_remaining', 0); const ds = tag.v.get('disabled_slots'); e.disabled = ds?.t === 'int_array' ? ds.v.reduce((m, i) => (i >= 0 && i < 9 ? m | (1 << i) : m), 0) : 0; }
      break;
    case 'furnace': name(); lock(); e.cook = getInt(tag, 'cooking_time_spent', 0); e.cookTotal = getInt(tag, 'cooking_total_time', 0); e.lit = getInt(tag, 'lit_time_remaining', 0); e.litTotal = getInt(tag, 'lit_total_time', 0); e.speed = getFloat(tag, 'speed_multiplier', 1); e.items = items(n); { const ru = getCompound(tag, 'RecipesUsed'); e.used = ru ? Object.fromEntries([...ru.v].flatMap(([k, v]) => (isNumeric(v) ? [[short_(k), intValue(v)]] : []))) : {}; } break;
    case 'brewing': name(); lock(); e.brew = getInt(tag, 'BrewTime', 0); e.brewTotal = getInt(tag, 'total_brew_time', 0); e.items = items(n); e.uses = getInt(tag, 'Fuel', 0); e.usesTotal = getInt(tag, 'total_fuel', 0); e.brewSpeed = getFloat(tag, 'speed_multiplier', 1); break;
    case 'banner': e.patterns = (getList(tag, 'patterns') ?? []).flatMap((l) => (l.t === 'compound' && getString(l, 'pattern') ? [{ pattern: short_(getString(l, 'pattern')!), color: getString(l, 'color') ?? 'white' }] : [])); name(); break;
    case 'beacon': { const p = getString(tag, 'primary_effect'), s = getString(tag, 'secondary_effect'); e.primary = p ? short_(p) : null; e.secondary = s ? short_(s) : null; name(); lock(); break; }
    case 'campfire': e.items = items(4); { const ct = tag.v.get('CookingTimes'), tt = tag.v.get('CookingTotalTimes'); if (ct?.t === 'int_array') e.cookTimes = [0, 1, 2, 3].map((i) => ct.v[i] ?? 0); if (tt?.t === 'int_array') e.cookTotals = [0, 1, 2, 3].map((i) => tt.v[i] ?? 0); } break;
    case 'chiseled_bookshelf': e.items = items(6); e.last = getInt(tag, 'last_interacted_slot', -1); break;
    case 'shelf': e.items = items(3); e.alignBottom = getBool(tag, 'align_items_to_bottom', false); break;
    case 'command_block': g.commandBlocks.load(e, plain(tag) as Record<string, unknown>, e.cb); break;
    case 'decorated_pot': { const sh = getCompound(tag, 'sherds'), side = (k: string) => { const x = sh?.v.get(k); return x ? short_((x.t === 'string' ? x.v : getString(x as Compound, 'id')) ?? 'brick') : 'brick'; }; e.sherds = [side('back'), side('left'), side('right'), side('front')]; if (!loot()) { e.items = [stackOf(tag.v.get('item'), ok)]; } break; }
    case 'brushable': if (!loot()) e.item = stackOf(tag.v.get('item'), ok); break;
    case 'gateway': { const a = tag.v.get('Age'); e.age = isNumeric(a) ? Number(a.t === 'long' ? a.v : intValue(a)) : 0; const ex = tag.v.get('exit_portal'); if (ex?.t === 'int_array' && ex.v.length === 3) e.exit = ex.v.slice(); else delete e.exit; e.exact = getBool(tag, 'ExactTeleport', false); break; }
    case 'jukebox': { e.items = [stackOf(tag.v.get('RecordItem'), ok)]; const pp = tag.v.get('playlist_position'); if (pp && isNumeric(pp)) e.playlistPos = intValue(pp); else delete e.playlistPos; break; }
    case 'lectern': { const b = stackOf(tag.v.get('Book'), ok); e.item = b; e.page = b ? getInt(tag, 'Page', 0) : 0; break; }
    case 'sign': {
      // (each message a text component: a string as it is, any other in its styles)
      const tr = g.uiAssets.tr.bind(g.uiAssets), line = (m: Tag | undefined) => (!m ? '' : m.t === 'string' ? m.v : renderText(plain(m), { source: null, tr }));
      const side = (k: string): SignText | undefined => {
        const s = getCompound(tag, k); if (!s) return undefined;
        const msgs = getList(s, 'messages') ?? [], lines = [0, 1, 2, 3].map((i) => line(msgs[i]));
        const t: SignText = { lines, color: getString(s, 'color') ?? 'black', glow: getBool(s, 'has_glowing_text', false) };
        if (msgs.some((m) => m.t !== 'string')) t.raw = [0, 1, 2, 3].map((i) => ({ snbt: msgs[i] ? snbt(msgs[i]) : '""', text: lines[i] }));
        return t;
      };
      const f = side('front_text'), b = side('back_text'); if (f) e.front = f; if (b) e.back = b; e.waxed = getBool(tag, 'is_waxed', false);
      break;
    }
    case 'spawner': {
      const s = (e.spawner ??= { delay: 20, id: null, min: 200, max: 800, count: 4, maxNear: 6, range: 16, spawnRange: 4 });
      s.delay = getShort(tag, 'Delay', 20);
      if (tag.v.has('MinSpawnDelay')) { s.min = getShort(tag, 'MinSpawnDelay', 200); s.max = getShort(tag, 'MaxSpawnDelay', 800); s.count = getShort(tag, 'SpawnCount', 4); }
      if (tag.v.has('MaxNearbyEntities')) { s.maxNear = getShort(tag, 'MaxNearbyEntities', 6); s.range = getShort(tag, 'RequiredPlayerRange', 16); }
      if (tag.v.has('SpawnRange')) s.spawnRange = getShort(tag, 'SpawnRange', 4);
      const id = getString(getCompound(getCompound(tag, 'SpawnData'), 'entity'), 'id'); s.id = id ? short_(id) : null;
      break;
    }
    case 'sculk_sensor': e.freq = getInt(tag, 'last_vibration_frequency', 0); break;
    case 'sculk_shrieker': e.warning = getInt(tag, 'warning_level', 0); break;
    case 'potent_sulfur': { const n = tag.v.get('countdown'); if (isNumeric(n)) e.countdown = intValue(n); break; }
    case 'conduit': { const t = tag.v.get('Target'); g.conduits.state(e).target = null; if (t?.t === 'int_array' && t.v.length === 4) e.conduitTarget = t.v.map((n: number) => (n >>> 0).toString(16).padStart(8, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'); else delete e.conduitTarget; break; }
    case 'structure_block': g.structureBlocks.load(e, tag); break;
    case 'jigsaw': g.jigsaws.load(e, tag); break;
    case 'test_block': e.tb = loadTestBlockData(tag); break;
    case 'test_instance_block': e.ti = loadTestInstanceData(tag, e.ti ?? freshTestInstance()); break;
  }
  void DYES;
}
