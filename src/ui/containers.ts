// Container screens (AbstractContainerScreen): slots, the carried stack, dragging, shift and number keys, tooltips.
import type { Gfx } from './gfx';
import { Screen } from './ui';
import type { Game, ItemStack } from '../engine/game';
import { Menu, Slot, InventoryMenu, CraftingMenu, ChestMenu, FurnaceMenu } from '../game/menu';

export abstract class ContainerScreen extends Screen {
  pauses = false; imageWidth = 176; imageHeight = 166; protected texture = 'inventory'; protected title = '';
  protected titleX = 8; protected titleY = 6; protected inventoryLabel: string | null = null; protected inventoryLabelY = 72;
  private quickCrafting = false; private quickButton = 0; private quickType = 0; private quickSlots: Slot[] = []; private quickRemainder = 0;
  private skipNextRelease = false; private doubleclick = false; private lastClickSlot: Slot | null = null; private lastClickTime = 0; private lastButton = -1; private lastQuickMoved: ItemStack | null = null;
  constructor(protected game: Game, public menu: Menu) { super(); }
  get left() { return Math.floor((this.width - this.imageWidth) / 2); }
  get top() { return Math.floor((this.height - this.imageHeight) / 2); }
  init() {}
  private slotAt(mx: number, my: number): Slot | null {
    const x = mx - this.left, y = my - this.top;
    for (const s of this.menu.slots) if (x >= s.x - 1 && x < s.x + 17 && y >= s.y - 1 && y < s.y + 17) return s;
    return null;
  }
  private outside(mx: number, my: number) { return mx < this.left || my < this.top || mx >= this.left + this.imageWidth || my >= this.top + this.imageHeight; }
  private items() { return this.game.survival.items; }
  private placeCount(carried: ItemStack): number { return this.quickType === 0 ? Math.floor(carried.count / this.quickSlots.length) : this.quickType === 1 ? 1 : this.items().maxStack(carried.id); }
  private recalcRemainder() {
    const c = this.menu.carried; if (!c || !this.quickCrafting) return;
    const it = this.items();
    if (this.quickType === 2) { this.quickRemainder = it.maxStack(c.id); return; }
    this.quickRemainder = c.count;
    for (const s of this.quickSlots) { const have = s.get()?.count ?? 0, max = Math.min(it.maxStack(c.id), s.maxStack(c, it)); this.quickRemainder -= Math.min(this.placeCount(c) + have, max) - have; }
  }
  mouseDown(mx: number, my: number, button: number): boolean {
    const menu = this.menu, creative = this.game.survival.creative, cloning = button === 2 && creative, slot = this.slotAt(mx, my), now = performance.now();
    const dbl = now - this.lastClickTime < 250 && this.lastButton === button; this.lastClickTime = now; this.lastButton = button;
    this.doubleclick = this.lastClickSlot === slot && dbl; this.skipNextRelease = false;
    if (button === 0 || button === 1 || cloning) {
      let id = slot ? slot.index : -1; if (this.outside(mx, my)) id = -999;
      if (id !== -1 && !this.quickCrafting) {
        if (!menu.carried) {
          if (cloning) menu.click(id, button, 'clone');
          else {
            const quick = id !== -999 && this.ui.shift;
            if (quick) { const s = slot?.get(); this.lastQuickMoved = s ? { ...s } : null; }
            menu.click(id, button, quick ? 'quick_move' : id === -999 ? 'throw' : 'pickup');
          }
          this.skipNextRelease = true;
        } else { this.quickCrafting = true; this.quickButton = button; this.quickSlots = []; this.quickType = button === 0 ? 0 : button === 1 ? 1 : 2; }
      }
    }
    this.lastClickSlot = slot;
    return true;
  }
  mouseMove(mx: number, my: number) {
    const slot = this.slotAt(mx, my), c = this.menu.carried, it = this.items();
    if (slot && this.quickCrafting && c && (c.count > this.quickSlots.length || this.quickType === 2) && Menu.canQuickReplace(slot, c, true, it) && slot.mayPlace(c) && !this.quickSlots.includes(slot)) { this.quickSlots.push(slot); this.recalcRemainder(); }
  }
  mouseUp(mx: number, my: number, button = 0) {
    const menu = this.menu, slot = this.slotAt(mx, my), it = this.items();
    let id = slot ? slot.index : -1; if (this.outside(mx, my)) id = -999;
    if (this.doubleclick && slot && button === 0) {
      if (this.ui.shift) {
        if (this.lastQuickMoved) for (const t of menu.slots.slice()) if (t.mayPickup() && t.get() && t.list === slot.list && Menu.canQuickReplace(t, this.lastQuickMoved, true, it)) menu.click(t.index, button, 'quick_move');
      } else menu.click(id, button, 'pickup_all');
      this.doubleclick = false;
    } else {
      if (this.quickCrafting && this.quickButton !== button) { this.quickCrafting = false; this.quickSlots = []; this.skipNextRelease = true; return; }
      if (this.skipNextRelease) { this.skipNextRelease = false; return; }
      if (this.quickCrafting && this.quickSlots.length) {
        // quickCraftToSlots: begin, every slot, end
        menu.click(-999, 0 | (this.quickType << 2), 'quick_craft');
        for (const s of this.quickSlots) menu.click(s.index, 1 | (this.quickType << 2), 'quick_craft');
        menu.click(-999, 2 | (this.quickType << 2), 'quick_craft');
      } else if (menu.carried) {
        if (button === 2) menu.click(id, button, 'clone');
        else if (id !== -1) {
          const quick = id !== -999 && this.ui.shift;
          if (quick) { const s = slot?.get(); this.lastQuickMoved = s ? { ...s } : null; }
          menu.click(id, button, quick ? 'quick_move' : 'pickup');
        }
      }
    }
    this.quickCrafting = false; this.quickSlots = [];
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.code === 'KeyE' || e.key === 'Escape') { this.ui.close(); return true; }
    const slot = this.slotAt(this.ui.mx, this.ui.my);
    if (slot && !this.menu.carried) {
      if (e.code.startsWith('Digit') && +e.code[5] >= 1 && +e.code[5] <= 9) { this.menu.click(slot.index, +e.code[5] - 1, 'swap'); return true; }
      if (e.code === 'KeyF') { this.menu.click(slot.index, 40, 'swap'); return true; }
      if (e.code === 'KeyQ' && slot.get()) { this.menu.click(slot.index, e.ctrlKey ? 1 : 0, 'throw'); return true; }
    }
    return true;
  }
  onClose() { this.menu.removed(); }
  protected renderBg(g: Gfx) { const im = g.a.files[this.texture]; if (im) g.image(im, this.left, this.top, this.imageWidth, this.imageHeight, 0, 0, this.imageWidth, this.imageHeight); }
  private drawStack(g: Gfx, st: ItemStack, x: number, y: number, countText: string | null, yellow = false) {
    if (countText === null) { this.game.hud.stack(g, st, x, y); return; }
    this.game.hud.stack(g, { ...st, count: 1 }, x, y);
    g.right(countText, x + 17, y + 9, yellow ? 0xffff55 : 0xffffff);
  }
  render(g: Gfx, mx: number, my: number) {
    const game = this.game, menu = this.menu, left = this.left, top = this.top, it = this.items();
    game.icons.setScale(g.scale);
    this.renderBackground(g); this.renderBg(g);
    const hovered = this.slotAt(mx, my), carried = menu.carried;
    for (const s of menu.slots) {
      const x = left + s.x, y = top + s.y; let st = s.get(), preview = false, text: string | null = null, yellow = false;
      if (s === hovered) g.sprite('container/slot_highlight_back', x - 4, y - 4, 24, 24);
      if (this.quickCrafting && this.quickSlots.includes(s) && carried) {
        if (this.quickSlots.length === 1) continue;
        if (Menu.canQuickReplace(s, carried, true, it)) {
          preview = true;
          const max = Math.min(it.maxStack(carried.id), s.maxStack(carried, it)), have = st ? st.count : 0;
          let n = this.placeCount(carried) + have;
          if (n > max) { n = max; text = String(max); yellow = true; }
          st = { ...carried, count: n };
        }
      }
      if (!st) { if (s.icon) g.sprite(s.icon, x, y, 16, 16); }
      else { if (preview) g.fill(x, y, 16, 16, 0x80ffffff); this.drawStack(g, st, x, y, text, yellow); }
      if (s === hovered) g.sprite('container/slot_highlight_front', x - 4, y - 4, 24, 24);
    }
    g.text(this.title, left + this.titleX, top + this.titleY, 0x404040, false);
    if (this.inventoryLabel) g.text(this.inventoryLabel, left + 8, top + this.inventoryLabelY, 0x404040, false);
    if (carried) {
      let st = carried, text: string | null = null;
      if (this.quickCrafting && this.quickSlots.length > 1) { st = { ...carried, count: this.quickRemainder }; if (this.quickRemainder <= 0) text = '0'; }
      this.drawStack(g, st, mx - 8, my - 8, text, true);
    } else if (hovered && hovered.get()) this.tooltip(g, game.itemName(hovered.get()!.id), mx, my);
  }
  protected tooltip(g: Gfx, text: string, mx: number, my: number) {
    const w = g.a.textWidth(text); let x = mx + 12, y = my - 12;
    if (x + w + 4 > this.width) x = mx - 16 - w; if (y < 6) y = 6;
    g.sprite('tooltip/background', x - 12, y - 12, w + 24, 8 + 24); g.sprite('tooltip/frame', x - 12, y - 12, w + 24, 8 + 24);
    g.text(text, x, y, 0xffffff);
  }
}

