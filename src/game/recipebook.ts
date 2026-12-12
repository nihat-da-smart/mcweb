// The recipe book: the recipes the player knows as the book shows them, and the placing of a recipe into a grid.
// RecipeManager.unpackRecipeInfo (the displays of every recipe, numbered in the order of the recipe ids), ServerRecipeBook
// (what is known, what is new, whether the book is open and filtered in each kind of menu), ClientRecipeBook (the displays
// in categories and groups, in the order its hash map of display ids iterates), RecipeCollection, StackedItemContents with
// the StackedContents.RecipePicker, and ServerPlaceRecipe with PlaceRecipeHelper.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import type { Slot } from './menu';
import { POTIONS } from './effects';
import { applyDyes } from './recipes';

type Ingredient = string | string[];
/** RecipeBookType: the menus with a book of their own settings */
export type BookType = 'crafting' | 'furnace' | 'blast_furnace' | 'smoker';
export const BOOK_TYPES: BookType[] = ['crafting', 'furnace', 'blast_furnace', 'smoker'];
/** SearchRecipeBookCategory: what the search tab of each book lists, category after category */
export const SEARCH: Record<BookType, string[]> = {
  crafting: ['crafting_equipment', 'crafting_building_blocks', 'crafting_misc', 'crafting_redstone'],
  furnace: ['furnace_food', 'furnace_blocks', 'furnace_misc'],
  blast_furnace: ['blast_furnace_blocks', 'blast_furnace_misc'],
  smoker: ['smoker_food'],
};
/** RecipeBookSettings: the names the settings are saved under */
const SETTING_KEYS: Record<BookType, [string, string]> = {
  crafting: ['isGuiOpen', 'isFilteringCraftable'], furnace: ['isFurnaceGuiOpen', 'isFurnaceFilteringCraftable'],
  blast_furnace: ['isBlastingFurnaceGuiOpen', 'isBlastingFurnaceFilteringCraftable'], smoker: ['isSmokerGuiOpen', 'isSmokerFilteringCraftable'],
};

/** SlotDisplay: what one slot of a recipe shows (resolved into the stacks it cycles through) */
export type SlotDisplay =
  | { t: 'empty' }
  /** Ingredient.display: the items of a tag, one item, or a list of items */
  | { t: 'ingredient'; ing: Ingredient }
  /** ItemStackSlotDisplay and ItemSlotDisplay */
  | { t: 'stack'; stack: ItemStack }
  | { t: 'composite'; parts: SlotDisplay[] }
  /** AnyFuel: every item with the cooking_fuel component */
  | { t: 'fuel' }
  /** DyedSlotDemo: the target dyed with each dye */
  | { t: 'dyed'; dye: SlotDisplay; target: SlotDisplay }
  /** WithAnyPotion: the stacks with every potion */
  | { t: 'potion'; inner: SlotDisplay }
  /** OnlyWithComponent: the stacks that have a component */
  | { t: 'component'; inner: SlotDisplay; component: string }
  /** SmithingTrimDemoSlotDisplay: a piece of the base trimmed with a material */
  | { t: 'trim'; base: SlotDisplay; material: SlotDisplay; pattern: string };
const EMPTY: SlotDisplay = { t: 'empty' };

/** RecipeDisplayEntry with its RecipeDisplay */
export interface RecipeDisplay {
  /** RecipeDisplayId: the place in the list of every display */
  id: number;
  /** the recipe it shows */
  recipe: string;
  kind: 'shaped' | 'shapeless' | 'furnace' | 'stonecutter' | 'smithing';
  /** a shaped display's size */
  width: number; height: number;
  /** shaped: every cell (empty ones too); shapeless: the ingredients; furnace: the one that is cooked */
  ingredients: SlotDisplay[];
  /** FurnaceRecipeDisplay.fuel (AnyFuel) */
  fuel: boolean;
  result: SlotDisplay;
  /** craftingStation: the item of the block it is made in */
  station: string;
  /** the recipe's group ('' for none) and its RecipeBookCategory */
  group: string; category: string;
  /** craftingRequirements: the ingredients of the recipe's placement (null: nothing that can be placed) */
  needs: Ingredient[] | null;
}
/** PlacementInfo: the ingredients to place, which of them goes in each cell, and a shaped recipe's own size */
interface Placement { ingredients: Ingredient[]; slots: number[]; shape: [number, number] | null }

const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
const resultOf = (r: any): ItemStack => (typeof r === 'string' ? { id: short(r), count: 1 } : { id: short(String(r?.id ?? '')), count: r?.count ?? 1 });

