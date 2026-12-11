// Slots as the commands reach them: SlotRanges (the names of single slots and of groups of them, `container.*`), an
// entity's slots (Entity.getSlot: the player's inventory, ender chest, cursor and crafting grid; the equipment of living
// things; the inventories of villagers, piglins, allays and horses; the item of a dropped stack or a frame; the slots of
// chest boats and carts) and the slots of a block that is a container (Container, with canPlaceItem).
import type { Game } from '../../engine/game';
import type { Ent } from './ents';
import type { Mob } from '../mobs/entity';
import type { ItemStack } from '../items';
import type { BlockEntity } from '../blockentity';

/** SlotAccess: what is in a slot, and putting something there (false when the slot will not take it) */
export interface SlotAccess { get(): ItemStack | null; set(s: ItemStack | null): boolean; }

/** SlotRanges: every name and the slots it stands for */
export const SLOT_RANGES = new Map<string, number[]>();
{
  const single = (name: string, id: number) => SLOT_RANGES.set(name, [id]);
  const range = (prefix: string, offset: number, n: number) => { const all: number[] = []; for (let i = 0; i < n; i++) { single(prefix + i, offset + i); all.push(offset + i); } SLOT_RANGES.set(prefix + '*', all); };
  single('contents', 0);
  range('container.', 0, 54); range('hotbar.', 0, 9); range('inventory.', 9, 27); range('enderchest.', 200, 27); range('mob.inventory.', 300, 8); range('horse.', 500, 15);
  single('weapon', 98); single('weapon.mainhand', 98); single('weapon.offhand', 99); SLOT_RANGES.set('weapon.*', [98, 99]);
  single('armor.head', 103); single('armor.chest', 102); single('armor.legs', 101); single('armor.feet', 100); single('armor.body', 105);
  SLOT_RANGES.set('armor.*', [103, 102, 101, 100, 105]);
  single('saddle', 106); single('horse.chest', 499); single('player.cursor', 499); range('player.crafting.', 500, 4);
}
/** the equipment slot of a slot number (LivingEntity.getEquipmentSlot) */
const EQUIP: Record<number, string> = { 98: 'mainhand', 99: 'offhand', 100: 'feet', 101: 'legs', 102: 'chest', 103: 'head', 105: 'body', 106: 'saddle' };
/** LivingEntity.getEquipmentSlotForItem: where an item goes when worn */
export function equipSlotOf(g: Game, id: string): string { const e = g.itemData.get(id, 'equippable') as { slot?: string } | undefined; return e?.slot ?? 'mainhand'; }
const arraySlot = (arr: (ItemStack | null)[], i: number): SlotAccess => ({ get: () => arr[i] ?? null, set: (s) => { arr[i] = s && s.count > 0 ? s : null; return true; } });