/** InventoryScreen: the survival inventory with the 2 x 2 crafting grid */
export class InventoryScreen extends ContainerScreen {
  constructor(game: Game) {
    super(game, new InventoryMenu(game.survival.host, game.survival.recipes));
    this.texture = 'inventory'; this.title = game.uiAssets.tr('container.crafting'); this.titleX = 97;
  }
}
/** CraftingScreen: the 3 x 3 grid of a crafting table */
export class CraftingScreen extends ContainerScreen {
  constructor(game: Game) {
    super(game, new CraftingMenu(game.survival.host, game.survival.recipes));
    this.texture = 'crafting_table'; this.title = game.uiAssets.tr('container.crafting'); this.titleX = 29; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
}

/** ContainerScreen for chests and barrels: the top of generic_54.png for the rows, its bottom for the inventory */
export class ChestScreen extends ContainerScreen {
  constructor(game: Game, menu: ChestMenu, title: string) {
    super(game, menu);
    this.texture = 'generic_54'; this.title = title; this.imageHeight = 114 + menu.rows * 18; this.inventoryLabel = game.uiAssets.tr('container.inventory'); this.inventoryLabelY = this.imageHeight - 94;
  }
  protected renderBg(g: Gfx) {
    const im = g.a.files[this.texture], rows = (this.menu as ChestMenu).rows; if (!im) return;
    g.image(im, this.left, this.top, 176, rows * 18 + 17, 0, 0, 176, rows * 18 + 17);
    g.image(im, this.left, this.top + rows * 18 + 17, 176, 96, 0, 126, 176, 96);
  }
}
/** AbstractFurnaceScreen: the flame shrinks with the fuel, the arrow fills with the cooking progress */
export class FurnaceScreen extends ContainerScreen {
  constructor(game: Game, menu: FurnaceMenu, title: string, texture: string, private sprites: string) {
    super(game, menu);
    this.texture = texture; this.title = title; this.titleX = Math.floor((176 - game.uiAssets.textWidth(title)) / 2); this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected renderBg(g: Gfx) {
    super.renderBg(g);
    const f = (this.menu as FurnaceMenu).furnace, a = g.a, left = this.left, top = this.top;
    if (f.lit()) {
      const h = Math.ceil(f.litProgress() * 13) + 1, sp = a.sprites[this.sprites + '/lit_progress'];
      if (sp) g.image(a.atlas, left + 56, top + 36 + 14 - h, 14, h, sp.x, sp.y + ((14 - h) * sp.h) / 14, sp.w, (h * sp.h) / 14);
    }
    const w = Math.ceil(f.burnProgress() * 24), sp = a.sprites[this.sprites + '/burn_progress'];
    if (sp && w > 0) g.image(a.atlas, left + 79, top + 34, w, 16, sp.x, sp.y, (w * sp.w) / 24, sp.h);
  }
}
