// Display entities (block, item and text displays), interactions and markers (Display, Interaction, Marker): entities only
// there to be seen, to be clicked or to keep data. A display draws its block, item or text through its transformation
// (translation, left rotation, scale, right rotation) turned to its billboard, eased from the last transformation over its
// interpolation duration; a move eases over its teleport duration. An interaction is an invisible box that keeps who last
// hit it and who last used it; a marker keeps nothing but its data.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import type { EntityBatches } from '../engine/geom';
import { SHADOW, SEE_THROUGH } from '../engine/geom';
import { Pose } from '../engine/pose';
import { lightWord } from '../engine/dynamic';
import { drawShadow } from '../engine/mobrender';
import { WorldText } from '../engine/worldtext';
import { splitLines } from '../ui/book';
import type { Tag } from './cmd/tag';

export const DISPLAY_TYPES = ['block_display', 'item_display', 'text_display', 'interaction', 'marker'] as const;
export type DisplayType = (typeof DISPLAY_TYPES)[number];
export const isDisplayType = (t: string): t is DisplayType => (DISPLAY_TYPES as readonly string[]).includes(t);
/** Display.BillboardConstraints, ItemDisplayContext and TextDisplay.Align by id */
export const BILLBOARDS = ['fixed', 'vertical', 'horizontal', 'center'];
export const ITEM_CONTEXTS = ['none', 'thirdperson_lefthand', 'thirdperson_righthand', 'firstperson_lefthand', 'firstperson_righthand', 'head', 'gui', 'ground', 'fixed', 'on_shelf'];
export const ALIGNS = ['center', 'left', 'right'];

export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];
/** com.mojang.math.Transformation as its parts (a matrix given whole is taken apart, MatrixUtil.svdDecompose) */
export interface Transform { t: V3; l: Q4; s: V3; r: Q4 }
export const identity = (): Transform => ({ t: [0, 0, 0], l: [0, 0, 0, 1], s: [1, 1, 1], r: [0, 0, 0, 1] });
const f = Math.fround;

// ---------------- the maths of JOML the transformations take
/** Matrix4f.rotate(Quaternionfc) as a column major matrix */
function quatMat(q: Q4): number[] {
  const [x, y, z, w] = q, w2 = w * w, x2 = x * x, y2 = y * y, z2 = z * z, zw = z * w, xy = x * y, xz = x * z, yw = y * w, yz = y * z, xw = x * w;
  return [w2 + x2 - z2 - y2, xy + zw + zw + xy, xz - yw + xz - yw, 0, -zw + xy - zw + xy, y2 - z2 + w2 - x2, yz + yz + xw + xw, 0, yw + xz + xz + yw, yz + yz - xw - xw, z2 - y2 - x2 + w2, 0, 0, 0, 0, 1];
}
function mul(a: number[], b: number[]): number[] {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
/** Transformation.compose: translated, turned by the left rotation, scaled, turned by the right one */
export function transformMatrix(tr: Transform): number[] {
  let m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tr.t[0], tr.t[1], tr.t[2], 1];
  m = mul(m, quatMat(tr.l));
  m = mul(m, [tr.s[0], 0, 0, 0, 0, tr.s[1], 0, 0, 0, 0, tr.s[2], 0, 0, 0, 0, 1]);
  return mul(m, quatMat(tr.r));
}
/** Quaternionf.slerp */
function slerp(a: Q4, b: Q4, t: number): Q4 {
  const cosom = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], abs = Math.abs(cosom);
  let s0: number, s1: number;
  if (1 - abs > 1e-6) {
    const sinSqr = 1 - abs * abs, sinom = 1 / Math.sqrt(sinSqr), omega = Math.atan2(sinSqr * sinom, abs);
    s0 = Math.sin((1 - t) * omega) * sinom; s1 = Math.sin(t * omega) * sinom;
  } else { s0 = 1 - t; s1 = t; }
  if (cosom < 0) s1 = -s1;
  return [f(s0 * a[0] + s1 * b[0]), f(s0 * a[1] + s1 * b[1]), f(s0 * a[2] + s1 * b[2]), f(s0 * a[3] + s1 * b[3])];
}
const lerp3 = (a: V3, b: V3, t: number): V3 => [f(a[0] + (b[0] - a[0]) * t), f(a[1] + (b[1] - a[1]) * t), f(a[2] + (b[2] - a[2]) * t)];
/** Transformation.slerp */
const slerpTransform = (a: Transform, b: Transform, t: number): Transform => ({ t: lerp3(a.t, b.t, t), l: slerp(a.l, b.l, t), s: lerp3(a.s, b.s, t), r: slerp(a.r, b.r, t) });
/** Quaternionf(AxisAngle4f): the angle kept within a turn, the axis as given */
export function axisAngle(angle: number, x: number, y: number, z: number): Q4 {
  const tau = Math.PI * 2, a = f((angle < 0 ? tau + (angle % tau) : angle) % tau), s = Math.sin(a * 0.5);
  return [f(x * s), f(y * s), f(z * s), f(Math.cos(a * 0.5))];
}
/** Quaternionf.normalize */
export function normalizeQ(q: Q4): Q4 { const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]); return l ? [f(q[0] / l), f(q[1] / l), f(q[2] / l), f(q[3] / l)] : q; }
/**
 * MatrixUtil.svdDecompose for an affine matrix (row major, as the 16 floats of the data give it): the translation, then the
 * upper 3 x 3 taken apart as left rotation x scale x right rotation (Jacobi sweeps over its normal matrix)
 */
