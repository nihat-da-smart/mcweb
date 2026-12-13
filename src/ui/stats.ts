// StatsScreen: the player's statistics on three tabs of a MenuTabBar. General lists the custom statistics by name; Items
// is a table of what was mined, broken, crafted, used, picked up and dropped, sorted by a column on a click of its header;
// Mobs says how often each kind was killed and killed the player.
import { Button, Screen, LEFT, uiSound } from './ui';
import type { Gfx } from './gfx';
import type { Game, ItemStack } from '../engine/game';
import { CUSTOM_STATS, formatStat, type StatType } from '../game/stats';

/** HeaderAndFooterLayout: the tab bar is the header (24 high), the footer holds the Done button */
const TAB_HEIGHT = 24, FOOTER = 33, ROW_WIDTH = 280;
/** ItemStatisticsList: the block column, then the item columns, each with the sprite of its header button */
const COLUMNS: [StatType, string][] = [['mined', 'block_mined'], ['broken', 'item_broken'], ['crafted', 'item_crafted'], ['used', 'item_used'], ['picked_up', 'item_picked_up'], ['dropped', 'item_dropped']];
/** ItemStatisticsList.getColumnX */
const columnX = (col: number) => 75 + 40 * col;
/** the row colours: every other row a little darker */
const WHITE = 0xffffff, GREY = 0xbababa, DARK = 0x808080;
/** Mth.roundToward: up to the next multiple */
const roundToward = (v: number, m: number) => -Math.floor(-v / m) * m;

interface Row { height: number; draw(g: Gfx, x: number, y: number, index: number, mx: number, my: number): void; click?(x: number, y: number, mx: number, my: number): boolean; tooltip?(x: number, y: number, mx: number, my: number): string[] | null; selectable?: boolean; }

