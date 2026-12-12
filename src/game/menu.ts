// Container menus: slots over item lists and the click rules of AbstractContainerMenu (pick up, place, shift-click,
// number keys, drag to spread, double click to gather, throw), plus the inventory and crafting table menus.
import type { Items, ItemStack } from './items';
import type { Recipes } from './recipes';

/** a list of stacks that slots point into (Container) */
export interface StackList { items: (ItemStack | null)[]; changed?(): void; }
export interface MenuHost {
  items: Items;
  /** Inventory.add */ give(s: ItemStack): boolean;
  /** Player.drop; `thrown`: thrown out by the player (thrownFromHand: counted as dropped) */ drop(s: ItemStack, thrown?: boolean): void;
  creative(): boolean;
  /** EnchantmentEffectComponents.PREVENT_ARMOR_CHANGE: worn, it may not be taken off (Curse of Binding) */
  bound?(s: ItemStack): boolean;
  /** the player's 41 inventory slots */ inventory: StackList;
  /** ItemStack.onCraftedBySystem: what a crafted item does once it is taken (a map zoomed out or locked gets its new map) */
  crafted?(s: ItemStack): void;
  /** Player.awardStat (the crafted statistic of what is taken out of a result slot) */
  stat?(type: 'crafted' | 'custom', id: string, count: number): void;
  /** the player's advancements (the triggers of crafting, enchanting, brewing, trading) */
  readonly adv?: import('./advancements').Advancements;
  /** ResultContainer.setRecipeUsed: whether a recipe may make its result here (the limited crafting rule) */
  canUseRecipe?(id: string): boolean;
  /** what bundles hold, and a sound the player makes (Entity.playSound) */
  bundles?: import('./bundles').Bundles; sound?(name: string, volume: number, pitch: number): void;
}
export type ClickType = 'pickup' | 'quick_move' | 'swap' | 'clone' | 'throw' | 'quick_craft' | 'pickup_all';

export class Slot {
  index = 0;
  constructor(public list: StackList, public slot: number, public x: number, public y: number) {}
  get(): ItemStack | null { return this.list.items[this.slot]; }
  set(s: ItemStack | null) { this.list.items[this.slot] = s && s.count > 0 ? s : null; this.list.changed?.(); }
  mayPlace(_s: ItemStack): boolean { return true; }
  mayPickup(): boolean { return true; }
  maxStack(s: ItemStack, items: Items): number { return items.maxStack(s.id); }
  onTake(_taken: ItemStack) { /* result slots use up their ingredients */ }
  /** the empty slot shows this sprite (armour and off hand outlines) */
  icon: string | null = null;
  /** Slot.isActive: a slot that is not shown and cannot be clicked */
  active(): boolean { return true; }
  /** a result slot whose taken items count as crafted (ItemStack.onCraftedBy in checkTakeAchievements) */
  crafts = false;
}
/** ArmorSlot: one piece of the right kind */
class ArmorSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private kind: string, private items: Items, private host?: MenuHost) { super(list, slot, x, y); this.icon = 'container/slot/' + ({ head: 'helmet', chest: 'chestplate', legs: 'leggings', feet: 'boots' } as Record<string, string>)[kind]; }
  mayPlace(s: ItemStack): boolean { return this.items.data.get(s.id, 'equippable')?.slot === this.kind; }
  /** ArmorSlot.mayPickup: not what Curse of Binding holds on, but in creative */
  mayPickup(): boolean { const s = this.get(); return !s || !this.host?.bound || this.host.creative() || !this.host.bound(s); }
  maxStack(): number { return 1; }
}
/** ResultSlot: nothing goes in; taking the result uses up one of every ingredient */
class ResultSlot extends Slot {
  crafts = true;
  constructor(list: StackList, x: number, y: number, private menu: CraftingBase) { super(list, 0, x, y); }
  mayPlace(): boolean { return false; }
  onTake(t: ItemStack) { this.menu.crafted(t); this.menu.awardUsedRecipes(); this.menu.takeResult(); }
}

