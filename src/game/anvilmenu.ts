// The anvil (AnvilMenu) and the grindstone (GrindstoneMenu). An anvil repairs an item with its material or a second
// item of its kind, merges enchantments (from books too) and renames, for a price in levels that grows with each use
// of the item; it can get damaged along the way. A grindstone takes the enchantments off (curses stay) and gives some
// of their worth back as experience.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { ItemStack } from './items';
import type { Enchantments } from './enchant';

/** AnvilMenu.calculateIncreasedRepairCost */
export const increasedRepairCost = (c: number) => Math.min(c * 2 + 1, 2147483647);
const enchOf = (s: ItemStack): Record<string, number> => ({ ...((s.id === 'enchanted_book' ? s.stored : s.ench) ?? {}) });
const setEnch = (s: ItemStack, m: Record<string, number>) => { const any = Object.keys(m).length > 0; if (s.id === 'enchanted_book') s.stored = m; else if (any) s.ench = m; else delete s.ench; };

export interface AnvilAccess {
  ench: Enchantments; creative(): boolean; level(): number;
  /** Player.giveExperienceLevels with a negative amount */
  pay(levels: number): void;
  /** the 12 % chance of the anvil getting damaged, with its sounds */
  used(): void;
}
class TakeSlot extends Slot {
  constructor(list: StackList, x: number, y: number, private may: () => boolean, private take: () => void) { super(list, 0, x, y); }
  mayPlace(): boolean { return false; }
  mayPickup(): boolean { return this.may(); }
  onTake() { this.take(); }
}
/** an input slot of an ItemCombinerMenu, with the test of its slot definition */
class InputSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private may: (s: ItemStack) => boolean) { super(list, slot, x, y); }
  mayPlace(s: ItemStack): boolean { return this.may(s); }
}
/** ItemCombinerMenu: input slots (each with its test), the result slot after them, then the player's inventory */
export abstract class CombinerMenu extends Menu {
  inputs: StackList; result: StackList = { items: [null] };
  constructor(host: MenuHost, pos: number[], may: ((s: ItemStack) => boolean)[] = []) {
    super(host);
    const n = pos.length / 2 - 1;
    this.inputs = { items: new Array(n).fill(null), changed: () => this.inputsChanged() };
    for (let i = 0; i < n; i++) this.add(new InputSlot(this.inputs, i, pos[i * 2], pos[i * 2 + 1], may[i] ?? (() => true)));
    this.add(new TakeSlot(this.result, pos[n * 2], pos[n * 2 + 1], () => this.mayPickup(), () => this.onTake()));
    this.addInventory(8, 84);
  }
  protected get items() { return this.host.items; }
  protected inputsChanged() { this.createResult(); }
  abstract createResult(): void;
  protected mayPickup(): boolean { return true; }
  protected abstract onTake(): void;
  /** the index of the result slot; the inventory follows it, the hotbar after 27 slots */
  get resultIndex() { return this.inputs.items.length; }
  /** canMoveIntoInputSlots */
  protected canMoveIntoInputs(_s: ItemStack): boolean { return true; }
  /**
   * ItemCombinerMenu.quickMoveStack: the result to the inventory (from its end), the inputs back, from the inventory into the
   * inputs when they take it, else between the main inventory and the hotbar
   */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.items.copy(stack), r = this.resultIndex, inv0 = r + 1, inv1 = inv0 + 27, use1 = inv1 + 9;
    if (index === r) { if (!slot.mayPickup()) return null; if (!this.moveTo(stack, inv0, use1, true)) return null; }
    else if (index < r) { if (!this.moveTo(stack, inv0, use1, false)) return null; }
    else if (this.canMoveIntoInputs(stack) && index >= inv0 && index < use1) { if (!this.moveTo(stack, 0, r, false)) return null; }
    else if (index >= inv0 && index < inv1) { if (!this.moveTo(stack, inv1, use1, false)) return null; }
    else if (index >= inv1 && index < use1 && !this.moveTo(stack, inv0, inv1, false)) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    // (SmithingMenu.onTake counts what it is given as crafted: on a shift click that is what was left in the slot)
    this.craftStat(slot, clicked.id, stack.count);
    slot.onTake(clicked);
    return clicked;
  }
  removed() {
    super.removed();
    const l = this.inputs.items;
    for (let i = 0; i < l.length; i++) { const s = l[i]; if (s) { l[i] = null; this.giveBack(s); } }
  }
}
export class AnvilMenu extends CombinerMenu {
  cost = 0; private repairItemCountCost = 0; onlyRenaming = false; itemName: string | null = null;
  constructor(host: MenuHost, readonly anvil: AnvilAccess) { super(host, [27, 47, 76, 47, 134, 47]); }
  /** AnvilScreen.slotChanged: told whenever the first item changes in any way */
  firstChanged: ((s: ItemStack | null) => void) | null = null;
  private firstSnap = 'null';
  protected inputsChanged() {
    const snap = JSON.stringify(this.inputs.items[0]);
    if (snap !== this.firstSnap) { this.firstSnap = snap; this.firstChanged?.(this.inputs.items[0]); }
    this.createResult();
  }
  private damageable(s: ItemStack): boolean { return this.items.damageable(s); }
  private validRepair(s: ItemStack, by: ItemStack): boolean {
    const r = this.items.data.get(s.id, 'repairable')?.items; if (!r) return false;
    return this.items.matches(by.id, r);
  }
  /** AnvilMenu.createResult */
  createResult() {
    const input = this.inputs.items[0], E = this.anvil.ench, inf = this.anvil.creative();
    this.onlyRenaming = false; this.cost = 1;
    let price = 0, naming = 0;
    if (!input) { this.result.items[0] = null; this.cost = 0; return; }
    const result = this.items.copy(input), addition = this.inputs.items[1], ench = enchOf(result);
    const tax = (input.repairCost ?? 0) + (addition?.repairCost ?? 0);
    this.repairItemCountCost = 0;
    if (addition) {
      const book = addition.id === 'enchanted_book';
      if (this.damageable(result) && this.validRepair(input, addition)) {
        const max = this.items.maxDamage(result.id);
        let amount = Math.min(result.damage ?? 0, Math.trunc(max / 4));
        if (amount <= 0) { this.result.items[0] = null; this.cost = 0; return; }
        let count = 0;
        for (; amount > 0 && count < addition.count; count++) { result.damage = (result.damage ?? 0) - amount; price++; amount = Math.min(result.damage, Math.trunc(max / 4)); }
        if (!result.damage) delete result.damage;
        this.repairItemCountCost = count;
      } else {
        if (!book && (result.id !== addition.id || !this.damageable(result))) { this.result.items[0] = null; this.cost = 0; return; }
        if (this.damageable(result) && !book) {
          const max = this.items.maxDamage(result.id), r1 = max - (input.damage ?? 0), r2 = this.items.maxDamage(addition.id) - (addition.damage ?? 0);
          let dmg = max - (r1 + r2 + Math.trunc((max * 12) / 100)); if (dmg < 0) dmg = 0;
          if (dmg < (result.damage ?? 0)) { if (dmg) result.damage = dmg; else delete result.damage; price += 2; }
        }
        let anyOk = false, anyBad = false;
        for (const [id, lv0] of Object.entries(enchOf(addition))) {
          const cur = ench[id] ?? 0; let lv = cur === lv0 ? lv0 + 1 : Math.max(lv0, cur);
          let ok = E.supports(id, input.id) || inf || input.id === 'enchanted_book';
          for (const other of Object.keys(ench)) if (other !== id && !E.compatible(id, other)) { ok = false; price++; }
          if (!ok) anyBad = true;
          else {
            anyOk = true;
            lv = Math.min(lv, E.maxLevel(id)); ench[id] = lv;
            let fee = E.defs[id]?.anvil_cost ?? 1; if (book) fee = Math.max(1, Math.trunc(fee / 2));
            price += fee * lv;
            if (input.count > 1) price = 40;
          }
        }
        if (anyBad && !anyOk) { this.result.items[0] = null; this.cost = 0; return; }
      }
    }
    const shown = input.name;
    if (this.itemName !== null && this.itemName.trim() !== '') {
      if (this.itemName !== (shown ?? this.defaultName(input))) { naming = 1; price += 1; result.name = this.itemName; }
    } else if (input.name !== undefined) { naming = 1; price += 1; delete result.name; }
    this.cost = price <= 0 ? 0 : Math.min(tax + price, 2147483647);
    let out: ItemStack | null = price <= 0 ? null : result;
    if (naming === price && naming > 0) { if (this.cost >= 40) this.cost = 39; this.onlyRenaming = true; }
    if (this.cost >= 40 && !inf) out = null;
    if (out) {
      let base = out.repairCost ?? 0;
      if (base < (addition?.repairCost ?? 0)) base = addition!.repairCost!;
      if (naming !== price || naming === 0) base = increasedRepairCost(base);
      if (base) out.repairCost = base; else delete out.repairCost;
      setEnch(out, ench);
    }
    this.result.items[0] = out;
  }
  /** the item's own name, which a rename has to differ from */
  defaultName: (s: ItemStack) => string = (s) => s.id;
  /** AnvilMenu.setItemName */
  /** (true when the name changed: then a client tells the server, ServerboundRenameItemPacket) */
  setItemName(name: string): boolean {
    if (name.length > 50 || name === this.itemName) return false;
    this.itemName = name;
    const r = this.result.items[0];
    if (r) { if (name.trim() === '') delete r.name; else r.name = name; }
    this.createResult();
    return true;
  }
  protected mayPickup(): boolean { return (this.anvil.creative() || this.anvil.level() >= this.cost) && this.cost > 0; }
  /** AnvilMenu.onTake: levels paid, the second item used up (or as much material as the repair needed), the anvil may get damaged */
  protected onTake() {
    if (!this.anvil.creative()) this.anvil.pay(this.cost);
    const add = this.inputs.items[1];
    if (this.repairItemCountCost > 0) { if (add && add.count > this.repairItemCountCost) add.count -= this.repairItemCountCost; else this.inputs.items[1] = null; }
    else if (!this.onlyRenaming) this.inputs.items[1] = null;
    this.cost = 0; this.inputs.items[0] = null;
    this.anvil.used();
    this.inputsChanged();
  }
}

