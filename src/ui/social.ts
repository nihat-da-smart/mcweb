// SocialInteractionsScreen (the P key, and the player reporting button of the pause menu on a server): the players of the
// server and those seen since joining, with their faces and names, each with a button that hides their chat messages (or
// shows them again) and the report button (reporting needs an account, so it is off). Three pages: all, hidden, blocked
// (blocking needs an account too, so none are).
import { Screen, Button, TextField, LEFT } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { defaultSkin } from '../net/entities';
import { keyName } from '../engine/keys';
import { res } from '../engine/resourcepacks';

type Page = 'all' | 'hidden' | 'blocked';
/** PlayerSocialManager.hiddenPlayers: whose chat messages are not shown (for as long as the game runs) */
export const hiddenPlayers = new Set<string>();
const norm = (u: string) => u.replace(/-/g, '').toLowerCase();
export const isHidden = (uuid: string) => hiddenPlayers.has(norm(uuid));

/** an ImageButton with the sprites of WidgetSprites (enabled, disabled, highlighted) */
class SpriteButton extends Button {
  constructor(x: number, y: number, w: number, h: number, private sprites: [string, string | null, string], label: string, onPress: () => void) { super(x, y, w, h, label, onPress); }
  render(g: Gfx, mx: number, my: number) {
    const over = mx >= this.x && my >= this.y && mx < this.x + this.w && my < this.y + this.h;
    const s = !this.active ? this.sprites[1] ?? this.sprites[0] : over || this.focused ? this.sprites[2] : this.sprites[0];
    g.sprite(s, this.x, this.y, this.w, this.h);
    if (over) g.requestCursor(this.active ? 'pointer' : 'not-allowed');
  }
}

interface Entry { id: string; name: string; removed: boolean; hide: SpriteButton; show: SpriteButton; report: SpriteButton; self: boolean }