/** StackedContents over item ids, with the RecipePicker that finds which items can fill which ingredients */
export class StackedContents {
  /** the counts of the items there are (Reference2IntOpenHashMap; here in the order they were first counted) */
  readonly amounts = new Map<string, number>();
  constructor(private accepts: (id: string, ing: Ingredient) => boolean) {}
  clear() { this.amounts.clear(); }
  account(id: string, count: number) { this.amounts.set(id, (this.amounts.get(id) ?? 0) + count); }
  /** StackedItemContents.accountStack: up to a stack's worth of the item */
  accountStack(s: ItemStack | null, max: number) { if (s && s.count > 0) this.account(s.id, Math.min(max, s.count)); }
  has(id: string, n: number) { return (this.amounts.get(id) ?? 0) >= n; }
  take(id: string, n: number) { const prev = this.amounts.get(id) ?? 0; if (prev < n) throw new Error(`Took ${n} items, but only had ${prev}`); this.amounts.set(id, prev - n); }
  put(id: string, n: number) { this.amounts.set(id, (this.amounts.get(id) ?? 0) + n); }
  /** canCraft: every ingredient filled `amount` times over; the items used are told ingredient by ingredient */
  canCraft(ingredients: Ingredient[], amount = 1, output?: (id: string) => void): boolean { return new RecipePicker(this, ingredients).tryPick(amount, output); }
  /** getBiggestCraftableStack: how many times over the ingredients can be filled */
  biggest(ingredients: Ingredient[], max = 2147483647, output?: (id: string) => void): number { return new RecipePicker(this, ingredients).tryPickAll(max, output); }
  /** getUniqueAvailableIngredientItems */
  uniqueItems(ingredients: Ingredient[]): string[] {
    const out: string[] = [];
    for (const [id, n] of this.amounts) if (n > 0 && ingredients.some((i) => this.accepts(id, i))) out.push(id);
    return out;
  }
  /** getResultUpperBound: no ingredient can be filled more often than its best item has items */
  upperBound(ingredients: Ingredient[]): number {
    let min = 2147483647;
    for (const ing of ingredients) {
      let max = 0, skip = false;
      for (const [id, n] of this.amounts) {
        if (n > max) { if (this.accepts(id, ing)) max = n; if (max >= min) { skip = true; break; } }
      }
      if (skip) continue;
      min = max;
      if (min === 0) break;
    }
    return min;
  }
  acceptsItem(id: string, ing: Ingredient) { return this.accepts(id, ing); }
}
/**
 * StackedContents.RecipePicker: a bipartite matching of items to ingredients, found by augmenting paths (item, ingredient,
 * item, ...) over the assignments so far; each assignment takes `capacity` of the item
 */
class RecipePicker {
  private items: string[]; private n: number; private m: number;
  private visitedIng: Uint8Array; private visitedItem: Uint8Array; private satisfied: Uint8Array; private conn: Uint8Array; private assigned: Uint8Array;
  private path: number[] = [];
  constructor(private sc: StackedContents, private ings: Ingredient[]) {
    this.items = sc.uniqueItems(ings); this.n = ings.length; this.m = this.items.length;
    this.visitedIng = new Uint8Array(this.n); this.visitedItem = new Uint8Array(this.m); this.satisfied = new Uint8Array(this.n);
    this.conn = new Uint8Array(this.n * this.m); this.assigned = new Uint8Array(this.n * this.m);
    for (let ing = 0; ing < this.n; ing++) for (let item = 0; item < this.m; item++) if (sc.acceptsItem(this.items[item], ings[ing])) this.conn[item * this.n + ing] = 1;
  }
  private clearVisited() { this.visitedIng.fill(0); this.visitedItem.fill(0); }
  tryPick(capacity: number, output?: (id: string) => void): boolean {
    if (capacity <= 0) return true;
    let satisfiedCount = 0;
    for (;;) {
      const path = this.tryAssigningNewItem(capacity);
      if (!path) {
        const valid = satisfiedCount === this.n, out = valid && output !== undefined;
        this.clearVisited(); this.satisfied.fill(0);
        for (let ing = 0; ing < this.n; ing++) for (let item = 0; item < this.m; item++) {
          if (this.assigned[item * this.n + ing]) {
            this.assigned[item * this.n + ing] = 0; this.sc.put(this.items[item], capacity);
            if (out) output!(this.items[item]);
            break;
          }
        }
        return valid;
      }
      this.sc.take(this.items[path[0]], capacity);
      this.satisfied[path[path.length - 1]] = 1; satisfiedCount++;
      for (let i = 0; i < path.length - 1; i++) {
        if ((i & 1) === 0) this.assigned[path[i] * this.n + path[i + 1]] = 1;
        else this.assigned[path[i + 1] * this.n + path[i]] = 0;
      }
    }
  }
  private tryAssigningNewItem(capacity: number): number[] | null {
    this.clearVisited();
    for (let item = 0; item < this.m; item++) if (this.sc.has(this.items[item], capacity)) { const p = this.findPath(item); if (p) return p; }
    return null;
  }
  private findPath(start: number): number[] | null {
    const path = this.path; path.length = 0;
    this.visitedItem[start] = 1; path.push(start);
    while (path.length) {
      const len = path.length;
      if (((len - 1) & 1) === 0) {
        const item = path[len - 1];
        for (let ing = 0; ing < this.n; ing++) if (!this.visitedIng[ing] && this.conn[item * this.n + ing] && !this.assigned[item * this.n + ing]) { this.visitedIng[ing] = 1; path.push(ing); break; }
      } else {
        const ing = path[len - 1];
        if (!this.satisfied[ing]) return path;
        for (let item = 0; item < this.m; item++) if (!this.visitedItem[item] && this.assigned[item * this.n + ing]) { this.visitedItem[item] = 1; path.push(item); break; }
      }
      if (path.length === len) path.pop();
    }
    return null;
  }
  /** a binary search for the largest capacity that can still be picked */
  tryPickAll(maxSize: number, output?: (id: string) => void): number {
    let min = 0, max = Math.min(maxSize, this.sc.upperBound(this.ings)) + 1;
    for (;;) {
      const mid = Math.trunc((min + max) / 2);
      if (this.tryPick(mid)) {
        if (max - min <= 1) { if (mid > 0) this.tryPick(mid, output); return mid; }
        min = mid;
      } else max = mid;
    }
  }
}

