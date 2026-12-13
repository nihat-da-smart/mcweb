// Item icons rendered from the real item/block models with the GUI display transform and GUI lighting.
import { res, entityUrl, dynamicTextures } from '../engine/resourcepacks';
import type { AssetsJson, DisplayTransform, StateModels } from '../shared/models';
import { program } from '../engine/gl';
import { stackTint, tintSig, patterned, modelId, type TintStack } from '../game/itemtint';
import { glintSettings } from '../engine/geom';

const COLS = 48;
type M3 = number[];
const mm = (a: M3, b: M3): M3 => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
const mv = (m: M3, v: number[]) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const rx = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const ry = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rz = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const D0 = norm([0.2, 1.0, -0.7]), D1 = norm([-0.2, 1.0, 0.7]);
// Lighting.ITEMS_3D and ITEMS_FLAT light directions
const POSE3D = mm([1, 0, 0, 0, -1, 0, 0, 0, 1], mm(mm(ry(1.0821041), rx(3.2375858)), mm(ry(-Math.PI / 8), rx((Math.PI * 3) / 4))));
const POSEFLAT = mm(ry(-Math.PI / 8), rx((Math.PI * 3) / 4));
const L3D = [mv(POSE3D, D0), mv(POSE3D, D1)], LFLAT = [mv(POSEFLAT, D0), mv(POSEFLAT, D1)];
const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aColor; out vec2 vUV; out vec4 vColor;
void main() { gl_Position = vec4(aPos, 1.0); vUV = aUV; vColor = aColor; }`;
const FS = `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 vUV; in vec4 vColor; out vec4 o;
void main() { vec4 c = texture(uTex, vUV) * vColor; if (c.a < 0.1) discard; o = c; }`;

export class Icons {
  sheet: HTMLCanvasElement; private g: CanvasRenderingContext2D; private index = new Map<string, number>(); private next = 0;
  private glc: HTMLCanvasElement; private gl: WebGL2RenderingContext; private buf: WebGLBuffer; private vao: WebGLVertexArrayObject;
  /** icon size in device pixels (16 GUI units at the current GUI scale) */
  size = 32;
  constructor(private assets: AssetsJson, private models: StateModels, atlasImg: HTMLImageElement | HTMLCanvasElement) {
    this.sheet = document.createElement('canvas');
    this.g = this.sheet.getContext('2d')!;
    this.glc = document.createElement('canvas');
    const gl = this.glc.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true })!; this.gl = gl;
    this.setScale(2);
    const prog = program(gl, VS, FS); gl.useProgram(prog);
    const tex = (this.atlasTex = gl.createTexture()!); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasImg);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    this.vao = gl.createVertexArray()!; this.buf = gl.createBuffer()!; gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 36, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 36, 20);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  /** the atlas taken anew and every icon drawn again (the resource packs changed) */
  reload(atlasImg: HTMLImageElement | HTMLCanvasElement) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasImg);
    for (const t of this.texs.values()) if (t) gl.deleteTexture(t);
    this.texs.clear(); this.waiting.clear(); this.dirty.clear(); this.glintImg = null;
    this.index.clear(); this.next = 0; this.g.clearRect(0, 0, this.sheet.width, this.sheet.height);
  }
  /** icons are rendered at the exact on-screen size, like the game does */
  setScale(guiScale: number) {
    const size = 16 * guiScale; if (size === this.size && this.sheet.width > 0 && this.next >= 0 && this.glc.width === size) return;
    this.size = size; this.index.clear(); this.next = 0;
    this.glc.width = size; this.glc.height = size;
    this.sheet.width = COLS * size; this.sheet.height = Math.ceil((Object.keys(this.assets.items ?? {}).length + 56) / COLS) * size;
  }
  /** the block entity model of an item with a special renderer (chests, banners, heads...), if there is one */
  special: ((id: string, st?: TintStack | null) => { tex: string; mode: number; quads: { p: number[]; uv: number[]; n: number[]; rgb: number[] }[] }[] | null) | null = null;
  private texs = new Map<string, WebGLTexture | null>(); private waiting = new Map<string, Set<string>>(); private dirty = new Set<string>(); private atlasTex!: WebGLTexture;
  /** an entity texture in the icon context; while it loads the icon is drawn without it and redrawn when it arrives */
  private entityTex(name: string, forId: string): WebGLTexture | null {
    const t = this.texs.get(name);
    if (t) return t;
    // (a texture the game made, a skin from a profile: there now, or not yet)
    if (name[0] === '$') {
      const d = dynamicTextures.get(name); if (!d) return null;
      const gl = this.gl, tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, d.w, d.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      this.texs.set(name, tex); return tex;
    }
    let w = this.waiting.get(name); if (!w) { w = new Set(); this.waiting.set(name, w); } w.add(forId);
    if (t === undefined) {
      this.texs.set(name, null);
      const img = new Image();
      img.onload = () => {
        const gl = this.gl, tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
        this.texs.set(name, tex);
        for (const id of this.waiting.get(name) ?? []) this.dirty.add(id);
        this.waiting.delete(name);
      };
      img.src = entityUrl(name);
    }
    return null;
  }
  /**
   * geometry of an item in model space after the display transform, grouped by texture (null: the block atlas):
   * pos3 (x right, y up, z toward viewer), uv2, rgba4 per vertex
   */
  build(id: string, ctx: 'gui' | 'fp' = 'gui', variant = -1, st: TintStack | null = null): { tex: string | null; blend: boolean; verts: number[] }[] {
    id = modelId(id, st, this.assets.items);
    const item = this.assets.items?.[id], out: number[] = [], groups: { tex: string | null; blend: boolean; verts: number[] }[] = [{ tex: null, blend: false, verts: out }]; if (!item) return groups;
    const atlas = this.assets.atlas;
    // the icon has a model of its own for some items (a trident lies flat), items in use show how far along they are, and a
    // loaded crossbow shows what it holds (variants -3 and -4)
    const loaded = variant === -3 ? item.charged?.arrow : variant === -4 ? item.charged?.rocket : undefined;
    // (trimmed armour shows its trim: SelectItemModel on trim_material)
    const trimmed = st?.trim ? item.trims?.[st.trim.material] : undefined;
    // (the properties of the block it places: SelectItemModel on block_state)
    const byState = st?.blockState && item.blockStates ? item.blockStates.cases[st.blockState[item.blockStates.prop]] : undefined;
    // (an open bundle's back and front: variants -6 and -7)
    const open = variant === -6 ? item.bundleOpen?.back : variant === -7 ? item.bundleOpen?.front : undefined;
    for (const part of (variant <= -100 ? item.frames?.[-100 - variant] ?? [] : open ?? (variant >= 0 && item.using?.[variant] ? item.using[variant].parts : loaded ?? trimmed ?? byState ?? (ctx === 'gui' ? item.gui ?? item.parts : item.parts)))) {
      const model = this.assets.models[part.model]; if (!model) continue;
      const d: DisplayTransform = (ctx === 'gui' ? model.gui : model.fp) ?? { r: [0, 0, 0], t: [0, 0, 0], s: [1, 1, 1] };
      const R = mm(rx((d.r[0] * Math.PI) / 180), mm(ry((d.r[1] * Math.PI) / 180), rz((d.r[2] * Math.PI) / 180)));
      const lights = model.side === false ? LFLAT : L3D, sh = part.shift ?? [0, 0, 0];
      const tr = (p: number[]) => { const q = mv(R, [(p[0] + sh[0] - 0.5) * d.s[0], (p[1] + sh[1] - 0.5) * d.s[1], (p[2] + sh[2] - 0.5) * d.s[2]]); return [q[0] + d.t[0] / 16, q[1] + d.t[1] / 16, q[2] + d.t[2] / 16]; };
      const tintOf = (i: number) => {
        const own = stackTint(part.kinds?.[i], st), c = own >= 0 ? own : i >= 0 && i < part.tints.length ? part.tints[i] : -1;
        return c < 0 ? [1, 1, 1] : [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
      };
      const emit = (P: number[][], UV: number[][], n: number[], col: number[], to: number[] = out) => {
        const nv = mv(R, n), nn = [nv[0], -nv[1], nv[2]];
        const l = ctx === 'gui' ? Math.min(1, (Math.max(0, lights[0][0] * nn[0] + lights[0][1] * nn[1] + lights[0][2] * nn[2]) + Math.max(0, lights[1][0] * nn[0] + lights[1][1] * nn[1] + lights[1][2] * nn[2])) * 0.6 + 0.4) : 1;
        for (const k of [0, 1, 2, 0, 2, 3]) { const p = tr(P[k]); to.push(p[0], p[1], p[2], UV[k][0], UV[k][1], col[0] * l, col[1] * l, col[2] * l, 1); }
      };
      const sp = part.special && this.special ? this.special(id, st) : null;
      if (sp) {
        for (const grp of sp) {
          const verts: number[] = []; groups.push({ tex: grp.tex, blend: grp.mode === 2, verts });
          for (const q of grp.quads) emit([0, 1, 2, 3].map((i) => [q.p[i * 3], q.p[i * 3 + 1], q.p[i * 3 + 2]]), [0, 1, 2, 3].map((i) => [q.uv[i * 2], q.uv[i * 2 + 1]]), q.n, q.rgb, verts);
        }
        continue;
      }
      if (model.layers && model.layers.length) {
        model.layers.forEach((layer, li) => {
          const ti = this.models.modelTex(layer); if (ti < 0) return;
          const u0 = atlas.x[ti] / atlas.width, v0 = atlas.y[ti] / atlas.height, u1 = (atlas.x[ti] + atlas.size[ti]) / atlas.width, v1 = (atlas.y[ti] + atlas.size[ti]) / atlas.height, z = 0.5 + li * 0.001;
          emit([[0, 1, z], [0, 0, z], [1, 0, z], [1, 1, z]], [[u0, v0], [u0, v1], [u1, v1], [u1, v0]], [0, 0, 1], tintOf(li));
        });
      } else if (model.elements.length) {
        const baked = this.models.bake({ model: part.model, x: 0, y: 0, uvlock: false, weight: 1 });
        for (const q of baked.quads) {
          const P = [0, 1, 2, 3].map((i) => [q.p[i * 3], q.p[i * 3 + 1], q.p[i * 3 + 2]]), UV = [0, 1, 2, 3].map((i) => [q.uv[i * 2], q.uv[i * 2 + 1]]);
          const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
          emit(P, UV, norm([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]), tintOf(q.tint));
        }
      } else if (model.particle || part.special) {
        const ti = this.models.tex(model.particle ?? ''); if (ti < 0) continue;
        const u0 = atlas.x[ti] / atlas.width, v0 = atlas.y[ti] / atlas.height, u1 = (atlas.x[ti] + atlas.size[ti]) / atlas.width, v1 = (atlas.y[ti] + atlas.size[ti]) / atlas.height;
        const R0 = mm(rx((30 * Math.PI) / 180), ry((225 * Math.PI) / 180));
        const cube: number[][][] = [[[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]], [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]]];
        const ns = [[0, 1, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];
        cube.forEach((P, fi) => {
          const nv = mv(R0, ns[fi]), nn = [nv[0], -nv[1], nv[2]], l = Math.min(1, (Math.max(0, L3D[0][0] * nn[0] + L3D[0][1] * nn[1] + L3D[0][2] * nn[2]) + Math.max(0, L3D[1][0] * nn[0] + L3D[1][1] * nn[1] + L3D[1][2] * nn[2])) * 0.6 + 0.4);
          const UV = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
          for (const k of [0, 1, 2, 0, 2, 3]) { const q = mv(R0, [(P[k][0] - 0.5) * 0.625, (P[k][1] - 0.5) * 0.625, (P[k][2] - 0.5) * 0.625]); out.push(q[0], q[1], q[2], UV[k][0], UV[k][1], l, l, l, 1); }
        });
      }
    }
    return groups;
  }
  /** returns the cell (source x, y) of an item icon on the sheet, rendering it on first use; `variant`: the look of an item in use */
  cell(id: string, variant = -1, st: TintStack | null = null): [number, number] {
    id = modelId(id, st, this.assets.items);
    // stacks whose tints come from them (potions, dyed leather, firework stars) have icons of their own
    const item = this.assets.items?.[id], tinted = !!st && (!!item?.parts.some((p) => p.kinds) || (!!st.trim && !!item?.trims) || patterned(id, st)), key = (variant === -1 ? id : id + '@' + variant) + (tinted ? '#' + tintSig(st) : '');
    let i = this.index.get(key);
    // (an icon is drawn again once a texture it waited for has loaded)
    if (i === undefined || this.dirty.has(key)) {
      if (i === undefined) { i = this.next++; this.index.set(key, i); this.grow(); }
      this.dirty.delete(key);
      const gl = this.gl, SIZE = this.size;
      gl.viewport(0, 0, SIZE, SIZE); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      for (const grp of this.build(id, 'gui', variant, tinted ? st : null)) {
        const geo = grp.verts, n = geo.length / 9; if (!n) continue;
        const tex = grp.tex === null ? this.atlasTex : this.entityTex(grp.tex, key); if (!tex) continue;
        // model space -> clip: one model unit is 16 GUI pixels, the icon is 16 pixels wide
        for (let k = 0; k < geo.length; k += 9) { geo[k] *= 2; geo[k + 1] *= 2; geo[k + 2] *= -0.5; }
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geo), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, n);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      this.g.clearRect((i % COLS) * SIZE, Math.floor(i / COLS) * SIZE, SIZE, SIZE);
      this.g.drawImage(this.glc, (i % COLS) * SIZE, Math.floor(i / COLS) * SIZE);
    }
    return [(i % COLS) * this.size, Math.floor(i / COLS) * this.size];
  }
  /** more icons than the sheet has room for: it grows by rows, keeping what is on it */
  private grow() {
    const rows = Math.ceil(this.next / COLS) * this.size;
    if (rows <= this.sheet.height) return;
    const old = document.createElement('canvas'); old.width = this.sheet.width; old.height = this.sheet.height; old.getContext('2d')!.drawImage(this.sheet, 0, 0);
    this.sheet.height = rows + 8 * this.size; this.g.drawImage(old, 0, 0);
  }
  draw(ctx: CanvasRenderingContext2D, id: string, x: number, y: number, size = 16, variant = -1, st: TintStack | null = null) { const c = this.cell(id, variant, st); ctx.drawImage(this.sheet, c[0], c[1], this.size, this.size, x, y, size, size); }
  private glintImg: HTMLImageElement | null = null; private glintCanvas: HTMLCanvasElement | null = null;
  /**
   * RenderTypes.glint over an item in the GUI: the purple shimmer of enchanted_glint_item.png, turned 10 degrees and drifting
   * (RenderStateShard.setupGlintTexturing at the default glint speed), kept to the item's own pixels and added on top
   */
  drawGlint(ctx: CanvasRenderingContext2D, id: string, x: number, y: number, size = 16, variant = -1, st: TintStack | null = null) {
    if (!this.glintImg) { this.glintImg = new Image(); this.glintImg.src = res('enchanted_glint_item.png'); }
    const im = this.glintImg; if (!im.complete || !im.naturalWidth) return;
    const c = this.cell(id, variant, st), S = this.size, gc = (this.glintCanvas ??= document.createElement('canvas'));
    if (gc.width !== S) { gc.width = S; gc.height = S; }
    const g = gc.getContext('2d')!, ms = Math.floor(performance.now() * glintSettings.speed * 8), u = (ms % 110000) / 110000, v = (ms % 30000) / 30000;
    g.globalCompositeOperation = 'source-over'; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, S, S);
    // the texture twice as wide as the item, tiled, moved by the two scroll offsets and turned
    const T = S * 2;
    g.translate(S / 2, S / 2); g.rotate(Math.PI / 18); g.translate(-S / 2 - u * T, -S / 2 + v * T);
    for (let ty = -2; ty <= 2; ty++) for (let tx = -2; tx <= 2; tx++) g.drawImage(im, tx * T, ty * T, T, T);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in'; g.drawImage(this.sheet, c[0], c[1], S, S, 0, 0, S, S);
    const op = ctx.globalCompositeOperation, a = ctx.globalAlpha;
    // (the glint strength option: at its default three quarters this is 0.6)
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a * 0.8 * glintSettings.strength; ctx.drawImage(gc, 0, 0, S, S, x, y, size, size);
    ctx.globalCompositeOperation = op; ctx.globalAlpha = a;
  }
}
