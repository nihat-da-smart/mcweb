// Container screens (AbstractContainerScreen): slots, the carried stack, dragging, shift and number keys, tooltips.
import { adventureTooltip } from '../game/adventure';
import { parseTag, plain as plainTag } from '../game/cmd/tag';
import { renderText } from '../game/cmd/text';
import { tooltipStyle, type Gfx, type TooltipImage } from './gfx';
import { bundleTooltip } from './bundletip';
import { Screen, LEFT, RIGHT, TextField, uiSound } from './ui';
import type { Game, ItemStack } from '../engine/game';
import { Menu, Slot, InventoryMenu, CraftingMenu, ChestMenu, FurnaceMenu, DispenserMenu, HopperMenu, HorseInventoryMenu, BrewingStandMenu, CrafterMenu, type ClickType, type CraftingBase } from '../game/menu';
import { RecipeBookComponent, SpriteButton, type BookMenu } from './recipebook';
import { placeInGrid, type BookType, type RecipeDisplay } from '../game/recipebook';
import { keyName, mouseName } from '../engine/keys';
import type { EnchantmentMenu } from '../game/enchantmenu';
import type { Mob } from '../game/mobs/entity';
import type { AnvilMenu, GrindstoneMenu } from '../game/anvilmenu';
import type { SmithingMenu, StonecutterMenu } from '../game/smithing';
import type { LoomMenu } from '../game/loommenu';
import type { CartographyMenu } from '../game/cartography';
import type { MapData } from '../game/maps';
import { bannerFlag, entityImage } from './bannerimg';
import { DYE } from '../engine/special';
import type { MerchantMenu } from '../game/merchant';
import type { BeaconMenu } from '../game/beaconmenu';
import type { ShulkerBoxMenu } from '../game/menu';
import { BEACON_EFFECTS } from '../game/blockentity';
import { costA } from '../game/trading';
import { LEVEL_XP } from '../game/mobs/villager';
import { LegacyRandom } from '../gen/random';
import type { AttributeModifier } from '../shared/itemdata';
import { EFFECTS, EFFECT_MODIFIERS, potionEffects } from '../game/effects';
import { STEW_COMPONENT, stewEffects } from '../game/stew';
import { FIREWORK_DYES } from '../game/recipes';

/** AbstractContainerScreen.getContainerClickButton: the left button clicks with 0, the right one with 1 */
const clickButton = (button: number) => (button === LEFT ? 0 : button === RIGHT ? 1 : button + 1);
// EquipmentSlotGroup in the order the tooltip goes through them
const SLOT_GROUPS = ['any', 'mainhand', 'offhand', 'hand', 'feet', 'legs', 'chest', 'head', 'armor', 'body', 'saddle'];
const RARITY: Record<string, string> = { common: '\u00a7f', uncommon: '\u00a7e', rare: '\u00a7b', epic: '\u00a7d' };