export abstract class Menu {
  slots: Slot[] = [];
  /** the server's id of this menu when it is a server's container (multiplayer: 0 for the inventory menu) */
  remoteId: number | undefined = undefined;
  /** the stack on the cursor lives in a box, so that the creative item picker can share the one of the inventory menu */
  cursor: { stack: ItemStack | null } = { stack: null };
  get carried(): ItemStack | null { return this.cursor.stack; }
  set carried(s: ItemStack | null) { this.cursor.stack = s; }
  private dragStatus = 0; private dragType = 0; private dragSlots: Slot[] = [];
  constructor(protected host: MenuHost) {}
  add(s: Slot): Slot { s.index = this.slots.length; this.slots.push(s); return s; }
  /** ResultSlot.checkTakeAchievements: items taken out of a result slot count as crafted (ItemStack.onCraftedBy) */
  protected craftStat(slot: Slot, id: string, count: number) { if (slot.crafts && count > 0) this.host.stat?.('crafted', id, count); }
  /** Slot.onTake after a stack was taken out of it by a click */
  protected take(slot: Slot, t: ItemStack) { this.craftStat(slot, t.id, t.count); slot.onTake(t); }
  /** addStandardInventorySlots: three rows of the main inventory, then the hotbar */
  protected addInventory(left: number, top: number) {
    const inv = this.host.inventory;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 9; x++) this.add(new Slot(inv, x + (y + 1) * 9, left + x * 18, top + y * 18));
    for (let x = 0; x < 9; x++) this.add(new Slot(inv, x, left + x * 18, top + 58));
  }
  abstract quickMove(index: number): ItemStack | null;
  /** the menu closes: what the cursor holds and what lies in temporary slots goes back to the player */
  removed() { if (this.carried) { this.giveBack(this.carried); this.carried = null; } }
  /** Inventory.placeItemBackInInventory: into the inventory, the rest on the ground */
  protected giveBack(s: ItemStack) { if (this.remoteId !== undefined) return; this.host.give(s); if (s.count > 0) this.host.drop(s); }
  private same(a: ItemStack | null, b: ItemStack | null) { return this.host.items.same(a, b); }
  private max(s: ItemStack) { return this.host.items.maxStack(s.id); }
  /** Slot.safeInsert: moves up to `amount` items of the stack into the slot, returns what is left of the stack */
  private safeInsert(slot: Slot, s: ItemStack, amount: number): ItemStack | null {
    if (s.count <= 0 || !slot.mayPlace(s)) return s;
    const cur = slot.get(), n = Math.min(Math.min(amount, s.count), slot.maxStack(s, this.host.items) - (cur ? cur.count : 0));
    if (n <= 0) return s;
    if (!cur) { slot.set(this.host.items.copy(s, n)); s.count -= n; }
    else if (this.same(cur, s)) { s.count -= n; cur.count += n; slot.set(cur); }
    return s.count > 0 ? s : null;
  }
  /**
   * BundleItem.overrideStackedOnOther (the bundle on the cursor: a click takes in what fits of the slot's stack, a right click
   * on an empty slot lets one stack out) and overrideOtherStackedOnMe (the bundle in the slot: a click puts the cursor's
   * stack in, a right click with nothing takes one out); true when the click was the bundle's
   */
  private bundleClick(slot: Slot, primary: boolean, clicked: ItemStack | null, carried: ItemStack | null): boolean {
    const b = this.host.bundles; if (!b) return false;
    const snd = (k: string, v: number, p: number) => this.host.sound?.(k, v, p), insert = () => snd('item.bundle.insert', 0.8, 0.8 + Math.random() * 0.4), fail = () => snd('item.bundle.insert_fail', 1, 1), out = () => snd('item.bundle.remove_one', 0.8, 0.8 + Math.random() * 0.4);
    if (carried && b.is(carried.id)) {
      if (primary && clicked) {
        // Mutable.tryTransfer: what fits of the slot's stack, as far as the slot lets it go
        const t = b.canHold(clicked) ? this.safeTake(slot, clicked.count, b.roomFor(carried, clicked)) : null;
        if (t && b.tryInsert(carried, t) > 0) insert(); else fail();
        return true;
      }
      if (!primary && !clicked) {
        const r = b.removeOne(carried);
        if (r) { const left = this.safeInsert(slot, r, r.count); if (left && left.count > 0) b.tryInsert(carried, left); else out(); }
        return true;
      }
    }
    if (clicked && b.is(clicked.id)) {
      // Slot.allowModification
      const may = slot.mayPickup() && slot.mayPlace(clicked);
      if (primary && carried) { if (may && b.tryInsert(clicked, carried) > 0) insert(); else fail(); if (carried.count <= 0) this.carried = null; return true; }
      if (!primary && !carried) { if (may) { const r = b.removeOne(clicked); if (r) { out(); this.carried = r; } } return true; }
      b.toggleSelected(clicked, -1);
      return false;
    }
    return false;
  }
  /** Slot.tryRemove */
  private tryRemove(slot: Slot, amount: number, maxAmount: number): ItemStack | null {
    const cur = slot.get();
    if (!cur || !slot.mayPickup()) return null;
    if (!(slot.mayPickup() && slot.mayPlace(cur)) && maxAmount < cur.count) return null;
    amount = Math.min(amount, maxAmount, cur.count); if (amount <= 0) return null;
    const out = this.host.items.copy(cur, amount);
    cur.count -= amount; slot.set(cur.count > 0 ? cur : null);
    return out;
  }
  private safeTake(slot: Slot, amount: number, maxAmount: number): ItemStack | null { const t = this.tryRemove(slot, amount, maxAmount); if (t) this.take(slot, t); return t; }
  /** AbstractContainerMenu.canItemQuickReplace */
  static canQuickReplace(slot: Slot | null, s: ItemStack, ignoreSize: boolean, items: Items): boolean {
    const cur = slot ? slot.get() : null;
    if (cur && items.same(s, cur)) return cur.count + (ignoreSize ? 0 : s.count) <= items.maxStack(s.id);
    return !cur;
  }
  /** moveItemStackTo: first onto matching stacks, then into the first free slot. The stack keeps what did not fit. */
  moveTo(s: ItemStack, start: number, end: number, backwards: boolean): boolean {
    let changed = false; const it = this.host.items;
    if (it.maxStack(s.id) > 1) {
      for (let i = backwards ? end - 1 : start; s.count > 0 && (backwards ? i >= start : i < end); i += backwards ? -1 : 1) {
        const slot = this.slots[i], t = slot.get();
        if (!t || !it.same(s, t)) continue;
        const total = t.count + s.count, max = slot.maxStack(t, it);
        if (total <= max) { s.count = 0; t.count = total; slot.set(t); changed = true; }
        else if (t.count < max) { s.count -= max - t.count; t.count = max; slot.set(t); changed = true; }
      }
    }
    if (s.count > 0) for (let i = backwards ? end - 1 : start; backwards ? i >= start : i < end; i += backwards ? -1 : 1) {
      const slot = this.slots[i];
      if (!slot.get() && slot.mayPlace(s)) { const n = Math.min(s.count, slot.maxStack(s, it)); slot.set(it.copy(s, n)); s.count -= n; changed = true; break; }
    }
    return changed;
  }
  private resetDrag() { this.dragStatus = 0; this.dragSlots = []; }
  /** AbstractContainerMenu.doClick. slot -999 is a click outside the window. */
  click(index: number, button: number, type: ClickType) {
    const it = this.host.items, inv = this.host.inventory;
    if (type === 'quick_craft') {
      const expected = this.dragStatus; this.dragStatus = button & 3;
      if ((expected !== 1 || this.dragStatus !== 2) && expected !== this.dragStatus) this.resetDrag();
      else if (!this.carried) this.resetDrag();
      else if (this.dragStatus === 0) {
        this.dragType = (button >> 2) & 3;
        if (this.dragType === 0 || this.dragType === 1 || (this.dragType === 2 && this.host.creative())) { this.dragStatus = 1; this.dragSlots = []; } else this.resetDrag();
      } else if (this.dragStatus === 1) {
        const slot = this.slots[index], c = this.carried;
        if (slot && Menu.canQuickReplace(slot, c, true, it) && slot.mayPlace(c) && (this.dragType === 2 || c.count > this.dragSlots.length) && this.canDragTo(slot) && !this.dragSlots.includes(slot)) this.dragSlots.push(slot);
      } else if (this.dragStatus === 2) {
        if (this.dragSlots.length) {
          if (this.dragSlots.length === 1) { const s = this.dragSlots[0].index; this.resetDrag(); this.click(s, this.dragType, 'pickup'); return; }
          const source = it.copy(this.carried); let remaining = this.carried.count;
          for (const slot of this.dragSlots) {
            const c = this.carried;
            if (Menu.canQuickReplace(slot, c, true, it) && slot.mayPlace(c) && (this.dragType === 2 || c.count >= this.dragSlots.length) && this.canDragTo(slot)) {
              const have = slot.get()?.count ?? 0, max = Math.min(it.maxStack(source.id), slot.maxStack(source, it));
              const per = this.dragType === 0 ? Math.floor(source.count / this.dragSlots.length) : this.dragType === 1 ? 1 : it.maxStack(source.id);
              const n = Math.min(per + have, max);
              remaining -= n - have; slot.set(it.copy(source, n));
            }
          }
          source.count = remaining; this.carried = remaining > 0 ? source : null;
        }
        this.resetDrag();
      } else this.resetDrag();
      return;
    }
    if (this.dragStatus !== 0) { this.resetDrag(); return; }
    if ((type === 'pickup' || type === 'quick_move') && (button === 0 || button === 1)) {
      if (index === -999) {
        if (this.carried) { if (button === 0) { this.host.drop(this.carried, true); this.carried = null; } else { this.host.drop(it.copy(this.carried, 1), true); if (--this.carried.count <= 0) this.carried = null; } }
        return;
      }
      if (index < 0) return;
      const slot = this.slots[index];
      if (type === 'quick_move') {
        if (!slot.mayPickup()) return;
        let clicked = this.quickMove(index);
        while (clicked && slot.get() && slot.get()!.id === clicked.id) clicked = this.quickMove(index);
        return;
      }
      const clicked = slot.get(), carried = this.carried;
      // tryItemClickBehaviourOverride: a bundle on the cursor or in the slot takes things in or gives them out
      if (this.bundleClick(slot, button === 0, clicked, carried)) { slot.list.changed?.(); return; }
      if (!clicked) { if (carried) this.carried = this.safeInsert(slot, carried, button === 0 ? carried.count : 1); }
      else if (slot.mayPickup()) {
        if (!carried) { const t = this.tryRemove(slot, button === 0 ? clicked.count : (clicked.count + 1) >> 1, 2147483647); if (t) { this.carried = t; this.take(slot, t); } }
        else if (slot.mayPlace(carried)) {
          if (this.same(clicked, carried)) this.carried = this.safeInsert(slot, carried, button === 0 ? carried.count : 1);
          else if (carried.count <= slot.maxStack(carried, it)) { this.carried = clicked; slot.set(carried); }
        } else if (this.same(clicked, carried)) { const t = this.tryRemove(slot, clicked.count, this.max(carried) - carried.count); if (t) { carried.count += t.count; this.take(slot, t); } }
      }
      return;
    }
    if (type === 'swap' && ((button >= 0 && button < 9) || button === 40)) {
      const target = this.slots[index]; if (!target) return;
      const source = inv.items[button], t = target.get();
      if (!source && !t) return;
      if (!source) { if (target.mayPickup()) { inv.items[button] = t; target.set(null); this.take(target, t!); } }
      else if (!t) {
        if (target.mayPlace(source)) { const max = target.maxStack(source, it); if (source.count > max) { target.set(it.copy(source, max)); source.count -= max; } else { inv.items[button] = null; target.set(source); } }
      } else if (target.mayPickup() && target.mayPlace(source)) {
        const max = target.maxStack(source, it);
        if (source.count > max) { target.set(it.copy(source, max)); source.count -= max; this.take(target, t); if (!this.host.give(t) || t.count > 0) this.host.drop(t, true); }
        else { inv.items[button] = t; target.set(source); this.take(target, t); }
      }
      return;
    }
    if (type === 'clone' && this.host.creative() && !this.carried && index >= 0) { const s = this.slots[index]?.get(); if (s) this.carried = it.copy(s, it.maxStack(s.id)); return; }
    if (type === 'throw' && !this.carried && index >= 0) {
      const slot = this.slots[index]; if (!slot) return;
      const amount = button === 0 ? 1 : slot.get()?.count ?? 0;
      let t = this.safeTake(slot, amount, 2147483647); if (t) this.host.drop(t, true);
      if (button === 1) while (t && slot.get() && slot.get()!.id === t.id) { t = this.safeTake(slot, amount, 2147483647); if (t) this.host.drop(t, true); }
      return;
    }
    if (type === 'pickup_all' && index >= 0) {
      const slot = this.slots[index], carried = this.carried;
      if (carried && (!slot.get() || !slot.mayPickup())) {
        const start = button === 0 ? 0 : this.slots.length - 1, step = button === 0 ? 1 : -1;
        for (let pass = 0; pass < 2; pass++) for (let i = start; i >= 0 && i < this.slots.length && carried.count < this.max(carried); i += step) {
          const t = this.slots[i], s = t.get();
          if (s && Menu.canQuickReplace(t, carried, true, it) && t.mayPickup() && this.canPickAll(t)) {
            if (pass !== 0 || s.count !== it.maxStack(s.id)) { const r = this.safeTake(t, s.count, this.max(carried) - carried.count); if (r) carried.count += r.count; }
          }
        }
      }
    }
  }
  /** canTakeItemForPickAll: double clicking does not empty result slots */
  canPickAll(_slot: Slot): boolean { return true; }
  /** canDragTo: slots a dragged stack may be spread over */
  canDragTo(_slot: Slot): boolean { return true; }
}

