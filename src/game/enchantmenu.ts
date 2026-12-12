// The enchanting table (EnchantmentMenu): an item and lapis lazuli go in, the bookshelves around the table decide how
// strong the three offers are, and the player's enchantment seed decides which enchantments they bring. The offers
// are rolled with Java's own random number generator, so a seed and a table give the same offers as in the game.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { ItemStack } from './items';
import type { Enchantments, ERandom } from './enchant';
import { LegacyRandom } from '../gen/random';

/** EnchantingTableBlock.BOOKSHELF_OFFSETS: the ring two blocks out, on the table's level and the one above */
export const BOOKSHELF_OFFSETS: [number, number, number][] = [];
for (let x = -2; x <= 2; x++) for (let y = 0; y <= 1; y++) for (let z = -2; z <= 2; z++) if (Math.abs(x) === 2 || Math.abs(z) === 2) BOOKSHELF_OFFSETS.push([x, y, z]);

export interface EnchantAccess {
  ench: Enchantments;
  /** EnchantingTableBlock.isValidBookShelf counted over the offsets */
  bookshelves(): number;
  /** the player's levels and seed (Player.experienceLevel, getEnchantmentSeed) */
  level(): number; seed(): number; creative(): boolean;
  /** Player.onEnchantmentPerformed: the levels are paid and the seed changes */
  paid(levels: number): void;
  /** the sound of a finished enchanting */
  sound(): void;
}
class OneItemSlot extends Slot { maxStack(): number { return 1; } }
class LapisSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number) { super(list, slot, x, y); this.icon = 'container/slot/lapis_lazuli'; }
  mayPlace(s: ItemStack): boolean { return s.id === 'lapis_lazuli'; }
}
export class EnchantmentMenu extends Menu {
  slotsList: StackList;
  costs = [0, 0, 0]; enchantClue = ['', '', '']; levelClue = [-1, -1, -1];
  private random = new LegacyRandom(0n);
  private rnd: ERandom = { nextInt: (n) => this.random.nextIntB(n), nextFloat: () => this.random.nextFloat() };
  private last: string | null = null;
  constructor(host: MenuHost, readonly table: EnchantAccess) {
    super(host);
    this.slotsList = { items: [null, null], changed: () => this.slotsChanged() };
    this.add(new OneItemSlot(this.slotsList, 0, 15, 47));
    this.add(new LapisSlot(this.slotsList, 1, 35, 47));
    this.addInventory(8, 84);
  }
  get seed(): number { return this.table.seed(); }
  /** the item in the table can take enchantments: it has an enchantability and none yet (ItemStack.isEnchantable) */
  private enchantable(s: ItemStack | null): boolean { return !!s && !!this.host.items.data.get(s.id, 'enchantable') && !(s.ench && Object.keys(s.ench).length); }
  /** EnchantmentMenu.slotsChanged: the three offers for the item */
  slotsChanged() {
    // (the offers are the server's, in the menu's data: a client's level access does nothing)
    if (this.remoteId !== undefined) return;
    const it = this.slotsList.items[0], key = it ? JSON.stringify(it) + this.seed : null;
    if (key === this.last) return;
    this.last = key;
    if (!it || !this.enchantable(it)) { this.costs = [0, 0, 0]; this.enchantClue = ['', '', '']; this.levelClue = [-1, -1, -1]; return; }
    const shelves = this.table.bookshelves(), E = this.table.ench;
    this.random.setSeed(BigInt(this.seed | 0));
    for (let i = 0; i < 3; i++) {
      this.costs[i] = E.cost(this.rnd, i, shelves, it); this.enchantClue[i] = ''; this.levelClue[i] = -1;
      if (this.costs[i] < i + 1) this.costs[i] = 0;
    }
    for (let i = 0; i < 3; i++) if (this.costs[i] > 0) {
      const list = this.list(it, i, this.costs[i]);
      if (list.length) { const e = list[this.random.nextIntB(list.length)]; this.enchantClue[i] = e[0]; this.levelClue[i] = e[1]; }
    }
  }
  /** EnchantmentMenu.getEnchantmentList: the enchantments of an offer; a book loses one of several */
  private list(it: ItemStack, slot: number, cost: number): [string, number][] {
    const E = this.table.ench;
    this.random.setSeed(BigInt((this.seed + slot) | 0));
    const list = E.select(this.rnd, it, cost, E.source('#minecraft:in_enchanting_table'));
    if (it.id === 'book' && list.length > 1) list.splice(this.random.nextIntB(list.length), 1);
    return list;
  }
  /** EnchantmentMenu.clickMenuButton: one of the three offers was clicked */
  clickButton(id: number): boolean {
    if (id < 0 || id > 2) return false;
    const it = this.slotsList.items[0], lapis = this.slotsList.items[1], need = id + 1, inf = this.table.creative();
    if ((!lapis || lapis.count < need) && !inf) return false;
    if (this.costs[id] <= 0 || !it || ((this.table.level() < need || this.table.level() < this.costs[id]) && !inf)) return false;
    // (on a server the enchanting is done there: the click goes to it)
    if (this.remoteId !== undefined) return true;
    const list = this.list(it, id, this.costs[id]);
    if (!list.length) return false;
    this.table.paid(need);
    // the enchant_item statistic
    this.host.stat?.('custom', 'enchant_item', 1);
    let res = it;
    if (it.id === 'book') { res = { id: 'enchanted_book', count: it.count, stored: {} }; this.slotsList.items[0] = res; }
    for (const [e, l] of list) {
      if (res.id === 'enchanted_book') res.stored![e] = Math.max(res.stored![e] ?? 0, l); else this.table.ench.enchant(res, e, l);
    }
    if (!inf && lapis) { lapis.count -= need; if (lapis.count <= 0) this.slotsList.items[1] = null; }
    // ENCHANTED_ITEM with the levels it cost
    this.host.adv?.enchantedItem(res, need);
    this.last = null; this.slotsChanged();
    this.table.sound();
    return true;
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    if (index === 0 || index === 1) { if (!this.moveTo(stack, 2, 38, true)) return null; }
    else if (stack.id === 'lapis_lazuli') { if (!this.moveTo(stack, 1, 2, true)) return null; }
    else {
      // one item into the table, if it is free
      if (this.slots[0].get() || !this.slots[0].mayPlace(stack)) return null;
      this.slots[0].set(this.host.items.copy(stack, 1)); stack.count--;
    }
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    return clicked;
  }
  removed() {
    super.removed();
    // EnchantmentMenu.removed: the item and the lapis go back to the player
    const l = this.slotsList.items;
    for (let i = 0; i < 2; i++) { const s = l[i]; if (s) { l[i] = null; this.giveBack(s); } }
  }
}
