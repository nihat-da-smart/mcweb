// The creative inventory (CreativeModeInventoryScreen with its ItemPickerMenu): the item tabs, the search, the saved
// hotbars and the survival inventory with its bin.
import type { Gfx } from './gfx';
import { TextField, LEFT } from './ui';
import { ContainerScreen, entityInBox } from './containers';
import type { Game, ItemStack } from '../engine/game';
import { Menu, Slot, InventoryMenu, type ClickType, type MenuHost, type StackList } from '../game/menu';
import { keyName, numericValue } from '../engine/keys';
import { POTIONS } from '../game/effects';
import { FLOWER_STEW, setStewEffects } from '../game/stew';

/** what the picker lists: a stack, for the note in an empty saved hotbar with a name of its own and locked in place */
interface Entry extends ItemStack { name?: string; locked?: boolean; }
/** CustomCreativeSlot: a locked stack (CREATIVE_SLOT_LOCK) cannot be taken */
class CreativeSlot extends Slot {
  mayPickup(): boolean { const s = this.get() as Entry | null; return !s || !s.locked; }
}
/** SlotWrapper: a slot of the inventory menu shown at another place */
class SlotWrapper extends Slot {
  constructor(public target: Slot, index: number, x: number, y: number) { super(target.list, target.slot, x, y); this.index = index; this.icon = target.icon; }
  get(): ItemStack | null { return this.target.get(); }
  set(s: ItemStack | null) { this.target.set(s); }
  mayPlace(s: ItemStack): boolean { return this.target.mayPlace(s); }
  mayPickup(): boolean { return this.target.mayPickup(); }
  maxStack(s: ItemStack, items: Parameters<Slot['maxStack']>[1]): number { return this.target.maxStack(s, items); }
  onTake(t: ItemStack) { this.target.onTake(t); }
}
/** ItemPickerMenu: 45 slots that show a window of the item list, then the hotbar */
class ItemPickerMenu extends Menu {
  items: (Entry | null)[] = [];
  /** CreativeModeInventoryScreen.CONTAINER */
  container: StackList = { items: new Array(45).fill(null) };
  constructor(host: MenuHost, inventoryMenu: Menu) {
    super(host);
    // getCarried / setCarried: the cursor stack is the inventory menu's
    this.cursor = inventoryMenu.cursor;
    for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) this.add(new CreativeSlot(this.container, y * 9 + x, 9 + x * 18, 18 + y * 18));
    for (let x = 0; x < 9; x++) this.add(new Slot(host.inventory, x, 9 + x * 18, 112));
    this.scrollTo(0);
  }
  private rowCount(): number { return Math.ceil(this.items.length / 9) - 5; }
  rowIndexForScroll(scroll: number): number { return Math.max(Math.trunc(Math.fround(scroll * this.rowCount()) + 0.5), 0) || 0; }
  scrollForRowIndex(row: number): number { const n = this.rowCount(); return n > 0 ? Math.min(Math.max(Math.fround(row / n), 0), 1) : 0; }
  subtractInputFromScroll(scroll: number, input: number): number { return Math.min(Math.max(Math.fround(scroll - Math.fround(input / this.rowCount())), 0), 1); }
  scrollTo(scroll: number) {
    const row = this.rowIndexForScroll(scroll);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) { const i = x + (y + row) * 9; this.container.items[x + y * 9] = i >= 0 && i < this.items.length ? this.items[i] : null; }
  }
  canScroll(): boolean { return this.items.length > 45; }
  /** a shift click on a hotbar slot empties it */
  quickMove(index: number): ItemStack | null {
    if (index >= this.slots.length - 9 && index < this.slots.length) { const slot = this.slots[index]; if (slot && slot.get()) slot.set(null); }
    return null;
  }
  canPickAll(slot: Slot): boolean { return slot.list !== this.container; }
  canDragTo(slot: Slot): boolean { return slot.list !== this.container; }
  /** the cursor stack stays with the player when the screen closes (only the server would put it back) */
  removed() {}
}

