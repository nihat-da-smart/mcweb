// The recipe book beside the inventory, the crafting table and the furnaces (RecipeBookComponent with its tabs, search
// box, filter button and RecipeBookPage of RecipeButtons, the OverlayRecipeComponent of a group, the GhostSlots of a recipe
// that could not be placed), and the RecipeToast of new recipes.
import { tooltipStyle, type Gfx } from './gfx';
import { Button, LEFT, RIGHT, TextField, uiSound } from './ui';
import type { Game, ItemStack } from '../engine/game';
import type { Slot } from '../game/menu';
import type { BookType, PlaceAccess, RecipeCollection, RecipeDisplay, SlotDisplay, StackedContents } from '../game/recipebook';
import { placeInGrid } from '../game/recipebook';
import { keyName } from '../engine/keys';
import { chargeLook } from '../engine/hand';
import type { Toast, ToastManager, Visibility } from './toasts';

const inside = (x: number, y: number, w: number, h: number, mx: number, my: number) => mx >= x && my >= y && mx < x + w && my < y + h;
/** GuiGraphics.fakeItem: an item's picture alone, no count or bar */
export function fakeItem(game: Game, g: Gfx, st: ItemStack, x: number, y: number, size = 16) {
  const v = chargeLook(st);
  game.icons.draw(g.ctx, st.id, x, y, size, v, st);
  if (game.survival.ench.glint(st)) game.icons.drawGlint(g.ctx, st.id, x, y, size, v, st);
}

/** RecipeBookComponent.TabInfo: the item (or two) on a tab and the category it lists */
export interface TabInfo { icons: string[]; category: string }
export const TABS: Record<BookType, TabInfo[]> = {
  crafting: [
    { icons: ['compass'], category: 'search_crafting' }, { icons: ['iron_axe', 'golden_sword'], category: 'crafting_equipment' },
    { icons: ['bricks'], category: 'crafting_building_blocks' }, { icons: ['lava_bucket', 'apple'], category: 'crafting_misc' }, { icons: ['redstone'], category: 'crafting_redstone' },
  ],
  furnace: [{ icons: ['compass'], category: 'search_furnace' }, { icons: ['porkchop'], category: 'furnace_food' }, { icons: ['stone'], category: 'furnace_blocks' }, { icons: ['lava_bucket', 'emerald'], category: 'furnace_misc' }],
  blast_furnace: [{ icons: ['compass'], category: 'search_blast_furnace' }, { icons: ['redstone_ore'], category: 'blast_furnace_blocks' }, { icons: ['iron_shovel', 'golden_leggings'], category: 'blast_furnace_misc' }],
  smoker: [{ icons: ['compass'], category: 'search_smoker' }, { icons: ['porkchop'], category: 'smoker_food' }],
};
/** what the filter button says it shows */
const FILTER_NAME: Record<BookType, string> = { crafting: 'gui.recipebook.toggleRecipes.craftable', furnace: 'gui.recipebook.toggleRecipes.smeltable', blast_furnace: 'gui.recipebook.toggleRecipes.blastable', smoker: 'gui.recipebook.toggleRecipes.smokable' };

/** the menu a book belongs to: CraftingRecipeBookComponent or FurnaceRecipeBookComponent's view of it */
export interface BookMenu {
  type: BookType;
  /** isCraftingSlot: a click on one of these forgets the ghost recipe */
  isCraftingSlot(slot: Slot): boolean;
  /** selectMatchingRecipes: the displays this menu can make (a 2 x 2 grid cannot hold a 3 x 3 recipe) */
  canDisplay(d: RecipeDisplay): boolean;
  /** fillCraftSlotsStackedContents */
  fillCraftSlots(s: StackedContents): void;
  /** fillGhostRecipe */
  fillGhost(ghost: GhostSlots, d: RecipeDisplay): void;
  /** RecipeBookMenu.handlePlacement */
  access(): PlaceAccess;
  /** the menu's id on a server (the placing of a recipe is asked of it) */
  remoteId(): number | undefined;
}

/** GhostSlots: the items a recipe wants, drawn faintly in the slots, cycling through what each slot accepts */
export class GhostSlots {
  private slots = new Map<Slot, { items: ItemStack[]; result: boolean }>();
  constructor(private game: Game, private index: () => number) {}
  clear() { this.slots.clear(); }
  private set(slot: Slot, d: SlotDisplay, result: boolean) { const items = this.game.recipeBook.resolve(d); if (items.length) this.slots.set(slot, { items, result }); }
  setInput(slot: Slot, d: SlotDisplay) { this.set(slot, d, false); }
  setResult(slot: Slot, d: SlotDisplay) { this.set(slot, d, true); }
  private item(e: { items: ItemStack[] }): ItemStack { return e.items[this.index() % e.items.length]; }
  render(g: Gfx, left: number, top: number, bigResult: boolean) {
    for (const [slot, e] of this.slots) {
      const x = left + slot.x, y = top + slot.y;
      if (e.result && bigResult) g.fill(x - 4, y - 4, 24, 24, 0x30ff0000); else g.fill(x, y, 16, 16, 0x30ff0000);
      const st = this.item(e);
      fakeItem(this.game, g, st, x, y);
      g.fill(x, y, 16, 16, 0x30ffffff);
      if (e.result && st.count !== 1) g.right(String(st.count), x + 17, y + 9);
    }
  }
  /** extractTooltip: the ghost item under the pointer */
  tooltipItem(slot: Slot | null): ItemStack | null { const e = slot ? this.slots.get(slot) : undefined; return e ? this.item(e) : null; }
}

