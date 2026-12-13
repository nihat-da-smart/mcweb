// The Other Players screen of 26.4 (SocialInteractionsScreen, the P key and the pause menu's button on a server): an
// overlay 220 wide under the title, three tabs (All with its count, Muted, Blocked), a sort button and a search box, and the
// players of the server and those seen since joining, each with its face, name and status; the face, pointed at, opens
// Player Options (PlayerOptionsScreen): the player standing there, the friend request (no friends list here), Mute or
// Unmute, and Report (no reporting here). Blocking needs an account, so the Blocked tab is always empty.
import { Screen, Button, TextField, LEFT, uiSound } from './ui';
import { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { defaultSkin } from '../net/entities';
import { keyName } from '../engine/keys';
import { res } from '../engine/resourcepacks';
import { ConfirmLinkScreen } from './controls';
import { entityInBox } from './containers';
import type { Mob } from '../game/mobs/entity';

type Page = 'all' | 'muted' | 'blocked';
type SortBy = 'presence' | 'alphabetical';
/** PlayerSocialManager.hiddenPlayers: whose chat messages are not shown (for as long as the game runs) */
export const hiddenPlayers = new Set<string>();
const norm = (u: string) => u.replace(/-/g, '').toLowerCase();
export const isHidden = (uuid: string) => hiddenPlayers.has(norm(uuid));
/** CommonLinks.BLOCKING_HELP */
const BLOCKING_HELP = 'https://aka.ms/javablocking';

/** the face of a player's skin (PlayerFaceExtractor): its own when the server gave one, else the default of its id */
const faces = new Map<string, HTMLImageElement | HTMLCanvasElement | null>();
function face(game: Game, id: string): HTMLImageElement | HTMLCanvasElement | null {
  const k = norm(id);
  if (faces.has(k) && faces.get(k)) return faces.get(k)!;
  const own = game.remote?.skins.get(id);
  if (own?.rgba) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(own.rgba), 64, 64), 0, 0);
    faces.set(k, c); return c;
  }
  if (!faces.has(k)) { const img = new Image(); faces.set(k, null); img.onload = () => faces.set(k, img); img.src = res('entity/player/' + defaultSkin(id) + '.png'); }
  return null;
}
/** PlayerFaceWidget (24 and a border of 1): black behind, the face and its hat layer */
function drawFace(g: Gfx, game: Game, id: string, x: number, y: number) {
  g.fill(x, y, 26, 26, 0xff000000);
  const f = face(game, id); if (!f) return;
  g.ctx.imageSmoothingEnabled = false; g.image(f, x + 1, y + 1, 24, 24, 8, 8, 8, 8); g.image(f, x + 1, y + 1, 24, 24, 40, 8, 8, 8);
}
/** PresenceStatusWidget: online in green, offline in grey, with what the player was made (muted) */
function statusText(game: Game, id: string, online: boolean): string {
  const tr = game.uiAssets.tr.bind(game.uiAssets), base = tr(online ? 'gui.friends.presence.status.online' : 'gui.friends.presence.status.offline');
  const s = isHidden(id) ? tr('gui.player_options.status.muted', base) : base;
  return (online ? '\u00a7#00ff00' : '\u00a7#a0a0a0') + s;
}

interface Entry { id: string; name: string; removed: boolean; }

