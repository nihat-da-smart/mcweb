// PackSelectionScreen with PackSelectionModel and TransferableSelectionList, for data packs and resource packs: the packs
// there are on the left, those in use on the right (the top one over those below), an arrow on a pack's picture to move it
// across or up and down, a search box, and packs added by dropping them on the window (or, as there is no folder to open,
// by picking them). Done (or Escape) keeps the choice.
import { Screen, Button, TextField, LEFT } from './ui';
import { SelectionList, type ListEntry } from './selectlist';
import { YesNoScreen } from './screens';
import { splitStyled } from './hover';
import { renderText } from '../game/cmd/text';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import type { Compat } from '../game/datapacks';
import type { PackRepository } from '../engine/resourcepacks';

/** PackSelectionModel: the packs in use from the top down, and the others */
class PackModel {
  selected: string[] = []; unselected: string[] = [];
  constructor(readonly packs: PackRepository) { this.selected = [...packs.enabled].reverse(); this.findNewPacks(); }
  /** findNewPacks: what is there now (what went is let go; what came is not in use) */
  findNewPacks() { const all = this.packs.ids(); this.selected = this.selected.filter((id) => all.includes(id)); this.unselected = all.filter((id) => !this.selected.includes(id)); }
  /** Pack.isFixedPosition and isRequired: the repository's say, else the default pack is held at the bottom and always in use */
  fixed(id: string) { return this.packs.fixed ? this.packs.fixed(id) : id === 'vanilla'; }
  required(id: string) { return this.packs.required ? this.packs.required(id) : id === 'vanilla'; }
  isSelected(id: string) { return this.selected.includes(id); }
  /** toggleSelection: to the top of the other list (Pack.Position.TOP, the list read the other way round) */
  toggle(id: string) {
    const self = this.isSelected(id) ? this.selected : this.unselected, other = self === this.selected ? this.unselected : this.selected;
    self.splice(self.indexOf(id), 1); other.unshift(id);
  }
  private list(id: string) { return this.isSelected(id) ? this.selected : this.unselected; }
  canMoveUp(id: string) { const l = this.list(id), i = l.indexOf(id); return i > 0 && !this.fixed(l[i - 1]); }
  canMoveDown(id: string) { const l = this.list(id), i = l.indexOf(id); return i >= 0 && i < l.length - 1 && !this.fixed(l[i + 1]); }
  move(id: string, d: number) { const l = this.list(id), i = l.indexOf(id); l.splice(i, 1); l.splice(i + d, 0, id); }
  /** commit: the choice, from the bottom up */
  commit(): string[] { return [...this.selected].reverse(); }
}

