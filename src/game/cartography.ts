// CartographyTableMenu: a map and paper (zoomed out one step, if it may be), another empty map (two copies) or a glass pane
// (a locked copy); the new map is made when the result is taken.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { ItemStack } from './items';

export interface CartographyAccess {
  /** the scale of a map's data and whether it is locked; null without data */
  mapData(s: ItemStack): { scale: number; locked: boolean } | null;
  /** ItemTags.EXTENDABLE_MAPS */
  extendable(s: ItemStack): boolean;
  /** the sound of the result being taken (once a game tick) */
  taken(): void;
}
class InputSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private ok: (s: ItemStack) => boolean) { super(list, slot, x, y); }
  mayPlace(s: ItemStack): boolean { return this.ok(s); }
}
class ResultSlot extends Slot {
  constructor(list: StackList, x: number, y: number, private menu: CartographyMenu) { super(list, 0, x, y); }
  mayPlace(): boolean { return false; }
  onTake(t: ItemStack) { this.menu.taken(t); }
}
export class CartographyMenu extends Menu {
  inputs: StackList; result: StackList = { items: [null] };
  constructor(host: MenuHost, readonly access: CartographyAccess) {
    super(host);
    this.inputs = { items: [null, null], changed: () => this.slotsChanged() };
    this.add(new InputSlot(this.inputs, 0, 15, 15, (s) => s.map !== undefined));
    this.add(new InputSlot(this.inputs, 1, 15, 52, (s) => s.id === 'paper' || s.id === 'map' || s.id === 'glass_pane'));
    this.add(new ResultSlot(this.result, 145, 39, this));
    this.addInventory(8, 84);
  }
  /** slotsChanged and setupResultSlot */
  slotsChanged() {
    // (setupResultSlot works through the menu's level access, which a client has not: the server's result stands)
    if (this.remoteId !== undefined) return;
    const map = this.inputs.items[0], add = this.inputs.items[1], items = this.host.items;
    if (!map || !add) { this.result.items[0] = null; return; }
    const d = this.access.mapData(map); if (!d) return;
    let r: ItemStack;
    if (add.id === 'paper' && this.access.extendable(map) && !d.locked && d.scale < 4) { r = items.copy(map, 1); r.mapPost = 'scale'; }
    else if (add.id === 'glass_pane' && !d.locked) { r = items.copy(map, 1); r.mapPost = 'lock'; }
    else if (add.id === 'map') r = items.copy(map, 2);
    else { this.result.items[0] = null; return; }
    const cur = this.result.items[0];
    if (!cur || !items.same(cur, r) || cur.count !== r.count) this.result.items[0] = r;
  }
  /** the result's onTake: one of each input is used, the map is made (onCraftedBy), the sound once a tick */
  taken(t: ItemStack) {
    const l = this.inputs.items;
    for (let i = 0; i < 2; i++) { const s = l[i]; if (s && --s.count <= 0) l[i] = null; }
    this.host.crafted?.(t);
    this.access.taken();
    this.slotsChanged();
  }
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    if (index === 2) {
      this.host.crafted?.(stack);
      if (!this.moveTo(stack, 3, 39, true)) return null;
    } else if (index !== 1 && index !== 0) {
      if (stack.map !== undefined) { if (!this.moveTo(stack, 0, 1, false)) return null; }
      else if (stack.id !== 'paper' && stack.id !== 'map' && stack.id !== 'glass_pane') {
        if (index >= 3 && index < 30) { if (!this.moveTo(stack, 30, 39, false)) return null; }
        else if (index >= 30 && index < 39 && !this.moveTo(stack, 3, 30, false)) return null;
      } else if (!this.moveTo(stack, 1, 2, false)) return null;
    } else if (!this.moveTo(stack, 3, 39, false)) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (index < 2) this.slotsChanged();
    if (stack.count === clicked.count) return null;
    if (index === 2) {
      // (the inputs go as the result is taken; the post-processing has been done above)
      const l = this.inputs.items; for (let i = 0; i < 2; i++) { const s = l[i]; if (s && --s.count <= 0) l[i] = null; }
      this.access.taken(); this.slotsChanged();
    }
    return clicked;
  }
  canPickAll(slot: Slot): boolean { return slot.list !== this.result; }
  removed() {
    super.removed();
    this.result.items[0] = null;
    const l = this.inputs.items;
    for (let i = 0; i < 2; i++) { const s = l[i]; if (s) { l[i] = null; this.giveBack(s); } }
  }
}