/** shared by the 2 x 2 grid of the inventory and the 3 x 3 grid of the crafting table */
export abstract class CraftingBase extends Menu {
  grid: StackList; result: StackList = { items: [null] };
  constructor(host: MenuHost, protected recipes: Recipes, public gridW: number, public gridH: number) {
    super(host);
    this.grid = { items: new Array(gridW * gridH).fill(null), changed: () => this.gridChanged() };
  }
  /** slotChangedCraftingGrid */
  /** the recipe the result comes from */
  recipe: string | null = null;
  gridChanged() {
    // (on a server the result is the server's to say: slotChangedCraftingGrid runs only on a ServerLevel)
    if (this.remoteId !== undefined) return;
    const c = this.recipes.craft(this.grid.items, this.gridW, this.gridH), allowed = !c || (this.host.canUseRecipe?.(c.id) ?? true);
    this.result.items[0] = allowed ? c?.result ?? null : null; this.recipe = allowed ? c?.id ?? null : null;
  }
  /** ResultSlot.checkTakeAchievements: the taken result is crafted (ItemStack.onCraftedBySystem) */
  crafted(s: ItemStack) { this.host.crafted?.(s); }
  /** RecipeCraftingHolder.awardUsedRecipes: RECIPE_CRAFTED with what is in the grid, and the recipe is known from now on */
  awardUsedRecipes() { if (this.recipe) this.host.adv?.usedRecipe(this.recipe, this.grid.items); }
  /** ResultSlot.onTake: one of every ingredient is used up; buckets and bottles stay behind (and a copied banner's pattern) */
  takeResult() {
    const g = this.grid.items, it = this.host.items;
    for (let i = 0; i < g.length; i++) {
      const s = g[i]; if (!s) continue;
      const r = this.recipes.remaining(this.recipe, s);
      if (--s.count <= 0) g[i] = null;
      if (r) { if (!g[i]) g[i] = r; else if (it.same(g[i], r)) g[i]!.count += r.count; else if (!this.host.give(r) || r.count > 0) this.host.drop(r); }
    }
    this.gridChanged();
  }
  canPickAll(slot: Slot): boolean { return slot.list !== this.result; }
  canDragTo(slot: Slot): boolean { return slot.list !== this.result; }
  removed() { super.removed(); const g = this.grid.items; for (let i = 0; i < g.length; i++) { const s = g[i]; if (s) { g[i] = null; this.giveBack(s); } } this.result.items[0] = null; }
}