export class SocialInteractionsScreen extends Screen {
  private page: Page = 'all'; private sortBy: SortBy = 'presence';
  private search!: TextField;
  private filter = '';
  private entries: Entry[] = [];
  private scroll = 0; private dragging = false; private dragY = 0;
  /** the entry whose profile button has the focus (a click on the entry, Enter opens it) */
  private focusedId: string | null = null;
  /** the screen behind (the pause menu), drawn blurred */
  private behind: { canvas: HTMLCanvasElement; g: Gfx } | null = null;
  constructor(private game: Game, private parent: Screen | null) { super(); this.pauses = false; this.backdrop = 'world'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  narrationTitle() { return this.title(); }
  /** the title (initializeTitleWidget): with the server's name */
  private title(): string { const r = this.game.remote; return r ? this.tr('gui.player_interactions.title.full', r.server.name) : this.tr('gui.player_interactions.title'); }
  // the layout: tabs at 19, the tab 220 wide from 47 down to 18 above the bottom, its header (32) then the list
  private get x0() { return Math.trunc((this.width - 220) / 2); }
  private get tabH() { return this.height - 65; }
  private get listTop() { return 47 + 32; }
  private get listH() { return this.tabH - 32; }
  init() {
    const x = this.x0, old = this.search?.value ?? '';
    this.search = this.add(new TextField(x + 6 + 20 + 3, 52, 185, 20, (v) => this.searchChanged(v)));
    this.search.hint = '\u00a7#a0a0a0' + this.tr('gui.player_interactions.search'); this.search.textColor = 0xffffff; this.search.setValue(old);
    this.showPage();
  }
  private searchChanged(v: string) {
    // (FriendsListFilter: the name holds the search, whatever the case)
    const s = v.trim().toLowerCase();
    if (s !== this.filter) { this.filter = s; this.showPage(); }
  }
  /** the players of the server but the player, those seen since, and the count of the All tab */
  private everyone(): Map<string, Entry> {
    const r = this.game.remote, out = new Map<string, Entry>(); if (!r) return out;
    const self = norm(r.cfg.profile.uuid);
    for (const [id, p] of r.ents.players) if (norm(id) !== self) out.set(norm(id), { id, name: p.name, removed: false });
    for (const [id, name] of r.ents.seenPlayers) if (norm(id) !== self && !out.has(norm(id))) out.set(norm(id), { id, name, removed: true });
    return out;
  }
  /** showPage and SocialInteractionsPlayerList.updatePlayerList: the page's players, filtered and sorted */
  private showPage() {
    const all = this.everyone();
    let list = [...all.values()];
    if (this.page === 'muted') list = list.filter((e) => isHidden(e.id));
    else if (this.page === 'blocked') list = [];
    if (this.filter) list = list.filter((e) => e.name.toLowerCase().includes(this.filter));
    // (a draft report first, then the rest, offline-mode ids last; names that start with a letter, digit or underscore
    // before the others; then who is online, by name, or only by name)
    const prio = (e: Entry) => (e.id.replace(/-/g, '')[12] === '2' ? 2 : 1), odd = (e: Entry) => (/^[_a-zA-Z0-9]/.test(e.name) ? 0 : 1);
    const byName = (a: Entry, b: Entry) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
    list.sort((a, b) => prio(a) - prio(b) || odd(a) - odd(b) || (this.sortBy === 'presence' ? +a.removed - +b.removed : 0) || byName(a, b));
    this.entries = list;
    this.setScroll(this.scroll);
  }
  private contentHeight() { return this.entries.length ? 3 + this.entries.length * 29 + (this.page === 'blocked' && !this.filter ? 6 + 18 : 0) : 0; }
  private maxScroll() { return Math.max(0, this.contentHeight() - this.listH); }
  private setScroll(v: number) { this.scroll = Math.min(Math.max(v, 0), this.maxScroll()); }
  /** AbstractScrollArea with the default settings: the scroller as tall as the list is of its content (32 at least) */
  private scrollerH() { const h = this.listH; return Math.min(Math.max(Math.trunc((h * h) / Math.max(1, this.contentHeight())), 32), Math.max(h - 8, 32)); }
  private scrollerY() { const max = this.maxScroll(); return max === 0 ? this.listTop : Math.max(this.listTop, Math.trunc((Math.trunc(this.scroll) * (this.listH - this.scrollerH())) / max) + this.listTop); }
  private inList(mx: number, my: number) { return mx >= this.x0 && mx < this.x0 + 220 && my >= this.listTop && my < this.listTop + this.listH; }
  private entryAt(mx: number, my: number): number {
    if (!this.inList(mx, my) || mx < this.x0 + 6 || mx >= this.x0 + 6 + 208) return -1;
    const i = Math.floor((my - (this.listTop + 3 - Math.trunc(this.scroll))) / 29);
    return i >= 0 && i < this.entries.length ? i : -1;
  }
  private tabX(i: number) { return this.x0 + (i === 0 ? 0 : i === 1 ? 74 : 147); }
  private tabW(i: number) { return i === 0 ? 74 : 73; }
  renderBackground(g: Gfx) {
    // (extractBackground: the screen behind, blurred, or the world)
    if (this.parent) {
      const c = g.ctx, W = c.canvas.width, H = c.canvas.height, blur = this.game.options.menuBackgroundBlurriness;
      if (!this.behind) { const cv = document.createElement('canvas'); this.behind = { canvas: cv, g: new Gfx(cv.getContext('2d')!, g.a) }; }
      const b = this.behind; if (b.canvas.width !== W || b.canvas.height !== H) { b.canvas.width = W; b.canvas.height = H; }
      b.g.begin(W, H, g.scale);
      if (this.parent.width !== this.width || this.parent.height !== this.height) { this.parent.ui = this.ui; this.parent.width = this.width; this.parent.height = this.height; this.parent.widgets = []; this.parent.init(); }
      (this.parent as Screen & { renderContent?(g: Gfx, mx: number, my: number, now: number): void }).renderContent?.(b.g, -1, -1, performance.now());
      for (const w of this.parent.widgets) if (w.visible) w.render(b.g, -1, -1, performance.now());
      c.save(); c.setTransform(1, 0, 0, 1, 0, 0); if (blur > 0) c.filter = `blur(${blur * 0.8}px)`; c.drawImage(b.canvas, 0, 0); c.restore();
    }
    super.renderBackground(g);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g);
    const x = this.x0, all = this.everyone();
    // the title in the header (21 high)
    g.centered(this.title(), this.width / 2, 6, 0xffffff);
    // FriendsOverlayTabButton: the tab's sprite, its name a unit lower unless chosen, the chosen one underlined
    const names = [this.tr('gui.player_interactions.tab_all', all.size), this.tr('gui.player_interactions.tab_muted'), this.tr('gui.player_interactions.tab_blocked')];
    (['all', 'muted', 'blocked'] as Page[]).forEach((p, i) => {
      const tx = this.tabX(i), tw = this.tabW(i), sel = p === this.page, hov = mx >= tx && mx < tx + tw && my >= 19 && my < 39;
      g.sprite(sel ? (hov ? 'friends/tab_focused' : 'friends/tab_selected') : hov ? 'friends/tab_highlighted' : 'friends/tab', tx, 19, tw, 20);
      if (sel) { const w = Math.min(g.formattedWidth(names[i]), tw - 4); g.fill(tx + Math.trunc((tw - w) / 2), 19 + 18, w, 1, 0xffffffff); }
      g.scrolling(names[i], tx + 1, tx + tw - 1, 19 + (sel ? 0 : 1), 39, 0xffffff);
      if (hov && !sel) g.requestCursor('pointer');
    });
    // the tab: its frame, the lighter header with the sort button and the search box, the line under it
    g.sprite('friends/background', x - 8, 47 - 8, 236, this.tabH + 17);
    g.sprite('friends/background_light', x, 47, 220, 30);
    const sx = x + 6, sy = 52, overSort = mx >= sx && mx < sx + 20 && my >= sy && my < sy + 20;
    g.sprite(overSort ? 'widget/button_highlighted' : 'widget/button', sx, sy, 20, 20);
    g.sprite('friends/sort_' + this.sortBy, sx + 2, sy + 2, 16, 16);
    this.search.render(g, mx, my, now);
    g.sprite('friends/list_separator_top', x, 47 + 30, 220, 2);
    // the list, cut to its place
    const c = g.ctx, top = this.listTop, h = this.listH, hovered = this.entryAt(mx, my);
    c.save(); c.beginPath(); c.rect(x, top, 220, h); c.clip();
    if (!this.entries.length) {
      // (showEmpty: the words in the middle of the list, grey, a link to the blocking help on the Blocked tab)
      const key = this.filter ? 'gui.player_interactions.search.no_results' : this.page === 'all' ? 'gui.player_interactions.empty' : this.page === 'muted' ? 'gui.player_interactions.empty_muted' : 'gui.player_interactions.empty_blocked';
      const text = '\u00a77' + (key === 'gui.player_interactions.empty_blocked' ? this.tr(key, '\u00a7n' + this.tr('gui.player_interactions.empty_blocked.link') + '\u00a7r\u00a77') : this.tr(key));
      const lines = text.split('\n').flatMap((l) => (l ? g.split('\u00a77' + l, 200) : ['']));
      const y0 = top + Math.round((h - (lines.length * 9 + 8)) * 0.5) + 4;
      lines.forEach((l, i) => g.centeredFormatted(l, this.width / 2, y0 + i * 9, 0xffffff));
      // (the link of the Blocked tab, on its last line)
      this.linkLine = key === 'gui.player_interactions.empty_blocked' ? y0 + (lines.length - 1) * 9 : -1;
    } else {
      this.entries.forEach((e, i) => {
        const ex = x + 6, ey = top + 3 + i * 29 - Math.trunc(this.scroll);
        if (ey + 29 < top || ey > top + h) return;
        drawFace(g, this.game, e.id, ex, ey + 1);
        // (PlayerEntry.extractPlayerFace: someone who left, shaded)
        if (e.removed) g.fill(ex + 1, ey + 2, 24, 24, 0xbe000000);
        g.text(e.name, ex + 31, ey + 5, 0xffffff);
        // (the status, from the left, sliding to and fro when it is too wide: StringWidget with TextOverflow.SCROLLING)
        const st = statusText(this.game, e.id, !e.removed);
        if (g.formattedWidth(st) <= 175) g.formatted(st, ex + 31, ey + 16, 0xffffff); else g.scrolling(st, ex + 31, ex + 206, ey + 16 - 1, ey + 16 + 9 - 1, 0xffffff);
        const focused = this.focusedId === e.id;
        if (i === hovered || focused) {
          const overButton = i === hovered && mx >= ex + 1 && mx < ex + 25 && my >= ey + 2 && my < ey + 26;
          g.fill(ex + 1, ey + 2, 24, 24, 0xa0909090);
          g.sprite(overButton ? 'friends/profile_highlighted' : 'friends/profile', ex + 1, ey + 2, 24, 24);
          if (overButton) g.requestCursor('pointer');
        }
        if (focused) outline(g, ex - 1, ey, 209, 28, 0xffffffff); else if (i === hovered) outline(g, ex - 1, ey, 209, 28, 0xff808080);
      });
      if (this.page === 'blocked' && !this.filter) {
        // (showManageAccountFooter: under the players, the link to manage them)
        const fy = top + 3 + this.entries.length * 29 + 6 - Math.trunc(this.scroll) + 4;
        g.centeredFormatted('\u00a77' + this.tr('gui.player_interactions.manage_account_footer', '\u00a7n' + this.tr('gui.player_interactions.empty_blocked.link') + '\u00a7r\u00a77'), this.width / 2, fy, 0xffffff);
      }
    }
    c.restore();
    if (this.maxScroll() > 0) {
      const bx = x + 214;
      g.sprite('widget/scroller_background', bx, top, 6, h); g.sprite('widget/scroller', bx, this.scrollerY(), 6, this.scrollerH());
      if (mx >= bx && mx <= bx + 6 && my >= top && my < top + h) g.requestCursor(this.dragging ? 'ns-resize' : 'pointer');
    }
    // the tooltips: the sort button's, the profile button's
    if (overSort) g.widgetTooltip(g.split(this.tr('gui.friends.sort.' + this.sortBy), 170), mx, my, x + 6, 52, 20, 20);
    else if (hovered >= 0) {
      const ex = x + 6, ey = top + 3 + hovered * 29 - Math.trunc(this.scroll);
      if (mx >= ex + 1 && mx < ex + 25 && my >= ey + 2 && my < ey + 26) g.widgetTooltip(g.split(this.tr('gui.friends.player_options'), 170), mx, my, ex + 1, ey + 2, 24, 24);
    }
  }
  private open(e: Entry) { this.ui.open(new PlayerOptionsScreen(this.game, this, e.id, e.name)); }
  /** where the line with the blocking help's link is drawn (-1: none) */
  private linkLine = -1;
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    const x = this.x0;
    if (button === LEFT) {
      // the tabs
      for (let i = 0; i < 3; i++) if (mx >= this.tabX(i) && mx < this.tabX(i) + this.tabW(i) && my >= 19 && my < 39) {
        const p = (['all', 'muted', 'blocked'] as Page[])[i];
        if (p !== this.page) { uiSound.click(); this.page = p; this.scroll = 0; this.focusedId = null; this.showPage(); }
        return true;
      }
      // the sort button cycles (shift: backwards, there being two it is the same)
      if (mx >= x + 6 && mx < x + 26 && my >= 52 && my < 72) { uiSound.click(); this.sortBy = this.sortBy === 'presence' ? 'alphabetical' : 'presence'; this.showPage(); return true; }
      if (this.maxScroll() > 0 && mx >= x + 214 && mx <= x + 220 && my >= this.listTop && my < this.listTop + this.listH) { this.dragging = true; this.dragY = my; return true; }
      if (this.linkLine >= 0 && !this.entries.length && my >= this.linkLine && my < this.linkLine + 9 && Math.abs(mx - this.width / 2) < 100) { uiSound.click(); openBlockingHelp(this.game, this); return true; }
      const i = this.entryAt(mx, my);
      if (i >= 0) {
        const e = this.entries[i], ex = x + 6, ey = this.listTop + 3 + i * 29 - Math.trunc(this.scroll);
        if (mx >= ex + 1 && mx < ex + 25 && my >= ey + 2 && my < ey + 26) { uiSound.click(); this.open(e); return true; }
        // (FriendEntry.mouseClicked: elsewhere on the entry the profile button takes the focus)
        this.focusedId = e.id; this.search.setFocused(false); return true;
      }
    }
    if (super.mouseDown(mx, my, button, dbl)) return true;
    // (mouseClicked: a click outside the tab, eight units around it, goes back)
    if (button === LEFT && !(mx >= x - 8 && mx < x + 228 && my >= 47 - 8 && my < 47 + this.tabH + 8) && !(my >= 19 && my < 39 && mx >= x && mx < x + 220)) { this.onEscape(); return true; }
    return false;
  }
  mouseMove(mx: number, my: number) {
    if (this.dragging) {
      const top = this.listTop, max = this.maxScroll();
      if (my < top) this.setScroll(0); else if (my > top + this.listH) this.setScroll(max);
      else this.setScroll(this.scroll + (my - this.dragY) * (Math.max(1, max) / Math.max(1, this.listH - this.scrollerH())));
      this.dragY = my;
    }
    super.mouseMove(mx, my);
  }
  mouseUp(mx: number, my: number, button = 0): boolean { this.dragging = false; return super.mouseUp(mx, my, button); }
  mouseScrolled(mx: number, my: number, _sx: number, sy: number): boolean { if (this.inList(mx, my)) { this.setScroll(this.scroll - sy * 10); return true; } return false; }
  keyDown(e: KeyboardEvent): boolean {
    // (the key that opens it closes it, while no text is being typed)
    if (!this.inputCaptured() && this.game.options.keys.otherPlayers.matches(keyName(e.code))) { this.onEscape(); return true; }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && this.focusedId && !this.inputCaptured()) {
      const f = this.entries.find((x) => x.id === this.focusedId); if (f) { uiSound.click(); this.open(f); return true; }
    }
    return super.keyDown(e);
  }
  onEscape() { this.ui.open(this.parent); }
  /** onAddPlayer and onRemovePlayer: the list follows who comes and goes */
  playersChanged() { this.showPage(); }
}
function outline(g: Gfx, x: number, y: number, w: number, h: number, c: number) { g.fill(x, y, w, 1, c); g.fill(x, y + h - 1, w, 1, c); g.fill(x, y + 1, 1, h - 2, c); g.fill(x + w - 1, y + 1, 1, h - 2, c); }

