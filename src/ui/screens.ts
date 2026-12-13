// Menu screens laid out like the game's: title, world selection and creation, loading, pause, options, the game mode switcher.
import { SocialInteractionsScreen } from './social';
import { res } from '../engine/resourcepacks';
import { makeBackupAndShowToast } from '../engine/backup';
import { renderText } from '../game/cmd/text';
import { splitStyled } from './hover';
import { Button, IconButton, Screen, Slider, TextField, LEFT, uiSound } from './ui';
import type { Gfx } from './gfx';
import { Game, SaveInfo, randomSeed, levelName, resultFolder } from '../engine/game';
import { SelectionList, type ListEntry } from './selectlist';
import { worldIcons } from '../engine/worldicons';
import { LegacyRandom } from '../gen/random';
import type { GameMode } from '../game/survival';
import { keyName, mouseName } from '../engine/keys';
import { ControlsScreen, VideoSettingsScreen, SoundOptionsScreen, WorldOptionsScreen, ChatOptionsScreen, AccessibilityOptionsScreen, SkinCustomizationScreen, GameRulesScreen, OnlineOptionsScreen, ConfirmLinkScreen, intRange } from './controls';
import { AVAILABLE_RULES, rulesFor, savedRuleValues, type RuleValue } from '../game/gamerules';
import { CreateFlatWorldScreen, CreateBuffetWorldScreen } from './worldcustom';
import type { FlatSettings } from '../gen/chunkgen';
import { StatsScreen } from './stats';
import { AdvancementsScreen } from './advancements';
import { NowPlayingToast } from './toasts';
import { PackSelectionScreen, AlertScreen } from './packscreen';
import { ModsScreen } from './modscreen';
import { MultiplayerWarningScreen } from './multiplayer';
import { LanguageSelectScreen, CreditsAndAttributionScreen } from './language';
import { DataPacks, isExperimental } from '../game/datapacks';
import { Store } from '../engine/storage';

export class TitleScreen extends Screen {
  backdrop = 'panorama' as const; private splash: string;
  constructor(private game: Game) { super(); const s = game.uiAssets.splashes; this.splash = s.length ? s[Math.floor(Math.random() * s.length)] : ''; }
  init() {
    const a = this.game.uiAssets, l = Math.floor(this.height / 4) + 48, cx = this.width / 2;
    this.add(new Button(cx - 100, l, 200, 20, a.tr('menu.singleplayer'), () => this.ui.open(new SelectWorldScreen(this.game, this))));
    this.add(new Button(cx - 100, l + 24, 200, 20, a.tr('menu.multiplayer'), () => this.ui.open(MultiplayerWarningScreen.open(this.game, this))));
    // (Realms has no counterpart here: half of its place goes to the mods, MODDING.md)
    this.add(new Button(cx - 100, l + 48, 98, 20, a.tr('menu.online'), () => {})).active = false;
    this.add(new Button(cx + 2, l + 48, 98, 20, 'Mods', () => this.ui.open(new ModsScreen(this.game, this))));
    // the friends, language and accessibility buttons in a row (getHorizontalPosition: three of 20 with 4 between)
    const icon = (i: number) => Math.floor(cx) - Math.trunc((3 * 20 + 2 * 4) / 2) + i * 24;
    this.add(new IconButton(icon(0), l + 72, 20, 20, 'friends/friends', 15, 15, a.tr('gui.friends.open'), () => {})).active = false;
    this.add(new IconButton(icon(1), l + 72, 20, 20, 'icon/language', 15, 15, a.tr('options.language'), () => this.ui.open(new LanguageSelectScreen(this.game, this))));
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
    g.text('Minecraft 26.4 (web port)', 2, this.height - 10, 0xffffff);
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

/** StringWidget with a width: the text cut short with an ellipsis */
function clipText(g: Gfx, s: string, w: number): string {
  if (g.formattedWidth(s) <= w) return s;
  let out = s; while (out && g.formattedWidth(out + '...') > w) out = out.slice(0, -1);
  return out + '...';
}
/** WorldSelectionList.DATE_FORMAT: the short date and time of where the game runs */
const shortDate = (ms: number) => new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms)).replace(/[  ]/g, ' ');
/** WorldListEntry: the text is as wide as the row less the picture (getRowWidth - getTextX - 2, the entry still at 0) */
const WORLD_TEXT_W = 270 - (2 + 32 + 3) - 2;
/** WorldSelectionList.WorldListEntry: the world's picture, its name, its folder with when it was last played, and what it is */
class WorldRow implements ListEntry {
  constructor(readonly save: SaveInfo, private screen: SelectWorldScreen) {}
  draw(g: Gfx, x: number, y: number, _w: number, _h: number, hovered: boolean) {
    const s = this.save, scr = this.screen, a = g.a, tx = x + 32 + 3;
    // (LevelSummary.createInfo: a hardcore world's mode in red, then commands and the version)
    const mode = s.defaultMode ?? s.mode ?? 'creative';
    const info = (s.hardcore ? '§#ff0000' + a.tr('gameMode.hardcore') + '§r' : a.tr('gameMode.' + mode)) + ((s.commands ?? true) ? ', ' + a.tr('selectWorld.commands') : '') + (s.experimental ? ', §e' + a.tr('selectWorld.experimental') + '§r' : '') + ', ' + a.tr('selectWorld.version') + ' 26.4';
    const lines: [string, number][] = [[levelName(s), 0xffffff], [(s.folder ?? s.name) + (s.lastPlayed ? ' (' + shortDate(s.lastPlayed) + ')' : ''), 0x808080], [info, 0x808080]];
    lines.forEach(([t, rgb], i) => {
      const ty = y + [1, 12, 21][i], shown = clipText(g, t, WORLD_TEXT_W);
      g.formatted(shown, tx, ty, rgb);
      // (the whole text as the tooltip of one cut short)
      if (shown !== t && scr.mx >= tx && scr.mx < tx + WORLD_TEXT_W && scr.my >= ty && scr.my < ty + 9) scr.tip = rgb === 0xffffff ? t : '§7' + t;
    });
    const icon = worldIcons.image(s.id) ?? a.files.unknown_server;
    if (icon) g.image(icon, x, y, 32, 32, 0, 0, icon.width, icon.height);
    if (hovered) {
      g.fill(x, y, 32, 32, 0xa0909090);
      const over = scr.mx - x >= 0 && scr.mx - x < 32 && scr.my - y >= 0 && scr.my - y < 32;
      g.sprite(over ? 'world_list/join_highlighted' : 'world_list/join', x, y, 32, 32);
      if (over) g.requestCursor('pointer');
    }
  }
}
/**
 * SelectWorldScreen: the title and the search box above (HeaderAndFooterLayout, 49 high), the worlds that match (by
 * name or folder) in the list, Play Selected World and Create New World, then Edit, Delete, Re-Create and Back below
 * (60 high). No world is selected at first; a click on a world's picture, a double click or Enter plays it.
 */
