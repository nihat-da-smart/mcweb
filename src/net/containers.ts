// The server's containers (AbstractContainerMenu on a client): the player's inventory menu (window 0) and the menu of
// what is open. The server sends their slots (container_set_content, container_set_slot, set_player_inventory, the
// cursor) and their numbers (container_set_data); the port's own menus show them, run each click to show its result at
// once, and the click goes to the server, which answers with every slot it changed (no changed slots are claimed: the
// server's answer is the truth). A state id goes with each, so that the server knows which contents a click was made on.
import type { RemoteSession } from './session';
import type { Reader, Writer } from './buf';
import { ChestMenu, ShulkerBoxMenu, DispenserMenu, HopperMenu, FurnaceMenu, BrewingStandMenu, CrafterMenu, HorseInventoryMenu, Menu, Slot, type ClickType, type StackList, type MenuHost } from '../game/menu';
import { ChestScreen, JukeboxScreen, ShulkerBoxScreen, DispenserScreen, HopperScreen, FurnaceScreen, BrewingStandScreen, CraftingScreen, CrafterScreen, HorseInventoryScreen, AnvilScreen, GrindstoneScreen, EnchantmentScreen, SmithingScreen, StonecutterScreen, LoomScreen, CartographyScreen, BeaconScreen, MerchantScreen } from '../ui/containers';
import { AnvilMenu, GrindstoneMenu } from '../game/anvilmenu';
import { EnchantmentMenu } from '../game/enchantmenu';
import { SmithingMenu, StonecutterMenu } from '../game/smithing';
import { LoomMenu } from '../game/loommenu';
import { CartographyMenu } from '../game/cartography';
import { BeaconMenu } from '../game/beaconmenu';
import { MerchantMenu, type Merchant } from '../game/merchant';
import type { Offer } from '../game/trading';
import { LecternScreen } from '../ui/book';
import { bookPages } from '../game/books';
import { DeathScreen } from '../ui/screens';
import type { Mob } from '../game/mobs/entity';
import { Horse } from '../game/mobs/equine';
import { AbstractNautilus } from '../game/mobs/nautilus';
import type { Screen } from '../ui/ui';
import { CreativeScreen } from '../ui/creative';
import type { ItemStack } from '../game/items';
import { writeOptionalStack } from './items';

/** ContainerInput by its id */
const CLICK_TYPES: ClickType[] = ['pickup', 'quick_move', 'swap', 'clone', 'throw', 'quick_craft', 'pickup_all'];
/** the inventory menu's slot of each of the port's 41 inventory places (InventoryMenu: the hotbar at 36, the armour at 5 from the head) */
export function invMenuSlot(i: number): number { return i < 9 ? 36 + i : i < 36 ? i : i < 40 ? 8 - (i - 36) : 45; }
/** the port's inventory place of an inventory menu slot (-1: the crafting grid) */
function invIndex(n: number): number { return n >= 5 && n <= 8 ? 39 - (n - 5) : n >= 9 && n <= 35 ? n : n >= 36 && n <= 44 ? n - 36 : n === 45 ? 40 : -1; }
const list = (n: number): StackList => ({ items: new Array(n).fill(null) });
/** LecternMenu: the book (one slot, no inventory); its page is the menu's data */
class RemoteLecternMenu extends Menu {
  readonly book = list(1);
  constructor(host: MenuHost) { super(host); this.add(new Slot(this.book, 0, 0, 0)); }
  quickMove(): ItemStack | null { return null; }
}
/** ClientSideMerchant: the offers, level and experience a merchant_offers packet brings; a client's merchant does nothing itself */
function clientMerchant(): Merchant & { offers: Offer[]; level: number; xp: number; showProgressBar: boolean; canRestock: boolean } {
  const m = {
    offers: [] as Offer[], level: 0, xp: 0, trading: true, showProgressBar: false, canRestock: false,
    notifyTrade() {}, notifyTradeUpdated() {}, startTrading() {}, stopTrading() {}, tradeSound: () => '', playSound() {},
  };
  return m as unknown as Merchant & typeof m;
}

