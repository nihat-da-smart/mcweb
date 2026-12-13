// Block atlas texture: per-sprite mipmaps (MipmapGenerator port) and sprite animation ticking.
import type { AssetsJson } from '../shared/models';

const S2L = new Uint16Array(256), L2S = new Uint8Array(1024);
for (let i = 0; i < 256; i++) { const x = Math.fround(i / 255); S2L[i] = Math.round(Math.fround(x >= Math.fround(0.04045) ? Math.pow((x + 0.055) / 1.055, 2.4) : x / Math.fround(12.92)) * 1023); }
for (let i = 0; i < 1024; i++) { const x = Math.fround(i / 1023); L2S[i] = Math.round(Math.fround(x >= Math.fround(0.0031308) ? 1.055 * Math.pow(x, Math.fround(0.41666666)) - 0.055 : 12.92 * x) * 255); }
const MIPS = 4;
type Img = { w: number; h: number; d: Uint8ClampedArray };

function solidify(im: Img) {
  const { w, h, d } = im, n = w * h, near = new Int32Array(n).fill(-1), dist = new Int32Array(n).fill(0x7fffffff), q: number[] = [];
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { const p = y * w + x; if (d[p * 4 + 3] !== 0) { dist[p] = 0; near[p] = p; q.push(p); } }
  for (let qi = 0; qi < q.length; qi++) {
    const p = q[qi], x = p % w, y = (p / w) | 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const np = ny * w + nx; if (dist[np] > dist[p] + 1) { dist[np] = dist[p] + 1; near[np] = near[p]; q.push(np); }
    }
  }
  for (let p = 0; p < n; p++) if (d[p * 4 + 3] === 0 && near[p] >= 0) { const s = near[p] * 4; d[p * 4] = d[s]; d[p * 4 + 1] = d[s + 1]; d[p * 4 + 2] = d[s + 2]; }
}
function fillDark(im: Img) {
  const { d } = im; let min = 0x7fffffff, dr = 0, dg = 0, db = 0;
  for (let p = 0; p < d.length; p += 4) if (d[p + 3] !== 0) { const b = d[p] + d[p + 1] + d[p + 2]; if (b < min) { min = b; dr = d[p]; dg = d[p + 1]; db = d[p + 2]; } }
  dr = Math.trunc((3 * dr) / 4); dg = Math.trunc((3 * dg) / 4); db = Math.trunc((3 * db) / 4);
  for (let p = 0; p < d.length; p += 4) if (d[p + 3] === 0) { d[p] = dr; d[p + 1] = dg; d[p + 2] = db; }
}
function coverage(im: Img, ref: number, scale: number): number {
  const { w, h, d } = im; let cov = 0;
  if (w < 2 || h < 2) return 0;
  const al = (x: number, y: number) => Math.min(Math.max((d[(y * w + x) * 4 + 3] / 255) * scale, 0), 1);
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const a00 = al(x, y), a10 = al(x + 1, y), a01 = al(x, y + 1), a11 = al(x + 1, y + 1); let t = 0;
    for (let sy = 0; sy < 4; sy++) { const fy = (sy + 0.5) / 4; for (let sx = 0; sx < 4; sx++) { const fx = (sx + 0.5) / 4; if (a00 * (1 - fx) * (1 - fy) + a10 * fx * (1 - fy) + a01 * (1 - fx) * fy + a11 * fx * fy > ref) t++; } }
    cov += t / 16;
  }
  return cov / ((w - 1) * (h - 1));
}
function scaleAlpha(im: Img, desired: number, ref: number, bias: number) {
  let lo = 0, hi = 4, sc = 1, best = 1, bestErr = Infinity;
  for (let i = 0; i < 5; i++) {
    const c = coverage(im, ref, sc), err = Math.abs(c - desired);
    if (err < bestErr) { bestErr = err; best = sc; }
    if (c < desired) lo = sc; else if (c > desired) hi = sc; else break;
    sc = (lo + hi) * 0.5;
  }
  const d = im.d;
  for (let p = 3; p < d.length; p += 4) d[p] = Math.trunc(Math.min(Math.max((d[p] / 255) * best + bias + 0.025, 0), 1) * 255);
}
/** mip chain for one sprite frame; level 0 is modified in place (solidify) */
function mipChain(base: Img, strategy: string, bias: number): Img[] {
  let st = strategy;
  if (st === 'auto') { let t = false; for (let p = 3; p < base.d.length; p += 4) if (base.d[p] === 0) { t = true; break; } st = t ? 'cutout' : 'mean'; }
  if (st === 'cutout' || st === 'strict_cutout') solidify(base); else if (st === 'dark_cutout') fillDark(base);
  const cut = st !== 'mean', ref = st === 'strict_cutout' ? 0.3 : 0.5, orig = cut ? coverage(base, ref, 1) : 0;
  const out = [base];
  for (let l = 1; l <= MIPS; l++) {
    const prev = out[l - 1], w = prev.w >> 1, h = prev.h >> 1, d = new Uint8ClampedArray(Math.max(1, w * h) * 4), s = prev.d;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i0 = ((y * 2) * prev.w + x * 2) * 4, i1 = i0 + 4, i2 = i0 + prev.w * 4, i3 = i2 + 4, o = (y * w + x) * 4;
      if (st === 'dark_cutout') {
        let a = 0, r = 0, g = 0, b = 0;
        for (const i of [i0, i1, i2, i3]) if (s[i + 3] !== 0) { a += S2L[s[i + 3]] / 1023; r += S2L[s[i]] / 1023; g += S2L[s[i + 1]] / 1023; b += S2L[s[i + 2]] / 1023; }
        d[o] = L2S[Math.floor((r / 4) * 1023)]; d[o + 1] = L2S[Math.floor((g / 4) * 1023)]; d[o + 2] = L2S[Math.floor((b / 4) * 1023)]; d[o + 3] = L2S[Math.floor((a / 4) * 1023)];
      } else {
        for (let c = 0; c < 3; c++) d[o + c] = L2S[(S2L[s[i0 + c]] + S2L[s[i1 + c]] + S2L[s[i2 + c]] + S2L[s[i3 + c]]) >> 2];
        d[o + 3] = (s[i0 + 3] + s[i1 + 3] + s[i2 + 3] + s[i3 + 3]) >> 2;
      }
    }
    const im = { w, h, d };
    if (cut) scaleAlpha(im, orig, ref, bias);
    out.push(im);
  }
  return out;
}
/** the picture of the block atlas: as loaded, or laid out again on a canvas (with room around its sprites) */
export type AtlasImage = HTMLImageElement | HTMLCanvasElement;
function pixels(img: AtlasImage | ImageBitmap): Img {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0);
  return { w: img.width, h: img.height, d: g.getImageData(0, 0, img.width, img.height).data };
}
function sub(im: Img, x: number, y: number, s: number): Img {
  const d = new Uint8ClampedArray(s * s * 4);
  for (let r = 0; r < s; r++) d.set(im.d.subarray(((y + r) * im.w + x) * 4, ((y + r) * im.w + x + s) * 4), r * s * 4);
  return { w: s, h: s, d };
}
interface Anim { x: number; y: number; size: number; pad: number; interpolate: boolean; frames: { index: number; time: number }[]; levels: Img[][]; frame: number; sub: number; }

