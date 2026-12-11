// Menu screens laid out like the game's: title, world selection and creation, loading, pause, options, the game mode switcher.
import { Button, IconButton, Screen, Slider, TextField, LEFT } from './ui';
import type { Gfx } from './gfx';
import { Game, SaveInfo, randomSeed } from '../engine/game';
import { LegacyRandom } from '../gen/random';
import type { GameMode } from '../game/survival';
import { keyName, mouseName } from '../engine/keys';
import { ControlsScreen, VideoSettingsScreen, SoundOptionsScreen, WorldOptionsScreen, ChatOptionsScreen, AccessibilityOptionsScreen, SkinCustomizationScreen, intRange } from './controls';
import { StatsScreen } from './stats';
import { AdvancementsScreen } from './advancements';
import { NowPlayingToast } from './toasts';

export class TitleScreen extends Screen {
  backdrop = 'panorama' as const; private splash: string;
  constructor(private game: Game) { super(); const s = game.uiAssets.splashes; this.splash = s.length ? s[Math.floor(Math.random() * s.length)] : ''; }
  init() {
    const a = this.game.uiAssets, l = Math.floor(this.height / 4) + 48, cx = this.width / 2;
    this.add(new Button(cx - 100, l, 200, 20, a.tr('menu.singleplayer'), () => this.ui.open(new SelectWorldScreen(this.game, this))));
    this.add(new Button(cx - 100, l + 24, 200, 20, a.tr('menu.multiplayer'), () => {})).active = false;
    this.add(new Button(cx - 100, l + 48, 200, 20, a.tr('menu.online'), () => {})).active = false;
    // the friends, language and accessibility buttons in a row (getHorizontalPosition: three of 20 with 4 between)
    const icon = (i: number) => Math.floor(cx) - Math.trunc((3 * 20 + 2 * 4) / 2) + i * 24;
    this.add(new IconButton(icon(0), l + 72, 20, 20, 'friends/friends', 15, 15, a.tr('gui.friends.open'), () => {})).active = false;
    this.add(new IconButton(icon(1), l + 72, 20, 20, 'icon/language', 15, 15, a.tr('options.language'), () => {})).active = false;
    const access = this.add(new IconButton(icon(2), l + 72, 20, 20, 'icon/accessibility', 15, 15, a.tr('options.accessibility'), () => this.ui.open(new AccessibilityOptionsScreen(this.game, this))));
    access.tooltip = a.tr('options.accessibility.tooltip');
    this.add(new Button(cx - 100, l + 96, 98, 20, a.tr('menu.options'), () => this.ui.open(new OptionsScreen(this.game, this))));
    this.add(new Button(cx + 2, l + 96, 98, 20, a.tr('menu.quit'), () => { window.close(); }));
  }
  renderBackground(g: Gfx) { const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height); }
  narrationTitle() { return this.game.uiAssets.tr('narrator.screen.title'); }
  renderContent(g: Gfx, _mx: number, _my: number, now: number) {
    const f = g.a.files, cx = this.width / 2;
    if (f.logo) g.image(f.logo, cx - 128, 30, 256, 44, 0, 0, f.logo.width, (f.logo.height * 44) / 64);
    if (f.edition) g.image(f.edition, cx - 64, 30 + 44 - 7, 128, 14, 0, 0, f.edition.width, (f.edition.height * 14) / 16);
    // (Options.hideSplashTexts)
    if (this.splash && !this.game.options.hideSplashTexts) {
      const c = g.ctx; c.save(); c.translate(cx + 123, 69); c.rotate((-20 * Math.PI) / 180);
      let s = 1.8 - Math.abs(Math.sin(((now % 1000) / 1000) * Math.PI * 2) * 0.1); s = (s * 100) / (g.a.textWidth(this.splash) + 32);
      c.scale(s, s); g.centered(this.splash, 0, -8, 0xffff00); c.restore();
    }
    g.text('Minecraft 26.3 (web port)', 2, this.height - 10, 0xffffff);
    g.right('Copyright Mojang AB. Do not distribute!', this.width - 2, this.height - 10, 0xffffff);
  }
  onEscape() {}
}