export abstract class ContainerScreen extends Screen {
  pauses = false; inGameUi = true; imageWidth = 176; imageHeight = 166; protected texture = 'inventory'; protected title = '';
  protected titleX = 8; protected titleY = 6; protected inventoryLabel: string | null = null; protected inventoryLabelY = 72;
  protected quickCrafting = false; private quickButton = 0; private quickType = 0; protected quickSlots: Slot[] = []; private quickRemainder = 0;
  private skipNextRelease = true; private doubleclick = false; private lastClickSlot: Slot | null = null; private lastQuickMoved: ItemStack | null = null;
  protected hovered: Slot | null = null;
  /** the slot under the pointer when the screen was last drawn, and BundleMouseActions' ScrollWheelHandler */
  private drawnHover: Slot | null = null; private wheelX = 0; private wheelY = 0;
  constructor(protected game: Game, public menu: Menu) { super(); if (game.remote && menu instanceof InventoryMenu && menu.remoteId === undefined) menu.remoteId = 0; }
  /** leftPos when something else decides it (the recipe book moves the menu aside) */
  protected leftPos: number | null = null;
  get left() { return this.leftPos ?? Math.floor((this.width - this.imageWidth) / 2); }
  get top() { return Math.floor((this.height - this.imageHeight) / 2); }
  init() {}
  protected get keys() { return this.game.options.keys; }
  /** the menu is not drawn and its slots cannot be pointed at (a recipe book over it on a narrow screen) */
  protected contentsHidden(): boolean { return false; }
  protected slotAt(mx: number, my: number): Slot | null {
    if (this.contentsHidden()) return null;
    const x = mx - this.left, y = my - this.top;
    for (const s of this.menu.slots) if (s.active() && x >= s.x - 1 && x < s.x + 17 && y >= s.y - 1 && y < s.y + 17) return s;
    return null;
  }
  /** AbstractContainerScreen.extractSlot for a slot drawn another way (a crafter's switched off slot): true when drawn */
  protected customSlot(_g: Gfx, _s: Slot, _x: number, _y: number): boolean { return false; }
  protected hasClickedOutside(mx: number, my: number) { return mx < this.left || my < this.top || mx >= this.left + this.imageWidth || my >= this.top + this.imageHeight; }
  private items() { return this.game.survival.items; }
  private placeCount(carried: ItemStack): number { return this.quickType === 0 ? Math.floor(carried.count / this.quickSlots.length) : this.quickType === 1 ? 1 : this.items().maxStack(carried.id); }
  private recalcRemainder() {
    const c = this.menu.carried; if (!c || !this.quickCrafting) return;
    const it = this.items();
    if (this.quickType === 2) { this.quickRemainder = it.maxStack(c.id); return; }
    this.quickRemainder = c.count;
    for (const s of this.quickSlots) { const have = s.get()?.count ?? 0, max = Math.min(it.maxStack(c.id), s.maxStack(c, it)); this.quickRemainder -= Math.min(this.placeCount(c) + have, max) - have; }
  }
  /** every click on a slot goes through here (MultiPlayerGameMode.handleContainerInput); a spectator's clicks do nothing */
  protected slotClicked(slot: Slot | null, slotId: number, button: number, type: ClickType) {
    if (this.game.survival.spectator) return;
    this.onMouseClickAction(slot, type);
    // (a server's container: the click goes to the server, and is shown here at once as the menu takes it)
    if (this.game.remote && this.menu.remoteId !== undefined) this.game.remote.boxes.click(this.menu, slot ? slot.index : slotId, button, type);
    this.menu.click(slot ? slot.index : slotId, button, type);
  }
  /** BundleMouseActions.onSlotClicked: a bundle that is shift clicked or swapped lets go of its selection */
  protected onMouseClickAction(slot: Slot | null, type: ClickType) {
    const st = slot?.get(), b = this.game.survival.bundles;
    if (st && b.is(st.id) && (type === 'quick_move' || type === 'swap')) b.toggleSelected(st, -1);
  }
  /** BundleMouseActions.onStopHovering: a bundle the pointer leaves lets go of its selection */
  private stopHovering(slot: Slot) { const st = slot.get(), b = this.game.survival.bundles; if (st && b.is(st.id)) b.toggleSelected(st, -1); }
  /**
   * AbstractContainerScreen.mouseScrolled with BundleMouseActions: the wheel over a bundle walks its selection through the
   * stacks its tooltip shows (ScrollWheelHandler: whole notches, the sideways wheel too)
   */
  mouseScrolled(_mx: number, _my: number, sx: number, sy: number): boolean {
    const st = this.hovered?.get(), b = this.game.survival.bundles;
    if (!st || !b.is(st.id)) return false;
    const shown = b.shown(st); if (!shown) return false;
    if (this.wheelX !== 0 && Math.sign(sx) !== Math.sign(this.wheelX)) this.wheelX = 0;
    if (this.wheelY !== 0 && Math.sign(sy) !== Math.sign(this.wheelY)) this.wheelY = 0;
    this.wheelX += sx; this.wheelY += sy;
    const wx = Math.trunc(this.wheelX), wy = Math.trunc(this.wheelY); this.wheelX -= wx; this.wheelY -= wy;
    const wheel = wy === 0 ? -wx : wy;
    if (wheel !== 0) {
      // ScrollWheelHandler.getNextScrollWheelSelection
      const cur = st.bundleSel ?? -1; let next = Math.max(-1, cur - Math.sign(wheel));
      while (next < 0) next += shown; while (next >= shown) next -= shown;
      if (next !== cur) b.toggleSelected(st, next);
    }
    return true;
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (super.mouseDown(mx, my, button, dbl)) return true;
    const menu = this.menu, cloning = this.keys.pickItem.matches(mouseName(button)) && this.game.survival.creative, slot = this.slotAt(mx, my);
    this.doubleclick = this.lastClickSlot === slot && dbl; this.skipNextRelease = false;
    if (button !== LEFT && button !== RIGHT && !cloning) this.checkHotbar(mouseName(button));
    else {
      let id = slot ? slot.index : -1; if (this.hasClickedOutside(mx, my)) id = -999;
      if (id !== -1 && !this.quickCrafting) {
        if (!menu.carried) {
          if (cloning) this.slotClicked(slot, id, clickButton(button), 'clone');
          else {
            const quick = id !== -999 && this.ui.shift;
            if (quick) { const s = slot?.get(); this.lastQuickMoved = s ? { ...s } : null; }
            this.slotClicked(slot, id, clickButton(button), quick ? 'quick_move' : id === -999 ? 'throw' : 'pickup');
          }
          this.skipNextRelease = true;
        } else { this.quickCrafting = true; this.quickButton = button; this.quickSlots = []; this.quickType = button === LEFT ? 0 : button === RIGHT ? 1 : 2; }
      }
    }
    this.lastClickSlot = slot;
    return true;
  }
  /** a key or button of the hotbar or the off hand over a slot swaps the two (checkHotbarKeyPressed / checkHotbarMouseClicked) */
  protected checkHotbar(key: string): boolean {
    const slot = this.hovered;
    if (this.menu.carried || !slot) return false;
    if (this.keys.swapOffhand.matches(key)) { this.slotClicked(slot, slot.index, 40, 'swap'); return true; }
    for (let i = 0; i < 9; i++) if (this.keys.hotbar[i].matches(key)) { this.slotClicked(slot, slot.index, i, 'swap'); return true; }
    return false;
  }
  mouseMove(mx: number, my: number) {
    super.mouseMove(mx, my);
    const slot = this.slotAt(mx, my), c = this.menu.carried, it = this.items();
    if (slot && this.quickCrafting && c && (c.count > this.quickSlots.length || this.quickType === 2) && Menu.canQuickReplace(slot, c, true, it) && slot.mayPlace(c) && this.menu.canDragTo(slot) && !this.quickSlots.includes(slot)) { this.quickSlots.push(slot); this.recalcRemainder(); }
  }
  mouseUp(mx: number, my: number, button = 0): boolean {
    super.mouseUp(mx, my, button);
    const menu = this.menu, slot = this.slotAt(mx, my), it = this.items();
    let id = slot ? slot.index : -1; if (this.hasClickedOutside(mx, my)) id = -999;
    if (this.doubleclick && slot && button === LEFT && menu.canPickAll(slot)) {
      if (this.ui.shift) {
        if (this.lastQuickMoved) for (const t of menu.slots.slice()) if (t.mayPickup() && t.get() && t.list === slot.list && Menu.canQuickReplace(t, this.lastQuickMoved, true, it)) this.slotClicked(t, t.index, clickButton(button), 'quick_move');
      } else this.slotClicked(slot, id, clickButton(button), 'pickup_all');
      this.doubleclick = false;
    } else {
      if (this.quickCrafting && this.quickButton !== button) { this.quickCrafting = false; this.quickSlots = []; this.skipNextRelease = true; return true; }
      if (this.skipNextRelease) { this.skipNextRelease = false; return true; }
      if (this.quickCrafting && this.quickSlots.length) {
        // quickCraftToSlots: begin, every slot, end
        this.slotClicked(null, -999, 0 | (this.quickType << 2), 'quick_craft');
        for (const s of this.quickSlots) this.slotClicked(s, s.index, 1 | (this.quickType << 2), 'quick_craft');
        this.slotClicked(null, -999, 2 | (this.quickType << 2), 'quick_craft');
      } else if (menu.carried) {
        if (this.keys.pickItem.matches(mouseName(button))) this.slotClicked(slot, id, clickButton(button), 'clone');
        else {
          const quick = id !== -999 && this.ui.shift;
          if (quick) { const s = slot?.get(); this.lastQuickMoved = s ? { ...s } : null; }
          this.slotClicked(slot, id, clickButton(button), quick ? 'quick_move' : 'pickup');
        }
      }
    }
    this.quickCrafting = false; this.quickSlots = [];
    return true;
  }
  /** AbstractContainerScreen.keyPressed: the inventory key closes; hotbar keys, the pick key and the drop key act on the slot under the pointer */
  keyDown(e: KeyboardEvent): boolean {
    if (super.keyDown(e)) return true;
    const key = keyName(e.code);
    if (this.keys.inventory.matches(key)) { this.ui.close(); return true; }
    this.hovered = this.slotAt(this.ui.mx, this.ui.my);
    this.checkHotbar(key);
    const slot = this.hovered;
    if (slot && slot.get()) {
      if (this.keys.pickItem.matches(key)) this.slotClicked(slot, slot.index, 0, 'clone');
      else if (this.keys.drop.matches(key)) this.slotClicked(slot, slot.index, e.ctrlKey ? 1 : 0, 'throw');
    }
    return false;
  }
  tick() { if (this.game.survival.dead) this.ui.close(); }
  onClose() { if (this.drawnHover) this.stopHovering(this.drawnHover); this.menu.removed(); if (this.game.remote && this.menu.remoteId !== undefined) this.game.remote.boxes.close(this.menu); }
  protected renderBg(g: Gfx, _mx = 0, _my = 0) { const im = g.a.files[this.texture]; if (im) g.image(im, this.left, this.top, this.imageWidth, this.imageHeight, 0, 0, this.imageWidth, this.imageHeight); }
  protected renderLabels(g: Gfx) {
    g.text(this.title, this.left + this.titleX, this.top + this.titleY, 0x404040, false);
    if (this.inventoryLabel) g.text(this.inventoryLabel, this.left + 8, this.top + this.inventoryLabelY, 0x404040, false);
  }
  private drawStack(g: Gfx, st: ItemStack, x: number, y: number, countText: string | null, yellow = false) {
    if (countText === null) { this.game.hud.stack(g, st, x, y); return; }
    this.game.hud.stack(g, { ...st, count: 1 }, x, y);
    g.right(countText, x + 17, y + 9, yellow ? 0xffff55 : 0xffffff);
  }
  render(g: Gfx, mx: number, my: number, now = 0) {
    const game = this.game, menu = this.menu, left = this.left, top = this.top, it = this.items();
    game.icons.setScale(g.scale);
    this.renderBackground(g);
    const hovered = (this.hovered = this.slotAt(mx, my)), carried = menu.carried;
    if (!this.contentsHidden()) {
      this.renderBg(g, mx, my);
      for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
      this.renderLabels(g);
      for (const s of menu.slots) {
        if (!s.active()) continue;
        const x = left + s.x, y = top + s.y; let st = s.get(), preview = false, text: string | null = null, yellow = false;
        if (s === hovered) g.sprite('container/slot_highlight_back', x - 4, y - 4, 24, 24);
        if (this.quickCrafting && this.quickSlots.includes(s) && carried) {
          if (this.quickSlots.length === 1) continue;
          if (Menu.canQuickReplace(s, carried, true, it) && menu.canDragTo(s)) {
            preview = true;
            const max = Math.min(it.maxStack(carried.id), s.maxStack(carried, it)), have = st ? st.count : 0;
            let n = this.placeCount(carried) + have;
            if (n > max) { n = max; text = String(max); yellow = true; }
            st = { ...carried, count: n };
          }
        }
        if (this.customSlot(g, s, x, y)) { /* drawn its own way */ }
        else if (!st) { if (s.icon) g.sprite(s.icon, x, y, 16, 16); }
        else { if (preview) g.fill(x, y, 16, 16, 0x80ffffff); this.drawStack(g, st, x, y, text, yellow); }
        if (s === hovered) g.sprite('container/slot_highlight_front', x - 4, y - 4, 24, 24);
      }
      this.renderAfterSlots(g);
    }
    if (this.drawnHover && this.drawnHover !== hovered) this.stopHovering(this.drawnHover);
    this.drawnHover = hovered;
    this.renderBeforeCarried(g, mx, my, now);
    if (carried) {
      let st = carried, text: string | null = null;
      if (this.quickCrafting && this.quickSlots.length > 1) { st = { ...carried, count: this.quickRemainder }; if (this.quickRemainder <= 0) text = '0'; }
      this.drawStack(g, st, mx - 8, my - 8, text, true);
    }
    // extractTooltip: with something on the cursor only a tooltip that asks for it is shown (a bundle's)
    const hs = hovered?.get();
    if (hs && (!carried || this.game.survival.bundles.is(hs.id))) g.itemTooltip(this.itemTooltip(hs, hovered), mx, my, this.tooltipImage(g, hs), tooltipStyle(hs), !hs.noSplit);
    this.renderOver(g, mx, my, now);
  }
  /** extractSlots after the items: what a screen draws over its slots (the ghost of a recipe) */
  protected renderAfterSlots(_g: Gfx) {}
  /** what goes over the menu and under the carried stack (the recipe book) */
  protected renderBeforeCarried(_g: Gfx, _mx: number, _my: number, _now: number) {}
  /** TooltipFlag.isCreative: the tooltip of a slot of the creative inventory's tabs */
  protected creativeTooltip(_slot: Slot | null): boolean { return false; }
  /** Screen.getTooltipFromItem: the name in the colour of its rarity; with F3 + H also the durability and the item's id */
  protected itemTooltip(st: ItemStack, _slot: Slot | null = null): string[] {
    // (ItemStack.getTooltipLines: none for a stack that hides its tooltip, but in the creative inventory's tabs)
    if (st.hideTooltip && !this.creativeTooltip(_slot)) return [];
    const g = this.game, E = g.survival.ench;
    const lines = [this.styledName(st)];
    // HangingEntityItem.appendHoverText: a painting's title, painter and size (one with no picture of its own: a random one, said
    // in the creative inventory's own slots)
    if (st.id === 'painting') {
      const tr = g.uiAssets.tr.bind(g.uiAssets), v = st.variant ? g.survival.gameData.paintings?.[st.variant] : undefined;
      if (v) { if (v.title) lines.push('\u00a7e' + tr(v.title)); if (v.author) lines.push('\u00a77' + tr(v.author)); lines.push(tr('painting.dimensions', v.w, v.h)); }
      else if (this.creativeTooltip(_slot)) lines.push('\u00a77' + tr('painting.random'));
    }
    // SmithingTemplateItem.appendHoverText: what the template applies to and what it takes
    if (st.id.endsWith('_smithing_template')) {
      const tr = g.uiAssets.tr.bind(g.uiAssets), k = 'item.minecraft.smithing_template.' + (st.id === 'netherite_upgrade_smithing_template' ? 'netherite_upgrade' : 'armor_trim');
      lines.push('\u00a77' + tr('item.minecraft.smithing_template'), '', '\u00a77' + tr('item.minecraft.smithing_template.applies_to'), ' \u00a79' + tr(k + '.applies_to'), '\u00a77' + tr('item.minecraft.smithing_template.ingredients'), ' \u00a79' + tr(k + '.ingredients'));
    }
    // MapId.addToTooltip: the map's number, locked, and (advanced) its scale
    if (st.map !== undefined && g.maps) lines.push(...g.maps.tooltip(st, !!g.options.advancedItemTooltips));
    // ItemStack.addDetailsToTooltip: what a crossbow holds, a rocket's flight and stars, a star's burst, a potion's effects
    this.componentLines(st, lines, '', this.creativeTooltip(_slot));
    // ItemEnchantments.addToTooltip: the stored enchantments of a book, then the item's own, in the tooltip order of the tag
    const order = E.tags['tooltip_order'] ?? [], rank = (id: string) => { const i = order.indexOf(id); return i < 0 ? 1e9 : i; };
    for (const m of [st.stored, st.ench]) if (m) for (const id of Object.keys(m).sort((p, q) => rank(p) - rank(q))) {
      const l = m[id], tr = g.uiAssets.tr.bind(g.uiAssets);
      lines.push((E.inTag(id, 'curse') ? '\u00a7c' : '\u00a77') + tr(E.name(id)) + (l !== 1 || E.maxLevel(id) !== 1 ? ' ' + tr('enchantment.level.' + l) : ''));
    }
    // DyedItemColor: dyed (its hex code with advanced tooltips)
    if (st.color !== undefined) lines.push(g.options.advancedItemTooltips ? '\u00a77' + g.uiAssets.tr('item.color', '#' + st.color.toString(16).toUpperCase().padStart(6, '0')) : '\u00a77\u00a7o' + g.uiAssets.tr('item.dyed'));
    // BlockItemStateProperties.addToTooltip: a hive's honey
    const honey = (st.blockState ?? g.itemData.get(st.id, 'block_state'))?.honey_level;
    if (honey !== undefined) lines.push('\u00a77' + g.uiAssets.tr('container.beehive.honey', +honey, 5));
    // ItemLore.addToTooltip: each line of the lore in its own style over the lore's (dark purple, in italics)
    lines.push(...loreLines(g, st));
    // ItemStack.addAttributeTooltips: what the item changes about its bearer, by the place it has to be in. A weapon's
    // damage and speed are shown together with the player's own (one point of damage, four swings a second).
    const mods = g.itemData.get(st.id, 'attribute_modifiers'), a = g.uiAssets, fmt = (v: number) => String(Math.round(v * 100) / 100);
    if (Array.isArray(mods)) for (const group of SLOT_GROUPS) {
      let first = true;
      for (const m of mods as (AttributeModifier & { id?: string })[]) {
        if ((m.slot ?? 'any') !== group) continue;
        if (first) { lines.push('', '\u00a77' + a.tr('item.modifiers.' + group)); first = false; }
        let amount = m.amount, withBase = false;
        if (m.id === 'base_attack_damage') { amount += 1; withBase = true; } else if (m.id === 'base_attack_speed') { amount += 4; withBase = true; }
        const op = m.operation === 'add_multiplied_base' ? 1 : m.operation === 'add_multiplied_total' ? 2 : 0;
        const shown = op ? amount * 100 : m.type === 'knockback_resistance' ? amount * 10 : amount, name = a.tr('attribute.name.' + m.type);
        if (withBase) lines.push(' \u00a72' + a.tr('attribute.modifier.equals.' + op, fmt(shown), name));
        else if (amount > 0) lines.push('\u00a79' + a.tr('attribute.modifier.plus.' + op, fmt(shown), name));
        else if (amount < 0) lines.push('\u00a7c' + a.tr('attribute.modifier.take.' + op, fmt(-shown), name));
      }
    }
    // the blocks it may break or be used on in adventure mode (AdventureModePredicate)
    adventureTooltip(g, st, lines);
    if (g.options.advancedItemTooltips) {
      const max = g.itemData.get(st.id, 'max_damage') ?? 0;
      if (st.damage && max > 0) lines.push(g.uiAssets.tr('item.durability', max - st.damage, max));
      lines.push('\u00a78minecraft:' + st.id);
    }
    return lines;
  }
  /** a tooltip of text, or (`item`) of an item as GuiGraphicsExtractor.setTooltipForNextFrame of a stack gives it: the first line a little apart */
  protected tooltip(g: Gfx, lines: string | string[], mx: number, my: number, style: string | null = null, item = false) { g.tooltip(typeof lines === 'string' ? [lines] : lines, mx, my, null, item, style); }
  /** Item.getTooltipImage: the picture in an item's tooltip (what a bundle holds) */
  /**
   * ItemStack.getStyledHoverName: the name in the colour of the stack's rarity (ItemStack.getRarity: enchantments raise
   * common and uncommon items to rare, rare ones to epic), a custom name in italics
   */
  protected styledName(st: ItemStack): string {
    const g = this.game, enchanted = !!(st.ench && Object.keys(st.ench).length);
    let rarity = st.rarity ?? g.itemData.get(st.id, 'rarity') ?? 'common';
    if (enchanted) rarity = rarity === 'common' || rarity === 'uncommon' ? 'rare' : rarity === 'rare' ? 'epic' : rarity;
    return (RARITY[rarity] ?? '') + (st.name !== undefined ? '\u00a7o' + st.name : g.stackName(st));
  }
  /** Item.getTooltipImage: a bundle's contents, unless its tooltip leaves them out (TooltipDisplay.shows) */
  protected tooltipImage(g: Gfx, st: ItemStack): TooltipImage | null { return this.game.survival.bundles.is(st.id) && !st.hideTooltip && !st.hidden?.includes('bundle_contents') ? bundleTooltip(this.game, g, st, (s) => this.styledName(s)) : null; }
  /**
   * The tooltip lines of a stack's components, each line after `indent` (a loaded crossbow's projectiles have theirs indented):
   * ChargedProjectiles, Fireworks, FireworkExplosion and PotionContents.addToTooltip
   */
  /** `creative`: TooltipFlag.isCreative, the tooltip of a slot of the creative inventory's own */
  private componentLines(st: ItemStack, out: string[], indent: string, creative = false) {
    const g = this.game, a = g.uiAssets, tr = a.tr.bind(a);
    // InstrumentComponent.addToTooltip: the name of what a goat horn plays
    const ins = st.instrument ?? g.itemData.get(st.id, 'instrument'), insDef = ins ? g.survival.gameData.instruments?.[ins] : undefined;
    if (insDef) out.push(indent + '\u00a77' + tr(insDef.key));
    // Bees.addToTooltip: how many bees a hive holds
    const bees = st.bees ?? g.itemData.get(st.id, 'bees');
    if (Array.isArray(bees)) out.push(indent + '\u00a77' + tr('container.beehive.bees', bees.length, 3));
    // ItemContainerContents.addToTooltip: the first five stacks a shulker box holds, and how many more
    if (st.container) {
      let lines = 0, count = 0;
      for (const it of st.container) { if (!it) continue; count++; if (lines <= 4) { lines++; out.push(indent + tr('item.container.item_count', it.count, it.name ?? g.stackName(it))); } }
      if (count - lines > 0) out.push(indent + '\u00a7o' + tr('item.container.more_items', count - lines));
    }
    // BannerPatternLayers.addToTooltip: the first six layers, each the pattern's name in its colour
    if (st.patterns?.length && !st.hidden?.includes('banner_patterns')) {
      const defs = g.survival.gameData.bannerPatterns ?? {};
      for (const l of st.patterns.slice(0, 6)) out.push(indent + '\u00a77' + tr((defs[l.pattern]?.key ?? 'block.minecraft.banner.' + l.pattern) + '.' + l.color));
    }
    // PotDecorations.addToTooltip: a blank line, then what is on the front, left, right and back, by name
    if (st.id === 'decorated_pot') {
      const sides = g.archaeology.potSides(st);
      if (sides.some((s) => s)) { out.push(''); for (const k of [3, 1, 2, 0]) if (sides[k]) out.push(indent + '\u00a77' + g.stackName({ id: sides[k], count: 1 })); }
    }
    // WrittenBookContent.addToTooltip: the author (when there is one) and the generation
    if (st.id === 'written_book' && st.book) {
      if (st.book.author?.trim()) out.push(indent + '\u00a77' + tr('book.byAuthor', st.book.author));
      out.push(indent + '\u00a77' + tr('book.generation.' + (st.book.generation ?? 0)));
    }
    if (st.charged?.length) {
      // runs of equal projectiles are counted together
      for (let i = 0; i < st.charged.length;) {
        const p = st.charged[i]; let n = 1;
        while (i + n < st.charged.length && g.survival.items.same(st.charged[i + n], p)) n++;
        out.push(indent + (n === 1 ? tr('item.minecraft.crossbow.projectile.single', '[' + g.stackName(p) + ']') : tr('item.minecraft.crossbow.projectile.multiple', n, g.stackName(p))));
        this.componentLines(p, out, indent + '  \u00a77');
        i += n;
      }
    }
    if (st.id === 'firework_rocket' || st.fireworks) {
      const fw = st.fireworks ?? { flight: g.itemData.get(st.id, 'fireworks')?.flight_duration ?? 0, explosions: [] };
      if (fw.flight > 0) out.push(indent + '\u00a77' + tr('item.minecraft.firework_rocket.flight_duration', fw.flight));
      for (let i = 0; i < fw.explosions.length;) {
        const e = fw.explosions[i]; let n = 1;
        while (i + n < fw.explosions.length && JSON.stringify(fw.explosions[i + n]) === JSON.stringify(e)) n++;
        const shape = tr('item.minecraft.firework_star.shape.' + e.shape);
        out.push(indent + '\u00a77' + (n === 1 ? tr('item.minecraft.firework_rocket.single_star', shape) : tr('item.minecraft.firework_rocket.multiple_stars', n, shape)));
        this.explosionLines(e, out, indent + '  ');
        i += n;
      }
    }
    if (st.explosion) { out.push(indent + '\u00a77' + tr('item.minecraft.firework_star.shape.' + st.explosion.shape)); this.explosionLines(st.explosion, out, indent); }
    // PotionContents.addPotionTooltip: each effect with its level and its time (a tipped arrow's an eighth as long), or that
    // there is none; then what the effects change about the one who has them (MobEffect.createModifiers)
    const effectLines = (effects: [string, number, number][], scale: number) => {
      const mods: [string, number, number][] = [];
      for (const [id, dur, amp] of effects) {
        const em = EFFECT_MODIFIERS[id]; if (em) mods.push([em[0], em[1] * (amp + 1), em[2] === 'add_value' ? 0 : em[2] === 'add_multiplied_base' ? 1 : 2]);
        let line = tr('effect.minecraft.' + id);
        if (amp > 0) line = tr('potion.withAmplifier', line, tr('potion.potency.' + amp));
        if (dur === -1 || dur > 20) {
          const t = dur === -1 ? tr('effect.duration.infinite') : (() => { const sec = Math.floor(Math.floor(dur * scale) / 20), h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = String(sec % 60).padStart(2, '0'); return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; })();
          line = tr('potion.withDuration', line, t);
        }
        out.push(indent + ((EFFECTS[id]?.cat ?? 0) < 0 ? '\u00a7c' : '\u00a79') + line);
      }
      if (!effects.length) out.push(indent + '\u00a77' + tr('effect.none'));
      if (mods.length) {
        // (ItemAttributeModifiers.ATTRIBUTE_MODIFIER_FORMAT, #.##; a multiplying modifier in percent)
        const fmt = (v: number) => String(Math.round(v * 100) / 100);
        out.push('', indent + '\u00a75' + tr('potion.whenDrank'));
        for (const [attr, amount, op] of mods) {
          const shown = op ? amount * 100 : amount, name = tr('attribute.name.' + attr);
          if (amount > 0) out.push(indent + '\u00a79' + tr('attribute.modifier.plus.' + op, fmt(shown), name));
          else if (amount < 0) out.push(indent + '\u00a7c' + tr('attribute.modifier.take.' + op, fmt(-shown), name));
        }
      }
    };
    if (st.potion && g.itemData.get(st.id, 'potion_contents') !== undefined) effectLines(potionEffects(st.potion), g.itemData.get(st.id, 'potion_duration_scale') ?? 1);
    // SuspiciousStewEffects.addToTooltip: in the creative inventory's own slots, what it gives
    if (st.extra?.[STEW_COMPONENT] !== undefined && creative) effectLines(stewEffects(st).map((e) => [e.id, e.duration, 0] as [string, number, number]), 1);
    // OminousBottleAmplifier.addToTooltip: the Bad Omen it gives
    const omen = g.itemData.get(st.id, 'ominous_bottle_amplifier');
    if (typeof omen === 'number') effectLines([['bad_omen', 120000, st.omen ?? omen]], 1);
    // JukeboxPlayable.addToTooltip: the song a disc plays
    const song = g.itemData.get(st.id, 'jukebox_playable'), songDef = song ? g.survival.gameData.jukeboxSongs?.[String(song).replace(/^minecraft:/, '')] : undefined;
    if (songDef?.name) out.push(indent + '\u00a77' + tr(songDef.name));
    // ArmorTrim.addToTooltip: the pattern and the material, in the material's colour
    const trim = st.trim, td = g.survival.gameData;
    if (trim && indent === '') {
      const mat = td.trimMaterials?.[trim.material], pat = td.trimPatterns?.[trim.pattern], col = mat?.color ? '\u00a7#' + mat.color.replace('#', '') : '';
      out.push('\u00a77' + tr('item.minecraft.smithing_template.upgrade'));
      out.push(' ' + col + (pat ? tr(pat.key) : trim.pattern));
      out.push(' ' + col + (mat ? tr(mat.key) : trim.material));
    }
    // TypedEntityData.addToTooltip: a spawn egg of a kind that may not be on Peaceful says so there
    const egg = g.itemData.get(st.id, 'entity_data')?.id;
    if (typeof egg === 'string' && g.save_ && !g.mobs.canSpawnType(egg.replace(/^minecraft:/, ''))) out.push(indent + '\u00a7c' + tr('item.spawn_egg.peaceful'));
  }
  /** FireworkExplosion.addAdditionalTooltip: the colours, what they fade to, a trail, a twinkle */
  private explosionLines(e: NonNullable<ItemStack['explosion']>, out: string[], indent: string) {
    const tr = this.game.uiAssets.tr.bind(this.game.uiAssets), name = (c: number) => { const d = FIREWORK_DYES.find(([, v]) => v === c); return tr(d ? 'item.minecraft.firework_star.' + d[0] : 'item.minecraft.firework_star.custom_color'); };
    if (e.colors.length) out.push(indent + '\u00a77' + e.colors.map(name).join(', '));
    if (e.fade.length) out.push(indent + '\u00a77' + tr('item.minecraft.firework_star.fade_to') + ' ' + e.fade.map(name).join(', '));
    if (e.trail) out.push(indent + '\u00a77' + tr('item.minecraft.firework_star.trail'));
    if (e.twinkle) out.push(indent + '\u00a77' + tr('item.minecraft.firework_star.flicker'));
  }
}