type TabType = 'category' | 'inventory' | 'hotbar' | 'search';
interface Tab { id: string; title: string; top: boolean; column: number; right: boolean; icon: string; type: TabType; items: string[]; set: Set<string>; }
/** CreativeModeTabs.bootstrap, in the order of the registry */
const DEFS: [string, string, boolean, number, boolean, string, TabType][] = [
  ['building_blocks', 'itemGroup.buildingBlocks', true, 0, false, 'bricks', 'category'],
  ['colored_blocks', 'itemGroup.coloredBlocks', true, 1, false, 'cyan_wool', 'category'],
  ['natural_blocks', 'itemGroup.natural', true, 2, false, 'grass_block', 'category'],
  ['functional_blocks', 'itemGroup.functional', true, 3, false, 'oak_sign', 'category'],
  ['redstone_blocks', 'itemGroup.redstone', true, 4, false, 'redstone', 'category'],
  ['hotbar', 'itemGroup.hotbar', true, 5, true, 'bookshelf', 'hotbar'],
  ['search', 'itemGroup.search', true, 6, true, 'compass', 'search'],
  ['tools_and_utilities', 'itemGroup.tools', false, 0, false, 'diamond_pickaxe', 'category'],
  ['combat', 'itemGroup.combat', false, 1, false, 'netherite_sword', 'category'],
  ['food_and_drinks', 'itemGroup.foodAndDrink', false, 2, false, 'golden_apple', 'category'],
  ['ingredients', 'itemGroup.ingredients', false, 3, false, 'iron_ingot', 'category'],
  ['spawn_eggs', 'itemGroup.spawnEggs', false, 4, false, 'creeper_spawn_egg', 'category'],
  ['op_blocks', 'itemGroup.op', false, 5, true, 'command_block', 'category'],
  ['inventory', 'itemGroup.inventory', false, 6, true, 'chest', 'inventory'],
];
/** the Operator Utilities tab, shown to those who may use them when the option is on */
const OP_ITEMS = ['command_block', 'chain_command_block', 'repeating_command_block', 'command_block_minecart', 'jigsaw', 'structure_block', 'structure_void', 'barrier', 'debug_stick', 'test_instance_block', 'test_block', 'light'];

