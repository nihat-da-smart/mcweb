// ClientBundleTooltip: the picture in a bundle's tooltip. What it holds in rows of four, filled from the bottom right (the
// newest stack ends up at the top left), with a count of what does not fit in the first cell; the selected stack highlighted and named above;
// then a bar of how full it is. An empty bundle says what it is for instead.
import type { Game } from '../engine/game';
import type { ItemStack } from '../game/items';
import { cmp, mulTrunc, ONE, ZERO, type Frac } from '../game/bundles';
import type { Gfx, TooltipImage } from './gfx';

export function bundleTooltip(game: Game, g: Gfx, st: ItemStack, styledName: (s: ItemStack) => string): TooltipImage {
  const b = game.survival.bundles, list = b.contents(st), tr = (k: string) => game.uiAssets.tr(k);
  const desc = g.wrap(tr('item.minecraft.bundle.empty.description'), 96), rows = Math.ceil(Math.min(12, list.length) / 4);
  // extractProgressbar: the fill (red once full) inside its border, and Empty or Full over it
  const bar = (g: Gfx, x: number, y: number, w: Frac) => {
    const fill = Math.min(Math.max(mulTrunc(w, 94), 0), 94), full = cmp(w, ONE) >= 0;
    if (fill > 0) g.sprite(full ? 'container/bundle/bundle_progressbar_full' : 'container/bundle/bundle_progressbar_fill', x + 1, y, fill, 13);
    g.sprite('container/bundle/bundle_progressbar_border', x, y, 96, 13);
    const text = cmp(w, ZERO) === 0 ? tr('item.minecraft.bundle.empty') : full ? tr('item.minecraft.bundle.full') : null;
    if (text) g.text(text, x + 48 - Math.trunc(g.a.textWidth(text) / 2), y + 3, 0xffffff);
  };
  return {
    width: 96, height: (list.length ? rows * 24 : desc.length * 9) + 13 + 8,
    draw(g, x, y, w) {
      const left = x + Math.trunc((w - 96) / 2);
      if (!list.length) {
        desc.forEach((l, i) => g.text(l, left, y + i * 9, 0xaaaaaa));
        bar(g, left, y + desc.length * 9 + 4, ZERO);
        return;
      }
      const over = list.length > 12, shown = list.slice(0, b.shown(st)), sel = st.bundleSel ?? -1, x0 = left + 96, y0 = y + rows * 24;
      let n = 1;
      for (let row = 1; row <= rows; row++) for (let col = 1; col <= 4; col++) {
        const dx = x0 - col * 24, dy = y0 - row * 24;
        if (over && col * row === 1) {
          // the first cell (bottom right) of an overflowing grid counts the items it has no room for
          let hidden = 0; for (const s of list.slice(shown.length)) hidden += s.count;
          const t = '+' + hidden; g.text(t, dx + 12 - Math.trunc(g.a.textWidth(t) / 2), dy + 10, 0xffffff);
        } else if (shown.length >= n) {
          const i = shown.length - n, lit = i === sel;
          g.sprite(lit ? 'container/bundle/slot_highlight_back' : 'container/bundle/slot_background', dx, dy, 24, 24);
          game.hud.stack(g, shown[i], dx + 4, dy + 4);
          if (lit) g.sprite('container/bundle/slot_highlight_front', dx, dy, 24, 24);
          n++;
        }
      }
      // extractSelectedItemTooltip: the selected stack's name in a tooltip of its own, centred above
      const s = sel >= 0 && sel < list.length ? list[sel] : null;
      if (s) { const name = styledName(s); g.tooltip([name], x + Math.trunc(w / 2) - 12 - Math.trunc(g.formattedWidth(name) / 2), y - 15); }
      bar(g, left, y + rows * 24 + 4, b.weight(list));
    },
  };
}