export class RemoteContainers {
  /** the inventory menu's state id */
  private invState = 0;
  /** the container open now: its id, kind, the port's menu over it, its state id and its numbers */
  open: { id: number; type: string; menu: Menu; state: number; data: number[]; screen?: Screen } | null = null;
  /** what the server was last known to have in each inventory place (creative play sends what changes) */
  private known: string[] = new Array(41).fill('');
  constructor(readonly s: RemoteSession) {}

  private get g() { return this.s.g; }
  private stack(r: Reader): ItemStack | null { return this.s.stacks.optional(r); }
  /** the menu of the screen that is up, if it is one of the server's */
  private shown(): Menu | null { const m = (this.g.ui.screen as { menu?: Menu } | null)?.menu; return m && m.remoteId !== undefined ? m : null; }
  /** a slot of the inventory menu: into the open inventory screen's menu (its crafting grid too), else the inventory */
  private setInv(n: number, st: ItemStack | null) {
    const m = this.shown(), i = invIndex(n);
    if (m && m.remoteId === 0 && m.slots[n]) m.slots[n].set(st);
    else if (i >= 0) this.g.survival.inv.items[i] = st;
    if (i >= 0) this.known[i] = key(st);
  }
  private setCarried(st: ItemStack | null) {
    const m = this.shown(); if (m) m.carried = st;
  }