/** InventoryMenu: 0 result, 1-4 crafting, 5-8 armour (head to feet), 9-35 main, 36-44 hotbar, 45 off hand */
export class InventoryMenu extends CraftingBase {
  constructor(host: MenuHost, recipes: Recipes) {
    super(host, recipes, 2, 2);
    const inv = host.inventory;
    this.add(new ResultSlot(this.result, 154, 28, this));
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) this.add(new Slot(this.grid, x + y * 2, 98 + x * 18, 18 + y * 18));
    ['head', 'chest', 'legs', 'feet'].forEach((kind, i) => this.add(new ArmorSlot(inv, 39 - i, 8, 8 + i * 18, kind, host.items, host)));
    this.addInventory(8, 84);
    const off = this.add(new Slot(inv, 40, 77, 62)); off.icon = 'container/slot/shield';
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const it = this.host.items, clicked = it.copy(stack), kind: string | undefined = it.data.get(stack.id, 'equippable')?.slot;
    const armor = kind === 'head' ? 5 : kind === 'chest' ? 6 : kind === 'legs' ? 7 : kind === 'feet' ? 8 : -1;
    let ok: boolean;
    if (index === 0) { this.crafted(stack); ok = this.moveTo(stack, 9, 45, true); }
    else if (index >= 1 && index < 9) ok = this.moveTo(stack, 9, 45, false);
    else if (armor >= 0 && !this.slots[armor].get()) ok = this.moveTo(stack, armor, armor + 1, false);
    else if (kind === 'offhand' && !this.slots[45].get()) ok = this.moveTo(stack, 45, 46, false);
    else if (index >= 9 && index < 36) ok = this.moveTo(stack, 36, 45, false);
    else if (index >= 36 && index < 45) ok = this.moveTo(stack, 9, 36, false);
    else ok = this.moveTo(stack, 9, 45, false);
    if (!ok) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    this.craftStat(slot, clicked.id, clicked.count - stack.count);
    slot.onTake(stack);
    if (index === 0 && stack.count > 0) this.host.drop(stack);
    return clicked;
  }
}