/**
 * Stitcher: the sprites of the terrain (`padded`) with room around them, `pad` texels on each side (1 << mipLevel << the
 * anisotropy past 2x), for the terrain's filtered sampling to read the sprite's own edge there rather than a neighbour's.
 * The sprites are laid out again in rows, the moving ones first (their uploads stay together), the largest first, each
 * at a multiple of sixteen for its mipmaps; the places, the room and the size go in `info`, and the picture is drawn
 * again to match. Null when the atlas would be larger than the GPU takes
 */
export function padAtlas(info: AssetsJson['atlas'], img: AtlasImage, pad: number, padded: Set<number>, maxSize: number): { info: AssetsJson['atlas']; image: HTMLCanvasElement } | null {
  const n = info.names.length, A = 1 << MIPS, up = (v: number) => Math.ceil(v / A) * A;
  const pads = Array.from({ length: n }, (_, i) => (padded.has(i) ? pad : 0)), cell = (i: number) => up(info.size[i] + 2 * pads[i]);
  const moving = new Set(info.anims.map((a) => a.sprite));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => +moving.has(b) - +moving.has(a) || cell(b) - cell(a) || a - b);
  let area = 0; for (let i = 0; i < n; i++) area += cell(i) * cell(i);
  const W = Math.max(up(Math.ceil(Math.sqrt(area) * 1.02)), ...order.slice(0, 1).map(cell));
  if (W > maxSize) return null;
  const nx = new Array<number>(n), ny = new Array<number>(n);
  let x = 0, y = 0, row = 0, wasMoving = true;
  for (const i of order) {
    const c = cell(i);
    // (a new row after the moving sprites, so that their box holds nothing else)
    if (x + c > W || (wasMoving && !moving.has(i) && x > 0)) { x = 0; y += row; row = 0; }
    wasMoving = moving.has(i);
    nx[i] = x + pads[i]; ny[i] = y + pads[i]; x += c; row = Math.max(row, c);
  }
  const H = up(y + row);
  if (H > maxSize) return null;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!; g.imageSmoothingEnabled = false;
  for (let i = 0; i < n; i++) g.drawImage(img, info.x[i], info.y[i], info.size[i], info.size[i], nx[i], ny[i], info.size[i], info.size[i]);
  return { info: { ...info, x: nx, y: ny, width: W, height: H, pad: pads }, image: canvas };
}

