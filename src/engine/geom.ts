// Entity model geometry: the part trees of the client's model layers (public/models.json, written by tools/java/ModelDump)
// baked like ModelPart.Cube / ModelPart.Polygon and drawn through a pose stack like ModelPart.render.
// Output goes to per texture batches in the terrain vertex format (camera relative positions, shaded like the entity shader).
import { DynBatch } from './dynamic';
import { Pose, diffuse } from './pose';

export interface PartJson { p: number[]; c?: number[][]; k?: Record<string, PartJson>; }
export interface LayerJson { w: number; h: number; root: PartJson; }
export type ModelsJson = Record<string, LayerJson>;

/** four corners (x y z in model units, u v in 0..1) and the face normal */
interface Polygon { v: Float32Array; nx: number; ny: number; nz: number; }

// Direction ordinals: down, up, north, south, west, east
const NORMALS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

/** ModelPart.Cube: [texU, texV, x, y, z, w, h, d, growX, growY, growZ, mirror, texScaleU, texScaleV, faces] */
function bakeCube(c: number[], texW: number, texH: number, out: Polygon[]) {
  const texU = c[0], texV = c[1], w = c[5], h = c[6], d = c[7], mirror = c[11] !== 0, tw = texW * c[12], th = texH * c[13], faces = c[14];
  let minX = c[2] - c[8], maxX = c[2] + w + c[8];
  const minY = c[3] - c[9], minZ = c[4] - c[10], maxY = c[3] + h + c[9], maxZ = c[4] + d + c[10];
  if (mirror) { const t = maxX; maxX = minX; minX = t; }
  const t0 = [minX, minY, minZ], t1 = [maxX, minY, minZ], t2 = [maxX, maxY, minZ], t3 = [minX, maxY, minZ];
  const l0 = [minX, minY, maxZ], l1 = [maxX, minY, maxZ], l2 = [maxX, maxY, maxZ], l3 = [minX, maxY, maxZ];
  const u0 = texU, u1 = texU + d, u2 = texU + d + w, u22 = texU + d + w + w, u3 = texU + d + w + d, u4 = texU + d + w + d + w, v0 = texV, v1 = texV + d, v2 = texV + d + h;
  // Polygon(vertices, u0, v0, u1, v1): the corners get (u1, v0) (u0, v0) (u0, v1) (u1, v1); a mirrored cube reverses them and flips x normals
  const poly = (dir: number, vs: number[][], pu0: number, pv0: number, pu1: number, pv1: number) => {
    if (!(faces & (1 << dir))) return;
    const uv = [[pu1 / tw, pv0 / th], [pu0 / tw, pv0 / th], [pu0 / tw, pv1 / th], [pu1 / tw, pv1 / th]];
    const order = mirror ? [3, 2, 1, 0] : [0, 1, 2, 3], v = new Float32Array(20);
    for (let i = 0; i < 4; i++) { const k = order[i], p = vs[k]; v[i * 5] = p[0]; v[i * 5 + 1] = p[1]; v[i * 5 + 2] = p[2]; v[i * 5 + 3] = uv[k][0]; v[i * 5 + 4] = uv[k][1]; }
    const n = NORMALS[mirror && dir >= 4 ? dir ^ 1 : dir];
    out.push({ v, nx: n[0], ny: n[1], nz: n[2] });
  };
  poly(0, [l1, l0, t0, t1], u1, v0, u2, v1);
  poly(1, [t2, t3, l3, l2], u2, v1, u22, v0);
  poly(4, [t0, l0, l3, t3], u0, v1, u1, v2);
  poly(2, [t1, t0, t3, t2], u1, v1, u2, v2);
  poly(5, [l1, t1, t2, l2], u2, v1, u3, v2);
  poly(3, [l0, l1, l2, l3], u3, v1, u4, v2);
}

/** a transformed polygon kept for later (item models): corners in block units, texture coordinates, normal and tint */
export interface CapturedQuad { p: number[]; uv: number[]; n: number[]; rgb: number[]; }
/** where the polygons of a draw go: a batch, a tint and the light of the position; with `capture` they are collected unlit instead */
export interface Sink { batch: DynBatch; r: number; g: number; b: number; a: number; light: number; capture?: CapturedQuad[] | null; /** no shading by the normal (emissive layers) */ flat?: boolean; /** a shift of the texture (RenderTypes.energySwirl) */ du?: number; dv?: number; /** a texture matrix (the glint): u' = m0 u + m1 v + m2, v' = m3 u + m4 v + m5 */ uvm?: number[] | null; }

