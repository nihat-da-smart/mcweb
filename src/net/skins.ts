// Players' skins from their profiles (SkinManager, SkinTextureDownloader): the "textures" property of a profile is base64
// JSON naming the skin's address (and whether its arms are thin). Only Mojang's texture hosts are taken
// (TextureUrlChecker); the picture comes through the bridge, an old 64x32 skin is made a 64x64 one, the parts that must
// not be see-through are made solid (processLegacySkin), and it is drawn as a texture of its own. Without a skin of its
// own a player wears the default skin of its id (DefaultPlayerSkin), as before.
import type { Game } from '../engine/game';

export interface Skin { tex: string; slim: boolean; rgba: Uint8Array }
/** TextureUrlChecker: http or https on a host of minecraft.net or mojang.com, but not these */
const ALLOWED = ['.minecraft.net', '.mojang.com'], BLOCKED = ['bugs.mojang.com', 'education.minecraft.net', 'feedback.minecraft.net'];
const onList = (host: string, list: string[]) => list.some((d) => (d.startsWith('.') ? host.endsWith(d) || host === d.slice(1) : host === d));
export function allowedTextureUrl(url: string): boolean {
  let u: URL; try { u = new URL(url); } catch { return false; }
  return (u.protocol === 'http:' || u.protocol === 'https:') && onList(u.hostname, ALLOWED) && !onList(u.hostname, BLOCKED);
}
/** the skin's address and model in a profile's textures property (MinecraftTexturesPayload), null when there is none or it is not allowed */
export function skinOf(texturesB64: string): { url: string; slim: boolean } | null {
  try {
    const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(texturesB64), (c) => c.charCodeAt(0))));
    const t = j?.textures; if (!t || typeof t !== 'object') return null;
    // (one address that is not allowed spoils them all)
    for (const k of Object.keys(t)) if (typeof t[k]?.url !== 'string' || !allowedTextureUrl(t[k].url)) return null;
    const s = t.SKIN; if (!s) return null;
    return { url: s.url, slim: s.metadata?.model === 'slim' };
  } catch { return null; }
}

/** SkinTextureDownloader.processLegacySkin on RGBA pixels: 64x64 out of 64x32 or 64x64, null for any other size */
export function processLegacySkin(src: Uint8Array, w: number, h: number): Uint8Array | null {
  if (w !== 64 || (h !== 32 && h !== 64)) return null;
  const legacy = h === 32, img = new Uint8Array(64 * 64 * 4);
  img.set(src.subarray(0, 64 * h * 4));
  const px = (x: number, y: number) => (y * 64 + x) * 4;
  // NativeImage.copyRect(srcX, srcY, offsetX, offsetY, width, height, mirrorX, mirrorY)
  const copyRect = (sx: number, sy: number, ox: number, oy: number, cw: number, ch: number, mx: boolean) => {
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const from = px(sx + x, sy + y), to = px(sx + ox + (mx ? cw - 1 - x : x), sy + oy + y);
      img.copyWithin(to, from, from + 4);
    }
  };
  if (legacy) {
    img.fill(0, px(0, 32), px(0, 64));
    copyRect(4, 16, 16, 32, 4, 4, true); copyRect(8, 16, 16, 32, 4, 4, true);
    copyRect(0, 20, 24, 32, 4, 12, true); copyRect(4, 20, 16, 32, 4, 12, true); copyRect(8, 20, 8, 32, 4, 12, true); copyRect(12, 20, 16, 32, 4, 12, true);
    copyRect(44, 16, -8, 32, 4, 4, true); copyRect(48, 16, -8, 32, 4, 4, true);
    copyRect(40, 20, 0, 32, 4, 12, true); copyRect(44, 20, -8, 32, 4, 12, true); copyRect(48, 20, -16, 32, 4, 12, true); copyRect(52, 20, -8, 32, 4, 12, true);
  }
  const noAlpha = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img[px(x, y) + 3] = 255; };
  noAlpha(0, 0, 32, 16);
  // doNotchTransparencyHack: an old skin's hat layer that is solid all over is taken as meant to be clear
  if (legacy) {
    let solid = true;
    for (let y = 0; y < 32 && solid; y++) for (let x = 32; x < 64; x++) if (img[px(x, y) + 3] < 128) { solid = false; break; }
    if (solid) for (let y = 0; y < 32; y++) for (let x = 32; x < 64; x++) img[px(x, y) + 3] = 0;
  }
  noAlpha(0, 16, 64, 32); noAlpha(16, 48, 48, 64);
  return img;
}

export class SkinLoader {
  /** the skins by player id once they have come */
  private byPlayer = new Map<string, Skin>();
  /** the textures by address: fetched once */
  private byUrl = new Map<string, Promise<Uint8Array | null>>();
  private serial = 0;
  constructor(private g: Game, private ready: (uuid: string, skin: Skin) => void) {}
  get(uuid: string): Skin | undefined { return this.byPlayer.get(norm(uuid)); }
  /** a profile's properties: its skin fetched when it has one (players whose profile changed take the new one) */
  request(uuid: string, properties: [string, string][]) {
    const t = properties.find(([k]) => k === 'textures'); if (!t) return;
    const s = skinOf(t[1]); if (!s) return;
    let p = this.byUrl.get(s.url);
    if (!p) { p = this.fetch(s.url); this.byUrl.set(s.url, p); }
    const id = norm(uuid);
    void p.then((rgba) => {
      if (!rgba) return;
      // (the texture's name: its address's last part, which Mojang's texture host makes the picture's hash)
      const name = '$skin/' + (s.url.split('/').pop() || String(++this.serial)).replace(/[^0-9a-zA-Z_]/g, '').slice(0, 80);
      this.g.renderer.dynamicTexture(name, 64, 64, rgba);
      const skin = { tex: name, slim: s.slim, rgba };
      this.byPlayer.set(id, skin); this.ready(id, skin);
    });
  }
  private async fetch(url: string): Promise<Uint8Array | null> {
    try {
      const r = await fetch('/mcbridge/fetch?kind=skin&url=' + encodeURIComponent(url), { headers: { 'X-Mcweb-Bridge': '1' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const c = new OffscreenCanvas(bmp.width, bmp.height), cx = c.getContext('2d', { willReadFrequently: true });
      if (!cx) return null;
      cx.drawImage(bmp, 0, 0);
      const out = processLegacySkin(new Uint8Array(cx.getImageData(0, 0, bmp.width, bmp.height).data.buffer), bmp.width, bmp.height);
      if (!out) console.warn('Discarding incorrectly sized (' + bmp.width + 'x' + bmp.height + ') skin texture from ' + url);
      return out;
    } catch (e) { console.warn('skin', url, e); return null; }
  }
}
const norm = (uuid: string) => uuid.replace(/-/g, '').toLowerCase();