/** RecipeBookTabButton */
class TabButton {
  x = 0; y = 0; visible = false; selected = false; anim = 0;
  constructor(readonly info: TabInfo) {}
  get category() { return this.info.category; }
  /** startAnimation: the tab bounces when it holds a new recipe */
  startAnimation(book: RecipeBookComponent, filtering: boolean) {
    const rb = book.game.recipeBook;
    for (const c of rb.collection(this.category)) for (const r of c.getSelected(filtering ? 'craftable' : 'any')) if (rb.willHighlight(r.id)) { this.anim = 15; return; }
  }
  /** updateVisibility: a tab shows when anything of it can be shown */
  updateVisibility(book: RecipeBookComponent): boolean { this.visible = book.game.recipeBook.collection(this.category).some((c) => c.hasAnySelected()); return this.visible; }
  over(mx: number, my: number) { return this.visible && inside(this.x, this.y, 35, 27, mx, my); }
  render(g: Gfx, game: Game, mx: number, my: number, dt: number) {
    if (!this.visible) return;
    const c = g.ctx, animate = this.anim > 0;
    // (26.4 ItemTabButton: squeezed about the tab's centre)
    if (animate) { const sq = 1 + 0.1 * Math.sin((this.anim / 15) * Math.PI), cx = this.x + 35 / 2, cy = this.y + 27 / 2; c.save(); c.translate(cx, cy); c.scale(1, sq); c.translate(-cx, -cy); }
    g.sprite(this.selected ? 'recipe_book/tab_selected' : 'recipe_book/tab', this.x - (this.selected ? 2 : 0), this.y, 35, 27);
    const move = this.selected ? -2 : 0, icons = this.info.icons;
    if (icons.length > 1) { fakeItem(game, g, { id: icons[0], count: 1 }, this.x + 3 + move, this.y + 5); fakeItem(game, g, { id: icons[1], count: 1 }, this.x + 14 + move, this.y + 5); }
    else fakeItem(game, g, { id: icons[0], count: 1 }, this.x + 9 + move, this.y + 5);
    if (animate) { c.restore(); this.anim -= dt; }
    if (!this.selected && this.over(mx, my)) g.requestCursor('pointer');
  }
}

/** RecipeButton: one collection on the page, its result cycling through what it makes */
class RecipeButton {
  x = 0; y = 0; visible = false; anim = 0;
  collection: RecipeCollection | null = null;
  private entries: { id: number; items: ItemStack[] }[] = [];
  private sameResult = true;
  constructor(private book: RecipeBookComponent) {}
  init(collection: RecipeCollection, filtering: boolean) {
    const rb = this.book.game.recipeBook, items = this.book.game.survival.items;
    this.collection = collection;
    const fitting = collection.getSelected(filtering ? 'craftable' : 'any');
    this.entries = fitting.map((e) => ({ id: e.id, items: rb.resultItems(e) }));
    // allRecipesHaveSameResultDisplay: every display shows the very same stack
    const all = this.entries.flatMap((e) => e.items);
    this.sameResult = all.every((s) => items.same(s, all[0]));
    // the new recipes now shown are new no longer
    const fresh = fitting.filter((e) => rb.willHighlight(e.id));
    if (fresh.length) { for (const e of fresh) rb.removeHighlight(e.id); this.anim = 15; }
  }
  private get multiple() { return this.entries.length > 1; }
  get onlyOption() { return this.entries.length === 1; }
  over(mx: number, my: number) { return this.visible && inside(this.x, this.y, 25, 25, mx, my); }
  currentRecipe(): number { return this.entries[this.book.slotIndex() % this.entries.length].id; }
  displayStack(): ItemStack {
    const cur = this.book.slotIndex(), n = this.entries.length, offset = Math.floor(cur / n), e = this.entries[cur - n * offset];
    return e.items.length ? e.items[offset % e.items.length] : { id: 'air', count: 1 };
  }
  tooltip(): string[] { const lines = this.book.tooltip(this.displayStack()); if (this.multiple) lines.push(this.book.tr('gui.recipebook.moreRecipes')); return lines; }
  render(g: Gfx, mx: number, my: number, dt: number) {
    if (!this.visible || !this.collection) return;
    if (this.over(mx, my)) g.requestCursor('pointer');
    const craftable = this.collection.hasCraftable(), many = this.multiple;
    const sprite = 'recipe_book/' + (craftable ? (many ? 'slot_many_craftable' : 'slot_craftable') : many ? 'slot_many_uncraftable' : 'slot_uncraftable');
    const c = g.ctx, animate = this.anim > 0;
    if (animate) { const sq = 1 + 0.1 * Math.sin((this.anim / 15) * Math.PI); c.save(); c.translate(this.x + 8, this.y + 12); c.scale(sq, sq); c.translate(-(this.x + 8), -(this.y + 12)); this.anim -= dt; }
    g.sprite(sprite, this.x, this.y, 25, 25);
    // (26.4: the button under the pointer is highlighted, behind its item and in front of it)
    const lit = this.over(mx, my);
    if (lit) g.sprite('recipe_book/slot_highlight_back', this.x, this.y, 25, 25);
    const st = this.displayStack(); let offset = 4;
    if (many && this.sameResult) { fakeItem(this.book.game, g, st, this.x + offset + 1, this.y + offset + 1); offset--; }
    fakeItem(this.book.game, g, st, this.x + offset, this.y + offset);
    if (lit) g.sprite('recipe_book/slot_highlight_front', this.x, this.y, 25, 25);
    if (animate) c.restore();
  }
}

