// Banner pictures for screens: the front of BannerFlagModel's flag as GuiBannerResultRenderer draws it in the loom (the
// base texture, the base colour, then every pattern in its dye's colour), and the pattern textures the loom's buttons use.
import { res } from '../engine/resourcepacks';
const imgs = new Map<string, HTMLImageElement>();
/** an entity texture, or null until it has loaded */
export function entityImage(name: string): HTMLImageElement | null {
  let im = imgs.get(name);
  if (!im) { im = new Image(); im.src = res('entity/' + name + '.png'); imgs.set(name, im); }
  return im.complete && im.naturalWidth > 0 ? im : null;
}
/** the pictures let go, to be loaded again (the resource packs changed) */
export function clearBannerImages() { imgs.clear(); flags.clear(); }
const flags = new Map<string, HTMLCanvasElement>();
/**
 * the flag's front (the north face of its 20 x 40 x 1 box: pixels 1 to 21 and 1 to 41 of the 64 x 64 textures), with
 * the base colour and the pattern layers multiplied in. Null while a texture is still loading.
 */
export function bannerFlag(base: number, layers: { tex: string; color: number }[]): HTMLCanvasElement | null {
  const key = base + '|' + layers.map((l) => l.tex + ':' + l.color).join(',');
  let c = flags.get(key); if (c) return c;
  const ims = ['banner/banner_base', 'banner/base', ...layers.map((l) => 'banner/' + l.tex)].map(entityImage);
  if (ims.some((i) => !i)) return null;
  c = document.createElement('canvas'); c.width = 20; c.height = 40;
  const x = c.getContext('2d')!, tmp = document.createElement('canvas'); tmp.width = 20; tmp.height = 40;
  const t = tmp.getContext('2d')!;
  x.drawImage(ims[0]!, 1, 1, 20, 40, 0, 0, 20, 40);
  [base, ...layers.map((l) => l.color)].forEach((col, i) => {
    const im = ims[i + 1]!;
    // the layer's texture times the colour, keeping the texture's alpha (RenderTypes.bannerPattern with the diffuse colour)
    t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, 20, 40); t.drawImage(im, 1, 1, 20, 40, 0, 0, 20, 40);
    t.globalCompositeOperation = 'multiply'; t.fillStyle = '#' + (col & 0xffffff).toString(16).padStart(6, '0'); t.fillRect(0, 0, 20, 40);
    t.globalCompositeOperation = 'destination-in'; t.drawImage(im, 1, 1, 20, 40, 0, 0, 20, 40);
    x.drawImage(tmp, 0, 0);
  });
  if (flags.size > 64) flags.clear();
  flags.set(key, c); return c;
}