export class CreativeScreen extends ContainerScreen {
  /** CreativeModeInventoryScreen.selectedTab: the tab stays selected between openings */
  private static selected = 'building_blocks';
  private all: Tab[] = []; private shown: Tab[] = []; private tab!: Tab; private picker: ItemPickerMenu; private inventoryMenu: InventoryMenu;
  private scrollOffs = 0; private scrolling = false; private search!: TextField; private originalSlots: Slot[] | null = null; private destroySlot: Slot | null = null;
  private ignoreTextInput = false; private clickedOutside = false; private visibleTags: string[] = []; private opened = false;
  constructor(game: Game) {
    const inventoryMenu = new InventoryMenu(game.survival.host, game.survival.recipes);
    inventoryMenu.cursor = game.cursor;
    super(game, new ItemPickerMenu(game.survival.host, inventoryMenu));
    this.picker = this.menu as ItemPickerMenu; this.inventoryMenu = inventoryMenu;
    this.imageWidth = 195; this.imageHeight = 136;
    // tryRebuildTabContents
    const a = game.assets, have = (id: string) => !!a.items?.[id], op = game.options.operatorItemsTab && game.cheats;
    for (const [id, key, top, column, right, icon, type] of DEFS) {
      const src = id === 'op_blocks' ? (op ? OP_ITEMS : []) : (a.tabs ?? []).find((t) => t.id === id)?.items ?? [];
      let items = type === 'category' ? src.filter((i, k) => have(i) && src.indexOf(i) === k) : [];
      // CreativeModeTabs.generateFireworksAllDurations and generatePotionEffectTypes: a rocket of each craftable flight, and the
      // potion items once for every potion there is
      const expand = (id: string, list: string[]) => { const k = items.indexOf(id); if (k >= 0) items = [...items.slice(0, k), ...list, ...items.slice(k + 1)]; };
      expand('firework_rocket', [1, 2, 3].map((n) => `firework_rocket#flight=${n}`));
      for (const id of ['potion', 'splash_potion', 'lingering_potion', 'tipped_arrow']) expand(id, Object.keys(POTIONS).map((p) => `${id}#potion=${p}`));
      // the operator utilities: a test block of each mode (TestBlock.setModeOnStack), a light block of each level from 15 down
      // (LightBlock.setLightOnStack)
      expand('test_block', ['start', 'log', 'fail', 'accept'].map((m) => `test_block#mode=${m}`));
      expand('light', Array.from({ length: 16 }, (_, i) => `light#level=${15 - i}`));
      // CreativeModeTabs.generatePresetPaintings: after the painting a painting of every placeable picture, smallest first (then
      // the narrower first); the operator utilities end with the pictures that are not placeable
      const pictures = game.survival.gameData.paintings ?? {}, placeable = new Set(game.survival.gameData.paintingTags?.placeable ?? []);
      const presets = (keep: (v: string) => boolean) => Object.keys(pictures).filter(keep).sort((p, q) => { const a = pictures[p], b = pictures[q]; return a.w * a.h - b.w * b.h || a.w - b.w || (p < q ? -1 : p > q ? 1 : 0); }).map((v) => `painting#variant=${v}`);
      if (id === 'functional_blocks') expand('painting', ['painting', ...presets((v) => placeable.has(v))]);
      if (id === 'op_blocks' && items.length) items = [...items, ...presets((v) => !placeable.has(v))];
      // CreativeModeTabs.generateInstrumentTypes: a goat horn of every instrument of the goat_horns tag
      expand('goat_horn', (game.survival.gameData.instrumentTags?.goat_horns ?? []).map((i) => `goat_horn#instrument=${i}`));
      // CreativeModeTabs.generateSuspiciousStews: a stew of each different effect of the flowers
      expand('suspicious_stew', [...new Set(Object.values(FLOWER_STEW).map((e) => `suspicious_stew#stew=${e.id}:${e.duration}`))]);
      // CreativeModeTabs.generateEnchantmentBookTypesOnlyMaxLevel: a book at the highest level of every enchantment
      const bi = items.indexOf('enchanted_book');
      if (bi >= 0) {
        const E = game.survival.ench, order = E.tags['tooltip_order'] ?? [], ids = [...order.filter((e) => E.defs[e]), ...Object.keys(E.defs).filter((e) => !order.includes(e))];
        items = [...items.slice(0, bi), ...ids.map((e) => `enchanted_book#${e}=${E.maxLevel(e)}`), ...items.slice(bi + 1)];
      }
      this.all.push({ id, title: game.uiAssets.tr(key), top, column, right, icon, type, items, set: new Set(items) });
    }
    // the search tab lists what the other tabs hold, every item once
    const search = this.all.find((t) => t.type === 'search')!, seen = search.set;
    for (const t of this.all) if (t.type !== 'search') for (const i of t.items) if (!seen.has(i)) { seen.add(i); search.items.push(i); }
    // CreativeModeTabs.tabs: a category without items is not shown
    this.shown = this.all.filter((t) => t.type !== 'category' || t.items.length > 0);
    this.tab = this.defaultTab;
  }
  private get defaultTab(): Tab { return this.shown.find((t) => t.id === 'building_blocks') ?? this.shown[0]; }
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  /** a tab entry as a stack: "enchanted_book#sharpness=5" is a book that stores that enchantment */
  private entry(key: string): Entry {
    const [id, rest] = key.split('#');
    if (!rest) return { id, count: 1 };
    const [e, l] = rest.split('='), st: Entry = { id, count: 1 };
    if (e === 'potion') st.potion = l;
    // (BlockItemStateProperties: the properties of the block it places)
    else if (e === 'mode' || e === 'level') st.blockState = { [e]: l };
    else if (e === 'instrument') { if (l !== this.game.itemData.get(id, 'instrument')) st.instrument = l; }
    else if (e === 'variant') st.variant = l;
    else if (e === 'stew') { const [eid, dur] = l.split(':'); setStewEffects(st, [{ id: eid, duration: +dur }]); }
    // (a flight equal to the item's own default is not kept on the stack)
    else if (e === 'flight') { if (+l !== (this.game.itemData.get(id, 'fireworks')?.flight_duration ?? 0)) st.fireworks = { flight: +l, explosions: [] }; }
    else if (id === 'enchanted_book') st.stored = { [e]: +l }; else st.ench = { [e]: +l };
    return st;
  }
  /** what the search finds an entry by besides its item name: the enchantment it stores */
  private entryName(key: string): string {
    const rest = key.split('#')[1]; if (!rest) return '';
    if (rest.startsWith('potion=') || rest.startsWith('flight=')) return this.game.stackName(this.entry(key));
    if (rest.startsWith('instrument=')) return this.game.uiAssets.tr(this.game.survival.gameData.instruments?.[rest.slice(11)]?.key ?? '');
    if (rest.startsWith('mode=') || rest.startsWith('level=')) return '';
    // (a suspicious stew by the effect it gives: its tooltip in these slots says it)
    if (rest.startsWith('stew=')) return this.game.uiAssets.tr('effect.minecraft.' + rest.slice(5).split(':')[0]);
    // (a painting is found by its title and painter as well: they are in its tooltip)
    if (rest.startsWith('variant=')) { const v = this.game.survival.gameData.paintings?.[rest.slice(8)]; return v ? [v.title, v.author].filter(Boolean).map((k) => this.game.uiAssets.tr(k)).join(' ') : ''; }
    const E = this.game.survival.ench; return this.game.uiAssets.tr(E.name(rest.split('=')[0]));
  }
  private isCreativeSlot(slot: Slot | null): slot is Slot { return !!slot && slot.list === this.picker.container; }

