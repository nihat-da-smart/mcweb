// Multiplayer: the warning shown once (SafetyScreen), the server list (JoinMultiplayerScreen with ServerSelectionList and
// the status pings), adding and editing a server (ManageServerScreen), a direct connection (DirectJoinServerScreen), the
// connection under way (ConnectScreen) and the screen of a connection that ended (DisconnectedScreen). The servers are
// kept in the browser's storage (servers.dat); the game reaches them through the bridge (tools/mcbridge.mjs).
import { Screen, Button, TextField, LEFT } from './ui';
import { SelectionList, type ListEntry } from './selectlist';
import { YesNoScreen } from './screens';
import { Cycle } from './structureblock';
import { ServerPacks, type PackStatus } from '../net/packs';
import type { Connection } from '../net/connection';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { pingServer, login, textOf, offlineUuid, TransferError, type ServerStatus, type Cookies, type LoginHooks, type Configured } from '../net/proto';
import { PROTOCOL_VERSION } from '../net/packets';
import { RemoteSession, loadNetData, type ServerRef } from '../net/session';
import { renderText } from '../game/cmd/text';

interface ServerData { name: string; ip: string; packs?: PackStatus }
const PACK_STATUSES: PackStatus[] = ['enabled', 'disabled', 'prompt'];
const SERVERS_KEY = 'mcweb.servers', NAME_KEY = 'mcweb.username', WARNED_KEY = 'mcweb.multiplayerWarned', LAST_IP_KEY = 'mcweb.lastMpIp';
function loadServers(): ServerData[] { try { const v = JSON.parse(localStorage.getItem(SERVERS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((s) => s && typeof s.ip === 'string').map((s) => ({ name: String(s.name ?? ''), ip: s.ip, packs: PACK_STATUSES.includes(s.packs) ? s.packs : 'prompt' })) : []; } catch { return []; } }
function saveServers(list: ServerData[]) { try { localStorage.setItem(SERVERS_KEY, JSON.stringify(list)); } catch { /* storage blocked */ } }
/** ServerList.saveSingleServer: the entry of the list that is this server (by its name and address) takes its new state */
function saveSingleServer(d: ServerData) {
  const list = loadServers(), i = list.findIndex((s) => s.name === d.name && s.ip === d.ip);
  if (i >= 0) { list[i] = { ...list[i], packs: d.packs }; saveServers(list); }
}
/** the name to log in with on servers in offline mode (there is no account here) */
export function username(): string { try { const n = localStorage.getItem(NAME_KEY); if (n && /^[A-Za-z0-9_]{3,16}$/.test(n)) return n; } catch { /* none */ } return 'Player'; }
/** ServerAddress.parseString: a host and an optional port ([ipv6]:port too); 0 for none (the bridge looks up the SRV record) */
export function parseAddress(s: string): { host: string; port: number } | null {
  s = s.trim(); if (!s) return null;
  let host = s, port = 0;
  const m6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(s);
  if (m6) { host = m6[1]; port = m6[2] ? Number(m6[2]) : 0; }
  else { const i = s.lastIndexOf(':'); if (i > 0 && s.indexOf(':') === i) { host = s.slice(0, i); port = Number(s.slice(i + 1)); if (!Number.isInteger(port) || port <= 0 || port > 65535) return null; } }
  return host ? { host: host.toLowerCase(), port } : null;
}
const tr = (g: Game, k: string, ...a: (string | number)[]) => g.uiAssets.tr(k, ...a);
const comp = (g: Game, c: unknown) => { try { return renderText(c, { source: null, tr: (k, ...a) => g.uiAssets.tr(k, ...a) }); } catch { return textOf(c); } };

abstract class MpScreen extends Screen {
  constructor(readonly game: Game, protected parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  onEscape() { this.ui.open(this.parent); }
}

/** SafetyScreen (the multiplayer warning): shown until it is ticked away */
export class MultiplayerWarningScreen extends MpScreen {
  private check = false; private lines: string[] = [];
  init() {
    const g = this.game, cx = Math.trunc(this.width / 2);
    this.lines = this.ui.g.wrap(tr(g, 'multiplayerWarning.message'), this.width - 50);
    const by = Math.min(100 + this.lines.length * 9 + 30, this.height - 30);
    const cb = this.add(new Button(cx - 100, by - 24, 200, 20, '', () => { this.check = !this.check; cb.label = (this.check ? '§a✔ ' : '☐ ') + tr(g, 'multiplayerWarning.check'); }));
    cb.label = '☐ ' + tr(g, 'multiplayerWarning.check');
    this.add(new Button(cx - 155, by, 150, 20, tr(g, 'gui.proceed'), () => { if (this.check) { try { localStorage.setItem(WARNED_KEY, '1'); } catch { /* blocked */ } } this.ui.open(new JoinMultiplayerScreen(g, this.parent)); }));
    this.add(new Button(cx + 5, by, 150, 20, tr(g, 'gui.back'), () => this.ui.open(this.parent)));
  }
  renderContent(g: Gfx) {
    const cx = this.width / 2;
    g.centered('§l' + tr(this.game, 'multiplayerWarning.header'), cx, 70, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, cx, 90 + i * 9, 0xffffff));
  }
  /** the server list, or this warning first while it has not been ticked away */
  static open(game: Game, parent: Screen | null): Screen {
    let warned = false; try { warned = localStorage.getItem(WARNED_KEY) === '1'; } catch { /* none */ }
    return warned ? new JoinMultiplayerScreen(game, parent) : new MultiplayerWarningScreen(game, parent);
  }
}

class ServerRow implements ListEntry {
  status: ServerStatus | null = null; state: 'initial' | 'pinging' | 'done' | 'unreachable' = 'initial'; error = '';
  icon: HTMLImageElement | null = null;
  constructor(readonly data: ServerData, private screen: JoinMultiplayerScreen) {}
  ping() {
    if (this.state === 'pinging') return;
    this.state = 'pinging';
    const a = parseAddress(this.data.ip);
    if (!a) { this.state = 'unreachable'; this.error = tr(this.screen.game, 'multiplayer.status.cannot_resolve'); return; }
    void pingServer(a.host, a.port).then((s) => {
      this.status = s; this.state = 'done';
      if (s.favicon) { const im = new Image(); im.onload = () => { this.icon = im; }; im.src = s.favicon; }
    }, (e) => { this.state = 'unreachable'; this.error = e instanceof Error ? e.message : String(e); });
  }
  draw(g: Gfx, x: number, y: number, w: number, _h: number, hovered: boolean) {
    const game = this.screen.game, s = this.status, incompatible = !!s && s.protocol !== PROTOCOL_VERSION;
    if (this.state === 'initial') this.ping();
    g.formatted(this.data.name, x + 35, y + 1, 0xffffff);
    const motd = this.state === 'unreachable' ? '§4' + tr(game, 'multiplayer.status.cannot_connect') : this.state === 'pinging' ? '§8' + tr(game, 'multiplayer.status.pinging') : s ? comp(game, s.motd) : '';
    g.wrap(motd, w - 35 - 4).slice(0, 2).forEach((l, i) => g.formatted(l, x + 35, y + 12 + 9 * i, 0x808080));
    const icon = this.icon ?? g.a.files.unknown_server;
    if (icon) g.image(icon, x, y, 32, 32, 0, 0, (icon as HTMLImageElement).width, (icon as HTMLImageElement).height);
    // the status icon at the right, the player count (or the version that does not fit) left of it
    const ix = x + w - 10 - 5;
    let sprite = 'server_list/unreachable';
    if (this.state === 'pinging') sprite = 'server_list/pinging_' + (((Math.floor(performance.now() / 100) + this.screen.indexOf(this) * 2) & 7) % 5 + 1);
    else if (this.state === 'done' && s) sprite = incompatible ? 'server_list/incompatible' : 'server_list/ping_' + (s.ping < 0 ? 1 : s.ping < 150 ? 5 : s.ping < 300 ? 4 : s.ping < 600 ? 3 : s.ping < 1000 ? 2 : 1);
    g.sprite(sprite, ix, y, 10, 8);
    const statusText = s ? (incompatible ? '§c' + s.version : '§7' + s.online + '§8/§7' + s.max) : '';
    if (statusText) g.formatted(statusText, ix - g.formattedWidth(statusText) - 5, y + 1, 0x808080);
    const mx = this.screen.mx, my = this.screen.my;
    if (mx >= ix && mx <= ix + 10 && my >= y && my <= y + 8) this.screen.tip = this.state === 'unreachable' ? '§4' + (this.error || tr(game, 'multiplayer.status.cannot_connect')) : incompatible ? tr(game, 'multiplayer.status.incompatible') : s ? tr(game, 'multiplayer.status.ping', s.ping) : '';
    else if (s && s.sample.length && mx >= x + 35 && mx <= ix && my >= y && my < y + 9) this.screen.tip = s.sample.join('\n');
    if (hovered) {
      g.fill(x, y, 32, 32, 0xa0909090);
      const over = mx - x >= 0 && mx - x < 32 && my - y >= 0 && my - y < 32;
      g.sprite(over ? 'server_list/join_highlighted' : 'server_list/join', x, y, 32, 32);
      if (over) g.requestCursor('pointer');
    }
  }
}

/** JoinMultiplayerScreen: the saved servers with their status, and what can be done with them */
export class JoinMultiplayerScreen extends MpScreen {
  private servers = loadServers();
  private list: SelectionList<ServerRow> | null = null;
  private joinB: Button | null = null; private editB: Button | null = null; private delB: Button | null = null;
  mx = 0; my = 0; tip: string | null = null;
  init() {
    const g = this.game, W = this.width, H = this.height;
    const list = (this.list = this.add(new SelectionList<ServerRow>(0, 33, W, H - 33 - 60, 36)));
    list.rowWidth = 305;
    list.onSelect = () => this.updateButtons();
    list.onClick = (e, dbl) => { const y = list.entryY(e); if (y === null) return; const rx = this.mx - (list.rowLeft() + 2), ry = this.my - (y + 2); if (dbl || (rx >= 0 && rx < 32 && ry >= 0 && ry < 32)) this.join(e.data); };
    list.onActivate = (e) => this.join(e.data);
    const fy = H - 52, x1 = Math.trunc((W - 308) / 2), x2 = Math.trunc((W - 308) / 2);
    this.joinB = this.add(new Button(x1, fy, 100, 20, tr(g, 'selectServer.select'), () => { const e = list.selected; if (e) this.join(e.data); }));
    this.add(new Button(x1 + 104, fy, 100, 20, tr(g, 'selectServer.direct'), () => this.ui.open(new DirectJoinScreen(g, this))));
    this.add(new Button(x1 + 208, fy, 100, 20, tr(g, 'selectServer.add'), () => this.ui.open(new ManageServerScreen(g, this, tr(g, 'manageServer.add.title'), { name: tr(g, 'selectServer.defaultName'), ip: '' }, (d) => { this.servers.push(d); saveServers(this.servers); this.fill(); }))));
    this.editB = this.add(new Button(x2, fy + 24, 74, 20, tr(g, 'selectServer.edit'), () => {
      const e = list.selected; if (!e) return;
      const i = this.servers.indexOf(e.data);
      this.ui.open(new ManageServerScreen(g, this, tr(g, 'manageServer.edit.title'), { ...e.data }, (d) => { if (i >= 0) this.servers[i] = d; saveServers(this.servers); this.fill(); }));
    }));
    this.delB = this.add(new Button(x2 + 78, fy + 24, 74, 20, tr(g, 'selectServer.delete'), () => {
      const e = list.selected; if (!e) return;
      this.ui.open(new YesNoScreen(g, tr(g, 'selectServer.deleteQuestion'), tr(g, 'selectServer.deleteWarning', e.data.name), (yes) => {
        if (yes) { this.servers = this.servers.filter((s) => s !== e.data); saveServers(this.servers); }
        this.ui.open(this);
      }, tr(g, 'selectServer.deleteButton'), tr(g, 'gui.cancel')));
    }));
    this.add(new Button(x2 + 156, fy + 24, 74, 20, tr(g, 'selectServer.refresh'), () => this.ui.open(new JoinMultiplayerScreen(g, this.parent))));
    this.add(new Button(x2 + 234, fy + 24, 74, 20, tr(g, 'gui.back'), () => this.onEscape()));
    // (the name to log in with: there is no account here)
    this.add(new Button(W - 104, 6, 100, 20, 'Name: ' + username(), () => this.ui.open(new UsernameScreen(g, this))));
    this.fill();
  }
  indexOf(r: ServerRow) { return this.list?.entries.indexOf(r) ?? 0; }
  private fill() {
    const list = this.list; if (!list) return;
    const keep = list.selected?.data;
    const rows = this.servers.map((s) => new ServerRow(s, this));
    list.replace(rows); list.setSelected(rows.find((r) => r.data === keep) ?? null);
  }
  private updateButtons() { const on = !!this.list?.selected; for (const b of [this.joinB, this.editB, this.delB]) if (b) b.active = on; }
  private join(d: ServerData) { void connect(this.game, this, { name: d.name, ip: d.ip }); }
  render(g: Gfx, mx: number, my: number, now: number) { this.mx = mx; this.my = my; this.tip = null; super.render(g, mx, my, now); const tip = this.tip as string | null; if (tip) g.tooltip(tip.split('\n'), mx, my); }
  renderContent(g: Gfx) { g.centered(tr(this.game, 'multiplayer.title'), this.width / 2, 15, 0xffffff); }
  mouseScrolled(mx: number, my: number, _sx: number, sy: number): boolean { const l = this.list; if (l && mx >= l.x && mx < l.x + l.w && my >= l.y && my < l.bottom) { l.scrolled(sy); return true; } return false; }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean { return super.mouseDown(mx, my, button, dbl) || button !== LEFT; }
}

/** ManageServerScreen: a server's name and address */
class ManageServerScreen extends MpScreen {
  private nameF: TextField | null = null; private ipF: TextField | null = null; private done: Button | null = null;
  constructor(game: Game, parent: Screen, private title: string, private data: ServerData, private ok: (d: ServerData) => void) { super(game, parent); }
  init() {
    const g = this.game, cx = Math.trunc(this.width / 2), h4 = Math.trunc(this.height / 4);
    this.nameF = this.add(new TextField(cx - 100, 66, 200, 20, (v) => { this.data.name = v; }));
    this.nameF.maxLength = 128; this.nameF.setValue(this.data.name); this.nameF.setFocused(true);
    this.ipF = this.add(new TextField(cx - 100, 106, 200, 20, (v) => { this.data.ip = v; this.update(); }));
    this.ipF.maxLength = 128; this.ipF.setValue(this.data.ip);
    // Server Resource Packs: Enabled, Disabled or Prompt
    const caption = tr(g, 'manageServer.resourcePack');
    this.add(new Cycle<PackStatus>(cx - 100, h4 + 72, 200, 20, PACK_STATUSES, null, this.data.packs ?? 'prompt', (v) => tr(g, 'options.generic_value', caption, tr(g, 'manageServer.resourcePack.' + v)), (v) => { this.data.packs = v; }, () => ({ shift: this.ui.shift, alt: false })));
    this.done = this.add(new Button(cx - 100, h4 + 96 + 18, 200, 20, tr(g, 'gui.done'), () => { this.ui.open(this.parent); this.ok({ name: this.data.name || tr(g, 'selectServer.defaultName'), ip: this.data.ip.trim(), packs: this.data.packs ?? 'prompt' }); }));
    this.add(new Button(cx - 100, h4 + 120 + 18, 200, 20, tr(g, 'gui.cancel'), () => this.onEscape()));
    this.update();
  }
  private update() { if (this.done) this.done.active = !!parseAddress(this.data.ip) && !!this.data.name.trim(); }
  renderContent(g: Gfx) {
    const cx = this.width / 2;
    g.centered(this.title, cx, 17, 0xffffff);
    g.text(tr(this.game, 'manageServer.enterName'), cx - 100 + 1, 53, 0xa0a0a0);
    g.text(tr(this.game, 'manageServer.enterIp'), cx - 100 + 1, 94, 0xa0a0a0);
  }
}

/** DirectJoinServerScreen: an address to join once (kept as the last one) */
class DirectJoinScreen extends MpScreen {
  private ip = ''; private join: Button | null = null;
  init() {
    const g = this.game, cx = Math.trunc(this.width / 2), h4 = Math.trunc(this.height / 4);
    try { this.ip = localStorage.getItem(LAST_IP_KEY) ?? ''; } catch { /* none */ }
    const f = this.add(new TextField(cx - 100, 116, 200, 20, (v) => { this.ip = v; this.update(); }));
    f.maxLength = 128; f.setValue(this.ip); f.setFocused(true);
    this.join = this.add(new Button(cx - 100, h4 + 96 + 12, 200, 20, tr(g, 'selectServer.select'), () => this.go()));
    this.add(new Button(cx - 100, h4 + 120 + 12, 200, 20, tr(g, 'gui.cancel'), () => this.onEscape()));
    this.update();
  }
  private update() { if (this.join) this.join.active = !!parseAddress(this.ip); }
  private go() {
    if (!parseAddress(this.ip)) return;
    try { localStorage.setItem(LAST_IP_KEY, this.ip.trim()); } catch { /* blocked */ }
    void connect(this.game, this.parent, { name: tr(this.game, 'selectServer.defaultName'), ip: this.ip.trim() });
  }
  keyDown(e: KeyboardEvent): boolean { if (e.code === 'Enter' || e.code === 'NumpadEnter') { this.go(); return true; } return super.keyDown(e); }
  renderContent(g: Gfx) { const cx = this.width / 2; g.centered(tr(this.game, 'selectServer.direct'), cx, 20, 0xffffff); g.text(tr(this.game, 'manageServer.enterIp'), cx - 100 + 1, 103, 0xa0a0a0); }
}

/** the name to log in with on offline servers (3 to 16 letters, digits and underscores) */
class UsernameScreen extends MpScreen {
  private v = username(); private done: Button | null = null;
  init() {
    const g = this.game, cx = Math.trunc(this.width / 2), h4 = Math.trunc(this.height / 4);
    const f = this.add(new TextField(cx - 100, 116, 200, 20, (v) => { this.v = v; this.update(); }));
    f.maxLength = 16; f.setValue(this.v); f.setFocused(true);
    this.done = this.add(new Button(cx - 100, h4 + 96 + 12, 200, 20, tr(g, 'gui.done'), () => { try { localStorage.setItem(NAME_KEY, this.v); } catch { /* blocked */ } this.ui.open(new JoinMultiplayerScreen(g, (this.parent as JoinMultiplayerScreen | null)?.['parent'] ?? null)); }));
    this.add(new Button(cx - 100, h4 + 120 + 12, 200, 20, tr(g, 'gui.cancel'), () => this.onEscape()));
    this.update();
  }
  private update() { if (this.done) this.done.active = /^[A-Za-z0-9_]{3,16}$/.test(this.v); }
  renderContent(g: Gfx) { const cx = this.width / 2; g.centered('Name on servers', cx, 20, 0xffffff); g.centered('§7Servers in offline mode take any name; online servers need an account (not supported yet)', cx, 40, 0xffffff); g.text('Name', cx - 100 + 1, 103, 0xa0a0a0); }
}

/** ConnectScreen: what the connection is doing, and Cancel */
class ConnectScreen extends MpScreen {
  status = ''; cancelled = false;
  init() { this.add(new Button(Math.trunc(this.width / 2) - 100, Math.trunc(this.height / 4) + 120 + 12, 200, 20, tr(this.game, 'gui.cancel'), () => { this.cancelled = true; this.ui.open(this.parent); })); }
  renderContent(g: Gfx) { g.centered(this.status, this.width / 2, this.height / 2 - 50, 0xffffff); }
  onEscape() { this.cancelled = true; this.ui.open(this.parent); }
}

/** ServerReconfigScreen: "Reconfiguring..." while the server configures the game again; Disconnect only after thirty seconds */
class ReconfigScreen extends MpScreen {
  private button: Button | null = null; private ticks = 0;
  constructor(game: Game, parent: Screen | null, private disconnect: () => void) { super(game, parent); this.backdrop = 'panorama'; }
  init() {
    // (a column of the title and the button, ten around each, in the middle of the screen)
    const top = Math.trunc((this.height - 69) / 2);
    this.button = this.add(new Button(Math.trunc(this.width / 2) - 75, top + 39, 150, 20, tr(this.game, 'menu.disconnect'), () => this.disconnect()));
    this.button.active = this.ticks >= 600;
  }
  tick() { if (++this.ticks === 600 && this.button) this.button.active = true; }
  renderContent(g: Gfx) { g.centered(tr(this.game, 'connect.reconfiguring'), this.width / 2, Math.trunc((this.height - 69) / 2) + 10, 0xffffff); }
  onEscape() {}
}

/** DisconnectedScreen: why the connection ended, and back to the server list */
export class DisconnectedScreen extends MpScreen {
  private lines: string[] = [];
  constructor(game: Game, parent: Screen | null, private title: string, private reason: string) { super(game, parent); this.backdrop = 'panorama'; }
  init() {
    this.lines = this.ui.g.wrap(this.reason, this.width - 50);
    const h = 9 + 20 + this.lines.length * 9 + 20 + 20, y0 = Math.trunc((this.height - h) / 2);
    this.add(new Button(Math.trunc(this.width / 2) - 100, y0 + 9 + 20 + this.lines.length * 9 + 20, 200, 20, tr(this.game, 'gui.toMenu'), () => this.ui.open(this.parent)));
  }
  renderContent(g: Gfx) {
    const h = 9 + 20 + this.lines.length * 9 + 20 + 20, y0 = Math.trunc((this.height - h) / 2), cx = this.width / 2;
    g.centered(this.title, cx, y0, 0xaaaaaa);
    this.lines.forEach((l, i) => g.centeredFormatted(l, cx, y0 + 9 + 20 + i * 9, 0xffffff));
  }
}

/** ConnectScreen.startConnecting: the bridge, the login, the configuration, then the world (`transfer`: sent on by another server, its cookies along) */
export async function connect(game: Game, parent: Screen | null, server: ServerData, transfer: { cookies: Cookies; address: string; chain?: { warnedInsecure: boolean } } | null = null) {
  const a = parseAddress(transfer ? transfer.address : server.ip), cookies: Cookies = transfer ? transfer.cookies : new Map(), chain = transfer?.chain ?? { warnedInsecure: false };
  const back = parent ?? MultiplayerWarningScreen.open(game, null);
  const failed = (why: string) => game.ui.open(new DisconnectedScreen(game, back, tr(game, 'connect.failed'), why));
  if (!a) { failed(tr(game, 'disconnect.genericReason', tr(game, 'disconnect.unknownHost'))); return; }
  const scr = new ConnectScreen(game, back); game.ui.open(scr);
  scr.status = tr(game, 'connect.connecting');
  // the server's resource packs (DownloadedPackSource.configureForServerControl): one manager from the configuration into the world
  let link: Connection | null = null, configuring = false;
  const name = username();
  const packs = new ServerPacks(game, (id, action) => { if (link?.isOpen) link.send('resource_pack', (w) => { w.uuid(id); w.varInt(action); }); },
    () => server.packs ?? 'prompt', (s) => { server.packs = s; saveSingleServer(server); }, (why) => link?.close(why), (c) => comp(game, c), { name, uuid: await offlineUuid(name) });
  try {
    const net = await loadNetData();
    const o = game.options;
    const info = { language: 'en_us', viewDistance: o.renderDistance, chatVisibility: 0, chatColors: true, modelParts: 0x7f, mainHand: 1, textFiltering: false, allowsListing: true, particles: 0 };
    const hooks: LoginHooks = {
      status: (t) => { scr.status = t; },
      configuring: () => { configuring = true; },
      resourcePack: (c, id, url, hash, required, prompt) => { link = c; packs.push(id, url, hash, required, prompt); },
      resourcePackPop: (c, id) => { link = c; packs.pop(id); },
      codeOfConduct: (text) => new Promise<boolean>((res) => game.ui.open(new YesNoScreen(game, tr(game, 'multiplayer.codeOfConduct.title'), text, (yes) => { game.ui.open(scr); res(yes); }, tr(game, 'gui.acknowledge'), tr(game, 'menu.disconnect')))),
    };
    const { conn, config, early } = await login(a.host, a.port, name, info, hooks, { cookies, transferred: !!transfer });
    if (scr.cancelled) { conn.close(); packs.clear(); return; }
    const ref: ServerRef = { name: server.name, host: a.host, port: a.port };
    link = conn;
    const session = new RemoteSession(game, conn, config, net, ref, early, packs);
    // ClientboundLoginPacket comes first: the world opens as it says
    const opened = async (s: RemoteSession, cancelled: () => boolean): Promise<boolean> => {
      const t0 = performance.now();
      while (!s.takeLogin()) {
        if (s.ended !== null) throw new Error(s.ended);
        if (cancelled()) { s.end('Cancelled'); return false; }
        if (performance.now() - t0 > 30000) { s.end('Timed out'); throw new Error('Timed out'); }
        await new Promise((r) => setTimeout(r, 30));
      }
      return true;
    };
    const lost = (reason: string) => { game.mode = 'title'; game.controls.releaseMouse(); game.chatHud.clear(true); game.ui.open(new DisconnectedScreen(game, back, tr(game, 'disconnect.lost'), reason)); };
    const begin = (s: RemoteSession) => {
      s.cookies = cookies; s.setup = { info, hooks }; s.chain = chain;
      s.onEnded = (reason) => {
        if (game.remote !== s) return;
        const to = s.transfer;
        void game.closeWorld().then(() => {
          // (sent on to another server: the game connects there, the cookies along)
          if (to) { game.mode = 'title'; game.controls.releaseMouse(); game.chatHud.clear(true); void connect(game, back, server, { cookies, chain, address: to.host.includes(':') ? '[' + to.host + ']:' + to.port : to.host + ':' + to.port }); return; }
          lost(reason);
        });
      };
      // (a proxy moving the player on: the world goes, the configuration runs, and the next world opens on the same connection)
      s.onReconfigure = (next) => void (async () => {
        await game.clearRemoteLevel();
        let ended = false;
        game.ui.open(new ReconfigScreen(game, back, () => { ended = true; conn.close('Disconnected'); }));
        let cfg2: Configured, early2: [string, Uint8Array][];
        try { ({ cfg: cfg2, early: early2 } = await next); } catch (e) {
          if (e instanceof TransferError) { void connect(game, back, server, { cookies, chain, address: e.host + ':' + e.port }); return; }
          packs.clear(); lost(e instanceof Error ? e.message : String(e)); return;
        }
        const s2 = new RemoteSession(game, conn, cfg2, net, ref, early2, packs);
        begin(s2);
        try { if (!(await opened(s2, () => ended))) return; } catch (e) { packs.clear(); lost(e instanceof Error ? e.message : String(e)); return; }
        await game.openRemote(s2);
      })();
    };
    begin(session);
    if (!(await opened(session, () => scr.cancelled))) return;
    await game.openRemote(session);
  } catch (e) {
    packs.clear();
    if (scr.cancelled) return;
    if (e instanceof TransferError) { void connect(game, back, server, { cookies, chain, address: e.host.includes(':') ? '[' + e.host + ']:' + e.port : e.host + ':' + e.port }); return; }
    const why = e instanceof Error ? e.message : String(e);
    // (ClientCommonPacketListenerImpl.createDisconnectScreen once the login is done: the connection was lost, it did not fail)
    if (configuring) game.ui.open(new DisconnectedScreen(game, back, tr(game, 'disconnect.lost'), why));
    else failed(why);
  }
}
