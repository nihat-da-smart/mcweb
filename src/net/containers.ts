// The server's containers (AbstractContainerMenu on a client): the player's inventory menu (window 0) and the menu of
// what is open. The server sends their slots (container_set_content, container_set_slot, set_player_inventory, the
// cursor) and their numbers (container_set_data); the port's own menus show them, run each click to show its result at
// once, and the click goes to the server, which answers with every slot it changed (no changed slots are claimed: the
// server's answer is the truth). A state id goes with each, so that the server knows which contents a click was made on.
import type { RemoteSession } from './session';
import type { Reader } from './buf';
import { ChestMenu, ShulkerBoxMenu, DispenserMenu, HopperMenu, FurnaceMenu, BrewingStandMenu, CrafterMenu, InventoryMenu, type Menu, type ClickType, type StackList } from '../game/menu';
import { ChestScreen, ShulkerBoxScreen, DispenserScreen, HopperScreen, FurnaceScreen, BrewingStandScreen, CraftingScreen, CrafterScreen } from '../ui/containers';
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

export class RemoteContainers {
  /** the inventory menu's state id */
  private invState = 0;
  /** the container open now: its id, kind, the port's menu over it, its state id and its numbers */
  open: { id: number; type: string; menu: Menu; state: number; data: number[] } | null = null;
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
    const id = r.varInt(), prop = r.i16(), v = r.i16();
    if (this.open && this.open.id === id) this.open.data[prop] = v;
  }
  /** ClientboundContainerClosePacket: the screen goes, without telling the server back */
  closed(r: Reader) {
    r.varInt();
    const o = this.open; this.open = null;
    if (o && (this.g.ui.screen as { menu?: Menu } | null)?.menu === o.menu) this.g.ui.close();
    else if (this.shown()) this.g.ui.close();
  }
  /** ClientboundOpenScreenPacket (MenuScreens.create): the port's menu and screen of that kind over empty slots */
  openScreen(r: Reader) {
    const id = r.varInt(), type = this.s.ids.name('menu', r.varInt()), title = this.s.text(this.s.component(r));
    const made = this.make(type, title);
    if (!made) { console.warn('no screen for menu ' + type); this.send('container_close', (w) => w.varInt(id)); return; }
    const [menu, screen, data] = made;
    menu.remoteId = id;
    this.open = { id, type, menu, state: 0, data };
    this.g.ui.open(screen);
  }
  /** the menu and screen of a kind; the numbers they read come from container_set_data */
  private make(type: string, title: string): [Menu, Screen, number[]] | null {
    const g = this.g, sv = g.survival, h = sv.host, bes = sv.blockEntities, data: number[] = new Array(16).fill(0);
    const rows = /^generic_9x(\d)$/.exec(type);
    if (rows) { const n = +rows[1], m = new ChestMenu(h, [list(n * 9)], () => {}, n); return [m, new ChestScreen(g, m, title), data]; }
    switch (type) {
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
    }
    return null;
  }
  /** an open container's slot that is the player's inventory: its place (or -1) */
  private invOf(n: number): number {
    const m = this.open?.menu, sl = m?.slots[n];
    return sl && sl.list === this.g.survival.inv ? sl.slot : -1;
  }
  private creativeShown(): boolean { return this.g.ui.screen instanceof CreativeScreen; }

  // ---------------- serverbound
  private send(name: string, body: Parameters<RemoteSession['conn']['send']>[1]) { this.s.conn.send(name, body); }
  /** MultiPlayerGameMode.handleContainerInput: the click as the menu took it, with the state id it was made on */
  click(menu: Menu, slot: number, button: number, type: ClickType) {
    const id = menu.remoteId!, state = id === 0 ? this.invState : this.open?.id === id ? this.open.state : 0;
    this.send('container_click', (w) => { w.varInt(id); w.varInt(state); w.i16(slot); w.u8(button & 255); w.varInt(CLICK_TYPES.indexOf(type)); w.varInt(0); w.bool(false); });
  }
  /** ServerboundContainerButtonClickPacket (an enchantment, a stonecutter recipe, a loom pattern) */
  button(menu: Menu, b: number) { if (menu.remoteId !== undefined) this.send('container_button_click', (w) => { w.varInt(menu.remoteId!); w.varInt(b); }); }
  /** LocalPlayer.closeContainer */
  close(menu: Menu) {
    const id = menu.remoteId; if (id === undefined) return;
    if (this.open?.menu === menu) this.open = null;
    this.send('container_close', (w) => w.varInt(id));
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