  init() {
    // Screen.resize: the search text and the scroll position survive a new layout
    const row = this.picker.rowIndexForScroll(this.scrollOffs), text = this.opened ? this.search.value : '';
    this.search = this.add(new TextField(this.left + 82, this.top + 6, 80, 9));
    this.search.maxLength = 50; this.search.bordered = false; this.search.visible = false; this.search.textColor = 0xffffff;
    const tab = this.shown.find((t) => t.id === CreativeScreen.selected) ?? this.defaultTab;
    this.tab = this.defaultTab; this.selectTab(tab);
    if (this.opened) {
      this.search.setValue(text);
      if (text) this.refreshSearchResults();
      this.scrollOffs = this.picker.scrollForRowIndex(row); this.picker.scrollTo(this.scrollOffs);
    }
    this.opened = true;
  }
  /** containerTick: a player who lost creative mode gets the survival inventory */
  tick() {
    super.tick();
    if (this.ui.screen === this && !this.game.survival.creative) this.game.openInventory();
  }

  // ---------------- clicks
  protected slotClicked(slot: Slot | null, slotId: number, button: number, type: ClickType) {
    const sv = this.game.survival, it = sv.items, menu = this.picker, inv = sv.inv;
    if (this.isCreativeSlot(slot)) { this.search.moveCursorToEnd(false); this.search.setHighlightPos(0); }
    const quick = type === 'quick_move';
    if (slotId === -999 && type === 'pickup') type = 'throw';
    this.onMouseClickAction(slot, type);
    if (slot === null && this.tab.type !== 'inventory' && type !== 'quick_craft') {
      // a click outside the window throws what the cursor holds: all of it, or one item with the right button
      const c = menu.carried;
      if (c && this.clickedOutside) {
        if (button === 0) { sv.throwItem(c, false, true); menu.carried = null; }
        if (button === 1) { const one = it.copy(c, 1); if (--c.count <= 0) menu.carried = null; sv.throwItem(one, false, true); }
      }
      return;
    }
    if (slot && !slot.mayPickup()) return;
    if (slot && slot === this.destroySlot && quick) {
      // a shift click on the bin empties the whole inventory
      for (const s of this.inventoryMenu.slots) s.set(null);
    } else if (this.tab.type === 'inventory') {
      if (slot && slot === this.destroySlot) menu.carried = null;
      else if (type === 'throw' && slot && slot.get()) {
        const s = slot.get()!, n = Math.min(button === 0 ? 1 : it.maxStack(s.id), s.count), drop = it.copy(s, n);
        s.count -= n; slot.set(s.count > 0 ? s : null); sv.throwItem(drop, false, true);
      } else if (type === 'throw' && slotId === -999 && menu.carried) { sv.throwItem(menu.carried, false, true); menu.carried = null; }
      else this.inventoryMenu.click(slot ? (slot as SlotWrapper).target.index : slotId, button, type);
    } else if (type !== 'quick_craft' && this.isCreativeSlot(slot)) {
      const carried = menu.carried, clicked = slot.get();
      if (type === 'swap') { if (clicked) inv.items[button] = it.copy(clicked, it.maxStack(clicked.id)); return; }
      if (type === 'clone') { if (!menu.carried && clicked) menu.carried = it.copy(clicked, it.maxStack(clicked.id)); return; }
      if (type === 'throw') { if (clicked) sv.throwItem(it.copy(clicked, button === 0 ? 1 : it.maxStack(clicked.id)), false, true); return; }
      if (carried && clicked && it.same(carried, clicked)) {
        if (button === 0) { if (quick) carried.count = it.maxStack(carried.id); else if (carried.count < it.maxStack(carried.id)) carried.count++; }
        else if (--carried.count <= 0) menu.carried = null;
      } else if (clicked && !carried) menu.carried = it.copy(clicked, quick ? it.maxStack(clicked.id) : clicked.count);
      else if (button === 0) menu.carried = null;
      else if (carried && --carried.count <= 0) menu.carried = null;
    } else {
      const old = slot ? slot.get() : null;
      menu.click(slot ? slot.index : slotId, button, type);
      // the drop key over a hotbar slot while the cursor holds something takes from that slot
      if (slot && slot.list === inv && slot.slot < 9 && type === 'throw' && old && menu.carried) {
        const n = button === 0 ? 1 : old.count, drop = it.copy(old, n);
        old.count -= n; if (old.count <= 0) slot.set(null);
        sv.throwItem(drop, false, true);
      }
    }
  }
  /** a click beside the window counts as outside unless it is on the selected tab (compared the way the game does) */
  protected hasClickedOutside(mx: number, my: number): boolean {
    this.clickedOutside = super.hasClickedOutside(mx, my) && !this.tabClicked(this.tab, mx, my);
    return this.clickedOutside;
  }
  private tabX(t: Tab): number { return t.right ? this.imageWidth - 27 * (7 - t.column) + 1 : 27 * t.column; }
  private tabY(t: Tab): number { return t.top ? -32 : this.imageHeight; }
  private tabClicked(t: Tab, xm: number, ym: number): boolean { const x = this.tabX(t), y = this.tabY(t); return xm >= x && xm <= x + 26 && ym >= y && ym <= y + 32; }
  private insideScrollbar(mx: number, my: number): boolean { const x = this.left + 175, y = this.top + 18; return mx >= x && my >= y && mx < x + 14 && my < y + 112 && this.tab.type !== 'inventory'; }
  private canScroll(): boolean { return this.tab.type !== 'inventory' && this.picker.canScroll(); }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (button === LEFT) {
      const xm = mx - this.left, ym = my - this.top;
      // a tab is chosen when the button comes up over it
      for (const t of this.shown) if (this.tabClicked(t, xm, ym)) return true;
      if (this.tab.type !== 'inventory' && this.insideScrollbar(mx, my)) { this.scrolling = this.canScroll(); return true; }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  mouseUp(mx: number, my: number, button = 0): boolean {
    if (button === LEFT) {
      const xm = mx - this.left, ym = my - this.top;
      this.scrolling = false;
      for (const t of this.shown) if (this.tabClicked(t, xm, ym)) { this.selectTab(t); return true; }
    }
    return super.mouseUp(mx, my, button);
  }
  mouseMove(mx: number, my: number) {
    if (!this.scrolling) { super.mouseMove(mx, my); return; }
    const y0 = this.top + 18;
    this.scrollOffs = Math.min(Math.max(Math.fround((my - y0 - 7.5) / (112 - 15)), 0), 1);
    this.picker.scrollTo(this.scrollOffs);
  }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    if (super.mouseScrolled(mx, my, sx, sy)) return true;
    if (!this.canScroll()) return false;
    this.scrollOffs = this.picker.subtractInputFromScroll(this.scrollOffs, sy);
    this.picker.scrollTo(this.scrollOffs);
    return true;
  }