/** CraftingMenu: 0 result, 1-9 grid, 10-36 main, 37-45 hotbar */
export class CraftingMenu extends CraftingBase {
  constructor(host: MenuHost, recipes: Recipes) {
    super(host, recipes, 3, 3);
    this.add(new ResultSlot(this.result, 124, 35, this));
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) this.add(new Slot(this.grid, x + y * 3, 30 + x * 18, 17 + y * 18));
    this.addInventory(8, 84);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    let ok: boolean;
    if (index === 0) { this.crafted(stack); ok = this.moveTo(stack, 10, 46, true); }
    else if (index >= 10 && index < 46) ok = this.moveTo(stack, 1, 10, false) || (index < 37 ? this.moveTo(stack, 37, 46, false) : this.moveTo(stack, 10, 37, false));
    else ok = this.moveTo(stack, 10, 46, false);
    if (!ok) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    this.craftStat(slot, clicked.id, clicked.count - stack.count);
    slot.onTake(stack);
    if (index === 0 && stack.count > 0) this.host.drop(stack);
    return clicked;
  }
}

/** ChestMenu: rows of nine container slots (one or two chests), then the player inventory */
export class ChestMenu extends Menu {
  rows: number;
  /** `rows`: one list of that many rows (a server's generic_9xN menu) instead of three rows a list */
  constructor(host: MenuHost, lists: StackList[], private onClose: () => void = () => {}, rows?: number) {
    super(host);
    this.rows = rows ?? lists.length * 3;
    if (rows !== undefined) { for (let y = 0; y < rows; y++) for (let x = 0; x < 9; x++) this.add(new Slot(lists[0], x + y * 9, 8 + x * 18, 18 + y * 18)); }
    else lists.forEach((list, k) => { for (let y = 0; y < 3; y++) for (let x = 0; x < 9; x++) this.add(new Slot(list, x + y * 9, 8 + x * 18, 18 + (k * 3 + y) * 18)); });
    this.addInventory(8, 103 + (this.rows - 4) * 18);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), n = this.rows * 9;
    if (!(index < n ? this.moveTo(stack, n, this.slots.length, true) : this.moveTo(stack, 0, n, false))) return null;
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
  removed() { super.removed(); this.onClose(); }
}

