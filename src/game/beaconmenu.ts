// BeaconMenu: one payment slot (an ingot, an emerald or a diamond, one at a time) and the player's inventory. Choosing
// powers takes the payment; closing the menu throws back a payment that was not used.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { ItemStack } from './items';
import { validBeaconEffects } from './blockentity';

/** what the menu reads of its beacon and how it sets the powers */
export interface BeaconAccess {
  levels(): number; primary(): string | null; secondary(): string | null;
  /** the powers chosen (the sound of a beacon that shines) */
  set(primary: string | null, secondary: string | null): void;
  /** the payment items (the beacon_payment_items tag) */
  isPayment(id: string): boolean;
}
/** BeaconMenu.PaymentSlot: one payment item */
class PaymentSlot extends Slot {
  constructor(list: StackList, private ok: (id: string) => boolean) { super(list, 0, 136, 110); }
  mayPlace(s: ItemStack): boolean { return this.ok(s.id); }
  maxStack(): number { return 1; }
}
export class BeaconMenu extends Menu {
  readonly payment: StackList = { items: [null] };
  constructor(host: MenuHost, readonly acc: BeaconAccess) {
    super(host);
    this.add(new PaymentSlot(this.payment, (id) => acc.isPayment(id)));
    this.addInventory(36, 137);
  }
  get levels(): number { return this.acc.levels(); }
  hasPayment(): boolean { return !!this.payment.items[0]; }
  /** BeaconMenu.removed: the payment that is left is thrown out (Player.drop) */
  removed() {
    super.removed();
    const s = this.payment.items[0]; this.payment.items[0] = null;
    if (s) this.host.drop(s);
  }
  /** BeaconMenu.quickMoveStack */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), pay = this.slots[0];
    if (index === 0) { if (!this.moveTo(stack, 1, 37, true)) return null; }
    else if (!pay.get() && pay.mayPlace(stack) && stack.count === 1) { if (!this.moveTo(stack, 0, 1, false)) return null; }
    else if (index >= 1 && index < 28) { if (!this.moveTo(stack, 28, 37, false)) return null; }
    else if (index >= 28 && index < 37) { if (!this.moveTo(stack, 1, 28, false)) return null; }
    else if (!this.moveTo(stack, 1, 37, false)) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    return clicked;
  }
  /** BeaconMenu.updateEffects: with a payment, powers the pyramid allows take it */
  updateEffects(primary: string | null, secondary: string | null): boolean {
    const pay = this.payment.items[0];
    if (!pay || !validBeaconEffects(primary, secondary, this.levels)) return false;
    this.acc.set(primary, secondary);
    pay.count--; if (pay.count <= 0) this.payment.items[0] = null;
    return true;
  }
}
