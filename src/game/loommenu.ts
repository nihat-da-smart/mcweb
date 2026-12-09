// The loom (LoomMenu): a banner, a dye and perhaps a banner pattern item go in. The patterns on offer are the ones that
// need no item, or the ones the pattern item provides; the one chosen is added to a copy of the banner in the colour of
// the dye, at most six to a banner.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import type { BannerLayer, ItemStack } from './items';

export interface LoomAccess {
  /** BannerPatternTags.NO_ITEM_REQUIRED, or a tag of patterns an item provides (pattern_item/...) */
  patternTag(tag: string): string[];
  /** `instanceof BannerItem` */
  isBanner(s: ItemStack): boolean;
  /** isDyeItem: the colour of an item in loom_dyes with the dye component, else null */
  dyeOf(s: ItemStack): string | null;
  /** isPatternItem: the pattern tag of an item in loom_patterns with provides_banner_patterns, else null */
  patternsOf(s: ItemStack): string | null;
  /** the sound of the result taken out, at most once a game tick */
  taken(): void;
}
class LoomSlot extends Slot {
  constructor(list: StackList, slot: number, x: number, y: number, private ok: (s: ItemStack) => boolean) { super(list, slot, x, y); }
  mayPlace(s: ItemStack): boolean { return this.ok(s); }
}
class LoomResultSlot extends Slot {
  constructor(list: StackList, x: number, y: number, private menu: LoomMenu) { super(list, 0, x, y); }
  mayPlace(): boolean { return false; }
  onTake() { this.menu.takeResult(); }
}
/** LoomMenu: banner (0), dye (1), pattern (2), result (3), then the inventory (4..30) and the hotbar (31..39) */
export class LoomMenu extends Menu {
  input: StackList; output: StackList;
  /** the patterns on offer and the index of the chosen one (-1: none) */
  selectable: string[] = []; selected = -1;
  /** LoomScreen.containerChanged: told whenever a slot of the loom changes */
  listener: (() => void) | null = null;
  readonly bannerSlot: Slot; readonly dyeSlot: Slot; readonly patternSlot: Slot; readonly resultSlot: Slot;
  constructor(host: MenuHost, readonly loom: LoomAccess) {
    super(host);
    this.input = { items: [null, null, null], changed: () => { this.slotsChanged(); this.listener?.(); } };
    this.output = { items: [null], changed: () => this.listener?.() };
    this.bannerSlot = this.add(new LoomSlot(this.input, 0, 13, 26, (s) => loom.isBanner(s))); this.bannerSlot.icon = 'container/slot/banner';
    this.dyeSlot = this.add(new LoomSlot(this.input, 1, 33, 26, (s) => loom.dyeOf(s) !== null)); this.dyeSlot.icon = 'container/slot/dye';
    this.patternSlot = this.add(new LoomSlot(this.input, 2, 23, 45, (s) => loom.patternsOf(s) !== null)); this.patternSlot.icon = 'container/slot/banner_pattern';
    this.resultSlot = this.add(new LoomResultSlot(this.output, 143, 57, this));
    this.addInventory(8, 84);
  }
  /** getSelectablePatterns: without a pattern item the ones that need none, else the ones it provides */
  private patternsFor(s: ItemStack | null): string[] {
    if (!s) return this.loom.patternTag('#no_item_required');
    const tag = this.loom.patternsOf(s);
    return tag ? this.loom.patternTag(tag) : [];
  }
  private valid(i: number) { return i >= 0 && i < this.selectable.length; }
  /** clickMenuButton: a pattern of the list is chosen */
  clickMenuButton(id: number): boolean {
    if (!this.valid(id)) return false;
    this.selected = id; this.setupResultSlot(this.selectable[id]);
    return true;
  }
  /** slotsChanged: the list of patterns made again, keeping the chosen one if it is still there */
  private slotsChanged() {
    const banner = this.input.items[0], dye = this.input.items[1], pat = this.input.items[2];
    if (!banner || !dye) { this.output.items[0] = null; this.selectable = []; this.selected = -1; return; }
    const was = this.selected, validWas = this.valid(was), previous = this.selectable;
    this.selectable = this.patternsFor(pat);
    let show: string | null;
    if (this.selectable.length === 1) { this.selected = 0; show = this.selectable[0]; }
    else if (!validWas) { this.selected = -1; show = null; }
    else {
      const value = previous[was], i = this.selectable.indexOf(value);
      if (i !== -1) { show = value; this.selected = i; } else { show = null; this.selected = -1; }
    }
    if (show !== null) {
      if ((banner.patterns?.length ?? 0) >= 6) { this.selected = -1; this.output.items[0] = null; }
      else this.setupResultSlot(show);
    } else this.output.items[0] = null;
  }
  /** setupResultSlot: a copy of one banner with the pattern added in the dye's colour */
  private setupResultSlot(pattern: string) {
    const banner = this.input.items[0], dye = this.input.items[1];
    let result: ItemStack | null = null;
    const color = dye ? this.loom.dyeOf(dye) : null;
    if (banner && dye && color) {
      result = this.host.items.copy(banner, 1);
      const layers: BannerLayer[] = (banner.patterns ?? []).map((l) => ({ ...l }));
      layers.push({ pattern, color });
      result.patterns = layers;
    }
    if (!this.host.items.same(result, this.output.items[0]) || (result?.count ?? 0) !== (this.output.items[0]?.count ?? 0)) { this.output.items[0] = result; this.output.changed!(); }
  }
  /** the result slot's onTake: one banner and one dye are used, the choice forgotten when either runs out */
  takeResult() {
    for (const i of [0, 1]) { const s = this.input.items[i]; if (s) { s.count--; if (s.count <= 0) this.input.items[i] = null; } }
    if (!this.input.items[0] || !this.input.items[1]) this.selected = -1;
    this.input.changed!();
    this.loom.taken();
  }
  /** LoomMenu.quickMoveStack */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack), L = this.loom;
    if (index === 3) { if (!this.moveTo(stack, 4, 40, true)) return null; }
    else if (index !== 0 && index !== 1 && index !== 2) {
      if (L.isBanner(stack)) { if (!this.moveTo(stack, 0, 1, false)) return null; }
      else if (L.dyeOf(stack) !== null) { if (!this.moveTo(stack, 1, 2, false)) return null; }
      else if (L.patternsOf(stack) !== null) { if (!this.moveTo(stack, 2, 3, false)) return null; }
      else if (index >= 4 && index < 31) { if (!this.moveTo(stack, 31, 40, false)) return null; }
      else if (index >= 31 && index < 40 && !this.moveTo(stack, 4, 31, false)) return null;
    } else if (!this.moveTo(stack, 4, 40, false)) return null;
    if (index === 3) { this.output.items[0] = stack.count > 0 ? stack : null; this.output.changed!(); } else slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    slot.onTake(clicked);
    return clicked;
  }
  canPickAll(slot: Slot): boolean { return slot.list !== this.output; }
  removed() {
    super.removed();
    this.output.items[0] = null;
    for (let i = 0; i < 3; i++) { const s = this.input.items[i]; if (s) { this.input.items[i] = null; this.giveBack(s); } }
  }
}