  // ---------------- tabs
  private selectTab(tab: Tab) {
    const old = this.tab, g = this.game, menu = this.picker, it = g.survival.items;
    this.tab = tab; CreativeScreen.selected = tab.id;
    this.quickSlots = []; menu.items = [];
    if (tab.type === 'hotbar') {
      const keys = g.options.keys;
      g.savedHotbars().forEach((row, h) => {
        // an empty hotbar shows a note on how to save one
        if (row.every((s) => !s)) for (let i = 0; i < 9; i++) menu.items.push(i === h ? { id: 'paper', count: 1, locked: true, name: this.tr('inventory.hotbarInfo', g.keyLabel(keys.saveHotbar), g.keyLabel(keys.hotbar[h])) } : null);
        else for (const s of row) menu.items.push(s ? it.copy(s) : null);
      });
    } else if (tab.type === 'category') menu.items = tab.items.map((id) => this.entry(id));
    if (tab.type === 'inventory') {
      if (!this.originalSlots) this.originalSlots = menu.slots.slice();
      menu.slots = [];
      this.inventoryMenu.slots.forEach((target, i) => {
        let x: number, y: number;
        if (i >= 5 && i < 9) { const pos = i - 5; x = 54 + Math.trunc(pos / 2) * 54; y = 6 + (pos % 2) * 27; }
        else if (i < 5) { x = -2000; y = -2000; }
        else if (i === 45) { x = 35; y = 20; }
        else { const pos = i - 9; x = 9 + (pos % 9) * 18; y = i >= 36 ? 112 : 54 + Math.trunc(pos / 9) * 18; }
        menu.slots.push(new SlotWrapper(target, i, x, y));
      });
      this.destroySlot = new Slot(menu.container, 0, 173, 112); this.destroySlot.index = menu.slots.length; menu.slots.push(this.destroySlot);
    } else if (old.type === 'inventory' && this.originalSlots) { menu.slots = this.originalSlots; this.originalSlots = null; }
    const box = this.search;
    if (tab.type === 'search') {
      box.visible = true; box.canLoseFocus = false; box.setFocused(true);
      if (old !== tab) box.setValue('');
      this.refreshSearchResults();
    } else { box.visible = false; box.canLoseFocus = true; box.setFocused(false); box.setValue(''); }
    this.scrollOffs = 0; menu.scrollTo(0);
  }
  /**
   * The search (SessionSearchTrees): items whose id or name contains the text, in the order of the tabs; with a colon
   * the part before it must be in the namespace. A leading # searches the item tags instead.
   */
  private refreshSearchResults() {
    const menu = this.picker, g = this.game, all = this.tab.items; let term = this.search.value;
    this.visibleTags = [];
    if (!term) menu.items = all.map((id) => this.entry(id));
    else {
      let found: string[];
      const split = (t: string): [string | null, string] => { const c = t.indexOf(':'); return c < 0 ? [null, t] : [t.slice(0, c).trim(), t.slice(c + 1).trim()]; };
      if (term.startsWith('#')) {
        term = term.slice(1);
        const [ns, path] = split(term), tags = g.survival.items.tags, lns = ns?.toLowerCase() ?? null, lpath = path.toLowerCase();
        // updateVisibleTags compares the text as typed, the search itself in lower case
        this.visibleTags = Object.keys(tags).filter((t) => (ns === null || 'minecraft'.includes(ns)) && t.includes(path));
        const hit = new Set<string>();
        for (const t of Object.keys(tags)) if ((lns === null || 'minecraft'.includes(lns)) && t.includes(lpath)) for (const i of tags[t]) hit.add(i);
        found = all.filter((i) => hit.has(i));
      } else {
        const [ns, path] = split(term.toLowerCase());
        found = all.filter((i) => (ns === null || 'minecraft'.includes(ns)) && (i.includes(path) || g.itemName(i.split('#')[0]).toLowerCase().includes(path) || this.entryName(i).toLowerCase().includes(path)));
      }
      menu.items = found.map((id) => this.entry(id));
    }
    this.scrollOffs = 0; menu.scrollTo(0);
  }

