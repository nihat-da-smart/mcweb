// Books and lecterns. A book and quill is written in (WritableBookItem: BookEditScreen) and signed into a written book
// (ServerGamePacketListenerImpl.signBook), which is read (WrittenBookItem: BookViewScreen) and copied (BookCloningRecipe). A
// lectern holds either open (LecternBlock, LecternBlockEntity, LecternMenu): its pages turn for whoever reads, each turn a
// redstone pulse of two ticks (strong into the block below), and a comparator reads how far into the book it is open.
import { renderText } from './cmd/text';
import { plain, fromJson, str } from './cmd/tag';
import { playerSource } from './cmd/engine';
import type { Game, Hit } from '../engine/game';
import type { ItemStack } from './items';
import type { BlockEntity } from './blockentity';
import { BookEditScreen, BookViewScreen, LecternScreen, type BookHost } from '../ui/book';

/**
 * WritableBookContent and WrittenBookContent: the pages, and of a written book its title, author and generation; a written
 * book's pages may be text components (`raw`, as JSON: styles, click and hover events), the plain text beside them
 */
export interface BookData { pages: string[]; title?: string; author?: string; generation?: number; raw?: unknown[] }

/** the pages of a stack as a lectern or a screen shows them (WrittenBookContent first, then WritableBookContent) */
export function bookPages(st: ItemStack | null): string[] | null {
  if (!st) return null;
  if (st.id === 'written_book') return st.book ? st.book.pages : null;
  if (st.id === 'writable_book') return st.book?.pages ?? [];
  return null;
}

export class Books {
  constructor(private game: Game) {}
  /** what the book screens use of the game */
  get host(): BookHost {
    const g = this.game;
    return {
      a: g.uiAssets, playerName: g.playerName, pageTurn: () => g.sounds.play('item.book.page_turn', 0.25, 1),
      // (WrittenBookContent.resolveForItem: the components read for the player who opens the book)
      render: (c) => renderText(plain(fromJson(c) ?? str('')), { source: playerSource(g), tr: (k, ...a) => g.uiAssets.tr(k, ...a) }),
      click: (ev, screen) => g.handleClick(ev, screen),
      runCommand: (cmd) => g.runClickCommand(cmd, null),
    };
  }
  /** Player.openItemGui for the book in a hand: the editor for a book and quill, the reader for a written book */
  open(st: ItemStack, hand: number): number {
    const g = this.game, inv = g.survival.inv, slot = hand === 1 ? 40 : inv.selected;
    if (st.id === 'writable_book') {
      g.ui.open(new BookEditScreen(this.host, (st.book?.pages ?? []).slice(), (pages, title) => this.edited(slot, pages, title)));
      return 1;
    }
    if (st.id === 'written_book' && st.book) { g.ui.open(new BookViewScreen(this.host, st.book.pages.slice(), true, st.book.raw)); return 1; }
    return 0;
  }
  /** BookViewScreen for a stack (BookAccess.fromItem: a written book's pages, or a book and quill's, only to read) */
  read(st: ItemStack) { const pages = bookPages(st); if (pages) this.game.ui.open(new BookViewScreen(this.host, pages.slice(), true, st.id === 'written_book' ? st.book?.raw : undefined)); }
  /** ServerGamePacketListenerImpl.updateBookContents and signBook: the book in the slot takes the pages, or is signed */
  private edited(slot: number, pages: string[], title: string | null) {
    const sv = this.game.survival, st = sv.inv.items[slot];
    // (on a server: BookEditScreen.saveChanges keeps its local copy, and the pages, or the title too, go to the server)
    const r = this.game.remote;
    if (r) {
      if (title === null && st && st.id === 'writable_book') st.book = { pages };
      r.send('edit_book', (w) => { w.varInt(slot); w.varInt(pages.length); for (const p of pages) w.str(p); w.bool(title !== null); if (title !== null) w.str(title.trim()); });
      return;
    }
    if (!st || st.id !== 'writable_book') return;
    if (title === null) { st.book = { pages }; return; }
    // (transmuteCopy: whatever else the book carries stays on it)
    const out: ItemStack = { ...sv.items.copy(st), id: 'written_book' };
    out.book = { pages, title, author: this.game.playerName, generation: 0 };
    sv.inv.items[slot] = out;
  }