export function decompose(rowMajor: number[]): Transform {
  const t: V3 = [f(rowMajor[3]), f(rowMajor[7]), f(rowMajor[11])];
  const A = [[rowMajor[0], rowMajor[1], rowMajor[2]], [rowMajor[4], rowMajor[5], rowMajor[6]], [rowMajor[8], rowMajor[9], rowMajor[10]]];
  // AtA = V S^2 V^t
  const S = [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[0][i] * A[0][j] + A[1][i] * A[1][j] + A[2][i] * A[2][j]));
  let V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      off += Math.abs(S[p][q]);
      if (Math.abs(S[p][q]) < 1e-12) continue;
      const theta = (S[q][q] - S[p][p]) / (2 * S[p][q]), tt = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(tt * tt + 1), s = tt * c;
      for (let k = 0; k < 3; k++) { const a = S[k][p], b = S[k][q]; S[k][p] = c * a - s * b; S[k][q] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = S[p][k], b = S[q][k]; S[p][k] = c * a - s * b; S[q][k] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
    }
    if (off < 1e-12) break;
  }
  const sv = [0, 1, 2].map((i) => Math.sqrt(Math.max(0, S[i][i])));
  // U = A V S^-1 (a column that has no length is made from the others)
  const AV = [0, 1, 2].map((r) => [0, 1, 2].map((c) => A[r][0] * V[0][c] + A[r][1] * V[1][c] + A[r][2] * V[2][c]));
  const U = [0, 1, 2].map((r) => [0, 1, 2].map((c) => (sv[c] > 1e-12 ? AV[r][c] / sv[c] : r === c ? 1 : 0)));
  // proper rotations both: a reflection goes into the scale
  const det = (M: number[][]) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  if (det(V) < 0) for (let r = 0; r < 3; r++) V[r][2] = -V[r][2];
  if (det(U) < 0) { for (let r = 0; r < 3; r++) U[r][2] = -U[r][2]; sv[2] = -sv[2]; }
  const quat = (M: number[][]): Q4 => {
    const tr = M[0][0] + M[1][1] + M[2][2];
    let q: Q4;
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(M[2][1] - M[1][2]) / s, (M[0][2] - M[2][0]) / s, (M[1][0] - M[0][1]) / s, s / 4]; }
    else if (M[0][0] > M[1][1] && M[0][0] > M[2][2]) { const s = Math.sqrt(1 + M[0][0] - M[1][1] - M[2][2]) * 2; q = [s / 4, (M[0][1] + M[1][0]) / s, (M[0][2] + M[2][0]) / s, (M[2][1] - M[1][2]) / s]; }
    else if (M[1][1] > M[2][2]) { const s = Math.sqrt(1 + M[1][1] - M[0][0] - M[2][2]) * 2; q = [(M[0][1] + M[1][0]) / s, s / 4, (M[1][2] + M[2][1]) / s, (M[0][2] - M[2][0]) / s]; }
    else { const s = Math.sqrt(1 + M[2][2] - M[0][0] - M[1][1]) * 2; q = [(M[0][2] + M[2][0]) / s, (M[1][2] + M[2][1]) / s, s / 4, (M[1][0] - M[0][1]) / s]; }
    return normalizeQ(q);
  };
  const Vt = [0, 1, 2].map((r) => [0, 1, 2].map((c) => V[c][r]));
  return { t, l: quat(U), s: [f(sv[0]), f(sv[1]), f(sv[2])], r: quat(Vt) };
}