/** RecipeCollection: the displays of one button (a group, or a recipe alone), with the ones the menu can show and make */
export class RecipeCollection {
  readonly craftable = new Set<number>(); readonly selected = new Set<number>();
  constructor(readonly entries: RecipeDisplay[]) {}
  selectRecipes(stacked: StackedContents, selector: (d: RecipeDisplay) => boolean) {
    for (const e of this.entries) {
      const sel = selector(e);
      if (sel) this.selected.add(e.id); else this.selected.delete(e.id);
      if (sel && e.needs !== null && stacked.canCraft(e.needs)) this.craftable.add(e.id); else this.craftable.delete(e.id);
    }
  }
  isCraftable(id: number) { return this.craftable.has(id); }
  hasCraftable() { return this.craftable.size > 0; }
  hasAnySelected() { return this.selected.size > 0; }
  /** getSelectedRecipes: ANY, CRAFTABLE or NOT_CRAFTABLE */
  getSelected(status: 'any' | 'craftable' | 'not_craftable'): RecipeDisplay[] {
    return this.entries.filter((e) => (status === 'any' ? this.selected.has(e.id) : status === 'craftable' ? this.craftable.has(e.id) : this.selected.has(e.id) && !this.craftable.has(e.id)));
  }
}

/** what placing a recipe works on (ServerPlaceRecipe.CraftingMenuAccess and the grid of the menu) */
export interface PlaceAccess {
  gridW: number; gridH: number;
  inputSlots: Slot[]; slotsToClear: Slot[];
  fillCraftSlots(s: StackedContents): void;
  /** clearCraftingContent */
  clear(): void;
  /** recipeMatches: the grid already holds this recipe */
  matches(recipe: string): boolean;
  /** finishPlacingRecipe (the crafting table works out its result once at the end) */
  finish?(): void;
}

/** PlaceRecipeHelper.placeRecipe: the entries row by row into the grid, a recipe smaller than half the grid centred */
export function placeInGrid<T>(gridW: number, gridH: number, recipeW: number, recipeH: number, entries: T[], out: (e: T, gridIndex: number, x: number, y: number) => void) {
  let next = 0, gridIndex = 0;
  for (let gy = 0; gy < gridH; gy++) {
    let center = recipeH < gridH / 2, start = Math.floor(gridH / 2 - recipeH / 2);
    if (center && start > gy) { gridIndex += gridW; gy++; }
    for (let gx = 0; gx < gridW; gx++) {
      if (next >= entries.length) return;
      center = recipeW < gridW / 2; start = Math.floor(gridW / 2 - recipeW / 2);
      let total = recipeW, add = gx < recipeW;
      if (center) { total = start + recipeW; add = start <= gx && gx < start + recipeW; }
      if (add) out(entries[next++], gridIndex, gx, gy);
      else if (total === gx) { gridIndex += gridW - gx; break; }
      gridIndex++;
    }
  }
}

/** what the book tells a server (LocalPlayer.removeRecipeHighlight, RecipeBookComponent.sendUpdateSettings, MultiPlayerGameMode.handlePlaceRecipe) */
export interface RemoteBook {
  seen(id: number): void;
  settings(t: BookType, open: boolean, filtering: boolean): void;
  place(containerId: number, id: number, useMax: boolean): void;
}