/** ShulkerBoxSlot: anything but another shulker box (Item.canFitInsideContainerItems) */
class ShulkerBoxSlot extends Slot {
  mayPlace(s: ItemStack): boolean { return !/shulker_box$/.test(s.id); }
}
/** ShulkerBoxMenu: the box's 27 slots over the player inventory */
export class ShulkerBoxMenu extends Menu {
  constructor(host: MenuHost, list: StackList, private onClose: () => void = () => {}) {
    super(host);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 9; x++) this.add(new ShulkerBoxSlot(list, x + y * 9, 8 + x * 18, 18 + y * 18));
    this.addInventory(8, 84);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    if (!(index < 27 ? this.moveTo(stack, 27, this.slots.length, true) : this.moveTo(stack, 0, 27, false))) return null;
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
  removed() { super.removed(); this.onClose(); }
}
/** DispenserMenu (dispensers and droppers): a 3 x 3 grid over the player inventory */
export class DispenserMenu extends Menu {
  constructor(host: MenuHost, list: StackList) {
    super(host);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) this.add(new Slot(list, x + y * 3, 62 + x * 18, 17 + y * 18));
    this.addInventory(8, 84);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    if (!(index < 9 ? this.moveTo(stack, 9, 45, true) : this.moveTo(stack, 0, 9, false))) return null;
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
}
/** what a crafter's menu works with (CrafterBlockEntity) */
export interface CrafterAccess {
  list: StackList;
  disabled(i: number): boolean;
  setSlotState(i: number, enabled: boolean): void;
  /** whether it is triggered (the redstone arrow lights up) */
  powered(): boolean;
  /** what the grid would craft */
  preview(): ItemStack | null;
}
/** CrafterSlot: nothing goes into a slot switched off, and a change shows a new result */
class CrafterSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private menu: CrafterMenu) { super(list, slot, x, y); }
  mayPlace(s: ItemStack): boolean { return !this.menu.isSlotDisabled(this.slot) && super.mayPlace(s); }
  set(s: ItemStack | null) { super.set(s); this.menu.refresh(); }
}
/** NonInteractiveResultSlot: shows what the crafter would make; nothing goes in or comes out */
class PreviewSlot extends Slot {
  mayPlace(): boolean { return false; }
  mayPickup(): boolean { return false; }
}
/** CrafterMenu: the crafter's nine slots, the inventory, and the result the grid would craft */
export class CrafterMenu extends Menu {
  readonly result: StackList = { items: [null] };
  constructor(host: MenuHost, readonly crafter: CrafterAccess) {
    super(host);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) this.add(new CrafterSlot(crafter.list, x + y * 3, 26 + x * 18, 17 + y * 18, this));
    this.addInventory(8, 84);
    this.add(new PreviewSlot(this.result, 0, 134, 35));
    this.refresh();
  }
  isSlotDisabled(i: number): boolean { return i >= 0 && i < 9 && this.crafter.disabled(i); }
  setSlotState(i: number, enabled: boolean) { this.crafter.setSlotState(i, enabled); this.refresh(); }
  get powered(): boolean { return this.crafter.powered(); }
  /** refreshRecipeResult */
  refresh() { this.result.items[0] = this.crafter.preview(); }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack || index === 45) return null;
    const clicked = this.host.items.copy(stack);
    if (!(index < 9 ? this.moveTo(stack, 9, 45, true) : this.moveTo(stack, 0, 9, false))) return null;
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
}
/** HopperMenu: five slots in a row */
export class HopperMenu extends Menu {
  constructor(host: MenuHost, list: StackList) {
    super(host);
    for (let x = 0; x < 5; x++) this.add(new Slot(list, x, 44 + x * 18, 20));
    this.addInventory(8, 51);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), n = 5;
    if (!(index < n ? this.moveTo(stack, n, this.slots.length, true) : this.moveTo(stack, 0, n, false))) return null;
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
}
/** what the menu of a mount needs: its saddle and armour slots, its chest, and what may go where (AbstractHorse) */
export interface MountAccess {
  equip: StackList; chest: StackList | null;
  /** the chest's columns (five, a llama's strength); the sprite of the empty armour slot (a llama's carpet) */
  columns: number; armorIcon: string;
  saddleOk(id: string): boolean; armorOk(id: string): boolean; saddleActive(): boolean; armorActive(): boolean;
}
/** HorseInventoryMenu's ArmorSlot: one item of the kind the mount takes, shown only where the mount has the slot */
class MountSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private ok: (id: string) => boolean, private on: () => boolean, icon: string) { super(list, slot, x, y); this.icon = icon; }
  mayPlace(s: ItemStack): boolean { return this.ok(s.id); }
  maxStack(): number { return 1; }
  active(): boolean { return this.on(); }
}
/** HorseInventoryMenu: the saddle and armour slots, five columns of chest for a donkey or mule that carries one, the player inventory */
export class HorseInventoryMenu extends Menu {
  columns: number;
  constructor(host: MenuHost, readonly mount: MountAccess) {
    super(host);
    this.add(new MountSlot(mount.equip, 0, 8, 18, (id) => mount.saddleOk(id), () => mount.saddleActive(), 'container/slot/saddle'));
    this.add(new MountSlot(mount.equip, 1, 8, 36, (id) => mount.armorOk(id), () => mount.armorActive(), mount.armorIcon));
    this.columns = mount.chest ? mount.columns : 0;
    if (mount.chest) for (let y = 0; y < 3; y++) for (let x = 0; x < this.columns; x++) this.add(new Slot(mount.chest, x + y * this.columns, 80 + x * 18, 18 + y * 18));
    this.addInventory(8, 84);
  }
  /** AbstractMountInventoryMenu.quickMoveStack: out to the player; in to the armour, the saddle, then the chest; else between inventory and hotbar */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), start = 2 + this.columns * 3, armor = this.slots[1], saddle = this.slots[0];
    if (index < start) { if (!this.moveTo(stack, start, this.slots.length, true)) return null; }
    else if (armor.mayPlace(stack) && !armor.get()) { if (!this.moveTo(stack, 1, 2, false)) return null; }
    else if (saddle.mayPlace(stack) && !saddle.get()) { if (!this.moveTo(stack, 0, 1, false)) return null; }
    else if (this.columns === 0 || !this.moveTo(stack, 2, start, false)) {
      const end = start + 27, hotEnd = end + 9;
      if (index >= end && index < hotEnd) this.moveTo(stack, start, end, false);
      else if (index >= start && index < end) this.moveTo(stack, end, hotEnd, false);
      slot.set(stack.count > 0 ? stack : null);
      return null;
    }
    slot.set(stack.count > 0 ? stack : null);
    return clicked;
  }
}
/** what a furnace menu needs to know about its furnace */
export interface FurnaceAccess { list: StackList; canSmelt(id: string): boolean; isFuel(id: string): boolean; takeXp(): void; litProgress(): number; burnProgress(): number; lit(): boolean; }
class FuelSlot extends Slot {
  constructor(list: StackList, x: number, y: number, private f: FurnaceAccess) { super(list, 1, x, y); }
  mayPlace(s: ItemStack): boolean { return this.f.isFuel(s.id) || s.id === 'bucket'; }
  maxStack(s: ItemStack, items: Items): number { return s.id === 'bucket' ? 1 : items.maxStack(s.id); }
}
class FurnaceResultSlot extends Slot {
  crafts = true;
  constructor(list: StackList, x: number, y: number, private f: FurnaceAccess) { super(list, 2, x, y); }
  mayPlace(): boolean { return false; }
  onTake() { this.f.takeXp(); }
}
/** what the brewing stand's menu sees of its block entity (the slots, and ContainerData: brew time and fuel) */
export interface BrewingAccess {
  list: StackList; isPotionInput(id: string): boolean; isReagent(id: string): boolean; isFuel(id: string): boolean;
  brew(): number; brewTotal(): number; uses(): number; usesTotal(): number;
}
/** BrewingStandMenu.PotionSlot: one bottle at a time */
class PotionSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private b: BrewingAccess, private host: MenuHost) { super(list, slot, x, y); this.icon = 'container/slot/potion'; }
  mayPlace(s: ItemStack): boolean { return this.b.isPotionInput(s.id); }
  maxStack(): number { return 1; }
  /** BREWED_POTION: whatever potion is taken out */
  onTake(t: ItemStack) { if (t.potion) this.host.adv?.brewedPotion(t.potion); }
}
class ReagentSlot extends Slot {
  constructor(list: StackList, private b: BrewingAccess) { super(list, 3, 79, 17); }
  mayPlace(s: ItemStack): boolean { return this.b.isReagent(s.id); }
}
class BrewingFuelSlot extends Slot {
  constructor(list: StackList, private b: BrewingAccess) { super(list, 4, 17, 17); this.icon = 'container/slot/brewing_fuel'; }
  mayPlace(s: ItemStack): boolean { return this.b.isFuel(s.id); }
}
/** BrewingStandMenu: 0-2 bottles, 3 reagent, 4 fuel, 5-31 main, 32-40 hotbar */
export class BrewingStandMenu extends Menu {
  constructor(host: MenuHost, public stand: BrewingAccess) {
    super(host);
    const l = stand.list;
    this.add(new PotionSlot(l, 0, 56, 51, stand, host)); this.add(new PotionSlot(l, 1, 79, 58, stand, host)); this.add(new PotionSlot(l, 2, 102, 51, stand, host));
    this.add(new ReagentSlot(l, stand)); this.add(new BrewingFuelSlot(l, stand));
    this.addInventory(8, 84);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), b = this.stand;
    let ok = true;
    if ((index < 0 || index > 2) && index !== 3 && index !== 4) {
      // fuel first (and what does not fit there may still be a reagent), then the reagent slot, then the bottles
      if (b.isFuel(clicked.id)) {
        // (the game stops here once the fuel went in, keeping what is left where it was)
        if (this.moveTo(stack, 4, 5, false) || (b.isReagent(stack.id) && !this.moveTo(stack, 3, 4, false))) { slot.set(stack.count > 0 ? stack : null); return null; }
      }
      else if (b.isReagent(stack.id)) ok = this.moveTo(stack, 3, 4, false);
      else if (b.isPotionInput(clicked.id)) ok = this.moveTo(stack, 0, 3, false);
      else if (index >= 5 && index < 32) ok = this.moveTo(stack, 32, 41, false);
      else if (index >= 32 && index < 41) ok = this.moveTo(stack, 5, 32, false);
      else ok = this.moveTo(stack, 5, 41, false);
    } else ok = this.moveTo(stack, 5, 41, true);
    if (!ok) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    slot.onTake(stack);
    return clicked;
  }
}
/** AbstractFurnaceMenu: 0 ingredient, 1 fuel, 2 result, 3-29 main, 30-38 hotbar */
export class FurnaceMenu extends Menu {
  constructor(host: MenuHost, public furnace: FurnaceAccess) {
    super(host);
    this.add(new Slot(furnace.list, 0, 56, 17)); this.add(new FuelSlot(furnace.list, 56, 53, furnace)); this.add(new FurnaceResultSlot(furnace.list, 116, 35, furnace));
    this.addInventory(8, 84);
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), f = this.furnace;
    let ok: boolean;
    if (index === 2) ok = this.moveTo(stack, 3, 39, true);
    else if (index !== 1 && index !== 0) {
      if (f.canSmelt(stack.id)) ok = this.moveTo(stack, 0, 1, false);
      else if (f.isFuel(stack.id)) ok = this.moveTo(stack, 1, 2, false);
      else if (index < 30) ok = this.moveTo(stack, 30, 39, false);
      else ok = this.moveTo(stack, 3, 30, false);
    } else ok = this.moveTo(stack, 3, 39, false);
    if (!ok) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    this.craftStat(slot, clicked.id, clicked.count - stack.count);
    slot.onTake(stack);
    return clicked;
  }
}
