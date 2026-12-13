// An entity drawn into a screen: InventoryScreen.extractEntityInInventoryFollowsMouse and GuiEntityRenderer (a picture
// in picture: an orthographic view of the size of the box at the GUI scale, the ENTITY_IN_UI lights, full brightness).
// The models are emitted by the same code as in the world, into batches of their own, and drawn by a small WebGL
// context; the GUI copies the picture into its place, under the slots and tooltips that come after it.
import { res, entityUrl, dynamicTextures } from './resourcepacks';
import { program } from './gl';
import { EntityBatches, DECAL, NO_CULL, OV_NONE, OV_HURT, OV_WHITE, type EntityBatch, type ModelPart, type Sink } from './geom';
import { DynBatch, lightWord } from './dynamic';
import { trimTexture } from './armor';
import type { ItemStack } from '../game/items';
import { Pose, setLights, UI_L0, UI_L1 } from './pose';
import type { Game } from './game';
import type { Mob } from '../game/mobs/entity';

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aColor;
uniform vec2 uSize; out vec2 vUV; out vec4 vColor;
// CachedOrthoProjectionMatrixBuffer: x and y in pixels of the picture (y down), z from -1000 to 1000
void main() { gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, -aPos.z / 1000.0, 1.0); vUV = aUV; vColor = aColor; }`;
const FS = `#version 300 es
precision highp float; uniform sampler2D uTex; uniform vec4 uOverlay; in vec2 vUV; in vec4 vColor; out vec4 o;
// entity.fsh with ALPHA_CUTOUT 0.1; uOverlay.a is the share of the overlay colour
void main() { vec4 c = texture(uTex, vUV) * vColor; if (c.a < 0.1) discard; c.rgb = c.rgb * (1.0 - uOverlay.a) + uOverlay.rgb * uOverlay.a; o = vec4(c.rgb, 1.0); }`;

export class GuiEntity {
  readonly canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext | null = null; private uSize: WebGLUniformLocation | null = null; private uOverlay: WebGLUniformLocation | null = null;
  private buf: WebGLBuffer | null = null; private atlas: WebGLTexture | null = null;
  private texs = new Map<string, WebGLTexture | null>();
  private batches = new EntityBatches(); private items = new DynBatch();
  constructor(private atlasImg: HTMLImageElement | HTMLCanvasElement) {}
  private init(): WebGL2RenderingContext | null {
    if (this.gl) return this.gl;
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true }); if (!gl) return null;
    this.gl = gl;
    const prog = program(gl, VS, FS); gl.useProgram(prog);
    this.uSize = gl.getUniformLocation(prog, 'uSize'); this.uOverlay = gl.getUniformLocation(prog, 'uOverlay');
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    this.atlas = this.texture(this.atlasImg);
    const vao = gl.createVertexArray()!; gl.bindVertexArray(vao); this.buf = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    // the vertex words of a DynBatch: position, texture position, colour (four bytes), light
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 28, 20);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    return gl;
  }
  private texture(img: TexImageSource): WebGLTexture {
    const gl = this.gl!, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** an entity texture; drawn without it until it has loaded */
  private entityTex(name: string): WebGLTexture | null {
    const t = this.texs.get(name); if (t) return t;
    // (a texture the game made, a skin from a profile: there now, or not yet)
    if (name[0] === '$') {
      const d = dynamicTextures.get(name); if (!d || !this.gl) return null;
      const gl = this.gl, tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, d.w, d.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.texs.set(name, tex); return tex;
    }
    if (t === null) return null;
    this.texs.set(name, null);
    const img = new Image(); img.onload = () => this.texs.set(name, this.texture(img)); img.src = entityUrl(name);
    return null;
  }
  /** the textures let go and the atlas taken anew (the resource packs changed) */
  reloadTextures(atlasImg: HTMLImageElement | HTMLCanvasElement) {
    const gl = this.gl;
    if (gl) { for (const t of this.texs.values()) if (t) gl.deleteTexture(t); if (this.atlas) gl.deleteTexture(this.atlas); }
    this.texs.clear(); this.atlasImg = atlasImg;
    if (gl) this.atlas = this.texture(atlasImg);
  }
  /**
   * InventoryScreen.extractEntityInInventoryFollowsMouse: the picture of the box x0..x1, y0..y1 (GUI units) at `size` GUI
   * units a block, turned toward the mouse, of the player (`mob` null) or a mob. Returns the canvas with the picture, or null.
   */
  draw(g: Game, mob: Mob | null, x0: number, y0: number, x1: number, y1: number, size: number, offsetY: number, mouseX: number, mouseY: number, guiScale: number): HTMLCanvasElement | null {
    const gl = this.init(); if (!gl) return null;
    const W = (x1 - x0) * guiScale, H = (y1 - y0) * guiScale;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, xa = Math.atan((cx - mouseX) / 40), ya = Math.atan((cy - mouseY) / 40);
    // PictureInPictureRenderer.prepare, then GuiEntityRenderer.renderToTexture: the translation of half the box height
    // (and the offset), the turn upside down and the tilt toward the mouse
    const P = new Pose(), s = guiScale * size;
    P.translate(W / 2, H / 2, 0); P.scale(s, s, -s);
    P.translate(0, (mob ? mob.height : g.player.height) / 2 + offsetY, 0); P.rotate(2, 180); P.rotate(0, ya * 20);
    this.batches.reset(); this.items.reset();
    const turn = { m: P.m, bodyRot: 180 + xa * 20, headYaw: xa * 20, xRot: -ya * 20 }, old = setLights(UI_L0, UI_L1);
    try {
      if (!mob) g.avatar.draw(g, this.batches, this.items, 0, 0, 0, 1, -1, turn);
      else {
        // what a mob holds goes into the picture too
        const R = g.mobRenderer, keep = [R.held, R.ground, R.block] as const, items = this.items, batches = this.batches;
        R.held = (Q, id, left, light, variant) => g.hand.emitHeld(Q, items, batches, id, left, light, variant);
        R.ground = (Q, id, light, color) => g.hand.emitGround(Q, items, id, light, color);
        R.block = null;
        try { R.draw(mob, batches, 0, 0, 0, 1, -1, turn); } finally { [R.held, R.ground, R.block] = keep; }
      }
    } finally { setLights(old[0], old[1]); }
    this.present(gl, W, H);
    return this.canvas;
  }
  /**
   * SmithingScreen's preview: an armour stand without its base plate but with arms, turned (body 210 degrees) and tilted
   * (25 degrees) at 25 GUI units a block, that wears the result or else holds it in its left hand
   */
  drawArmorStand(g: Game, st: ItemStack | null, x0: number, y0: number, x1: number, y1: number, guiScale: number): HTMLCanvasElement | null {
    const gl = this.init(); if (!gl) return null;
    const W = (x1 - x0) * guiScale, H = (y1 - y0) * guiScale, M = g.entityModels;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.batches.reset(); this.items.reset();
    if (M.has('armor_stand#main')) {
      // GuiEntityRenderer with the translation (0, 1, 0) and the rotation XYZ (25, 0, 180); then ArmorStandRenderer.setupRotations
      // (180 - body rotation) and LivingEntityRenderer.submit
      const P = new Pose(), sc = guiScale * 25, old = setLights(UI_L0, UI_L1);
      P.translate(W / 2, H / 2, 0); P.scale(sc, sc, -sc); P.translate(0, 1, 0); P.rotate(0, 25); P.rotate(2, 180);
      P.rotate(1, 180 - 210); P.scale(-1, -1, 1); P.translate(0, -1.501, 0);
      try {
        const lw = lightWord(-1), s: Sink = { batch: this.batches.get('armorstand/armorstand', NO_CULL, OV_NONE), r: 1, g: 1, b: 1, a: 1, light: lw };
        const root = M.get('armor_stand#main'); root.resetAll(); poseStand(root);
        root.child('head').children.get('hat')!.visible = false; root.child('base_plate').visible = false;
        root.render(P, s);
        const eq = st ? g.itemData.get(st.id, 'equippable') : null, slot = eq?.slot as string | undefined;
        const layer = { head: ['helmet', 'humanoid'], chest: ['chestplate', 'humanoid'], legs: ['leggings', 'humanoid_leggings'], feet: ['boots', 'humanoid'] }[slot ?? ''];
        if (st && layer && eq?.asset_id && M.has('armor_stand#' + layer[0])) {
          // HumanoidArmorLayer: the piece on the armour model of its slot, its layers, then its trim
          const ar = M.get('armor_stand#' + layer[0]); ar.resetAll(); poseStand(ar);
          const asset = String(eq.asset_id).replace(/^minecraft:/, ''), type = layer[1];
          for (const l of g.assets.equipment?.[asset]?.[type] ?? []) {
            const c = l.dyeable ? st.color ?? l.dye ?? 0 : 0xffffff; if (l.dyeable && !c) continue;
            s.batch = this.batches.get('equipment/' + type + '/' + l.texture, NO_CULL, OV_NONE); s.r = ((c >> 16) & 255) / 255; s.g = ((c >> 8) & 255) / 255; s.b = (c & 255) / 255;
            ar.render(P, s);
          }
          const tt = trimTexture(g, st, asset, type);
          if (tt) { s.batch = this.batches.get(tt, NO_CULL, OV_NONE); s.r = s.g = s.b = 1; ar.render(P, s); }
        } else if (st) {
          // ItemInHandLayer: anything else in the left hand
          P.push(); root.transform(P); root.child('left_arm').transform(P);
          P.rotate(0, -90); P.rotate(1, 180); P.translate(-1 / 16, 2 / 16, -10 / 16);
          g.hand.emitHeld(P, this.items, this.batches, st.id, true, -1, -1, st);
          P.pop();
        }
      } finally { setLights(old[0], old[1]); }
    }
    this.present(gl, W, H);
    return this.canvas;
  }
  /** the batches drawn into the picture, the models first, then the items */
  private present(gl: WebGL2RenderingContext, W: number, H: number) {
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(this.uSize, W, H); gl.activeTexture(gl.TEXTURE0);
    // (no face culling: the picture mirrors along z, and the models are closed anyway)
    const draw = (b: DynBatch, tex: WebGLTexture | null, overlay: number) => {
      if (!b.count || !tex) return;
      if (overlay === OV_HURT) gl.uniform4f(this.uOverlay, 1, 0, 0, 1 - 178 / 255);
      else if (overlay >= OV_WHITE) gl.uniform4f(this.uOverlay, 1, 1, 1, 1 - Math.trunc((1 - ((overlay - OV_WHITE) / 15) * 0.75) * 255) / 255);
      else gl.uniform4f(this.uOverlay, 0, 0, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bufferData(gl.ARRAY_BUFFER, b.f.subarray(0, b.n), gl.STREAM_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, b.count);
    };
    for (const b of this.batches.list as EntityBatch[]) if (b.mode < DECAL) draw(b.batch, this.entityTex(b.tex), b.overlay);
    draw(this.items, this.atlas, 0);
  }
}
/** ArmorStandArmorModel.setupAnim with the stand's default pose (ArmorStand.DEFAULT_*_POSE), in degrees */
function poseStand(root: ModelPart) {
  const D = Math.PI / 180, set = (n: string, x: number, y: number, z: number) => { const p = root.children.get(n); if (p) { p.xRot = x * D; p.yRot = y * D; p.zRot = z * D; } };
  set('head', 0, 0, 0); set('body', 0, 0, 0); set('left_arm', -10, 0, -10); set('right_arm', -15, 0, 10); set('left_leg', -1, 0, -1); set('right_leg', 1, 0, 1);
  for (const n of ['right_body_stick', 'left_body_stick', 'shoulder_stick']) set(n, 0, 0, 0);
}