export class RecipeBook {
  /** the server's book (its displays come in its packets), or null for the port's own */
  remote: RemoteBook | null = null;
  /** every display (RecipeManager.allDisplays), and those of each recipe */
  readonly displays: RecipeDisplay[] = [];
  private byRecipe = new Map<string, RecipeDisplay[]>();
  private placements = new Map<string, Placement | null>();
  private notify = new Map<string, boolean>();
  private ready = false;
  /** ServerRecipeBook.highlight: the recipes not yet seen in the book (saved as toBeDisplayed) */
  private highlightRecipes = new Set<string>();
  /** ClientRecipeBook.known: the displays the book has, with when each came (the order within a bucket of its hash map) */
  private known = new Map<number, number>(); private seq = 0;
  /** the capacity the hash map of known displays has grown to (its buckets decide the order the book lists) */
  private cap = 16;
  /** ClientRecipeBook.highlight: the displays shown as new */
  private highlight = new Set<number>();
  /** RecipeBookSettings: open and filtering, for each kind of book */
  readonly settings: Record<BookType, { open: boolean; filtering: boolean }> = { crafting: { open: false, filtering: false }, furnace: { open: false, filtering: false }, blast_furnace: { open: false, filtering: false }, smoker: { open: false, filtering: false } };
  /** ClientRecipeBook.collectionsByTab and allCollections */
  private collections = new Map<string, RecipeCollection[]>(); all: RecipeCollection[] = [];
  /** grows every time the collections are rebuilt (the book's search keeps its index until then) */
  version = 0;
  /** RecipeToast.addOrUpdate: a new recipe to tell of */
  onToast: ((d: RecipeDisplay) => void) | null = null;
  /** RecipeUpdateListener.recipesUpdated: the open screen hears of a change */
  onUpdate: (() => void) | null = null;
  private cache = new WeakMap<SlotDisplay, ItemStack[]>();
  constructor(private g: Game) {}

  private get recipes() { return this.g.survival.recipes; }
  private get items() { return this.g.survival.items; }

  // ---------------- the displays of every recipe (RecipeManager.finalizeRecipeLoading)
  private build() {
    if (this.ready) return;
    this.ready = true;
    const data = this.g.survival.gameData.recipes ?? {}, rec = this.recipes;
    for (const rid of Object.keys(data).sort()) {
      const r = data[rid], type = short(String(r.type ?? '')), group = typeof r.group === 'string' ? r.group : '', list: RecipeDisplay[] = [];
      this.notify.set(rid, r.show_notification !== false);
      const add = (d: Omit<RecipeDisplay, 'id' | 'recipe' | 'group'>) => { const e: RecipeDisplay = { ...d, id: this.displays.length, recipe: rid, group }; this.displays.push(e); list.push(e); };
      const ing = (i: any): SlotDisplay => ({ t: 'ingredient', ing: Array.isArray(i) ? i.map(String) : String(i) });
      const plain = (i: any): Ingredient => (Array.isArray(i) ? i.map(String) : String(i));
      // CraftingRecipe.recipeBookCategory: building, redstone, equipment, else misc
      const craftCat = 'crafting_' + (({ building: 'building_blocks', redstone: 'redstone', equipment: 'equipment' } as Record<string, string>)[r.category] ?? 'misc');
      let placement: Placement | null = null;
      if (rec.isSpecial(rid)) { this.byRecipe.set(rid, list); this.placements.set(rid, null); continue; }
      switch (type) {
        case 'crafting_shaped': {
          const p = rec.pattern(rid); if (!p) break;
          let k = 0; const slots = p.cells.map((c) => (c === null ? -1 : k++));
          placement = { ingredients: p.cells.filter((c): c is Ingredient => c !== null), slots, shape: [p.w, p.h] };
          add({ kind: 'shaped', width: p.w, height: p.h, ingredients: p.cells.map((c) => (c === null ? EMPTY : ing(c))), fuel: false, result: { t: 'stack', stack: resultOf(r.result) }, station: 'crafting_table', category: craftCat, needs: placement.ingredients });
          break;
        }
        case 'crafting_shapeless': {
          const ings = (r.ingredients as any[]).map(plain);
          placement = { ingredients: ings, slots: ings.map((_, i) => i), shape: null };
          add({ kind: 'shapeless', width: 0, height: 0, ingredients: ings.map(ing), fuel: false, result: { t: 'stack', stack: resultOf(r.result) }, station: 'crafting_table', category: craftCat, needs: ings });
          break;
        }
        case 'crafting_transmute': {
          // TransmuteRecipe.display: one display for every count of the material there may be
          const mc = r.material_count, min = typeof mc === 'number' ? mc : mc?.min ?? 1, max = typeof mc === 'number' ? mc : mc?.max ?? (mc === undefined ? 1 : 8);
          const input = plain(r.input), material = plain(r.material);
          placement = { ingredients: [input, ...new Array(max).fill(material)], slots: [], shape: null };
          placement.slots = placement.ingredients.map((_, i) => i);
          const resCount = (typeof r.result === 'object' ? r.result?.count : undefined) ?? 1, resId = typeof r.result === 'string' ? r.result : r.result?.id;
          const shown: SlotDisplay[] = [ing(input)];
          for (let n = min; n <= max; n++) {
            shown.push(ing(material));
            const count = r.add_material_count_to_result ? n + resCount : resCount;
            const result: SlotDisplay = resId !== undefined ? { t: 'stack', stack: { id: short(String(resId)), count } } : { t: 'composite', parts: this.ingredientItems(input).map((id) => ({ t: 'stack', stack: { id, count } }) as SlotDisplay) };
            add({ kind: 'shapeless', width: 0, height: 0, ingredients: shown.slice(), fuel: false, result, station: 'crafting_table', category: craftCat, needs: placement.ingredients });
          }
          break;
        }
        case 'crafting_dye': {
          // DyeRecipe.display: the target and a dye make the target in each colour
          const target = plain(r.target), dye = plain(r.dye), dyes: SlotDisplay = { t: 'component', inner: ing(dye), component: 'dye' };
          placement = { ingredients: [target, dye], slots: [0, 1], shape: null };
          add({ kind: 'shapeless', width: 0, height: 0, ingredients: [ing(target), dyes], fuel: false, result: { t: 'dyed', dye: dyes, target: ing(target) }, station: 'crafting_table', category: craftCat, needs: placement.ingredients });
          break;
        }
        case 'crafting_imbue': {
          // ImbueRecipe.display: the material around a potion of any kind, a full grid
          const material = plain(r.material), source = plain(r.source), cells = [material, material, material, material, source, material, material, material, material];
          placement = { ingredients: cells, slots: cells.map((_, i) => i), shape: null };
          add({ kind: 'shaped', width: 3, height: 3, ingredients: cells.map((c, i) => (i === 4 ? { t: 'potion', inner: ing(c) } : ing(c))), fuel: false, result: { t: 'potion', inner: { t: 'stack', stack: resultOf(r.result) } }, station: 'crafting_table', category: craftCat, needs: cells });
          break;
        }
        case 'smelting': case 'blasting': case 'smoking': case 'campfire_cooking': {
          const c = r.category ?? 'misc', input = plain(r.ingredient);
          const category = type === 'smelting' ? 'furnace_' + (c === 'food' || c === 'blocks' ? c : 'misc') : type === 'blasting' ? (c === 'blocks' ? 'blast_furnace_blocks' : 'blast_furnace_misc') : type === 'smoking' ? 'smoker_food' : 'campfire';
          placement = { ingredients: [input], slots: [0], shape: null };
          add({ kind: 'furnace', width: 0, height: 0, ingredients: [ing(input)], fuel: true, result: { t: 'stack', stack: resultOf(r.result) }, station: type === 'smelting' ? 'furnace' : type === 'blasting' ? 'blast_furnace' : type === 'smoking' ? 'smoker' : 'campfire', category, needs: [input] });
          break;
        }
        case 'stonecutting': {
          const input = plain(r.ingredient);
          placement = { ingredients: [input], slots: [0], shape: null };
          add({ kind: 'stonecutter', width: 0, height: 0, ingredients: [ing(input)], fuel: false, result: { t: 'stack', stack: resultOf(r.result) }, station: 'stonecutter', category: 'stonecutter', needs: [input] });
          break;
        }
        case 'smithing_transform': case 'smithing_trim': {
          const opt = (i: any) => (i === undefined ? EMPTY : ing(i)), parts = [r.template, r.base, r.addition].filter((i) => i !== undefined).map(plain);
          placement = { ingredients: parts, slots: parts.map((_, i) => i), shape: null };
          const result: SlotDisplay = type === 'smithing_trim' ? { t: 'trim', base: ing(r.base), material: ing(r.addition), pattern: short(String(r.pattern)) } : { t: 'stack', stack: resultOf(r.result) };
          add({ kind: 'smithing', width: 0, height: 0, ingredients: [opt(r.template), ing(r.base), opt(r.addition)], fuel: false, result, station: 'smithing_table', category: 'smithing', needs: parts });
          break;
        }
      }
      this.byRecipe.set(rid, list); this.placements.set(rid, placement);
    }
  }
  /** the displays of a recipe */
  displaysOf(recipe: string): RecipeDisplay[] { this.build(); return this.byRecipe.get(recipe) ?? []; }
  /** Recipe.showNotification */
  showsNotification(recipe: string): boolean { this.build(); return this.notify.get(recipe) ?? true; }