  // ---------------- clientbound
  /** ClientboundContainerSetContentPacket */
  content(r: Reader) {
    const id = r.varInt(), state = r.varInt(), items = r.list(() => this.stack(r)), carried = this.stack(r);
    if (id === 0) { this.invState = state; items.forEach((st, n) => this.setInv(n, st)); if (!this.open && !this.creativeShown()) this.setCarried(carried); }
    else if (this.open && this.open.id === id) {
      this.open.state = state;
      items.forEach((st, n) => { const sl = this.open!.menu.slots[n]; if (sl) sl.set(st); const i = this.invOf(n); if (i >= 0) this.known[i] = key(st); });
      this.setCarried(carried);
    }
  }
  /** ClientboundContainerSetSlotPacket */
  slot(r: Reader) {
    const id = r.varInt(), state = r.varInt(), n = r.i16(), st = this.stack(r);
    if (id === 0) { this.invState = state; this.setInv(n, st); }
    else if (this.open && this.open.id === id) { this.open.state = state; this.open.menu.slots[n]?.set(st); const i = this.invOf(n); if (i >= 0) this.known[i] = key(st); }
  }
  /** ClientboundSetCursorItemPacket (not in the creative inventory, which keeps its own) */
  cursor(r: Reader) { const st = this.stack(r); if (!this.creativeShown()) this.setCarried(st); }
  /** ClientboundSetPlayerInventoryPacket: an inventory place by its own index */
  playerInventory(r: Reader) {
    const i = r.varInt(), st = this.stack(r);
    if (i >= 0 && i <= 40) { this.g.survival.inv.items[i] = st; this.known[i] = key(st); }
  }
  /** ClientboundContainerSetDataPacket */
  data(r: Reader) {
    const id = r.varInt(), prop = r.i16(), v = r.i16(), o = this.open;
    if (!o || o.id !== id) return;
    o.data[prop] = v;
    // (AbstractContainerMenu.setData: the DataSlots of the menus that keep their numbers as fields)
    const m = o.menu, d = o.data;
    if (m instanceof AnvilMenu) m.cost = d[0];
    else if (m instanceof EnchantmentMenu) {
      m.costs = [d[0], d[1], d[2]]; m.levelClue = [d[7], d[8], d[9]];
      m.enchantClue = [d[4], d[5], d[6]].map((e) => (e >= 0 ? this.s.ids.name('enchantment', e) : ''));
    } else if (m instanceof StonecutterMenu || m instanceof LoomMenu) m.selected = d[0];
    else if (m instanceof SmithingMenu) m.hasRecipeError = d[0] === 1;
    else if (m instanceof BeaconMenu && this.g.ui.screen instanceof BeaconScreen) this.g.ui.screen.dataChanged();
  }
  /** ClientboundMerchantOffersPacket: the offers of the trading menu that is open, the merchant's level and experience */
  merchantOffers(r: Reader) {
    const id = r.varInt(), offers = r.list((): Offer => {
      const a = this.s.stacks.cost(r), result = this.s.stacks.optional(r) ?? { id: 'air', count: 0 }, b = r.opt(() => this.s.stacks.cost(r)) ?? null;
      const out = r.bool(), uses = r.i32(), maxUses = r.i32(), xp = r.i32(), special = r.i32(), mult = r.f32(), demand = r.i32();
      // (MerchantOffer.setToOutOfStock: as many uses as it has)
      return { a, b, result, uses: out ? maxUses : uses, maxUses, xp, mult, demand, special };
    });
    const level = r.varInt(), xp = r.varInt(), show = r.bool(), restock = r.bool();
    const m = this.open?.id === id ? this.open.menu : null;
    if (!(m instanceof MerchantMenu)) return;
    const v = m.villager as ReturnType<typeof clientMerchant>;
    v.offers = offers; v.xp = xp; v.level = level; v.showProgressBar = show; v.canRestock = restock;
  }
  /** ClientboundContainerClosePacket: the screen goes, without telling the server back */
  closed(r: Reader) {
    r.varInt();
    const o = this.open; this.open = null;
    // (LocalPlayer.clientSideCloseContainer: the screen goes without telling the server back)
    this.silent = true;
    try {
      // (Minecraft.setScreen(null): the screen up goes, whichever it is; not the death screen the death brought)
      const sc = this.g.ui.screen;
      if (sc && !(sc instanceof DeathScreen)) this.g.ui.close();
    } finally { this.silent = false; }
  }
  private silent = false;
  /** ClientboundOpenScreenPacket (MenuScreens.create): the port's menu and screen of that kind over empty slots */
  openScreen(r: Reader) {
    const id = r.varInt(), type = this.s.ids.name('menu', r.varInt()), title = this.s.text(this.s.component(r));
    const made = this.make(type, title);
    if (!made) { console.warn('no screen for menu ' + type); this.send('container_close', (w) => w.varInt(id)); return; }
    const [menu, screen, data] = made;
    menu.remoteId = id;
    this.open = { id, type, menu, state: 0, data, screen };
    this.g.ui.open(screen);
  }
  /** the menu and screen of a kind; the numbers they read come from container_set_data */
  private make(type: string, title: string): [Menu, Screen, number[]] | null {
    const g = this.g, sv = g.survival, h = sv.host, bes = sv.blockEntities, data: number[] = new Array(16).fill(0);
    const rows = /^generic_9x(\d)$/.exec(type);
    if (rows) { const n = +rows[1], m = new ChestMenu(h, [list(n * 9)], () => {}, n); return [m, new ChestScreen(g, m, title), data]; }
    switch (type) {
      // JukeboxMenu (26.4): a chest of three rows that says which disc plays next (its one number: where the playlist is)
      case 'jukebox': {
        const items = list(27), m = new ChestMenu(h, [items], () => {}, 3);
        return [m, new JukeboxScreen(g, m, title, () => bes.findNextPlaylistPos(items.items, data[0])), data];
      }
      case 'generic_3x3': { const m = new DispenserMenu(h, list(9)); return [m, new DispenserScreen(g, m, title), data]; }
      case 'hopper': { const m = new HopperMenu(h, list(5)); return [m, new HopperScreen(g, m, title), data]; }
      case 'shulker_box': { const m = new ShulkerBoxMenu(h, list(27), () => {}); return [m, new ShulkerBoxScreen(g, m, title), data]; }
      case 'furnace': case 'blast_furnace': case 'smoker': {
        // AbstractFurnaceMenu: the fire left and how long it burns, the cooking done and how long it takes
        const block = type, cl = (v: number) => Math.min(Math.max(v, 0), 1);
        const m = new FurnaceMenu(h, {
          list: list(3), canSmelt: (id) => !!bes.cookingRecipe(block, id), isFuel: (id) => bes.isFuel(id), takeXp: () => {},
          litProgress: () => cl(data[0] / (data[1] === 0 ? 200 : data[1])), burnProgress: () => (data[3] !== 0 && data[2] !== 0 ? cl(data[2] / data[3]) : 0), lit: () => data[0] > 0,
        });
        const kind = type === 'furnace' ? 'furnace' : type;
        return [m, new FurnaceScreen(g, m, title, kind, 'container/' + kind), data];
      }
      case 'brewing_stand': {
        const m = new BrewingStandMenu(h, { list: list(5), isPotionInput: (id) => bes.isPotionInput(id), isReagent: (id) => bes.isReagent(id), isFuel: (id) => bes.isBrewingFuel(id), brew: () => data[0], brewTotal: () => 400, uses: () => data[1], usesTotal: () => 20 });
        return [m, new BrewingStandScreen(g, m, title), data];
      }
      case 'crafting': { const sc = new CraftingScreen(g); return [sc.menu, sc, data]; }
      case 'crafter_3x3': {
        let m: CrafterMenu | null = null;
        m = new CrafterMenu(h, {
          list: list(9), disabled: (i) => data[i] === 1, powered: () => data[9] === 1,
          setSlotState: (i, en) => { data[i] = en ? 0 : 1; if (m && m.remoteId !== undefined) this.send('container_slot_state_changed', (w) => { w.varInt(i); w.varInt(m!.remoteId!); w.bool(en); }); },
          preview: () => m?.slots[45]?.get() ?? null,
        });
        return [m, new CrafterScreen(g, m, title), data];
      }
      case 'anvil': {
        // (a client works the result out too; the anvil's wear and the sounds are the server's)
        const m = new AnvilMenu(h, { ench: sv.ench, creative: () => sv.creative, level: () => sv.xpLevel, pay: (n) => sv.addLevels(-n), used: () => {} });
        m.defaultName = (s) => g.stackName(s);
        return [m, new AnvilScreen(g, m, title), data];
      }
      case 'grindstone': { const m = new GrindstoneMenu(h, { ench: sv.ench, xp: () => {}, sound: () => {} }); return [m, new GrindstoneScreen(g, m, title), data]; }
      case 'enchantment': {
        // EnchantmentMenu's data: the three costs, the seed (the names of the offers), the enchantment and level of each clue
        data.fill(-1, 4, 10);
        const m = new EnchantmentMenu(h, { ench: sv.ench, creative: () => sv.creative, level: () => sv.xpLevel, seed: () => data[3], bookshelves: () => 0, paid: () => {}, sound: () => {} });
        return [m, new EnchantmentScreen(g, m, title), data];
      }
      case 'smithing': {
        const m = new SmithingMenu(h, { recipes: sv.recipes, materialOf: (id) => { const v = g.itemData.get(id, 'provides_trim_material'); return v ? String(v).replace(/^minecraft:/, '') : null; }, used: () => {} });
        return [m, new SmithingScreen(g, m, title), data];
      }
      case 'stonecutter': { const m = new StonecutterMenu(h, { recipes: sv.recipes, taken: () => {} }); data[0] = -1; return [m, new StonecutterScreen(g, m, title), data]; }
      case 'loom': {
        const tags = sv.gameData.bannerPatternTags ?? {}, it = sv.items;
        const m = new LoomMenu(h, {
          patternTag: (t) => (t.startsWith('#') ? tags[t.slice(1).replace(/^minecraft:/, '')] ?? [] : [t.replace(/^minecraft:/, '')]),
          isBanner: (s) => it.inTag(s.id, 'banners'),
          dyeOf: (s) => { const d = g.itemData.get(s.id, 'dye'); return it.inTag(s.id, 'loom_dyes') && d ? String(d).replace(/^minecraft:/, '') : null; },
          patternsOf: (s) => { const p = g.itemData.get(s.id, 'provides_banner_patterns'); return it.inTag(s.id, 'loom_patterns') && typeof p === 'string' ? p : null; },
          taken: () => {},
        });
        data[0] = -1;
        return [m, new LoomScreen(g, m, title), data];
      }
      case 'cartography_table': {
        const m = new CartographyMenu(h, {
          mapData: (st) => { const d = g.maps.of(st); return d ? { scale: d.scale, locked: d.locked } : null; },
          extendable: (st) => sv.items.inTag(st.id, 'extendable_maps'), taken: () => {},
        });
        return [m, new CartographyScreen(g, m, title), data];
      }
      case 'beacon': {
        // BeaconMenu's data: the levels of the pyramid, the two powers (a mob effect's id and one, 0: none)
        const eff = (v: number) => (v > 0 ? this.s.ids.name('mob_effect', v - 1) : null);
        const m = new BeaconMenu(h, { levels: () => data[0], primary: () => eff(data[1]), secondary: () => eff(data[2]), isPayment: (id) => sv.items.inTag(id, 'beacon_payment_items'), set: () => {} });
        return [m, new BeaconScreen(g, m), data];
      }
      case 'merchant': { const m = new MerchantMenu(h, clientMerchant()); return [m, new MerchantScreen(g, m, title), data]; }
      case 'lectern': {
        const m = new RemoteLecternMenu(h);
        let cache: { st: ItemStack | null; pages: string[] } = { st: null, pages: [] };
        const pagesOf = (st: ItemStack | null) => { if (cache.st !== st) cache = { st, pages: (bookPages(st) ?? []).slice() }; return cache.pages; };
        const sc = new LecternScreen(g.books.host, {
          book: () => { const st = m.book.items[0]; return bookPages(st) ? { pages: pagesOf(st), page: data[0], raw: st?.id === 'written_book' ? st.book?.raw : undefined } : null; },
          mayBuild: () => sv.mayBuild,
          // (LecternScreen's buttons: 1 a page back, 2 a page on, 3 the book taken, 100 and on a page by its number)
          button: (b) => { if (m.remoteId !== undefined) this.send('container_button_click', (w) => { w.varInt(m.remoteId!); w.varInt(b); }); },
          closed: () => { if (this.open?.menu === m) this.close(m); },
        });
        return [m, sc, data];
      }
    }
    return null;
  }
  /** ClientPacketListener.handleMountScreenOpen: a horse's (or nautilus's) saddle, armour and chest, as many columns as it has */
  openMount(id: number, columns: number, m: Mob | null) {
    const g = this.g, sv = g.survival, data: number[] = new Array(16).fill(0);
    let menu: HorseInventoryMenu, kind: 'nautilus' | undefined;
    if (m instanceof Horse) {
      const h = m;
      menu = new HorseInventoryMenu(sv.host, {
        // (the saddle and armour slots are the mount's own equipment: createEquipmentSlotContainer)
        equip: { items: h.equip }, chest: columns > 0 ? list(columns * 3) : null, columns, armorIcon: h.llama ? 'container/slot/llama_armor' : 'container/slot/horse_armor',
        saddleOk: (i) => h.canEquip(i, 'saddle'), armorOk: (i) => h.canEquip(i, 'body'),
        saddleActive: () => h.canWearSaddle() && !!h.def.tags?.has('can_equip_saddle'), armorActive: () => h.llama || !!h.def.tags?.has('can_wear_horse_armor'),
      });
    } else if (m instanceof AbstractNautilus) {
      const n = m; kind = 'nautilus';
      menu = new HorseInventoryMenu(sv.host, {
        equip: { items: n.equip }, chest: null, columns: 0, armorIcon: 'container/slot/nautilus_armor_inventory',
        saddleOk: (i) => n.canWear() && n.canEquip(i, 'saddle'), armorOk: (i) => n.canWear() && n.canEquip(i, 'body'),
        saddleActive: () => n.canWear(), armorActive: () => n.canWear(),
      });
    } else return;
    menu.remoteId = id;
    this.open = { id, type: 'mount', menu, state: 0, data };
    g.ui.open(new HorseInventoryScreen(g, menu, g.uiAssets.tr('entity.minecraft.' + m.def.type), m, kind));
  }
  /** an open container's slot that is the player's inventory: its place (or -1) */
  private invOf(n: number): number {
    const m = this.open?.menu, sl = m?.slots[n];
    return sl && sl.list === this.g.survival.inv ? sl.slot : -1;
  }
  /** the creative inventory is up (its drops go to the server as ServerboundSetCreativeModeSlotPacket; a menu's go with its clicks) */
  creativeShown(): boolean { return this.g.ui.screen instanceof CreativeScreen; }