export class ModelPart {
  x = 0; y = 0; z = 0; xRot = 0; yRot = 0; zRot = 0; xScale = 1; yScale = 1; zScale = 1; visible = true; skipDraw = false;
  /** ModelPart.rotateBy: a rotation (quaternion x, y, z, w) after the angles */
  quat: number[] | null = null;
  children = new Map<string, ModelPart>(); polys: Polygon[] = []; private initial: number[];
  /** ModelPart.Cube's corners, without the growth (for StuckInBodyLayer) */
  cubes: number[][] = [];
  constructor(j: PartJson, texW: number, texH: number) {
    this.initial = j.p;
    if (j.c) for (const c of j.c) { bakeCube(c, texW, texH, this.polys); this.cubes.push([c[2], c[3], c[4], c[2] + c[5], c[3] + c[6], c[4] + c[7]]); }
    if (j.k) for (const name in j.k) this.children.set(name, new ModelPart(j.k[name], texW, texH));
    this.resetPose();
  }
  child(name: string): ModelPart { const c = this.children.get(name); if (!c) throw new Error("Can't find part " + name); return c; }
  resetPose() { this.quat = null; const p = this.initial; this.x = p[0]; this.y = p[1]; this.z = p[2]; this.xRot = p[3]; this.yRot = p[4]; this.zRot = p[5]; this.xScale = p[6] ?? 1; this.yScale = p[7] ?? 1; this.zScale = p[8] ?? 1; }
  /** Model.resetPose: this part and everything below it */
  resetAll() { this.resetPose(); for (const c of this.children.values()) c.resetAll(); }
  /** ModelPart.translateAndRotate */
  transform(pose: Pose) {
    pose.translate(this.x / 16, this.y / 16, this.z / 16);
    if (this.xRot !== 0 || this.yRot !== 0 || this.zRot !== 0) { pose.rotateRad(2, this.zRot); pose.rotateRad(1, this.yRot); pose.rotateRad(0, this.xRot); }
    if (this.quat) pose.mul(quatMatrix(this.quat));
    if (this.xScale !== 1 || this.yScale !== 1 || this.zScale !== 1) pose.scale(this.xScale, this.yScale, this.zScale);
  }
  render(pose: Pose, out: Sink) {
    if (!this.visible || (!this.polys.length && !this.children.size)) return;
    pose.push(); this.transform(pose);
    if (!this.skipDraw) emit(this.polys, pose, out);
    for (const c of this.children.values()) c.render(pose, out);
    pose.pop();
  }
}