type Row = HeaderRow | PackRow;
/** TransferableSelectionList.HeaderEntry: the list's title, underlined and bold */
class HeaderRow implements ListEntry {
  readonly id = '';
  constructor(readonly text: string) {}
  draw(g: Gfx, x: number, y: number, w: number) { g.centeredFormatted('§n§l' + this.text, x + Math.trunc(w / 2), y, 0xffffff); }
}
/** TransferableSelectionList.PackEntry: the pack's picture, its title and two lines of its description */
class PackRow implements ListEntry {
  constructor(readonly id: string, private s: PackSelectionScreen) {}
  draw(g: Gfx, x: number, y: number, w: number, h: number, hovered: boolean) {
    const s = this.s, m = s.model, info = m.packs.info(this.id), tr = (k: string, ...a: (string | number)[]) => s.game.uiAssets.tr(k, ...a);
    const list = m.isSelected(this.id) ? s.selectedList : s.availableList, scrolls = !!list && list.maxScroll() > 0;
    // (Entry.getWidth: less the scroll bar when the list scrolls)
    if (info.compat !== 'compatible') g.fill(x - 1, y - 1, w - (scrolls ? 6 : 0) + 2, h + 2, 0xff770000);
    const icon = s.icon(g, this.id); if (icon) g.image(icon, x, y, 32, 32, 0, 0, (icon as { width: number }).width, (icon as { height: number }).height);
    let name = info.title, desc = s.extendedDescription(this.id);
    // (the default pack, held at the bottom and always in use, has none of this)
    if ((!m.fixed(this.id) || !m.required(this.id)) && (hovered || (list?.selected === this && list.focused))) {
      g.fill(x, y, 32, 32, 0xa0909090);
      const rx = s.mx - x, ry = s.my - y, inIcon = rx >= 0 && rx < 32 && ry >= 0 && ry < 32;
      if (info.compat !== 'compatible') { name = tr('pack.incompatible'); desc = '§7' + tr('pack.incompatible.' + info.compat); }
      if (!m.isSelected(this.id)) { g.sprite(inIcon ? 'transferable_list/select_highlighted' : 'transferable_list/select', x, y, 32, 32); if (inIcon) g.requestCursor('pointer'); }
      else {
        if (!m.required(this.id)) { const on = inIcon && rx < 16; g.sprite(on ? 'transferable_list/unselect_highlighted' : 'transferable_list/unselect', x, y, 32, 32); if (on) g.requestCursor('pointer'); }
        if (m.canMoveUp(this.id)) { const on = inIcon && rx >= 16 && ry < 16; g.sprite(on ? 'transferable_list/move_up_highlighted' : 'transferable_list/move_up', x, y, 32, 32); if (on) g.requestCursor('pointer'); }
        if (m.canMoveDown(this.id)) { const on = inIcon && rx >= 16 && ry >= 16; g.sprite(on ? 'transferable_list/move_down_highlighted' : 'transferable_list/move_down', x, y, 32, 32); if (on) g.requestCursor('pointer'); }
      }
    }
    const maxW = 157 - (scrolls ? 6 : 0);
    g.formatted(clip(g, name, maxW), x + 34, y + 1, 0xffffff);
    splitStyled(g, desc, maxW).slice(0, 2).forEach((l, i) => g.formatted(l, x + 34, y + 12 + i * 9, 0x808080));
  }
  /** PackEntry.mouseClicked: on the picture, the arrow under the pointer */
  click(rx: number, ry: number): boolean {
    const m = this.s.model, id = this.id;
    if ((m.fixed(id) && m.required(id)) || rx < 0 || rx >= 32 || ry < 0 || ry >= 32) return false;
    if (!m.isSelected(id)) { this.s.select(id); return true; }
    if (!m.required(id) && rx < 16) { this.s.transfer(id); return true; }
    if (m.canMoveUp(id) && rx >= 16 && ry < 16) { this.s.moveBy(id, -1); return true; }
    if (m.canMoveDown(id) && rx >= 16 && ry >= 16) { this.s.moveBy(id, 1); return true; }
    return false;
  }
}
/** StringWidget with a width: the text cut short with an ellipsis */
function clip(g: Gfx, s: string, w: number): string {
  if (g.formattedWidth(s) <= w) return s;
  let out = s; while (out && g.formattedWidth(out + '...') > w) out = out.slice(0, -1);
  return out + '...';
}

/** a file or folder dropped on the window, read */
interface Dropped { name: string; dir: boolean; data?: Uint8Array; files?: Map<string, Uint8Array> }
/** the entries of a drop, taken while the drop event lasts (DataTransferItem.webkitGetAsEntry) */
export function droppedEntries(dt: DataTransfer): FileSystemEntry[] {
  const out: FileSystemEntry[] = [];
  for (const it of Array.from(dt.items)) { const e = it.kind === 'file' ? it.webkitGetAsEntry() : null; if (e) out.push(e); }
  return out;
}
async function readDropped(entries: FileSystemEntry[]): Promise<Dropped[]> {
  const fileOf = (e: FileSystemFileEntry) => new Promise<File>((res, rej) => e.file(res, rej));
  const children = async (d: FileSystemDirectoryEntry) => {
    const r = d.createReader(), all: FileSystemEntry[] = [];
    for (;;) { const batch = await new Promise<FileSystemEntry[]>((res, rej) => r.readEntries(res, rej)); if (!batch.length) break; all.push(...batch); }
    return all;
  };
  const out: Dropped[] = [];
  for (const e of entries) {
    if (e.isFile) { out.push({ name: e.name, dir: false, data: new Uint8Array(await (await fileOf(e as FileSystemFileEntry)).arrayBuffer()) }); continue; }
    const files = new Map<string, Uint8Array>();
    const walk = async (d: FileSystemDirectoryEntry, pre: string) => {
      for (const c of await children(d)) {
        if (c.isDirectory) await walk(c as FileSystemDirectoryEntry, pre + c.name + '/');
        else files.set(pre + c.name, new Uint8Array(await (await fileOf(c as FileSystemFileEntry)).arrayBuffer()));
      }
    };
    await walk(e as FileSystemDirectoryEntry, '');
    out.push({ name: e.name, dir: true, files });
  }
  return out;
}

/** AlertScreen: a title, a message under it, and a button that goes back */
export class AlertScreen extends Screen {
  private lines: string[] = [];
  constructor(private game: Game, private title: string, private message: string, private back: () => void) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  init() {
    this.lines = this.message.split('\n').flatMap((l) => this.ui.g.wrap(l, this.width - 50));
    const by = Math.min(Math.max(90 + this.lines.length * 9 + 12, Math.trunc(this.height / 6) + 96), this.height - 24);
    this.add(new Button(Math.trunc((this.width - 150) / 2), by, 150, 20, this.game.uiAssets.tr('gui.back'), () => this.back()));
  }
  renderBackground(g: Gfx) { super.renderBackground(g); if (this.backdrop === 'panorama') g.fill(0, 0, this.width, this.height, 0x70000000); }
  renderContent(g: Gfx) {
    g.centered(this.title, this.width / 2, 70, 0xffffff);
    this.lines.forEach((l, i) => g.centered(l, this.width / 2, 90 + i * 9, 0xffffff));
  }
  onEscape() { this.back(); }
}