export class SocialInteractionsScreen extends Screen {
  private page: Page = 'all';
  private tabs: Button[] = [];
  private search!: TextField;
  private hint!: Button;
  private filter = ''; private lastSearch = '';
  private entries: Entry[] = [];
  private scroll = 0;
  private faces = new Map<string, HTMLImageElement | HTMLCanvasElement | null>();
  constructor(private game: Game, private parent: Screen | null) { super(); this.pauses = false; this.backdrop = 'world'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  narrationTitle() { return this.tr('gui.socialInteractions.title') + '. ' + this.serverLabel(); }
  private windowHeight() { return Math.max(52, this.height - 128 - 16); }
  private listEnd() { return 80 + this.windowHeight() - 8; }
  private marginX() { return Math.trunc((this.width - 238) / 2); }
  // (the list's rows: 220 wide in the middle, 36 high from 88 down)
  private get rowLeft() { return Math.trunc(this.width / 2) - 110; }
  private get rowRight() { return this.rowLeft + 220; }
  init() {
    const bw = Math.trunc(220 / 3), l = this.rowLeft, r = this.rowRight;
    this.tabs = [
      this.add(new Button(l, 45, bw, 20, '', () => this.showPage('all'))),
      this.add(new Button(Math.trunc((l + r - bw) / 2) + 1, 45, bw, 20, '', () => this.showPage('hidden'))),
      this.add(new Button(r - bw + 1, 45, bw, 20, '', () => this.showPage('blocked'))),
    ];
    const old = this.search?.value ?? '';
    this.search = this.add(new TextField(this.marginX() + 28, 74, 200, 15, (v) => this.searchChanged(v)));
    this.search.maxLength = 16; this.search.hint = '§7' + this.tr('gui.socialInteractions.search_hint'); this.search.textColor = 0xffffff; this.search.setValue(old);
    this.search.setFocused(true);
    // (the blocking help links to a page of Mojang's; the port does not open it)
    this.hint = this.add(new Button(Math.trunc(this.width / 2) - 100, 64 + this.windowHeight(), 200, 20, this.tr('gui.socialInteractions.blocking_hint'), () => {}));
    this.hint.active = false;
    this.add(new Button(Math.trunc(this.width / 2) - 100, this.height - 27, 200, 20, this.tr('gui.done'), () => this.onEscape()));
    this.showPage(this.page);
  }
  private searchChanged(v: string) {
    const s = v.toLowerCase();
    if (s !== this.lastSearch) { this.filter = s; this.lastSearch = s; this.showPage(this.page); }
  }
  /** showPage: the tab's name underlined, and its players */
  private showPage(page: Page) {
    this.page = page;
    const names: [Page, string][] = [['all', 'tab_all'], ['hidden', 'tab_hidden'], ['blocked', 'tab_blocked']];
    names.forEach(([p, k], i) => { if (this.tabs[i]) this.tabs[i].label = (p === page ? '§n' : '') + this.tr('gui.socialInteractions.' + k); });
    const r = this.game.remote, out: Entry[] = [];
    if (r) {
      const online = r.ents.players, seen = r.ents.seenPlayers;
      const add = (id: string, name: string, removed: boolean) => { if (!out.some((e) => norm(e.id) === norm(id))) out.push(this.makeEntry(id, name, removed)); };
      if (page === 'all') { for (const [id, p] of online) add(id, p.name, false); for (const [id, name] of seen) if (!online.has(id)) add(id, name, true); }
      else if (page === 'hidden') for (const id of hiddenPlayers) { const on = [...online].find(([k]) => norm(k) === id); const s = [...seen].find(([k]) => norm(k) === id); if (on) add(on[0], on[1].name, false); else if (s) add(s[0], s[1], true); }
    }
    // sortPlayerEntries: the player first, then the rest; names that start with a letter, digit or underscore before the
    // others; then by name whatever the case
    const self = r ? norm(r.cfg.profile.uuid) : '';
    const rank = (e: Entry) => (norm(e.id) === self ? 0 : e.id.length >= 15 && e.id.replace(/-/g, '')[12] === '2' ? 4 : 3);
    const plain = (e: Entry) => (/^[_a-zA-Z0-9]/.test(e.name) ? 0 : 1);
    out.sort((a, b) => rank(a) - rank(b) || plain(a) - plain(b) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    this.entries = this.filter ? out.filter((e) => e.name.toLowerCase().includes(this.filter)) : out;
    this.clampScroll();
  }
  /** PlayerEntry: its buttons (none for the player itself) */
  private makeEntry(id: string, name: string, removed: boolean): Entry {
    const self = !!this.game.remote && norm(this.game.remote.cfg.profile.uuid) === norm(id);
    const e: Entry = {
      id, name, removed, self,
      hide: new SpriteButton(0, 0, 20, 20, ['social_interactions/mute_button', null, 'social_interactions/mute_button_highlighted'], this.tr('gui.socialInteractions.hide'), () => this.setHidden(e, true)),
      show: new SpriteButton(0, 0, 20, 20, ['social_interactions/unmute_button', null, 'social_interactions/unmute_button_highlighted'], this.tr('gui.socialInteractions.show'), () => this.setHidden(e, false)),
      report: new SpriteButton(0, 0, 20, 20, ['social_interactions/report_button', 'social_interactions/report_button_disabled', 'social_interactions/report_button_highlighted'], this.tr('gui.socialInteractions.report'), () => {}),
    };
    e.hide.tooltip = this.tr('gui.socialInteractions.tooltip.hide'); e.show.tooltip = this.tr('gui.socialInteractions.tooltip.show');
    // (ReportingContext.sender: reporting needs a Microsoft account)
    e.report.active = false; e.report.tooltip = this.tr('gui.socialInteractions.tooltip.report.disabled');
    return e;
  }
  /** PlayerSocialManager.hidePlayer and showPlayer, said in chat (onHiddenOrShown) */
  private setHidden(e: Entry, hide: boolean) {
    if (hide) hiddenPlayers.add(norm(e.id)); else hiddenPlayers.delete(norm(e.id));
    this.game.chat(this.tr(hide ? 'gui.socialInteractions.hidden_in_chat' : 'gui.socialInteractions.shown_in_chat', e.name));
  }
  /** the status line under a name (getStatusComponent) */
  private status(e: Entry): string {
    const hidden = isHidden(e.id);
    if (hidden && e.removed) return this.tr('gui.socialInteractions.status_hidden_offline');
    if (hidden) return this.tr('gui.socialInteractions.status_hidden');
    return e.removed ? this.tr('gui.socialInteractions.status_offline') : '';
  }
  /** the face of a player's skin (PlayerFaceExtractor): its own when the server gave one, else the default of its id */
  private face(id: string): HTMLImageElement | HTMLCanvasElement | null {
    const k = norm(id);
    if (this.faces.has(k)) return this.faces.get(k) ?? null;
    const own = this.game.remote?.skins.get(id);
    if (own?.rgba) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(own.rgba), 64, 64), 0, 0);
      this.faces.set(k, c); return c;
    }
    const img = new Image(); this.faces.set(k, null);
    img.onload = () => this.faces.set(k, img);
    img.src = res('entity/player/' + defaultSkin(id) + '.png');
    return null;
  }
  private serverLabel(): string {
    const r = this.game.remote; if (!r) return '';
    const n = r.ents.players.size;
    return this.tr(n > 1 ? 'gui.socialInteractions.server_label.multiple' : 'gui.socialInteractions.server_label.single', r.server.name, n);
  }
  private clampScroll() { const max = Math.max(0, this.entries.length * 36 + 4 - (this.listEnd() - 88)); this.scroll = Math.max(0, Math.min(this.scroll, max)); }
  renderContent(g: Gfx, mx: number, my: number) {
    const x0 = this.marginX() + 3;
    g.sprite('social_interactions/background', x0, 64, 236, this.windowHeight() + 16);
    g.sprite('icon/search', x0 + 10, 76, 12, 12);
    g.centered(this.tr('gui.socialInteractions.title'), this.width / 2, 12, 0xffffff);
    const label = this.serverLabel(); if (label) g.text(label, this.marginX() + 8, 35, 0xffffff);
    this.hint.visible = this.page === 'blocked';
    const top = 88, bottom = this.listEnd(), mid = Math.trunc((72 + bottom) / 2);
    if (!this.entries.length) {
      if (this.filter) g.centered('§7' + this.tr('gui.socialInteractions.search_empty'), this.width / 2, mid, 0xffffff);
      else if (this.page === 'hidden') g.centered('§7' + this.tr('gui.socialInteractions.empty_hidden'), this.width / 2, mid, 0xffffff);
      else if (this.page === 'blocked') g.centered('§7' + this.tr('gui.socialInteractions.empty_blocked'), this.width / 2, mid, 0xffffff);
      return;
    }
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top + 4, this.width, bottom - top - 4); g.ctx.clip();
    let tip: string | null = null;
    this.entries.forEach((e, i) => {
      const ry = top + 2 + i * 36 - this.scroll, cx = this.rowLeft + 2, cy = ry + 2, cw = 216, ch = 32;
      if (ry + 36 < top || ry > bottom) return;
      const st = this.status(e), sx = cx + 4, sy = cy + Math.trunc((ch - 24) / 2), tx = sx + 28;
      g.fill(cx, cy, cw, ch, st ? 0xff303030 : 0xff4a4a4a);
      const ty = st ? cy + Math.trunc((ch - 18) / 2) : cy + Math.trunc((ch - 9) / 2);
      if (st) g.text('§o' + st, tx, ty + 12, 0x8cffffff, false);
      const f = this.face(e.id);
      if (f) { g.ctx.imageSmoothingEnabled = false; g.image(f, sx, sy, 24, 24, 8, 8, 8, 8); g.image(f, sx, sy, 24, 24, 40, 8, 8, 8); }
      g.text(e.name, tx, ty, 0xffffff, false);
      if (e.removed) g.fill(sx, sy, 24, 24, 0xbe000000);
      if (e.self) return;
      const by = cy + Math.trunc((ch - 20) / 2), hx = cx + (cw - 20 - 4) - 20 - 4;
      const hidden = isHidden(e.id), toggle = hidden ? e.show : e.hide;
      toggle.x = hx; toggle.y = by; e.report.x = cx + (cw - 20 - 4); e.report.y = by;
      toggle.render(g, mx, my); e.report.render(g, mx, my);
      for (const b of [toggle, e.report]) if (mx >= b.x && my >= b.y && mx < b.x + b.w && my < b.y + b.h && my >= top + 4 && my < bottom) tip = b.tooltip;
    });
    g.ctx.restore();
    if (tip) g.tooltip(g.wrap(tip, 170), mx, my);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (super.mouseDown(mx, my, button, dbl)) return true;
    if (button !== LEFT || my < 92 || my >= this.listEnd()) return false;
    for (const e of this.entries) {
      if (e.self) continue;
      const b = isHidden(e.id) ? e.show : e.hide;
      if (b.mouseDown(mx, my, button)) return true;
    }
    return false;
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.scroll -= sy * 18; this.clampScroll(); return true; }
  keyDown(e: KeyboardEvent): boolean {
    // (the key that opens it closes it, while no text is being typed)
    if (!this.search.focused && this.game.options.keys.socialInteractions.matches(keyName(e.code))) { this.onEscape(); return true; }
    return super.keyDown(e);
  }
  onEscape() { this.ui.open(this.parent); }
  /** onAddPlayer and onRemovePlayer: the list follows who comes and goes */
  playersChanged() { this.showPage(this.page); }
}
