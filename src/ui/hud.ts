// In-game HUD: hotbar with item icons, selected item name, debug overlay.
import { trackedWaypoints, waypointSprite } from '../game/waypoints';
import { formatScore, teamName } from '../game/cmd/text';
import type { Score } from '../game/scoreboard';
import type { Gfx } from './gfx';
import type { Game, ItemStack } from '../engine/game';
import { LegacyRandom } from '../gen/random';
import { EFFECTS } from '../game/effects';
import { chargeLook } from '../engine/hand';
import { TabList } from './tablist';

const FACING = ['south (Towards positive Z)', 'west (Towards negative X)', 'north (Towards negative Z)', 'east (Towards positive X)'];
/** Rarity.color: the colour of an item's name */
const RARITY: Record<string, number> = { common: 0xffffff, uncommon: 0xffff55, rare: 0x55ffff, epic: 0xff55ff };
export class Hud {
  private crossScale = 0; private crossShown = false;
  /** PlayerTabOverlay */
  private tabList_: TabList | null = null;
  private get tabList(): TabList { return (this.tabList_ ??= new TabList(this.game)); }
  /** the crosshair is shown in first person, with the interface visible and no screen over the view */
  showCrosshair(show: boolean) {
    if (show === this.crossShown) return;
    this.crossShown = show;
    const el = document.getElementById('cross'); if (el) el.style.display = show ? 'block' : 'none';
  }
  // Hud: the health the hearts flash from, the tick until which they blink, and when the display last caught up
  private lastHealth = 20; private displayHealth = 20; private healthBlinkTime = 0; private lastHealthTime = 0; private lastBubblePop = 0;
  private random = new LegacyRandom(0n);
  constructor(private game: Game) {}
  /** GuiGraphics.renderItem + renderItemDecorations: the icon (squashed while it pops), the durability bar and the count */
  stack(g: Gfx, st: ItemStack, x: number, y: number, pop = 0, variant = -1) {
    const game = this.game, c = g.ctx;
    // a loaded crossbow shows what it holds, wherever it is
    if (variant === -1) variant = chargeLook(st);
    if (pop > 0) { const sq = 1 + pop / 5; c.save(); c.translate(x + 8, y + 12); c.scale(1 / sq, (sq + 1) / 2); c.translate(-(x + 8), -(y + 12)); }
    // a bundle with a stack selected shows itself open, that stack between its back and its front (bundle/has_selected_item)
    const bundles = game.survival.bundles, isBundle = bundles.is(st.id), sel = isBundle && st.bundleSel !== undefined ? st.bundle?.[st.bundleSel] : undefined;
    if (sel) {
      game.icons.draw(c, st.id, x, y, 16, -6, st);
      const sv = chargeLook(sel); game.icons.draw(c, sel.id, x, y, 16, sv, sel); if (game.survival.ench.glint(sel)) game.icons.drawGlint(c, sel.id, x, y, 16, sv, sel);
      game.icons.draw(c, st.id, x, y, 16, -7, st);
    } else game.icons.draw(c, st.id, x, y, 16, variant, st);
    if (game.survival.ench.glint(st)) game.icons.drawGlint(c, st.id, x, y, 16, variant, st);
    if (pop > 0) c.restore();
    // BundleItem.isBarVisible, getBarWidth and getBarColor: how full it is, red once it is
    const bb = isBundle ? bundles.bar(st) : null;
    if (bb) { g.fill(x + 2, y + 13, 13, 2, 0xff000000); g.fill(x + 2, y + 13, bb.width, 1, 0xff000000 | bb.color); }
    const max = game.itemData.get(st.id, 'max_damage') ?? 0;
    if (st.damage && max > 0) {
      // ItemStack.getBarWidth and getBarColor: green to red by the share of durability left
      const w = Math.min(13, Math.max(0, Math.round(13 - (st.damage * 13) / max))), hue = Math.max(0, (max - st.damage) / max) / 3;
      g.fill(x + 2, y + 13, 13, 2, 0xff000000); g.fill(x + 2, y + 13, w, 1, 0xff000000 | hsv(hue, 1, 1));
    }
    if (st.count !== 1) g.right(String(st.count), x + 17, y + 9);
    // GuiGraphics.itemCooldown: a pale veil that sinks as the cooldown runs out (a shield an axe knocked down)
    const cd = game.survival.cooldownPercent(st.id, game.partialTick);
    if (cd > 0) { const top = y + Math.floor(16 * (1 - cd)); g.fill(x, top, 16, Math.ceil(16 * cd), 0x7fffffff); }
  }
  /**
   * Gui.renderEffects: the icons of the effects on the player in the top right, the good ones in the first row and the bad ones
   * in the second, longest first; the icon fades in and out in the last ten seconds.
   */
  private effectIcons(g: Gfx) {
    const sv = this.game.survival, list = [...sv.effects.list.values()].filter((e) => e.icon !== false);
    if (!list.length) return;
    list.sort((a, b) => (+!!a.ambient - +!!b.ambient) || ((b.dur === -1 ? 1e9 : b.dur) - (a.dur === -1 ? 1e9 : a.dur)) || ((EFFECTS[b.id]?.color ?? 0) - (EFFECTS[a.id]?.color ?? 0)));
    let good = 0, bad = 0;
    for (const e of list) {
      let x = g.width - 25, y = 1;
      if ((EFFECTS[e.id]?.cat ?? 0) >= 1) { good++; x -= 25 * good; } else { bad++; x -= 25 * bad; y += 26; }
      let alpha = 1;
      if (e.ambient) g.sprite('hud/effect_background_ambient', x, y);
      else {
        g.sprite('hud/effect_background', x, y);
        if (e.dur !== -1 && e.dur <= 200) {
          const m = e.dur, n = 10 - Math.trunc(m / 20);
          alpha = Math.min(Math.max(Math.min(Math.max(m / 10 / 5 * 0.5, 0), 0.5) + Math.cos((m * Math.PI) / 5) * Math.min(Math.max((n / 10) * 0.25, 0), 0.25), 0), 1);
        }
      }
      const c = g.ctx; c.save(); c.globalAlpha = alpha; g.sprite('mob_effect/' + e.id, x + 3, y + 3, 18, 18); c.restore();
    }
  }
  /** Hud.extractPlayerHealth with its armour, food and air rows */
  private bars(g: Gfx) {
    const game = this.game, sv = game.survival, tick = game.gameTime, w = g.width, h = g.height;
    const xLeft = Math.floor(w / 2) - 91, xRight = Math.floor(w / 2) + 91, yBase = h - 39, now = performance.now();
    const health = Math.ceil(sv.health), blink = this.healthBlinkTime > tick && Math.floor((this.healthBlinkTime - tick) / 3) % 2 === 1;
    if (health < this.lastHealth && sv.hurtCooldown > 0) { this.lastHealthTime = now; this.healthBlinkTime = tick + 20; }
    else if (health > this.lastHealth && sv.hurtCooldown > 0) { this.lastHealthTime = now; this.healthBlinkTime = tick + 10; }
    if (now - this.lastHealthTime > 1000) { this.displayHealth = health; this.lastHealthTime = now; }
    this.lastHealth = health;
    const old = this.displayHealth, r = this.random; r.setSeed(BigInt(tick * 312871));
    // Gui.renderPlayerHealth: more hearts than ten go on rows above, closer together the more rows there are
    const maxHealth = sv.maxHealth, absorption = Math.ceil(sv.absorption), most = Math.max(maxHealth, Math.max(old, health));
    const rows = Math.ceil((most + absorption) / 2 / 10), rowHeight = Math.max(10 - (rows - 2), 3);
    const regen = sv.effects.has('regeneration') ? tick % Math.ceil(most + 5) : -1;
    // extractArmor: ten shirts above the hearts, two armour points each
    const armor = sv.armorValue, yArmor = yBase - (rows - 1) * rowHeight - 10;
    if (armor > 0) for (let i = 0; i < 10; i++) g.sprite(i * 2 + 1 < armor ? 'hud/armor_full' : i * 2 + 1 === armor ? 'hud/armor_half' : 'hud/armor_empty', xLeft + i * 8, yArmor);
    // Gui.renderHearts with HeartType.forPlayer: poisoned, withered, frozen (Player.isFullyFrozen) or plain, and the yellow
    // hearts of absorption; a hardcore world has hearts of its own (HeartType.getSprite)
    const type = sv.effects.has('poison') ? 'poisoned_' : sv.effects.has('wither') ? 'withered_' : sv.ticksFrozen >= 140 ? 'frozen_' : '';
    const hardcore = game.save_?.hardcore ? 'hardcore_' : '';
    const hearts = Math.ceil(maxHealth / 2), extra = Math.ceil(absorption / 2), cap = hearts * 2;
    const heart = (kind: string, x: number, y: number, blinking: boolean, half: boolean) => g.sprite(`hud/heart/${kind}${hardcore}${half ? 'half' : 'full'}${blinking ? '_blinking' : ''}`, x, y);
    for (let l = hearts + extra - 1; l >= 0; l--) {
      const xo = xLeft + (l % 10) * 8; let yo = yBase - Math.trunc(l / 10) * rowHeight;
      if (health + absorption <= 4) yo += r.nextIntB(2);
      if (l < hearts && l === regen) yo -= 2;
      g.sprite(`hud/heart/container${hardcore ? '_hardcore' : ''}${blink ? '_blinking' : ''}`, xo, yo);
      const q = l * 2;
      if (l >= hearts) { const rr = q - cap; if (rr < absorption) heart(type === 'withered_' ? type : 'absorbing_', xo, yo, false, rr + 1 === absorption); }
      if (blink && q < old) heart(type, xo, yo, true, q + 1 === old);
      if (q < health) heart(type, xo, yo, false, q + 1 === health);
    }
    // the hearts of a ridden animal take the place of the food bar (extractVehicleHealth draws them)
    const vehicleHearts = this.vehicleHearts();
    if (vehicleHearts === 0) for (let i = 0; i < 10; i++) {
      let yo = yBase; const xo = xRight - i * 8 - 9;
      if (sv.saturation <= 0 && tick % (sv.food * 3 + 1) === 0) yo += r.nextIntB(3) - 1;
      g.sprite('hud/food_empty', xo, yo);
      if (i * 2 + 1 < sv.food) g.sprite('hud/food_full', xo, yo); else if (i * 2 + 1 === sv.food) g.sprite('hud/food_half', xo, yo);
    }
    // air: bubbles pop one by one, empty ones wobble when the last is gone; above the rows of a mount's hearts
    const air = Math.min(Math.max(sv.air, 0), 300), under = game.player.eyeInWater;
    if (under || air < 300) {
      const yAir = yBase - 10 - (vehicleHearts > 0 ? (Math.ceil(vehicleHearts / 10) - 1) * 10 : 0), bubble = (off: number) => Math.ceil(((air + off) * 10) / 300);
      const full = bubble(-2), popping = bubble(0), empty = 10 - bubble(air !== 0 && under ? 1 : 0);
      if (!under) this.lastBubblePop = 0;
      for (let b = 1; b <= 10; b++) {
        const x = xRight - (b - 1) * 8 - 9;
        if (b <= full) g.sprite('hud/air', x, yAir);
        else if (full !== popping && b === popping && under) {
          g.sprite('hud/air_bursting', x, yAir);
          // Player.playSound: at the player's feet, among the player's sounds
          if (this.lastBubblePop !== b) { const p = game.player; game.sounds.play('ui.hud.bubble_pop', 0.5 + 0.1 * Math.max(0, empty - 3 + 1), 1 + 0.1 * Math.max(0, empty - 5 + 1), [p.x, p.y, p.z], 'player'); this.lastBubblePop = b; }
        } else if (b > 10 - empty) g.sprite('hud/air_empty', x, yAir + (empty === 10 && tick % 2 === 0 ? r.nextIntB(2) : 0));
      }
    }
  }
  /** Hud.getVehicleMaxHearts: a heart for every two points of the mount's health, thirty at most */
  private vehicleHearts(): number { const h = this.game.mounts.steed; return h ? Math.min(Math.trunc(Math.trunc(h.maxHealth + 0.5) / 2), 30) : 0; }
  /** Hud.extractVehicleHealth: the mount's hearts, in rows of ten going up from the right end of the food row */
  private vehicleHealth(g: Gfx) {
    const h = this.game.mounts.steed; let hearts = this.vehicleHearts(); if (!h || hearts === 0) return;
    const health = Math.ceil(h.health), xRight = Math.floor(g.width / 2) + 91;
    for (let base = 0, yo = g.height - 39; hearts > 0; base += 20, yo -= 10) {
      const row = Math.min(hearts, 10); hearts -= row;
      for (let i = 0; i < row; i++) {
        const xo = xRight - i * 8 - 9;
        g.sprite('hud/heart/vehicle_container', xo, yo, 9, 9);
        if (i * 2 + 1 + base < health) g.sprite('hud/heart/vehicle_full', xo, yo, 9, 9);
        if (i * 2 + 1 + base === health) g.sprite('hud/heart/vehicle_half', xo, yo, 9, 9);
      }
    }
  }
  /** LocalPlayer.experienceDisplayStartTick: when the experience last changed (its bar then shows over the locator bar for five seconds) */
  private xpSeen = -1; private xpShownAt = -1e9;
  /** the world the player's experience was last seen in: a new player's first change does not count (setExperienceDisplayStartTickToTickCount) */
  private xpWorld: unknown = null; private xpFirst = true;
  /**
   * the contextual bar (Hud.nextContextualInfoState): with waypoints to show, the locator bar, unless a jump is being charged
   * or the experience has just changed; else the jump bar of a mount the player steers (JumpableVehicleBar, filled by how far
   * the jump is charged), else the experience bar where there is experience; the level over any of them
   */
  private contextual(g: Gfx, partial: number) {
    const game = this.game, sv = game.survival, w = g.width, h = g.height, xLeft = Math.floor((w - 182) / 2), hasXp = !sv.invulnerable;
    const jumper = game.mounts.jumpable(), now = performance.now();
    if (this.xpWorld !== game.world) { this.xpWorld = game.world; this.xpFirst = true; this.xpSeen = 0; this.xpShownAt = -1e9; }
    if (sv.xpProgress !== this.xpSeen) { this.xpSeen = sv.xpProgress; if (this.xpFirst) this.xpFirst = false; else this.xpShownAt = now; }
    const wps = game.mode === 'play' ? trackedWaypoints(game, partial, game.camView) : [];
    const jumpFirst = !!jumper && (game.mounts.jumpScale > 0 || jumper.jumpCooldown > 0), xpFirst = this.xpShownAt + 5000 > now;
    const state = wps.length ? (jumper && jumpFirst ? 'jump' : hasXp && xpFirst ? 'xp' : 'locator') : jumper ? 'jump' : hasXp ? 'xp' : 'empty';
    if (state === 'locator') {
      // LocatorBar: the dots within sixty degrees of the view, tinted, their sprite by distance; an arrow over or under
      // one that is above or below the view
      g.sprite('hud/locator_bar_background', xLeft, h - 29, 182, 5);
      if (hasXp && sv.xpLevel > 0) this.xpLevel(g);
      const top = h - 29, mid = Math.ceil((w - 9) / 2);
      for (const wp of wps) {
        if (wp.angle <= -60 || wp.angle > 60) continue;
        const dot = Math.floor((wp.angle * 173) / 2 / 60), sprite = waypointSprite(game.uiAssets.waypointStyles[wp.style], wp.dist);
        const sp = g.a.sprites[sprite]; if (sp) g.tinted(g.a.atlas, mid + dot, top - 2, 9, 9, sp.x, sp.y, sp.w, sp.h, wp.color);
        if (wp.pitch !== 0) g.sprite(wp.pitch < 0 ? 'hud/locator_bar_arrow_down' : 'hud/locator_bar_arrow_up', mid + dot + 1, top + (wp.pitch < 0 ? 6 : -6), 7, 5);
      }
      return;
    }
    if (state === 'jump' && jumper) {
      g.sprite('hud/jump_bar_background', xLeft, h - 29, 182, 5);
      // (JumpableVehicleBar: a camel cooling down from its dash shows the cooldown bar)
      if (jumper.jumpCooldown > 0) g.sprite('hud/jump_bar_cooldown', xLeft, h - 29, 182, 5);
      else {
        const scale = game.mounts.jumpScale, prog = Math.floor(scale * 181) + (scale > 0 ? 1 : 0), sp = g.a.sprites['hud/jump_bar_progress'];
        if (prog > 0 && sp) g.image(g.a.atlas, xLeft, h - 29, prog, 5, sp.x, sp.y, (prog * sp.w) / sp.gw, sp.h);
      }
    } else if (state === 'xp') {
      g.sprite('hud/experience_bar_background', xLeft, h - 29);
      const prog = Math.trunc(sv.xpProgress * 183);
      if (prog > 0) { const sp = g.a.sprites['hud/experience_bar_progress']; if (sp) g.image(g.a.atlas, xLeft, h - 29, prog, 5, sp.x, sp.y, (prog * sp.w) / sp.gw, sp.h); }
    }
    if (hasXp && sv.xpLevel > 0) this.xpLevel(g);
  }
  /** ContextualBar.extractExperienceLevel: the level in green with a black outline */
  private xpLevel(g: Gfx) {
    const sv = this.game.survival, str = String(sv.xpLevel), x = (g.width - g.a.textWidth(str)) / 2, y = g.height - 24 - 9 - 2;
    g.text(str, x + 1, y, 0, false); g.text(str, x - 1, y, 0, false); g.text(str, x, y + 1, 0, false); g.text(str, x, y - 1, 0, false); g.text(str, x, y, 0x80ff20, false);
  }
  // the attack indicator under the crosshair: two elements with the crosshair's blend mode, the bar and what fills it
  private indicator: HTMLCanvasElement[] = []; private indicatorState = -2; private indicatorScale = 0;
  /**
   * Hud.extractCrosshair, the attack indicator: a small sword that fills while the swing recharges, with a plus under it when
   * a fully charged blow would land on what the crosshair is on. `state`: -1 nothing, 0..16 the filled width, 100 the full sign.
   */
  private attackIndicator(g: Gfx) {
    const game = this.game, sv = game.survival, a = g.a;
    let state = -1;
    if (this.crossShown && game.options.attackIndicator === 1 && !sv.spectator) {
      const scale = sv.attackStrengthScale(0);
      if (game.mobHit && game.mobHit.alive && scale >= 1 && sv.attackDelay() > 5) state = 100;
      else if (scale < 1) state = Math.trunc(scale * 17);
    }
    if (!this.indicator.length) {
      for (let i = 0; i < 2; i++) {
        const el = document.createElement('canvas'); el.width = 16; el.height = 16;
        el.style.cssText = 'position:fixed;left:50%;top:50%;pointer-events:none;mix-blend-mode:exclusion;image-rendering:pixelated;display:none';
        (document.getElementById('cross')?.parentElement ?? document.body).appendChild(el); this.indicator.push(el);
      }
    }
    const [base, fill] = this.indicator;
    if (this.indicatorScale !== g.scale) {
      // 16 GUI pixels wide, eight left of the centre and nine below it
      this.indicatorScale = g.scale; const k = g.scale / g.a_dpr();
      for (const el of this.indicator) { el.style.width = el.style.height = 16 * k + 'px'; el.style.marginLeft = -8 * k + 'px'; el.style.marginTop = 9 * k + 'px'; }
    }
    if (state === this.indicatorState) return;
    this.indicatorState = state;
    base.style.display = state < 0 ? 'none' : 'block'; fill.style.display = state > 0 && state < 100 ? 'block' : 'none';
    if (state < 0) return;
    const blit = (el: HTMLCanvasElement, name: string, w: number, h: number, part = w) => {
      const c = el.getContext('2d')!, r = a.sprites[name]; c.clearRect(0, 0, 16, 16); c.imageSmoothingEnabled = false;
      if (r && part > 0) c.drawImage(a.atlas, r.x, r.y, (r.w * part) / w, r.h, 0, 0, part, h);
    };
    if (state === 100) blit(base, 'hud/crosshair_attack_indicator_full', 16, 16);
    else { blit(base, 'hud/crosshair_attack_indicator_background', 16, 4); blit(fill, 'hud/crosshair_attack_indicator_progress', 16, 4, Math.min(state, 16)); }
  }
  /** the crosshair is a separate element so it can invert the colours behind it, like the game's blend mode */
  private crosshair(g: Gfx) {
    this.attackIndicator(g);
    if (this.crossScale === g.scale) return; this.crossScale = g.scale;
    const el = document.getElementById('cross'), r = g.a.sprites['hud/crosshair']; if (!el || !r) return;
    const c = document.createElement('canvas'); c.width = r.w; c.height = r.h; c.getContext('2d')!.drawImage(g.a.atlas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    const css = (r.w * g.scale) / g.a_dpr();
    el.style.backgroundImage = `url(${c.toDataURL()})`; el.style.width = el.style.height = css + 'px'; el.style.margin = `${-css / 2}px 0 0 ${-css / 2}px`;
  }
  /** Hud.extractRenderState. The key that toggles the interface hides everything but the closing eyes of a sleeper. */
  /** LerpingBossEvent: each bar slides to a new value over a tenth of a second */
  private bossLerp = new Map<string, { from: number; to: number; set: number }>();
  /**
   * BossHealthOverlay: the bars at the top of the screen (the dragon's pink, a wither's purple), each with its name above it,
   * one under another down to a third of the screen
   */
  private bossBar(g: Gfx) {
    const bars = this.game.bossBars(), now = performance.now();
    for (const k of [...this.bossLerp.keys()]) if (!bars.some((b) => b.id === k)) this.bossLerp.delete(k);
    // (the bars in the order they came: ClientboundBossEventPacket ADD into a LinkedHashMap)
    for (const bar of bars) if (!this.bossLerp.has(bar.id)) this.bossLerp.set(bar.id, { from: bar.progress, to: bar.progress, set: now });
    const order = [...this.bossLerp.keys()]; bars.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    let y = 12;
    for (const bar of bars) {
      let l = this.bossLerp.get(bar.id); if (!l) this.bossLerp.set(bar.id, (l = { from: bar.progress, to: bar.progress, set: now }));
      const cur = () => l!.from + (l!.to - l!.from) * Math.min(Math.max((now - l!.set) / 100, 0), 1);
      if (bar.progress !== l.to) { l.from = cur(); l.to = bar.progress; l.set = now; }
      const p = Math.fround(cur()), x = Math.floor(g.width / 2) - 91;
      g.sprite(`boss_bar/${bar.color}_background`, x, y, 182, 5);
      if (bar.overlay) g.sprite(`boss_bar/${bar.overlay}_background`, x, y, 182, 5);
      // Mth.lerpDiscrete
      const width = Math.floor(p * (182 - 1)) + (p > 0 ? 1 : 0);
      for (const name of [`boss_bar/${bar.color}_progress`, ...(bar.overlay ? [`boss_bar/${bar.overlay}_progress`] : [])]) {
        const sp = g.a.sprites[name];
        if (sp && width > 0) g.image(g.a.atlas, x, y, width, 5, sp.x, sp.y, (width * sp.w) / 182, sp.h);
      }
      // (the name as formatted text: a custom bar's keeps its colours)
      g.formatted(bar.name, Math.floor(g.width / 2) - Math.floor(g.formattedWidth(bar.name) / 2), y - 9, 0xffffff);
      y += 10 + 9; if (y >= g.height / 3) break;
    }
  }
  /** Hud.vignetteBrightness: eases (a hundredth a tick) towards how dark it is where the camera is */
  private vignetteBrightness = 1; private vignetteMask: HTMLCanvasElement | null = null;
  /**
   * the vignette's strength at each texel of a small copy, and that copy coloured for the world border's warning: a layer of
   * its own between the view and the interface that multiplies what is under it, a channel at a time (the interface's own
   * canvas cannot: it is laid over the view, not drawn on it)
   */
  private vignetteT: Float32Array | null = null; warnLayer: HTMLCanvasElement | null = null;
  /** a new frame: the warning layer shows only if this frame draws it */
  frameStart() { if (this.warnLayer && this.warnLayer.style.display !== 'none') this.warnLayer.style.display = 'none'; }
  /** Hud.scopeScale: the spyglass's circle opens up as it comes to the eye */
  private scopeScale = 0.5; private lastFrame = 0;
  /** Hud.updateVignetteBrightness, once a tick */
  /** Hud.autosaveIndicatorValue: eases towards 1 while the world is being saved, and back to nothing */
  private autosaveValue = 0; private lastAutosaveValue = 0;
  tickAutosaveIndicator() {
    this.lastAutosaveValue = this.autosaveValue;
    this.autosaveValue += ((this.game.autosaving ? 1 : 0) - this.autosaveValue) * Math.fround(0.2);
  }
  /**
   * Hud.extractSavingIndicator: "Saving world" in the bottom right corner as it fades in and out, over a backdrop when the
   * text background is not for the chat only (GuiGraphicsExtractor.textWithBackdrop)
   */
  savingIndicator(g: Gfx, partial: number) {
    const o = this.game.options;
    if (!o.showAutosaveIndicator || !(this.autosaveValue > 0 || this.lastAutosaveValue > 0)) return;
    const alpha = Math.floor(255 * Math.min(Math.max(this.lastAutosaveValue + (this.autosaveValue - this.lastAutosaveValue) * partial, 0), 1));
    if (alpha <= 0) return;
    const text = this.game.uiAssets.tr('menu.savingLevel'), w = g.a.textWidth(text), x = g.width - w - 5, y = g.height - 9 - 5;
    if (!o.backgroundForChatOnly) { const bg = Math.floor(o.textBackgroundOpacity * 255); if (bg > 0) g.fill(x - 2, y - 2, w + 4, 13, ((Math.floor((bg * alpha) / 255) << 24) >>> 0)); }
    g.text(text, x, y, 0xffffff, true, alpha / 255);
  }
  tickVignette() {
    const game = this.game, p = game.player; if (!p || !game.world) return;
    const l = game.world.getLight(Math.floor(p.x), Math.floor(p.y + p.eyeHeight), Math.floor(p.z));
    // Level.getMaxLocalRawBrightness, then Lightmap.getBrightness for the dimension's ambient light
    const raw = l < 0 ? 15 : Math.max((l >> 4) - game.skyDarken(), l & 15), v = raw / 15, curved = v / (4 - 3 * v), amb = game.dimType()?.ambient_light ?? 0;
    const level = amb + (1 - amb) * curved, target = Math.min(Math.max(1 - level, 0), 1);
    this.vignetteBrightness += (target - this.vignetteBrightness) * 0.01;
  }
  /** a picture stretched over the whole screen at an opacity (Hud.extractTextureOverlay) */
  private textureOverlay(g: Gfx, name: string, alpha: number, smooth = false) {
    const im = g.a.files[name]; if (!im) return;
    const c = g.ctx; c.save(); c.globalAlpha = alpha; c.imageSmoothingEnabled = smooth; c.drawImage(im, 0, 0, g.width, g.height); c.restore();
  }
  /**
   * Hud.extractCameraOverlays: the vignette, then in the first person view the spyglass's circle or what is worn on the head
   * (a carved pumpkin), then the frost of powder snow
   */
  private cameraOverlays(g: Gfx) {
    const game = this.game, sv = game.survival, c = g.ctx, w = g.width, h = g.height;
    const now = performance.now(), dt = this.lastFrame ? Math.min((now - this.lastFrame) / 50, 20) : 0; this.lastFrame = now;
    if (game.options.vignette) {
      // RenderPipelines.VIGNETTE (what is under it times one less the vignette's colour): black at the vignette's opacity
      const vim = g.a.files.vignette;
      if (vim && vim.width && !this.vignetteMask) {
        const cv = document.createElement('canvas'); cv.width = vim.width; cv.height = vim.height;
        const x = cv.getContext('2d')!; x.drawImage(vim, 0, 0);
        const d = x.getImageData(0, 0, cv.width, cv.height), px = d.data;
        for (let i = 0; i < px.length; i += 4) { const a = px[i] * (px[i + 3] / 255); px[i] = px[i + 1] = px[i + 2] = 0; px[i + 3] = a; }
        x.putImageData(d, 0, 0); this.vignetteMask = cv;
      }
      const b = Math.min(Math.max(this.vignetteBrightness, 0), 1);
      // Hud.extractVignette: within the world border's warning distance (or the blocks a moving border covers in its warning
      // time) the vignette turns red, the more the nearer
      const wb = game.border, p = game.player;
      let warn = 0;
      if (p) {
        const dist = Math.fround(wb.distance(p.x, p.z)), moving = Math.min(wb.getLerpSpeed() * wb.warningTime, Math.abs(wb.getLerpTarget() - wb.getSize())), at = Math.max(wb.warningBlocks, moving);
        if (dist < at) warn = Math.fround(1 - Math.fround(dist / at));
      }
      if (warn > 0 && vim && vim.width) {
        warn = Math.min(Math.max(warn, 0), 1);
        const red = b * (1 - warn), gb = b + (1 - b) * warn, N = 64;
        if (!this.vignetteT) {
          const cv = document.createElement('canvas'); cv.width = N; cv.height = N;
          const x = cv.getContext('2d')!; x.imageSmoothingEnabled = true; x.drawImage(vim, 0, 0, N, N);
          const px = x.getImageData(0, 0, N, N).data, t = new Float32Array(N * N);
          for (let i = 0; i < t.length; i++) t[i] = (px[i * 4] / 255) * (px[i * 4 + 3] / 255);
          this.vignetteT = t;
        }
        // (RenderPipelines.VIGNETTE: what is under it times one less the texture times the colour, a channel at a time)
        let cv = this.warnLayer;
        if (!cv) {
          cv = this.warnLayer = document.createElement('canvas'); cv.width = N; cv.height = N; cv.id = 'vignette';
          cv.style.mixBlendMode = 'multiply'; cv.style.pointerEvents = 'none';
          const ui = g.ctx.canvas as HTMLCanvasElement; ui.parentNode?.insertBefore(cv, ui);
        }
        const x = cv.getContext('2d')!, d = x.createImageData(N, N), t = this.vignetteT;
        for (let i = 0; i < t.length; i++) { d.data[i * 4] = 255 * (1 - t[i] * red); d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255 * (1 - t[i] * gb); d.data[i * 4 + 3] = 255; }
        x.putImageData(d, 0, 0); cv.style.display = 'block';
      } else if (this.vignetteMask && b > 0) { c.save(); c.globalAlpha = b; c.imageSmoothingEnabled = true; c.drawImage(this.vignetteMask, 0, 0, w, h); c.restore(); }
    }
    this.scopeScale += (1.125 - this.scopeScale) * Math.min(0.5 * dt, 1);
    if (game.options.cameraType === 0) {
      if (sv.scoping) {
        // Hud.extractSpyglassOverlay: the circle as large as the shorter side (and a little more), black around it
        const side = Math.min(w, h), ratio = Math.min(w / side, h / side) * this.scopeScale, sw = Math.floor(side * ratio), sh = sw;
        const left = Math.trunc((w - sw) / 2), top = Math.trunc((h - sh) / 2), im = g.a.files.spyglass_scope;
        if (im) { c.save(); c.imageSmoothingEnabled = false; c.drawImage(im, left, top, sw, sh); c.restore(); }
        g.fill(0, top + sh, w, h - top - sh, 0xff000000); g.fill(0, 0, w, top, 0xff000000);
        g.fill(0, top, left, sh, 0xff000000); g.fill(left + sw, top, w - left - sw, sh, 0xff000000);
      } else {
        this.scopeScale = 0.5;
        // the camera_overlay of what is worn (a carved pumpkin's blur)
        for (const slot of [36, 37, 38, 39]) {
          const it = sv.inv.items[slot]; if (!it) continue;
          const eq = game.itemData.get(it.id, 'equippable'), want = ({ 36: 'feet', 37: 'legs', 38: 'chest', 39: 'head' } as Record<number, string>)[slot];
          if (eq?.camera_overlay && eq.slot === want) { const name = String(eq.camera_overlay).replace(/^minecraft:/, '').split('/').pop()!; this.textureOverlay(g, name, 1, name === 'pumpkinblur'); }
        }
      }
    }
    if (sv.ticksFrozen > 0) this.textureOverlay(g, 'powder_snow_outline', sv.percentFrozen);
  }
  render(g: Gfx, _partial: number) {
    this.renderGame(g, _partial);
    // (the mods' overlays, over all of it, unless the HUD is hidden)
    if (!this.game.options.hideGui) this.game.mods.drawHud(g);
  }
  private renderGame(g: Gfx, _partial: number) {
    const game = this.game, w = g.width, h = g.height, sv = game.survival, hidden = game.options.hideGui, cx = Math.floor(w / 2);
    this.cameraOverlays(g);
    // Hud.extractPortalOverlay: the portal's own picture over the view while its swirl lasts, faint at first
    const pe = game.portals.oEffect + (game.portals.effect - game.portals.oEffect) * _partial;
    if (pe > 0) {
      let al = Math.fround(pe); if (al < 1) { al = Math.fround(al * al); al = Math.fround(al * al); al = Math.fround(al * 0.8 + 0.2); }
      const img = game.renderer.atlas.spriteImage('block/nether_portal');
      if (img) { const c = g.ctx; c.save(); c.globalAlpha = al; c.imageSmoothingEnabled = false; g.image(img, 0, 0, w, h, 0, 0, img.width, img.height); c.restore(); }
    } else if (sv.effects.has('nausea') && game.options.screenEffectScale < 1) {
      // extractConfusionOverlay: with the distortion turned down, nausea shows as a green glow, larger the weaker it is
      const strength = 1 - game.options.screenEffectScale, im = g.a.files['nausea'];
      if (im) {
        const c = g.ctx, size = 2 + (1 - 2) * strength, col = (Math.round(0.2 * strength * 255) << 16) | (Math.round(0.4 * strength * 255) << 8) | Math.round(0.2 * strength * 255);
        c.save(); c.translate(w / 2, h / 2); c.scale(size, size); c.translate(-w / 2, -h / 2); c.globalCompositeOperation = 'lighter';
        g.tinted(im, 0, 0, w, h, 0, 0, im.width, im.height, col);
        c.restore();
      }
    }
    game.icons.setScale(g.scale); this.crosshair(g);
    if (!hidden) {
      const inv = sv.inv;
      // extractItemHotbar, or a spectator's menu
      if (sv.spectator) game.spectatorGui.renderHotbar(g);
      else {
        const off = game.hotbar[40];
        g.sprite('hud/hotbar', cx - 91, h - 22, 182, 22);
        g.sprite('hud/hotbar_selection', cx - 91 - 1 + game.slot * 20, h - 22 - 1, 24, 23);
        // the off hand's slot sits on the side of its arm: left of the hotbar for a right-handed player, right for a left-handed one
        const offLeft = game.options.mainHand !== 'left';
        if (off) { if (offLeft) g.sprite('hud/hotbar_offhand_left', cx - 91 - 29, h - 23, 29, 24); else g.sprite('hud/hotbar_offhand_right', cx + 91, h - 23, 29, 24); }
        // an item in use shows it (a bow bends as it is drawn)
        // (CrossbowPull: a crossbow's ticks of use over its charge time, against the thresholds of a 25 tick charge)
        const using = sv.usingItem ? sv.useHand : -1, look = (st: ItemStack) => (chargeLook(st) !== -1 ? -1 : game.hand.usingVariant(st.id, st.id === 'crossbow' ? (sv.ticksUsing * 25) / Math.max(sv.chargeDuration(st), 1e-9) : sv.ticksUsing));
        for (let i = 0; i < 9; i++) {
          const st = game.hotbar[i]; if (!st) continue;
          this.stack(g, st, cx - 90 + i * 20 + 2, h - 16 - 3, inv.popTime[i] > 0 ? inv.popTime[i] - _partial : 0, using === 0 && i === game.slot ? look(st) : -1);
        }
        if (off) this.stack(g, off, offLeft ? cx - 91 - 26 : cx + 91 + 10, h - 16 - 3, inv.popTime[40] > 0 ? inv.popTime[40] - _partial : 0, using === 1 ? look(off) : -1);
        // the attack indicator next to the hotbar: a sword that fills from the bottom
        if (game.options.attackIndicator === 2) {
          const scale = sv.attackStrengthScale(0);
          if (scale < 1) {
            // (on the side away from the off hand's slot)
            const x = offLeft ? cx + 91 + 6 : cx - 91 - 22, y = h - 20, prog = Math.trunc(scale * 19), sp = g.a.sprites['hud/hotbar_attack_indicator_progress'];
            g.sprite('hud/hotbar_attack_indicator_background', x, y, 18, 18);
            if (sp && prog > 0) g.image(g.a.atlas, x, y + 18 - prog, 18, prog, sp.x, sp.y + ((18 - prog) * sp.h) / 18, sp.w, (prog * sp.h) / 18);
          }
        }
      }
      // MultiPlayerGameMode.canHurtPlayer: hearts, food, air and experience in survival and adventure only
      if (!sv.invulnerable) this.bars(g);
      this.vehicleHealth(g); this.contextual(g, _partial);
      // the effect icons, unless a screen shows them itself
      if (!game.ui.screen) this.effectIcons(g);
      this.bossBar(g);
      const sel = game.hotbar[game.slot];
      if (!sv.spectator && game.highlightTimer > 0 && sel && !game.ui.screen) {
        const alpha = Math.min(1, (game.highlightTimer * 256) / 10 / 255);
        g.centered(sel.name ?? game.stackName(sel), w / 2, h - 59 + (sv.invulnerable ? 14 : 0), RARITY[game.itemData.get(sel.id, 'rarity') ?? 'common'] ?? 0xffffff, true, alpha);
      } else if (sv.spectator) game.spectatorGui.renderAction(g);
    }
    // Gui.renderSleepOverlay: the eyes close over five seconds and open again in half a second
    const veil = game.sleep.veil();
    if (veil > 0) g.fill(0, 0, w, h, ((Math.trunc(220 * veil) << 24) | 0x101020) >>> 0);
    const scr = game.ui.screen;
    if (hidden) {
      // the closed captions still show over a screen that is part of the game with the interface hidden
      if (scr?.inGameUi) game.ui.deferred = (gg) => game.subtitles.render(gg);
      return;
    }
    this.sidebar(g);
    // the overlay message (action bar): 60 ticks, fading over the last 20
    if (game.overlayTime > 0 && game.overlayText) {
      const t = game.overlayTime - _partial, alpha = Math.min(255, Math.trunc((t * 255) / 20));
      // animateOverlayMessageColor: Mth.hsvToArgb(t / 50, 0.7, 0.6)
      if (alpha > 8) g.centeredFormatted(game.overlayText, w / 2, h - 68 - 4, game.overlayAnimated ? hsv((t / 50) % 1, 0.7, 0.6) : game.overlayColor, true, alpha / 255);
    }
    // Hud.extractTitle: the title four times as big in the middle, the subtitle twice as big under it, fading in and out
    if (game.title !== null && game.titleTime > 0) {
      const t = game.titleTime - _partial;
      let alpha = 255;
      if (game.titleTime > game.titleFadeOut + game.titleStay) alpha = Math.trunc(((game.titleFadeIn + game.titleStay + game.titleFadeOut - t) * 255) / game.titleFadeIn);
      if (game.titleTime <= game.titleFadeOut) alpha = Math.trunc((t * 255) / game.titleFadeOut);
      alpha = Math.max(0, Math.min(255, alpha));
      if (alpha > 0) {
        const c = g.ctx, a = alpha / 255;
        c.save(); c.translate(Math.floor(w / 2), Math.floor(h / 2));
        c.save(); c.scale(4, 4); g.formatted(game.title, -Math.trunc(g.formattedWidth(game.title) / 2), -10, 0xffffff, true, a); c.restore();
        if (game.subtitle !== null) { c.save(); c.scale(2, 2); g.formatted(game.subtitle, -Math.trunc(g.formattedWidth(game.subtitle) / 2), 5, 0xffffff, true, a); c.restore(); }
        c.restore();
      }
    }
    // the chat (the chat screen draws it itself while it is open), then the player list over it
    if (!game.chatHud.focused) game.chatHud.render(g);
    this.tabList.render(g, game.gameTime);
    // Hud.extractSubtitleOverlay: the closed captions, put off until after the background of a screen that is part of the
    // game (or until everything else is drawn), drawn here under any other screen
    if (!scr || scr.inGameUi) game.ui.deferred = (gg) => game.subtitles.render(gg); else game.subtitles.render(g);
  }
  /**
   * Hud.displayScoreboardSidebar: the objective of the sidebar (or of the sidebar of the player's team colour) on the right,
   * its 15 highest scores under its name, a name on the left and its score on the right of each line
   */
  private sidebar(g: Gfx) {
    const game = this.game, sb = game.scoreboard, team = sb.teamOfHolder(game.playerName);
    const obj = (team && team.color !== 'reset' ? sb.objectives.get(sb.slots.get('sidebar.team.' + team.color) ?? '') : undefined) ?? sb.objectives.get(sb.slots.get('sidebar') ?? '');
    if (!obj) return;
    const entries: { name: string; score: string; w: number }[] = [], list: { holder: string; s: Score }[] = [];
    for (const [holder, m] of sb.scores) { const s = m.get(obj.name); if (s && !holder.startsWith('#')) list.push({ holder, s }); }
    // SCORE_DISPLAY_ORDER: the highest first, then by the holder's name regardless of case
    list.sort((a, b) => b.s.value - a.s.value || (a.holder.toLowerCase() < b.holder.toLowerCase() ? -1 : a.holder.toLowerCase() > b.holder.toLowerCase() ? 1 : 0));
    for (const { holder, s } of list.slice(0, 15)) {
      const name = teamName(sb.teamOfHolder(holder), s.display ?? holder), score = formatScore(s.value, s.format, obj.format, '\u00a7c');
      entries.push({ name, score, w: g.formattedWidth(score) });
    }
    const titleW = g.formattedWidth(obj.display), spacer = g.formattedWidth(': ');
    let width = titleW;
    for (const e of entries) width = Math.max(width, g.formattedWidth(e.name) + (e.w > 0 ? spacer + e.w : 0));
    const n = entries.length, height = n * 9, bottom = Math.trunc(g.height / 2) + Math.trunc(height / 3), left = g.width - width - 3, right = g.width - 3 + 2;
    // Options.getBackgroundColor: the given opacity, or the text background opacity when the background is not for the chat only
    const bg = (def: number) => (Math.floor((this.game.options.backgroundForChatOnly ? def : this.game.options.textBackgroundOpacity) * 255) << 24) >>> 0;
    const headerY = bottom - n * 9;
    g.fill(left - 2, headerY - 9 - 1, right - (left - 2), 9, bg(0.4));
    g.fill(left - 2, headerY - 1, right - (left - 2), bottom - (headerY - 1), bg(0.3));
    g.formatted(obj.display, left + Math.trunc(width / 2) - Math.trunc(titleW / 2), headerY - 9, 0xffffff, false);
    entries.forEach((e, i) => {
      const y = bottom - (n - i) * 9;
      g.formatted(e.name, left, y, 0xffffff, false);
      g.formatted(e.score, right - e.w, y, 0xffffff, false);
    });
  }
  private lines(g: Gfx, list: string[], right: boolean) {
    list.forEach((s, i) => {
      if (!s) return;
      const tw = g.a.textWidth(s), x = right ? g.width - 2 - tw : 2, y = 2 + i * 9;
      g.fill(x - 1, y - 1, tw + 2, 9, 0x90505050); g.text(s, x, y, 0xe0e0e0, false);
    });
  }
  debug(g: Gfx) {
    const game = this.game, p = game.player, w = game.world, r = game.renderer;
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), l = w.getLight(bx, by, bz);
    const yaw = ((((p.yaw + 180) % 360) + 360) % 360) - 180;
    const biome = w.biomeNames[w.biomeQuart(bx >> 2, by >> 2, bz >> 2)] ?? '?';
    const day = Math.floor(game.dayTime / 24000);
    const left = [
      'Minecraft 26.3 (web port)',
      `${game.fps} fps T: inf`,
      `C: ${r.drawn}/${w.countMeshed()} D: ${game.options.renderDistance}, T: ${Math.round(r.tris / 1000)}k`,
      `Chunks[S] W: ${w.chunks.size} gen ${w.stats.gen}, deco ${w.stats.deco}, mesh ${w.stats.mesh}, err ${w.stats.errors}`,
      'minecraft:overworld',
      '',
      `XYZ: ${p.x.toFixed(3)} / ${p.y.toFixed(5)} / ${p.z.toFixed(3)}`,
      `Block: ${bx} ${by} ${bz} [${bx & 15} ${by & 15} ${bz & 15}]`,
      `Chunk: ${bx >> 4} ${by >> 4} ${bz >> 4}`,
      `Facing: ${FACING[Math.floor(p.yaw / 90 + 0.5) & 3]} (${yaw.toFixed(1)} / ${p.pitch.toFixed(1)})`,
      l < 0 ? 'Client Light: ?' : `Client Light: ${Math.max(l >> 4, l & 15)} (${l >> 4} sky, ${l & 15} block)`,
      `Biome: ${biome}`,
      // DifficultyInstance: the effective difficulty here and the special multiplier
      (() => { const e = game.mobs.world.difficulty(p.x, p.z); return `Local Difficulty: ${e.toFixed(2)} // ${(e < 2 ? 0 : e > 4 ? 1 : (e - 2) / 2).toFixed(2)} (Day ${day})`; })(),
      `Day: ${day}, time ${game.dayTime % 24000}`,
      `Seed: ${game.save_?.seed ?? ''}`,
    ];
    const right: string[] = [`Display: ${g.ctx.canvas.width}x${g.ctx.canvas.height}`, `Workers: ${w.nWorkers}`, ''];
    // DebugScreenEntry.isAllowed: with reduced debug info only the version, the performance and the section-relative
    // position stay (nothing of where the player is or looks)
    // Minecraft.showOnlyReducedInfo: the option, or the game rule reduced_debug_info
    if (game.options.reducedDebugInfo || game.rules.reducedDebugInfo) {
      this.lines(g, [...left.slice(0, 4), `Section-relative: ${String(bx & 15).padStart(2, '0')} ${String(by & 15).padStart(2, '0')} ${String(bz & 15).padStart(2, '0')}`], false);
      this.lines(g, right, true);
      return;
    }
    if (game.hit) {
      const h = game.hit, name = game.blocks.name(h.state);
      right.push(`Targeted Block: ${h.x}, ${h.y}, ${h.z}`, 'minecraft:' + name);
      for (const [k, v] of Object.entries(game.blocks.propsOf(h.state))) right.push(`${k}: ${v}`);
    }
    this.lines(g, left, false); this.lines(g, right, true);
  }
}
/** Mth.hsvToRgb as 0xRRGGBB */
function hsv(h: number, s: number, v: number): number {
  const i = Math.trunc(h * 6) % 6, f = h * 6 - Math.trunc(h * 6), p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = i === 0 ? [v, t, p] : i === 1 ? [q, v, p] : i === 2 ? [p, v, t] : i === 3 ? [p, q, v] : i === 4 ? [t, p, v] : [v, p, q];
  return (Math.min(255, Math.trunc(r * 255)) << 16) | (Math.min(255, Math.trunc(g * 255)) << 8) | Math.min(255, Math.trunc(b * 255));
}