/** a player's hit or use of an interaction (Interaction.PlayerAction) */
export interface PlayerAction { player: string; timestamp: bigint }
/** Display.RenderState and the text's (TextDisplay.TextRenderState): what it draws, eased from what it drew before */
interface RenderState {
  from: Transform | null; to: Transform; billboard: number; brightness: number; sr: [number, number]; ss: [number, number]; glow: number;
  state: number; item: ItemStack | null; ctx: number;
  text: string; lineWidth: number; op: [number, number]; bg: [number, number]; flags: number;
}

export class Display {
  x = 0; y = 0; z = 0; yRot = 0; xRot = 0;
  /** where it is drawn: moving to x, y, z over teleport_duration ticks (LinearInterpolationHandler), and where it was a tick ago */
  cx = 0; cy = 0; cz = 0; cyRot = 0; cxRot = 0; cxo = 0; cyo = 0; czo = 0; cyRotO = 0; cxRotO = 0; steps = 0;
  removed = false; tickCount = 0;
  /** the uuid and tags (kept where the views of entities look for them) */
  data: Record<string, unknown> = {};
  customData?: unknown; name?: string; nameVisible = false; silent = false; noGravity = false; glowing = false; invulnerable = false;
  // Display
  tr: Transform = identity(); interpDuration = 0; startInterp = 0; teleportDuration = 0; billboard = 0; brightness = -1;
  viewRange = 1; shadowRadius = 0; shadowStrength = 1; width = 0; height = 0; glow = -1;
  /** BlockDisplay: the state; ItemDisplay: the stack and its display context */
  state = 0; item: ItemStack | null = null; itemDisplay = 0;
  /** TextDisplay: the text as the data has it, and resolved into formatted text (ComponentUtils.resolve when it was loaded) */
  text: Tag = { t: 'string', v: '' }; shown = ''; lineWidth = 200; background = 0x40000000; textOpacity = -1; flags = 0;
  /** Interaction */
  iw = 1; ih = 1; response = false; attack: PlayerAction | null = null; interaction: PlayerAction | null = null;
  /** what it rides (a mob, cart, boat, the player or another of these) */
  vehicle: object | null = null;
  // the client's side of it: the render state, the progress it last drew at, when the easing started and how long it takes
  rs: RenderState | null = null; lastProgress = 0; startTick = -2147483648; duration = 0;
  /** what changed since its last tick: 1 the render state, 2 the start of the easing, 4 its duration */
  dirty = 1;
  lines: { s: string; w: number }[] | null = null; linesW = 0;
  constructor(readonly type: DisplayType, readonly id: number) {}
  /** Entity.setPos and the client's interpolation (teleport_duration ticks, or at once) */
  moveTo(x: number, y: number, z: number, yaw = this.yRot, pitch = this.xRot) {
    this.x = x; this.y = y; this.z = z; this.yRot = yaw; this.xRot = pitch;
    if (this.teleportDuration > 0 && this.tickCount > 0) this.steps = this.teleportDuration;
    else { this.cx = this.cxo = x; this.cy = this.cyo = y; this.cz = this.czo = z; this.cyRot = this.cyRotO = yaw; this.cxRot = this.cxRotO = pitch; this.steps = 0; }
  }
  /** Display.calculateInterpolationProgress */
  progress(partial: number): number {
    const d = this.duration;
    if (d <= 0) return 1;
    const r = Math.min(Math.max((this.tickCount - this.startTick + partial) / d, 0), 1);
    this.lastProgress = r; return r;
  }
  /** the entity's box (an interaction's width and height; the others have none) */
  half(): [number, number] { return this.type === 'interaction' ? [this.iw / 2, this.ih] : [0, 0]; }
}