  // ---------------- keys
  keyDown(e: KeyboardEvent): boolean {
    this.ignoreTextInput = false;
    const key = keyName(e.code);
    if (this.tab.type !== 'search') {
      // the chat key jumps to the search
      if (this.keys.chat.matches(key)) { this.ignoreTextInput = true; this.selectTab(this.all.find((t) => t.type === 'search')!); return true; }
      return super.keyDown(e);
    }
    this.hovered = this.slotAt(this.ui.mx, this.ui.my);
    // a number key over an item gives it to that hotbar slot instead of typing the digit
    const quickSwap = !this.isCreativeSlot(this.hovered) || !!this.hovered.get();
    if (quickSwap && numericValue(key) >= 0 && this.checkHotbar(key)) { this.ignoreTextInput = true; return true; }
    const old = this.search.value;
    if (this.search.keyDown(e)) { if (old !== this.search.value) this.refreshSearchResults(); return true; }
    // the search box takes every key but Escape
    return e.code === 'Escape' ? super.keyDown(e) : true;
  }
  keyUp(e: KeyboardEvent): boolean { this.ignoreTextInput = false; return super.keyUp(e); }
  charTyped(ch: string): boolean {
    if (this.ignoreTextInput || this.tab.type !== 'search') return false;
    const old = this.search.value;
    if (!this.search.charTyped(ch)) return false;
    if (old !== this.search.value) this.refreshSearchResults();
    return true;
  }
  paste(text: string): boolean {
    if (this.tab.type !== 'search') return false;
    const old = this.search.value, r = this.search.paste(text);
    if (old !== this.search.value) this.refreshSearchResults();
    return r;
  }
  cut(): string | null { const old = this.search.value, r = super.cut(); if (old !== this.search.value) this.refreshSearchResults(); return r; }
  inputCaptured(): boolean { return this.tab.type === 'search'; }