/** CraftingRecipeBookComponent's view of a crafting grid: its slots, what fits it, and how a recipe goes in */
function craftingBook(game: Game, menu: CraftingBase): BookMenu {
  const inputs = () => menu.slots.slice(1, 1 + menu.gridW * menu.gridH), book = game.recipeBook;
  return {
    type: 'crafting',
    isCraftingSlot: (slot) => slot === menu.slots[0] || inputs().includes(slot),
    canDisplay: (d) => (d.kind === 'shaped' ? menu.gridW >= d.width && menu.gridH >= d.height : d.kind === 'shapeless' ? menu.gridW * menu.gridH >= d.ingredients.length : false),
    fillCraftSlots: (s) => { for (const st of menu.grid.items) if (book.usable(st)) s.accountStack(st, game.survival.items.maxStack(st.id)); },
    fillGhost: (ghost, d) => {
      const slots = inputs();
      ghost.setResult(menu.slots[0], d.result);
      if (d.kind === 'shaped') placeInGrid(menu.gridW, menu.gridH, d.width, d.height, d.ingredients, (ing, i) => { if (slots[i]) ghost.setInput(slots[i], ing); });
      else if (d.kind === 'shapeless') for (let i = 0; i < Math.min(d.ingredients.length, slots.length); i++) ghost.setInput(slots[i], d.ingredients[i]);
    },
    access: () => ({
      gridW: menu.gridW, gridH: menu.gridH, inputSlots: inputs(), slotsToClear: inputs(),
      fillCraftSlots: (s) => { for (const st of menu.grid.items) if (book.usable(st)) s.accountStack(st, game.survival.items.maxStack(st.id)); },
      clear: () => { menu.result.items[0] = null; menu.grid.items.fill(null); },
      matches: (r) => game.survival.recipes.matches(r, menu.grid.items, menu.gridW, menu.gridH),
      finish: () => menu.gridChanged(),
    }),
    remoteId: () => menu.remoteId,
  };
}
/** FurnaceRecipeBookComponent's view of a furnace: the ingredient, the fuel and the result */
function furnaceBook(game: Game, menu: FurnaceMenu, type: BookType): BookMenu {
  const slot = (i: number) => menu.slots[i], items = game.survival.items;
  return {
    type,
    isCraftingSlot: (s) => s.index >= 0 && s.index <= 2,
    canDisplay: (d) => d.kind === 'furnace',
    fillCraftSlots: (s) => { for (const st of menu.furnace.list.items) if (st) s.accountStack(st, items.maxStack(st.id)); },
    fillGhost: (ghost, d) => {
      ghost.setResult(slot(2), d.result);
      if (d.kind !== 'furnace') return;
      ghost.setInput(slot(0), d.ingredients[0]);
      if (!slot(1).get()) ghost.setInput(slot(1), { t: 'fuel' });
    },
    access: () => ({
      gridW: 1, gridH: 1, inputSlots: [slot(0)], slotsToClear: [slot(0), slot(2)],
      fillCraftSlots: (s) => { for (const st of menu.furnace.list.items) if (st) s.accountStack(st, items.maxStack(st.id)); },
      clear: () => { slot(0).set(null); slot(2).set(null); },
      matches: (r) => { const st = slot(0).get(), ing = game.recipeBook.displaysOf(r)[0]?.needs?.[0]; return !!st && ing !== undefined && items.matches(st.id, ing); },
    }),
    remoteId: () => menu.remoteId,
  };
}
/** AbstractRecipeBookScreen: a menu with the recipe book beside it, opened and closed by the book button */
export abstract class RecipeBookScreen extends ContainerScreen {
  protected book: RecipeBookComponent;
  private widthTooNarrow = false;
  constructor(game: Game, menu: Menu, bookMenu: BookMenu) { super(game, menu); this.book = new RecipeBookComponent(game, bookMenu, (st) => this.itemTooltip(st)); }
  /** getRecipeBookButtonPosition */
  protected abstract bookButtonPos(): [number, number];
  /** onRecipeBookButtonClick */
  protected onBookButton() {}
  /** isBiggerResultSlot: the ghost of the result fills the big frame of the slot */
  protected bigResult = true;
  init() {
    super.init();
    this.widthTooNarrow = this.width < 379;
    this.book.init(this.width, this.height, this.widthTooNarrow);
    this.leftPos = this.book.updateScreenPosition(this.width, this.imageWidth);
    const [x, y] = this.bookButtonPos();
    const button = this.add(new SpriteButton(x, y, 20, 18, 'recipe_book/button', 'recipe_book/button_highlighted', () => {
      this.book.toggleVisibility();
      this.leftPos = this.book.updateScreenPosition(this.width, this.imageWidth);
      [button.x, button.y] = this.bookButtonPos();
      this.onBookButton();
    }));
  }
  /** RecipeUpdateListener.recipesUpdated */
  recipesUpdated() { this.book.recipesUpdated(); }
  /** RecipeUpdateListener.fillGhostRecipe: the recipe a server could not place, shown as a ghost */
  fillGhostRecipe(d: RecipeDisplay) { this.book.fillGhostRecipe(d); }
  protected contentsHidden() { return this.widthTooNarrow && this.book.isVisible(); }
  protected renderAfterSlots(g: Gfx) { this.book.renderGhost(g, this.left, this.top, this.bigResult); }
  protected renderBeforeCarried(g: Gfx, mx: number, my: number, now: number) { this.book.render(g, mx, my, now); }
  renderOver(g: Gfx, mx: number, my: number, now: number) { super.renderOver(g, mx, my, now); this.book.renderTooltip(g, mx, my, this.hovered); }
  charTyped(ch: string): boolean { return this.book.charTyped(ch) || super.charTyped(ch); }
  keyDown(e: KeyboardEvent): boolean {
    if (this.book.keyPressed(e)) return true;
    // (26.4: the repeat key places the last recipe again, unless a text field has the keys)
    if (this.game.options.keys.repeatRecipeOrTrade.matches(keyName(e.code)) && !this.inputCaptured() && this.tryRepeatLastRecipe(e.shiftKey)) return true;
    return super.keyDown(e);
  }
  /** tryRepeatLastRecipe: with the book open, and not as a spectator */
  private tryRepeatLastRecipe(useMax: boolean) { return this.book.isVisible() && !this.game.survival.spectator && this.book.repeatLastRecipe(useMax); }
  keyUp(e: KeyboardEvent): boolean { this.book.keyReleased(); return super.keyUp(e); }
  inputCaptured(): boolean { return super.inputCaptured() || this.book.capturesInput(); }
  paste(text: string): boolean { return this.book.paste(text) || super.paste(text); }
  copy(): string | null { return this.book.copy() ?? super.copy(); }
  cut(): string | null { return this.book.cut() ?? super.cut(); }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (this.game.options.keys.repeatRecipeOrTrade.matches(mouseName(button)) && this.tryRepeatLastRecipe(this.ui.shift)) return true;
    if (this.book.mouseClicked(mx, my, button, this.ui.shift)) return true;
    return this.widthTooNarrow && this.book.isVisible() ? true : super.mouseDown(mx, my, button, dbl);
  }
  mouseMove(mx: number, my: number) { this.book.mouseDragged(mx, my); super.mouseMove(mx, my); }
  mouseUp(mx: number, my: number, button = 0): boolean { this.book.mouseReleased(); return super.mouseUp(mx, my, button); }
  protected hasClickedOutside(mx: number, my: number) {
    const outside = mx < this.left || my < this.top || mx >= this.left + this.imageWidth || my >= this.top + this.imageHeight;
    return this.book.hasClickedOutside(mx, my, this.left, this.top, this.imageWidth, this.imageHeight) && outside;
  }
  protected slotClicked(slot: Slot | null, slotId: number, button: number, type: ClickType) { super.slotClicked(slot, slotId, button, type); this.book.slotClicked(slot); }
  tick() { super.tick(); if (this.ui.screen === this) this.book.tick(); }
}