/** OverlayRecipeComponent: every recipe of a collection, in a box over the page, after a right click */
class Overlay {
  visible = false; private x = 0; private y = 0;
  collection: RecipeCollection | null = null;
  private buttons: { x: number; y: number; id: number; craftable: boolean; slots: { x: number; y: number; items: ItemStack[] }[] }[] = [];
  lastClicked: number | null = null;
  constructor(private book: RecipeBookComponent, private furnace: boolean) {}
  init(collection: RecipeCollection, filtering: boolean, bx: number, by: number, cx: number, cy: number, bw: number) {
    const rb = this.book.game.recipeBook;
    this.collection = collection;
    const craftable = collection.getSelected('craftable'), uncraftable = filtering ? [] : collection.getSelected('not_craftable');
    const total = craftable.length + uncraftable.length, maxRow = total <= 16 ? 4 : 5, rows = Math.ceil(total / maxRow);
    this.x = bx; this.y = by;
    const right = this.x + Math.min(total, maxRow) * 25, maxLeft = cx + 50;
    if (right > maxLeft) this.x = Math.trunc(this.x - bw * Math.trunc((right - maxLeft) / bw));
    const bottom = this.y + rows * 25, maxBottom = cy + 50;
    if (bottom > maxBottom) this.y = Math.trunc(this.y - bw * Math.ceil((bottom - maxBottom) / bw));
    const maxTop = cy - 100;
    if (this.y < maxTop) this.y = Math.trunc(this.y - bw * Math.ceil((this.y - maxTop) / bw));
    this.visible = true; this.buttons = [];
    for (let i = 0; i < total; i++) {
      const can = i < craftable.length, d = can ? craftable[i] : uncraftable[i - craftable.length], slots: { x: number; y: number; items: ItemStack[] }[] = [];
      // the ingredients in a little grid: 3 + 7 per cell
      const pos = (gx: number, gy: number, items: ItemStack[]) => { if (items.length) slots.push({ x: 3 + gx * 7, y: 3 + gy * 7, items }); };
      if (this.furnace) { if (d.kind === 'furnace') pos(1, 1, rb.resolve(d.ingredients[0])); }
      else if (d.kind === 'shaped') placeInGrid(3, 3, d.width, d.height, d.ingredients, (ing, _i, gx, gy) => pos(gx, gy, rb.resolve(ing)));
      else if (d.kind === 'shapeless') d.ingredients.forEach((ing, k) => pos(k % 3, Math.trunc(k / 3), rb.resolve(ing)));
      this.buttons.push({ x: this.x + 4 + 25 * (i % maxRow), y: this.y + 5 + 25 * Math.trunc(i / maxRow), id: d.id, craftable: can, slots });
    }
    this.lastClicked = null;
  }
  mouseClicked(mx: number, my: number, button: number): boolean {
    if (button !== LEFT) return false;
    for (const b of this.buttons) if (inside(b.x, b.y, 24, 24, mx, my)) { uiSound.click(); this.lastClicked = b.id; return true; }
    return false;
  }
  render(g: Gfx, mx: number, my: number) {
    if (!this.visible) return;
    const n = this.buttons.length, maxRow = n <= 16 ? 4 : 5, w = Math.min(n, maxRow), h = Math.ceil(n / maxRow);
    g.sprite('recipe_book/overlay_recipe', this.x, this.y, w * 25 + 8, h * 25 + 8);
    const kind = this.furnace ? 'furnace_overlay' : 'crafting_overlay', idx = this.book.slotIndex();
    for (const b of this.buttons) {
      const hov = inside(b.x, b.y, 24, 24, mx, my);
      g.sprite('recipe_book/' + kind + (b.craftable ? '' : '_disabled') + (hov ? '_highlighted' : ''), b.x, b.y, 24, 24);
      if (hov) g.requestCursor('pointer');
      // each ingredient at three eighths of its size
      for (const s of b.slots) fakeItem(this.book.game, g, s.items[idx % s.items.length], b.x + 2 + s.x - 3, b.y + 2 + s.y - 3, 6);
    }
  }
}

