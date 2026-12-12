// The trading menu (MerchantMenu, MerchantContainer, MerchantResultSlot): two payment slots, the result of the offer
// they satisfy, the trade done when the result is taken (the villager gains experience, the payment is used up).
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { ItemStack } from './items';
import { costA, satisfiedBy, type Offer } from './trading';
import type { Mob } from './mobs/entity';

/** Merchant: what the trading menu needs from a villager or a wandering trader */
export interface Merchant extends Mob {
  readonly offers: Offer[]; readonly level: number; readonly xp: number; readonly trading: boolean;
  /** Villager.showProgressBar: a merchant with levels shows them */
  readonly showProgressBar: boolean;
  notifyTrade(o: Offer): void; notifyTradeUpdated(yes: boolean): void; startTrading(): void; stopTrading(): void;
  /** AbstractVillager.getNotifyTradeSound */
  tradeSound(): string;
  /** Merchant.canRestock: a villager restocks, a wandering trader does not (the out of stock tooltip) */
  readonly canRestock?: boolean;
}

class ResultSlot extends Slot {
  crafts = true;
  constructor(list: StackList, x: number, y: number, private menu: MerchantMenu) { super(list, 2, x, y); }
  mayPlace(): boolean { return false; }
  onTake() { this.menu.takeResult(); }
}

export class MerchantMenu extends Menu {
  /** the payment slots and the result (MerchantContainer) */
  trade: StackList;
  /** the offer the payment satisfies; the one picked in the list; the experience the result would give */
  activeOffer: Offer | null = null; selectionHint = 0; futureXp = 0;
  constructor(host: MenuHost, readonly villager: Merchant) {
    super(host);
    this.trade = { items: [null, null, null], changed: () => this.updateSellItem() };
    this.add(new Slot(this.trade, 0, 136, 37));
    this.add(new Slot(this.trade, 1, 162, 37));
    this.add(new ResultSlot(this.trade, 220, 37, this));
    this.addInventory(108, 84);
  }
  get offers(): Offer[] { return this.villager.offers; }
  private items() { return this.host.items; }
  /** MerchantContainer.updateSellItem */
  updateSellItem() {
    const l = this.trade.items;
    this.activeOffer = null;
    let a: ItemStack | null, b: ItemStack | null;
    if (!l[0]) { a = l[1]; b = null; } else { a = l[0]; b = l[1]; }
    if (!a) { l[2] = null; this.futureXp = 0; return; }
    if (this.offers.length) {
      let o = this.recipeFor(a, b);
      if (!o || o.uses >= o.maxUses) { this.activeOffer = o; o = this.recipeFor(b, a); }
      if (o && o.uses < o.maxUses) { this.activeOffer = o; l[2] = this.host.items.copy(o.result); this.futureXp = o.xp; }
      else { l[2] = null; this.futureXp = 0; }
    }
    // AbstractVillager.notifyTradeUpdated: yes or no, now and then
    this.villager.notifyTradeUpdated(!!l[2]);
  }
  /** MerchantOffers.getRecipeFor */
  private recipeFor(a: ItemStack | null, b: ItemStack | null): Offer | null {
    const offers = this.offers, items = this.items();
    if (this.selectionHint > 0 && this.selectionHint < offers.length) { const o = offers[this.selectionHint]; return satisfiedBy(o, a, b, items) ? o : null; }
    for (const o of offers) if (satisfiedBy(o, a, b, items)) return o;
    return null;
  }
  /** MerchantResultSlot.onTake */
  takeResult() {
    const o = this.activeOffer; if (!o) return;
    const l = this.trade.items, items = this.items();
    const take = (a: ItemStack | null, b: ItemStack | null): boolean => {
      if (!satisfiedBy(o, a, b, items)) return false;
      a!.count -= costA(o, items); if (o.b && b) b.count -= o.b.count;
      return true;
    };
    if (take(l[0], l[1]) || take(l[1], l[0])) {
      this.villager.notifyTrade(o);
      this.host.stat?.('custom', 'traded_with_villager', 1);
      // AbstractVillager.notifyTrade: TRADE with what was bought
      const adv = this.host.adv; if (adv) adv.villagerTrade(adv.mobEnt(this.villager), o.result);
      if (l[0] && l[0].count <= 0) l[0] = null;
      if (l[1] && l[1].count <= 0) l[1] = null;
    }
    this.updateSellItem();
  }
  /** MerchantMenu.quickMoveStack */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.items().copy(stack);
    if (index === 2) {
      if (!this.moveTo(stack, 3, 39, true)) return null;
      this.craftStat(slot, clicked.id, clicked.count - stack.count);
      slot.set(null); slot.onTake(clicked); this.villager.playSound(this.villager.tradeSound(), 1, 1);
      return clicked;
    } else if (index !== 0 && index !== 1) {
      if (index >= 3 && index < 30) { if (!this.moveTo(stack, 30, 39, false)) return null; }
      else if (index >= 30 && index < 39 && !this.moveTo(stack, 3, 30, false)) return null;
    } else if (!this.moveTo(stack, 3, 39, false)) return null;
    slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    return clicked;
  }
  /** MerchantMenu.tryMoveItems: a click on an offer clears the payment slots and fills them from the inventory */
  tryMoveItems(i: number) {
    const offers = this.offers; if (i < 0 || i >= offers.length) return;
    this.selectionHint = i;
    const l = this.trade.items;
    for (const k of [0, 1]) {
      const s = l[k];
      if (s) { if (!this.moveTo(s, 3, 39, true)) { this.updateSellItem(); return; } l[k] = s.count > 0 ? s : null; }
    }
    if (!l[0] && !l[1]) {
      const o = offers[i];
      this.fromInventory(0, o.a);
      if (o.b) this.fromInventory(1, o.b);
    }
    this.updateSellItem();
  }
  /** moveFromInventoryToPaymentSlot */
  private fromInventory(slot: number, cost: ItemStack) {
    const items = this.items(), l = this.trade.items;
    for (let i = 3; i < 39; i++) {
      const s = this.slots[i].get();
      if (!s || s.id !== cost.id || (cost.potion !== undefined && s.potion !== cost.potion)) continue;
      const cur = l[slot];
      if (cur && !items.same(cur, s)) continue;
      const max = items.maxStack(s.id), move = Math.min(max - (cur ? cur.count : 0), s.count);
      l[slot] = { ...s, count: (cur ? cur.count : 0) + move };
      s.count -= move; if (s.count <= 0) this.slots[i].set(null); else this.slots[i].set(s);
      if (l[slot]!.count >= max) break;
    }
  }
  removed() {
    super.removed();
    this.villager.stopTrading();
    const l = this.trade.items;
    for (let i = 0; i < 2; i++) { const s = l[i]; if (s) { l[i] = null; this.giveBack(s); } }
    l[2] = null;
  }
}
