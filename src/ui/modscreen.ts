// The mods screen (not in vanilla): the JavaScript mods the player added, each with whether it runs and its last error,
// and buttons to add mod files (picked, or dropped on the window), switch one on or off, remove one, and start them all
// again from their files. See MODDING.md for what a mod can do.
import { Screen, Button } from './ui';
import { SelectionList, type ListEntry } from './selectlist';
import { YesNoScreen } from './screens';
import { AlertScreen } from './packscreen';
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';
import type { ModRecord } from '../mods/mods';

/** the description of a mod: its first line, when that is a comment */
export function modDescription(code: string): string {
  const first = code.split('\n', 1)[0].trim();
  return first.startsWith('//') ? first.replace(/^\/\/\s*/, '') : '';
}

class ModRow implements ListEntry {
  constructor(readonly rec: ModRecord, private s: ModsScreen) {}
  draw(g: Gfx, x: number, y: number, w: number) {
    const mods = this.s.game.mods, err = mods.errors.get(this.rec.id), maxW = w - 8;
    g.formatted(clip(g, this.rec.name, maxW), x + 2, y + 1, 0xffffff);
    const status = !this.rec.enabled ? '§7Disabled' : mods.isRunning(this.rec.id) ? (err ? '§eRunning, last error: ' + err : '§aRunning') : '§cNot running: ' + (err ?? 'unknown error');
    g.formatted(clip(g, status, maxW), x + 2, y + 12, 0xffffff);
    const desc = modDescription(this.rec.code);
    if (desc) g.formatted(clip(g, '§7' + desc, maxW), x + 2, y + 23, 0xffffff);
  }
}
/** a line cut short with an ellipsis */
function clip(g: Gfx, s: string, w: number): string {
  if (g.formattedWidth(s) <= w) return s;
  let out = s; while (out && g.formattedWidth(out + '...') > w) out = out.slice(0, -1);
  return out + '...';
}

export class ModsScreen extends Screen {
  private list: SelectionList<ModRow> | null = null;
  private toggle: Button | null = null; private removeB: Button | null = null;
  constructor(readonly game: Game, private parent: Screen | null) { super(); this.backdrop = game.mode === 'play' ? 'world' : 'panorama'; }
  init() {
    const cx = Math.trunc(this.width / 2), h = this.height;
    const l = new SelectionList<ModRow>(cx - 160, 32, 320, Math.max(40, h - 32 - 64), 36);
    l.rowWidth = 300; l.onSelect = () => this.updateButtons();
    this.list = this.add(l);
    this.add(new Button(cx - 154, h - 52, 100, 20, 'Add Mod File...', () => this.pickFiles())).tooltip = 'Pick .js files, or drop them on this window';
    this.toggle = this.add(new Button(cx - 50, h - 52, 100, 20, 'Disable', () => this.toggleSelected()));
    this.removeB = this.add(new Button(cx + 54, h - 52, 100, 20, 'Remove', () => this.removeSelected()));
    this.add(new Button(cx - 154, h - 28, 150, 20, 'Reload Mods', () => { this.game.mods.reload(); this.populate(); }));
    this.add(new Button(cx + 4, h - 28, 150, 20, this.game.uiAssets.tr('gui.done'), () => this.onEscape()));
    void this.game.mods.open().then(() => this.populate());
    this.populate();
  }
  private selectedRec(): ModRecord | null { return this.list?.selected?.rec ?? null; }
  private populate() {
    const l = this.list; if (!l) return;
    const keep = this.selectedRec()?.id;
    l.clear();
    for (const r of this.game.mods.records) { const row = new ModRow(r, this); l.add(row); if (r.id === keep) l.setSelected(row); }
    l.clampScroll(); this.updateButtons();
  }
  private updateButtons() {
    const r = this.selectedRec();
    if (this.toggle) { this.toggle.active = !!r; this.toggle.label = r && !r.enabled ? 'Enable' : 'Disable'; }
    if (this.removeB) this.removeB.active = !!r;
  }
  private toggleSelected() {
    const r = this.selectedRec(); if (!r) return;
    void this.game.mods.setEnabled(r.id, !r.enabled).then(() => this.populate());
  }
  private removeSelected() {
    const r = this.selectedRec(); if (!r) return;
    this.ui.open(new YesNoScreen(this.game, 'Remove this mod?', r.name, (yes) => {
      this.ui.open(this);
      if (yes) void this.game.mods.remove(r.id).then(() => this.populate());
    }));
  }
  /** mod files picked (there is no folder to open) */
  private pickFiles() {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.accept = '.js,.mjs,text/javascript';
    input.onchange = () => { void this.addFiles(Array.from(input.files ?? []).map((f) => ({ name: f.name, text: () => f.text() }))); };
    input.click();
  }
  /** files dropped on the window: are you sure? then the .js files among them are added, and the rest named */
  filesDropped(entries: FileSystemEntry[]) {
    if (!entries.length) return;
    this.ui.open(new YesNoScreen(this.game, 'Add these files as mods?', entries.map((e) => e.name).join(', ') + '\n\n§cMods run in this page with full access to it. Only add mods you trust.', (yes) => {
      this.ui.open(this);
      if (!yes) return;
      const files = entries.filter((e) => e.isFile).map((e) => ({ name: e.name, text: () => new Promise<string>((res, rej) => (e as FileSystemFileEntry).file((f) => void f.text().then(res, rej), rej)) }));
      const dirs = entries.filter((e) => !e.isFile).map((e) => e.name);
      void this.addFiles(files, dirs);
    }));
  }
  private async addFiles(files: { name: string; text: () => Promise<string> }[], rejected: string[] = []) {
    const left = [...rejected];
    for (const f of files) {
      if (!/\.m?js$/i.test(f.name)) { left.push(f.name); continue; }
      try { await this.game.mods.add(f.name, await f.text()); } catch { left.push(f.name); }
    }
    this.populate();
    if (left.length) this.ui.open(new AlertScreen(this.game, 'Not added', 'Only JavaScript files (.js) can be added as mods:\n' + left.join(', '), () => this.ui.open(this)));
  }
  renderBackground(g: Gfx) {
    if (this.backdrop === 'world') { super.renderBackground(g); return; }
    const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height);
    g.fill(0, 0, this.width, this.height, 0x70000000);
  }
  renderContent(g: Gfx) {
    const cx = Math.trunc(this.width / 2);
    g.centered('Mods', cx, 8, 0xffffff);
    g.centered('JavaScript files that run in this page. Only add mods you trust.', cx, 20, 0xaaaaaa);
    if (this.list && !this.list.rows.length) g.centered('No mods yet: add a .js file (MODDING.md says how to write one)', cx, 60, 0x808080);
  }
  mouseScrolled(mx: number, my: number, _sx: number, sy: number): boolean {
    const l = this.list; if (l && mx >= l.x && mx < l.x + l.w && my >= l.y && my < l.bottom) { l.scrolled(sy); return true; }
    return false;
  }
  onEscape() { this.ui.open(this.parent); }
}
