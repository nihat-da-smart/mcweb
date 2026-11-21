// In-game HUD: hotbar with item icons, selected item name, debug overlay.
import type { Gfx } from './gfx';
import type { Game, ItemStack } from '../engine/game';
import { LegacyRandom } from '../gen/random';

const FACING = ['south (Towards positive Z)', 'west (Towards negative X)', 'north (Towards negative Z)', 'east (Towards positive X)'];
export class Hud {
  private crossScale = 0;
  // Hud: the health the hearts flash from, the tick until which they blink, and when the display last caught up
  private lastHealth = 20; private displayHealth = 20; private healthBlinkTime = 0; private lastHealthTime = 0; private lastBubblePop = 0;
  private random = new LegacyRandom(0n);
  constructor(private game: Game) {}
  /** GuiGraphics.renderItem + renderItemDecorations: the icon (squashed while it pops), the durability bar and the count */
  stack(g: Gfx, st: ItemStack, x: number, y: number, pop = 0) {
    const game = this.game, c = g.ctx;
    if (pop > 0) { const sq = 1 + pop / 5; c.save(); c.translate(x + 8, y + 12); c.scale(1 / sq, (sq + 1) / 2); c.translate(-(x + 8), -(y + 12)); }
    game.icons.draw(c, st.id, x, y);
    if (pop > 0) c.restore();
    const max = game.itemData.get(st.id, 'max_damage') ?? 0;
    if (st.damage && max > 0) {
      // ItemStack.getBarWidth and getBarColor: green to red by the share of durability left
      const w = Math.min(13, Math.max(0, Math.round(13 - (st.damage * 13) / max))), hue = Math.max(0, (max - st.damage) / max) / 3;
      g.fill(x + 2, y + 13, 13, 2, 0xff000000); g.fill(x + 2, y + 13, w, 1, 0xff000000 | hsv(hue, 1, 1));
    }
    if (st.count !== 1) g.right(String(st.count), x + 17, y + 9);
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
    for (let i = 9; i >= 0; i--) {
      const xo = xLeft + i * 8; let yo = yBase;
      if (health <= 4) yo += r.nextIntB(2);
      g.sprite(blink ? 'hud/heart/container_blinking' : 'hud/heart/container', xo, yo);
      if (blink && i * 2 < old) g.sprite(i * 2 + 1 === old ? 'hud/heart/half_blinking' : 'hud/heart/full_blinking', xo, yo);
      if (i * 2 < health) g.sprite(i * 2 + 1 === health ? 'hud/heart/half' : 'hud/heart/full', xo, yo);
    }
    for (let i = 0; i < 10; i++) {
      let yo = yBase; const xo = xRight - i * 8 - 9;
      if (sv.saturation <= 0 && tick % (sv.food * 3 + 1) === 0) yo += r.nextIntB(3) - 1;
      g.sprite('hud/food_empty', xo, yo);
      if (i * 2 + 1 < sv.food) g.sprite('hud/food_full', xo, yo); else if (i * 2 + 1 === sv.food) g.sprite('hud/food_half', xo, yo);
    }
    // air: bubbles pop one by one, empty ones wobble when the last is gone
    const air = Math.min(Math.max(sv.air, 0), 300), under = game.player.eyeInWater;
    if (under || air < 300) {
      const yAir = yBase - 10, bubble = (off: number) => Math.ceil(((air + off) * 10) / 300);
      const full = bubble(-2), popping = bubble(0), empty = 10 - bubble(air !== 0 && under ? 1 : 0);
      if (!under) this.lastBubblePop = 0;
      for (let b = 1; b <= 10; b++) {
        const x = xRight - (b - 1) * 8 - 9;
        if (b <= full) g.sprite('hud/air', x, yAir);
        else if (full !== popping && b === popping && under) {
          g.sprite('hud/air_bursting', x, yAir);
          if (this.lastBubblePop !== b) { game.sounds.play('ui.hud.bubble_pop', 0.5 + 0.1 * Math.max(0, empty - 3 + 1), 1 + 0.1 * Math.max(0, empty - 5 + 1)); this.lastBubblePop = b; }
        } else if (b > 10 - empty) g.sprite('hud/air_empty', x, yAir + (empty === 10 && tick % 2 === 0 ? r.nextIntB(2) : 0));
      }
    }
    // experience bar and level
    g.sprite('hud/experience_bar_background', xLeft, h - 29);
    const prog = Math.trunc(sv.xpProgress * 183);
    if (prog > 0) { const sp = g.a.sprites['hud/experience_bar_progress']; if (sp) g.image(g.a.atlas, xLeft, h - 29, prog, 5, sp.x, sp.y, (prog * sp.w) / sp.gw, sp.h); }
    if (sv.xpLevel > 0) {
      const str = String(sv.xpLevel), x = (w - g.a.textWidth(str)) / 2, y = h - 24 - 9 - 2;
      g.text(str, x + 1, y, 0, false); g.text(str, x - 1, y, 0, false); g.text(str, x, y + 1, 0, false); g.text(str, x, y - 1, 0, false); g.text(str, x, y, 0x80ff20, false);
    }
  }
  /** the crosshair is a separate element so it can invert the colours behind it, like the game's blend mode */
  private crosshair(g: Gfx) {
    if (this.crossScale === g.scale) return; this.crossScale = g.scale;
    const el = document.getElementById('cross'), r = g.a.sprites['hud/crosshair']; if (!el || !r) return;
    const c = document.createElement('canvas'); c.width = r.w; c.height = r.h; c.getContext('2d')!.drawImage(g.a.atlas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    const css = (r.w * g.scale) / g.a_dpr();
    el.style.backgroundImage = `url(${c.toDataURL()})`; el.style.width = el.style.height = css + 'px'; el.style.margin = `${-css / 2}px 0 0 ${-css / 2}px`;
  }
  render(g: Gfx, _partial: number) {
    const game = this.game, w = g.width, h = g.height;
    game.icons.setScale(g.scale); this.crosshair(g);
    g.sprite('hud/hotbar', w / 2 - 91, h - 22);
    g.sprite('hud/hotbar_selection', w / 2 - 91 - 1 + game.slot * 20, h - 22 - 1);
    const inv = game.survival.inv;
    for (let i = 0; i < 9; i++) {
      const st = game.hotbar[i]; if (!st) continue;
      this.stack(g, st, w / 2 - 90 + i * 20 + 2, h - 16 - 3, inv.popTime[i] > 0 ? inv.popTime[i] - _partial : 0);
    }
    if (!game.survival.creative) this.bars(g);
    const sel = game.hotbar[game.slot];
    if (game.highlightTimer > 0 && sel && !game.ui.screen) {
      const alpha = Math.min(1, (game.highlightTimer * 256) / 10 / 255);
      g.centered(game.itemName(sel.id), w / 2, h - 59 + (game.survival.creative ? 14 : 0), 0xffffff, true, alpha);
    }
    // Gui.renderSleepOverlay: the eyes close over five seconds and open again in half a second
    const veil = game.sleep.veil();
    if (veil > 0) g.fill(0, 0, w, h, ((Math.trunc(220 * veil) << 24) | 0x101020) >>> 0);
    // the overlay message (action bar): 60 ticks, fading over the last 20
    if (game.overlayTime > 0 && game.overlayText) {
      const t = game.overlayTime - _partial, alpha = Math.min(255, Math.trunc((t * 255) / 20));
      if (alpha > 8) g.centered(game.overlayText, w / 2, h - 68 - 4, 0xffffff, true, alpha / 255);
    }
    // ChatComponent: the newest lines at the lower left, each for 200 ticks with a fade at the end
    let row = 0;
    for (const line of game.chatLines) {
      const age = game.gameTime - line.time; if (age >= 200 || row >= 10) break;
      let t = (1 - age / 200) * 10; t = Math.min(Math.max(t, 0), 1); t *= t;
      if (t * 255 > 3) {
        const y = h - 40 - 9 * (row + 1);
        g.fill(0, y, Math.min(w, 324), 9, (Math.trunc(127 * t) << 24) >>> 0);
        g.text(line.text, 4, y + 1, 0xffffff, true, t);
      }
      row++;
    }
    if (game.showDebug) this.debug(g);
  }
  private lines(g: Gfx, list: string[], right: boolean) {
    list.forEach((s, i) => {
      if (!s) return;
      const tw = g.a.textWidth(s), x = right ? g.width - 2 - tw : 2, y = 2 + i * 9;
      g.fill(x - 1, y - 1, tw + 2, 9, 0x90505050); g.text(s, x, y, 0xe0e0e0, false);
    });
  }
  private debug(g: Gfx) {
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
      `Day: ${day}, time ${game.dayTime % 24000}`,
      `Seed: ${game.save_?.seed ?? ''}`,
    ];
    const right: string[] = [`Display: ${g.ctx.canvas.width}x${g.ctx.canvas.height}`, `Workers: ${w.nWorkers}`, ''];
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