export class SelectWorldScreen extends MenuScreen {
  private list: SelectionList<WorldRow> | null = null; private search: TextField | null = null; private filter = '';
  private playB: Button | null = null; private editB: Button | null = null; private delB: Button | null = null; private recB: Button | null = null;
  mx = 0; my = 0; tip: string | null = null;
  init() {
    const a = this.game.uiAssets, W = this.width, H = this.height; this.title = a.tr('selectWorld.title');
    // (WorldSelectionList.handleNewLevels: with no world at all a new one is made, and Cancel goes back to the title)
    if (!this.game.saves.visible().length) { this.ui.open(new CreateWorldScreen(this.game, this.parent)); return; }
    const search = (this.search = this.add(new TextField(Math.trunc((W - 200) / 2), 21, 200, 20, (v) => { if (v !== this.filter) { this.filter = v; this.fillRows(); } })));
    search.hint = '§7§o' + a.tr('gui.selectWorld.search'); search.setValue(this.filter); search.setFocused(true);
    const list = (this.list = this.add(new SelectionList<WorldRow>(0, 49, W, H - 49 - 60, 36)));
    list.rowWidth = 270;
    list.onSelect = () => this.updateButtons();
    // WorldListEntry.mouseClicked: a double click, or a click on the picture, plays
    list.onClick = (e, dbl) => { const y = list.entryY(e); if (y === null) return; const rx = this.mx - (list.rowLeft() + 2), ry = this.my - (y + 2); if (dbl || (rx >= 0 && rx < 32 && ry >= 0 && ry < 32)) { uiSound.click(); this.join(e.save); } };
    list.onActivate = (e) => { uiSound.click(); this.join(e.save); };
    // the footer's grid: four columns of 71, 8 apart, the first two buttons over two columns each
    const x0 = Math.trunc((W - 308) / 2), fy = H - 52;
    this.playB = this.add(new Button(x0, fy, 150, 20, a.tr('selectWorld.select'), () => { const e = list.selected; if (e) this.join(e.save); }));
    this.add(new Button(x0 + 158, fy, 150, 20, a.tr('selectWorld.create'), () => this.ui.open(new CreateWorldScreen(this.game, this))));
    this.editB = this.add(new Button(x0, fy + 24, 71, 20, a.tr('selectWorld.edit'), () => { const e = list.selected; if (e) this.ui.open(new EditWorldScreen(this.game, this, e.save)); }));
    this.delB = this.add(new Button(x0 + 79, fy + 24, 71, 20, a.tr('selectWorld.delete'), () => {
      const e = list.selected; if (!e) return;
      const s = e.save;
      this.ui.open(new ConfirmScreen(this.game, this, a.tr('selectWorld.deleteQuestion'), a.tr('selectWorld.deleteWarning', levelName(s)), a.tr('selectWorld.deleteButton'), async () => { if (this.game.save_?.id === s.id) await this.game.closeWorld(); await this.game.saves.remove(s); }));
    }));
    this.recB = this.add(new Button(x0 + 158, fy + 24, 71, 20, a.tr('selectWorld.recreate'), () => { const e = list.selected; if (e) void this.recreate(e.save); }));
    this.add(new Button(x0 + 237, fy + 24, 71, 20, a.tr('gui.back'), () => this.onEscape()));
    this.fillRows();
  }
  /** WorldSelectionList.fillLevels: the worlds whose name or folder has the filter in it, the one selected kept if it is among them */
  private fillRows() {
    const list = this.list; if (!list) return;
    const f = this.filter.toLowerCase(), keep = list.selected?.save.id;
    const rows = this.game.saves.visible().filter((s) => levelName(s).toLowerCase().includes(f) || (s.folder ?? s.name).toLowerCase().includes(f)).map((s) => new WorldRow(s, this));
    list.replace(rows);
    list.setSelected(rows.find((r) => r.save.id === keep) ?? null);
  }
  private updateButtons() {
    const on = !!this.list?.selected;
    for (const b of [this.playB, this.editB, this.delB, this.recB]) if (b) b.active = on;
  }
  /**
   * WorldListEntry.joinWorld (WorldOpenFlows.openWorldCheckWorldStemCompatibility): a world with experiments asks first,
   * with a backup on offer
   */
  private join(s: SaveInfo) {
    if (!s.experimental) { void this.game.play(s); return; }
    const a = this.game.uiAssets;
    this.ui.open(new BackupConfirmScreen(this.game, a.tr('selectWorld.backupQuestion.experimental'), a.tr('selectWorld.backupWarning.experimental'), () => this.ui.open(this), (backup) => {
      void (backup ? makeBackupAndShowToast(this.game, s) : Promise.resolve(true)).then(() => this.game.play(s));
    }));
  }
  /**
   * WorldListEntry.recreateWorld: the world's data read (its game rules and data packs), then the creation screen with
   * what the world was made with; an error says so and goes back
   */
  private async recreate(s: SaveInfo) {
    const a = this.game.uiAssets;
    this.ui.open(new GenericMessageScreen(this.game, a.tr('selectWorld.data_read')));
    try {
      const store = new Store(s.id); await store.open();
      const saved = await store.getMeta<{ rules?: Record<string, RuleValue>; tickSpeed?: number; fireRadius?: number; portalDelay?: number; portalCreativeDelay?: number }>('player');
      const packs = new DataPacks(); await packs.copyFrom(store); store.close();
      this.ui.open(CreateWorldScreen.fromExisting(this.game, this, s, saved ?? null, packs));
    } catch (e) {
      console.warn('recreate', e);
      this.ui.open(new AlertScreen(this.game, a.tr('selectWorld.recreate.error.title'), a.tr('selectWorld.recreate.error.text'), () => this.ui.open(this)));
    }
  }
  renderContent(g: Gfx, mx: number, my: number) {
    this.mx = mx; this.my = my; this.tip = null;
    g.centered(this.title, this.width / 2, 8, 0xffffff);
  }
  renderOver(g: Gfx, mx: number, my: number) { if (this.tip) g.tooltip(g.split(this.tip, 170), mx, my); }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.list?.scrolled(sy); return true; }
  keyDown(e: KeyboardEvent): boolean {
    const list = this.list, search = this.search;
    // (the focus moves down from the search box to the list, which takes its first world, and up again past the first)
    if (list && search?.focused && e.code === 'ArrowDown' && list.entries.length) { search.setFocused(false); list.focused = true; if (!list.selected) list.setSelected(list.entries[0]); list.scrollTo(list.selected!); return true; }
    if (list?.focused && e.code === 'ArrowUp' && list.selected === list.entries[0]) { list.focused = false; list.setSelected(null); search?.setFocused(true); return true; }
    return super.keyDown(e);
  }
}

/** GenericMessageScreen: one line in the middle while something is done */
export class GenericMessageScreen extends MenuScreen {
  constructor(game: Game, private message: string) { super(game, null); }
  init() {}
  renderContent(g: Gfx) { g.centered(this.message, this.width / 2, Math.trunc(this.height / 2) - 4, 0xffffff); }
  onEscape() {}
}

/**
 * EditWorldScreen: the world's name (Save keeps it, Enter too), and what can be done to the world. With no folder to open
 * here, its data packs are chosen in place of Open World Folder; Reset Icon lets its picture go. Backups and optimizing are
 * not here.
 */