export class StatsScreen extends Screen {
  private tab = 0; private scroll = [0, 0, 0]; private lists: Row[][] = [[], [], []]; private selected: (Row | null)[] = [null, null, null];
  private dragBar = false;
  /** ItemStatisticsList: the column it is sorted by and which way (-1 down, 1 up, 0 none) */
  private sortColumn = -1; private sortOrder = 0; private itemRows: { id: string; row: Row }[] = [];
  constructor(private game: Game, private parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  private get stats() { return this.game.survival.stats; }
  /** StatsScreen.isLoading: on a server, until its statistics come (ClientboundAwardStatsPacket) */
  loading = false;
  init() {
    this.add(new Button(Math.floor(this.width / 2) - 100, this.height - 27, 200, 20, this.tr('gui.done'), () => this.onEscape()));
    // (StatsScreen.init: the statistics are asked of a server, ServerboundClientCommandPacket REQUEST_STATS)
    if (this.game.remote && !this.asked) { this.asked = true; this.loading = true; this.game.remote.clientCommand(1); }
    this.build();
  }
  private asked = false;
  /** onStatsUpdated: what the server sent is shown */
  statsUpdated() { this.loading = false; this.build(); }
  /** StatsScreen.onStatsUpdated: the three lists, made from the values as they are now */
  private build() {
    const g = this.game, st = this.stats;
    // GeneralStatisticsList: every custom statistic, sorted by its name
    const general = CUSTOM_STATS.map(([id, fmt]) => ({ id, fmt, name: this.tr('stat.minecraft.' + id) }));
    general.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    this.lists[0] = general.map((s) => ({
      height: 14, selectable: true,
      draw: (gg: Gfx, x: number, y: number, index: number) => {
        const color = index % 2 === 0 ? WHITE : GREY, cx = x + 2, ty = y + 2 + 5 - 4;
        gg.text(s.name, cx + 2, ty, color);
        const v = formatStat(s.fmt, st.get('custom', s.id));
        gg.text(v, cx + ROW_WIDTH - 4 - gg.a.textWidth(v) - 4, ty, color);
      },
    }));
    // ItemStatisticsList: the items with a value in any column (a block mined counts for its item)
    const items = g.assets.items ?? {}, order = g.assets.order ?? Object.keys(items), blockOf = (id: string): string | null => items[id]?.block ?? null;
    const has = new Set<string>();
    for (const t of ['broken', 'crafted', 'used', 'picked_up', 'dropped'] as StatType[]) for (const [id, v] of st.entries(t)) if (v > 0) has.add(id);
    for (const [block, v] of st.entries('mined')) if (v > 0) { const it = g.info.blockData.get(block)?.item; if (it) has.add(it); }
    has.delete('air');
    this.itemRows = order.filter((id) => has.has(id)).map((id) => ({ id, row: this.itemRow(id, blockOf(id)) }));
    this.sortColumn = -1; this.sortOrder = 0;
    this.lists[1] = this.itemRows.length ? [this.headerRow(), ...this.itemRows.map((r) => r.row)] : [];
    // MobsStatisticsList: the kinds that were killed or killed the player, in registry order
    const mobs = new Set<string>([...st.entries('killed'), ...st.entries('killed_by')].filter(([, v]) => v > 0).map(([id]) => id));
    this.lists[2] = [...mobs].sort().map((type) => {
      const name = this.tr('entity.minecraft.' + type), kills = st.get('killed', type), by = st.get('killed_by', type);
      const killsText = kills === 0 ? this.tr('stat_type.minecraft.killed.none', name) : this.tr('stat_type.minecraft.killed', kills, name);
      const byText = by === 0 ? this.tr('stat_type.minecraft.killed_by.none', name) : this.tr('stat_type.minecraft.killed_by', name, by);
      return {
        height: 36, selectable: true,
        draw: (gg: Gfx, x: number, y: number) => {
          const cx = x + 2, cy = y + 2;
          gg.text(name, cx + 2, cy + 1, WHITE);
          gg.text(killsText, cx + 12, cy + 1 + 9, kills ? GREY : DARK);
          gg.text(byText, cx + 12, cy + 1 + 18, by ? GREY : DARK);
        },
      };
    });
    // setTabActiveStateAndTooltip: a tab without rows cannot be opened
    if (this.tab > 0 && !this.lists[this.tab].length) this.tab = 0;
  }
  /** HeaderEntry: the six sort buttons over the columns, and the arrow of the column sorted by */
  private headerRow(): Row {
    const button = (x: number, y: number, i: number) => ({ x: x + 2 + columnX(i) - 18, y: y + 2 + 1 });
    return {
      height: 22,
      draw: (g: Gfx, x: number, y: number, _i: number, mx: number, my: number) => {
        COLUMNS.forEach(([, sprite], i) => {
          const b = button(x, y, i), over = mx >= b.x && my >= b.y && mx < b.x + 18 && my < b.y + 18;
          // WidgetSprites(header, slot): the slot frame while the pointer is over it
          g.sprite(over ? 'container/slot' : 'statistics/header', b.x, b.y, 18, 18);
          g.sprite('statistics/' + sprite, b.x, b.y, 18, 18);
          if (over) g.requestCursor('pointer');
        });
        if (this.sortColumn >= 0) g.sprite(this.sortOrder === 1 ? 'statistics/sort_up' : 'statistics/sort_down', x + 2 + columnX(this.sortColumn) - 36, y + 2 + 1, 18, 18);
      },
      click: (x: number, y: number, mx: number, my: number) => {
        for (let i = 0; i < COLUMNS.length; i++) {
          const b = button(x, y, i);
          if (mx >= b.x && my >= b.y && mx < b.x + 18 && my < b.y + 18) { uiSound.click(); this.sortByColumn(i); return true; }
        }
        return false;
      },
      tooltip: (x: number, y: number, mx: number, my: number) => {
        for (let i = 0; i < COLUMNS.length; i++) { const b = button(x, y, i); if (mx >= b.x && my >= b.y && mx < b.x + 18 && my < b.y + 18) return [this.tr('stat_type.minecraft.' + COLUMNS[i][0])]; }
        return null;
      },
    };
  }
  /** ItemRow: the item in a slot, then its value in every column ("-" for the block column of an item that is no block) */
  private itemRow(id: string, block: string | null): Row {
    const st = this.stats, stack: ItemStack = { id, count: 1 };
    return {
      height: 22,
      draw: (g: Gfx, x: number, y: number, index: number) => {
        const cx = x + 2, cy = y + 2, color = index % 2 === 0 ? WHITE : GREY, ty = cy + 9 - 4;
        g.sprite('container/slot', cx, cy, 18, 18);
        this.game.hud.stack(g, stack, cx + 1, cy + 1);
        COLUMNS.forEach(([type], i) => {
          const v = i === 0 ? (block ? formatStat('default', st.get('mined', block)) : this.tr('stats.none')) : formatStat('default', st.get(type, id));
          g.text(v, cx + columnX(i) - g.a.textWidth(v), ty, color);
        });
      },
      tooltip: (x: number, y: number, mx: number, my: number) => {
        const cx = x + 2, cy = y + 2;
        return mx >= cx && my >= cy && mx < cx + 18 && my < cy + 18 ? [this.game.stackName(stack)] : null;
      },
    };
  }
  /** ItemStatisticsList.sortByColumn: a new column sorts down, again up, a third time not at all (the order stays) */
  private sortByColumn(col: number) {
    if (col !== this.sortColumn) { this.sortColumn = col; this.sortOrder = -1; }
    else if (this.sortOrder === -1) this.sortOrder = 1;
    else { this.sortColumn = -1; this.sortOrder = 0; }
    const st = this.stats, g = this.game, order = g.assets.order ?? [], idx = new Map(order.map((id, i) => [id, i]));
    const key = (id: string): number => {
      if (this.sortColumn < 0) return 0;
      const [type] = COLUMNS[this.sortColumn];
      if (type === 'mined') { const b = g.assets.items?.[id]?.block; return b ? st.get('mined', b) : -1; }
      return st.get(type, id);
    };
    // ItemRowComparator (a stable sort, as List.sort is)
    this.itemRows.sort((a, b) => {
      const ka = key(a.id), kb = key(b.id);
      return ka === kb ? this.sortOrder * ((idx.get(a.id) ?? 0) - (idx.get(b.id) ?? 0)) : this.sortOrder * (ka < kb ? -1 : 1);
    });
    this.lists[1] = [this.lists[1][0], ...this.itemRows.map((r) => r.row)];
  }
  // ---------------- layout
  private get top() { return TAB_HEIGHT; }
  private get bottom() { return this.height - FOOTER; }
  private get rowLeft() { return Math.floor(this.width / 2) - ROW_WIDTH / 2; }
  private get barX() { return this.rowLeft + ROW_WIDTH + 6 + 2; }
  private contentHeight(t = this.tab) { let h = 4; for (const r of this.lists[t]) h += r.height; return h; }
  private maxScroll(t = this.tab) { return Math.max(0, this.contentHeight(t) - (this.bottom - this.top)); }
  /** MenuTabBar.arrangeElements: the tabs share at most 400 units less the margins, in steps of two */
  private tabs(): { x: number; w: number; label: string; active: boolean }[] {
    const tabsWidth = Math.min(400, this.width) - 28, w = roundToward(Math.trunc(tabsWidth / 3), 2), x0 = roundToward(Math.trunc((this.width - tabsWidth) / 2), 2);
    return ['stat.generalButton', 'stat.itemsButton', 'stat.mobsButton'].map((k, i) => ({ x: x0 + i * w, w, label: this.tr(k), active: i === 0 || this.lists[i].length > 0 }));
  }
  /** the row under a point, with where it starts */
  private rowAt(mx: number, my: number): { row: Row; y: number; index: number } | null {
    if (my < this.top || my >= this.bottom || mx < this.rowLeft || mx >= this.rowLeft + ROW_WIDTH) return null;
    let y = this.top + 2 - Math.trunc(this.scroll[this.tab]);
    const list = this.lists[this.tab];
    for (let i = 0; i < list.length; i++) { const r = list[i]; if (my >= y && my < y + r.height) return { row: r, y, index: i }; y += r.height; }
    return null;
  }
  // ---------------- drawing
  renderBackground(g: Gfx) {
    super.renderBackground(g);
    // StatsScreen.extractMenuBackground: the tab header's own background behind the tab bar
    const f = g.a.files;
    if (f.tab_header_background) g.tiled(f.tab_header_background, 0, 0, this.width, TAB_HEIGHT, 16);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    if (this.loading) {
      // (LoadingDotsWidget: the title and the dots that go round, LoadingDotsText)
      this.renderBackground(g);
      const frames = ['O o o', 'o O o', 'o o O', 'o O o'], mid = Math.trunc(this.width / 2), y = Math.trunc(this.height / 2) - 9;
      g.centered(this.tr('multiplayer.downloadingStats'), mid, y, 0xffffff);
      g.centered(frames[Math.trunc(performance.now() / 300) % 4], mid, y + 12, 0x808080);
      for (const w of this.widgets) w.render(g, mx, my, now);
      return;
    }
    this.renderBackground(g);
    const f = g.a.files, tabs = this.tabs(), list = this.lists[this.tab], top = this.top, bottom = this.bottom;
    // the list (no background or separators of its own), clipped to the area between the header and the footer
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top, this.width, bottom - top); g.ctx.clip();
    const inList = my >= top && my < bottom;
    let y = top + 2 - Math.trunc(this.scroll[this.tab]);
    list.forEach((r, i) => {
      if (y + r.height >= top && y <= bottom) {
        // AbstractSelectionList.extractSelection: a white frame round the selected row
        if (r.selectable && this.selected[this.tab] === r) { g.fill(this.rowLeft, y, ROW_WIDTH, r.height, 0xffffffff); g.fill(this.rowLeft + 1, y + 1, ROW_WIDTH - 2, r.height - 2, 0xff000000); }
        r.draw(g, this.rowLeft, y, i, inList ? mx : -1, inList ? my : -1);
      }
      y += r.height;
    });
    g.ctx.restore();
    // AbstractScrollArea.extractScrollbar
    const max = this.maxScroll();
    if (max > 0) {
      const h = bottom - top, sh = Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8), sy = Math.max(top, Math.trunc((Math.trunc(this.scroll[this.tab]) * (h - sh)) / max) + top);
      g.sprite('widget/scroller_background', this.barX, top, 6, h); g.sprite('widget/scroller', this.barX, sy, 6, sh);
      if (mx >= this.barX && mx <= this.barX + 6 && inList) g.requestCursor(this.dragBar ? 'ns-resize' : 'pointer');
    }
    // MenuTabBar: the header separator either side of the tabs, then the tab buttons
    if (f.header_separator) { g.tiled(f.header_separator, 0, TAB_HEIGHT - 2, tabs[0].x, 2, 32); const end = tabs[tabs.length - 1].x + tabs[tabs.length - 1].w; g.tiled(f.header_separator, end, TAB_HEIGHT - 2, this.width - end, 2, 32); }
    tabs.forEach((t, i) => {
      const sel = i === this.tab, over = mx >= t.x && my >= 0 && mx < t.x + t.w && my < TAB_HEIGHT;
      g.sprite(sel ? (over ? 'widget/tab_selected_highlighted' : 'widget/tab_selected') : over ? 'widget/tab_highlighted' : 'widget/tab', t.x, 0, t.w, TAB_HEIGHT);
      if (sel) {
        // renderMenuBackground inside the selected tab, and the underline under its label
        if (f.menu_background) g.tiled(f.menu_background, t.x + 2, 2, t.w - 4, TAB_HEIGHT - 2, 32);
        const uw = Math.min(g.a.textWidth(t.label), t.w - 4), ul = t.x + Math.trunc((t.w - uw) / 2);
        g.fill(ul, TAB_HEIGHT - 2, uw, 1, t.active ? 0xffffffff : 0xffa0a0a0);
      }
      // AbstractWidget.renderScrollingString between the label's top (three lower when not selected) and the bottom
      const top0 = sel ? 0 : 3, labelY = Math.trunc((top0 + TAB_HEIGHT - 9) / 2) + 1;
      g.centered(t.label, t.x + t.w / 2, labelY, t.active ? 0xffffff : 0xa0a0a0);
      if (over) g.requestCursor(t.active ? 'pointer' : 'not-allowed');
    });
    // the footer separator over the Done button
    if (f.footer_separator) g.tiled(f.footer_separator, 0, this.height - FOOTER, this.width, 2, 32);
    for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
    // tooltips: an inactive tab, a header button, an item
    const ti = tabs.findIndex((t) => mx >= t.x && my >= 0 && mx < t.x + t.w && my < TAB_HEIGHT);
    if (ti >= 0 && !tabs[ti].active) { g.widgetTooltip(g.split(this.tr('gui.stats.none_found'), 170), mx, my, tabs[ti].x, 0, tabs[ti].w, TAB_HEIGHT); return; }
    const at = inList ? this.rowAt(mx, my) : null, tip = at?.row.tooltip?.(this.rowLeft, at.y, mx, my);
    if (tip) g.tooltip(tip, mx, my);
  }
  // ---------------- input
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (super.mouseDown(mx, my, button, dbl)) return true;
    if (button !== LEFT) return false;
    if (my >= 0 && my < TAB_HEIGHT) {
      const tabs = this.tabs(), i = tabs.findIndex((t) => mx >= t.x && mx < t.x + t.w);
      if (i >= 0 && tabs[i].active && i !== this.tab) { uiSound.click(); this.tab = i; }
      return i >= 0;
    }
    if (this.maxScroll() > 0 && mx >= this.barX && mx <= this.barX + 6 && my >= this.top && my < this.bottom) { this.dragBar = true; this.dragTo(my); return true; }
    const at = this.rowAt(mx, my); if (!at) return false;
    if (at.row.click?.(this.rowLeft, at.y, mx, my)) return true;
    if (at.row.selectable) { this.selected[this.tab] = at.row; return true; }
    return false;
  }
  private dragTo(my: number) {
    const h = this.bottom - this.top, sh = Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8);
    this.scroll[this.tab] = Math.min(Math.max(((my - this.top - sh / 2) / Math.max(1, h - sh)) * this.maxScroll(), 0), this.maxScroll());
  }
  mouseMove(mx: number, my: number) { if (this.dragBar) this.dragTo(my); else super.mouseMove(mx, my); }
  mouseUp(mx: number, my: number, button = 0): boolean { this.dragBar = false; return super.mouseUp(mx, my, button); }
  /** AbstractScrollArea.mouseScrolled: half a row of the list for every notch */
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean {
    const rate = (this.tab === 0 ? 14 : this.tab === 1 ? 22 : 36) / 2;
    this.scroll[this.tab] = Math.min(Math.max(this.scroll[this.tab] - sy * rate, 0), this.maxScroll());
    return true;
  }
  /** TabNavigationBar.keyPressed: control with tab (or a number) goes to the next tab that can be opened */
  keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey && (e.code === 'Tab' || /^Digit[1-3]$/.test(e.code))) {
      const tabs = this.tabs();
      let i = e.code === 'Tab' ? this.tab : +e.code.slice(5) - 1;
      if (e.code === 'Tab') { for (let n = 0; n < 3; n++) { i = (i + (e.shiftKey ? 2 : 1)) % 3; if (tabs[i].active) break; } }
      if (tabs[i]?.active) this.tab = i;
      return true;
    }
    return super.keyDown(e);
  }
  onEscape() { this.ui.open(this.parent); }
}