export interface GrindAccess { ench: Enchantments; xp(amount: number): void; sound(): void; }
class GrindSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private ok: (s: ItemStack) => boolean) { super(list, slot, x, y); }
  mayPlace(s: ItemStack): boolean { return this.ok(s); }
}
export class GrindstoneMenu extends Menu {
  inputs: StackList; result: StackList = { items: [null] };
  private get items() { return this.host.items; }
  constructor(host: MenuHost, readonly grind: GrindAccess) {
    super(host);
    this.inputs = { items: [null, null], changed: () => this.createResult() };
    const ok = (s: ItemStack) => this.items.damageable(s) || Object.keys(enchOf(s)).length > 0;
    this.add(new GrindSlot(this.inputs, 0, 49, 19, ok));
    this.add(new GrindSlot(this.inputs, 1, 49, 40, ok));
    this.add(new TakeSlot(this.result, 129, 34, () => true, () => this.onTake()));
    this.addInventory(8, 84);
  }
  private curse(id: string) { return this.grind.ench.inTag(id, 'curse'); }
  /** GrindstoneMenu.removeNonCursesFrom: only curses stay; a book without enchantments is a plain book again; the repair cost restarts */
  private stripped(s: ItemStack): ItemStack {
    const m = enchOf(s); for (const id of Object.keys(m)) if (!this.curse(id)) delete m[id];
    let out = s;
    if (s.id === 'enchanted_book' && !Object.keys(m).length) out = { id: 'book', count: s.count };
    else setEnch(out, m);
    let rc = 0; for (let i = 0; i < Object.keys(m).length; i++) rc = increasedRepairCost(rc);
    if (rc) out.repairCost = rc; else delete out.repairCost;
    return out;
  }
  /** GrindstoneMenu.computeResult */
  createResult() {
    const a = this.inputs.items[0], b = this.inputs.items[1];
    let r: ItemStack | null = null;
    if ((a || b) && (a?.count ?? 0) <= 1 && (b?.count ?? 0) <= 1) {
      if (!(a && b)) { const it = (a ?? b)!; r = Object.keys(enchOf(it)).length ? this.stripped(this.items.copy(it)) : null; }
      else if (a.id === b.id) {
        // mergeItems: the durability of both and a bonus of 5 %
        const dur = Math.max(this.items.maxDamage(a.id), this.items.maxDamage(b.id)), rem = this.items.maxDamage(a.id) - (a.damage ?? 0) + this.items.maxDamage(b.id) - (b.damage ?? 0) + Math.trunc((dur * 5) / 100);
        let count = 1, ok = true;
        if (!this.items.damageable(a)) { if (this.items.maxStack(a.id) < 2 || !this.items.same(a, b)) ok = false; count = 2; }
        if (ok) {
          const n = this.items.copy(a, count);
          if (this.items.damageable(n)) { const d = Math.max(dur - rem, 0); if (d) n.damage = d; else delete n.damage; }
          // mergeEnchantsFrom: the curses of the second item come along
          const m = enchOf(n); for (const [id, l] of Object.entries(enchOf(b))) if (!this.curse(id) || !m[id]) m[id] = Math.max(m[id] ?? 0, l);
          setEnch(n, m);
          r = this.stripped(n);
        }
      }
    }
    this.result.items[0] = r;
  }
  /** the result was taken: experience for the enchantments taken off (half to all of their minimum costs) */
  private onTake() {
    let amount = 0;
    for (const s of this.inputs.items) if (s) for (const [id, l] of Object.entries(enchOf(s))) if (!this.curse(id) && this.grind.ench.defs[id]) amount += this.grind.ench.minCost(id, l);
    if (amount > 0) { const half = Math.ceil(amount / 2); this.grind.xp(half + Math.floor(Math.random() * half)); }
    this.grind.sound();
    this.inputs.items[0] = null; this.inputs.items[1] = null; this.createResult();
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.items.copy(stack);
    if (index === 2) { if (!this.moveTo(stack, 3, 39, true)) return null; slot.set(null); slot.onTake(clicked); return clicked; }
    if (index < 2) { if (!this.moveTo(stack, 3, 39, false)) return null; }
    else if (this.inputs.items[0] && this.inputs.items[1]) {
      if (index >= 3 && index < 30) { if (!this.moveTo(stack, 30, 39, false)) return null; }
      else if (index >= 30 && index < 39 && !this.moveTo(stack, 3, 30, false)) return null;
    } else if (!this.moveTo(stack, 0, 2, false)) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    return clicked;
  }
  removed() {
    super.removed();
    const l = this.inputs.items;
    for (let i = 0; i < 2; i++) { const s = l[i]; if (s) { l[i] = null; this.giveBack(s); } }
  }
}