  // ---------------- drawing
  private drawTab(g: Gfx, t: Tab) {
    const selected = t === this.tab, x = this.left + this.tabX(t), y = this.top - (t.top ? 28 : -(this.imageHeight - 4));
    g.sprite(`container/creative_inventory/tab_${t.top ? 'top' : 'bottom'}_${selected ? 'selected' : 'unselected'}_${Math.min(t.column, 6) + 1}`, x, y, 26, 32);
    this.game.icons.draw(g.ctx, t.icon, x + 5, y + 8 + (t.top ? 1 : -1));
  }
  protected renderBg(g: Gfx) {
    const left = this.left, top = this.top, f = g.a.files;
    for (const t of this.shown) if (t !== this.tab) this.drawTab(g, t);
    const bg = f[this.tab.type === 'search' ? 'creative_search' : this.tab.type === 'inventory' ? 'creative_inventory' : 'creative_items'] ?? f.creative_items;
    if (bg) g.image(bg, left, top, this.imageWidth, this.imageHeight, 0, 0, this.imageWidth, this.imageHeight);
    if (this.tab.type !== 'inventory') g.sprite(this.canScroll() ? 'container/creative_inventory/scroller' : 'container/creative_inventory/scroller_disabled', left + 175, top + 18 + Math.trunc((112 - 17) * this.scrollOffs), 12, 15);
    this.drawTab(g, this.tab);
    if (this.tab.type === 'inventory') entityInBox(g, this.game, left + 73, top + 6, left + 105, top + 49, 20, 0.0625, this.ui.mx, this.ui.my);
  }
  protected renderLabels(g: Gfx) { if (this.tab.type !== 'inventory') g.text(this.tab.title, this.left + 8, this.top + 6, 0x404040, false); }
  renderOver(g: Gfx, mx: number, my: number) {
    const hover = (x: number, y: number, w: number, h: number) => { const xm = mx - this.left, ym = my - this.top; return xm >= x - 1 && xm < x + w + 1 && ym >= y - 1 && ym < y + h + 1; };
    for (const t of this.shown) if (hover(this.tabX(t) + 3, this.tabY(t) + 3, 21, 27)) { this.tooltip(g, t.title, mx, my); break; }
    if (this.destroySlot && this.tab.type === 'inventory' && hover(this.destroySlot.x, this.destroySlot.y, 16, 16)) this.tooltip(g, this.tr('inventory.binSlot'), mx, my);
  }
  protected creativeTooltip(slot: Slot | null): boolean { return slot instanceof CreativeSlot; }
  /** getTooltipFromContainerItem: outside the item tabs the tooltip also names the tabs an item is in */
  protected itemTooltip(st: ItemStack, slot: Slot | null = null): string[] {
    const lines = super.itemTooltip(st, slot), e = st as Entry, creativeSlot = slot instanceof CreativeSlot;
    // (the paper of an empty saved hotbar row: its item name, ITEM_NAME, is what it says; a custom name stays the stack's own)
    if (e.locked && e.name !== undefined) lines[0] = e.name;
    if (this.tab.type === 'category' && creativeSlot) return lines;
    if (this.tab.type === 'search' && creativeSlot) for (const tag of this.visibleTags) if (this.game.survival.items.inTag(st.id, tag)) lines.splice(1, 0, '§5#minecraft:' + tag);
    let i = 1;
    for (const t of this.shown) if (t.type !== 'search' && this.tabHas(t, st)) lines.splice(i++, 0, '§9' + t.title);
    return lines;
  }
  /** CreativeModeTab.contains: a stack of the same item with the same components as one of the tab's (a potion of its potion) */
  private tabStacks = new Map<Tab, ItemStack[]>();
  private tabHas(t: Tab, st: ItemStack): boolean {
    if (!t.set.has(st.id) && !t.items.some((k) => k.startsWith(st.id + '#'))) return false;
    let list = this.tabStacks.get(t); if (!list) { list = t.items.map((k) => this.entry(k)); this.tabStacks.set(t, list); }
    const it = this.game.survival.items; return list.some((e) => e.id === st.id && it.same(e, st));
  }
}
