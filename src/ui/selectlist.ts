// AbstractSelectionList / ObjectSelectionList: rows over the menu list background, one of them selected, with a scroll bar
import type { Gfx } from './gfx';
import { LEFT, type Widget } from './ui';

/** an entry of the list (AbstractSelectionList.Entry) */
export interface ListEntry {
  /** Entry.extractContent: the content box is the row less two units on every side */
  draw(g: Gfx, x: number, y: number, w: number, h: number, hovered: boolean): void;
}

export class SelectionList<E extends ListEntry> implements Widget {
  visible = true; active = true; focused = false; focusable = false;
  /** AbstractSelectionList.getRowWidth */
  rowWidth = 220;
  /** the scroll bar at the list's right edge rather than past the rows (TransferableSelectionList.scrollBarX) */
  barAtEdge = false;
  rows: { e: E; h: number }[] = []; selected: E | null = null; scroll = 0;
  private dragBar = false;
  /** setSelected: what the screen does when the selection changes */
  onSelect: (e: E | null) => void = () => {};
  /** Entry.mouseClicked: a click on a row (after it took the selection) */
  onClick: (e: E, dbl: boolean) => void = () => {};
  /** Enter or Space with the list focused (and a row selected) */
  onActivate: (e: E) => void = () => {};
  constructor(public x: number, public y: number, public w: number, public h: number, public itemHeight: number) {}
  get bottom() { return this.y + this.h; }
  get entries(): E[] { return this.rows.map((r) => r.e); }
  /** addEntry: a row of the list's own height, or of the one given */
  add(e: E, height = this.itemHeight) { this.rows.push({ e, h: height }); }
  /** replaceEntries (clearEntries lets the selection go, without a word to the screen), then refreshScrollAmount */
  replace(list: E[]) { this.rows = list.map((e) => ({ e, h: this.itemHeight })); this.selected = null; this.clampScroll(); }
  clear() { this.rows = []; this.selected = null; }
  setSelected(e: E | null) { this.selected = e; this.onSelect(e); }
  rowLeft() { return this.x + Math.trunc(this.w / 2) - Math.trunc(this.rowWidth / 2); }
  contentHeight() { let n = 4; for (const r of this.rows) n += r.h; return n; }
  maxScroll() { return Math.max(0, this.contentHeight() - this.h); }
  clampScroll() { this.scroll = Math.min(Math.max(this.scroll, 0), this.maxScroll()); }
  /** AbstractSelectionList.scrollBarX: past the right of the rows */
  private barX() { return this.barAtEdge ? this.x + this.w - 6 : this.rowLeft() + this.rowWidth + 6 + 2; }
  private scrollerHeight() { const h = this.h; return Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8); }
  /** where each row is now */
  private placed(): { e: E; y: number; h: number }[] {
    const out: { e: E; y: number; h: number }[] = []; let y = this.y + 2 - Math.trunc(this.scroll);
    for (const r of this.rows) { out.push({ e: r.e, y, h: r.h }); y += r.h; }
    return out;
  }
  /** the top of a row as it is now */
  entryY(e: E): number | null { return this.placed().find((q) => q.e === e)?.y ?? null; }
  /** getEntryAtPosition */
  entryAt(mx: number, my: number): E | null {
    if (mx < this.x || mx >= this.x + this.w || my < this.y || my >= this.bottom) return null;
    const l = this.rowLeft(); if (mx < l || mx >= l + this.rowWidth) return null;
    for (const p of this.placed()) if (my >= p.y && my < p.y + p.h) return p.e;
    return null;
  }
  /** scrollToEntry: the row comes into view */
  scrollTo(e: E) {
    const p = this.placed().find((q) => q.e === e); if (!p) return;
    const top = p.y - this.y - 2; if (top < 0) this.scroll += top;
    const bottom = this.bottom - p.y - p.h - 2; if (bottom < 0) this.scroll -= bottom;
    this.clampScroll();
  }
  render(g: Gfx, mx: number, my: number) {
    const f = g.a.files, l = this.rowLeft();
    this.clampScroll();
    // extractListBackground
    g.fill(this.x, this.y, this.w, this.h, 0x70000000);
    const hovered = this.entryAt(mx, my);
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(this.x, this.y, this.w, this.h); g.ctx.clip();
    for (const p of this.placed()) {
      if (p.y + p.h < this.y || p.y > this.bottom) continue;
      // extractSelection: a white frame while the list has the focus, else a grey one
      if (p.e === this.selected) { g.fill(l, p.y, this.rowWidth, p.h, this.focused ? 0xffffffff : 0xff808080); g.fill(l + 1, p.y + 1, this.rowWidth - 2, p.h - 2, 0xff000000); }
      p.e.draw(g, l + 2, p.y + 2, this.rowWidth - 4, p.h - 4, p.e === hovered);
    }
    g.ctx.restore();
    // extractListSeparators
    if (f.header_separator) g.tiled(f.header_separator, this.x, this.y - 2, this.w, 2, 32);
    if (f.footer_separator) g.tiled(f.footer_separator, this.x, this.bottom, this.w, 2, 32);
    // AbstractScrollArea.extractScrollbar
    const max = this.maxScroll();
    if (max > 0) {
      const sh = this.scrollerHeight(), sy = Math.max(this.y, Math.trunc((Math.trunc(this.scroll) * (this.h - sh)) / max) + this.y), bx = this.barX();
      g.sprite('widget/scroller_background', bx, this.y, 6, this.h); g.sprite('widget/scroller', bx, sy, 6, sh);
      if (mx >= bx && mx <= bx + 6 && my >= this.y && my < this.bottom) g.requestCursor(this.dragBar ? 'ns-resize' : 'pointer');
    }
  }
  mouseDown(mx: number, my: number, button: number, dbl: boolean): boolean {
    if (button !== LEFT) return false;
    const bx = this.barX();
    if (this.maxScroll() > 0 && mx >= bx && mx <= bx + 6 && my >= this.y && my < this.bottom) { this.dragBar = true; this.dragTo(my); this.focused = true; return true; }
    // ContainerEventHandler.mouseClicked: the row under the pointer takes the focus and so the selection (a heading too);
    // setSelected scrolls a row cut off at an edge into view
    const e = this.entryAt(mx, my);
    if (!e) return false;
    this.focused = true;
    this.setSelected(e);
    const p = this.placed().find((q) => q.e === e)!; if (p.y + 2 < this.y || p.y + p.h - 2 > this.bottom) this.scrollTo(e);
    this.onClick(e, dbl);
    return true;
  }
  private dragTo(my: number) {
    const sh = this.scrollerHeight();
    this.scroll = Math.min(Math.max(((my - this.y - sh / 2) / Math.max(1, this.h - sh)) * this.maxScroll(), 0), this.maxScroll());
  }
  mouseDrag(_mx: number, my: number) { if (this.dragBar) this.dragTo(my); }
  mouseUp() { this.dragBar = false; }
  /** AbstractScrollArea.mouseScrolled: half a row for every notch */
  scrolled(sy: number) { this.scroll -= sy * (this.itemHeight / 2); this.clampScroll(); }
  /**
   * ObjectSelectionList.nextFocusPath: with the list focused the arrow keys walk the rows; past the first or the last
   * the list lets the selection and the focus go (and the focus moves on to the widgets)
   */
  keyDown(e: KeyboardEvent): boolean {
    if (!this.focused || !this.rows.length) return false;
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      const list = this.entries, i = this.selected ? list.indexOf(this.selected) + (e.code === 'ArrowDown' ? 1 : -1) : e.code === 'ArrowDown' ? 0 : list.length - 1;
      if (i >= 0 && i < list.length) { this.setSelected(list[i]); this.scrollTo(list[i]); return true; }
      this.focused = false; this.setSelected(null); return false;
    }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && this.selected) { this.onActivate(this.selected); return true; }
    return false;
  }
}
