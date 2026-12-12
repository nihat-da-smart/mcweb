// The smithing table (SmithingMenu) and the stonecutter (StonecutterMenu). A smithing table puts a template, a base item
// and an addition together: the netherite upgrade turns diamond gear into netherite gear that keeps everything it
// carried, a trim template gives a piece of armour a trim pattern in the colour of the material. A stonecutter offers
// every stonecutting recipe of the item put in, and makes the chosen one from a single item.
import { Menu, Slot, type MenuHost, type StackList } from './menu';
import { CombinerMenu } from './anvilmenu';
import type { ItemStack } from './items';
import type { Recipes, Stonecutting } from './recipes';

export interface SmithingAccess {
  recipes: Recipes;
  /** provides_trim_material: the trim material an item gives, if any */
  materialOf(id: string): string | null;
  /** level event 1044: the sound of the smithing table at work */
  used(): void;
}
/** SmithingMenu: template (0), base (1), addition (2), result (3) */
export class SmithingMenu extends CombinerMenu {
  /** the arrow is crossed out: all three slots are filled and nothing comes of them */
  hasRecipeError = false;
  constructor(host: MenuHost, readonly smith: SmithingAccess) {
    super(host, [8, 48, 26, 48, 44, 48, 98, 48], [0, 1, 2].map((i) => (s: ItemStack) => smith.recipes.smithingAccepts(i, s)));
    // SmithingMenu.onTake: the result counts as crafted
    this.slots[3].crafts = true;
  }
  /** SmithingMenu.createResult, then slotsChanged: the error when all three are in and there is no result */
  /** the recipe of the result */
  private recipe: string | null = null;
  createResult() {
    // (a client finds no recipe: the server's result comes in its own time, the error with the menu's data)
    if (this.remoteId !== undefined) { this.result.items[0] = null; this.recipe = null; return; }
    const [t, b, a] = this.inputs.items, r = this.smith.recipes.smith(t, b, a, (id) => this.smith.materialOf(id));
    this.result.items[0] = r?.result ?? null; this.recipe = r?.result ? r.id : null;
    this.hasRecipeError = !!t && !!b && !!a && !this.result.items[0];
  }
  /** SmithingMenu.onTake: one of each input is used up, and the table rings */
  protected onTake() {
    const l = this.inputs.items;
    // ResultContainer.awardUsedRecipes: the template, the base and the addition
    if (this.recipe) this.host.adv?.usedRecipe(this.recipe, l);
    for (let i = 0; i < 3; i++) { const s = l[i]; if (s) { s.count--; if (s.count <= 0) l[i] = null; } }
    this.smith.used();
    this.inputsChanged();
  }
  /** SmithingMenu.canMoveIntoInputSlots: into the first free slot that takes it, template first */
  protected canMoveIntoInputs(s: ItemStack): boolean {
    const l = this.inputs.items, R = this.smith.recipes;
    return (R.smithingAccepts(0, s) && !l[0]) || (R.smithingAccepts(1, s) && !l[1]) || (R.smithingAccepts(2, s) && !l[2]);
  }
  /** canTakeItemForPickAll: a double click never takes the result */
  canPickAll(slot: Slot): boolean { return slot.list !== this.result; }
}