abstract class MenuScreen extends Screen {
  title = '';
  constructor(protected game: Game, protected parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  renderContent(g: Gfx, _mx: number, _my: number, _now: number) { g.centered(this.title, this.width / 2, 15, 0xffffff); }
  onEscape() { this.ui.open(this.parent); }
}

export class SelectWorldScreen extends MenuScreen {
  private selected: SaveInfo | null = null; private playB!: Button; private delB!: Button; private scroll = 0;
  init() {
    const a = this.game.uiAssets, cx = this.width / 2; this.title = a.tr('selectWorld.title');
    this.playB = this.add(new Button(cx - 154, this.height - 52, 150, 20, a.tr('selectWorld.select'), () => { if (this.selected) void this.game.play(this.selected); }));
    this.add(new Button(cx + 4, this.height - 52, 150, 20, a.tr('selectWorld.create'), () => this.ui.open(new CreateWorldScreen(this.game, this))));
    this.delB = this.add(new Button(cx - 154, this.height - 28, 150, 20, a.tr('selectWorld.delete'), () => { const s = this.selected; if (s) this.ui.open(new ConfirmScreen(this.game, this, a.tr('selectWorld.deleteQuestion'), a.tr('selectWorld.deleteWarning', s.name), a.tr('selectWorld.deleteButton'), async () => { if (this.game.save_?.id === s.id) await this.game.closeWorld(); await this.game.saves.remove(s); this.selected = null; })); }));
    this.add(new Button(cx + 4, this.height - 28, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
    const list = this.game.saves.visible(); if (!this.selected || !list.includes(this.selected)) this.selected = list[0] ?? null;
  }
  private rows() { return this.game.saves.visible(); }
  renderContent(g: Gfx, mx: number, my: number, now: number) {
    super.renderContent(g, mx, my, now);
    const top = 32, bottom = this.height - 64, f = g.a.files, a = g.a;
    g.fill(0, top, this.width, bottom - top, 0x70000000);
    if (f.header_separator) g.tiled(f.header_separator, 0, top - 2, this.width, 2, 32); if (f.footer_separator) g.tiled(f.footer_separator, 0, bottom, this.width, 2, 32);
    const rows = this.rows(), x = this.width / 2 - 135; let y = top + 4 - this.scroll;
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top, this.width, bottom - top); g.ctx.clip();
    for (const s of rows) {
      if (s === this.selected) { g.fill(x - 2, y - 2, 274, 36, 0xff808080); g.fill(x - 1, y - 1, 272, 34, 0xff000000); }
      g.text(s.name, x + 3, y + 1, 0xffffff, false);
      g.text(`Seed ${s.seed} (${new Date(s.lastPlayed).toLocaleString()})`, x + 3, y + 12, 0x808080, false);
      // WorldSelectionList: the game mode, whether commands are allowed, the version
      g.text(a.tr('gameMode.' + (s.mode ?? 'creative')) + ((s.commands ?? true) ? ', ' + a.tr('selectWorld.commands') : '') + ', ' + a.tr('selectWorld.version') + ' 26.3', x + 3, y + 22, 0x808080, false);
      y += 36;
    }
    g.ctx.restore();
    this.playB.active = !!this.selected; this.delB.active = !!this.selected;
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (super.mouseDown(mx, my, button, dbl)) return true;
    const top = 32, bottom = this.height - 64, x = this.width / 2 - 135;
    if (button === LEFT && my >= top && my < bottom && mx >= x - 2 && mx < x + 272) {
      const i = Math.floor((my - top - 4 + this.scroll) / 36), rows = this.rows();
      if (i >= 0 && i < rows.length) { if (this.selected === rows[i] && dbl) void this.game.play(rows[i]); this.selected = rows[i]; return true; }
    }
    return false;
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean {
    const max = Math.max(0, this.rows().length * 36 + 8 - (this.height - 96));
    this.scroll = Math.min(max, Math.max(0, this.scroll - sy * 18)); return true;
  }
  keyDown(e: KeyboardEvent): boolean {
    // the arrow keys walk the list, Enter plays the selected world
    const rows = this.rows(), i = this.selected ? rows.indexOf(this.selected) : -1;
    if ((e.code === 'ArrowDown' || e.code === 'ArrowUp') && rows.length && !this.widgets.some((w) => w.focused)) { this.selected = rows[Math.min(rows.length - 1, Math.max(0, i + (e.code === 'ArrowDown' ? 1 : -1)))]; return true; }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && this.selected && !this.widgets.some((w) => w.focused)) { void this.game.play(this.selected); return true; }
    return super.keyDown(e);
  }
}

export class CreateWorldScreen extends MenuScreen {
  private name!: TextField; private seed!: TextField; private nameV = ''; private seedV = ''; private modeV: 'survival' | 'creative' = 'survival'; private diffV = 2;
  /** WorldCreationUiState.allowCommands: until it is set by hand it follows the game mode (on in creative) */
  private commandsV: boolean | null = null;
  private get commands(): boolean { return this.commandsV ?? this.modeV === 'creative'; }
  init() {
    const a = this.game.uiAssets, cx = this.width / 2; this.title = a.tr('selectWorld.create');
    if (!this.nameV) this.nameV = a.tr('selectWorld.newWorld');
    this.name = this.add(new TextField(cx - 104, 60, 208, 20, (v) => { this.nameV = v; })); this.name.setValue(this.nameV); this.name.maxLength = 32; this.name.setFocused(true);
    this.seed = this.add(new TextField(cx - 104, 108, 208, 20, (v) => { this.seedV = v; })); this.seed.setValue(this.seedV); this.seed.hint = a.tr('selectWorld.seedInfo');
    const label = () => a.tr('selectWorld.gameMode') + ': ' + a.tr('selectWorld.gameMode.' + this.modeV), cl = () => a.tr('selectWorld.allowCommands') + ': ' + a.tr(this.commands ? 'options.on' : 'options.off');
    const mode: Button = this.add(new Button(cx - 104, 136, 208, 20, label(), () => { this.modeV = this.modeV === 'survival' ? 'creative' : 'survival'; mode.label = label(); cmd.label = cl(); }));
    mode.tooltip = a.tr('selectWorld.gameMode.' + this.modeV + '.info');
    // CycleButton over Difficulty.values(): Peaceful, Easy, Normal, Hard
    const dl = () => a.tr('options.difficulty') + ': ' + a.tr('options.difficulty.' + DIFFICULTIES[this.diffV]);
    const diff: Button = this.add(new Button(cx - 104, 160, 208, 20, dl(), () => { this.diffV = (this.diffV + 1) % 4; diff.label = dl(); diff.tooltip = a.tr('options.difficulty.' + DIFFICULTIES[this.diffV] + '.info'); }));
    diff.tooltip = a.tr('options.difficulty.' + DIFFICULTIES[this.diffV] + '.info');
    const cmd: Button = this.add(new Button(cx - 104, 184, 208, 20, cl(), () => { this.commandsV = !this.commands; cmd.label = cl(); }));
    cmd.tooltip = a.tr('selectWorld.allowCommands.info');
    this.add(new Button(cx - 154, this.height - 28, 150, 20, a.tr('selectWorld.create'), () => this.create()));
    this.add(new Button(cx + 4, this.height - 28, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
  }
  private create() { const save = this.game.saves.create(this.nameV.trim() || 'New World', this.seedV.trim() || randomSeed(), false, this.modeV, this.commands, this.diffV); void this.game.play(save); }
  renderContent(g: Gfx, mx: number, my: number, now: number) {
    super.renderContent(g, mx, my, now); const a = g.a, cx = this.width / 2;
    g.text(a.tr('selectWorld.enterName'), cx - 104, 47, 0xa0a0a0);
    g.text(a.tr('selectWorld.enterSeed'), cx - 104, 95, 0xa0a0a0);
  }
  keyDown(e: KeyboardEvent): boolean { if ((e.key === 'Enter' || e.code === 'NumpadEnter') && !this.widgets.some((w) => w.focused && w instanceof Button)) { this.create(); return true; } return super.keyDown(e); }
}

export class ConfirmScreen extends MenuScreen {
  constructor(game: Game, parent: Screen, private q: string, private warn: string, private yes: string, private action: () => Promise<void>) { super(game, parent); }
  init() {
    const a = this.game.uiAssets, cx = this.width / 2, y = this.height / 6 + 96;
    this.add(new Button(cx - 155, y, 150, 20, this.yes, () => { void this.action().then(() => this.ui.open(this.parent)); }));
    this.add(new Button(cx + 5, y, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
  }
  renderContent(g: Gfx) { g.centered(this.q, this.width / 2, 70, 0xffffff); g.centered(this.warn, this.width / 2, 90, 0xffffff); }
}

export class LoadingScreen extends Screen {
  backdrop = 'none' as const; holdsPointer = true;
  /** the stars of the end portal come from the renderer (set once it has drawn them) */
  portalBackground: boolean; glPortal = false;
  /** LevelLoadingScreen.Reason: a trip through a nether portal shows the portal behind the progress */
  constructor(private game: Game, private reason: 'nether_portal' | 'end_portal' | 'other' = 'other') { super(); this.portalBackground = reason === 'end_portal'; }
  init() {}
  /** the stars of the end portal behind a trip into or out of the End (RenderPipelines.END_PORTAL over the whole screen) */
  private stars: HTMLImageElement | null = null;
  renderBackground(g: Gfx) {
    const f = g.a.files; g.fill(0, 0, this.width, this.height, 0xff101010);
    const portal = this.reason === 'nether_portal' ? this.game.renderer.atlas.spriteImage('block/nether_portal') : null;
    if (portal) { g.ctx.imageSmoothingEnabled = false; g.image(portal, 0, 0, this.width, this.height, 0, 0, portal.width, portal.height); }
    else if (this.reason === 'end_portal') {
      // (drawn by the renderer behind the interface when the world is there to draw it)
      if (this.glPortal) return;
      g.fill(0, 0, this.width, this.height, 0xff050a0d);
      if (!this.stars) { this.stars = new Image(); this.stars.src = 'entity/end_portal/end_portal.png'; }
      const im = this.stars;
      if (im.complete && im.width) { const c = g.ctx; c.save(); c.imageSmoothingEnabled = false; c.globalAlpha = 0.35; g.tiled(im, 0, 0, this.width, this.height, 128); c.restore(); }
    }
    else if (f.menu_background) g.tiled(f.menu_background, 0, 0, this.width, this.height, 32);
  }
  renderContent(g: Gfx) {
    // LevelLoadingScreen: chunk status map around the player plus progress text
    const game = this.game, cx = this.width / 2, cy = this.height / 2;
    const w = game.save_ && game.world && !game.world.disposed ? game.world : null;
    let done = 0, total = 0;
    if (w) {
      const R = Math.min(game.options.renderDistance, 12), size = 2, p = game.player, ccx = Math.floor(p.x / 16), ccz = Math.floor(p.z / 16), span = (2 * R + 1) * size;
      g.fill(cx - span / 2 - 1, cy - span / 2 - 1 + 15, span + 2, span + 2, 0xff000000);
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const c = w.get(ccx + dx, ccz + dz); total++;
        let col = 0xff545454;
        if (c) { if (c.hasMesh) { col = 0xffffffff; done++; } else if (c.stage === 2 && c.decoN === 9) col = 0xffa0a0a0; else if (c.stage === 2) col = 0xff21c600; else if (c.stage === 1) col = 0xffd1d1d1 & 0xff808080 | 0xff000000; }
        g.fill(cx - span / 2 + (dx + R) * size, cy - span / 2 + (dz + R) * size + 15, size, size, col);
      }
    }
    const pct = total ? Math.floor((done * 100) / total) : 0;
    g.centered(g.a.tr('multiplayer.downloadingTerrain'), cx, cy - 60, 0xffffff);
    g.centered(pct + '%', cx, cy - 46, 0xffffff);
  }
  onEscape() {}
}

/** PauseScreen: the game menu, or (opened with the debug key held) only the words "Game Paused" */
export class PauseScreen extends MenuScreen {
  /** the toasts leave the now playing toast to this screen */
  readonly isPause = true;
  constructor(game: Game, parent: Screen | null, private showMenu = true) {
    super(game, parent); this.handlesGlobalInput = !showMenu;
    // without its menu the pause leaves the picture as it is: no dimming, no blur
    if (!showMenu) { this.backdrop = 'none'; this.showsHud = true; }
  }
  init() {
    const a = this.game.uiAssets; this.title = a.tr(this.showMenu ? 'menu.game' : 'menu.paused');
    if (!this.showMenu) return;
    // a grid of two columns, every cell four units of padding left, right and above, fifty above the first button;
    // the whole a quarter down the free height
    const x = Math.trunc((this.width - 212) * 0.5), y = Math.trunc((this.height - 166) * 0.25);
    this.add(new Button(x + 4, y + 50, 204, 20, a.tr('menu.returnToGame'), () => this.resume()));
    this.add(new Button(x + 4, y + 74, 98, 20, a.tr('gui.advancements'), () => this.ui.open(new AdvancementsScreen(this.game, this))));
    this.add(new Button(x + 110, y + 74, 98, 20, a.tr('gui.stats'), () => this.ui.open(new StatsScreen(this.game, this))));
    // the row of small buttons: bug reports, feedback, friends, player reporting (none of them has a counterpart here)
    const icons: [string, string | null][] = [['pause_menu/bug', null], ['pause_menu/social_interactions', null], ['friends/friends', null], ['pause_menu/player_reporting', 'menu.playerReporting.no_players']];
    icons.forEach(([sprite, tip], i) => { const b = this.add(new IconButton(x + 60 + i * 24, y + 98, 20, 20, sprite, 15, 15, '', () => {})); b.active = false; if (tip) b.tooltip = a.tr(tip); });
    this.add(new Button(x + 4, y + 122, 98, 20, a.tr('menu.options'), () => this.ui.open(new OptionsScreen(this.game, this))));
    this.add(new Button(x + 110, y + 122, 98, 20, a.tr('options.worldOptions.button'), () => this.ui.open(new WorldOptionsScreen(this.game, this))));
    this.add(new Button(x + 4, y + 146, 204, 20, a.tr('menu.returnToMenu'), () => { void this.game.quitToTitle(); }));
  }
  renderBackground(g: Gfx) { if (this.showMenu) super.renderBackground(g); }
  renderContent(g: Gfx) {
    g.centered(this.title, this.width / 2, this.showMenu ? 40 : 10, 0xffffff);
    // PauseScreen.rendersNowPlayingToast: the song that plays, at the top left, while there is music to hear
    if (this.rendersNowPlaying()) NowPlayingToast.draw(g, this.game);
  }
  private rendersNowPlaying(): boolean { const o = this.game.options, s = this.game.sounds; return o.musicToast !== 'never' && s.musicVolume * s.masterVolume > 0 && this.showMenu; }
  tick() { if (this.rendersNowPlaying()) NowPlayingToast.tickNotes(this.game); }
  /** back to the game, once the browser has given the mouse back to it */
  private resume() { const c = this.game.controls; c.grabThen(() => { if (this.ui.screen === this) this.ui.close(); else if (this.ui.screen) c.releaseMouse(); else c.grabMouse(); }); }
  onEscape() { this.resume(); }
}

/** OptionsScreen: the field of view on top, then the sub screens (those the port has are enabled) */
export class OptionsScreen extends MenuScreen {
  init() {
    const a = this.game.uiAssets, o = this.game.options, g = this.game, cx = Math.floor(this.width / 2); this.title = a.tr('options.title');
    const fov = intRange(30, 110), fovText = (v: number) => { const f = fov.from(v); return a.tr('options.fov') + ': ' + (f === 70 ? a.tr('options.fov.min') : f === 110 ? a.tr('options.fov.max') : f); };
    this.add(new Slider(cx - 154, 29, 150, 20, fov.to(o.fov), fovText, (v) => { o.fov = fov.from(v); g.applyOptions(); }));
    this.add(new Button(cx + 4, 29, 150, 20, a.tr('options.online'), () => {})).active = false;
    // HeaderAndFooterLayout: the header is 61 high, the contents start 30 below it unless the screen is too low for that
    const y0 = Math.min(61 + 30, this.height - 33 - 120);
    const rows: [string, (() => Screen) | null][] = [
      ['options.skinCustomisation', () => new SkinCustomizationScreen(g, this)], ['options.sounds', () => new SoundOptionsScreen(g, this)],
      ['options.video', () => new VideoSettingsScreen(g, this)], ['options.controls', () => new ControlsScreen(g, this)],
      ['options.language', null], ['options.chat', () => new ChatOptionsScreen(g, this)],
      ['options.resourcepack', null], ['options.accessibility', () => new AccessibilityOptionsScreen(g, this)],
      ['options.telemetry', null], ['options.credits_and_attribution', null],
    ];
    rows.forEach(([key, open], i) => { const b = this.add(new Button(i % 2 === 0 ? cx - 154 : cx + 4, y0 + Math.floor(i / 2) * 24, 150, 20, a.tr(key), () => { if (open) this.ui.open(open()); })); b.active = !!open; });
    this.add(new Button(cx - 100, this.height - 27, 200, 20, a.tr('gui.done'), () => this.onEscape()));
  }
  renderContent(g: Gfx) { g.centered(this.title, this.width / 2, 12, 0xffffff); }
  onEscape() { this.game.options.save(); this.ui.open(this.parent); }
}

/**
 * GameModeSwitcherScreen (F3 + F4): the four game modes side by side. F4 walks them, the pointer picks one, and letting go
 * of F3 switches to the chosen mode.
 */
/** Difficulty.values(), by id */
const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard'];
const SWITCHER: [GameMode, string][] = [['creative', 'grass_block'], ['survival', 'iron_sword'], ['adventure', 'buried_treasure_map'], ['spectator', 'ender_eye']];
export class GameModeSwitcherScreen extends Screen {
  pauses = false; backdrop = 'none' as const;
  private current: number; private firstX = 0; private firstY = 0; private setFirst = false;
  constructor(private game: Game) {
    super();
    // getDefaultSelected: the mode before this one, else the other of creative and survival
    const sv = game.survival, def: GameMode = sv.previousMode ?? (sv.mode === 'creative' ? 'survival' : 'creative');
    this.current = Math.max(0, SWITCHER.findIndex((e) => e[0] === def));
  }
  init() {}
  private slotX(i: number) { return Math.floor(this.width / 2) - 59 + i * 31; }
  private get slotY() { return Math.floor(this.height / 2) - 31; }
  renderBackground(g: Gfx) { const im = g.a.files.gamemode_switcher; if (im) g.image(im, Math.floor(this.width / 2) - 62, Math.floor(this.height / 2) - 31 - 27, 125, 75, 0, 0, 125, 75); }
  renderContent(g: Gfx, mx: number, my: number) {
    const game = this.game, a = game.uiAssets, cx = Math.floor(this.width / 2), cy = Math.floor(this.height / 2);
    game.icons.setScale(g.scale);
    g.centered(a.tr('gameMode.' + SWITCHER[this.current][0]), cx, cy - 31 - 20, 0xffffff);
    const next = a.tr('debug.gamemodes.select_next', '§b' + game.keyLabel(game.options.keys.debugSwitchGameMode) + '§r');
    g.centeredFormatted(next, cx, cy + 5, 0xffffff);
    if (!this.setFirst) { this.firstX = mx; this.firstY = my; this.setFirst = true; }
    const moved = this.firstX !== mx || this.firstY !== my, y = this.slotY, selected = this.current;
    for (let i = 0; i < SWITCHER.length; i++) {
      const x = this.slotX(i);
      g.sprite('gamemode_switcher/slot', x, y, 26, 26);
      if (i === selected) g.sprite('gamemode_switcher/selection', x, y, 26, 26);
      game.icons.draw(g.ctx, SWITCHER[i][1], x + 5, y + 5);
      // the pointer chooses once it has moved since the screen opened (or since F4 was last pressed)
      if (moved && mx >= x && mx < x + 26 && my >= y && my < y + 26) this.current = i;
    }
  }
  private apply() {
    const g = this.game, mode = SWITCHER[this.current][0];
    if (g.cheats && mode !== g.survival.mode) g.setGameMode(mode);
    this.ui.close();
  }
  keyDown(e: KeyboardEvent): boolean {
    if (this.game.options.keys.debugSwitchGameMode.matches(keyName(e.code))) { this.setFirst = false; this.current = (this.current + 1) % SWITCHER.length; return true; }
    return super.keyDown(e);
  }
  keyUp(e: KeyboardEvent): boolean {
    if (this.game.options.keys.debugModifier.matches(keyName(e.code))) { this.apply(); return true; }
    return super.keyUp(e);
  }
  mouseUp(mx: number, my: number, button = 0): boolean {
    if (this.game.options.keys.debugModifier.matches(mouseName(button))) { this.apply(); return true; }
    return super.mouseUp(mx, my, button);
  }
}

/** InBedChatScreen: nothing but the button to get up again (and Escape does the same) */
export class InBedScreen extends Screen {
  pauses = false; keepsCrosshair = true;
  constructor(private game: Game) { super(); }
  init() {
    const a = this.game.uiAssets;
    this.add(new Button(this.width / 2 - 100, this.height - 40, 200, 20, a.tr('multiplayer.stopSleeping'), () => this.game.sleep.stop(false)));
  }
  renderBackground() { /* the world stays visible behind the closing eyes */ }
  onEscape() { this.game.sleep.stop(false); }
}

/** DeathScreen: the world keeps running behind a red veil until the player respawns */
/**
 * ConfirmScreen: the title, the message (wrapped 50 short of the screen's width, centred) and Yes and No (or other words),
 * all in one column in the middle of the screen; Escape answers No once the buttons work. `delay` ticks keep the buttons
 * off at first (setDelay).
 */
export class YesNoScreen extends Screen {
  private yes!: Button; private no!: Button; private lines: string[] = [];
  constructor(private game: Game, private q: string, private message: string, private answer: (yes: boolean) => void, private yesLabel = game.uiAssets.tr('gui.yes'), private noLabel = game.uiAssets.tr('gui.no'), public delay = 0) { super(); }
  narrationTitle() { return [this.q, this.message].filter((t) => t).join('. ').replace(/\u00a7./g, ''); }
  init() {
    const g = this.ui.g;
    this.lines = this.message ? g.wrap(this.message, this.width - 50).slice(0, 15) : [];
    // LinearLayout: the title, eight, the message, eight, then the buttons 16 lower, centred in the screen
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), by = top + h - 20, cx = Math.trunc(this.width / 2);
    this.yes = this.add(new Button(cx - 152, by, 150, 20, this.yesLabel, () => this.answer(true)));
    this.no = this.add(new Button(cx + 2, by, 150, 20, this.noLabel, () => this.answer(false)));
    if (this.delay > 0) { this.yes.active = false; this.no.active = false; }
  }
  tick() { if (--this.delay === 0) { this.yes.active = true; this.no.active = true; } }
  renderContent(g: Gfx) {
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), cx = Math.trunc(this.width / 2);
    g.centered(this.q, cx, top, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, cx, top + 17 + i * 9, 0xffffff));
  }
  keyDown(e: KeyboardEvent): boolean { if (this.delay <= 0 && e.code === 'Escape') { this.answer(false); return true; } return super.keyDown(e); }
  onEscape() {}
}

/**
 * DeathScreen: "You Died!" twice the size, the cause of death and the score (the experience gained since the last respawn);
 * the buttons wake up after a second. Leaving for the title screen asks first (the player stays dead in the world, and comes
 * back to this screen).
 */
export class DeathScreen extends Screen {
  pauses = false; allowedInPortal = true; private age = 0; private buttons: Button[] = [];
  constructor(private game: Game, private cause: string | null) { super(); }
  init() {
    const a = this.game.uiAssets, cx = this.width / 2, y = Math.floor(this.height / 4);
    this.age = 0;
    this.buttons = [
      this.add(new Button(cx - 100, y + 72, 200, 20, a.tr('deathScreen.respawn'), () => { this.game.survival.respawn(); this.ui.close(); })),
      this.add(new Button(cx - 100, y + 96, 200, 20, a.tr('deathScreen.titleScreen'), () => this.exitToTitle())),
    ];
    for (const b of this.buttons) b.active = false;
  }
  /** handleExitToTitleScreen: are you sure? Title Screen or Respawn, a second before either works */
  private exitToTitle() {
    const g = this.game, a = g.uiAssets;
    const confirm = new YesNoScreen(g, a.tr('deathScreen.quit.confirm'), '', (yes) => {
      if (yes) void g.quitToTitle();
      else { g.survival.respawn(); this.ui.close(); }
    }, a.tr('deathScreen.titleScreen'), a.tr('deathScreen.respawn'), 20);
    confirm.pauses = false; confirm.allowedInPortal = true; confirm.renderBackground = (gf: Gfx) => gf.gradient(0, 0, confirm.width, confirm.height, 0x60500000, 0xa0803030);
    this.ui.open(confirm);
  }
  tick() { this.age++; if (this.age === 20) for (const b of this.buttons) b.active = true; }
  renderBackground(g: Gfx) { g.gradient(0, 0, this.width, this.height, 0x60500000, 0xa0803030); }
  renderContent(g: Gfx) {
    const a = this.game.uiAssets, c = g.ctx, cx = Math.trunc(this.width / 2);
    c.save(); c.scale(2, 2); g.centered(a.tr('deathScreen.title'), Math.trunc(cx / 2), 30, 0xffffff); c.restore();
    if (this.cause) g.centered(this.cause, cx, 85, 0xffffff);
    g.centeredFormatted(a.tr('deathScreen.score.value', '\u00a7e' + this.game.survival.score), cx, 100, 0xffffff);
  }
  onEscape() { /* death has to be acknowledged */ }
  keyDown(): boolean { return true; }
}

/**
 * WinScreen: after the first trip home from the End, the end poem and the credits roll up over the stars of the end portal
 * (half a unit a tick; space speeds them up five times, each control key fifteen more, the up arrow runs them back). At the
 * end, or with Escape, the player wakes up at home.
 */
export class WinScreen extends Screen {
  backdrop = 'none' as const; allowedInPortal = true;
  /** Musics.CREDITS */
  music = { sound: 'minecraft:music.credits', min_delay: 0, max_delay: 0, replace_current_music: true };
  private lines: string[] = []; private centered = new Set<number>(); private started = false; private finished = false;
  private scroll = 0; private base: number; private speed: number; private dir = 1; private fast = false; private mods = new Set<string>(); private last = -1;
  private stars: HTMLImageElement | null = null; private vignette: HTMLCanvasElement | null = null;
  constructor(private game: Game, private poem: boolean, private onFinished: () => void) { super(); this.base = poem ? 0.5 : 0.75; this.speed = this.base; this.portalBackground = poem; }
  private respawn() { if (this.finished) return; this.finished = true; this.onFinished(); }
  init() {
    if (this.started) return;
    this.started = true;
    const get = (f: string) => fetch('ui/' + f).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    void Promise.all([get('end.txt'), get('credits.json'), get('postcredits.txt')]).then(([poem, credits, post]) => {
      const g = this.ui.g, lines: string[] = [], centered = new Set<number>(), empty = () => lines.push('');
      // (BufferedReader.readLine: a last line break ends the last line, it does not start another)
      const readLines = (t: string) => { const l = t.split(/\r\n|\r|\n/); if (l.length && l[l.length - 1] === '') l.pop(); return l; };
      const addPoem = (text: string) => {
        const r = new LegacyRandom(8124371n), OBF = '§f§k§a§b';
        for (let line of readLines(text)) {
          line = line.split('PLAYERNAME').join('Player');
          for (let pos = line.indexOf(OBF); pos !== -1; pos = line.indexOf(OBF)) line = line.slice(0, pos) + '§f§k' + 'XXXXXXXX'.substring(0, r.nextIntB(4) + 3) + line.slice(pos + OBF.length);
          // Font.split at 256 units, the colour carried on to the next line
          let carry = '';
          for (const part of line === '' ? [] : g.wrap(line, 256)) {
            lines.push(carry + part);
            const codes = (carry + part).match(/§[0-9a-fk-or]/gi); if (codes) carry = codes.join('');
          }
          empty();
        }
        for (let i = 0; i < 8; i++) empty();
      };
      const credit = (s: string, center: boolean) => { if (center) centered.add(lines.length); lines.push(s); };
      if (this.poem) addPoem(poem);
      try {
        for (const sec of JSON.parse(credits || '[]')) {
          credit('§f============', true); credit('§e' + sec.section, true); credit('§f============', true); empty(); empty();
          for (const d of sec.disciplines ?? []) {
            if (d.discipline) { credit('§e' + d.discipline, true); empty(); empty(); }
            for (const t of d.titles ?? []) {
              credit('§7' + t.title, false);
              for (const n of t.names ?? []) credit('§f           ' + n, false);
              empty(); empty();
            }
          }
        }
      } catch (e) { console.error("Couldn't load credits", e); }
      if (this.poem) addPoem(post);
      this.lines = lines; this.centered = centered;
    });
  }
  private calcSpeed() { this.speed = this.fast ? this.base * (5 + this.mods.size * 15) * this.dir : this.base * this.dir; }
  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.respawn(); return true; }
    if (e.code === 'ArrowUp') this.dir = -1; else if (e.code === 'ControlLeft' || e.code === 'ControlRight') this.mods.add(e.code); else if (e.code === 'Space') this.fast = true;
    this.calcSpeed(); return true;
  }
  keyUp(e: KeyboardEvent): boolean {
    if (e.code === 'ArrowUp') this.dir = 1;
    if (e.code === 'Space') this.fast = false; else if (e.code === 'ControlLeft' || e.code === 'ControlRight') this.mods.delete(e.code);
    this.calcSpeed(); return true;
  }
  tick() { if (this.lines.length && this.scroll > this.lines.length * 12 + this.height + this.height + 24) this.respawn(); }
  onEscape() { this.respawn(); }
  /** the stars of the end portal come from the renderer (set once it has drawn them) */
  portalBackground = true; glPortal = false;
  renderBackground(g: Gfx) {
    const f = g.a.files;
    if (this.poem) {
      // the stars of the end portal over the whole screen (by the renderer, unless it has not drawn them)
      if (this.glPortal) return;
      g.fill(0, 0, this.width, this.height, 0xff050a0d);
      if (!this.stars) { this.stars = new Image(); this.stars.src = 'entity/end_portal/end_portal.png'; }
      const im = this.stars;
      if (im.complete && im.width) { const c = g.ctx; c.save(); c.imageSmoothingEnabled = false; c.globalAlpha = 0.35; g.tiled(im, 0, 0, this.width, this.height, 128); c.restore(); }
    } else if (f.menu_background) {
      // the menu background, drifting with the scroll
      const c = g.ctx; c.save(); c.translate(0, -((this.scroll * 0.5) % 32)); g.tiled(f.menu_background, 0, 0, this.width, this.height + 32, 32); c.restore();
    }
  }
  renderContent(g: Gfx, _mx: number, _my: number, now: number) {
    // RenderPipelines.VIGNETTE: the picture darkened by the vignette (what is under it times one less its colour), which is
    // black laid over it with the vignette's colour as its opacity
    const vim = g.a.files.credits_vignette;
    if (vim && vim.complete && vim.width) {
      if (!this.vignette) {
        const cv = document.createElement('canvas'); cv.width = vim.width; cv.height = vim.height;
        const x = cv.getContext('2d')!; x.drawImage(vim, 0, 0);
        const d = x.getImageData(0, 0, cv.width, cv.height), px = d.data;
        for (let i = 0; i < px.length; i += 4) { const a = Math.max(px[i], px[i + 1], px[i + 2]) * (px[i + 3] / 255); px[i] = px[i + 1] = px[i + 2] = 0; px[i + 3] = a; }
        x.putImageData(d, 0, 0); this.vignette = cv;
      }
      const c = g.ctx; c.save(); c.imageSmoothingEnabled = true; c.drawImage(this.vignette, 0, 0, this.width, this.height); c.restore();
    }
    // (the scroll moves by the real time since the last frame, in ticks)
    const dt = this.last < 0 ? 0 : Math.min((now - this.last) / 50, 10); this.last = now;
    this.scroll = Math.max(0, this.scroll + dt * this.speed);
    const f = g.a.files, logoX = Math.floor(this.width / 2) - 128, logoY = this.height + 50, yOffs = -this.scroll, c = g.ctx;
    c.save(); c.translate(0, yOffs);
    if (f.logo) g.image(f.logo, logoX, logoY, 256, 44, 0, 0, f.logo.width, (f.logo.height * 44) / 64);
    if (f.edition) g.image(f.edition, logoX + 64, logoY + 44 - 7, 128, 14, 0, 0, f.edition.width, (f.edition.height * 14) / 16);
    let y = logoY + 100;
    for (let i = 0; i < this.lines.length; i++) {
      // the last line stops in the middle of the screen
      if (i === this.lines.length - 1) { const diff = y + yOffs - (this.height / 2 - 6); if (diff < 0) c.translate(0, -diff); }
      if (y + yOffs + 12 + 8 > 0 && y + yOffs < this.height) {
        const line = this.lines[i];
        if (this.centered.has(i)) g.formatted(line, logoX + 128 - Math.floor(g.formattedWidth(line) / 2), y, 0xffffff);
        else g.formatted(line, logoX, y, 0xffffff);
      }
      y += 12;
    }
    c.restore();
  }
}