  // ---------------- what a display shows (SlotDisplay.resolveForStacks)
  private ingredientItems(i: Ingredient): string[] {
    if (Array.isArray(i)) return i.flatMap((x) => this.ingredientItems(x));
    return i.startsWith('#') ? (this.items.tags[short(i.slice(1))] ?? []).slice() : [short(i)];
  }
  resolve(d: SlotDisplay): ItemStack[] {
    const hit = this.cache.get(d); if (hit) return hit;
    const g = this.g; let out: ItemStack[] = [];
    switch (d.t) {
      case 'empty': break;
      case 'ingredient': out = this.ingredientItems(d.ing).map((id) => ({ id, count: 1 })); break;
      case 'stack': out = [{ ...d.stack }]; break;
      case 'composite': out = d.parts.flatMap((p) => this.resolve(p)); break;
      case 'fuel': out = g.itemData.ids().filter((id) => g.itemData.has(id, 'cooking_fuel')).map((id) => ({ id, count: 1 })); break;
      case 'component': out = this.resolve(d.inner).filter((s) => g.itemData.has(s.id, d.component)); break;
      case 'potion': {
        // every potion of the registry on every stack
        const inner = this.resolve(d.inner);
        for (const p of Object.keys(POTIONS)) for (const s of inner) out.push({ ...s, potion: p });
        break;
      }
      case 'dyed': {
        // SlotDisplay.applyDemoTransformation: each target with each dye, sixteen at most
        const targets = this.resolve(d.target), dyes = this.resolve(d.dye);
        for (let i = 0; i < targets.length * dyes.length && out.length < 16; i++) {
          // (DyedSlotDemo: DyedItemColor.applyDyes on any target, the dye's DataComponents.DYE or white)
          const t = targets[i % targets.length], dye = dyes[Math.trunc(i / targets.length)], k = g.itemData.get(dye.id, 'dye');
          out.push({ ...this.items.copy(t, 1), color: applyDyes(t.color, [typeof k === 'string' ? short(k) : 'white']) });
        }
        break;
      }
      case 'trim': {
        // (the game picks a random base and material; the first of each shows the same kind of thing)
        const base = this.resolve(d.base)[0], mat = this.resolve(d.material)[0], m = mat ? g.itemData.get(mat.id, 'provides_trim_material') : null;
        if (base) out = [{ ...this.items.copy(base, 1), ...(m ? { trim: { material: short(String(m)), pattern: d.pattern } } : {}) }];
        break;
      }
    }
    this.cache.set(d, out);
    return out;
  }
  /** RecipeDisplayEntry.resultItems */
  resultItems(d: RecipeDisplay): ItemStack[] { return this.resolve(d.result); }

