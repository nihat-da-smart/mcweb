// The spectator's menu (SpectatorGui with SpectatorMenu): a number key or the middle button brings up a hotbar of choices
// in place of the items, which fades away five seconds after the last key. The root page offers Teleport to Player and
// Teleport to Team (both greyed out when there is nobody to visit: a lone player watching is the only one listed, and
// spectators are left off), the arrows turn pages of six, and the last slot closes it. A key picks a slot, the same key
// again (or the middle button) chooses it; the wheel moves between the slots that can be chosen.
import type { Game } from '../engine/game';
import type { Gfx } from './gfx';

interface MenuItem { name(): string; icon(g: Gfx, x: number, y: number, brightness: number): void; enabled(): boolean; select(menu: SpectatorMenu): void; }
interface Category { items(): MenuItem[]; prompt(): string; }

/** blitSprite with a grey shade (a choice that cannot be made is drawn at a quarter of its brightness) */
function icon(g: Gfx, name: string, x: number, y: number, brightness: number) {
  const r = g.a.sprites[name]; if (!r) return;
  if (brightness >= 1) { g.sprite(name, x, y, 16, 16); return; }
  const v = Math.floor(brightness * 255); g.tinted(g.a.atlas, x, y, 16, 16, r.x, r.y, r.w, r.h, (v << 16) | (v << 8) | v);
}
const EMPTY: MenuItem = { name: () => '', icon: () => {}, enabled: () => false, select: () => {} };

/** TeleportToPlayerMenuCategory: the players who are not spectators, by their id */
class TeleportToPlayer implements Category, MenuItem {
  constructor(private game: Game, private list: MenuItem[]) {}
  items() { return this.list; }
  prompt() { return this.game.uiAssets.tr('spectatorMenu.teleport.prompt'); }
  name() { return this.game.uiAssets.tr('spectatorMenu.teleport'); }
  icon(g: Gfx, x: number, y: number, b: number) { icon(g, 'spectator/teleport_to_player', x, y, b); }
  enabled() { return this.list.length > 0; }
  select(menu: SpectatorMenu) { menu.selectCategory(this); }
}
/** TeleportToTeamMenuCategory: the scoreboard's teams that have someone to visit */
class TeleportToTeam implements Category, MenuItem {
  constructor(private game: Game, private list: MenuItem[]) {}
  items() { return this.list; }
  prompt() { return this.game.uiAssets.tr('spectatorMenu.team_teleport.prompt'); }
  name() { return this.game.uiAssets.tr('spectatorMenu.team_teleport'); }
  icon(g: Gfx, x: number, y: number, b: number) { icon(g, 'spectator/teleport_to_team', x, y, b); }
  enabled() { return this.list.length > 0; }
  select(menu: SpectatorMenu) { menu.selectCategory(this); }
}
/** RootSpectatorMenuCategory */
class Root implements Category {
  private list: MenuItem[];
  // (the only player listed is the one watching, and spectators are left off; there are no teams)
  constructor(private game: Game) { this.list = [new TeleportToPlayer(game, []), new TeleportToTeam(game, [])]; }
  items() { return this.list; }
  prompt() { return this.game.uiAssets.tr('spectatorMenu.root.prompt'); }
}