/** a mob's equipment, as the port keeps each piece */
export function mobEquipment(g: Game, m: Mob, slot: string): SlotAccess | null {
  const d = m.data as Record<string, any>;
  const horse = 'equip' in m && Array.isArray((m as unknown as { equip: unknown }).equip);
  if (horse && (slot === 'saddle' || slot === 'body')) { const eq = (m as unknown as { equip: (ItemStack | null)[] }).equip; return arraySlot(eq, slot === 'saddle' ? 0 : 1); }
  switch (slot) {
    case 'mainhand': return { get: () => d.handStack ?? (m.hand ? { id: m.hand, count: 1 } : null), set: (s) => { m.hand = s?.id ?? null; if (s) d.handStack = s; else delete d.handStack; return true; } };
    case 'offhand': return { get: () => d.offStack ?? (d.offhand ? { id: d.offhand, count: 1 } : null), set: (s) => { if (s) { d.offhand = s.id; d.offStack = s; } else { delete d.offhand; delete d.offStack; } return true; } };
    case 'head': case 'chest': case 'legs': case 'feet': {
      const i = { head: 0, chest: 1, legs: 2, feet: 3 }[slot];
      return {
        get: () => (d.armor as (ItemStack | null)[] | undefined)?.[i] ?? (slot === 'head' ? d.head ?? null : null),
        set: (s) => {
          const ar = (d.armor ??= [null, null, null, null]) as (ItemStack | null)[]; ar[i] = s;
          // (a head item that is no armour is drawn as itself: CustomHeadLayer)
          if (slot === 'head') { if (s && !g.itemData.get(s.id, 'equippable')?.asset_id) d.head = s; else delete d.head; }
          return true;
        },
      };
    }
    case 'body': return { get: () => d.body ?? null, set: (s) => { if (s) d.body = s; else delete d.body; return true; } };
    case 'saddle': return { get: () => (d.saddle && typeof d.saddle === 'object' ? d.saddle : d.saddle ? { id: 'saddle', count: 1 } : null), set: (s) => { d.saddle = s ?? undefined; return true; } };
  }
  return null;
}
/** Entity.getSlot */
export function entitySlot(g: Game, e: Ent, id: number): SlotAccess | null {
  const ref = e.ref as Record<string, any>;
  if (e.isPlayer) {
    const sv = g.survival, inv = sv.inv;
    // (the cursor and the crafting grid of the menu that is open)
    const menu = (g.ui.screen as { menu?: { carried: ItemStack | null; grid?: { items: (ItemStack | null)[] } } } | null)?.menu;
    if (id === 499) return menu ? { get: () => menu.carried, set: (s) => { menu.carried = s && s.count > 0 ? s : null; return true; } } : null;
    if (id >= 500 && id < 504) return menu?.grid && menu.grid.items.length === 4 ? arraySlot(menu.grid.items, id - 500) : null;
    if (id >= 0 && id < 36) return arraySlot(inv.items, id);
    if (id >= 200 && id < 227) return arraySlot(sv.enderItems, id - 200);
    const slot = EQUIP[id]; if (!slot) return null;
    const at = slot === 'mainhand' ? inv.selected : slot === 'offhand' ? 40 : slot === 'feet' ? 36 : slot === 'legs' ? 37 : slot === 'chest' ? 38 : slot === 'head' ? 39 : -1;
    if (at < 0) return null;
    // (LivingEntity.createEquipmentSlotAccess: the armour slots but the head take only what is worn there)
    const a = arraySlot(inv.items, at), strict = slot !== 'head' && slot !== 'mainhand' && slot !== 'offhand';
    return { get: a.get, set: (s) => (strict && s && equipSlotOf(g, s.id) !== slot ? false : a.set(s)) };
  }
  if ('def' in ref) {
    const m = ref as unknown as Mob, d = m.data as Record<string, any>;
    const slot = EQUIP[id];
    if (slot) {
      const a = mobEquipment(g, m, slot); if (!a) return null;
      const strict = slot !== 'head' && slot !== 'mainhand' && slot !== 'offhand';
      return strict ? { get: a.get, set: (s) => (s && equipSlotOf(g, s.id) !== slot ? false : a.set(s)) } : a;
    }
    // InventoryCarrier: the mob's own inventory from slot 300
    if (id >= 300 && id < 308) {
      const k = id - 300, inv = d.inv;
      if (Array.isArray(inv) || ['villager', 'pillager', 'piglin'].includes(m.def.type)) {
        const arr = Array.isArray(inv) ? inv : (d.inv = new Array(m.def.type === 'pillager' ? 5 : 8).fill(null));
        return k < (m.def.type === 'pillager' ? 5 : 8) ? arraySlot(arr, k) : null;
      }
      if (m.def.type === 'allay' && k === 0) return { get: () => d.inv ?? null, set: (s) => { d.inv = s && s.count > 0 ? s : undefined; return true; } };
      return null;
    }
    // AbstractHorse: the chest of a donkey, then its inventory from slot 500
    if ('equip' in m && Array.isArray((m as unknown as { items?: unknown }).items)) {
      if (id === 499) return { get: () => (d.chest ? { id: 'chest', count: 1 } : null), set: (s) => { if (!s) { d.chest = false; return true; } if (s.id !== 'chest') return false; if (!d.chest) { d.chest = true; } return true; } };
      const items = (m as unknown as { items: (ItemStack | null)[] }).items, k = id - 500;
      if (k >= 0 && k < items.length && d.chest) return arraySlot(items, k);
    }
    return null;
  }
  if (e.type === 'item' && id === 0) return { get: () => ref.stack, set: (s) => { if (s && s.count > 0) ref.stack = s; else ref.dead = true; return true; } };
  if ((e.type === 'item_frame' || e.type === 'glow_item_frame') && id === 0) return { get: () => ref.item ?? null, set: (s) => { ref.item = s; return true; } };
  // ItemDisplay.getSlot: its item (the client draws it anew)
  if (e.type === 'item_display' && id === 0) return { get: () => ref.item ?? null, set: (s) => { ref.item = s && s.count > 0 ? s : null; ref.dirty |= 1; return true; } };
  if (Array.isArray(ref.items) && id >= 0 && id < ref.items.length) return arraySlot(ref.items, id);
  return null;
}

/** a block entity that is a Container: its slots and what each will take (canPlaceItem) */
export interface BlockContainer { size: number; get(i: number): ItemStack | null; set(i: number, s: ItemStack | null): void; canPlace(i: number, s: ItemStack): boolean; changed(): void; }
const CONTAINERS = new Set(['chest', 'barrel', 'shulker_box', 'dispenser', 'hopper', 'furnace', 'brewing', 'crafter', 'chiseled_bookshelf', 'decorated_pot', 'jukebox', 'shelf']);
export function blockContainer(g: Game, x: number, y: number, z: number): BlockContainer | null {
  const bes = g.survival.blockEntities, e: BlockEntity | null = bes.ensure(x, y, z);
  if (!e || !CONTAINERS.has(e.type) || !e.items) return null;
  const items = e.items;
  const canPlace = (i: number, s: ItemStack): boolean => {
    switch (e.type) {
      case 'shulker_box': return !g.info.isA(s.id, 'ShulkerBoxBlock') && !s.id.endsWith('shulker_box');
      case 'furnace': return i === 2 ? false : i === 1 ? g.survival.blockEntities.isFuel(s.id) || s.id === 'bucket' : true;
      case 'brewing': return i === 4 ? s.id === 'blaze_powder' : i === 3 ? true : ['potion', 'splash_potion', 'lingering_potion', 'glass_bottle'].includes(s.id) && !items[i];
      case 'chiseled_bookshelf': return !items[i] && !!g.survival.gameData.itemTags?.['bookshelf_books']?.map((t) => t.replace(/^minecraft:/, '')).includes(s.id);
      case 'jukebox': return !items[0] && !!g.itemData.get(s.id, 'jukebox_playable');
      case 'crafter': return !((e.disabled ?? 0) & (1 << i));
      case 'decorated_pot': return !items[0] || (items[0].id === s.id && items[0].count < g.survival.items.maxStack(s.id));
      default: return true;
    }
  };
  return {
    size: items.length,
    get: (i) => items[i] ?? null,
    set: (i, s) => { if (e.type === 'jukebox') bes.jukeboxSet(e, s && s.count > 0 ? s : null); else items[i] = s && s.count > 0 ? s : null; },
    canPlace,
    changed: () => bes.changed(e),
  };
}