/** the sprites the terrain draws: every block's (block/...), and those on the faces of the models the block states use */
export function terrainSprites(info: AssetsJson['atlas'], models: AssetsJson['models'], blockstates: AssetsJson['blockstates']): Set<number> {
  const idx = new Map(info.names.map((n, i) => [n, i] as const)), out = new Set<number>(), seen = new Set<string>();
  info.names.forEach((n, i) => { if (/^(?:[^:/]+:)?block\//.test(n)) out.add(i); });
  const model = (name: string) => {
    if (seen.has(name)) return; seen.add(name);
    for (const e of models[name]?.elements ?? []) for (const f of Object.values(e.faces ?? {}) as { tex?: string }[]) { const i = f.tex !== undefined ? idx.get(f.tex) : undefined; if (i !== undefined) out.add(i); }
  };
  const walk = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    const r = o as Record<string, unknown>;
    if (typeof r.model === 'string') model(r.model);
    for (const v of Object.values(r)) if (v && typeof v === 'object') walk(v);
  };
  for (const b of Object.values(blockstates as Record<string, unknown>)) walk(b);
  return out;
}

export class Atlas {
  tex: WebGLTexture; private anims: Anim[] = []; private scratch: Uint8Array[] = [];
  /** the pixels of every mip level as they are on the GPU (the animated block is refreshed from here) */
  private levels: Img[] = []; private bytes: Uint8Array[] = [];
  /** the animated sprites lie close together (atlases built by the current tools): one upload per level refreshes them all */
  private block = false;
  /** some sprites have room around them (padAtlas): filled with their edges at every level */
  readonly padded: boolean;
  get width(): number { return this.info.width; }
  get height(): number { return this.info.height; }
  constructor(private gl: WebGL2RenderingContext, private info: AssetsJson['atlas'], atlasImg: AtlasImage, animImg: HTMLImageElement | null) {
    const base = pixels(atlasImg), W = info.width, H = info.height, pads = info.pad;
    this.padded = !!pads?.some((p) => p > 0);
    const levels = this.levels;
    for (let l = 0; l <= MIPS; l++) levels.push({ w: W >> l, h: H >> l, d: new Uint8ClampedArray((W >> l) * (H >> l) * 4) });
    const blit = (chain: Img[], x: number, y: number) => { for (let l = 0; l <= MIPS; l++) { const im = chain[l], dst = levels[l]; for (let r = 0; r < im.h; r++) dst.d.set(im.d.subarray(r * im.w * 4, (r + 1) * im.w * 4), (((y >> l) + r) * dst.w + (x >> l)) * 4); } };
    for (let i = 0; i < info.names.length; i++) blit(mipChain(sub(base, info.x[i], info.y[i], info.size[i]), info.mip[i], info.bias[i]), info.x[i], info.y[i]);
    if (pads) for (let i = 0; i < info.names.length; i++) if (pads[i] > 0) for (let l = 0; l <= MIPS; l++) this.padSprite(l, info.x[i], info.y[i], info.size[i], pads[i]);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (let l = 0; l <= MIPS; l++) { this.bytes.push(new Uint8Array(levels[l].d.buffer)); gl.texImage2D(gl.TEXTURE_2D, l, gl.RGBA, levels[l].w, levels[l].h, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes[l]); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, MIPS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (animImg) {
      const sheet = pixels(animImg);
      for (const a of info.anims) {
        const lv: Img[][] = [];
        for (let f = 0; f < a.count; f++) lv.push(mipChain(sub(sheet, f * a.size, a.y, a.size), info.mip[a.sprite], info.bias[a.sprite]));
        const an: Anim = { x: info.x[a.sprite], y: info.y[a.sprite], size: a.size, pad: pads?.[a.sprite] ?? 0, interpolate: a.interpolate, frames: a.frames, levels: lv, frame: 0, sub: 0 };
        this.anims.push(an);
        this.put(an, lv[a.frames[0].index]);
      }
      // together when the box around them (and their room) is not much larger than what they cover
      let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
      for (const a of this.anims) { x0 = Math.min(x0, a.x - a.pad); y0 = Math.min(y0, a.y - a.pad); x1 = Math.max(x1, a.x + a.size + a.pad); y1 = Math.max(y1, a.y + a.size + a.pad); area += (a.size + 2 * a.pad) ** 2; }
      this.block = this.anims.length > 1 && (x1 - x0) * (y1 - y0) <= area * 2;
    }
    // (room for the largest moving sprite: a resource pack's may be larger than the game's)
    const most = Math.max(64, ...info.anims.map((a) => a.size));
    for (let l = 0; l <= MIPS; l++) this.scratch.push(new Uint8Array((most >> l) * (most >> l) * 4));
  }
  private put(a: Anim, chain: Img[]) {
    const gl = this.gl;
    for (let l = 0; l <= MIPS; l++) {
      const im = chain[l]; if (im.w < 1) break; this.store(a, l, im.d);
      // (with room around the sprite, its edges go out into it and up with it)
      if (a.pad > 0) { this.uploadPadded(a, l); continue; }
      gl.texSubImage2D(gl.TEXTURE_2D, l, a.x >> l, a.y >> l, im.w, im.h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(im.d.buffer, im.d.byteOffset, im.d.byteLength));
    }
  }
  /** a sprite's level and the room around it, from the copy of the atlas */
  private uploadPadded(a: Anim, l: number) {
    const gl = this.gl, p = a.pad >> l, L = this.levels[l], x = Math.max(0, (a.x >> l) - p), y = Math.max(0, (a.y >> l) - p);
    const w = Math.min(L.w, (a.x >> l) + (a.size >> l) + p) - x, h = Math.min(L.h, (a.y >> l) + (a.size >> l) + p) - y;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, L.w); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texSubImage2D(gl.TEXTURE_2D, l, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes[l]);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  }
  /** writes one mip level of a sprite into the copy of the atlas (and its edges into the room around it) */
  private store(a: Anim, l: number, d: ArrayLike<number> & { subarray(a: number, b: number): ArrayLike<number> }) {
    const dst = this.levels[l], s = a.size >> l, x = a.x >> l, y = a.y >> l;
    for (let r = 0; r < s; r++) dst.d.set(d.subarray(r * s * 4, (r + 1) * s * 4), ((y + r) * dst.w + x) * 4);
    if (a.pad > 0) this.padSprite(l, a.x, a.y, a.size, a.pad);
  }
  /** the room around a sprite at a level: its nearest edge texel in each place (the clamped sampler of SpriteContents' upload) */
  private padSprite(l: number, x0: number, y0: number, size: number, pad: number) {
    const p = pad >> l, s = size >> l; if (p < 1 || s < 1) return;
    const L = this.levels[l], w = L.w, h = L.h, d = L.d, x = x0 >> l, y = y0 >> l;
    for (let py = Math.max(0, y - p); py < Math.min(h, y + s + p); py++) {
      const sy = py < y ? y : py >= y + s ? y + s - 1 : py, inRow = py >= y && py < y + s;
      for (let px = Math.max(0, x - p); px < Math.min(w, x + s + p); px++) {
        if (inRow && px >= x && px < x + s) { px = x + s - 1; continue; }
        const sx = px < x ? x : px >= x + s ? x + s - 1 : px, from = (sy * w + sx) * 4, to = (py * w + px) * 4;
        d[to] = d[from]; d[to + 1] = d[from + 1]; d[to + 2] = d[from + 2]; d[to + 3] = d[from + 3];
      }
    }
  }
  private spriteCanvases = new Map<string, { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D; i: number; img: ImageData }>();
  /** the pixels of a sprite as they are now (an animated one at its current frame), on a canvas of its own (the portal overlay) */
  spriteImage(name: string): HTMLCanvasElement | null {
    let e = this.spriteCanvases.get(name);
    if (!e) {
      const i = this.info.names.indexOf(name); if (i < 0) return null;
      const s = this.info.size[i], c = document.createElement('canvas'); c.width = c.height = s;
      const ctx = c.getContext('2d')!; e = { c, ctx, i, img: ctx.createImageData(s, s) }; this.spriteCanvases.set(name, e);
    }
    const L = this.levels[0], x = this.info.x[e.i], y = this.info.y[e.i], s = this.info.size[e.i];
    for (let r = 0; r < s; r++) e.img.data.set(L.d.subarray(((y + r) * L.w + x) * 4, ((y + r) * L.w + x + s) * 4), r * s * 4);
    e.ctx.putImageData(e.img, 0, 0);
    return e.c;
  }
  /** SpriteContents.Ticker.tickAndUpload for every animated sprite; call once per game tick */
  /** the mipmap levels option: how many of the levels below the full size are used (0 to 4) */
  setMipLevels(n: number) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.min(MIPS, Math.max(0, Math.trunc(n))));
  }
  tick() {
    const gl = this.gl, block = this.block; gl.bindTexture(gl.TEXTURE_2D, this.tex);
    let x0 = 1 << 30, y0 = 1 << 30, x1 = 0, y1 = 0;
    const touch = (a: Anim) => { x0 = Math.min(x0, a.x - a.pad); y0 = Math.min(y0, a.y - a.pad); x1 = Math.max(x1, a.x + a.size + a.pad); y1 = Math.max(y1, a.y + a.size + a.pad); };
    for (const a of this.anims) {
      a.sub++;
      const cur = a.frames[a.frame];
      if (a.sub >= cur.time) {
        const old = cur.index; a.frame = (a.frame + 1) % a.frames.length; a.sub = 0;
        const nw = a.frames[a.frame].index;
        if (old !== nw) { if (block) { const chain = a.levels[nw]; for (let l = 0; l <= MIPS && chain[l].w >= 1; l++) this.store(a, l, chain[l].d); touch(a); } else this.put(a, a.levels[nw]); }
      } else if (a.interpolate) {
        const delta = 1 - a.sub / cur.time, i1 = cur.index, i2 = a.frames[(a.frame + 1) % a.frames.length].index;
        if (i1 === i2) continue;
        for (let l = 0; l <= MIPS; l++) {
          const A = a.levels[i1][l], B = a.levels[i2][l]; if (A.w < 1) break;
          const out = this.scratch[l], n = A.w * A.h * 4;
          for (let p = 0; p < n; p += 4) { out[p] = Math.trunc(delta * A.d[p] + (1 - delta) * B.d[p]); out[p + 1] = Math.trunc(delta * A.d[p + 1] + (1 - delta) * B.d[p + 1]); out[p + 2] = Math.trunc(delta * A.d[p + 2] + (1 - delta) * B.d[p + 2]); out[p + 3] = A.d[p + 3]; }
          if (block) this.store(a, l, out);
          else if (a.pad > 0) { this.store(a, l, out); this.uploadPadded(a, l); }
          else gl.texSubImage2D(gl.TEXTURE_2D, l, a.x >> l, a.y >> l, A.w, A.h, gl.RGBA, gl.UNSIGNED_BYTE, out.subarray(0, n));
        }
        if (block) touch(a);
      }
    }
    if (block && x1 > x0) {
      // the changed part of the block goes up straight from the copy of the atlas: one call per level
      for (let l = 0; l <= MIPS; l++) {
        const w = (x1 - x0) >> l, h = (y1 - y0) >> l; if (w < 1 || h < 1) break;
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.levels[l].w); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0 >> l); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0 >> l);
        gl.texSubImage2D(gl.TEXTURE_2D, l, x0 >> l, y0 >> l, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes[l]);
      }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
  }
}