/** the rotation matrix of a quaternion (x, y, z, w), column major */
export function quatMatrix(q: number[]): number[] {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
}
/** Quaternionf.mul: a then b */
export function quatMul(a: number[], b: number[]): number[] {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
/** a rotation of an angle (radians) about an axis of length one, as a quaternion */
export const quatAxis = (a: number, x: number, y: number, z: number): number[] => { const s = Math.sin(a / 2); return [x * s, y * s, z * s, Math.cos(a / 2)]; };

/** ModelPart.Cube.compile: positions through the pose, one brightness per polygon from its transformed normal */
export function emit(polys: Polygon[], pose: Pose, out: Sink) {
  const m = pose.m, b = out.batch, a = Math.round(out.a * 255) << 24;
  if (out.capture) {
    for (const p of polys) {
      const v = p.v, q: CapturedQuad = { p: [], uv: [], n: pose.normal(p.nx, p.ny, p.nz), rgb: [out.r, out.g, out.b] };
      for (let i = 0; i < 4; i++) {
        const x = v[i * 5] / 16, y = v[i * 5 + 1] / 16, z = v[i * 5 + 2] / 16;
        q.p.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]); q.uv.push(v[i * 5 + 3], v[i * 5 + 4]);
      }
      out.capture.push(q);
    }
    return;
  }
  for (const p of polys) {
    let l = 255;
    if (!out.flat) { const n = pose.normal(p.nx, p.ny, p.nz); l = diffuse(n[0], n[1], n[2]) * 255; }
    const col = (a | (Math.min(255, Math.round(out.b * l)) << 16) | (Math.min(255, Math.round(out.g * l)) << 8) | Math.min(255, Math.round(out.r * l))) >>> 0;
    const v = p.v, q = SCRATCH;
    for (let i = 0; i < 4; i++) {
      const x = v[i * 5] / 16, y = v[i * 5 + 1] / 16, z = v[i * 5 + 2] / 16;
      q[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; q[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; q[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    const du = out.du ?? 0, dv = out.dv ?? 0, uvm = out.uvm;
    if (uvm) for (const i of QUAD) { const u = v[i * 5 + 3], w = v[i * 5 + 4]; b.vert(q[i * 3], q[i * 3 + 1], q[i * 3 + 2], uvm[0] * u + uvm[1] * w + uvm[2], uvm[3] * u + uvm[4] * w + uvm[5], col, out.light); }
    else for (const i of QUAD) b.vert(q[i * 3], q[i * 3 + 1], q[i * 3 + 2], v[i * 5 + 3] + du, v[i * 5 + 4] + dv, col, out.light);
  }
}
const SCRATCH = new Float64Array(12), QUAD = [0, 1, 2, 0, 2, 3];

/** EntityModelSet: bakes layers on first use */
export class ModelSet {
  private baked = new Map<string, ModelPart>();
  constructor(private json: ModelsJson) {}
  has(layer: string): boolean { return layer in this.json; }
  /** a fresh root for a layer ("chest#main") */
  bake(layer: string): ModelPart { const j = this.json[layer]; if (!j) throw new Error('no model layer ' + layer); return new ModelPart(j.root, j.w, j.h); }
  /** the shared root of a layer */
  get(layer: string): ModelPart { let r = this.baked.get(layer); if (!r) { r = this.bake(layer); this.baked.set(layer, r); } return r; }
}

/** per frame batches keyed by texture and draw mode */
export interface EntityBatch { tex: string; mode: number; overlay: number; batch: DynBatch; /** SubmitNodeCollector.order: drawn before (lower) or after the rest of its mode */ order: number; }
/** draw modes: cutout with back face culling, cutout without, blended decal drawn over what is already there */
export const CULL = 0, NO_CULL = 1, DECAL = 2;
/** the blob shadows under entities: blended like a decal and pulled towards the camera so they do not fight with the ground */
export const SHADOW = 3;
/** EnergySwirlLayer (a charged creeper): light added over the model, through a texture that repeats */
export const SWIRL = 4;
/** translucent particles (SingleQuadParticle.Layer.TRANSLUCENT): blended, and like the game's particles they write depth */
export const PARTICLE = 5;
/** the end portal and gateway effect (RenderPipelines.END_PORTAL and END_GATEWAY: 15 and 16 layers of stars, in screen space) */
export const END_PORTAL = 6, END_GATEWAY = 7;
/** RenderTypes.dragonRays: coloured triangles added to what is there (the dying dragon's light) */
export const RAYS = 8;
/** Font.DisplayMode.SEE_THROUGH (name tags seen through what is in the way): blended, no depth test; then NAME, the same name
 * where nothing hides it (Font.DisplayMode.NORMAL) */
export const SEE_THROUGH = 9, NAME = 10;
/**
 * RenderTypes.glint, entityGlint and armorEntityGlint: the shimmer of an enchanted item added over what is already drawn
 * (GLINT_TRANSPARENCY: the colour times itself, added; no light map; the same depth as the item)
 */
export const GLINT = 11;
/** RenderTypes.waterMask: depth and no colour (a boat's water patch keeps the water out of the boat), after everything else */
export const WATER_MASK = 12;
/** the textures of the shimmer (textures/misc), for items and for what is worn */
export const GLINT_ITEM = '%enchanted_glint_item', GLINT_ARMOR = '%enchanted_glint_armor';
/** Options.glintStrength and glintSpeed (set by the options) */
export const glintSettings = { strength: 0.75, speed: 0.5 };
/**
 * TextureTransform.setupGlintTexturing: the texture matrix of the shimmer at a scale (8 for items, 0.5 for entity models,
 * 0.16 for armour) at a time in milliseconds, as [m0..m5] with u' = m0 u + m1 v + m2, v' = m3 u + m4 v + m5
 */
export function glintMatrix(scale: number, ms: number): number[] {
  const t = Math.floor(ms * glintSettings.speed * 8), o0 = Math.fround((t % 110000) / 110000), o1 = Math.fround((t % 30000) / 30000);
  const c = Math.cos(Math.PI / 18), sn = Math.sin(Math.PI / 18);
  // translation(-o0, o1) then rotateZ(10 degrees) then scale
  return [c * scale, -sn * scale, -o0, sn * scale, c * scale, o1];
}
/** OverlayTexture cells: none, the red of a hurt mob, and white at u = 0..15 (a creeper about to blow) as WHITE + u */
export const OV_NONE = 0, OV_HURT = 1, OV_WHITE = 2;
export class EntityBatches {
  private map = new Map<string, EntityBatch>(); list: EntityBatch[] = [];
  reset() { for (const b of this.list) b.batch.reset(); }
  get(tex: string, mode: number, overlay = 0, order = 0): DynBatch {
    const key = mode + ':' + overlay + ':' + order + tex; let b = this.map.get(key);
    if (!b) { b = { tex, mode, overlay, batch: new DynBatch(), order }; this.map.set(key, b); this.list.push(b); this.list.sort((p, q) => p.mode - q.mode || p.order - q.order); }
    return b.batch;
  }
}