export class PackSelectionScreen extends Screen {
  readonly model: PackModel;
  availableList: SelectionList<Row> | null = null; selectedList: SelectionList<Row> | null = null;
  private search: TextField | null = null; private searchText = '';
  mx = 0; my = 0;
  private icons = new Map<string, ImageBitmap | null>();
  private loading = new Set<string>();
  /** EntryBase.updateHighContrastOptionInstance: told of each pack moved across (the High Contrast option follows its pack) */
  toggled: ((id: string) => void) | null = null;
  /** `done`: the choice kept (from the bottom up), when the screen is left */
  constructor(readonly game: Game, private parent: Screen | null, packs: PackRepository, private title: string, private done: (selected: string[]) => void) {
    super(); this.model = new PackModel(packs); this.backdrop = game.mode === 'play' ? 'world' : 'panorama';
  }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  init() {
    const cx = Math.trunc(this.width / 2), h = this.height;
    // HeaderAndFooterLayout(4 + 9 + 4 + 9 + 4 + 15 + 4, 33): the title, the drop hint and the search box, one under the other
    this.search = this.add(new TextField(cx - 100, 30, 200, 15, (v) => { this.searchText = v; this.populate(null); }));
    this.search.hint = '§7§o' + this.tr('gui.packSelection.search'); this.search.setValue(this.searchText); this.search.setFocused(true);
    const listH = h - 49 - 33;
    const make = (x: number) => {
      const l = new SelectionList<Row>(x, 49, 200, listH, 36);
      // (TransferableSelectionList: rows as wide as the list less four, the scroll bar at its right edge)
      l.rowWidth = 196; l.barAtEdge = true;
      l.onActivate = (e) => { if (e instanceof PackRow) this.keyboardSelection(e.id); };
      return this.add(l);
    };
    this.availableList = make(cx - 15 - 200);
    this.selectedList = make(cx + 15);
    const folder = this.add(new Button(cx - 154, h - 27, 150, 20, this.tr('pack.openFolder'), () => this.pickFiles()));
    folder.tooltip = this.tr('pack.folderInfo');
    this.add(new Button(cx + 4, h - 27, 150, 20, this.tr('gui.done'), () => this.onEscape()));
    this.model.findNewPacks(); this.populate(null);
  }
  /** the picture of a pack: its pack.png, the game's own for the default pack, else the unknown pack's */
  icon(g: Gfx, id: string): CanvasImageSource | null {
    const f = g.a.files;
    if (id === 'vanilla') return f.vanilla_pack ?? f.unknown_pack ?? null;
    const got = this.icons.get(id);
    if (got) return got;
    if (got === undefined && !this.loading.has(id)) {
      const bytes = this.model.packs.icon(id);
      if (!bytes) this.icons.set(id, null);
      else { this.loading.add(id); void createImageBitmap(new Blob([bytes as BlobPart])).then((b) => this.icons.set(id, b), () => this.icons.set(id, null)).finally(() => this.loading.delete(id)); }
    }
    return f.unknown_pack ?? null;
  }
  /** Entry.getExtendedDescription: the description and where the pack comes from, in grey */
  extendedDescription(id: string): string {
    const tr = (k: string, ...a: (string | number)[]) => this.tr(k, ...a);
    const d = renderText(this.model.packs.info(id).description, { source: null, tr }), src = this.model.packs.source(id);
    // (PackSource.DEFAULT, the player's resource packs, says nothing of where they come from)
    return '§7' + (src ? tr('pack.nameAndSource', d + '§7', tr('pack.source.' + src)) : d);
  }
  /** populateLists and filterEntries: each list's title and its packs (those the search text is in), the moved one focused */
  private populate(moved: string | null) {
    const q = this.searchText.toLowerCase(), m = this.model, tr = (k: string, ...a: (string | number)[]) => this.tr(k, ...a);
    const keep = (id: string) => {
      if (!this.searchText.trim()) return true;
      const info = m.packs.info(id), desc = renderText(info.description, { source: null, tr }).replace(/§#[0-9a-fA-F]{6}|§./g, '');
      return id.toLowerCase().includes(q) || info.title.toLowerCase().includes(q) || desc.toLowerCase().includes(q);
    };
    for (const [list, ids, title] of [[this.selectedList, m.selected, 'pack.selected.title'], [this.availableList, m.unselected, 'pack.available.title']] as const) {
      if (!list) continue;
      list.clear();
      list.add(new HeaderRow(this.tr(title)), 13);
      for (const id of ids.filter(keep)) {
        const row = new PackRow(id, this); list.add(row);
        if (moved === id) { this.selectedList!.focused = this.availableList!.focused = false; list.focused = true; list.setSelected(row); list.scrollTo(row); }
      }
      list.clampScroll();
    }
  }
  /** handlePackSelection: a pack made for another version asks first */
  select(id: string) {
    const c = this.model.packs.info(id).compat;
    if (c === 'compatible') { this.transfer(id); return; }
    this.ui.open(new YesNoScreen(this.game, this.tr('pack.incompatible.confirm.title'), this.tr('pack.incompatible.confirm.' + c), (yes) => { this.ui.open(this); if (yes) this.transfer(id); }));
  }
  transfer(id: string) { this.model.toggle(id); this.populate(id); this.toggled?.(id); }
  moveBy(id: string, d: number) { this.model.move(id, d); this.populate(id); }
  private keyboardSelection(id: string) {
    const m = this.model;
    if (!m.isSelected(id)) this.select(id); else if (!m.required(id)) this.transfer(id);
  }
  /** reload: the packs found again (after some were added) */
  private reload() { this.model.findNewPacks(); this.populate(null); this.icons.clear(); }
  /** the pack folder cannot be opened here: pack files are picked instead, and added as if dropped */
  private pickFiles() {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.accept = '.zip,application/zip';
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      void Promise.all(files.map(async (f) => ({ name: f.name, dir: false, data: new Uint8Array(await f.arrayBuffer()) }))).then((d) => this.addDropped(d));
    };
    input.click();
  }
  /** onFilesDrop: are you sure? then the packs among them are added, and the rest named */
  filesDropped(entries: FileSystemEntry[]) {
    if (!entries.length) return;
    const names = entries.map((e) => e.name).join(', ');
    this.ui.open(new YesNoScreen(this.game, this.tr('pack.dropConfirm'), names, (yes) => {
      this.ui.open(this);
      if (yes) void readDropped(entries).then((d) => this.addDropped(d));
    }));
  }
  /** PackDetector: a zip file, or a folder with its pack.mcmeta, is a pack (copied in); anything else is not */
  private async addDropped(items: Dropped[]) {
    const left: string[] = [];
    let added = false;
    for (const it of items) {
      if (it.dir && it.files?.has('pack.mcmeta')) { await this.model.packs.add(it.name, it.files); added = true; }
      else if (!it.dir && it.data && it.name.endsWith('.zip')) { await this.model.packs.add(it.name, it.data); added = true; }
      else left.push(it.name);
    }
    if (added) this.reload();
    if (left.length) this.ui.open(new AlertScreen(this.game, this.tr('pack.dropRejected.title'), this.tr('pack.dropRejected.message', left.join(', ')), () => this.ui.open(this)));
  }
  render(g: Gfx, mx: number, my: number, now: number) { this.mx = mx; this.my = my; super.render(g, mx, my, now); }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  renderContent(g: Gfx) {
    const cx = Math.trunc(this.width / 2);
    g.centered(this.title, cx, 4, 0xffffff);
    g.centered(this.tr('pack.dropInfo'), cx, 17, 0xaaaaaa);
  }
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    // PackEntry.mouseClicked: an arrow on a pack's picture acts; elsewhere the row is chosen
    if (button === LEFT) for (const list of [this.availableList, this.selectedList]) {
      const e = list?.entryAt(mx, my);
      if (list && e instanceof PackRow) { const y = list.entryY(e); if (y !== null && e.click(mx - (list.rowLeft() + 2), my - (y + 2))) return true; }
    }
    return super.mouseDown(mx, my, button, dbl);
  }
  mouseScrolled(mx: number, my: number, _sx: number, sy: number): boolean {
    for (const l of [this.availableList, this.selectedList]) if (l && mx >= l.x && mx < l.x + l.w && my >= l.y && my < l.bottom) { l.scrolled(sy); return true; }
    return false;
  }
  keyDown(e: KeyboardEvent): boolean {
    // with shift the arrow keys move the chosen pack up and down
    if (e.shiftKey && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      for (const l of [this.availableList, this.selectedList]) {
        const r = l?.focused ? l.selected : null;
        if (r instanceof PackRow) { const d = e.code === 'ArrowUp' ? -1 : 1; if (d < 0 ? this.model.canMoveUp(r.id) : this.model.canMoveDown(r.id)) this.moveBy(r.id, d); return true; }
      }
    }
    return super.keyDown(e);
  }
  /** onClose: the choice is kept */
  // (the parent first: what is done with the choice may open a screen of its own over it)
  onEscape() { const sel = this.model.commit(); this.ui.open(this.parent); this.done(sel); }
}