export class EditWorldScreen extends MenuScreen {
  private nameV: string; private nameBox: TextField | null = null;
  constructor(game: Game, parent: Screen, private save: SaveInfo) { super(game, parent); this.nameV = save.name; }
  init() {
    const a = this.game.uiAssets, cx = Math.trunc(this.width / 2), x = cx - 100;
    // LinearLayout(5 apart), in the middle of the screen: a gap, the label and the box, five buttons, a gap, Save and Cancel
    const top = Math.trunc((this.height - 234) / 2);
    let save: Button | null = null;
    const box = (this.nameBox = this.add(new TextField(x, top + 39, 200, 20, (v) => { this.nameV = v; if (save) save.active = this.nameV.trim() !== ''; })));
    box.maxLength = 32; box.setValue(this.nameV); box.setFocused(true);
    // (the world's picture goes: a new one is taken the next time it is played)
    const reset: Button = this.add(new Button(x, top + 64, 200, 20, a.tr('selectWorld.edit.resetIcon'), () => { worldIcons.remove(this.save.id); reset.active = false; }));
    reset.active = worldIcons.has(this.save.id);
    this.add(new Button(x, top + 89, 200, 20, a.tr('selectWorld.dataPacks'), () => void this.openDataPacks()));
    // (the backup is offered as a download: the browser keeps it where it keeps downloads)
    this.add(new Button(x, top + 114, 200, 20, a.tr('selectWorld.edit.backup'), () => { void makeBackupAndShowToast(this.game, this.save).then(() => this.onEscape()); }));
    this.add(new Button(x, top + 139, 200, 20, a.tr('selectWorld.edit.backupFolder'), () => {})).active = false;
    this.add(new Button(x, top + 164, 200, 20, a.tr('selectWorld.edit.optimize'), () => {})).active = false;
    save = this.add(new Button(x, top + 214, 98, 20, a.tr('selectWorld.edit.save'), () => this.rename()));
    this.add(new Button(x + 102, top + 214, 98, 20, a.tr('gui.cancel'), () => this.onEscape()));
    save.active = this.nameV.trim() !== '';
  }
  /** onRename: the new name kept, back to the list */
  private rename() { this.save.name = this.nameV; this.game.saves.persist(); this.onEscape(); }
  /** the world's packs: those of the world in play (read again when chosen), or those kept in its store */
  private async openDataPacks() {
    const g = this.game, loaded = g.save_?.id === this.save.id;
    let packs = g.datapacks, store: Store | null = null;
    if (!loaded) { store = new Store(this.save.id); await store.open(); packs = new DataPacks(); await packs.open(store); }
    this.ui.open(new PackSelectionScreen(g, this, packs, g.uiAssets.tr('dataPack.title'), (sel) => {
      if (loaded) void g.reloadPacks(sel);
      else { packs.select(sel); void packs.flush().then(() => store?.close()); }
    }));
  }
  renderContent(g: Gfx) { const top = Math.trunc((this.height - 234) / 2); g.text(this.game.uiAssets.tr('selectWorld.enterName'), Math.trunc(this.width / 2) - 100, top + 25, 0xaaaaaa); }
  keyDown(e: KeyboardEvent): boolean {
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && this.nameBox?.focused) { if (this.nameV.trim()) this.rename(); else this.onEscape(); return true; }
    return super.keyDown(e);
  }
}

/** MenuTabBar: the tabs share at most 400 units less the margins, in steps of two (MenuTabBar.arrangeElements) */
export function menuTabs(width: number, labels: string[]): { x: number; w: number; label: string }[] {
  const roundToward = (v: number, m: number) => Math.trunc(v / m) * m;
  const tabsWidth = Math.min(400, width) - 28, w = roundToward(Math.trunc(tabsWidth / labels.length), 2), x0 = roundToward(Math.trunc((width - tabsWidth) / 2), 2);
  return labels.map((label, i) => ({ x: x0 + i * w, w, label }));
}
/** MenuTabBar and MenuTabButton: the separator either side, the tabs, the menu background inside the selected one and its underline */
export function drawMenuTabs(g: Gfx, width: number, tabs: { x: number; w: number; label: string }[], selected: number, mx: number, my: number) {
  const f = g.a.files, H = 24;
  if (f.header_separator) { g.tiled(f.header_separator, 0, H - 2, tabs[0].x, 2, 32); const end = tabs[tabs.length - 1].x + tabs[tabs.length - 1].w; g.tiled(f.header_separator, end, H - 2, width - end, 2, 32); }
  tabs.forEach((t, i) => {
    const sel = i === selected, over = mx >= t.x && my >= 0 && mx < t.x + t.w && my < H;
    g.sprite(sel ? (over ? 'widget/tab_selected_highlighted' : 'widget/tab_selected') : over ? 'widget/tab_highlighted' : 'widget/tab', t.x, 0, t.w, H);
    if (sel) {
      if (f.menu_background) g.tiled(f.menu_background, t.x + 2, 2, t.w - 4, H - 2, 32);
      const uw = Math.min(g.a.textWidth(t.label), t.w - 4), ul = t.x + Math.trunc((t.w - uw) / 2);
      g.fill(ul, H - 2, uw, 1, 0xffffffff);
    }
    g.centered(t.label, t.x + t.w / 2, Math.trunc(((sel ? 0 : 3) + H - 9) / 2) + 1, 0xffffff);
    if (over) g.requestCursor('pointer');
  });
}

type CreateMode = 'survival' | 'hardcore' | 'creative';
/**
 * CreateWorldScreen with WorldCreationUiState: the Game tab (name, game mode with Hardcore, difficulty, commands), the
 * World tab (world type, seed, structures, bonus chest) and the More tab (game rules); Create New World and Cancel below.
 */