/** a sprite button: the recipe book button of the screens, the page arrows (ImageButton) */
export class SpriteButton extends Button {
  constructor(x: number, y: number, w: number, h: number, private normal: string, private hovered: string, onPress: () => void) { super(x, y, w, h, '', onPress); }
  render(g: Gfx, mx: number, my: number) {
    const over = inside(this.x, this.y, this.w, this.h, mx, my);
    g.sprite(over || this.focused ? this.hovered : this.normal, this.x, this.y, this.w, this.h);
    if (over) g.requestCursor('pointer');
  }
}

/** RecipeBookPage: twenty buttons, the page arrows and the overlay */
class Page {
  readonly buttons: RecipeButton[] = [];
  private hovered: RecipeButton | null = null;
  readonly overlay: Overlay;
  private collections: RecipeCollection[] = [];
  private forward = { x: 0, y: 0, visible: false }; private back = { x: 0, y: 0, visible: false };
  private totalPages = 0; private currentPage = 0; private filtering = false;
  lastClickedRecipe: number | null = null; lastClickedCollection: RecipeCollection | null = null;
  constructor(private book: RecipeBookComponent, furnace: boolean) {
    this.overlay = new Overlay(book, furnace);
    for (let i = 0; i < 20; i++) this.buttons.push(new RecipeButton(book));
  }
  init(xo: number, yo: number) {
    this.buttons.forEach((b, i) => { b.x = xo + 11 + 25 * (i % 5); b.y = yo + 31 + 25 * Math.trunc(i / 5); });
    this.forward.x = xo + 93; this.forward.y = yo + 137; this.back.x = xo + 38; this.back.y = yo + 137;
  }
  updateCollections(list: RecipeCollection[], resetPage: boolean, filtering: boolean) {
    this.collections = list; this.filtering = filtering;
    this.totalPages = Math.ceil(list.length / 20);
    if (this.totalPages <= this.currentPage || resetPage) this.currentPage = 0;
    this.updateButtonsForPage();
  }
  private updateButtonsForPage() {
    const start = 20 * this.currentPage;
    this.buttons.forEach((b, i) => { if (start + i < this.collections.length) { b.init(this.collections[start + i], this.filtering); b.visible = true; } else b.visible = false; });
    this.updateArrows();
  }
  private updateArrows() { this.forward.visible = this.totalPages > 1 && this.currentPage < this.totalPages - 1; this.back.visible = this.totalPages > 1 && this.currentPage > 0; }
  render(g: Gfx, xo: number, yo: number, mx: number, my: number, dt: number) {
    if (this.totalPages > 1) {
      const t = this.book.tr('gui.recipebook.page', this.currentPage + 1, this.totalPages);
      g.text(t, xo - Math.trunc(g.a.textWidth(t) / 2) + 73, yo + 141, 0xffffff);
    }
    this.hovered = null;
    // (setRecipeGridActive: under the overlay the buttons are not pointed at)
    const gx = this.overlay.visible ? -1 : mx, gy = this.overlay.visible ? -1 : my;
    for (const b of this.buttons) { b.render(g, gx, gy, dt); if (b.visible && b.over(gx, gy)) this.hovered = b; }
    for (const [a, name] of [[this.forward, 'page_forward'], [this.back, 'page_backward']] as const) {
      if (!a.visible) continue;
      const over = inside(a.x, a.y, 12, 17, mx, my);
      g.sprite('recipe_book/' + name + (over ? '_highlighted' : ''), a.x, a.y, 12, 17);
      if (over) g.requestCursor('pointer');
    }
    this.overlay.render(g, mx, my);
  }
  /** extractTooltip: the recipe under the pointer, or what a page arrow does */
  tooltip(g: Gfx, mx: number, my: number) {
    if (this.overlay.visible) return;
    // (26.4: RecipeButton.createTooltip, the item's tooltip and whether it has more recipes, Tooltip.createForItem)
    if (this.hovered) { const st = this.hovered.displayStack(); g.itemTooltip(this.hovered.tooltip(), mx, my, null, tooltipStyle(st), !st.noSplit); return; }
    // (the page buttons' tooltips, Tooltip.create: under the button)
    if (this.forward.visible && inside(this.forward.x, this.forward.y, 12, 17, mx, my)) g.widgetTooltip(g.split(this.book.tr('gui.recipebook.next_page'), 170), mx, my, this.forward.x, this.forward.y, 12, 17);
    else if (this.back.visible && inside(this.back.x, this.back.y, 12, 17, mx, my)) g.widgetTooltip(g.split(this.book.tr('gui.recipebook.previous_page'), 170), mx, my, this.back.x, this.back.y, 12, 17);
  }
  setInvisible() { this.overlay.visible = false; }
  mouseClicked(mx: number, my: number, button: number, xo: number, yo: number): boolean {
    this.lastClickedRecipe = null; this.lastClickedCollection = null;
    if (this.overlay.visible) {
      if (this.overlay.mouseClicked(mx, my, button)) { this.lastClickedRecipe = this.overlay.lastClicked; this.lastClickedCollection = this.overlay.collection; }
      else this.overlay.visible = false;
      return true;
    }
    if (button === LEFT && this.forward.visible && inside(this.forward.x, this.forward.y, 12, 17, mx, my)) { uiSound.click(); this.updateArrows(); this.currentPage++; this.updateButtonsForPage(); return true; }
    if (button === LEFT && this.back.visible && inside(this.back.x, this.back.y, 12, 17, mx, my)) { uiSound.click(); this.updateArrows(); this.currentPage--; this.updateButtonsForPage(); return true; }
    for (const b of this.buttons) {
      if (!b.over(mx, my)) continue;
      // (26.4 RecipeButton.mouseClicked: a right click opens the overlay, with the click, where the button has more recipes,
      // centred on the page (RecipeBookComponent.tryOpenOverlay); otherwise only a left click does anything, placing the recipe)
      if (button === RIGHT && !this.overlay.visible && !b.onlyOption) { uiSound.click(); this.overlay.init(b.collection!, this.filtering, b.x, b.y, xo + 11 + Math.trunc(125 / 2), yo + 31 + Math.trunc(126 / 2), 25); return true; }
      if (button !== LEFT) return false;
      uiSound.click(); this.lastClickedRecipe = b.currentRecipe(); this.lastClickedCollection = b.collection;
      return true;
    }
    return false;
  }
}