/** PlayerOptionsScreen: the player (following the pointer), its face, name and status, and what can be done about it */
export class PlayerOptionsScreen extends Screen {
  private mute!: Button; private age = 0;
  constructor(private game: Game, private parent: Screen | null, private id: string, private name: string) { super(); this.pauses = false; this.backdrop = 'world'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  narrationTitle() { return this.tr('gui.player_options.title'); }
  /** the contents (the portrait, 110 by 160, then ten apart the column of the profile and the buttons), centred between header and footer */
  private get cx() { return Math.trunc((this.width - (110 + 10 + 200)) / 2); }
  private get cy() { return 21 + Math.trunc((this.height - 21 - 33 - 160) / 2); }
  private get colY() { return this.cy + Math.trunc((160 - (26 + 14 + 6 + 20 + 6 + 20 + 6 + 20)) / 2); }
  init() {
    const bx = this.cx + 120, y = this.colY + 26 + 14 + 6;
    // the friend request: the friends list is not here (PlayerSocialManager.getFriendListState is not SUCCESS)
    const friend = this.add(new Button(bx, y, 200, 20, this.tr('gui.player_options.send_request'), () => {})); friend.active = false;
    this.mute = this.add(new Button(bx, y + 26, 200, 20, '', () => this.muteOrUnmute()));
    // (ReportingContext.sender: reporting needs an account)
    const report = this.add(new Button(bx, y + 52, 200, 20, this.tr('gui.player_options.report'), () => {})); report.active = false; report.tooltip = this.tr('gui.player_options.report.tooltip.disabled');
    this.add(new Button(Math.trunc(this.width / 2) - 100, this.height - 33 + 6, 200, 20, this.tr('gui.done'), () => this.onEscape()));
    this.refresh();
  }
  private refresh() {
    const hidden = isHidden(this.id);
    this.mute.label = this.tr(hidden ? 'gui.player_options.unmute' : 'gui.player_options.mute');
    this.mute.tooltip = this.tr(hidden ? 'gui.player_options.unmute.tooltip' : 'gui.player_options.mute.tooltip');
  }
  /** muteOrUnmute: said in the chat and by the narrator */
  private muteOrUnmute() {
    const hide = !isHidden(this.id);
    if (hide) hiddenPlayers.add(norm(this.id)); else hiddenPlayers.delete(norm(this.id));
    const t = this.tr(hide ? 'gui.player_options.mute.feedback' : 'gui.player_options.unmute.feedback', this.name);
    this.game.chat(t); this.game.narrator.saySystemNow(t);
    this.refresh();
  }
  tick() { this.age++; }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g);
    const f = g.a.files;
    // the header and the footer with their lines, the list's background between
    g.centered(this.tr('gui.player_options.title'), this.width / 2, 6, 0xffffff);
    g.fill(0, 21, this.width, this.height - 21 - 33, 0x40000000);
    if (f.header_separator) g.tiled(f.header_separator, 0, 21 - 2, this.width, 2, 32);
    if (f.footer_separator) g.tiled(f.footer_separator, 0, this.height - 33, this.width, 2, 32);
    // EntityPortraitWidget: the player as the server shows it (its own puppet when it is near), turned toward the pointer
    const r = this.game.remote, puppet = r ? (this.game.mobs.list.find((m) => typeof m.data.remotePlayer === 'string' && norm(m.data.remotePlayer as string) === norm(this.id)) as Mob | undefined) : undefined;
    const px = this.cx, py = this.cy;
    if (puppet) entityInBox(g, this.game, px, py, px + 110, py + 160, 160 * 0.45, 0.0625, mx, my, puppet);
    // PlayerProfileWidget: the face, the name and under it the status
    const fx = this.cx + 120, fy = this.colY, online = !!r && [...r.ents.players.keys()].some((k) => norm(k) === norm(this.id));
    drawFace(g, this.game, this.id, fx, fy);
    g.text(this.name, fx + 26 + 5, fy + Math.trunc((26 - 20) / 2) + 1, 0xffffff);
    g.formatted(statusText(this.game, this.id, online), fx + 31, fy + Math.trunc((26 - 20) / 2) + 1 + 11, 0xffffff);
    for (const w of this.widgets) if (w.visible) w.render(g, mx, my, now);
    for (const w of this.widgets) if (w instanceof Button && w.tooltip && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h) { g.widgetTooltip(g.split(w.tooltip, 170), mx, my, w.x, w.y, w.w, w.h); break; }
    void this.age;
  }
  onEscape() { this.ui.open(this.parent); }
}
/** the blocking help (PrivacyConfirmLinkScreen.confirmLinkNow) */
export function openBlockingHelp(game: Game, from: Screen) { game.ui.open(new ConfirmLinkScreen(game, from, BLOCKING_HELP, true)); }