/** InventoryScreen: the survival inventory with the 2 x 2 crafting grid */
export class InventoryScreen extends RecipeBookScreen {
  private buttonClicked = false;
  constructor(game: Game) {
    const menu = new InventoryMenu(game.survival.host, game.survival.recipes);
    super(game, menu, craftingBook(game, menu));
    this.texture = 'inventory'; this.title = game.uiAssets.tr('container.crafting'); this.titleX = 97; this.bigResult = false;
  }
  protected bookButtonPos(): [number, number] { return [this.left + 104, Math.floor(this.height / 2) - 22]; }
  /** the release of the click on the book button is not a click on the slot that moved under the pointer */
  protected onBookButton() { this.buttonClicked = true; }
  mouseUp(mx: number, my: number, button = 0): boolean { if (this.buttonClicked) { this.buttonClicked = false; return true; } return super.mouseUp(mx, my, button); }
  /** containerTick: a player who became creative gets the creative inventory */
  tick() { super.tick(); if (this.ui.screen === this && this.game.survival.creative) this.game.openInventory(); }
  /** InventoryScreen.extractBackground: the player in the black box, turned toward the mouse */
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g, mx, my);
    entityInBox(g, this.game, this.left + 26, this.top + 8, this.left + 75, this.top + 78, 30, 0.0625, mx, my);
  }
}
/** InventoryScreen.extractEntityInInventoryFollowsMouse: the picture of the player (or a mob) drawn into its box */
export function entityInBox(g: Gfx, game: Game, x0: number, y0: number, x1: number, y1: number, size: number, offsetY: number, mx: number, my: number, mob: Mob | null = null) {
  const c = game.guiEntity?.draw(game, mob, x0, y0, x1, y1, size, offsetY, mx, my, g.scale);
  if (c) g.image(c, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
}
/** CraftingScreen: the 3 x 3 grid of a crafting table */
export class CraftingScreen extends RecipeBookScreen {
  constructor(game: Game) {
    const menu = new CraftingMenu(game.survival.host, game.survival.recipes);
    super(game, menu, craftingBook(game, menu));
    this.texture = 'crafting_table'; this.title = game.uiAssets.tr('container.crafting'); this.titleX = 29; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected bookButtonPos(): [number, number] { return [this.left + 5, Math.floor(this.height / 2) - 49]; }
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
/**
 * JukeboxScreen (26.4): a chest that stands on a jukebox; the disc it plays next says so in its tooltip ("Playing next")
 */
export class JukeboxScreen extends ChestScreen {
  constructor(game: Game, menu: ChestMenu, title: string, private playingNext: () => number | null) { super(game, menu, title); }
  protected itemTooltip(st: ItemStack, slot: Slot | null = null): string[] {
    const lines = super.itemTooltip(st, slot), next = slot ? this.playingNext() : null;
    if (slot && next !== null && slot.index === next) lines.push(this.game.uiAssets.tr('record.playingNext'));
    return lines;
  }
}
/** ShulkerBoxScreen */
export class ShulkerBoxScreen extends ContainerScreen {
  constructor(game: Game, menu: ShulkerBoxMenu, title: string) {
    super(game, menu);
    this.texture = 'shulker_box'; this.title = title; this.imageHeight = 167; this.inventoryLabel = game.uiAssets.tr('container.inventory'); this.inventoryLabelY = this.imageHeight - 94;
  }
}
/** DispenserScreen: dispensers and droppers share the picture */
export class DispenserScreen extends ContainerScreen {
  constructor(game: Game, menu: DispenserMenu, title: string) {
    super(game, menu);
    this.texture = 'dispenser'; this.title = title; this.titleX = Math.floor((176 - game.uiAssets.textWidth(title)) / 2); this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
}
/**
 * CrafterScreen: the crafter's grid, where a click on an empty slot switches it off (or on again), the redstone arrow that
 * lights up while it is triggered, and the result it would craft
 */
export class CrafterScreen extends ContainerScreen {
  constructor(game: Game, menu: CrafterMenu, title: string) {
    super(game, menu);
    this.texture = 'crafter'; this.title = title; this.titleX = Math.trunc((176 - game.uiAssets.textWidth(title)) / 2); this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  private get crafter() { return this.menu as CrafterMenu; }
  /** slotClicked: an empty grid slot is switched on or off by a click, or switched on by a number key with something there */
  protected slotClicked(slot: Slot | null, slotId: number, button: number, type: ClickType) {
    const sv = this.game.survival, m = this.crafter;
    if (slot && slot.index < 9 && !slot.get() && !sv.spectator) {
      if (type === 'pickup') { if (m.isSlotDisabled(slot.index)) this.toggle(slot.index, true); else if (!m.carried) this.toggle(slot.index, false); }
      else if (type === 'swap') { const it = sv.inv.items[button]; if (m.isSlotDisabled(slot.index) && it) this.toggle(slot.index, true); }
    }
    super.slotClicked(slot, slotId, button, type);
  }
  /** (the grid may change under the menu: hoppers) */
  tick() { this.crafter.refresh(); }
  /** updateSlotState: with a click a little higher when on */
  private toggle(i: number, enabled: boolean) { this.crafter.setSlotState(i, enabled); this.game.sounds.play('ui.button.click', 0.4, enabled ? 1 : 0.75); }
  protected customSlot(g: Gfx, s: Slot, x: number, y: number): boolean {
    if (s.index >= 9 || !this.crafter.isSlotDisabled(s.index)) return false;
    g.sprite('container/crafter/disabled_slot', x - 1, y - 1, 18, 18);
    return true;
  }
  renderOver(g: Gfx, mx: number, my: number) {
    g.sprite(this.crafter.powered ? 'container/crafter/powered_redstone' : 'container/crafter/unpowered_redstone', Math.trunc(this.width / 2) + 9, Math.trunc(this.height / 2) - 48, 16, 16);
    const h = this.hovered;
    if (h && h.index < 9 && !this.crafter.isSlotDisabled(h.index) && !this.crafter.carried && !h.get() && !this.game.survival.spectator) this.tooltip(g, this.game.uiAssets.tr('gui.togglable_slot'), mx, my);
    const sl = this.hovered; if (sl && sl.index < 9) g.requestCursor('pointer');
  }
}
/** HopperScreen: a shorter window (133 high) */
export class HopperScreen extends ContainerScreen {
  constructor(game: Game, menu: HopperMenu, title: string) {
    super(game, menu);
    this.texture = 'hopper'; this.title = title; this.imageHeight = 133; this.inventoryLabel = game.uiAssets.tr('container.inventory'); this.inventoryLabelY = this.imageHeight - 94;
  }
}
/**
 * HorseInventoryScreen: the saddle and armour slots where the mount has them, the chest slots of a donkey or mule that
 * carries one. (The mount itself is not drawn in its box yet.)
 */
export class HorseInventoryScreen extends ContainerScreen {
  /** `texture`: the background (NautilusInventoryScreen's own) */
  constructor(game: Game, menu: HorseInventoryMenu, title: string, private mount: Mob | null = null, texture = 'horse') {
    super(game, menu);
    this.texture = texture; this.title = title; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    const im = g.a.files[this.texture], m = this.menu as HorseInventoryMenu, left = this.left, top = this.top;
    if (im) g.image(im, left, top, this.imageWidth, this.imageHeight, 0, 0, this.imageWidth, this.imageHeight);
    const sp = g.a.sprites['container/horse/chest_slots'];
    if (m.columns > 0 && sp) g.image(g.a.atlas, left + 79, top + 17, m.columns * 18, 54, sp.x, sp.y, (m.columns * 18 * sp.w) / sp.gw, sp.h);
    if (m.mount.saddleActive()) g.sprite('container/slot', left + 7, top + 17, 18, 18);
    if (m.mount.armorActive()) g.sprite('container/slot', left + 7, top + 35, 18, 18);
    if (this.mount) entityInBox(g, this.game, left + 26, top + 18, left + 78, top + 70, 17, 0.25, mx, my, this.mount);
  }
}
/** AbstractFurnaceScreen: the flame shrinks with the fuel, the arrow fills with the cooking progress */
export class FurnaceScreen extends RecipeBookScreen {
  constructor(game: Game, menu: FurnaceMenu, title: string, texture: string, private sprites: string) {
    super(game, menu, furnaceBook(game, menu, texture === 'blast_furnace' || texture === 'smoker' ? texture : 'furnace'));
    this.texture = texture; this.title = title; this.titleX = Math.floor((176 - game.uiAssets.textWidth(title)) / 2); this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected bookButtonPos(): [number, number] { return [this.left + 20, Math.floor(this.height / 2) - 49]; }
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
/** BrewingStandScreen: the fuel bar, the brewing arrow and the bubbles rising while it brews */
export class BrewingStandScreen extends ContainerScreen {
  constructor(game: Game, menu: BrewingStandMenu, title: string) {
    super(game, menu);
    this.texture = 'brewing_stand'; this.title = title; this.titleX = Math.floor((176 - game.uiAssets.textWidth(title)) / 2); this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected renderBg(g: Gfx) {
    super.renderBg(g);
    const b = (this.menu as BrewingStandMenu).stand, a = g.a, left = this.left, top = this.top;
    const uses = b.uses(), total = b.usesTotal(), fuel = total > 0 ? Math.min(Math.max(Math.ceil((18 * uses) / total), 0), 18) : 0;
    const fs = a.sprites['container/brewing_stand/fuel_length'];
    if (fs && fuel > 0) g.image(a.atlas, left + 60, top + 44, fuel, 4, fs.x, fs.y, (fuel * fs.w) / 18, fs.h);
    const t = b.brew(), tt = b.brewTotal();
    if (t > 0 && tt > 0) {
      const len = Math.trunc(28 * (1 - Math.fround(t / tt))), ps = a.sprites['container/brewing_stand/brew_progress'];
      if (ps && len > 0) g.image(a.atlas, left + 97, top + 16, 9, len, ps.x, ps.y, ps.w, (len * ps.h) / 28);
      const bl = BUBBLES[Math.trunc(t / 2) % 7], bs = a.sprites['container/brewing_stand/bubbles'];
      if (bs && bl > 0) g.image(a.atlas, left + 63, top + 14 + 29 - bl, 12, bl, bs.x, bs.y + ((29 - bl) * bs.h) / 29, bs.w, (bl * bs.h) / 29);
    }
  }
}
/** BrewingStandScreen.BUBBLELENGTHS */
const BUBBLES = [29, 24, 20, 16, 11, 6, 0];
const ENCH_WORDS = 'the elder scrolls klaatu berata niktu xyzzy bless curse light darkness fire air earth water hot dry cold wet ignite snuff embiggen twist shorten stretch fiddle destroy imbue galvanize enchant free limited range of towards inside sphere cube self other ball mental physical grow shrink demon elemental spirit animal creature beast humanoid undead fresh stale phnglui mglwnafh cthulhu rlyeh wgahnagl fhtagn baguette'.split(' ');
/** EnchantmentScreen: the three offers with their level costs and runes, the clue and the price in a tooltip */
export class EnchantmentScreen extends ContainerScreen {
  private names = new LegacyRandom(0n); private mx = 0; private my = 0;
  constructor(game: Game, menu: EnchantmentMenu, title: string) {
    super(game, menu);
    this.texture = 'enchanting_table'; this.title = title; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  private get m() { return this.menu as EnchantmentMenu; }
  /** EnchantmentNames.getRandomName: three or four words of the rune list, cut to the width */
  private randomName(g: Gfx, max: number): string {
    const r = this.names, n = r.nextIntB(2) + 3, words: string[] = [];
    for (let i = 0; i < n; i++) words.push(ENCH_WORDS[r.nextIntB(ENCH_WORDS.length)]);
    let out = '', w = 0;
    for (const ch of words.join(' ')) { const cw = g.a.altWidth(ch); if (w + cw > max) break; out += ch; w += cw; }
    return out;
  }
  render(g: Gfx, mx: number, my: number, now = 0) { this.mx = mx; this.my = my; super.render(g, mx, my, now); }
  protected renderBg(g: Gfx) {
    super.renderBg(g);
    const m = this.m, sv = this.game.survival, inf = sv.creative, left = this.left, top = this.top, gold = m.slotsList.items[1]?.count ?? 0;
    this.names.setSeed(BigInt(m.seed | 0));
    for (let i = 0; i < 3; i++) {
      const lx = left + 60, tx = lx + 20, cost = m.costs[i], y = top + 14 + 19 * i;
      if (cost === 0) { g.sprite('container/enchanting_table/enchantment_slot_disabled', lx, y, 108, 19); continue; }
      const costText = String(cost), tw = 86 - g.a.textWidth(costText), words = this.randomName(g, tw);
      let col = 0x685e4a;
      if ((gold < i + 1 || sv.xpLevel < cost) && !inf) {
        g.sprite('container/enchanting_table/enchantment_slot_disabled', lx, y, 108, 19);
        g.sprite(`container/enchanting_table/level_${i + 1}_disabled`, lx + 1, y + 1, 16, 16);
        g.textAlt(words, tx, top + 16 + 19 * i, (col & 0xfefefe) >> 1);
        col = 0x407f10;
      } else {
        const xx = this.mx - lx, yy = this.my - y;
        if (xx >= 0 && yy >= 0 && xx < 108 && yy < 19) { g.sprite('container/enchanting_table/enchantment_slot_highlighted', lx, y, 108, 19); g.requestCursor('pointer'); col = 0xffff80; }
        else g.sprite('container/enchanting_table/enchantment_slot', lx, y, 108, 19);
        g.sprite(`container/enchanting_table/level_${i + 1}`, lx + 1, y + 1, 16, 16);
        g.textAlt(words, tx, top + 16 + 19 * i, col);
        col = 0x80ff20;
      }
      g.text(costText, tx + 86 - g.a.textWidth(costText), top + 16 + 19 * i + 7, col);
    }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    for (let i = 0; i < 3; i++) {
      const xx = mx - (this.left + 60), yy = my - (this.top + 14 + 19 * i);
      // (MultiPlayerGameMode.handleInventoryButtonClick: the click goes to the server)
      if (xx >= 0 && yy >= 0 && xx < 108 && yy < 19 && !this.game.survival.spectator && this.m.clickButton(i)) { this.game.remote?.boxes.button(this.m, i); return true; }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    super.renderOver(g, mx, my, now);
    const m = this.m, sv = this.game.survival, E = sv.ench, a = this.game.uiAssets, gold = m.slotsList.items[1]?.count ?? 0;
    for (let i = 0; i < 3; i++) {
      const id = m.enchantClue[i], lv = m.levelClue[i], need = i + 1, x = mx - this.left - 60, y = my - this.top - 14 - 19 * i;
      if (!id || !(x >= -1 && x < 108 + 1 && y >= -1 && y < 17 + 1) || m.costs[i] <= 0 || lv < 0) continue;
      const full = '§7' + a.tr(E.name(id)) + (lv !== 1 || E.maxLevel(id) !== 1 ? ' ' + a.tr('enchantment.level.' + lv) : '') + '§f';
      const lines = ['§f' + a.tr('container.enchant.clue', full)];
      if (!sv.creative) {
        lines.push('');
        if (sv.xpLevel < m.costs[i]) lines.push('§c' + a.tr('container.enchant.level.requirement', m.costs[i]));
        else {
          lines.push((gold >= need ? '§7' : '§c') + (need === 1 ? a.tr('container.enchant.lapis.one') : a.tr('container.enchant.lapis.many', need)));
          lines.push('§7' + (need === 1 ? a.tr('container.enchant.level.one') : a.tr('container.enchant.level.many', need)));
        }
      }
      g.tooltip(lines, mx, my);
      break;
    }
  }
}
/** a button of the beacon screen: a power (of a tier, primary or not), the second level of the primary, done or cancel */
interface BeaconButton { x: number; y: number; kind: 'power' | 'upgrade' | 'confirm' | 'cancel'; effect: string; primary: boolean; tier: number }
/**
 * BeaconScreen: the primary powers of the first three tiers, the secondary of the fourth (regeneration, or the primary at
 * level II), the payment slot with the items it takes, and done and cancel
 */
export class BeaconScreen extends ContainerScreen {
  private primary: string | null; private secondary: string | null;
  constructor(game: Game, menu: BeaconMenu) {
    super(game, menu);
    this.texture = 'beacon'; this.imageWidth = 230; this.imageHeight = 219;
    this.primary = menu.acc.primary(); this.secondary = menu.acc.secondary();
  }
  private get m() { return this.menu as BeaconMenu; }
  /** the menu's listener: the powers the beacon has, when its data comes (dataChanged) */
  dataChanged() { this.primary = this.m.acc.primary(); this.secondary = this.m.acc.secondary(); }
  /** BeaconScreen.init: the buttons where the game puts them */
  private buttons(): BeaconButton[] {
    const l = this.left, t = this.top, out: BeaconButton[] = [];
    for (let tier = 0; tier <= 2; tier++) {
      const n = BEACON_EFFECTS[tier].length, total = n * 22 + (n - 1) * 2;
      for (let c = 0; c < n; c++) out.push({ x: l + 76 + c * 24 - Math.trunc(total / 2), y: t + 22 + tier * 25, kind: 'power', effect: BEACON_EFFECTS[tier][c], primary: true, tier });
    }
    const n = BEACON_EFFECTS[3].length + 1, total = n * 22 + (n - 1) * 2;
    for (let c = 0; c < n - 1; c++) out.push({ x: l + 167 + c * 24 - Math.trunc(total / 2), y: t + 47, kind: 'power', effect: BEACON_EFFECTS[3][c], primary: false, tier: 3 });
    out.push({ x: l + 167 + (n - 1) * 24 - Math.trunc(total / 2), y: t + 47, kind: 'upgrade', effect: this.primary ?? '', primary: false, tier: 3 });
    out.push({ x: l + 164, y: t + 107, kind: 'confirm', effect: '', primary: false, tier: 0 });
    out.push({ x: l + 190, y: t + 107, kind: 'cancel', effect: '', primary: false, tier: 0 });
    return out;
  }
  /** updateStatus: a power of a tier the pyramid reaches; the upgrade only once there is a primary; done needs a payment */
  private state(b: BeaconButton): { visible: boolean; active: boolean; selected: boolean } {
    const levels = this.m.levels;
    if (b.kind === 'confirm') return { visible: true, active: this.m.hasPayment() && !!this.primary, selected: false };
    if (b.kind === 'cancel') return { visible: true, active: true, selected: false };
    if (b.kind === 'upgrade' && !this.primary) return { visible: false, active: false, selected: false };
    return { visible: true, active: b.tier < levels, selected: b.effect === (b.primary ? this.primary : this.secondary) };
  }
  private at(mx: number, my: number): BeaconButton | null { for (const b of this.buttons()) if (mx >= b.x && my >= b.y && mx < b.x + 22 && my < b.y + 22 && this.state(b).visible) return b; return null; }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g);
    const l = this.left, t = this.top, hud = this.game.hud;
    for (const [id, x] of [['netherite_ingot', 20], ['emerald', 41], ['diamond', 63], ['gold_ingot', 86], ['iron_ingot', 108]] as [string, number][]) hud.stack(g, { id, count: 1 }, l + x, t + 109);
    const hover = this.at(mx, my);
    for (const b of this.buttons()) {
      const st = this.state(b); if (!st.visible) continue;
      g.sprite(!st.active ? 'container/beacon/button_disabled' : st.selected ? 'container/beacon/button_selected' : b === hover ? 'container/beacon/button_highlighted' : 'container/beacon/button', b.x, b.y, 22, 22);
      const icon = b.kind === 'confirm' ? 'container/beacon/confirm' : b.kind === 'cancel' ? 'container/beacon/cancel' : 'mob_effect/' + b.effect;
      g.sprite(icon, b.x + 2, b.y + 2, 18, 18);
      if (b === hover && st.active) g.requestCursor('pointer');
    }
  }
  /** BeaconScreen.extractLabels: the two headings only */
  protected renderLabels(g: Gfx) {
    const a = this.game.uiAssets;
    g.centered(a.tr('block.minecraft.beacon.primary'), this.left + 62, this.top + 10, 0xe0e0e0);
    g.centered(a.tr('block.minecraft.beacon.secondary'), this.left + 169, this.top + 10, 0xe0e0e0);
  }
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    super.renderOver(g, mx, my, now);
    const b = this.at(mx, my), a = this.game.uiAssets; if (!b) return;
    // (the buttons' Tooltip.create: under the button, MenuTooltipPositioner)
    g.widgetTooltip([b.kind === 'confirm' ? a.tr('gui.done') : b.kind === 'cancel' ? a.tr('gui.cancel') : a.tr('effect.minecraft.' + b.effect) + (b.kind === 'upgrade' ? ' II' : '')], mx, my, b.x, b.y, 22, 22);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    const b = button === LEFT ? this.at(mx, my) : null;
    if (b && this.state(b).active && !this.game.survival.spectator) {
      uiSound.click();
      if (b.kind === 'cancel') this.ui.close();
      // BeaconConfirmButton: ServerboundSetBeaconPacket, then the menu closes
      // (on a server: ServerboundSetBeaconPacket, then the menu closes)
      else if (b.kind === 'confirm') { if (this.game.remote && this.m.remoteId !== undefined) this.game.remote.boxes.setBeacon(this.primary, this.secondary); else this.m.updateEffects(this.primary, this.secondary); this.ui.close(); }
      else if (!this.state(b).selected) {
        if (b.primary) { this.primary = b.effect; if (this.secondary !== b.effect) this.secondary = null; }
        else this.secondary = b.effect;
      }
      return true;
    }
    return super.mouseDown(mx, my, button, dbl);
  }
}
/** AnvilScreen: the name field, the cost of the work (red when too dear), the cross when nothing can come of the two items */
export class AnvilScreen extends ContainerScreen {
  private name!: TextField;
  constructor(game: Game, menu: AnvilMenu, title: string) {
    super(game, menu);
    this.texture = 'anvil'; this.title = title; this.titleX = 60; this.inventoryLabel = game.uiAssets.tr('container.inventory');
    // AnvilScreen.slotChanged: a new or changed first item puts its name in the field
    menu.firstChanged = (it) => { this.name.setValue(it ? this.hoverName(it) : ''); this.name.active = !!it; this.name.setFocused(true); };
  }
  private get m() { return this.menu as AnvilMenu; }
  private hoverName(s: ItemStack) { return s.name ?? this.game.stackName(s); }
  init() {
    super.init();
    const old = this.name?.value ?? '', it = this.m.inputs.items[0];
    // AnvilScreen.onNameChanged: the item's own name typed back counts as no name
    this.name = this.add(new TextField(this.left + 62, this.top + 24, 103, 12, (v) => {
      const s = this.m.inputs.items[0]; if (!s) return;
      const name = s.name === undefined && v === this.hoverName(s) ? '' : v;
      if (this.m.setItemName(name)) this.game.remote?.boxes.rename(this.m, name);
    }));
    this.name.bordered = false; this.name.maxLength = 50; this.name.textColor = 0xffffff; this.name.canLoseFocus = false;
    this.name.setValue(old); this.name.active = !!it; this.name.setFocused(true);
  }
  keyDown(e: KeyboardEvent): boolean {
    // the field takes every key but Escape while it can be typed in (AnvilScreen.keyPressed)
    if (e.code === 'Escape') return super.keyDown(e);
    if (this.name.keyDown(e) || this.name.active) return true;
    return super.keyDown(e);
  }
  protected renderBg(g: Gfx) {
    super.renderBg(g);
    const m = this.m, left = this.left, top = this.top;
    g.sprite(m.inputs.items[0] ? 'container/anvil/text_field' : 'container/anvil/text_field_disabled', left + 59, top + 20, 110, 16);
    if ((m.inputs.items[0] || m.inputs.items[1]) && !m.result.items[0]) g.sprite('container/anvil/error', left + 99, top + 45, 28, 21);
  }
  protected renderLabels(g: Gfx) {
    super.renderLabels(g);
    const m = this.m, sv = this.game.survival, a = this.game.uiAssets, cost = m.cost;
    if (cost <= 0) return;
    let col = 0x80ff20, line: string | null;
    if (cost >= 40 && !sv.creative) { line = a.tr('container.repair.expensive'); col = 0xff6060; }
    else if (!m.result.items[0]) line = null;
    else { line = a.tr('container.repair.cost', cost); if (!m.slots[2].mayPickup()) col = 0xff6060; }
    if (!line) return;
    const tx = this.imageWidth - 8 - a.textWidth(line) - 2;
    g.fill(this.left + tx - 2, this.top + 67, this.imageWidth - 8 - (tx - 2), 12, 0x4f000000);
    g.text(line, this.left + tx, this.top + 69, col);
  }
}
/** GrindstoneScreen: the cross when the two items cannot be ground together */
/** the canvases of the maps the cartography table shows, made again when the map changed */
const mapCanvases = new WeakMap<MapData, { canvas: HTMLCanvasElement; version: number }>();
/** CartographyTableScreen: the map as the result will be (zoomed out, two copies, locked), and an error where it cannot be */
export class CartographyScreen extends ContainerScreen {
  constructor(game: Game, menu: CartographyMenu, title: string) {
    super(game, menu);
    this.texture = 'cartography_table'; this.title = title; this.titleY = 4; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g, mx, my);
    const m = this.menu as CartographyMenu, map = m.inputs.items[0], add = m.inputs.items[1], G = this.game, x0 = this.left, y0 = this.top;
    const dup = add?.id === 'map', scaling = add?.id === 'paper', locking = add?.id === 'glass_pane';
    const d = map ? G.maps.of(map) : null; let locked = false;
    if (d && map) {
      if (d.locked) { locked = true; if (scaling || locking) g.sprite('container/cartography_table/error', x0 + 35, y0 + 31, 28, 21); }
      if (scaling && (!G.survival.items.inTag(map.id, 'extendable_maps') || d.scale >= 4)) { locked = true; g.sprite('container/cartography_table/error', x0 + 35, y0 + 31, 28, 21); }
    }
    if (scaling && !locked) { g.sprite('container/cartography_table/scaled_map', x0 + 67, y0 + 13, 66, 66); this.drawMap(g, d, x0 + 85, y0 + 31, 0.226); }
    else if (dup) {
      g.sprite('container/cartography_table/duplicated_map', x0 + 83, y0 + 13, 50, 66); this.drawMap(g, d, x0 + 86, y0 + 16, 0.34);
      g.sprite('container/cartography_table/duplicated_map', x0 + 67, y0 + 29, 50, 66); this.drawMap(g, d, x0 + 70, y0 + 32, 0.34);
    } else if (locking) {
      g.sprite('container/cartography_table/map', x0 + 67, y0 + 13, 66, 66); this.drawMap(g, d, x0 + 71, y0 + 17, 0.45);
      g.sprite('container/cartography_table/locked', x0 + 118, y0 + 60, 10, 14);
    } else { g.sprite('container/cartography_table/map', x0 + 67, y0 + 13, 66, 66); this.drawMap(g, d, x0 + 71, y0 + 17, 0.45); }
  }
  /** GuiGraphics.map: the picture, and the marks that show on a frame (their sprites upside down, as the game draws them) */
  private drawMap(g: Gfx, d: MapData | null, x: number, y: number, scale: number) {
    if (!d) return;
    let c = mapCanvases.get(d);
    if (!c) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128; c = { canvas, version: -1 }; mapCanvases.set(d, c); }
    if (c.version !== d.version) { const cx = c.canvas.getContext('2d')!, img = cx.createImageData(128, 128); img.data.set(this.game.maps.pixels(d)); cx.putImageData(img, 0, 0); c.version = d.version; }
    const ctx = g.ctx; ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale); ctx.drawImage(c.canvas, 0, 0, 128, 128);
    const look = this.game.maps.look(d.id);
    for (const e of look?.decorations ?? []) {
      if (!e.frame) continue;
      const im = entityImage(e.sprite); if (!im) continue;
      ctx.save(); ctx.translate(e.x / 2 + 64, e.y / 2 + 64); ctx.rotate((e.rot * 22.5 * Math.PI) / 180); ctx.scale(4, 4); ctx.translate(-0.125, 0.125); ctx.scale(1, -1);
      ctx.drawImage(im, -1, -1, 2, 2); ctx.restore();
    }
    ctx.restore();
  }
}
export class GrindstoneScreen extends ContainerScreen {
  constructor(game: Game, menu: GrindstoneMenu, title: string) {
    super(game, menu);
    this.texture = 'grindstone'; this.title = title; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  protected renderBg(g: Gfx) {
    super.renderBg(g);
    const m = this.menu as GrindstoneMenu;
    if ((m.inputs.items[0] || m.inputs.items[1]) && !m.result.items[0]) g.sprite('container/grindstone/error', this.left + 92, this.top + 31, 28, 21);
  }
}
/** CyclingSlotBackground: the outlines an empty slot shows, one after the other every 30 ticks, fading over 4 */
class CyclingSlot {
  private icons: string[] = []; private tickN = 0; private index = 0;
  constructor(private slot: number) {}
  tick(icons: string[]) {
    if (icons.join() !== this.icons.join()) { this.icons = icons; this.index = 0; }
    if (this.icons.length && ++this.tickN % 30 === 0) this.index = (this.index + 1) % this.icons.length;
  }
  render(g: Gfx, menu: Menu, left: number, top: number, partial: number) {
    const s = menu.slots[this.slot]; if (!this.icons.length || s.get()) return;
    const fade = this.icons.length > 1 && this.tickN >= 30 ? Math.min((this.tickN % 30) + partial, 4) / 4 : 1, c = g.ctx;
    const icon = (name: string, a: number) => { c.save(); c.globalAlpha = a; g.sprite(name, left + s.x, top + s.y, 16, 16); c.restore(); };
    if (fade < 1) icon(this.icons[(((this.index - 1) % this.icons.length) + this.icons.length) % this.icons.length], 1 - fade);
    icon(this.icons[this.index], fade);
  }
}
/** SmithingTemplateItem: the outlines of the base and addition slots by template */
const SLOT = (n: string) => 'container/slot/' + n;
const TRIM_BASE = ['helmet', 'chestplate', 'leggings', 'boots'].map(SLOT), TRIM_ADD = ['ingot', 'redstone_dust', 'lapis_lazuli', 'quartz', 'diamond', 'emerald', 'amethyst_shard'].map(SLOT);
const NETHERITE_BASE = ['helmet', 'sword', 'chestplate', 'pickaxe', 'leggings', 'axe', 'boots', 'hoe', 'shovel', 'nautilus_armor', 'spear'].map(SLOT), NETHERITE_ADD = [SLOT('ingot')];
/** SmithingScreen: the outlines of what each slot takes, the crossed arrow, an armour stand that shows the result */
export class SmithingScreen extends ContainerScreen {
  private cycling = [new CyclingSlot(0), new CyclingSlot(1), new CyclingSlot(2)];
  constructor(game: Game, menu: SmithingMenu, title: string) {
    super(game, menu);
    this.texture = 'smithing'; this.title = title; this.titleX = 44; this.titleY = 15; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  private get m() { return this.menu as SmithingMenu; }
  /** the template in its slot: 'netherite_upgrade', 'armor_trim' or null */
  private template(): string | null { const t = this.m.inputs.items[0]; return !t || !t.id.endsWith('_smithing_template') ? null : t.id === 'netherite_upgrade_smithing_template' ? 'netherite_upgrade' : 'armor_trim'; }
  tick() {
    super.tick();
    const t = this.template();
    this.cycling[0].tick([SLOT('smithing_template_armor_trim'), SLOT('smithing_template_netherite_upgrade')]);
    this.cycling[1].tick(t === 'netherite_upgrade' ? NETHERITE_BASE : t ? TRIM_BASE : []);
    this.cycling[2].tick(t === 'netherite_upgrade' ? NETHERITE_ADD : t ? TRIM_ADD : []);
  }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g, mx, my);
    const left = this.left, top = this.top;
    if (this.m.hasRecipeError) g.sprite('container/smithing/error', left + 65, top + 46, 28, 21);
    for (const c of this.cycling) c.render(g, this.menu, left, top, this.game.partialTick);
    const c = this.game.guiEntity?.drawArmorStand(this.game, this.m.result.items[0], left + 121, top + 20, left + 161, top + 80, g.scale);
    if (c) g.image(c, left + 121, top + 20, 40, 60, 0, 0, c.width, c.height);
  }
  /** SmithingScreen.extractOnboardingTooltips: what is missing, what a slot wants, why nothing comes of it */
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    super.renderOver(g, mx, my, now);
    const tr = this.game.uiAssets.tr.bind(this.game.uiAssets), left = this.left, top = this.top, t = this.template(), hov = this.hovered;
    let tip: string | null = null;
    if (this.m.hasRecipeError && mx >= left + 65 - 1 && mx < left + 65 + 28 + 1 && my >= top + 46 - 1 && my < top + 46 + 21 + 1) tip = tr('container.upgrade.error_tooltip');
    if (hov) {
      if (!this.m.inputs.items[0]) { if (hov.index === 0) tip = tr('container.upgrade.missing_template_tooltip'); }
      else if (t && !hov.get()) {
        if (hov.index === 1) tip = tr('item.minecraft.smithing_template.' + t + '.base_slot_description');
        else if (hov.index === 2) tip = tr('item.minecraft.smithing_template.' + t + '.additions_slot_description');
      }
    }
    if (tip) this.tooltip(g, g.wrap(tip, 115), mx, my);
  }
}
/** StonecutterScreen: the recipes for the input, four in a row and three rows at a time, with a scroller */
export class StonecutterScreen extends ContainerScreen {
  private scrollOffs = 0; private scrolling = false; private startIndex = 0; private displayRecipes = false;
  constructor(game: Game, menu: StonecutterMenu, title: string) {
    super(game, menu);
    this.texture = 'stonecutter'; this.title = title; this.titleY = 5; this.inventoryLabel = game.uiAssets.tr('container.inventory');
    // containerChanged
    menu.listener = () => { this.displayRecipes = menu.hasInputItem(); this.scrollOffs = 0; this.startIndex = 0; };
  }
  private get m() { return this.menu as StonecutterMenu; }
  private scrollBarActive() { return this.displayRecipes && this.m.recipesForInput.length > 12; }
  private offscreenRows() { return Math.trunc((this.m.recipesForInput.length + 4 - 1) / 4) - 3; }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g, mx, my);
    const left = this.left, top = this.top, m = this.m, sy = Math.trunc(41 * this.scrollOffs);
    g.sprite(this.scrollBarActive() ? 'container/stonecutter/scroller' : 'container/stonecutter/scroller_disabled', left + 119, top + 15 + sy, 12, 15);
    if (!this.displayRecipes) return;
    const x = left + 52, y = top + 14, end = this.startIndex + 12;
    // extractButtons, then extractRecipes
    for (let i = this.startIndex; i < end && i < m.recipesForInput.length; i++) {
      const k = i - this.startIndex, px = x + (k % 4) * 16, py = y + Math.trunc(k / 4) * 18 + 2;
      const sprite = i === m.selected ? 'recipe_selected' : mx >= px && my >= py && mx < px + 16 && my < py + 18 ? 'recipe_highlighted' : 'recipe';
      g.sprite('container/stonecutter/' + sprite, px, py - 1, 16, 18);
    }
    for (let i = this.startIndex; i < end && i < m.recipesForInput.length; i++) {
      const k = i - this.startIndex, px = x + (k % 4) * 16, py = y + Math.trunc(k / 4) * 18 + 2;
      this.game.hud.stack(g, { ...m.recipesForInput[i].result, count: 1 }, px, py);
    }
  }
  /** extractTooltip: the name of the recipe's result under the pointer */
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    super.renderOver(g, mx, my, now);
    if (!this.displayRecipes || this.m.carried) return;
    const x = this.left + 52, y = this.top + 14, list = this.m.recipesForInput;
    for (let i = this.startIndex; i < this.startIndex + 12 && i < list.length; i++) {
      const k = i - this.startIndex, px = x + (k % 4) * 16, py = y + Math.trunc(k / 4) * 18 + 2;
      // (26.4: the recipe's button has the item's tooltip, Tooltip.createForItem)
      if (mx >= px && mx < px + 16 && my >= py && my < py + 18) g.itemTooltip(this.itemTooltip(list[i].result), mx, my, null, tooltipStyle(list[i].result), !list[i].result.noSplit);
    }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (this.displayRecipes && button === LEFT) {
      const x = this.left + 52, y = this.top + 14;
      for (let i = this.startIndex; i < this.startIndex + 12; i++) {
        const k = i - this.startIndex, dx = mx - (x + (k % 4) * 16), dy = my - (y + Math.trunc(k / 4) * 18);
        if (dx >= 0 && dy >= 0 && dx < 16 && dy < 18 && this.m.clickMenuButton(i)) { this.game.sounds.play('ui.stonecutter.select_recipe', 0.25, 1); this.game.remote?.boxes.button(this.m, i); return true; }
      }
      const sx = this.left + 119, sy = this.top + 9;
      if (mx >= sx && mx < sx + 12 && my >= sy && my < sy + 54) this.scrolling = true;
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  mouseMove(mx: number, my: number) {
    if (this.scrolling && this.scrollBarActive()) {
      const y0 = this.top + 14, y1 = y0 + 54;
      this.scrollOffs = Math.min(Math.max(Math.fround((my - y0 - 7.5) / (y1 - y0 - 15)), 0), 1);
      this.startIndex = Math.trunc(this.scrollOffs * this.offscreenRows() + 0.5) * 4;
    }
    super.mouseMove(mx, my);
  }
  mouseUp(mx: number, my: number, button = 0): boolean { this.scrolling = false; return super.mouseUp(mx, my, button); }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    if (super.mouseScrolled(mx, my, sx, sy)) return true;
    if (this.scrollBarActive()) {
      const rows = this.offscreenRows();
      this.scrollOffs = Math.min(Math.max(this.scrollOffs - Math.fround(sy / rows), 0), 1);
      this.startIndex = Math.trunc(this.scrollOffs * rows + 0.5) * 4;
    }
    return true;
  }
}
/** LoomScreen: the patterns there are for the banner, dye and pattern item, four by four with a scroller, and the result */
export class LoomScreen extends ContainerScreen {
  private scrollOffs = 0; private scrolling = false; private startRow = 0;
  private displayPatterns = false; private hasMaxPatterns = false;
  /** the patterns of the result, for its picture (null: none) */
  private resultPatterns: { pattern: string; color: string }[] | null = null;
  private bannerStack: ItemStack | null = null; private dyeStack: ItemStack | null = null; private patternStack: ItemStack | null = null;
  constructor(game: Game, menu: LoomMenu, title: string) {
    super(game, menu);
    this.texture = 'loom'; this.title = title; this.titleY = 4; this.inventoryLabel = game.uiAssets.tr('container.inventory');
    menu.listener = () => this.containerChanged();
  }
  private get m() { return this.menu as LoomMenu; }
  private totalRowCount() { return Math.ceil(this.m.selectable.length / 4); }
  private scrollBarActive() { return this.displayPatterns && this.m.selectable.length > 16; }
  /** containerChanged */
  private containerChanged() {
    const m = this.m, it = this.game.survival.items, result = m.resultSlot.get();
    this.resultPatterns = result ? result.patterns ?? [] : null;
    const banner = m.bannerSlot.get(), dye = m.dyeSlot.get(), pat = m.patternSlot.get();
    this.hasMaxPatterns = (banner?.patterns?.length ?? 0) >= 6;
    if (this.hasMaxPatterns) this.resultPatterns = null;
    const matches = (a: ItemStack | null, b: ItemStack | null) => (!a && !b) || (it.same(a, b) && a!.count === b!.count);
    if (!matches(banner, this.bannerStack) || !matches(dye, this.dyeStack) || !matches(pat, this.patternStack)) this.displayPatterns = !!banner && !!dye && !this.hasMaxPatterns && m.selectable.length > 0;
    if (this.startRow >= this.totalRowCount()) { this.startRow = 0; this.scrollOffs = 0; }
    this.bannerStack = banner ? it.copy(banner) : null; this.dyeStack = dye ? it.copy(dye) : null; this.patternStack = pat ? it.copy(pat) : null;
  }
  private patternKey(p: string) { return this.game.survival.gameData.bannerPatterns?.[p]?.key ?? 'block.minecraft.banner.' + p; }
  private patternTex(p: string) { return this.game.survival.gameData.bannerPatterns?.[p]?.asset ?? p; }
  protected renderBg(g: Gfx, mx = 0, my = 0) {
    super.renderBg(g, mx, my);
    const left = this.left, top = this.top, m = this.m, sy = Math.trunc(41 * this.scrollOffs), sx = left + 119, sTop = top + 13;
    g.sprite(this.scrollBarActive() ? 'container/loom/scroller' : 'container/loom/scroller_disabled', sx, sTop + sy, 12, 15);
    if (mx >= sx && mx < sx + 12 && my >= sTop && my < sTop + 56) g.requestCursor(this.scrollBarActive() ? (this.scrolling ? 'ns-resize' : 'pointer') : 'not-allowed');
    const result = m.resultSlot.get();
    if (this.resultPatterns && !this.hasMaxPatterns && result) {
      // GuiBannerResultRenderer: the flag of the result, its colour that of the banner item
      const pic = bannerFlag(DYE[result.id.replace(/_banner$/, '')] ?? 0xffffff, this.resultPatterns.map((l) => ({ tex: this.patternTex(l.pattern), color: DYE[l.color] ?? 0xffffff })));
      if (pic) g.image(pic, left + 141, top + 8, 20, 40, 0, 0, 20, 40);
    } else if (this.hasMaxPatterns) g.sprite('container/loom/error', left + m.resultSlot.x - 5, top + m.resultSlot.y - 5, 26, 26);
    if (!this.displayPatterns) return;
    const x = left + 60, y = top + 13, list = m.selectable;
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
      const index = (row + this.startRow) * 4 + col; if (index >= list.length) return;
      const px = x + col * 14, py = y + row * 14, over = mx >= px && my >= py && mx < px + 14 && my < py + 14;
      let sprite = 'pattern';
      if (index === m.selected) sprite = 'pattern_selected';
      else if (over) { sprite = 'pattern_highlighted'; g.requestCursor('pointer'); }
      g.sprite('container/loom/' + sprite, px, py, 14, 14);
      // extractBannerOnButton: a five by ten picture of the pattern in white on grey
      g.fill(px + 4, py + 2, 5, 10, 0xff000000 | DYE.gray);
      const im = entityImage('banner/' + this.patternTex(list[index]));
      if (im) g.image(im, px + 4, py + 2, 5, 10, 0, 1, 21, 40);
    }
  }
  /** the name of the pattern under the pointer, in the colour of the dye */
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    super.renderOver(g, mx, my, now);
    if (!this.displayPatterns || this.m.carried) return;
    const x = this.left + 60, y = this.top + 13, list = this.m.selectable, dye = this.dyeStack ? this.game.itemData.get(this.dyeStack.id, 'dye') : null;
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
      const index = (row + this.startRow) * 4 + col; if (index >= list.length) return;
      const px = x + col * 14, py = y + row * 14;
      if (index !== this.m.selected && mx >= px && my >= py && mx < px + 14 && my < py + 14) this.tooltip(g, [this.game.uiAssets.tr(this.patternKey(list[index]) + '.' + String(dye ?? 'white').replace(/^minecraft:/, ''))], mx, my);
    }
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (this.displayPatterns) {
      const xo = this.left + 60, yo = this.top + 13;
      for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
        const dx = mx - (xo + col * 14), dy = my - (yo + row * 14), index = (row + this.startRow) * 4 + col;
        if (dx >= 0 && dy >= 0 && dx < 14 && dy < 14 && !this.game.survival.spectator && this.m.clickMenuButton(index)) { this.game.sounds.play('ui.loom.select_pattern', 0.25, 1); this.game.remote?.boxes.button(this.m, index); return true; }
      }
      const sx = this.left + 119, sy = this.top + 9;
      if (mx >= sx && mx < sx + 12 && my >= sy && my < sy + 56) this.scrolling = true;
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  mouseMove(mx: number, my: number) {
    const off = this.totalRowCount() - 4;
    if (this.scrolling && this.displayPatterns && off > 0) {
      const y0 = this.top + 13, y1 = y0 + 56;
      this.scrollOffs = Math.min(Math.max(Math.fround((my - y0 - 7.5) / (y1 - y0 - 15)), 0), 1);
      this.startRow = Math.max(Math.trunc(this.scrollOffs * off + 0.5), 0);
    }
    super.mouseMove(mx, my);
  }
  mouseUp(mx: number, my: number, button = 0): boolean { this.scrolling = false; return super.mouseUp(mx, my, button); }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    if (super.mouseScrolled(mx, my, sx, sy)) return true;
    const off = this.totalRowCount() - 4;
    if (this.displayPatterns && off > 0) {
      this.scrollOffs = Math.min(Math.max(this.scrollOffs - Math.fround(sy / off), 0), 1);
      this.startRow = Math.max(Math.trunc(this.scrollOffs * off + 0.5), 0);
    }
    return true;
  }
}
/** MerchantScreen: the list of offers (seven at a time), the payment slots, the experience bar of the villager's level */
export class MerchantScreen extends ContainerScreen {
  /** the trade picked last (MerchantScreen.selectedOfferIndex, hasSelectedTrade: the repeat key picks it again) */
  private selected = 0; private hasSelectedTrade = false;
  /**
   * 26.4: the offers are buttons of 88 by 20 in a ScrollableLayout 139 high at (5, 18), scrolled by the pixel (20 a notch,
   * the villager's own scroller of 27 on the right, dragged by how far the pointer moves)
   */
  private scroll = 0; private dragging = false; private dragY = 0;
  constructor(game: Game, menu: MerchantMenu, title: string) {
    super(game, menu);
    this.texture = 'villager'; this.title = title; this.imageWidth = 276; this.imageHeight = 166; this.inventoryLabel = game.uiAssets.tr('container.inventory');
  }
  private get m() { return this.menu as MerchantMenu; }
  private maxScroll() { return Math.max(0, this.m.offers.length * 20 - 139); }
  private setScroll(v: number) { this.scroll = Math.min(Math.max(v, 0), this.maxScroll()); }
  /** AbstractScrollArea.scrollBarY with the scroller's fixed height */
  private scrollerY() { const max = this.maxScroll(), y = this.top + 18; return max === 0 ? y : Math.max(y, Math.trunc((Math.trunc(this.scroll) * (139 - 27)) / max) + y); }
  private overList(mx: number, my: number) { return mx >= this.left + 5 && mx < this.left + 5 + 95 && my >= this.top + 18 && my < this.top + 18 + 139; }
  private overScrollbar(mx: number, my: number) { const x = this.left + 94; return mx >= x && mx <= x + 6 && my >= this.top + 18 && my < this.top + 18 + 139; }
  /** the offer under the pointer, or -1 */
  private offerAt(mx: number, my: number): number {
    if (!this.overList(mx, my) || mx >= this.left + 5 + 88) return -1;
    const i = Math.floor((my - (this.top + 18 - Math.trunc(this.scroll))) / 20);
    return i >= 0 && i < this.m.offers.length ? i : -1;
  }
  /** tradesChanged: the scroll kept, a choice past the end goes back to the first */
  private offersSeen: unknown = null;
  private checkOffers() {
    const offers = this.m.offers; if (offers === this.offersSeen) return;
    this.offersSeen = offers; this.setScroll(this.scroll); if (this.selected >= offers.length) this.selected = 0;
  }
  protected renderBg(g: Gfx) {
    this.checkOffers();
    const im = g.a.files[this.texture], left = this.left, top = this.top, offers = this.m.offers;
    if (im) g.image(im, left, top, 276, 166, 0, 0, 276, 166);
    if (offers.length && this.selected >= 0 && this.selected < offers.length && offers[this.selected].uses >= offers[this.selected].maxUses) g.sprite('container/villager/out_of_stock', left + 83 + 99, top + 35, 28, 21);
  }
  protected renderLabels(g: Gfx) {
    const a = this.game.uiAssets, lv = this.m.villager.level, left = this.left, top = this.top;
    const t = lv > 0 && lv <= 5 && this.showProgressBar() ? a.tr('merchant.title', this.title, a.tr('merchant.level.' + lv)) : this.title;
    g.text(t, left + 49 + 138 - Math.trunc(a.textWidth(t) / 2), top + 6, 0x404040, false);
    g.text(this.inventoryLabel ?? '', left + 107, top + this.inventoryLabelY, 0x404040, false);
    const tl = a.tr('merchant.trades');
    g.text(tl, left + 5 - Math.trunc(a.textWidth(tl) / 2) + 48, top + 6, 0x404040, false);
  }
  /** Villager.showProgressBar: a merchant with levels */
  private showProgressBar() { return this.m.villager.showProgressBar; }
  renderOver(g: Gfx, mx: number, my: number, now: number) {
    const offers = this.m.offers, left = this.left, top = this.top, hud = this.game.hud;
    if (offers.length) {
      // ScrollableLayout.Container: the buttons cut to the list, then its scroller
      const c = g.ctx, y0 = top + 18 - Math.trunc(this.scroll), hovered = this.offerAt(mx, my);
      c.save(); c.beginPath(); c.rect(left + 5, top + 18, 95, 139); c.clip();
      offers.forEach((o, i) => {
        const by = y0 + i * 20; if (by + 20 < top + 18 || by > top + 18 + 139) return;
        g.sprite(i === hovered ? 'widget/button_highlighted' : 'widget/button', left + 5, by, 88, 20);
        const dy = by + 1, base = o.a, cost = { ...o.a, count: costA(o, this.game.survival.items) }, x1 = left + 5 + 5;
        // extractAndDecorateCostA: a lowered price shows the old one struck through
        if (base.count === cost.count) hud.stack(g, cost, x1, dy);
        else {
          hud.stack(g, { ...cost, count: 1 }, x1, dy);
          g.right(String(base.count), x1 + 17, dy + 9);
          g.right(String(cost.count), x1 + 14 + 17, dy + 9);
          g.sprite('container/villager/discount_strikethrough', x1 + 7, dy + 12, 9, 2);
        }
        if (o.b) hud.stack(g, o.b, left + 5 + 35, dy);
        g.sprite(o.uses >= o.maxUses ? 'container/villager/trade_arrow_out_of_stock' : 'container/villager/trade_arrow', left + 5 + 35 + 20, dy + 3, 10, 9);
        hud.stack(g, o.result, left + 5 + 68, dy);
      });
      c.restore();
      // AbstractScrollArea.extractScrollbar: the villager's scroller, or its disabled one when there is nothing to scroll
      const sx = left + 94;
      if (this.maxScroll() === 0) { g.sprite('container/villager/scroller_disabled', sx, top + 18, 6, 27); if (this.overScrollbar(mx, my)) g.requestCursor('not-allowed'); }
      else { g.sprite('container/villager/scroller', sx, this.scrollerY(), 6, 27); if (this.overScrollbar(mx, my)) g.requestCursor(this.dragging ? 'ns-resize' : 'pointer'); }
      const sel = offers[Math.min(this.selected, offers.length - 1)];
      if (this.showProgressBar()) this.progressBar(g, left, top);
      if (sel && sel.uses >= sel.maxUses && this.m.villager.canRestock !== false && mx >= left + 186 && mx < left + 186 + 22 && my >= top + 35 && my < top + 35 + 21) this.tooltip(g, this.game.uiAssets.tr('merchant.deprecated'), mx, my);
      // TradeOfferButton.extractTooltip
      if (hovered >= 0) {
        const o = offers[hovered], bx = left + 5;
        const st = mx < bx + 20 ? { ...o.a, count: costA(o, this.game.survival.items) } : mx < bx + 50 && mx > bx + 30 ? o.b : mx > bx + 65 ? o.result : null;
        if (st) this.tooltip(g, this.itemTooltip(st), mx, my, tooltipStyle(st), true);
      }
    }
    super.renderOver(g, mx, my, now);
  }
  /** MerchantScreen.extractProgressBar */
  private progressBar(g: Gfx, left: number, top: number) {
    const v = this.m.villager, lv = v.level, xp = v.xp;
    if (lv >= 5) return;
    g.sprite('container/villager/experience_bar_background', left + 136, top + 16, 102, 5);
    const min = LEVEL_XP[lv - 1];
    if (xp < min || lv >= 5) return;
    const mult = 102 / (LEVEL_XP[lv] - min), w = Math.min(Math.floor(mult * (xp - min)), 102);
    const sp = g.a.sprites['container/villager/experience_bar_current'];
    if (sp && w > 0) g.image(g.a.atlas, left + 136, top + 16, w, 5, sp.x, sp.y, (w * sp.w) / 102, sp.h);
    const fx = this.m.futureXp;
    if (fx > 0) {
      const fw = Math.min(Math.floor(fx * mult), 102 - w), rs = g.a.sprites['container/villager/experience_bar_result'];
      if (rs && fw > 0) g.image(g.a.atlas, left + 136 + w, top + 16, fw, 5, rs.x + (w * rs.w) / 102, rs.y, (fw * rs.w) / 102, rs.h);
    }
  }
  /** MerchantScreen.selectTrade: the payment moved in, and on a server the trade picked told (ServerboundSelectTradePacket) */
  private selectTrade(i: number) {
    this.selected = i; this.hasSelectedTrade = true;
    this.m.tryMoveItems(i); this.game.remote?.boxes.selectTrade(this.m, i);
  }
  /** tryRepeatTrade: the repeat key (26.4) picks the trade picked last again */
  private tryRepeatTrade(): boolean { if (!this.hasSelectedTrade) return false; uiSound.click(); this.selectTrade(this.selected); return true; }
  keyDown(e: KeyboardEvent): boolean {
    if (this.game.options.keys.repeatRecipeOrTrade.matches(keyName(e.code)) && !this.inputCaptured() && this.tryRepeatTrade()) return true;
    return super.keyDown(e);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (this.game.options.keys.repeatRecipeOrTrade.matches(mouseName(button)) && this.tryRepeatTrade()) return true;
    if (button === LEFT && this.overList(mx, my)) {
      this.checkOffers();
      // AbstractScrollArea.updateScrolling: a press on the scroller grabs it
      if (this.maxScroll() > 0 && this.overScrollbar(mx, my)) { this.dragging = true; this.dragY = my; return true; }
      const i = this.offerAt(mx, my);
      if (i >= 0) { uiSound.click(); this.selectTrade(i); return true; }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  mouseMove(mx: number, my: number) {
    if (this.dragging) {
      // AbstractScrollArea.mouseDragged: above the list the top, below it the bottom, else as far as the pointer went
      const top = this.top + 18, max = this.maxScroll();
      if (my < top) this.setScroll(0); else if (my > top + 139) this.setScroll(max);
      else this.setScroll(this.scroll + (my - this.dragY) * (Math.max(1, max) / Math.max(1, 139 - 27)));
      this.dragY = my;
    }
    super.mouseMove(mx, my);
  }
  mouseUp(mx: number, my: number, button = 0): boolean { this.dragging = false; return super.mouseUp(mx, my, button); }
  mouseScrolled(mx: number, my: number, sx: number, sy: number): boolean {
    if (this.overList(mx, my) && this.maxScroll() > 0) { this.setScroll(this.scroll - sy * 20); return true; }
    return super.mouseScrolled(mx, my, sx, sy);
  }
}
/** ItemLore: the lines of a stack's lore (its lore component, kept as SNBT), each a text component, as formatted text */
const loreCache = new Map<string, string[]>();
export function loreLines(g: Game, st: ItemStack): string[] {
  const raw = st.extra?.['minecraft:lore']; if (!raw) return [];
  let out = loreCache.get(raw);
  if (!out) {
    out = [];
    try {
      const t = parseTag(raw), list = t.t === 'list' ? t.v : [t];
      for (const line of list) out.push(renderText({ text: '', color: 'dark_purple', italic: true, extra: [plainTag(line)] }, { source: null, tr: g.uiAssets.tr.bind(g.uiAssets) }));
    } catch { out = []; }
    loreCache.set(raw, out); if (loreCache.size > 256) loreCache.delete(loreCache.keys().next().value!);
  }
  return out;
}

