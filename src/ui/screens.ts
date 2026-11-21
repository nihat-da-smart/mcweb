// Menu screens laid out like the game's: title, world selection and creation, loading, pause, options, creative inventory.
import { Button, Screen, Slider, TextField } from './ui';
import type { Gfx } from './gfx';
import { Game, SaveInfo, randomSeed, ItemStack } from '../engine/game';

export class TitleScreen extends Screen {
  backdrop = 'panorama' as const; private splash: string;
  constructor(private game: Game) { super(); const s = game.uiAssets.splashes; this.splash = s.length ? s[Math.floor(Math.random() * s.length)] : ''; }
  init() {
    const a = this.game.uiAssets, l = Math.floor(this.height / 4) + 48, cx = this.width / 2;
    this.add(new Button(cx - 100, l, 200, 20, a.tr('menu.singleplayer'), () => this.ui.open(new SelectWorldScreen(this.game, this))));
    this.add(new Button(cx - 100, l + 24, 200, 20, a.tr('menu.multiplayer'), () => {})).active = false;
    this.add(new Button(cx - 100, l + 72 + 12, 98, 20, a.tr('menu.options'), () => this.ui.open(new OptionsScreen(this.game, this))));
    this.add(new Button(cx + 2, l + 72 + 12, 98, 20, a.tr('menu.quit'), () => { window.close(); }));
  }
  renderBackground(g: Gfx) { const ov = g.a.files.panorama_overlay; if (ov && g.a.panorama.length === 6) g.image(ov, 0, 0, this.width, this.height, 0, 0, ov.width, ov.height); }
  renderContent(g: Gfx, _mx: number, _my: number, now: number) {
    const f = g.a.files, cx = this.width / 2;
    if (f.logo) g.image(f.logo, cx - 128, 30, 256, 44, 0, 0, f.logo.width, (f.logo.height * 44) / 64);
    if (f.edition) g.image(f.edition, cx - 64, 30 + 44 - 7, 128, 14, 0, 0, f.edition.width, (f.edition.height * 14) / 16);
    if (this.splash) {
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
    const top = 32, bottom = this.height - 64, f = g.a.files;
    g.fill(0, top, this.width, bottom - top, 0x70000000);
    if (f.header_separator) g.tiled(f.header_separator, 0, top - 2, this.width, 2, 32); if (f.footer_separator) g.tiled(f.footer_separator, 0, bottom, this.width, 2, 32);
    const rows = this.rows(), x = this.width / 2 - 135; let y = top + 4 - this.scroll;
    g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(0, top, this.width, bottom - top); g.ctx.clip();
    for (const s of rows) {
      if (s === this.selected) { g.fill(x - 2, y - 2, 274, 36, 0xff808080); g.fill(x - 1, y - 1, 272, 34, 0xff000000); }
      g.text(s.name, x + 3, y + 1, 0xffffff, false);
      g.text(`Seed: ${s.seed}`, x + 3, y + 12, 0x808080, false);
      g.text(`${new Date(s.lastPlayed).toLocaleString()}, Creative Mode`, x + 3, y + 22, 0x808080, false);
      y += 36;
    }
    g.ctx.restore();
    this.playB.active = !!this.selected; this.delB.active = !!this.selected;
  }
  mouseDown(mx: number, my: number, button: number): boolean {
    if (super.mouseDown(mx, my, button)) return true;
    const top = 32, bottom = this.height - 64, x = this.width / 2 - 135;
    if (my >= top && my < bottom && mx >= x - 2 && mx < x + 272) { const i = Math.floor((my - top - 4 + this.scroll) / 36), rows = this.rows(); if (i >= 0 && i < rows.length) { if (this.selected === rows[i] && button === 0 && performance.now() - this.lastClick < 350) void this.game.play(rows[i]); this.selected = rows[i]; this.lastClick = performance.now(); return true; } }
    return false;
  }
  private lastClick = 0;
  wheel(dy: number) { const max = Math.max(0, this.rows().length * 36 + 8 - (this.height - 96)); this.scroll = Math.min(max, Math.max(0, this.scroll + Math.sign(dy) * 18)); }
}

export class CreateWorldScreen extends MenuScreen {
  private name!: TextField; private seed!: TextField; private nameV = ''; private seedV = ''; private modeV: 'survival' | 'creative' = 'survival';
  init() {
    const a = this.game.uiAssets, cx = this.width / 2; this.title = a.tr('selectWorld.create');
    if (!this.nameV) this.nameV = a.tr('selectWorld.newWorld');
    this.name = this.add(new TextField(cx - 104, 60, 208, 20, (v) => { this.nameV = v; })); this.name.value = this.nameV; this.name.maxLength = 32; this.name.focused = true;
    this.seed = this.add(new TextField(cx - 104, 108, 208, 20, (v) => { this.seedV = v; })); this.seed.value = this.seedV; this.seed.hint = a.tr('selectWorld.seedInfo');
    const label = () => a.tr('selectWorld.gameMode') + ': ' + a.tr('selectWorld.gameMode.' + this.modeV);
    const mode = this.add(new Button(cx - 104, 136, 208, 20, label(), () => { this.modeV = this.modeV === 'survival' ? 'creative' : 'survival'; mode.label = label(); }));
    this.add(new Button(cx - 154, this.height - 28, 150, 20, a.tr('selectWorld.create'), () => this.create()));
    this.add(new Button(cx + 4, this.height - 28, 150, 20, a.tr('gui.cancel'), () => this.onEscape()));
  }
  private create() { const save = this.game.saves.create(this.nameV.trim() || 'New World', this.seedV.trim() || randomSeed(), false, this.modeV); void this.game.play(save); }
  renderContent(g: Gfx, mx: number, my: number, now: number) {
    super.renderContent(g, mx, my, now); const a = g.a, cx = this.width / 2;
    g.text(a.tr('selectWorld.enterName'), cx - 104, 47, 0xa0a0a0);
    g.text(a.tr('selectWorld.enterSeed'), cx - 104, 95, 0xa0a0a0);
  }
  keyDown(e: KeyboardEvent): boolean { if (e.key === 'Enter') { this.create(); return true; } return super.keyDown(e); }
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
  backdrop = 'none' as const;
  constructor(private game: Game) { super(); }
  init() {}
  renderBackground(g: Gfx) { const f = g.a.files; g.fill(0, 0, this.width, this.height, 0xff101010); if (f.menu_background) g.tiled(f.menu_background, 0, 0, this.width, this.height, 32); }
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

export class PauseScreen extends MenuScreen {
  init() {
    const a = this.game.uiAssets, cx = this.width / 2, y = Math.floor(this.height / 4) + 8; this.title = a.tr('menu.game');
    this.add(new Button(cx - 102, y, 204, 20, a.tr('menu.returnToGame'), () => this.ui.close()));
    this.add(new Button(cx - 102, y + 24, 204, 20, a.tr('menu.options'), () => this.ui.open(new OptionsScreen(this.game, this))));
    this.add(new Button(cx - 102, y + 48, 204, 20, a.tr('menu.returnToMenu'), () => { void this.game.quitToTitle(); }));
  }
  renderContent(g: Gfx) { g.centered(this.title, this.width / 2, 40, 0xffffff); }
  onEscape() { this.ui.close(); }
}

export class OptionsScreen extends MenuScreen {
  init() {
    const a = this.game.uiAssets, o = this.game.options, cx = this.width / 2, y0 = Math.floor(this.height / 6) + 12; this.title = a.tr('options.title');
    const apply = () => this.game.applyOptions();
    const fovText = (v: number) => { const f = Math.round(30 + v * 80); return a.tr('options.fov') + ': ' + (f === 70 ? a.tr('options.fov.min') : f === 110 ? a.tr('options.fov.max') : f); };
    this.add(new Slider(cx - 155, y0, 150, 20, (o.fov - 30) / 80, fovText, (v) => { o.fov = Math.round(30 + v * 80); apply(); }));
    this.add(new Slider(cx + 5, y0, 150, 20, (o.renderDistance - 2) / 30, (v) => a.tr('options.renderDistance') + ': ' + a.tr('options.chunks', Math.round(2 + v * 30)), (v) => { o.renderDistance = Math.round(2 + v * 30); apply(); }));
    const gs = this.add(new Button(cx - 155, y0 + 24, 150, 20, '', () => { o.guiScale = (o.guiScale + 1) % 5; apply(); gs.label = gsText(); }));
    const gsText = () => a.tr('options.guiScale') + ': ' + (o.guiScale === 0 ? a.tr('options.guiScale.auto') : o.guiScale); gs.label = gsText();
    const gammaText = (v: number) => { const p = Math.round(v * 100); return a.tr('options.gamma') + ': ' + (p === 0 ? a.tr('options.gamma.min') : p === 50 ? a.tr('options.gamma.default') : p === 100 ? a.tr('options.gamma.max') : p + '%'); };
    this.add(new Slider(cx + 5, y0 + 24, 150, 20, o.gamma, gammaText, (v) => { o.gamma = Math.round(v * 100) / 100; apply(); }));
    const vb = this.add(new Button(cx - 155, y0 + 48, 150, 20, '', () => { o.viewBobbing = !o.viewBobbing; apply(); vb.label = vbText(); }));
    const vbText = () => a.tr('options.viewBobbing') + ': ' + a.tr(o.viewBobbing ? 'options.on' : 'options.off'); vb.label = vbText();
    const sensText = (v: number) => { const p = Math.round(v * 200); return a.tr('options.sensitivity') + ': ' + (p === 0 ? a.tr('options.sensitivity.min') : p === 200 ? a.tr('options.sensitivity.max') : p + '%'); };
    this.add(new Slider(cx + 5, y0 + 48, 150, 20, o.sensitivity, sensText, (v) => { o.sensitivity = Math.round(v * 200) / 200; apply(); }));
    this.add(new Button(cx - 100, y0 + 144, 200, 20, a.tr('gui.done'), () => this.onEscape()));
  }
}

// ---------------- creative inventory (CreativeModeInventoryScreen)
interface Tab { id: string; title: string; top: boolean; column: number; icon: string; items: string[]; }
export class CreativeScreen extends Screen {
  pauses = false; private tabs: Tab[]; private tab: Tab; private scroll = 0; private dragScroll = false;
  private static last = '';
  constructor(private game: Game) {
    super();
    this.tabs = (game.assets.tabs ?? []).filter((t) => t.items.length > 0).map((t) => ({ id: t.id, title: t.title, top: t.row === 'top', column: t.column, icon: t.icon, items: t.items.filter((i, k, arr) => arr.indexOf(i) === k) }));
    this.tab = this.tabs.find((t) => t.id === CreativeScreen.last) ?? this.tabs.find((t) => t.id === 'building_blocks') ?? this.tabs[0];
  }
  private get left() { return Math.floor((this.width - 195) / 2); }
  private get top() { return Math.floor((this.height - 136) / 2); }
  init() {}
  private rowsTotal() { return Math.ceil(this.tab.items.length / 9); }
  private tabRect(t: Tab): [number, number] { return [this.left + 27 * t.column, t.top ? this.top - 28 : this.top + 136 - 4]; }
  private slotAt(mx: number, my: number): { kind: 'grid' | 'hotbar'; index: number; x: number; y: number } | null {
    const lx = mx - (this.left + 9), ly = my - (this.top + 18);
    if (lx >= 0 && lx < 162 && ly >= 0 && ly < 90) { const c = Math.floor(lx / 18), r = Math.floor(ly / 18); return { kind: 'grid', index: (r + this.scroll) * 9 + c, x: this.left + 9 + c * 18, y: this.top + 18 + r * 18 }; }
    const hy = my - (this.top + 112);
    if (lx >= 0 && lx < 162 && hy >= 0 && hy < 18) { const c = Math.floor(lx / 18); return { kind: 'hotbar', index: c, x: this.left + 9 + c * 18, y: this.top + 112 }; }
    return null;
  }
  private drawTab(g: Gfx, t: Tab, selected: boolean) {
    const [x, y] = this.tabRect(t), idx = Math.min(Math.max(t.column + 1, 1), 7);
    g.sprite(`container/creative_inventory/tab_${t.top ? 'top' : 'bottom'}_${selected ? 'selected' : 'unselected'}_${idx}`, x, y);
    this.game.icons.draw(g.ctx, t.icon, x + 5, y + 8 + (t.top ? 1 : -1));
  }
  render(g: Gfx, mx: number, my: number) {
    const game = this.game, f = g.a.files, left = this.left, top = this.top;
    game.icons.setScale(g.scale);
    g.gradient(0, 0, this.width, this.height, 0xc0101010, 0xd0101010);
    for (const t of this.tabs) if (t !== this.tab) this.drawTab(g, t, false);
    if (f.creative_items) g.image(f.creative_items, left, top, 195, 136, 0, 0, 195, 136);
    this.drawTab(g, this.tab, true);
    g.text(this.tab.title, left + 8, top + 6, 0x404040, false);
    const items = this.tab.items, maxScroll = Math.max(0, this.rowsTotal() - 5);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 9; c++) { const id = items[(r + this.scroll) * 9 + c]; if (id) game.icons.draw(g.ctx, id, left + 9 + c * 18, top + 18 + r * 18); }
    for (let c = 0; c < 9; c++) { const st = game.hotbar[c]; if (st) { game.icons.draw(g.ctx, st.id, left + 9 + c * 18, top + 112); if (st.count > 1) g.right(String(st.count), left + 9 + c * 18 + 17, top + 121); } }
    g.sprite(maxScroll > 0 ? 'container/creative_inventory/scroller' : 'container/creative_inventory/scroller_disabled', left + 175, top + 18 + (maxScroll > 0 ? Math.floor((95 * this.scroll) / maxScroll) : 0));
    const s = this.slotAt(mx, my);
    if (s) g.fill(s.x, s.y, 16, 16, 0x80ffffff);
    if (game.carried) { game.icons.draw(g.ctx, game.carried.id, mx - 8, my - 8); if (game.carried.count > 1) g.right(String(game.carried.count), mx + 9, my + 1); }
    else {
      let tip: string | null = null;
      if (s) { const id = s.kind === 'grid' ? items[s.index] : game.hotbar[s.index]?.id; if (id) tip = game.itemName(id); }
      else for (const t of this.tabs) { const [x, y] = this.tabRect(t); if (mx >= x && mx < x + 26 && my >= y && my < y + 32) tip = t.title; }
      if (tip) this.tooltip(g, tip, mx, my);
    }
  }
  private tooltip(g: Gfx, text: string, mx: number, my: number) {
    const w = g.a.textWidth(text); let x = mx + 12, y = my - 12;
    if (x + w + 4 > this.width) x = mx - 16 - w; if (y < 6) y = 6;
    g.sprite('tooltip/background', x - 12, y - 12, w + 24, 8 + 24); g.sprite('tooltip/frame', x - 12, y - 12, w + 24, 8 + 24);
    g.text(text, x, y, 0xffffff);
  }
  mouseDown(mx: number, my: number, button: number): boolean {
    const game = this.game;
    for (const t of this.tabs) { const [x, y] = this.tabRect(t); if (mx >= x && mx < x + 26 && my >= y && my < y + 32) { this.tab = t; this.scroll = 0; CreativeScreen.last = t.id; return true; } }
    if (mx >= this.left + 175 && mx < this.left + 187 && my >= this.top + 18 && my < this.top + 130) { this.dragScroll = true; this.mouseMove(mx, my); return true; }
    const s = this.slotAt(mx, my);
    if (s && s.kind === 'grid') {
      const id = this.tab.items[s.index];
      if (game.carried) { if (id && game.carried.id === id && button === 0) game.carried.count = Math.min(game.carried.count + 1, game.assets.items?.[id]?.stack ?? 64); else game.carried = null; }
      else if (id) game.carried = { id, count: button === 1 ? game.assets.items?.[id]?.stack ?? 64 : 1 };
      return true;
    }
    if (s && s.kind === 'hotbar') { const old: ItemStack | null = game.hotbar[s.index]; game.hotbar[s.index] = game.carried; game.carried = old; return true; }
    if (mx < this.left || my < this.top || mx >= this.left + 195 || my >= this.top + 136) { game.carried = null; return true; }
    return false;
  }
  mouseUp() { this.dragScroll = false; }
  mouseMove(_mx: number, my: number) {
    if (!this.dragScroll) return;
    const max = Math.max(0, this.rowsTotal() - 5), f = Math.min(1, Math.max(0, (my - (this.top + 18) - 7.5) / 97)); this.scroll = Math.round(f * max);
  }
  wheel(dy: number) { const max = Math.max(0, this.rowsTotal() - 5); this.scroll = Math.min(max, Math.max(0, this.scroll + Math.sign(dy))); }
  keyDown(e: KeyboardEvent): boolean {
    if (e.code === 'KeyE' || e.key === 'Escape') { this.ui.close(); return true; }
    if (e.code.startsWith('Digit') && +e.code[5] >= 1 && +e.code[5] <= 9) {
      const s = this.slotAt(this.ui.mx, this.ui.my); if (s && s.kind === 'grid') { const id = this.tab.items[s.index]; if (id) this.game.hotbar[+e.code[5] - 1] = { id, count: 1 }; }
      return true;
    }
    return true;
  }
  onClose() { this.game.carried = null; }
}

/** InBedChatScreen: nothing but the button to get up again (and Escape does the same) */
export class InBedScreen extends Screen {
  pauses = false;
  constructor(private game: Game) { super(); }
  init() {
    const a = this.game.uiAssets;
    this.add(new Button(this.width / 2 - 100, this.height - 40, 200, 20, a.tr('multiplayer.stopSleeping'), () => this.game.sleep.stop(false)));
  }
  renderBackground() { /* the world stays visible behind the closing eyes */ }
  onEscape() { this.game.sleep.stop(false); }
}

/** DeathScreen: the world keeps running behind a red veil until the player respawns */
export class DeathScreen extends Screen {
  pauses = false; private age = 0; private buttons: Button[] = [];
  constructor(private game: Game) { super(); }
  init() {
    const a = this.game.uiAssets, cx = this.width / 2, y = Math.floor(this.height / 4);
    this.buttons = [
      this.add(new Button(cx - 100, y + 72, 200, 20, a.tr('deathScreen.respawn'), () => { this.game.survival.respawn(); this.ui.close(); })),
      this.add(new Button(cx - 100, y + 96, 200, 20, a.tr('deathScreen.titleScreen'), () => { this.game.survival.respawn(); void this.game.quitToTitle(); })),
    ];
    for (const b of this.buttons) b.active = this.age >= 20;
  }
  tick() { this.age++; if (this.age === 20) for (const b of this.buttons) b.active = true; }
  renderBackground(g: Gfx) { g.gradient(0, 0, this.width, this.height, 0x60500000, 0xa0803030); }
  renderContent(g: Gfx) {
    const a = this.game.uiAssets, c = g.ctx, cx = this.width / 2;
    c.save(); c.scale(2, 2); g.centered(a.tr('deathScreen.title'), cx / 2, 30, 0xffffff); c.restore();
    if (this.game.survival.deathMessage) g.centered(this.game.survival.deathMessage, cx, 85, 0xffffff);
    g.centered(a.tr('deathScreen.score.value', '0').replace(/§./g, ''), cx, 100, 0xffffff);
  }
  onEscape() { /* death has to be acknowledged */ }
  keyDown(): boolean { return true; }
}