export class CreateWorldScreen extends MenuScreen {
  private tab = 0; private nameV = ''; private seedV = ''; private modeV: CreateMode = 'survival'; private diffV = 2;
  /** WorldCreationUiState.allowCommands: until it is set by hand it follows the game mode (on in creative) */
  private commandsV: boolean | null = null;
  private structuresV = true; private bonusV = false; private typeV = 0;
  /**
   * what the Customize screens chose (null: the world type's own). The Superflat type's own settings are one object
   * for the life of the screen, as the game's registry value is: Remove Layer changes it even when Cancel follows
   */
  private flatV: FlatSettings | null = null; private biomeV: string | null = null; private presetFlat: FlatSettings | null = null;
  private get flatSettings(): FlatSettings { return this.flatV ?? (this.presetFlat ??= structuredClone(this.presets.find((p) => p.id === 'minecraft:flat')?.overworld?.settings ?? { layers: [], biome: 'minecraft:plains' })); }
  private get presetBiome(): string { return this.presets.find((p) => p.id === 'minecraft:single_biome_surface')?.overworld?.biome_source?.biome ?? 'minecraft:plains'; }
  private rulesV: Record<string, RuleValue> = Object.fromEntries(AVAILABLE_RULES.map((r) => [r.id, r.def]));
  private name: TextField | null = null; private seed: TextField | null = null;
  private get hardcore(): boolean { return this.modeV === 'hardcore'; }
  private get commands(): boolean { return this.debug ? true : this.hardcore ? false : this.commandsV ?? this.modeV === 'creative'; }
  /** WorldCreationUiState.isDebug: the Debug Mode world type (its world is in spectator mode, with commands, no structures and no bonus chest) */
  private get debug(): boolean { return this.allPresets[this.typeV]?.id === 'minecraft:debug_all_block_states'; }
  /** WorldCreationUiState.getAltPresetList (WorldPresetTags.EXTENDED): the world types and Debug Mode, cycled through with Alt held */
  private get allPresets(): { id: string; overworld: any }[] { return [...this.presets, { id: 'minecraft:debug_all_block_states', overworld: {} }]; }
  private get difficulty(): number { return this.hardcore ? 3 : this.diffV; }
  private get presets(): { id: string; overworld: any }[] { return this.game.worldgen.worldPresets ?? [{ id: 'minecraft:normal', overworld: {} }]; }
  private tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  private tabs() { return menuTabs(this.width, ['createWorld.tab.game.title', 'createWorld.tab.world.title', 'createWorld.tab.more.title'].map((k) => this.tr(k))); }
  /** GridLayoutTab.doLayout: the tab's grid in the middle, a sixth of the free height down */
  private origin(w: number, h: number): [number, number] { const top = 24, area = this.height - 33 - top; return [Math.trunc((this.width - w) * 0.5), top + Math.trunc((area - h) / 6)]; }
  init() {
    const a = this.game.uiAssets, cx = Math.floor(this.width / 2); this.title = a.tr('selectWorld.create');
    if (!this.nameV && !this.named) { this.nameV = a.tr('selectWorld.newWorld'); this.named = true; }
    const onOff = (v: boolean) => this.tr(v ? 'options.on' : 'options.off');
    // CycleButton: a click takes the next value, with shift the one before
    const cycle = <T>(values: T[], cur: T) => values[(values.indexOf(cur) + (this.ui.shift ? values.length - 1 : 1)) % values.length];
    this.name = null; this.seed = null;
    if (this.tab === 0) {
      const [x0, y0] = this.origin(210, 117);
      this.name = this.add(new TextField(x0 + 1, y0 + 13, 208, 20, (v) => { this.nameV = v; })); this.name.maxLength = 32; this.name.setValue(this.nameV); this.name.setFocused(true);
      const mode: Button = this.add(new Button(x0, y0 + 41, 210, 20, '', () => { if (!this.debug) this.modeV = cycle<CreateMode>(['survival', 'hardcore', 'creative'], this.modeV); refresh(); }));
      const diff: Button = this.add(new Button(x0, y0 + 69, 210, 20, '', () => { this.diffV = cycle([0, 1, 2, 3], this.diffV); refresh(); }));
      const cmd: Button = this.add(new Button(x0, y0 + 97, 210, 20, '', () => { this.commandsV = !this.commands; refresh(); }));
      const refresh = () => {
        // (SelectedGameMode.DEBUG: shown as spectator)
        const shown = this.debug ? 'spectator' : this.modeV;
        mode.label = this.tr('selectWorld.gameMode') + ': ' + this.tr('selectWorld.gameMode.' + shown); mode.tooltip = this.tr('selectWorld.gameMode.' + shown + '.info'); mode.active = !this.debug;
        diff.label = this.tr('options.difficulty') + ': ' + this.tr('options.difficulty.' + DIFFICULTIES[this.difficulty]); diff.tooltip = this.tr('options.difficulty.' + DIFFICULTIES[this.difficulty] + '.info'); diff.active = !this.hardcore;
        cmd.label = this.tr('selectWorld.allowCommands') + ': ' + onOff(this.commands); cmd.tooltip = this.tr('selectWorld.allowCommands.info'); cmd.active = !this.hardcore && !this.debug;
      };
      refresh();
    } else if (this.tab === 1) {
      const [x0, y0] = this.origin(310, 117);
      // WorldCreationUiState.setWorldType: the type's own dimensions again (what was customized goes)
      // (CycleButton.ValueListSupplier: with Alt held the extended list, Debug Mode among it)
      const type: Button = this.add(new Button(x0, y0, 150, 20, '', () => { this.typeV = cycle((this.ui.alt ? this.allPresets : this.presets).map((_p, i) => i), this.typeV); this.flatV = null; this.biomeV = null; refresh(); }));
      const custom = this.add(new Button(x0 + 160, y0, 150, 20, this.tr('selectWorld.customizeType'), () => this.openPresetEditor()));
      this.seed = this.add(new TextField(x0, y0 + 41, 308, 20, (v) => { this.seedV = v; })); this.seed.maxLength = 32; this.seed.setValue(this.seedV);
      this.seed.hint = '\u00a77' + this.tr('selectWorld.seedInfo');
      // SwitchGrid: the switch of each row at the right
      const structures: Button = this.add(new Button(x0 + 266, y0 + 73, 44, 20, '', () => { this.structuresV = !this.structuresV; refresh(); }));
      const bonus: Button = this.add(new Button(x0 + 266, y0 + 97, 44, 20, '', () => { this.bonusV = !this.bonusV; refresh(); }));
      structures.tooltip = this.tr('selectWorld.mapFeatures.info');
      const refresh = () => {
        const id = this.allPresets[this.typeV].id;
        type.label = this.tr('selectWorld.mapType') + ': ' + this.tr('generator.' + id.replace(':', '.'));
        type.tooltip = id === 'minecraft:amplified' ? this.tr('generator.minecraft.amplified.info') : null;
        // (PresetEditor.EDITORS: Superflat and Single Biome have one)
        custom.active = id === 'minecraft:flat' || id === 'minecraft:single_biome_surface';
        // (a debug world has neither structures nor a bonus chest)
        structures.label = onOff(this.structuresV && !this.debug); structures.active = !this.debug;
        bonus.label = onOff(this.bonusV && !this.hardcore && !this.debug); bonus.active = !this.hardcore && !this.debug;
      };
      refresh();
    } else {
      const [x0, y0] = this.origin(210, 76);
      this.add(new Button(x0, y0, 210, 20, this.tr('selectWorld.gameRules'), () => {
        // WorldCreationGameRulesScreen: on a copy of the rules (those of the feature flags chosen), kept on Done
        const vals = Object.fromEntries(rulesFor(this.features()).map((r) => [r.id, this.rulesV[r.id] ?? r.def]));
        this.ui.open(new GameRulesScreen(this.game, this, vals, null, (v) => { if (v) this.rulesV = { ...this.rulesV, ...v }; this.ui.open(this); }));
      }));
      this.add(new Button(x0, y0 + 28, 210, 20, this.tr('selectWorld.experiments'), () => void this.openExperiments()));
      // MoreTab.openDataPackSelectionScreen: the packs of the world to be, chosen before it is made
      this.add(new Button(x0, y0 + 56, 210, 20, this.tr('selectWorld.dataPacks'), () => void this.openDataPacks()));
    }
    this.add(new Button(cx - 154, this.height - 27, 150, 20, a.tr('selectWorld.create'), () => this.create()));
    this.add(new Button(cx + 4, this.height - 27, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
  }
  /**
   * CreateWorldScreen.createFromExisting (Re-Create): a world's name and seed, its type with its own settings, structures
   * and bonus chest, game mode (Hardcore, or Survival or Creative by the world's own mode), difficulty and commands, its
   * game rules as the world has them now, and its data packs
   */
  static fromExisting(game: Game, parent: Screen, s: SaveInfo, saved: Parameters<typeof savedRuleValues>[0], packs: DataPacks): CreateWorldScreen {
    const scr = new CreateWorldScreen(game, parent);
    scr.nameV = s.name; scr.seedV = s.seed; scr.commandsV = s.commands ?? true; scr.diffV = s.difficulty ?? 2;
    const mode = s.defaultMode ?? s.mode ?? 'creative';
    scr.modeV = s.hardcore ? 'hardcore' : mode === 'creative' ? 'creative' : 'survival';
    const wg = s.worldGen, type = scr.allPresets.findIndex((p) => p.id === 'minecraft:' + (wg?.preset ?? 'normal'));
    scr.typeV = type >= 0 ? type : 0; scr.structuresV = wg?.structures ?? true; scr.bonusV = s.bonusChest === true;
    if (wg?.flat) scr.flatV = structuredClone(wg.flat) as FlatSettings;
    if (wg?.biome) scr.biomeV = wg.biome;
    // (a world never opened has the rules it was made with)
    scr.rulesV = saved ? savedRuleValues(saved) : { ...scr.rulesV, ...(s.initialRules ?? {}) };
    scr.packs = packs; scr.named = true;
    return scr;
  }
  /** the name was given (Re-Create): it is not replaced by the default */
  private named = false;
  /** the packs of the world to be (in memory until it is made) */
  private packs: DataPacks | null = null;
  private async openDataPacks() {
    if (!this.packs) { this.packs = new DataPacks(); await this.packs.open(null); }
    const packs = this.packs;
    this.ui.open(new PackSelectionScreen(this.game, this, packs, this.tr('dataPack.title'), (sel) => this.applyPacks(packs, sel)));
  }
  /**
   * tryApplyNewDataPacks (from the data pack screen): the same packs change nothing; packs that ask for experiments ask
   * first, Proceed takes them and Back goes back to the packs as they were
   */
  private applyPacks(packs: DataPacks, sel: string[]) {
    const next = [...new Set(sel.filter((id) => packs.exists(id)))];
    if (!next.includes('vanilla')) next.unshift('vanilla');
    if (next.join('\n') === packs.enabled.join('\n')) return;
    if (!isExperimental([...new Set(next.flatMap((id) => packs.requestedFeatures(id)))])) { packs.select(sel); return; }
    this.ui.open(new ConfirmExperimentalFeaturesScreen(this.game, packs, next, (ok) => {
      if (ok) { packs.select(sel); this.ui.open(this); } else void this.openDataPacks();
    }));
  }
  /** the feature flags of the packs chosen for the world (WorldCreationContext.dataConfiguration().enabledFeatures()) */
  private features(): string[] { return this.packs?.selectedFeatures() ?? []; }
  /** MoreTab.openExperimentsScreen: the feature packs turned on and off */
  private async openExperiments() {
    if (!this.packs) { this.packs = new DataPacks(); await this.packs.open(null); }
    this.ui.open(new ExperimentsScreen(this.game, this, this.packs));
  }
  /** WorldTab.openPresetEditor */
  private openPresetEditor() {
    const id = this.allPresets[this.typeV].id;
    if (id === 'minecraft:flat') this.ui.open(new CreateFlatWorldScreen(this.game, this, (s) => { this.flatV = s; }, this.flatSettings));
    else if (id === 'minecraft:single_biome_surface') this.ui.open(new CreateBuffetWorldScreen(this.game, this, this.biomeV ?? this.presetBiome, (b) => { this.biomeV = b; }));
  }
  /** WorldCreationUiState.findResultFolder: the folder of the world to be, free among the others */
  private folder(): string { return resultFolder(this.nameV, this.game.saves, this.tr('selectWorld.newWorld')); }
  /**
   * onCreate: with experiments, WorldOpenFlows.confirmWorldCreation asks first (Yes makes the world, No comes back here)
   */
  private create() {
    if (!isExperimental(this.features())) { this.createNow(); return; }
    this.ui.open(new YesNoScreen(this.game, this.tr('selectWorld.warning.experimental.title'), this.tr('selectWorld.warning.experimental.question'), (yes) => { if (yes) this.createNow(); else this.ui.open(this); }));
  }
  private createNow() {
    const p = this.allPresets[this.typeV], id = p.id.replace('minecraft:', ''), debug = this.debug;
    const changed: Record<string, RuleValue> = {};
    // (a debug world: the default rules, and the time standing still)
    if (debug) changed.advance_time = false;
    else for (const r of rulesFor(this.features())) if (this.rulesV[r.id] !== undefined && this.rulesV[r.id] !== r.def) changed[r.id] = this.rulesV[r.id];
    const worldGen = { preset: id, structures: this.structuresV && !debug, flat: id === 'flat' ? structuredClone(this.flatSettings) : undefined, biome: id === 'single_biome_surface' ? this.biomeV ?? this.presetBiome : undefined };
    // (LevelSettings: the name as typed, less the spaces at either end; the world's own game mode; a debug world's:
    // spectator, peaceful, with commands)
    const mode = debug ? 'spectator' : this.modeV === 'creative' ? 'creative' : 'survival';
    const save = this.game.saves.create(this.nameV.trim(), this.seedV.trim() || randomSeed(), false, mode, this.commands, debug ? 0 : this.difficulty, {
      hardcore: (this.hardcore && !debug) || undefined, worldGen, initialRules: Object.keys(changed).length ? changed : undefined, bonusChest: this.bonusV && !this.hardcore && !debug ? true : undefined,
      folder: this.folder(), defaultMode: mode, experimental: isExperimental(this.features()) || undefined,
    });
    if (this.packs && (this.packs.hasOwn || this.features().length)) this.game.pendingPacks = { saveId: save.id, packs: this.packs };
    void this.game.play(save);
  }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    // CreateWorldScreen.extractMenuBackground: the tab header's background behind the tabs, the menu's below them
    const f = g.a.files, ov = f.panorama_overlay;
    if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    if (f.tab_header_background) g.tiled(f.tab_header_background, 0, 0, this.width, 24, 16);
    g.fill(0, 24, this.width, this.height - 24, 0x70000000);
  }
  renderContent(g: Gfx, mx: number, my: number) {
    const f = g.a.files;
    drawMenuTabs(g, this.width, this.tabs(), this.tab, mx, my);
    if (f.footer_separator) g.tiled(f.footer_separator, 0, this.height - 33 - 2, this.width, 2, 32);
    if (this.tab === 0) { const [x0, y0] = this.origin(210, 117); g.text(this.tr('selectWorld.enterName'), x0 + 1, y0, 0xffffff); }
    else if (this.tab === 1) {
      const [x0, y0] = this.origin(310, 117);
      g.text(this.tr('selectWorld.enterSeed'), x0, y0 + 28, 0xffffff);
      g.text(this.tr('selectWorld.mapFeatures'), x0, y0 + 78, 0xffffff);
      g.text(this.tr('selectWorld.bonusItems'), x0, y0 + 102, 0xffffff);
    }
  }
  renderOver(g: Gfx, mx: number, my: number) {
    // the name box's tooltip: where the world would be kept
    const n = this.name;
    if (n && mx >= n.x && my >= n.y && mx < n.x + n.w && my < n.y + n.h) g.widgetTooltip(g.split(this.tr('selectWorld.targetFolder', '\u00a7o' + this.folder()), 170), mx, my, n.x, n.y, n.w, n.h);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    if (button === LEFT && my >= 0 && my < 24) {
      const i = this.tabs().findIndex((t) => mx >= t.x && mx < t.x + t.w);
      if (i >= 0) { if (i !== this.tab) { uiSound.click(); this.tab = i; this.ui.open(this); } return true; }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  keyDown(e: KeyboardEvent): boolean {
    // TabNavigationBar.keyPressed: Control with Tab (Shift: back) or a number picks a tab
    if (e.ctrlKey || e.metaKey) {
      const n = e.code.startsWith('Digit') ? +e.code.slice(5) - 1 : e.code === 'Tab' ? (this.tab + (e.shiftKey ? 2 : 1)) % 3 : -1;
      if (n >= 0 && n < 3) { if (n !== this.tab) { uiSound.click(); this.tab = n; this.ui.open(this); } return true; }
    }
    if (super.keyDown(e)) return true;
    if ((e.key === 'Enter' || e.code === 'NumpadEnter') && !this.widgets.some((w) => w.focused && w instanceof Button)) { this.create(); return true; }
    return false;
  }
}

/**
 * BackupConfirmScreen: the question and the warning, Create Backup and Load and I Know What I'm Doing! side by side,
 * Cancel under them
 */
export class BackupConfirmScreen extends Screen {
  private lines: string[] = [];
  constructor(private game: Game, private q: string, private warn: string, private cancel: () => void, private proceed: (backup: boolean) => void) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  init() {
    const a = this.game.uiAssets, cx = Math.trunc(this.width / 2);
    this.lines = this.ui.g.wrap(this.warn, this.width - 50);
    const text = (this.lines.length + 1) * 9;
    this.add(new Button(cx - 155, 100 + text, 150, 20, a.tr('selectWorld.backupJoinConfirmButton'), () => this.proceed(true)));
    this.add(new Button(cx - 155 + 160, 100 + text, 150, 20, a.tr('selectWorld.backupJoinSkipButton'), () => this.proceed(false)));
    this.add(new Button(cx - 155 + 80, 124 + text, 150, 20, a.tr('gui.cancel'), () => this.cancel()));
  }
  renderBackground(g: Gfx) { super.renderBackground(g); if (this.backdrop === 'panorama') g.fill(0, 0, this.width, this.height, 0x70000000); }
  renderContent(g: Gfx) {
    g.centered(this.q, this.width / 2, 50, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, this.width / 2, 70 + i * 9, 0xffffff));
  }
  onEscape() { this.cancel(); }
}

/**
 * ExperimentsScreen: the warning in red, then each feature pack with its switch and its description under it
 * (SwitchGrid, 299 wide), Done and Cancel below. Done puts the ones turned on at the top of the world's packs.
 */
export class ExperimentsScreen extends MenuScreen {
  private on = new Map<string, boolean>(); private info: string[] = [];
  constructor(game: Game, parent: Screen, private packs: DataPacks) {
    super(game, parent);
    for (const id of packs.ids()) if (packs.source(id) === 'feature') this.on.set(id, packs.enabled.includes(id));
  }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  /** where the grid starts (the warning, fifteen, then the grid, all in the middle of what is between header and footer) */
  private top = 0; private x0 = 0;
  init() {
    const a = this.game.uiAssets, W = this.width, H = this.height; this.title = a.tr('selectWorld.experiments');
    this.info = this.ui.g.wrap(this.tr('selectWorld.experiments.info'), 310);
    // (SwitchGrid: a row of 20 and the description under it, 42 to a pack; the scroll area at most 130 high)
    const gridH = this.on.size * 42, contentH = this.info.length * 9 + 15 + Math.min(gridH, 130);
    this.top = 33 + Math.trunc((H - 66 - contentH) / 2); this.x0 = Math.trunc((W - 310) / 2);
    const gy = this.top + this.info.length * 9 + 15;
    [...this.on.keys()].forEach((id, i) => {
      const b: Button = this.add(new Button(this.x0 + 255, gy + 4 + i * 42, 44, 20, '', () => { this.on.set(id, !this.on.get(id)); b.label = this.tr(this.on.get(id) ? 'options.on' : 'options.off'); }));
      b.label = this.tr(this.on.get(id) ? 'options.on' : 'options.off');
    });
    const fx = Math.trunc((W - 308) / 2);
    this.add(new Button(fx, H - 27, 150, 20, a.tr('gui.done'), () => this.done()));
    this.add(new Button(fx + 158, H - 27, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
  }
  /** getHumanReadableTitle: the pack's name in the language, else its title */
  private titleOf(id: string): string { const k = 'dataPack.' + id + '.name'; return this.game.uiAssets.has(k) ? this.tr(k) : this.packs.info(id).title; }
  renderContent(g: Gfx) {
    g.centered(this.title, this.width / 2, 12, 0xffffff);
    // (the warning at the left of the column, which is the scroll area's ten units of room for its bar wider on each side)
    this.info.forEach((l, i) => g.text(l, this.x0 - 10, this.top + i * 9, 0xff5555));
    const gy = this.top + this.info.length * 9 + 15, tr = (k: string, ...a: (string | number)[]) => this.tr(k, ...a);
    [...this.on.keys()].forEach((id, i) => {
      const y = gy + 4 + i * 42;
      g.text(this.titleOf(id), this.x0, y + 5, 0xffffff);
      // (the description under it in grey, at most two lines of 255)
      const desc = renderText(this.packs.info(id).description, { source: null, tr });
      splitStyled(g, desc, 255).slice(0, 2).forEach((l, k) => g.formatted(l, this.x0, y + 20 + k * 9, 0xaaaaaa));
    });
  }
  /** onDone: the feature packs out of the choice, the ones turned on back in at the top (in reverse) */
  private done() {
    const sel = this.packs.enabled.filter((id) => !this.on.has(id)), turned = [...this.on].filter(([, v]) => v).map(([id]) => id);
    this.packs.select([...sel, ...turned.reverse()]);
    this.onEscape();
  }
}

/**
 * ConfirmExperimentalFeaturesScreen: the warning in the middle of the screen (title, message 310 wide, Details, then
 * Proceed and Back), a grid with 20 between its rows and 10 between its columns
 */
export class ConfirmExperimentalFeaturesScreen extends Screen {
  private lines: string[] = []; private y0 = 0;
  constructor(private game: Game, readonly packs: DataPacks, readonly ids: string[], readonly callback: (ok: boolean) => void) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  init() {
    const W = this.width, H = this.height;
    this.lines = this.ui.g.wrap(this.tr('selectWorld.experimental.message'), 310);
    // (title 9, message, Details 20, the two buttons 20: three gaps of 20)
    const h = 9 + this.lines.length * 9 + 20 + 20 + 60, x0 = Math.trunc((W - 310) / 2);
    this.y0 = Math.trunc((H - h) / 2);
    const dy = this.y0 + 29 + this.lines.length * 9 + 20;
    this.add(new Button(x0 + 105, dy, 100, 20, this.tr('selectWorld.experimental.details'), () => this.ui.open(new ExperimentalDetailsScreen(this.game, this))));
    this.add(new Button(x0, dy + 40, 150, 20, this.tr('gui.proceed'), () => this.callback(true)));
    this.add(new Button(x0 + 160, dy + 40, 150, 20, this.tr('gui.back'), () => this.callback(false)));
  }
  renderBackground(g: Gfx) { super.renderBackground(g); if (this.backdrop === 'panorama') g.fill(0, 0, this.width, this.height, 0x70000000); }
  renderContent(g: Gfx) {
    g.centered(this.tr('selectWorld.experimental.title'), this.width / 2, this.y0, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, this.width / 2, this.y0 + 29 + i * 9, 0xffffff));
  }
  onEscape() { this.callback(false); }
}

/** a pack of the details: its title in bold, the flags it asks for under it */
class ExperimentalPackRow implements ListEntry {
  constructor(private title: string, private lines: string[]) {}
  draw(g: Gfx, x: number, y: number) {
    g.formatted('§l' + this.title, x, y, 0xffffff);
    this.lines.forEach((l, i) => g.text(l, x, y + 12 + i * 9, 0xffffff));
  }
}
/** ConfirmExperimentalFeaturesScreen.DetailsScreen: each pack that asks for experiments, in a list (rows of 33, 3/4 wide) */
class ExperimentalDetailsScreen extends Screen {
  constructor(private game: Game, private parent: ConfirmExperimentalFeaturesScreen) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  init() {
    const W = this.width, H = this.height, p = this.parent;
    const list = this.add(new SelectionList<ExperimentalPackRow>(0, 33, W, H - 66, 33));
    list.rowWidth = Math.trunc((W * 3) / 4);
    for (const id of p.ids) {
      // (FeatureFlags.printMissingFlags against the vanilla flags)
      const flags = p.packs.requestedFeatures(id).filter((f) => f !== 'minecraft:vanilla');
      if (!flags.length) continue;
      list.add(new ExperimentalPackRow(p.packs.info(id).title, this.ui.g.wrap(this.tr('selectWorld.experimental.details.entry', flags.join(', ')), list.rowWidth)));
    }
    this.add(new Button(Math.trunc((W - 150) / 2), H - 27, 150, 20, this.tr('gui.back'), () => this.onEscape()));
  }
  renderContent(g: Gfx) { g.centered(this.tr('selectWorld.experimental.details.title'), this.width / 2, 12, 0xffffff); }
  onEscape() { this.ui.open(this.parent); }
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
      if (!this.stars) { this.stars = new Image(); this.stars.src = res('entity/end_portal/end_portal.png'); }
      const im = this.stars;
      if (im.complete && im.width) { const c = g.ctx; c.save(); c.imageSmoothingEnabled = false; c.globalAlpha = 0.35; g.tiled(im, 0, 0, this.width, this.height, 128); c.restore(); }
    }
    else if (f.menu_background) g.tiled(f.menu_background, 0, 0, this.width, this.height, 32);
  }
  /** LevelLoadingScreen.smoothedProgress: a fifth of the way to the server's progress each tick */
  private smoothed = 0;
  /**
   * LevelLoadTracker.serverProgress (LevelLoadProgressTracker): a share of 10 for starting the server, then the 49 chunks
   * around the player as they are done (singleplayer: a server's world reports none)
   */
  private progress(): number {
    const game = this.game, w = game.save_ && game.world && !game.world.disposed ? game.world : null;
    if (!w || game.remote) return 0;
    const pcx = Math.floor(game.player.x / 16), pcz = Math.floor(game.player.z / 16);
    // (a chunk counts once its features are placed: the world opens when the player's own has its mesh)
    let done = 0; for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) { const c = w.get(pcx + dx, pcz + dz); if (c && (c.stage === 2 || c.hasMesh)) done++; }
    return Math.fround((10 + done) / (10 + 49));
  }
  tick() { this.smoothed = Math.fround(this.smoothed + Math.fround((this.progress() - this.smoothed) * 0.2)); }
  renderContent(g: Gfx) {
    // LevelLoadingScreen: in a world of its own, the server's chunks around the player by how far they came (ChunkLoadStatusView
    // of radius max(5, 3) + 11 + 1, two pixels each with no gap, the colours of the chunk statuses: black where there is none),
    // the words above it and the progress bar under them; on a server only the words
    const game = this.game, cx = Math.trunc(this.width / 2), cy = Math.trunc(this.height / 2);
    const w = !game.remote && game.save_ && game.world && !game.world.disposed ? game.world : null;
    let textTop = cy - 50;
    if (w) {
      const R = 17, d = R * 2 + 1, total = d * 2, x0 = cx - Math.trunc(total / 2), y0 = cy - Math.trunc(total / 2);
      const pcx = Math.floor(game.player.x / 16), pcz = Math.floor(game.player.z / 16);
      for (let x = 0; x < d; x++) for (let z = 0; z < d; z++) {
        const c = w.get(pcx + x - R, pcz + z - R);
        // (EMPTY, TERRAIN, FEATURES, LIGHT and FULL as the port's chunks come along)
        const col = !c ? 0x000000 : c.live ? 0xffffff : c.light ? 0xffe0a0 : c.stage === 2 ? 0x21c600 : c.stage === 1 ? 0x303572 : 0x545454;
        g.fill(x0 + x * 2, y0 + z * 2, 2, 2, 0xff000000 | col);
      }
      textTop = cy - R * 2 - 27;
    }
    g.centered(g.a.tr('multiplayer.downloadingTerrain'), cx, textTop, 0xffffff);
    if (w) { g.fill(cx - 100, textTop + 12, 200, 2, 0xff000000); g.fill(cx - 100, textTop + 12, Math.round(this.smoothed * 200), 2, 0xff00ff00); }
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
    const extra = this.game.dialogOfTag('pause_screen_additions', 'custom_options');
    // (the mods, MODDING.md: a row of their own once the player has any)
    const mods = this.game.mods.records.length > 0;
    const x = Math.trunc((this.width - 212) * 0.5), y = Math.trunc((this.height - (166 + (extra ? 24 : 0) + (mods ? 24 : 0))) * 0.25);
    this.add(new Button(x + 4, y + 50, 204, 20, a.tr('menu.returnToGame'), () => this.resume()));
    this.add(new Button(x + 4, y + 74, 98, 20, a.tr('gui.advancements'), () => this.ui.open(new AdvancementsScreen(this.game, this))));
    this.add(new Button(x + 110, y + 74, 98, 20, a.tr('gui.stats'), () => this.ui.open(new StatsScreen(this.game, this))));
    // the row of small buttons (26.4): friends (no friends list here), the other players (on a server: SocialInteractionsScreen),
    // bug reports and feedback (their links)
    const remote = !!this.game.remote;
    const icons: [string, number, string, (() => void) | null][] = [
      ['friends/friends', 16, 'gui.friends.open', null],
      ['pause_menu/other_players', 16, remote ? 'menu.other_players' : 'menu.other_players.no_players', remote ? () => this.ui.open(new SocialInteractionsScreen(this.game, this)) : null],
      ['pause_menu/bug', 13, 'menu.reportBugs', () => this.ui.open(new ConfirmLinkScreen(this.game, this, 'https://aka.ms/snapshotbugs?ref=game'))],
      // (CommonLinks.RELEASE_FEEDBACK: the version is a stable one)
      ['pause_menu/feedback', 20, 'menu.sendFeedback', () => this.ui.open(new ConfirmLinkScreen(this.game, this, 'https://aka.ms/javafeedback?ref=game'))],
    ];
    icons.forEach(([sprite, size, tip, press], i) => {
      const b = this.add(new IconButton(x + 60 + i * 24, y + 98, 20, 20, sprite, size, size, '', () => press?.()));
      b.active = !!press; b.tooltip = a.tr(tip);
    });
    // (getCustomAdditions: the dialog the packs add to this screen, or the list of them, a row of its own)
    let row = y + 122;
    if (extra) {
      const b = this.add(new Button(x + 4, row, 204, 20, this.game.dialogTitle(extra), () => this.game.showDialog(extra, this)));
      b.tooltip = a.tr('menu.custom_options.tooltip'); row += 24;
    }
    if (mods) { this.add(new Button(x + 4, row, 204, 20, 'Mods', () => this.ui.open(new ModsScreen(this.game, this)))); row += 24; }
    this.add(new Button(x + 4, row, 98, 20, a.tr('menu.options'), () => this.ui.open(new OptionsScreen(this.game, this))));
    this.add(new Button(x + 110, row, 98, 20, a.tr('options.worldOptions.button'), () => this.ui.open(new WorldOptionsScreen(this.game, this))));
    // (CommonComponents.disconnectButtonLabel: Disconnect on a server)
    this.add(new Button(x + 4, row + 24, 204, 20, a.tr(this.game.remote ? 'menu.disconnect' : 'menu.returnToMenu'), () => { void this.game.quitToTitle(); }));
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
    this.add(new Button(cx + 4, 29, 150, 20, a.tr('options.online'), () => this.ui.open(new OnlineOptionsScreen(g, this))));
    // HeaderAndFooterLayout: the header is 61 high, the contents start 30 below it unless the screen is too low for that
    const y0 = Math.min(61 + 30, this.height - 33 - 120);
    const rows: [string, (() => Screen) | null][] = [
      ['options.skinCustomisation', () => new SkinCustomizationScreen(g, this)], ['options.sounds', () => new SoundOptionsScreen(g, this)],
      ['options.video', () => new VideoSettingsScreen(g, this)], ['options.controls', () => new ControlsScreen(g, this)],
      ['options.language', () => new LanguageSelectScreen(g, this)], ['options.chat', () => new ChatOptionsScreen(g, this)],
      ['options.resourcepack', () => resourcePackScreen(g, this)], ['options.accessibility', () => new AccessibilityOptionsScreen(g, this)],
      ['options.telemetry', null], ['options.credits_and_attribution', () => new CreditsAndAttributionScreen(g, this)],
    ];
    rows.forEach(([key, open], i) => {
      const b = this.add(new Button(i % 2 === 0 ? cx - 154 : cx + 4, y0 + Math.floor(i / 2) * 24, 150, 20, a.tr(key), () => { if (open) this.ui.open(open()); })); b.active = !!open;
      // (Minecraft.allowsTelemetry: the port sends none)
      if (key === 'options.telemetry') b.tooltip = a.tr('options.telemetry.disabled');
    });
    this.add(new Button(cx - 100, this.height - 27, 200, 20, a.tr('gui.done'), () => this.onEscape()));
  }
  renderContent(g: Gfx) { g.centered(this.title, this.width / 2, 12, 0xffffff); }
  onEscape() { this.game.options.save(); this.ui.open(this.parent); }
}

