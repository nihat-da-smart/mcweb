// The Customize screens of Create New World: Superflat Customization, Select a Preset, Single Biome Customization
import { Button, Screen, TextField } from './ui';
import type { Gfx } from './gfx';
import { SelectionList, type ListEntry } from './selectlist';
import { fakeItem } from './recipebook';
import type { Game } from '../engine/game';
import type { FlatSettings } from '../gen/chunkgen';

type Layer = FlatSettings['layers'][number];
/** DimensionType.Y_SIZE: the most layers a flat world string can stack */
const Y_SIZE = 4064;

/** Screen with the title screen's backdrop, as the other menus of Create New World */
abstract class CustomizeScreen extends Screen {
  title = '';
  constructor(protected game: Game, protected parent: Screen) { super(); this.backdrop = 'panorama'; }
  protected tr(key: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(key, ...a); }
  renderBackground(g: Gfx) {
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  onEscape() { this.ui.open(this.parent); }
}

/** the item a layer shows: the block's own, a bucket for water and lava (CreateFlatWorldScreen.LayerEntry.getDisplayItem) */
function displayItem(game: Game, block: string): string | null {
  const n = block.replace('minecraft:', ''), it = game.info.blockData.get(n)?.item;
  if (it && it !== 'air') return it;
  return n === 'water' ? 'water_bucket' : n === 'lava' ? 'lava_bucket' : null;
}
/** a slot with the item in it (blitSlot) */
function slotWithItem(game: Game, g: Gfx, x: number, y: number, item: string | null) {
  g.sprite('container/slot', x + 1, y + 1, 18, 18);
  if (item) fakeItem(game, g, { id: item, count: 1 }, x + 2, y + 2);
}
const itemName = (game: Game, item: string | null) => (item ? game.stackName({ id: item, count: 1 }) : game.uiAssets.tr('block.minecraft.air'));

/** FlatLayerInfo.toString and PresetFlatWorldScreen.save: "height*block" from the bottom up, then the biome */
export function flatToString(s: FlatSettings): string {
  const id = (b: string) => (b.includes(':') ? b : 'minecraft:' + b);
  return s.layers.map((l) => (l.height !== 1 ? l.height + '*' : '') + id(l.block)).join(',') + ';' + id(s.biome);
}
/**
 * PresetFlatWorldScreen.fromString: the layers and the biome of a flat world string over the structures, features and
 * lakes of `base`; a string the game cannot read gives the default Superflat settings
 */
export function flatFromString(game: Game, text: string, base: FlatSettings, fallback: FlatSettings): FlatSettings {
  const parts = text.split(';');
  // String.split drops the empty strings at the end (and of nothing but commas nothing is left)
  const depths = text === '' ? [''] : parts[0].split(','); while (parts[0] !== '' && depths.length && depths[depths.length - 1] === '') depths.pop();
  const layers: Layer[] = []; let firstFree = 0, ok = depths.length > 0;
  for (const depth of depths) {
    const star = depth.indexOf('*'); let height = 1, blockId = depth;
    if (star >= 0) {
      blockId = depth.slice(star + 1);
      // Integer.parseInt: a sign and digits, inside an int
      const n = depth.slice(0, star);
      if (!/^[+-]?\d+$/.test(n) || Math.abs(+n) > 2147483647 + (n.startsWith('-') ? 1 : 0)) { ok = false; break; }
      height = Math.max(+n, 0);
    }
    const lh = Math.min(firstFree + height, Y_SIZE) - firstFree;
    // Identifier.parse, then the block registry
    const m = /^(?:([a-z0-9_.-]*):)?([a-z0-9_.\-/]*)$/.exec(blockId);
    if (!m || (m[1] && m[1] !== 'minecraft') || !game.blocks.has(m[2]) || !m[2]) { ok = false; break; }
    const max = Y_SIZE - firstFree;
    if (max > 0) { layers.push({ block: 'minecraft:' + m[2], height: Math.min(lh, max) }); firstFree += lh; }
  }
  if (!ok || !layers.length) return structuredClone(fallback);
  let biome = 'minecraft:plains';
  if (parts.length > 1) {
    // Identifier.tryParse, then the biome registry (else plains, with a warning)
    const m = /^(?:([a-z0-9_.-]*):)?([a-z0-9_.\-/]*)$/.exec(parts[1]);
    const id = m ? (m[1] || 'minecraft') + ':' + m[2] : null;
    if (id && game.worldgen.biomes?.[id]) biome = id;
  }
  // FlatLevelGeneratorSettings.withBiomeAndLayers: the structures, features and lakes stay
  return { biome, features: base.features ?? false, lakes: base.lakes ?? false, layers, structure_overrides: structuredClone(base.structure_overrides ?? []) };
}

/** CreateFlatWorldScreen.DetailsList entries: the heading, then the layers from the top down */
class LayerRow implements ListEntry {
  constructor(private s: CreateFlatWorldScreen, readonly layer: Layer | null, private index: number) {}
  draw(g: Gfx, x: number, y: number, w: number, h: number) {
    const s = this.s, right = x + w;
    if (!this.layer) {
      // HeaderEntry: both captions underlined
      const tile = '§n' + s.trp('createWorld.customize.flat.tile'), height = '§n' + s.trp('createWorld.customize.flat.height');
      g.formatted(tile, x, y, 0xffffff); g.formatted(height, right - g.a.textWidth(height.replace(/§./g, '')), y, 0xffffff);
      return;
    }
    const item = displayItem(s.game_, this.layer.block), ty = y + Math.trunc(h / 2) - 4, n = s.settings.layers.length;
    slotWithItem(s.game_, g, x, y, item);
    g.text(itemName(s.game_, item), x + 18 + 5, ty, 0xffffff);
    const key = this.index === 0 ? 'createWorld.customize.flat.layer.top' : this.index === n - 1 ? 'createWorld.customize.flat.layer.bottom' : 'createWorld.customize.flat.layer';
    const t = s.trp(key, this.layer.height); g.text(t, right - g.a.textWidth(t), ty, 0xffffff);
  }
}

/**
 * CreateFlatWorldScreen: the layers of a superflat world, top first; Remove Layer takes the selected one out of the
 * settings themselves (as in the game, Cancel does not bring it back), Presets picks a preset or reads a string
 */
export class CreateFlatWorldScreen extends CustomizeScreen {
  private list: SelectionList<LayerRow> | null = null; private remove: Button | null = null;
  /** the row selected, kept while the screen is away (the presets screen) */
  private selIndex = -1;
  constructor(game: Game, parent: Screen, private apply: (s: FlatSettings) => void, public settings: FlatSettings) { super(game, parent); }
  get game_() { return this.game; }
  trp(key: string, ...a: (string | number)[]) { return this.tr(key, ...a); }
  init() {
    const cx = Math.floor(this.width / 2), h = this.height;
    this.title = this.tr('createWorld.customize.flat.title');
    // HeaderAndFooterLayout(33, 64): the list between, the footer's two rows of buttons in its middle
    const list = (this.list = this.add(new SelectionList<LayerRow>(0, 33, this.width, h - 33 - 64, 24)));
    list.onSelect = (e) => { this.selIndex = e ? list.entries.indexOf(e) : -1; this.updateValidity(); };
    this.populate();
    this.remove = this.add(new Button(cx - 154, h - 54, 150, 20, this.tr('createWorld.customize.flat.removeLayer'), () => this.deleteLayer()));
    this.add(new Button(cx + 4, h - 54, 150, 20, this.tr('createWorld.customize.presets'), () => this.ui.open(new PresetFlatWorldScreen(this.game, this))));
    this.add(new Button(cx - 154, h - 30, 150, 20, this.tr('gui.done'), () => { this.apply(this.settings); this.onEscape(); }));
    this.add(new Button(cx + 4, h - 30, 150, 20, this.tr('gui.cancel'), () => this.onEscape()));
    this.updateValidity();
  }
  /** DetailsList.populateList, keeping the selected row (resetRows) */
  private populate() {
    const list = this.list!, keep = this.selIndex;
    list.clear(); list.selected = null;
    list.add(new LayerRow(this, null, -1), Math.trunc(9 * 1.5));
    this.settings.layers.slice().reverse().forEach((l, i) => list.add(new LayerRow(this, l, i)));
    if (keep >= 0 && keep < list.rows.length) list.selected = list.entries[keep];
    list.clampScroll();
  }
  /** setConfig: the settings a preset gave */
  setConfig(s: FlatSettings) { this.settings = s; if (this.list) { this.populate(); this.updateValidity(); } }
  private updateValidity() { if (this.remove) this.remove.active = !!this.list?.selected?.layer; }
  /** DetailsList.deleteLayer: the next row takes the selection, or the last when the bottom one went */
  private deleteLayer() {
    const list = this.list!, sel = list.selected; if (!sel?.layer) return;
    const layers = this.settings.layers, i = list.entries.indexOf(sel);
    list.rows.splice(i, 1);
    layers.splice(layers.indexOf(sel.layer), 1);
    list.setSelected(layers.length ? list.entries[Math.min(i, layers.length)] : null);
    this.populate();
    this.updateValidity();
  }
  renderContent(g: Gfx) { g.centered(this.title, this.width / 2, 12, 0xffffff); }
  mouseScrolled(mx: number, my: number, _sx: number, sy: number): boolean {
    const l = this.list; if (!l || my < l.y || my >= l.bottom) return false;
    l.scrolled(sy); return true;
  }
}

class PresetRow implements ListEntry {
  constructor(private s: PresetFlatWorldScreen, readonly preset: { id: string; display: string; settings: FlatSettings }, readonly name: string) {}
  draw(g: Gfx, x: number, y: number) {
    slotWithItem(this.s.game_, g, x, y, this.preset.display.replace('minecraft:', ''));
    g.text(this.name, x + 18 + 5, y + 6, 0xffffff);
  }
}

/** PresetFlatWorldScreen: the string of the settings to copy or type, and the game's presets to pick from */
export class PresetFlatWorldScreen extends CustomizeScreen {
  private list!: SelectionList<PresetRow>; private select!: Button; private exportBox: TextField | null = null;
  /** the settings a picked preset brings (its structures, features and lakes stay with what the string says) */
  private settings: FlatSettings;
  constructor(game: Game, private flat: CreateFlatWorldScreen) { super(game, flat); this.settings = flat.settings; }
  get game_() { return this.game; }
  init() {
    const cx = Math.floor(this.width / 2), h = this.height;
    this.title = this.tr('createWorld.customize.presets.title');
    // (a new size keeps what was typed)
    const old = this.exportBox?.value;
    const box = (this.exportBox = this.add(new TextField(50, 40, this.width - 100, 20, () => {})));
    box.maxLength = 1230; box.setValue(old ?? flatToString(this.flat.settings));
    if (old === undefined) this.settings = this.flat.settings;
    const list = (this.list = this.add(new SelectionList<PresetRow>(0, 80, this.width, h - 117, 24)));
    for (const p of (this.game.worldgen.flatPresets ?? []) as { id: string; display: string; settings: FlatSettings }[]) {
      const key = 'flat_world_preset.' + p.id.replace(':', '.'), name = this.game.uiAssets.has(key) ? this.tr(key) : this.tr('flat_world_preset.unknown');
      list.add(new PresetRow(this, p, name));
    }
    list.onSelect = (e) => this.updateValidity(e !== null);
    // Entry.select (a click, or Enter on the selected row): the preset's string goes into the box, its start in view
    const pick = (e: PresetRow) => { list.setSelected(e); this.settings = e.preset.settings; box.setValue(flatToString(e.preset.settings)); box.moveCursorToStart(); };
    list.onClick = (e) => pick(e); list.onActivate = (e) => pick(e);
    this.select = this.add(new Button(cx - 155, h - 28, 150, 20, this.tr('createWorld.customize.presets.select'), () => {
      const fallback = this.game.worldgen.worldPresets.find((p: { id: string }) => p.id === 'minecraft:flat').overworld.settings as FlatSettings;
      this.flat.setConfig(flatFromString(this.game, box.value, this.settings, fallback));
      this.ui.open(this.flat);
    }));
    this.add(new Button(cx + 5, h - 28, 150, 20, this.tr('gui.cancel'), () => this.onEscape()));
    this.updateValidity(list.selected !== null);
  }
  private updateValidity(hasSelected: boolean) { this.select.active = hasSelected || (this.exportBox?.value.length ?? 0) > 1; }
  renderContent(g: Gfx) {
    g.centered(this.title, this.width / 2, 8, 0xffffff);
    g.text(this.tr('createWorld.customize.presets.share'), 51, 30, 0xa0a0a0);
    g.text(this.tr('createWorld.customize.presets.list'), 51, 68, 0xa0a0a0);
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.list.scrolled(sy); return true; }
}

class BiomeRow implements ListEntry {
  constructor(readonly biome: string, readonly name: string) {}
  draw(g: Gfx, x: number, y: number) { g.text(this.name, x + 5, y + 2, 0xffffff); }
}

/** CreateBuffetWorldScreen: the one biome of a Single Biome world, by name, with a search box */
export class CreateBuffetWorldScreen extends CustomizeScreen {
  private list!: SelectionList<BiomeRow>; private done!: Button; private search: TextField | null = null;
  constructor(game: Game, parent: Screen, private biome: string, private apply: (biome: string) => void) { super(game, parent); }
  init() {
    const cx = Math.floor(this.width / 2), h = this.height;
    this.title = this.tr('createWorld.customize.buffet.title');
    // HeaderAndFooterLayout(13 + 9 + 3 + 15, 33): the title and the search box in the middle of the header
    const old = this.search?.value ?? '';
    const search = (this.search = this.add(new TextField(cx - 100, 18, 200, 15, (v) => this.filter(v))));
    search.hint = '§7§o' + this.tr('createWorld.customize.buffet.search');
    this.list = this.add(new SelectionList<BiomeRow>(0, 40, this.width, h - 40 - 33, 15));
    this.list.onSelect = (e) => { if (e) this.biome = e.biome; this.done.active = e !== null; };
    this.done = this.add(new Button(cx - 154, h - 27, 150, 20, this.tr('gui.done'), () => { this.apply(this.biome); this.onEscape(); }));
    this.add(new Button(cx + 4, h - 27, 150, 20, this.tr('gui.cancel'), () => this.onEscape()));
    search.setValue(old); this.filter(old);
    this.list.setSelected(this.list.entries.find((e) => e.biome === this.biome) ?? null);
    if (this.list.selected) this.list.scrollTo(this.list.selected);
  }
  /** BiomeList.filterEntries: every biome by its name (the id where the language has none), those that hold the text */
  private filter(text: string) {
    const col = new Intl.Collator(undefined), lower = text.toLowerCase();
    const rows = Object.keys(this.game.worldgen.biomes ?? {}).map((id) => {
      const key = 'biome.' + id.replace(':', '.'), has = this.game.uiAssets.has(key);
      return new BiomeRow(id, has ? this.tr(key) : id);
    }).sort((a, b) => col.compare(a.name, b.name)).filter((r) => !text || r.name.toLowerCase().includes(lower));
    this.list.replace(rows);
  }
  renderContent(g: Gfx) { g.centered(this.title, this.width / 2, 6, 0xffffff); }
  mouseScrolled(_mx: number, my: number, _sx: number, sy: number): boolean {
    if (my < this.list.y || my >= this.list.bottom) return false;
    this.list.scrolled(sy); return true;
  }
}