export class SpectatorMenu {
  private category: Category; selected = -1; private page = 0;
  constructor(private game: Game, private onClose: (m: SpectatorMenu) => void) { this.category = new Root(game); }
  private tr(k: string) { return this.game.uiAssets.tr(k); }
  /** SpectatorMenu.getItem: six choices a page after the first, the arrows in the first (from the second page) and eighth slots, close in the ninth */
  item(slot: number): MenuItem {
    const index = slot + this.page * 6, items = this.category.items();
    if (this.page > 0 && slot === 0) return this.scroll(-1, true);
    if (slot === 7) return this.scroll(1, index < items.length);
    if (slot === 8) return { name: () => this.tr('spectatorMenu.close'), icon: (g, x, y, b) => icon(g, 'spectator/close', x, y, b), enabled: () => true, select: (m) => m.exit() };
    return index >= 0 && index < items.length ? items[index] ?? EMPTY : EMPTY;
  }
  private scroll(dir: number, enabled: boolean): MenuItem {
    return { name: () => this.tr(dir < 0 ? 'spectatorMenu.previous_page' : 'spectatorMenu.next_page'), icon: (g, x, y, b) => icon(g, dir < 0 ? 'spectator/scroll_left' : 'spectator/scroll_right', x, y, b), enabled: () => enabled, select: (m) => { m.page += dir; } };
  }
  get selectedItem(): MenuItem { return this.item(this.selected); }
  get prompt() { return this.category.prompt(); }
  /** a slot is picked first, and chosen when it is picked again */
  selectSlot(slot: number) {
    const it = this.item(slot); if (it === EMPTY) return;
    if (this.selected === slot && it.enabled()) it.select(this); else this.selected = slot;
  }
  selectCategory(c: Category) { this.category = c; this.selected = -1; this.page = 0; }
  exit() { this.onClose(this); }
}

export class SpectatorGui {
  private menu: SpectatorMenu | null = null; private lastSelection = 0;
  constructor(private game: Game) {}
  get active() { return this.menu !== null; }
  /** SpectatorGui.onHotbarSelected: a number key opens the menu, then picks */
  onHotbarSelected(slot: number) {
    this.lastSelection = performance.now();
    if (this.menu) this.menu.selectSlot(slot); else this.open();
  }
  /** onHotbarActionKeyPressed (the middle button): chooses what is picked, or opens the menu */
  onHotbarActionKeyPressed() {
    this.lastSelection = performance.now();
    if (this.menu) { if (this.menu.selected !== -1) this.menu.selectSlot(this.menu.selected); } else this.open();
  }
  /** onMouseScrolled: to the next slot that can be chosen, if there is one that way */
  onMouseScrolled(wheel: number) {
    const m = this.menu; if (!m) return;
    let s = m.selected + wheel;
    while (s >= 0 && s <= 8 && !m.item(s).enabled()) s += wheel;
    if (s >= 0 && s <= 8) { m.selectSlot(s); this.lastSelection = performance.now(); }
  }
  private open() { this.menu = new SpectatorMenu(this.game, () => { this.menu = null; this.lastSelection = 0; }); }
  /** getHotbarAlpha: whole for five seconds after the last key, then gone over two */
  private alpha() { return Math.min(Math.max((this.lastSelection - performance.now() + 5000) / 2000, 0), 1); }
  /** extractHotbar: the bar sinks away as it fades; each choice with its key */
  renderHotbar(g: Gfx) {
    const m = this.menu; if (!m) return;
    const a = this.alpha(); if (a <= 0) { m.exit(); return; }
    const c = g.ctx, old = c.globalAlpha; c.globalAlpha = old * a;
    const cx = Math.trunc(g.width / 2), y = Math.floor(g.height - 22 * a);
    g.sprite('hud/hotbar', cx - 91, y, 182, 22);
    if (m.selected >= 0) g.sprite('hud/hotbar_selection', cx - 91 - 1 + m.selected * 20, y - 1, 24, 23);
    const keys = this.game.options.keys.hotbar;
    for (let slot = 0; slot < 9; slot++) {
      const it = m.item(slot); if (it === EMPTY) continue;
      const x = cx - 90 + slot * 20 + 2;
      it.icon(g, x, y + 3, it.enabled() ? 1 : 0.25);
      if (it.enabled()) { const k = this.game.keyLabel(keys[slot]); g.text(k, x + 19 - 2 - g.a.textWidth(k), y + 3 + 6 + 3, 0xffffff); }
    }
    c.globalAlpha = old;
  }
  /** extractAction: the name of what is picked (or what the page is for) over the bar */
  renderAction(g: Gfx) {
    const m = this.menu, a = this.alpha(); if (!m || a <= 0) return;
    const it = m.selectedItem, text = it === EMPTY ? m.prompt : it.name(), w = g.a.textWidth(text);
    g.text(text, Math.trunc((g.width - w) / 2), g.height - 35, 0xffffff, true, a);
  }
}
