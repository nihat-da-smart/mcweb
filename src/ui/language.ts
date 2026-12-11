// LanguageSelectScreen (with FontOptionsScreen behind its Font... button) and CreditsAndAttributionScreen.
import { Button, Screen, TextField, type Widget } from './ui';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import { SelectionList, type ListEntry } from './selectlist';
import { FontOptionsScreen, ConfirmLinkScreen } from './controls';
import { WinScreen } from './screens';

/** LanguageSelectionList.Entry: the language's name and region in the middle of its row */
class LangRow implements ListEntry {
  readonly label: string;
  constructor(readonly code: string, info: { name: string; region: string }, private list: () => SelectionList<LangRow> | null) { this.label = info.name + ' (' + info.region + ')'; }
  draw(g: Gfx, _x: number, y: number, _w: number, h: number) {
    const l = this.list(); if (!l) return;
    g.centered(this.label, l.x + Math.trunc(l.w / 2), y + Math.trunc(h / 2) - 4, 0xffffff);
  }
}
/**
 * LanguageSelectScreen: the title and a search box (by name or region) above (36 high), the languages in the order of
 * their codes (the one in use selected and in the middle), the accuracy warning with Font... and Done below (53 high).
 * Done (or a double click, or Enter) changes the language when another is chosen.
 */
export class LanguageSelectScreen extends Screen {
  private list: SelectionList<LangRow> | null = null; private search: TextField | null = null; private filter = '';
  constructor(private game: Game, private parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  init() {
    const W = this.width, H = this.height, a = this.game.uiAssets;
    const search = (this.search = this.add(new TextField(Math.trunc((W - 200) / 2), 17, 200, 15, (v) => { if (v !== this.filter) { this.filter = v; this.fillRows(); } })));
    search.hint = '§7§o' + this.tr('gui.language.search'); search.setValue(this.filter); search.setFocused(true);
    const list = (this.list = this.add(new SelectionList<LangRow>(0, 36, W, H - 36 - 53, 18)));
    // (AbstractSelectionList.getRowWidth and fifty more)
    list.rowWidth = 270;
    list.onClick = (_e, dbl) => { if (dbl) void this.done(); };
    list.onActivate = () => void this.done();
    const x0 = Math.trunc((W - 308) / 2);
    this.add(new Button(x0, H - 28, 150, 20, this.tr('options.font'), () => this.ui.open(new FontOptionsScreen(this.game, this))));
    this.add(new Button(x0 + 158, H - 28, 150, 20, this.tr('gui.done'), () => void this.done()));
    this.fillRows();
    // (the one in use selected, the list scrolled to have it in the middle)
    const cur = list.entries.find((r) => r.code === a.language);
    if (cur) { list.setSelected(cur); const y = list.entryY(cur); if (y !== null) { list.scroll += y + 9 - (list.y + Math.trunc(list.h / 2)); list.clampScroll(); } }
  }
  /** LanguageSelectionList.filterEntries: those whose name or region has the text in it */
  private fillRows() {
    const list = this.list; if (!list) return;
    const f = this.filter.toLowerCase(), keep = list.selected?.code, langs = this.game.uiAssets.languages;
    const rows = Object.keys(langs).sort().filter((c) => !f || langs[c].name.toLowerCase().includes(f) || langs[c].region.toLowerCase().includes(f)).map((c) => new LangRow(c, langs[c], () => this.list));
    list.replace(rows);
    const sel = rows.find((r) => r.code === keep); if (sel) list.setSelected(sel);
  }
  /** onDone: another language is taken (and kept with the options), the resources loaded again in it, and back */
  private async done() {
    const sel = this.list?.selected, g = this.game;
    if (sel && sel.code !== g.uiAssets.language) {
      g.options.language = sel.code; g.options.save();
      // (LanguageManager.setSelected, then Minecraft.reloadResourcePacks: the strings are read as the resources load)
      g.uiAssets.language = sel.code; void g.reloadResourcePacks();
    }
    this.ui.open(this.parent);
  }
  renderContent(g: Gfx) {
    g.centered(this.tr('options.language.title'), this.width / 2, 4, 0xffffff);
    // (the warning in light grey)
    g.centered(this.tr('options.languageAccuracyWarning'), this.width / 2, this.height - 45, 0xbababa);
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.list?.scrolled(sy); return true; }
  keyDown(e: KeyboardEvent): boolean {
    const list = this.list, search = this.search;
    // (the focus moves down from the search box to the list, keeping its selection, and up again past the first row)
    if (list && search?.focused && e.code === 'ArrowDown' && list.entries.length) { search.setFocused(false); list.focused = true; if (!list.selected) list.setSelected(list.entries[0]); list.scrollTo(list.selected!); return true; }
    if (list?.focused && e.code === 'ArrowUp' && list.selected === list.entries[0]) { list.focused = false; search?.setFocused(true); return true; }
    return super.keyDown(e);
  }
  onEscape() { this.ui.open(this.parent); }
}

/** CreditsAndAttributionScreen: the credits (as at the end of the game), and the links to the attribution and the licenses */
export class CreditsAndAttributionScreen extends Screen {
  constructor(private game: Game, private parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  private tr(k: string) { return this.game.uiAssets.tr(k); }
  init() {
    const W = this.width, H = this.height, x = Math.trunc((W - 210) / 2);
    // HeaderAndFooterLayout (33 and 33): the three buttons 8 apart in the middle of what is between
    const top = 33 + Math.trunc((H - 66 - 76) / 2);
    const link = (url: string) => () => this.ui.open(new ConfirmLinkScreen(this.game, this, url));
    const buttons: Widget[] = [
      new Button(x, top, 210, 20, this.tr('credits_and_attribution.button.credits'), () => this.ui.open(new WinScreen(this.game, false, () => this.ui.open(this)))),
      new Button(x, top + 28, 210, 20, this.tr('credits_and_attribution.button.attribution'), link('https://aka.ms/MinecraftJavaAttribution')),
      new Button(x, top + 56, 210, 20, this.tr('credits_and_attribution.button.licenses'), link('https://aka.ms/MinecraftJavaLicenses')),
    ];
    for (const b of buttons) this.add(b);
    this.add(new Button(Math.trunc((W - 200) / 2), H - 27, 200, 20, this.tr('gui.done'), () => this.onEscape()));
  }
  renderContent(g: Gfx) { g.centered(this.tr('credits_and_attribution.screen.title'), this.width / 2, 12, 0xffffff); }
  onEscape() { this.ui.open(this.parent); }
}