const mixInt = (t: number, a: number, b: number) => a + Math.floor(t * (b - a));
/** ARGB.srgbLerp */
function mixColor(t: number, a: number, b: number): number {
  const ch = (s: number) => [(a >>> s) & 255, (b >>> s) & 255];
  const out = [24, 16, 8, 0].map((s) => { const [p, q] = ch(s); return mixInt(t, p, q); });
  return ((out[0] << 24) | (out[1] << 16) | (out[2] << 8) | out[3]) >>> 0;
}

export class Displays {
  list: Display[] = [];
  private nextId = 1;
  private pose = new Pose();
  private text: WorldText;
  constructor(private g: Game) { this.text = new WorldText(g.uiAssets); }
  add(type: DisplayType, x: number, y: number, z: number): Display {
    const d = new Display(type, this.nextId++);
    d.moveTo(x, y, z); this.list.push(d);
    return d;
  }
  /** Entity.discard */
  remove(d: Display) { d.removed = true; }
  /** the client's tick of each display: easing its move, and its render state brought up to date */
  tick() {
    let n = 0;
    for (const d of this.list) {
      if (d.removed) continue;
      this.list[n++] = d;
      d.tickCount++;
      d.cxo = d.cx; d.cyo = d.cy; d.czo = d.cz; d.cyRotO = d.cyRot; d.cxRotO = d.cxRot;
      // Entity.rideTick: off a vehicle that is gone, else at its passenger attachment (its top)
      if (d.vehicle) {
        const v = this.g.cmdEntities.of(d.vehicle);
        if (!v || !v.alive) d.vehicle = null;
        else { const b = v.box(); d.x = d.cx = v.x; d.y = d.cy = v.y + (b[4] - b[1]); d.z = d.cz = v.z; d.steps = 0; }
      }
      if (d.steps > 0) {
        const k = 1 / d.steps;
        d.cx += (d.x - d.cx) * k; d.cy += (d.y - d.cy) * k; d.cz += (d.z - d.cz) * k;
        let dy = (d.yRot - d.cyRot) % 360; if (dy >= 180) dy -= 360; if (dy < -180) dy += 360;
        d.cyRot += dy * k; d.cxRot += (d.xRot - d.cxRot) * k; d.steps--;
      }
      if (d.type === 'interaction' || d.type === 'marker') { d.dirty = 0; continue; }
      if (d.dirty & 2) d.startTick = d.tickCount + d.startInterp;
      if (d.dirty & 4) d.duration = d.interpDuration;
      if (d.dirty & 1) {
        const ease = d.duration !== 0, prev = d.rs, p = d.lastProgress;
        const now = (pair: [number, number]) => pair[0] + (pair[1] - pair[0]) * p;
        const was = prev ? (prev.from && p < 1 ? slerpTransform(prev.from, prev.to, p) : prev.to) : null;
        d.rs = {
          from: ease && was ? was : null, to: { t: [...d.tr.t] as V3, l: [...d.tr.l] as Q4, s: [...d.tr.s] as V3, r: [...d.tr.r] as Q4 },
          billboard: d.billboard, brightness: d.brightness, glow: d.glow,
          sr: [ease && prev ? now(prev.sr) : d.shadowRadius, d.shadowRadius], ss: [ease && prev ? now(prev.ss) : d.shadowStrength, d.shadowStrength],
          state: d.state, item: d.item, ctx: d.itemDisplay,
          text: d.shown, lineWidth: d.lineWidth, flags: d.flags,
          op: [ease && prev ? mixInt(p, prev.op[0], prev.op[1]) : d.textOpacity, d.textOpacity], bg: [ease && prev ? mixColor(p, prev.bg[0], prev.bg[1]) : d.background, d.background],
        };
        d.lines = null;
      }
      d.dirty = 0;
    }
    this.list.length = n;
  }
  /** the interaction a ray from the eyes meets first within reach (Entity.isPickable), with how far along the ray */
  pick(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): [Display, number] | null {
    let best: Display | null = null, bt = reach;
    for (const d of this.list) {
      if (d.removed || d.type !== 'interaction') continue;
      const w = d.iw / 2, lo = [d.x - w, d.y, d.z - w], hi = [d.x + w, d.y + d.ih, d.z + w], o = [x, y, z], v = [dx, dy, dz];
      let t0 = 0, t1 = bt;
      for (let a = 0; a < 3 && t0 <= t1; a++) {
        if (Math.abs(v[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) t0 = Infinity; continue; }
        let ta = (lo[a] - o[a]) / v[a], tb = (hi[a] - o[a]) / v[a]; if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      }
      if (t0 <= t1 && t0 < bt) { best = d; bt = t0; }
    }
    return best ? [best, bt] : null;
  }
  /** Interaction.skipAttackInteraction: who hit it and when; a hit goes no further unless it responds */
  attack(d: Display): boolean { d.attack = { player: this.g.cmdEntities.player().uuid, timestamp: BigInt(this.g.gameTime) }; return d.response; }
  /** Interaction.interact: who used it and when; the arm swings if it responds */
  interact(d: Display): boolean { d.interaction = { player: this.g.cmdEntities.player().uuid, timestamp: BigInt(this.g.gameTime) }; return d.response; }

  /** the lines of a text display's text (Font.split at its line width) and the widest */
  private split(d: Display, rs: RenderState) {
    const out: { s: string; w: number }[] = [], tx = this.text;
    for (const raw of rs.text.split('\n')) {
      // (the formatting codes take no room and carry on into the next line)
      let plainText = '', codes: string[] = [], cur = '';
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '§' && i + 1 < raw.length) { const k = raw[i + 1] === '#' ? raw.slice(i, i + 8) : raw.slice(i, i + 2); cur = k.length > 2 || '0123456789abcdefr'.includes(k[1].toLowerCase()) ? k : cur + k; i += k.length - 1; continue; }
        codes[plainText.length] = cur; plainText += raw[i];
      }
      for (const [a, b] of splitLines(plainText, Math.max(rs.lineWidth, 1), (ch) => tx.width(ch))) {
        let s = '', last = '';
        for (let i = a; i < b; i++) { const c = codes[i] ?? ''; if (c !== last) { s += c || '§r'; last = c; } s += plainText[i]; }
        out.push({ s, w: tx.width(s) });
      }
      if (!plainText.length) out.push({ s: '', w: 0 });
    }
    d.lines = out; d.linesW = out.reduce((m, l) => Math.max(m, l.w), 0);
  }
  /** DisplayRenderer, for each kind: where it is, turned to its billboard, through its transformation */
  draw(camX: number, camY: number, camZ: number, partial: number, camYaw: number, camPitch: number) {
    const g = this.g, P = this.pose, w = g.world;
    for (const d of this.list) {
      const rs = d.rs;
      if (d.removed || !rs || d.type === 'interaction' || d.type === 'marker') continue;
      const x = d.cxo + (d.cx - d.cxo) * partial, y = d.cyo + (d.cy - d.cyo) * partial, z = d.czo + (d.cz - d.czo) * partial;
      if (!w.isLoaded(Math.floor(x), Math.floor(z))) continue;
      // Display.shouldRenderAtSqrDistance: its view range in steps of 64 blocks (times the entity distance option)
      if (!this.g.entityShown(d.type, x, y, z, d.viewRange, { x: camX, y: camY, z: camZ })) continue;
      const ex = x - camX, ey = y - camY, ez = z - camZ;
      const p = d.progress(partial);
      const l = w.getLight(Math.floor(x), Math.floor(y), Math.floor(z)), light = rs.brightness >= 0 ? (((rs.brightness >> 20) & 15) << 4) | ((rs.brightness >> 4) & 15) : l < 0 ? 0xf0 : l;
      const sr = rs.sr[0] + (rs.sr[1] - rs.sr[0]) * p, ss = rs.ss[0] + (rs.ss[1] - rs.ss[0]) * p;
      if (sr > 0) drawShadow(g.special.batches, w, g.info, x, y, z, Math.min(sr, 32), ss, camX, camY, camZ, 0);
      const yaw = d.cyRotO + (d.cyRot - d.cyRotO) * partial, pitch = d.cxRotO + (d.cxRot - d.cxRotO) * partial;
      P.reset(); P.translate(ex, ey, ez);
      // calculateOrientation: the entity's turn, or the camera's along the axes the billboard frees
      const b = rs.billboard, freeY = b === 1 || b === 3, freeX = b === 2 || b === 3;
      P.rotate(1, -(freeY ? camYaw - 180 : yaw)); P.rotate(0, freeX ? -camPitch : pitch);
      P.mul(transformMatrix(rs.from && p < 1 ? slerpTransform(rs.from, rs.to, p) : rs.to));
      if (d.type === 'block_display') { if (rs.state) g.effects.blockPosed(rs.state, P.m, light, g.effects.solid); }
      else if (d.type === 'item_display') { if (rs.item) { P.rotate(1, 180); g.hand.emitContext(P, g.effects.solid, g.special.batches, rs.item.id, rs.ctx, light, rs.item); } }
      else this.drawText(d, rs, P, g.special.batches, light, p);
    }
  }
  /** TextDisplayRenderer.submitInner */
  private drawText(d: Display, rs: RenderState, P: Pose, out: EntityBatches, light: number, p: number) {
    if (!d.lines) this.split(d, rs);
    const lines = d.lines!, flags = rs.flags, seeThrough = (flags & 2) !== 0, mode = seeThrough ? SEE_THROUGH : SHADOW, shadow = (flags & 1) !== 0;
    const align = (flags & 8) !== 0 ? 1 : (flags & 16) !== 0 ? 2 : 0;
    const opacity = (mixInt(p, rs.op[0], rs.op[1]) << 24) >> 24;
    // (the default background: Options.getBackgroundOpacity(0.25))
    const bg = (flags & 4) !== 0 ? ((Math.trunc(this.g.options.backgroundForChatOnly ? 0.25 * 255 : this.g.options.textBackgroundOpacity * 255) << 24) >>> 0) : mixColor(p, rs.bg[0], rs.bg[1]);
    P.rotate(1, 180); P.scale(-0.025, -0.025, -0.025);
    const lh = 10, W = d.linesW, H = lines.length * lh - 1, lw = lightWord(light);
    P.translate(1 - W / 2, -H, 0);
    if (bg !== 0) {
      const m = P.m, plate = out.get('#white', mode), col = (((bg >>> 24) << 24) | ((bg & 255) << 16) | (bg & 0xff00) | ((bg >>> 16) & 255)) >>> 0;
      const q = [[-1, -1], [-1, H], [W, H], [W, -1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { const [px, py] = q[k]; plate.vert(m[0] * px + m[4] * py + m[12], m[1] * px + m[5] * py + m[13], m[2] * px + m[6] * py + m[14], 0, 0, col, lw); }
    }
    let y = 0;
    const argb = ((opacity << 24) | 0xffffff) >>> 0;
    for (const line of lines) {
      const off = align === 1 ? 0 : align === 2 ? W - line.w : W / 2 - line.w / 2;
      this.text.draw(out, P, line.s, off, y, argb, lw, 0, mode, shadow);
      y += lh;
    }
  }
  save(data: (d: Display) => unknown): unknown { return this.list.filter((d) => !d.removed).map((d) => ({ type: d.type, nbt: data(d) })); }
  load(o: unknown, read: (d: Display, nbt: unknown) => void) {
    this.list = [];
    if (!Array.isArray(o)) return;
    for (const s of o as { type?: string; nbt?: unknown }[]) {
      if (!s || typeof s.type !== 'string' || !isDisplayType(s.type)) continue;
      const d = this.add(s.type, 0, 0, 0); read(d, s.nbt);
      d.cx = d.cxo = d.x; d.cy = d.cyo = d.y; d.cz = d.czo = d.z; d.cyRot = d.cyRotO = d.yRot; d.cxRot = d.cxRotO = d.xRot; d.steps = 0; d.dirty = 7;
    }
  }
}