  // ---------------- the player's book (ServerRecipeBook and ClientRecipeBook)
  /** ServerRecipeBook.Packed and sendInitialRecipeBook: the settings and the new recipes, then every known display at once */
  load(saved: Record<string, any>) {
    this.build();
    for (const t of BOOK_TYPES) { const [o, f] = SETTING_KEYS[t]; this.settings[t].open = !!saved[o]; this.settings[t].filtering = !!saved[f]; }
    this.highlightRecipes.clear();
    const known = this.g.advancements.recipes;
    if (Array.isArray(saved.toBeDisplayed)) for (const r of saved.toBeDisplayed) if (typeof r === 'string' && known.has(r)) this.highlightRecipes.add(r);
    // a new ClientRecipeBook: its map starts small; the displays come in the order of their ids
    this.known.clear(); this.highlight.clear(); this.seq = 0; this.cap = 16;
    const ids: number[] = [];
    for (const r of known) for (const d of this.displaysOf(r)) ids.push(d.id);
    ids.sort((a, b) => a - b);
    for (const id of ids) { this.addKnown(id); if (this.highlightRecipes.has(this.displays[id].recipe)) this.highlight.add(id); }
    this.rebuild();
  }
  /** the recipes were read again (a reload): the displays built anew, then the player's known ones put back */
  reload() {
    const saved = this.save();
    this.displays.length = 0; this.byRecipe.clear(); this.placements.clear(); this.notify.clear(); this.cache = new WeakMap();
    this.collections.clear(); this.all = []; this.ready = false; this.version++;
    this.load(saved);
  }
  save(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const t of BOOK_TYPES) { const [o, f] = SETTING_KEYS[t]; out[o] = this.settings[t].open; out[f] = this.settings[t].filtering; }
    out.toBeDisplayed = [...this.highlightRecipes];
    return out;
  }
  private addKnown(id: number) {
    if (!this.known.has(id)) this.known.set(id, this.seq++);
    // HashMap.resize: the table doubles when it is three quarters full
    while (this.known.size > this.cap * 0.75) this.cap *= 2;
  }
  /** ServerRecipeBook.addRecipes for the recipes that just became known: new, and told of with a toast where the recipe says so */
  added(recipes: string[], toast: boolean) {
    let any = false;
    for (const r of recipes) {
      if (this.recipes.isSpecial(r)) continue;
      this.highlightRecipes.add(r);
      for (const d of this.displaysOf(r)) {
        this.addKnown(d.id); this.highlight.add(d.id); any = true;
        if (toast && this.showsNotification(r)) this.onToast?.(d);
      }
    }
    if (any) { this.rebuild(); this.onUpdate?.(); }
  }
  /** ServerRecipeBook.removeRecipes */
  removed(recipes: string[]) {
    let any = false;
    for (const r of recipes) {
      this.highlightRecipes.delete(r);
      for (const d of this.displaysOf(r)) { if (this.known.delete(d.id)) any = true; this.highlight.delete(d.id); }
    }
    if (any) { this.rebuild(); this.onUpdate?.(); }
  }
  // ---------------- a server's book (ClientPacketListener's handling of the recipe book packets)
  /** the book becomes the server's (empty until its packets come), or the port's own again (null): what it held goes */
  setRemote(link: RemoteBook | null) {
    this.remote = link;
    this.displays.length = 0; this.byRecipe.clear(); this.placements.clear(); this.notify.clear(); this.cache = new WeakMap();
    this.known.clear(); this.highlight.clear(); this.highlightRecipes.clear(); this.seq = 0; this.cap = 16;
    this.collections.clear(); this.all = []; this.version++;
    for (const t of BOOK_TYPES) this.settings[t] = { open: false, filtering: false };
    // (a server's book builds no displays of its own; the port's builds them again when a world of its own loads)
    this.ready = link !== null;
  }
  /** ClientboundRecipeBookAddPacket: ClientRecipeBook.clear when it replaces the book, then each display added, shown as new and told of as its flags say */
  remoteAdd(entries: { display: RecipeDisplay; flags: number }[], replace: boolean) {
    if (replace) { this.known.clear(); this.highlight.clear(); }
    for (const { display: d, flags } of entries) {
      this.displays[d.id] = d; this.addKnown(d.id);
      if (flags & 2) this.highlight.add(d.id);
      if (flags & 1) this.onToast?.(d);
    }
    this.rebuild(); this.onUpdate?.();
  }
  /** ClientboundRecipeBookRemovePacket */
  remoteRemove(ids: number[]) {
    for (const id of ids) { this.known.delete(id); this.highlight.delete(id); }
    this.rebuild(); this.onUpdate?.();
  }
  /** ClientboundRecipeBookSettingsPacket */
  remoteSettings(s: Record<BookType, { open: boolean; filtering: boolean }>) {
    for (const t of BOOK_TYPES) this.settings[t] = { ...s[t] };
    this.rebuild(); this.onUpdate?.();
  }
  /** RecipeBookComponent.sendUpdateSettings: the server hears the book's settings for its kind of menu */
  sendSettings(t: BookType) { this.remote?.settings(t, this.settings[t].open, this.settings[t].filtering); }
  /** the number of displays a recipe adds to the book (what /recipe counts) */
  displayCount(recipe: string): number { return this.recipes.isSpecial(recipe) ? 0 : this.displaysOf(recipe).length; }
  willHighlight(id: number) { return this.highlight.has(id); }
  /** LocalPlayer.removeRecipeHighlight and ServerRecipeBook.removeHighlight: a new recipe was seen */
  removeHighlight(id: number) {
    if (!this.highlight.delete(id)) return;
    if (this.remote) this.remote.seen(id); else this.highlightRecipes.delete(this.displays[id].recipe);
  }
  isOpen(t: BookType) { return this.settings[t].open; }
  setOpen(t: BookType, v: boolean) { this.settings[t].open = v; }
  isFiltering(t: BookType) { return this.settings[t].filtering; }
  setFiltering(t: BookType, v: boolean) { this.settings[t].filtering = v; }
  /** ClientRecipeBook.rebuildCollections: the known displays as the hash map lists them, grouped, by category */
  rebuild() {
    const mask = this.cap - 1;
    const entries = [...this.known.entries()].sort((a, b) => (a[0] & mask) - (b[0] & mask) || a[1] - b[1]).map(([id]) => this.displays[id]);
    const byCat = new Map<string, RecipeDisplay[][]>(), groups = new Map<string, RecipeDisplay[]>();
    for (const e of entries) {
      let lists = byCat.get(e.category); if (!lists) byCat.set(e.category, (lists = []));
      if (!e.group) { lists.push([e]); continue; }
      const k = e.category + '\n' + e.group; let gl = groups.get(k);
      if (!gl) { groups.set(k, (gl = [])); lists.push(gl); }
      gl.push(e);
    }
    this.collections = new Map(); this.all = [];
    for (const [cat, lists] of byCat) { const cs = lists.map((l) => new RecipeCollection(l)); this.collections.set(cat, cs); this.all.push(...cs); }
    for (const t of BOOK_TYPES) this.collections.set('search_' + t, SEARCH[t].flatMap((c) => this.collections.get(c) ?? []));
    this.version++;
  }
  /** getCollection: the collections of a category or of a search tab ("search_crafting") */
  collection(category: string): RecipeCollection[] { return this.collections.get(category) ?? []; }

  // ---------------- placing a recipe (ServerGamePacketListenerImpl.handlePlaceRecipe and ServerPlaceRecipe)
  /** StackedItemContents.accountSimpleStack: only plain stacks (no damage, no enchantments, no name) count for crafting */
  usable(s: ItemStack | null): s is ItemStack { return !!s && !s.damage && !(s.ench && Object.keys(s.ench).length) && s.name === undefined; }
  /** a StackedContents for item ids */
  stacked(): StackedContents { return new StackedContents((id, ing) => this.items.matches(id, ing)); }
  /** Inventory.fillStackedContents: the 36 main slots */
  fillInventory(s: StackedContents) { const inv = this.g.survival.inv.items; for (let i = 0; i < 36; i++) { const st = inv[i]; if (this.usable(st)) s.accountStack(st, this.items.maxStack(st.id)); } }
  /**
   * handlePlaceRecipe: a known recipe the player clicked goes into the grid (one more each time, or as many as can be with
   * shift). Returns the display to show as a ghost when the items are not there, else null.
   */
  place(display: RecipeDisplay, access: PlaceAccess, useMax: boolean): RecipeDisplay | null {
    const sv = this.g.survival;
    if (sv.spectator || !this.g.advancements.recipes.has(display.recipe)) return null;
    const placement = this.placements.get(display.recipe);
    if (!placement || !placement.slots.length) return null;
    // ServerPlaceRecipe.placeRecipe: without room to put the grid back, nothing (unless in creative, where it may drop)
    if (!sv.creative && !this.testClearGrid(access)) return null;
    const available = this.stacked();
    this.fillInventory(available); access.fillCraftSlots(available);
    let ghost: RecipeDisplay | null = null;
    if (available.canCraft(placement.ingredients)) this.placeRecipe(display.recipe, placement, access, available, useMax);
    else { this.clearGrid(access); ghost = display; }
    access.finish?.();
    return ghost;
  }
  /** Inventory.placeItemBackInInventory: onto stacks of the same, into free slots, the rest on the ground */
  private placeBack(s: ItemStack) {
    const inv = this.g.survival.inv, it = this.items;
    while (s.count > 0) {
      let slot = inv.slotWithSpace(s); if (slot < 0) slot = inv.freeSlot();
      if (slot < 0) { this.g.survival.host.drop(it.copy(s)); s.count = 0; break; }
      const cur = inv.items[slot], n = Math.min(it.maxStack(s.id) - (cur?.count ?? 0), s.count);
      if (n <= 0) break;
      if (cur) cur.count += n; else inv.items[slot] = it.copy(s, n);
      inv.popTime[slot] = 5; s.count -= n;
    }
  }
  private clearGrid(access: PlaceAccess) {
    for (const slot of access.slotsToClear) { const s = slot.get(); if (s) this.placeBack(this.items.copy(s)); }
    access.clear();
  }
  /** testClearGrid: whether everything in the grid would find room in the inventory */
  private testClearGrid(access: PlaceAccess): boolean {
    const inv = this.g.survival.inv, it = this.items, free: ItemStack[] = [];
    let freeSlots = 0; for (let i = 0; i < 36; i++) if (!inv.items[i]) freeSlots++;
    for (const slot of access.inputSlots) {
      const cur = slot.get(); if (!cur) continue;
      const s = it.copy(cur);
      if (inv.slotWithSpace(s) === -1 && free.length <= freeSlots) {
        for (const f of free) if (f.id === s.id && f.count !== it.maxStack(f.id) && f.count + s.count <= it.maxStack(f.id)) { f.count += s.count; s.count = 0; break; }
        if (s.count > 0) { if (free.length >= freeSlots) return false; free.push(s); }
      } else if (inv.slotWithSpace(s) === -1) return false;
    }
    return true;
  }
  private placeRecipe(recipe: string, placement: Placement, access: PlaceAccess, available: StackedContents, useMax: boolean) {
    const it = this.items, matches = access.matches(recipe), biggest = available.biggest(placement.ingredients);
    if (matches) for (const slot of access.inputSlots) { const s = slot.get(); if (s && Math.min(biggest, it.maxStack(s.id)) < s.count + 1) return; }
    // calculateAmountToCraft: as many as can be with shift, else one more than the smallest stack the grid holds of it
    let amount = 1;
    if (useMax) amount = biggest;
    else if (matches) { let smallest = 2147483647; for (const slot of access.inputSlots) { const s = slot.get(); if (s && smallest > s.count) smallest = s.count; } amount = smallest !== 2147483647 ? smallest + 1 : smallest; }
    let used: string[] = [];
    if (!available.canCraft(placement.ingredients, amount, (id) => used.push(id))) return;
    // clampToMaxStackSize
    let adjusted = amount; for (const id of used) adjusted = Math.min(adjusted, it.maxStack(id));
    if (adjusted !== amount) { used = []; if (!available.canCraft(placement.ingredients, adjusted, (id) => used.push(id))) return; }
    this.clearGrid(access);
    const [rw, rh] = placement.shape ?? [access.gridW, access.gridH];
    placeInGrid(access.gridW, access.gridH, rw, rh, placement.slots, (ingIndex, gridIndex) => {
      if (ingIndex === -1) return;
      const slot = access.inputSlots[gridIndex], item = used[ingIndex]; if (!slot || item === undefined) return;
      let remaining = adjusted;
      while (remaining > 0) { remaining = this.moveItemToGrid(slot, item, remaining); if (remaining === -1) return; }
    });
  }
  /** moveItemToGrid: from the first inventory stack of the item that fits what the slot already holds */
  private moveItemToGrid(slot: Slot, item: string, count: number): number {
    const inv = this.g.survival.inv, it = this.items, inSlot = slot.get();
    let found = -1;
    for (let i = 0; i < 36; i++) { const s = inv.items[i]; if (s && s.id === item && this.usable(s) && (!inSlot || it.same(inSlot, s))) { found = i; break; } }
    if (found === -1) return -1;
    const from = inv.items[found]!, n = Math.min(count, from.count), taken = it.copy(from, n);
    from.count -= n; if (from.count <= 0) inv.items[found] = null;
    if (!inSlot) slot.set(taken); else { inSlot.count += n; slot.set(inSlot); }
    return count - n;
  }
}