/** RecipeBookComponent */
export class RecipeBookComponent {
  private xOffset = 0; private width = 0; private height = 0; private time = 0; private lastNow = -1;
  private lastPlacedRecipe: number | null = null;
  readonly ghost: GhostSlots;
  private tabs: TabButton[] = []; private selectedTab: TabButton | null = null;
  private search: TextField | null = null; private lastSearch = '';
  private page: Page;
  private lastRecipe: number | null = null; private lastRecipeCollection: RecipeCollection | null = null;
  private stacked: StackedContents;
  /** Inventory.getTimesChanged: here what the inventory and the grid hold, compared tick by tick */
  private seen = '';
  private ignoreTextInput = false; private visible = false; private widthTooNarrow = false;
  /** the search index (SessionSearchTrees.updateRecipes), built when first searched, again after the book changes */
  private index: { version: number; names: Map<RecipeCollection, string[]>; ids: Map<RecipeCollection, string[]> } | null = null;
  constructor(readonly game: Game, private menu: BookMenu, readonly tooltip: (st: ItemStack) => string[]) {
    this.ghost = new GhostSlots(game, () => this.slotIndex());
    this.page = new Page(this, menu.type !== 'crafting');
    this.stacked = game.recipeBook.stacked();
  }
  tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  /** SlotSelectTime: a new item every thirty ticks */
  slotIndex() { return Math.floor(this.time / 30); }
  private get book() { return this.game.recipeBook; }
  private get type() { return this.menu.type; }
  init(width: number, height: number, widthTooNarrow: boolean) {
    this.width = width; this.height = height; this.widthTooNarrow = widthTooNarrow;
    this.seen = this.signature();
    this.visible = this.book.isOpen(this.type);
    if (this.visible) this.initVisuals();
  }
  private initVisuals() {
    const filtering = this.isFiltering();
    this.xOffset = this.widthTooNarrow ? 0 : 86;
    const xo = this.xo, yo = this.yo;
    this.fillStacked();
    const old = this.search ? this.search.value : '';
    const box = new TextField(xo + 25, yo + 13, 81, 9 + 5);
    box.maxLength = 50; box.textColor = 0xffffff; box.setValue(old); box.hint = '§7§o' + this.tr('gui.recipebook.search_hint');
    this.search = box;
    this.page.init(xo, yo);
    this.tabs = TABS[this.type].map((t) => new TabButton(t));
    const sel = this.selectedTab ? this.tabs.find((t) => t.category === this.selectedTab!.category) ?? null : null;
    this.selectedTab = sel ?? this.tabs[0];
    this.selectedTab.selected = true;
    this.selectMatchingRecipes();
    this.updateTabs(filtering);
    this.updateCollections(false, filtering);
  }
  private get xo() { return Math.trunc((this.width - 147) / 2) - this.xOffset; }
  private get yo() { return Math.trunc((this.height - 166) / 2); }
  /** updateScreenPosition: where the menu goes beside an open book */
  updateScreenPosition(width: number, imageWidth: number): number { return this.visible && !this.widthTooNarrow ? 177 + Math.trunc((width - imageWidth - 200) / 2) : Math.trunc((width - imageWidth) / 2); }
  toggleVisibility() { this.setVisible(!this.visible); }
  isVisible() { return this.visible; }
  private setVisible(v: boolean) {
    if (v) this.initVisuals();
    this.visible = v;
    this.book.setOpen(this.type, v);
    if (!v) this.page.setInvisible();
    this.book.sendSettings(this.type);
  }
  slotClicked(slot: Slot | null) {
    if (slot && this.menu.isCraftingSlot(slot)) { this.lastPlacedRecipe = null; this.ghost.clear(); if (this.visible) this.updateStackedContents(); }
  }
  private selectMatchingRecipes() {
    const sel = (d: RecipeDisplay) => this.menu.canDisplay(d);
    for (const t of TABS[this.type]) for (const c of this.book.collection(t.category)) c.selectRecipes(this.stacked, sel);
  }
  private fillStacked() { this.stacked.clear(); this.book.fillInventory(this.stacked); this.menu.fillCraftSlots(this.stacked); }
  private updateCollections(resetPage: boolean, filtering: boolean) {
    if (!this.selectedTab || !this.search) return;
    let list = this.book.collection(this.selectedTab.category).filter((c) => c.hasAnySelected());
    const text = this.search.value;
    if (text) { const found = this.searchFor(text.toLowerCase()); list = list.filter((c) => found.has(c)); }
    if (filtering) list = list.filter((c) => c.hasCraftable());
    this.page.updateCollections(list, resetPage, filtering);
  }
  /** FullTextSearchTree: the collections whose results say the text in their tooltips; with a colon, by id */
  private searchFor(text: string): Set<RecipeCollection> {
    if (!this.index || this.index.version !== this.book.version) {
      const names = new Map<RecipeCollection, string[]>(), ids = new Map<RecipeCollection, string[]>();
      const strip = (s: string) => s.replace(/§#[0-9a-fA-F]{6}|§./g, '').trim().toLowerCase();
      for (const c of this.book.all) {
        const items = c.entries.flatMap((e) => this.book.resultItems(e));
        names.set(c, items.flatMap((s) => this.tooltip(s).map(strip)).filter((s) => s));
        ids.set(c, items.map((s) => s.id));
      }
      this.index = { version: this.book.version, names, ids };
    }
    const { names, ids } = this.index, out = new Set<RecipeCollection>(), colon = text.indexOf(':');
    for (const c of this.book.all) {
      const n = names.get(c) ?? [];
      if (colon < 0) { if (n.some((s) => s.includes(text))) out.add(c); continue; }
      const ns = text.slice(0, colon).trim(), path = text.slice(colon + 1).trim();
      if ('minecraft'.includes(ns) && ((ids.get(c) ?? []).some((s) => s.includes(path)) || n.some((s) => s.includes(path)))) out.add(c);
    }
    return out;
  }
  private updateTabs(filtering: boolean) {
    const x = Math.trunc((this.width - 147) / 2) - this.xOffset - 30, y = Math.trunc((this.height - 166) / 2) + 3;
    let i = 0;
    for (const t of this.tabs) {
      if (t.category.startsWith('search_')) { t.visible = true; t.x = x; t.y = y + 27 * i++; }
      else if (t.updateVisibility(this)) { t.x = x; t.y = y + 27 * i++; t.startAnimation(this, filtering); }
    }
  }
  /** what the inventory and the grid hold (the book looks again when it changes) */
  private signature(): string {
    const s = this.game.recipeBook.stacked(); this.book.fillInventory(s); this.menu.fillCraftSlots(s);
    return JSON.stringify([...s.amounts]);
  }
  tick() {
    const should = this.book.isOpen(this.type);
    if (this.visible !== should) this.setVisible(should);
    if (this.visible) { const sig = this.signature(); if (sig !== this.seen) { this.seen = sig; this.updateStackedContents(); } }
  }
  private updateStackedContents() { this.fillStacked(); this.selectMatchingRecipes(); this.updateCollections(false, this.isFiltering()); }
  private isFiltering() { return this.book.isFiltering(this.type); }
  render(g: Gfx, mx: number, my: number, now: number) {
    const dt = this.lastNow < 0 ? 0 : Math.max(0, (now - this.lastNow) / 50); this.lastNow = now;
    if (!this.visible || !this.search) return;
    if (!this.game.ui.ctrl) this.time += dt;
    const xo = this.xo, yo = this.yo, im = g.a.files['recipe_book'];
    if (im) g.image(im, xo, yo, 147, 166, 1, 1, 147, 166);
    this.search.render(g, mx, my, now);
    for (const t of this.tabs) t.render(g, this.game, mx, my, dt);
    // the filter button (a CycleButton drawn as its sprite)
    const furnace = this.type !== 'crafting', filtering = this.isFiltering(), over = inside(xo + 110, yo + 12, 26, 16, mx, my);
    g.sprite('recipe_book/' + (furnace ? 'furnace_filter_' : 'filter_') + (filtering ? 'enabled' : 'disabled') + (over ? '_highlighted' : ''), xo + 110, yo + 12, 26, 16);
    if (over) g.requestCursor('pointer');
    this.page.render(g, xo, yo, mx, my, dt);
  }
  /** the tooltips: the recipe or arrow under the pointer, the filter button, a ghost item */
  renderTooltip(g: Gfx, mx: number, my: number, hovered: Slot | null) {
    if (!this.visible) return;
    this.page.tooltip(g, mx, my);
    const xo = this.xo, yo = this.yo;
    // (26.4: while the overlay is open the rest of the book is drawn without the pointer: no tooltips of its widgets)
    if (!this.page.overlay.visible) {
      if (inside(xo + 110, yo + 12, 26, 16, mx, my)) g.widgetTooltip(g.split(this.tr(this.isFiltering() ? FILTER_NAME[this.type] : 'gui.recipebook.toggleRecipes.all'), 170), mx, my, xo + 110, yo + 12, 26, 16);
      // (ItemTabButton: each tab has its name for a tooltip, the search tab "All Recipes")
      for (const t of this.tabs) if (t.over(mx, my)) { g.widgetTooltip(g.split(this.tr(t.category.startsWith('search_') ? 'gui.recipebook.tab.all' : 'recipe_book_category.minecraft.' + t.category), 170), mx, my, t.x, t.y, 35, 27); break; }
    }
    const st = this.ghost.tooltipItem(hovered);
    // (GhostSlots.getTooltip, 26.4: Tooltip.createForItem)
    if (st) g.itemTooltip(this.tooltip(st), mx, my, null, tooltipStyle(st), !st.noSplit);
  }
  renderGhost(g: Gfx, left: number, top: number, bigResult: boolean) { this.ghost.render(g, left, top, bigResult); }
  mouseClicked(mx: number, my: number, button: number, shift: boolean): boolean {
    if (!this.visible || this.game.survival.spectator || !this.search) return false;
    const xo = this.xo, yo = this.yo;
    if (this.page.mouseClicked(mx, my, button, xo, yo)) {
      const recipe = this.page.lastClickedRecipe, collection = this.page.lastClickedCollection;
      if (recipe !== null && collection) this.tryPlaceRecipe(collection, recipe, shift);
      return true;
    }
    // the search box (or the magnifier before it) takes the focus
    const box = this.search;
    if (inside(xo + 8, box.y, box.x - xo, box.h, mx, my) || box.mouseDown(mx, my, button, false, shift)) { box.setFocused(true); return true; }
    box.setFocused(false);
    if (button === LEFT && inside(xo + 110, yo + 12, 26, 16, mx, my)) {
      uiSound.click();
      // toggleFiltering, sendUpdateSettings and updateCollections
      const v = !this.isFiltering(); this.book.setFiltering(this.type, v); this.book.sendSettings(this.type);
      this.updateCollections(false, v);
      return true;
    }
    if (button === LEFT) for (const t of this.tabs) if (t.over(mx, my)) {
      uiSound.click();
      // onTabButtonPress
      if (this.selectedTab !== t) { if (this.selectedTab) this.selectedTab.selected = false; t.selected = true; this.selectedTab = t; this.updateCollections(true, this.isFiltering()); }
      return true;
    }
    return false;
  }
  mouseDragged(mx: number, my: number) { if (this.search?.focused) this.search.mouseDrag(mx); }
  mouseReleased() { this.search?.mouseUp(); }
  /** tryPlaceRecipe: the server puts the recipe into the grid, or shows it as a ghost when the items are not there */
  // (26.4: the recipe placed is the one the repeat key places again; a book that covers the menu closes)
  private tryPlaceRecipe(collection: RecipeCollection, recipe: number, useMax: boolean) {
    if (!collection.isCraftable(recipe) && recipe === this.lastPlacedRecipe) return;
    this.lastPlacedRecipe = recipe; this.lastRecipeCollection = collection; this.lastRecipe = recipe;
    this.ghost.clear();
    // (on a server: MultiPlayerGameMode.handlePlaceRecipe asks it, and a ghost comes back when the items are not there)
    const rb = this.book.remote, id = this.menu.remoteId();
    if (rb) { if (id !== undefined) rb.place(id, recipe, useMax); }
    else { const d = this.book.displays[recipe], ghost = this.book.place(d, this.menu.access(), useMax); if (ghost) this.fillGhostRecipe(ghost); }
    if (!this.isOffsetNextToMainGui()) this.setVisible(false);
  }
  /** repeatLastRecipe: the repeat key places the recipe placed last again (with shift, as many as there are) */
  repeatLastRecipe(useMax: boolean): boolean {
    if (!this.lastRecipeCollection || this.lastRecipe === null) return false;
    uiSound.click(); this.tryPlaceRecipe(this.lastRecipeCollection, this.lastRecipe, useMax);
    return true;
  }
  fillGhostRecipe(d: RecipeDisplay) { this.ghost.clear(); this.menu.fillGhost(this.ghost, d); }
  /** hasClickedOutside: a click on the book is not outside the menu */
  hasClickedOutside(mx: number, my: number, left: number, top: number, w: number, h: number): boolean {
    if (!this.visible) return true;
    const outside = mx < left || my < top || mx >= left + w || my >= top + h, onBook = left - 147 < mx && mx < left && top < my && my < top + h;
    return outside && !onBook && !(this.selectedTab?.over(mx, my) ?? false);
  }
  keyPressed(e: KeyboardEvent): boolean {
    this.ignoreTextInput = false;
    if (!this.visible || this.game.survival.spectator || !this.search) return false;
    const box = this.search, key = keyName(e.code);
    if (e.code === 'Escape' && !this.isOffsetNextToMainGui()) { this.setVisible(false); return true; }
    if (box.keyDown(e)) { this.checkSearchStringUpdate(); return true; }
    if (box.focused && e.code !== 'Escape') return true;
    if (this.game.options.keys.chat.matches(key) && !box.focused) { this.ignoreTextInput = true; box.setFocused(true); return true; }
    return false;
  }
  keyReleased() { this.ignoreTextInput = false; }
  charTyped(ch: string): boolean {
    if (this.ignoreTextInput || !this.visible || this.game.survival.spectator || !this.search) return false;
    if (this.search.charTyped(ch)) { this.checkSearchStringUpdate(); return true; }
    return false;
  }
  paste(text: string): boolean { if (!this.visible || !this.search?.paste(text)) return false; this.checkSearchStringUpdate(); return true; }
  copy(): string | null { return this.visible ? this.search?.copy() ?? null : null; }
  cut(): string | null { if (!this.visible || !this.search) return null; const s = this.search.cut(); if (s !== null) this.checkSearchStringUpdate(); return s; }
  capturesInput(): boolean { return !!this.search && this.visible && this.search.focused; }
  private checkSearchStringUpdate() {
    const text = (this.search?.value ?? '').toLowerCase();
    if (text !== this.lastSearch) { this.updateCollections(false, this.isFiltering()); this.lastSearch = text; }
  }
  private isOffsetNextToMainGui() { return this.xOffset === 86; }
  /** recipesUpdated: the known recipes changed */
  recipesUpdated() {
    this.selectMatchingRecipes();
    this.updateTabs(this.isFiltering());
    if (this.visible) this.updateCollections(false, this.isFiltering());
  }
}

/** RecipeToast: "New Recipe(s) Unlocked!" with each new recipe's station and result in turn, five seconds after the last */
export class RecipeToast implements Toast {
  private entries: { station: ItemStack; result: ItemStack }[] = [];
  private lastChanged = 0; private changed = false; private visibility: Visibility = 'hide'; private shown = 0;
  token = 'recipe';
  constructor(private game: Game) {}
  /** addOrUpdate: the toast on screen takes the new recipe, else a new toast comes */
  static addOrUpdate(game: Game, d: RecipeDisplay) {
    let t = game.toasts.get(RecipeToast, 'recipe');
    if (!t) { t = new RecipeToast(game); game.toasts.add(t); }
    const result = game.recipeBook.resultItems(d)[0];
    if (result) { t.entries.push({ station: { id: d.station, count: 1 }, result }); t.changed = true; }
  }
  wanted() { return this.visibility; }
  update(m: ToastManager, visibleFor: number) {
    if (this.changed) { this.lastChanged = visibleFor; this.changed = false; }
    this.visibility = !this.entries.length ? 'hide' : visibleFor - this.lastChanged >= 5000 * m.displayTime ? 'hide' : 'show';
    if (this.entries.length) this.shown = Math.trunc(visibleFor / Math.max(1, (5000 * m.displayTime) / this.entries.length)) % this.entries.length;
  }
  width() { return 160; } height() { return 32; }
  render(g: Gfx) {
    const a = this.game.uiAssets;
    g.sprite('toast/recipe', 0, 0, 160, 32);
    g.text(a.tr('recipe.toast.title'), 30, 7, 0x500050, false);
    g.text(a.tr('recipe.toast.description'), 30, 18, 0x000000, false);
    const e = this.entries[this.shown]; if (!e) return;
    // the station small in the corner, the result in front
    const c = g.ctx; c.save(); c.scale(0.6, 0.6); fakeItem(this.game, g, e.station, 3, 3); c.restore();
    fakeItem(this.game, g, e.result, 8, 8);
  }
}