  // ---------------- serverbound
  private send(name: string, body: Parameters<RemoteSession['conn']['send']>[1]) { this.s.conn.send(name, body); }
  /** MultiPlayerGameMode.handleContainerInput: the click as the menu took it, with the state id it was made on */
  click(menu: Menu, slot: number, button: number, type: ClickType) {
    const id = menu.remoteId!, state = id === 0 ? this.invState : this.open?.id === id ? this.open.state : 0;
    this.send('container_click', (w) => { w.varInt(id); w.varInt(state); w.i16(slot); w.u8(button & 255); w.varInt(CLICK_TYPES.indexOf(type)); w.varInt(0); w.bool(false); });
  }
  /** ServerboundContainerButtonClickPacket (an enchantment, a stonecutter recipe, a loom pattern) */
  button(menu: Menu, b: number) { if (menu.remoteId !== undefined) this.send('container_button_click', (w) => { w.varInt(menu.remoteId!); w.varInt(b); }); }
  /** ServerboundRenameItemPacket: the name typed in an anvil */
  rename(menu: Menu, name: string) { if (menu.remoteId !== undefined) this.send('rename_item', (w) => w.str(name)); }
  /** ServerboundSelectTradePacket: the offer picked in the trading screen */
  selectTrade(menu: Menu, i: number) { if (menu.remoteId !== undefined) this.send('select_trade', (w) => w.varInt(i)); }
  /** ServerboundSetBeaconPacket: the powers chosen (each an optional mob effect) */
  setBeacon(primary: string | null, secondary: string | null) {
    const eff = (w: Writer, e: string | null) => { const i = e ? this.s.ids.id('mob_effect', e) : -1; w.bool(i >= 0); if (i >= 0) w.varInt(i); };
    this.send('set_beacon', (w) => { eff(w, primary); eff(w, secondary); });
  }
  /** LocalPlayer.closeContainer */
  close(menu: Menu) {
    const id = menu.remoteId; if (id === undefined) return;
    if (this.open?.menu === menu) this.open = null;
    if (!this.silent) this.send('container_close', (w) => w.varInt(id));
  }
  /**
   * the creative inventory: what changed in the inventory goes to the server place by place (ServerboundSetCreativeModeSlotPacket,
   * from the creative screen and the pick block); called every tick in creative
   */
  creativeSync() {
    const inv = this.g.survival.inv.items;
    for (let i = 0; i <= 40; i++) {
      const k = key(inv[i]); if (k === this.known[i]) continue;
      this.known[i] = k;
      const st = inv[i], slot = invMenuSlot(i);
      this.send('set_creative_mode_slot', (w) => { w.i16(slot); writeOptionalStack(w, st, this.s.ids); });
    }
  }
  /** a stack thrown out of the creative inventory (slot -1) */
  creativeDrop(st: ItemStack) { this.send('set_creative_mode_slot', (w) => { w.i16(-1); writeOptionalStack(w, st, this.s.ids); }); }
  /** the server's word for the inventory as it stands (after a change of game mode, so that nothing is sent twice) */
  learnInventory() { const inv = this.g.survival.inv.items; for (let i = 0; i <= 40; i++) this.known[i] = key(inv[i]); }
}
const key = (st: ItemStack | null | undefined): string => (st && st.count > 0 ? JSON.stringify(st) : '');
