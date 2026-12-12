// The data of a block entity as the game saves it (BlockEntity.saveWithFullMetadata: what its kind saves, its components,
// then its id and position), and loadWithComponents: data written back into it (/data merge and modify block).
import type { Game } from '../../engine/game';
import type { BlockEntity, SignText } from '../blockentity';
import type { ItemStack } from '../items';
import {
  type Tag, type Compound, compound, put, str, int, byte, short, float, long, list, intArray, isNumeric, intValue,
  getBool, getInt, getShort, getFloat, getString, getCompound, getList, plain, uuidInts,
} from './tag';
import { stackTag, stackOf, textOf } from './itemnbt';
import { DYES } from './entitydata';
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
/** ContainerHelper.saveAllItems: the full slots with their numbers */
function itemsTag(items: (ItemStack | null)[] | undefined): Tag {
  const out: Tag[] = [];
  (items ?? []).forEach((s, i) => { if (s && s.count > 0) { const c = compound({ Slot: byte(i) }); for (const [k, v] of stackTag(s).v) put(c, k, v); out.push(c); } });
  return list(out);
}
function signTextTag(t: SignText | undefined): Compound {
  const lines = t?.lines ?? ['', '', '', ''];
  return compound({ messages: list([0, 1, 2, 3].map((i) => str(lines[i] ?? ''))), color: str(t?.color ?? 'black'), has_glowing_text: byte(!!t?.glow) });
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
  const container = () => { if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); };
  switch (e.type) {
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
    case 'beacon': if (e.primary) put(c, 'primary_effect', str(ns(e.primary))); if (e.secondary) put(c, 'secondary_effect', str(ns(e.secondary))); put(c, 'Levels', int(e.levels ?? 0)); if (e.customName !== undefined) put(c, 'CustomName', str(e.customName)); break;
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
    case 'jukebox': if (e.items?.[0]) put(c, 'RecordItem', stackTag(e.items[0])); if (e.song) put(c, 'ticks_since_song_started', long(e.songTicks ?? 0)); break;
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
  const loot = () => { const lt = getString(tag, 'LootTable'); if (lt) { e.lootTable = short_(lt); const s = tag.v.get('LootTableSeed'); e.lootSeed = isNumeric(s) ? String(s.t === 'long' ? s.v : intValue(s)) : '0'; return true; } delete e.lootTable; delete e.lootSeed; return false; };
  const n = e.items?.length ?? 0;
  switch (e.type) {
    case 'chest': case 'barrel': case 'dispenser': case 'shulker_box': case 'hopper': case 'crafter':
      name(); if (!loot()) e.items = items(n);
      if (e.type === 'hopper') e.cooldown = getInt(tag, 'TransferCooldown', -1);
      if (e.type === 'crafter') { e.craftTicks = getInt(tag, 'crafting_ticks_remaining', 0); const ds = tag.v.get('disabled_slots'); e.disabled = ds?.t === 'int_array' ? ds.v.reduce((m, i) => (i >= 0 && i < 9 ? m | (1 << i) : m), 0) : 0; }
      break;
    case 'furnace': name(); e.cook = getInt(tag, 'cooking_time_spent', 0); e.cookTotal = getInt(tag, 'cooking_total_time', 0); e.lit = getInt(tag, 'lit_time_remaining', 0); e.litTotal = getInt(tag, 'lit_total_time', 0); e.speed = getFloat(tag, 'speed_multiplier', 1); e.items = items(n); { const ru = getCompound(tag, 'RecipesUsed'); e.used = ru ? Object.fromEntries([...ru.v].flatMap(([k, v]) => (isNumeric(v) ? [[short_(k), intValue(v)]] : []))) : {}; } break;
    case 'brewing': name(); e.brew = getInt(tag, 'BrewTime', 0); e.brewTotal = getInt(tag, 'total_brew_time', 0); e.items = items(n); e.uses = getInt(tag, 'Fuel', 0); e.usesTotal = getInt(tag, 'total_fuel', 0); e.brewSpeed = getFloat(tag, 'speed_multiplier', 1); break;
    case 'banner': e.patterns = (getList(tag, 'patterns') ?? []).flatMap((l) => (l.t === 'compound' && getString(l, 'pattern') ? [{ pattern: short_(getString(l, 'pattern')!), color: getString(l, 'color') ?? 'white' }] : [])); name(); break;
    case 'beacon': { const p = getString(tag, 'primary_effect'), s = getString(tag, 'secondary_effect'); e.primary = p ? short_(p) : null; e.secondary = s ? short_(s) : null; name(); break; }
    case 'campfire': e.items = items(4); { const ct = tag.v.get('CookingTimes'), tt = tag.v.get('CookingTotalTimes'); if (ct?.t === 'int_array') e.cookTimes = [0, 1, 2, 3].map((i) => ct.v[i] ?? 0); if (tt?.t === 'int_array') e.cookTotals = [0, 1, 2, 3].map((i) => tt.v[i] ?? 0); } break;
    case 'chiseled_bookshelf': e.items = items(6); e.last = getInt(tag, 'last_interacted_slot', -1); break;
    case 'shelf': e.items = items(3); e.alignBottom = getBool(tag, 'align_items_to_bottom', false); break;
    case 'command_block': g.commandBlocks.load(e, plain(tag) as Record<string, unknown>, e.cb); break;
    case 'decorated_pot': { const sh = getCompound(tag, 'sherds'), side = (k: string) => { const x = sh?.v.get(k); return x ? short_((x.t === 'string' ? x.v : getString(x as Compound, 'id')) ?? 'brick') : 'brick'; }; e.sherds = [side('back'), side('left'), side('right'), side('front')]; if (!loot()) { e.items = [stackOf(tag.v.get('item'), ok)]; } break; }
    case 'brushable': if (!loot()) e.item = stackOf(tag.v.get('item'), ok); break;
    case 'gateway': { const a = tag.v.get('Age'); e.age = isNumeric(a) ? Number(a.t === 'long' ? a.v : intValue(a)) : 0; const ex = tag.v.get('exit_portal'); if (ex?.t === 'int_array' && ex.v.length === 3) e.exit = ex.v.slice(); else delete e.exit; e.exact = getBool(tag, 'ExactTeleport', false); break; }
    case 'jukebox': e.items = [stackOf(tag.v.get('RecordItem'), ok)]; break;
    case 'lectern': { const b = stackOf(tag.v.get('Book'), ok); e.item = b; e.page = b ? getInt(tag, 'Page', 0) : 0; break; }
    case 'sign': {
      const side = (k: string): SignText | undefined => { const s = getCompound(tag, k); if (!s) return undefined; const msgs = getList(s, 'messages') ?? []; return { lines: [0, 1, 2, 3].map((i) => textOf(msgs[i])), color: getString(s, 'color') ?? 'black', glow: getBool(s, 'has_glowing_text', false) }; };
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