export interface StonecutterAccess {
  recipes: Recipes;
  /** the sound of a result taken out, at most once a game tick */
  taken(): void;
}
/** the stonecutter's result slot: nothing goes in, taking it uses one input item */
class CutResultSlot extends Slot {
  crafts = true;
  constructor(list: StackList, x: number, y: number, private menu: StonecutterMenu) { super(list, 0, x, y); }
  mayPlace(): boolean { return false; }
  onTake() { this.menu.takeResult(); }
}
/** StonecutterMenu: input (0), result (1), then the inventory (2..28) and the hotbar (29..37) */
export class StonecutterMenu extends Menu {
  input: StackList; result: StackList = { items: [null] };
  /** the recipe chosen in the list (-1: none) and the recipes there are for the input */
  selected = -1; recipesForInput: Stonecutting[] = [];
  /** the item the list was made for (StonecutterMenu.input) */
  private lastInput: string | null = null;
  /** StonecutterScreen.containerChanged: told whenever the input changes */
  listener: (() => void) | null = null;
  constructor(host: MenuHost, readonly cutter: StonecutterAccess) {
    super(host);
    this.input = { items: [null], changed: () => { this.slotsChanged(); this.listener?.(); } };
    this.add(new Slot(this.input, 0, 20, 33));
    this.add(new CutResultSlot(this.result, 143, 33, this));
    this.addInventory(8, 84);
  }
  /** hasInputItem: something in that has recipes */
  hasInputItem(): boolean { return !!this.input.items[0] && this.recipesForInput.length > 0; }
  /** slotsChanged: a different item (or none) sets the list up again, with nothing chosen */
  private slotsChanged() {
    const s = this.input.items[0], id = s?.id ?? null;
    if (id === this.lastInput) return;
    this.lastInput = id; this.selected = -1; this.result.items[0] = null;
    this.recipesForInput = this.cutter.recipes.stonecutterFor(s);
  }
  /** clickMenuButton: a recipe of the list is chosen (false when it already was) */
  clickMenuButton(id: number): boolean {
    if (this.selected === id) return false;
    if (id >= 0 && id < this.recipesForInput.length) { this.selected = id; this.setupResultSlot(id); }
    return true;
  }
  /** setupResultSlot: the chosen recipe's result (a fresh stack each time) */
  private setupResultSlot(index: number) {
    // (a client has the list but not the recipes themselves: the result is the server's)
    if (this.remoteId !== undefined) { this.result.items[0] = null; return; }
    const r = this.input.items[0] && index >= 0 && index < this.recipesForInput.length ? this.recipesForInput[index] : null;
    this.result.items[0] = r ? { ...r.result } : null;
  }
  /** the result slot's onTake: one input item is used, the result made anew while there is input left, the sound */
  takeResult() {
    const s = this.input.items[0];
    // ResultContainer.awardUsedRecipes: the recipe chosen, with the item it was cut from
    const r = this.selected >= 0 ? this.recipesForInput[this.selected] : null;
    if (r && s) this.host.adv?.usedRecipe(r.id, [s]);
    if (s) {
      s.count--; this.input.items[0] = s.count > 0 ? s : null; this.input.changed!();
      this.setupResultSlot(this.selected);
    }
    this.cutter.taken();
  }
  /** StonecutterMenu.quickMoveStack: the result goes to the inventory (from its end), what does not fit is dropped */
  quickMove(index: number): ItemStack | null {
    const slot = this.slots[index], stack = slot.get(); if (!stack) return null;
    const clicked = this.host.items.copy(stack);
    if (index === 1) { if (!this.moveTo(stack, 2, 38, true)) return null; }
    else if (index === 0) { if (!this.moveTo(stack, 2, 38, false)) return null; }
    else if (this.cutter.recipes.stonecutting.some((r) => this.host.items.matches(stack.id, r.input))) { if (!this.moveTo(stack, 0, 1, false)) return null; }
    else if (index >= 2 && index < 29) { if (!this.moveTo(stack, 29, 38, false)) return null; }
    else if (index >= 29 && index < 38 && !this.moveTo(stack, 2, 29, false)) return null;
    if (index === 1) this.result.items[0] = stack.count > 0 ? stack : null; else slot.set(stack.count > 0 ? stack : null);
    if (stack.count === clicked.count) return null;
    // (the result slot's onTake counts what it is given as crafted: on a shift click that is what is left over, dropped below)
    this.craftStat(slot, clicked.id, stack.count);
    slot.onTake(clicked);
    if (index === 1 && stack.count > 0) this.host.drop(stack);
    return clicked;
  }
  canPickAll(slot: Slot): boolean { return slot.list !== this.result; }
  removed() {
    super.removed();
    this.result.items[0] = null;
    const s = this.input.items[0]; if (s) { this.input.items[0] = null; this.giveBack(s); }
  }
}