/**
 * The resource packs' PackSelectionScreen (OptionsScreen.applyPacks): the choice kept in the options, and the resources loaded
 * again when it changed; the High Contrast option follows its pack.
 */
export function resourcePackScreen(g: Game, parent: Screen): PackSelectionScreen {
  const rp = g.resourcePacks;
  const s = new PackSelectionScreen(g, parent, rp, g.uiAssets.tr('resourcePack.title'), (sel) => { rp.select(sel); if (g.options.updateResourcePacks(rp)) void g.reloadResourcePacks(); });
  s.toggled = (id) => { if (id === 'high_contrast') g.options.highContrast = !g.options.highContrast; };
  return s;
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
    this.lines = this.message ? splitStyled(g, this.message, this.width - 50).slice(0, 15) : [];
    // LinearLayout: the title, eight, the message, eight, then the buttons 16 lower, centred in the screen
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), by = top + h - 20, cx = Math.trunc(this.width / 2);
    this.yes = this.add(new Button(cx - 152, by, 150, 20, this.yesLabel, () => this.answer(true)));
    this.no = this.add(new Button(cx + 2, by, 150, 20, this.noLabel, () => this.answer(false)));
    if (this.delay > 0) { this.yes.active = false; this.no.active = false; }
  }
  tick() { if (--this.delay === 0) { this.yes.active = true; this.no.active = true; } }
  renderContent(g: Gfx) {
    const h = 9 + 8 + this.lines.length * 9 + 8 + 16 + 20, top = Math.trunc((this.height - h) / 2), cx = Math.trunc(this.width / 2);
    g.centeredFormatted(this.q, cx, top, 0xffffff);
    this.lines.forEach((l, i) => g.centeredFormatted(l, cx, top + 17 + i * 9, 0xffffff));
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
    // (in a hardcore world the way back is as a spectator)
    const hardcore = !!this.game.save_?.hardcore;
    this.buttons = [
      this.add(new Button(cx - 100, y + 72, 200, 20, a.tr(hardcore ? 'deathScreen.spectate' : 'deathScreen.respawn'), () => { this.game.survival.respawn(); this.ui.close(); })),
      this.add(new Button(cx - 100, y + 96, 200, 20, a.tr('deathScreen.titleScreen'), () => this.exitToTitle())),
    ];
    for (const b of this.buttons) b.active = false;
  }
  /** handleExitToTitleScreen: are you sure? Title Screen or Respawn, a second before either works */
  private exitToTitle() {
    const g = this.game, a = g.uiAssets;
    if (g.save_?.hardcore) { void g.quitToTitle(); return; }
    const confirm = new YesNoScreen(g, a.tr('deathScreen.quit.confirm'), '', (yes) => {
      if (yes) void g.quitToTitle();
      else { g.survival.respawn(); this.ui.close(); }
    }, a.tr('deathScreen.titleScreen'), a.tr('deathScreen.respawn'), 20);
    confirm.pauses = false; confirm.allowedInPortal = true; confirm.renderBackground = (gf: Gfx) => gf.gradient(0, 0, confirm.width, confirm.height, 0x60500000, 0xa0803030);
    // (26.4: Escape goes back to the death screen)
    confirm.onEscape = () => this.ui.open(this);
    this.ui.open(confirm);
  }
  tick() { this.age++; if (this.age === 20) for (const b of this.buttons) b.active = true; }
  renderBackground(g: Gfx) { g.gradient(0, 0, this.width, this.height, 0x60500000, 0xa0803030); }
  renderContent(g: Gfx) {
    const a = this.game.uiAssets, c = g.ctx, cx = Math.trunc(this.width / 2);
    c.save(); c.scale(2, 2); g.centered(a.tr(this.game.save_?.hardcore ? 'deathScreen.title.hardcore' : 'deathScreen.title'), Math.trunc(cx / 2), 30, 0xffffff); c.restore();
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
      if (!this.stars) { this.stars = new Image(); this.stars.src = res('entity/end_portal/end_portal.png'); }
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