  // ---------------- lecterns
  private isLectern(s: number): boolean { return this.game.info.isA(this.game.blocks.name(s), 'LecternBlock'); }
  /**
   * LecternBlock.useItemOn and useWithoutItem: a book goes onto an empty lectern; with a book on it the main hand opens it.
   * 0: nothing happened, 1: done (with a swing), 2: done without one
   */
  use(h: Hit, held: ItemStack | null, hand: number): number {
    const g = this.game, b = g.blocks, s = h.state;
    if (!this.isLectern(s)) return 0;
    if (b.get(s, 'has_book') === 'true') {
      // TRY_WITH_EMPTY_HAND: only the main hand tries it (useWithoutItem: the book opens)
      if (hand !== 0) return 0;
      g.openMenu(h.x, h.y, h.z, s);
      return 1;
    }
    if (held && g.survival.items.inTag(held.id, 'lectern_books')) { this.placeBook(h.x, h.y, h.z, s, held); return 1; }
    // PASS with an empty main hand; anything else tries the empty hand, and with no book that is all (CONSUME)
    if (!held) return 0;
    return hand === 0 ? 2 : 0;
  }
  /** LecternBlock.placeBook: one book off the stack onto the lectern, which takes it with a sound */
  private placeBook(x: number, y: number, z: number, s: number, held: ItemStack) {
    const g = this.game, sv = g.survival, be = sv.blockEntities.ensure(x, y, z); if (!be) return;
    // (ItemStack.consumeAndReturn: a creative player keeps the book)
    const one = sv.items.copy(held, 1);
    if (!sv.creative) sv.consumeHeld();
    this.setBook(be, one);
    this.resetBookState(x, y, z, s, true);
    g.sounds.play('item.book.put', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** LecternBlockEntity.setBook */
  setBook(be: BlockEntity, st: ItemStack | null) { be.item = st; be.page = 0; this.game.survival.blockEntities.changed(be); }
  pageCount(be: BlockEntity): number { return bookPages(be.item ?? null)?.length ?? 0; }
  /** LecternBlock.resetBookState: unpowered, with or without its book (and the block below hears of it) */
  private resetBookState(x: number, y: number, z: number, s: number, has: boolean) {
    const g = this.game, b = g.blocks, ns = b.with(b.with(s, 'powered', 'false'), 'has_book', String(has));
    g.sim.setBlock(x, y, z, ns, 3);
    g.vibes.post('block_change', x + 0.5, y + 0.5, z + 0.5, g.mobs.player, ns);
    g.sim.lecternBelow(s, x, y, z);
  }
  /** LecternBlockEntity.setPage: a new page sends a pulse (LecternBlock.signalPageChange) and rustles (level event 1043) */
  private setPage(be: BlockEntity, page: number) {
    // (26.4: LecternBlockEntity.getPageInRange, page 0 for a book without pages)
    const n = Math.min(Math.max(page, 0), Math.max(this.pageCount(be) - 1, 0));
    if (n === (be.page ?? 0)) return;
    be.page = n; const g = this.game; g.survival.blockEntities.changed(be);
    const { x, y, z } = be, s = g.world.getState(x, y, z); if (!this.isLectern(s)) return;
    const b = g.blocks;
    g.sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 3);
    g.sim.lecternBelow(s, x, y, z);
    g.sim.scheduleBlockTick(x, y, z, b.stateBlock[s], 2);
    g.sounds.play('item.book.page_turn', 1, Math.random() * 0.1 + 0.9, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** LecternBlockEntity.getRedstoneSignal: how far into the book it is open, 1 to 15 */
  signal(x: number, y: number, z: number): number {
    const be = this.game.survival.blockEntities.ensure(x, y, z); if (!be) return 0;
    const n = this.pageCount(be), has = !!bookPages(be.item ?? null);
    const progress = n > 1 ? Math.fround((be.page ?? 0) / Math.fround(n - 1)) : 1;
    return Math.floor(Math.fround(progress * 14)) + (has ? 1 : 0);
  }
  /** LecternBlockEntity.preRemoveSideEffects: the book drops a quarter of a block out from its front, a block up */
  dropBook(be: BlockEntity, s: number) {
    const g = this.game, st = be.item; if (!st || g.blocks.get(s, 'has_book') !== 'true') return;
    const f = g.blocks.get(s, 'facing'), step = f === 'north' ? [0, -1] : f === 'south' ? [0, 1] : f === 'west' ? [-1, 0] : [1, 0];
    g.survival.entities.spawn(be.x + 0.5 + 0.25 * step[0], be.y + 1, be.z + 0.5 + 0.25 * step[1], g.survival.items.copy(st), Math.random() * 0.2 - 0.1, 0.2, Math.random() * 0.2 - 0.1, 10);
    be.item = null;
  }
  /** the lectern's screen (LecternMenu: open while the lectern is there with its book, within reach) */
  screen(x: number, y: number, z: number): LecternScreen | null {
    const g = this.game, sv = g.survival, be = sv.blockEntities.ensure(x, y, z); if (!be) return null;
    let cache: { st: ItemStack | null; pages: string[] } = { st: null, pages: [] };
    const pagesOf = () => { const st = be.item ?? null; if (cache.st !== st) cache = { st, pages: (bookPages(st) ?? []).slice() }; return cache.pages; };
    return new LecternScreen(this.host, {
      book: () => (bookPages(be.item ?? null) ? { pages: pagesOf(), page: be.page ?? 0, raw: be.item?.id === 'written_book' ? be.item.book?.raw : undefined } : null),
      mayBuild: () => sv.mayBuild,
      button: (id) => {
        if (id >= 100) { this.setPage(be, id - 100); return; }
        if (id === 1 || id === 2) { this.setPage(be, (be.page ?? 0) + (id === 1 ? -1 : 1)); return; }
        if (id === 3 && sv.mayBuild) {
          // the book comes out (onBookItemRemove: the lectern is reset), into the inventory or else at the player's feet
          const st = be.item; if (!st) return;
          this.setBook(be, null);
          const s = g.world.getState(x, y, z); if (this.isLectern(s)) this.resetBookState(x, y, z, s, false);
          const left = { ...st }; sv.inv.add(left); if (left.count > 0) sv.throwItem(left);
          g.ui.close();
        }
      },
      closed: () => {},
    });
  }
}
