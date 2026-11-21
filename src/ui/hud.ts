// In-game HUD: hotbar with item icons, selected item name, debug overlay.
import type { Gfx } from './gfx';
import type { Game } from '../engine/game';

const FACING = ['south (Towards positive Z)', 'west (Towards negative X)', 'north (Towards negative Z)', 'east (Towards positive X)'];
export class Hud {
  private crossScale = 0;
  constructor(private game: Game) {}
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
    for (let i = 0; i < 9; i++) {
      const st = game.hotbar[i]; if (!st) continue;
      const x = w / 2 - 90 + i * 20 + 2, y = h - 16 - 3;
      game.icons.draw(g.ctx, st.id, x, y);
      if (st.count > 1) g.right(String(st.count), x + 17, y + 9);
    }
    const sel = game.hotbar[game.slot];
    if (game.highlightTimer > 0 && sel && !game.ui.screen) {
      const alpha = Math.min(1, (game.highlightTimer * 256) / 10 / 255);
      g.centered(game.itemName(sel.id), w / 2, h - 59 + 14, 0xffffff, true, alpha);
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
