// First person arm and held item.
// State follows FirstPersonHandsAndItems.tick, LivingEntity.SwingState, the view lag of LocalPlayer (xBob / yBob) and the
// item swap ticker of Player. Poses follow FirstPersonHandsAndItemsRenderer. Geometry: the right arm of PlayerModel
// (ModelPart.Cube), baked item models and the extruded sprites of ItemModelGenerator.
// The output is view space geometry in the terrain vertex format, lit like the entity shader (two diffuse lights in world
// space, times the light map at the player's eyes).
import { DynBatch, lightWord } from './dynamic';
import type { AssetsJson, DisplayTransform, StateModels } from '../shared/models';
import { DIRS } from '../shared/stateinfo';
import type { ItemData } from '../shared/itemdata';
import type { Mat } from './gl';
import { Pose, L0, L1 } from './pose';
import { EntityBatches, GLINT, GLINT_ITEM, glintSettings, glintMatrix, NO_CULL } from './geom';
import { drawMapSurface, poseQuad } from './maprender';
import type { MapLook } from '../game/maps';
import type { WorldText } from './worldtext';
import { stackTint, tintSig, patterned, modelId, type TintStack } from '../game/itemtint';
import { firstPersonAttack, firstPersonUse } from './spearanim';

export interface Stack { id: string; count: number; /** what a loaded crossbow holds */ charged?: { id: string }[]; /** the map a filled map shows */ map?: number; }
/**
 * the item use in progress as the renderers need it: ticks left and in all, the using hand (0 main, 1 off), the kind and the
 * item; `charge` is a crossbow's charge time (CrossbowItem.getChargeDuration)
 */
export interface UseState { left: number; total: number; hand: number; kind: string; id: string; charge?: number; /** ticks since a charging spear last struck (LivingEntity.getTicksSinceLastKineticHitFeedback) */ feedback?: number; }
/** CrossbowItem.ChargeType of a stack as the models show it: -3 an arrow, -4 a rocket, -1 not loaded */
/** ChargeType: a loaded crossbow's look (an arrow or a rocket), or -1 */
export const chargedLook = (s: Stack | null | undefined): number => (!s?.charged?.length ? -1 : s.charged.some((x) => x.id === 'firework_rocket') ? -4 : -3);
let needleLook: ((s: Stack) => number) | null = null;
/** the game's needles (compasses, the clock), as the player sees them */
export function setNeedleLook(f: ((s: Stack) => number) | null) { needleLook = f; }
/** the look of a stack wherever it is: a compass's or a clock's needle, a loaded crossbow's charge, or -1 */
export const chargeLook = (s: Stack | null | undefined): number => { if (s && needleLook) { const v = needleLook(s); if (v !== -1) return v; } return chargedLook(s); };
const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

interface GQuad { p: number[]; uv: number[]; n: number[]; rgb: number[]; }
interface GPart { quads: GQuad[]; /** ItemDisplayContext.FIXED (an item frame), HEAD (worn), ON_SHELF and GUI */ fixed?: DisplayTransform | null; head?: DisplayTransform | null; shelf?: DisplayTransform | null; gui?: DisplayTransform | null; fp: DisplayTransform | null; /** first person left hand, third person right and left hand */ fpl: DisplayTransform | null; tp: DisplayTransform | null; tpl: DisplayTransform | null; gnd: DisplayTransform | null; shift: number[] | null; /** entity texture and draw mode of a special model (the block atlas otherwise) */ tex?: string; mode?: number; }
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** ModelPart.Cube: the six polygons of a box with the usual box unwrap, positions in model units (1/16 block) */
function cube(texU: number, texV: number, x: number, y: number, z: number, w: number, h: number, d: number, grow: number, texW: number, texH: number): GQuad[] {
  const x0 = x - grow, y0 = y - grow, z0 = z - grow, x1 = x + w + grow, y1 = y + h + grow, z1 = z + d + grow;
  const t0 = [x0, y0, z0], t1 = [x1, y0, z0], t2 = [x1, y1, z0], t3 = [x0, y1, z0], l0 = [x0, y0, z1], l1 = [x1, y0, z1], l2 = [x1, y1, z1], l3 = [x0, y1, z1];
  const u0 = texU, u1 = texU + d, u2 = texU + d + w, u22 = texU + d + w + w, u3 = texU + d + w + d, u4 = texU + d + w + d + w, v0 = texV, v1 = texV + d, v2 = texV + d + h;
  // Polygon(vertices, u0, v0, u1, v1): the vertices get (u1, v0) (u0, v0) (u0, v1) (u1, v1)
  const poly = (vs: number[][], a: number, b: number, c: number, e: number, n: number[]): GQuad => ({
    p: vs.flatMap((v) => [v[0] / 16, v[1] / 16, v[2] / 16]), uv: [c / texW, b / texH, a / texW, b / texH, a / texW, e / texH, c / texW, e / texH], n, rgb: [1, 1, 1],
  });
  return [
    poly([l1, l0, t0, t1], u1, v0, u2, v1, [0, -1, 0]), poly([t2, t3, l3, l2], u2, v1, u22, v0, [0, 1, 0]), poly([t0, l0, l3, t3], u0, v1, u1, v2, [-1, 0, 0]),
    poly([t1, t0, t3, t2], u1, v1, u2, v2, [0, 0, -1]), poly([l1, t1, t2, l2], u2, v1, u3, v2, [1, 0, 0]), poly([l0, l1, l2, l3], u3, v1, u4, v2, [0, 0, 1]),
  ];
}
// PlayerModel (wide arms): right_arm texOffs(40, 16) box(-3, -2, -2, 4, 12, 4) at offset(-5, 2, 0), right_sleeve texOffs(40, 32) grown by 0.25
const ARM = cube(40, 16, -3, -2, -2, 4, 12, 4, 0, 64, 64), SLEEVE = cube(40, 32, -3, -2, -2, 4, 12, 4, 0.25, 64, 64);
// left_arm texOffs(32, 48) box(-1, -2, -2, 4, 12, 4) at offset(5, 2, 0), left_sleeve texOffs(48, 48) grown by 0.25
const ARM_LEFT = cube(32, 48, -1, -2, -2, 4, 12, 4, 0, 64, 64), SLEEVE_LEFT = cube(48, 48, -1, -2, -2, 4, 12, 4, 0.25, 64, 64);
// (thin arms: right_arm box(-2, -2, -2, 3, 12, 4) at offset(-5, 2.5, 0), left_arm box(-1, -2, -2, 3, 12, 4) at offset(5, 2.5, 0))
const ARM_SLIM = cube(40, 16, -2, -2, -2, 3, 12, 4, 0, 64, 64), SLEEVE_SLIM = cube(40, 32, -2, -2, -2, 3, 12, 4, 0.25, 64, 64);
const ARM_LEFT_SLIM = cube(32, 48, -1, -2, -2, 3, 12, 4, 0, 64, 64), SLEEVE_LEFT_SLIM = cube(48, 48, -1, -2, -2, 3, 12, 4, 0.25, 64, 64);
/** FirstPersonHandsAndItemsRenderer.calculateMapTilt: how far a map held in both hands tips up as the player looks down */
const mapTilt = (xRot: number) => { const t = clamp(1 - xRot / 45 + 0.1, 0, 1); return -Math.cos(t * Math.PI) * 0.5 + 0.5; };

export class Hand {
  /** held item geometry (block atlas) and arm geometry (player skin), rebuilt every frame */
  items = new DynBatch(); skin = new DynBatch(); /** held special models (entity textures) */ entity = new EntityBatches();
  /** the player is in a riptide spin (AvatarRenderState.isAutoSpinAttack) */
  spinning = false;
  /** whether the right and the left sleeve show (PlayerModelPart, set by the game) */
  sleeves: [boolean, boolean] = [true, true];
  /** the player's skin has thin arms (PlayerModel with slim arms) */
  slim = false;
  /** Player.getMainArm: the main hand is the right arm (the main hand option, set by the game) */
  mainRight = true;
  /** the arm of a hand (0 main, 1 off): 0 the right arm, 1 the left */
  private side(hand: number): number { return (hand === 0) === this.mainRight ? 0 : 1; }
  /** the block entity model of an item with a special renderer, if there is one */
  special: ((id: string, st?: TintStack | null) => { tex: string; mode: number; quads: GQuad[] }[] | null) | null = null;
  // FirstPersonHandsAndItems: the visible item of the main hand and of the off hand, and how far each is raised
  private shown: Stack | null = null; private height = 0; private oHeight = 0;
  private shownOff: Stack | null = null; private heightOff = 0; private oHeightOff = 0;
  // LivingEntity.SwingState (duration < 0: no swing) and the hand that swings (0 main, 1 off)
  private swingDur = -1; private swingTicks = 0; private anim = 0; private oAnim = 0; swingHand = 0;
  // LocalPlayer view lag
  private xBob = 0; private yBob = 0; private xBobO = 0; private yBobO = 0; private bobInit = false;
  // Player
  private swapTicker = 0; private last: Stack | null = null;
  /** the stacks the hands really hold (not the ones shown while the hand is lowered): which hands show depends on them */
  private heldMain: Stack | null = null; private heldOff: Stack | null = null;
  private pose = new Pose();
  private geo = new Map<string, GPart[]>();
  private alpha: Uint8ClampedArray | null = null; private alphaW = 0;

  constructor(private assets: AssetsJson, private models: StateModels, private data: ItemData, atlasImg: HTMLImageElement | HTMLCanvasElement | null) { if (atlasImg) this.setAtlas(atlasImg); }
  /** the atlas's pixels, for the sides of flat item models (taken anew when the resource packs change it) */
  setAtlas(atlasImg: HTMLImageElement | HTMLCanvasElement) {
    const c = document.createElement('canvas'); c.width = atlasImg.width; c.height = atlasImg.height;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(atlasImg, 0, 0);
    this.alpha = g.getImageData(0, 0, c.width, c.height).data; this.alphaW = c.width;
    this.geo.clear(); this.bounds.clear(); this.modelGeo.clear();
  }

  // ---------------- state
  /** a new world: the hand starts lowered and empty, like a player who just joined */
  reset() { this.shown = null; this.height = this.oHeight = 0; this.shownOff = null; this.heightOff = this.oHeightOff = 0; this.swingDur = -1; this.swingTicks = 0; this.anim = this.oAnim = 0; this.swingHand = 0; this.bobInit = false; this.swapTicker = 0; this.last = null; }
  /** LivingEntity.swing: refused during the first half of a running swing */
  swing(duration = 6, hand = 0, type = 'whack'): boolean {
    if (this.swingDur >= 0 && this.swingTicks <= Math.trunc(this.swingDur / 2) && this.swingTicks > 0) return false;
    // a different swing description restarts the animation values, the same one keeps them so the motion wraps around
    if (this.swingDur !== duration || this.swingHand !== hand || this.swingType !== type) { this.oAnim = 0; this.anim = 0; }
    this.swingDur = duration; this.swingTicks = 0; this.swingHand = hand; this.swingType = type;
    return true;
  }
  /** SwingAnimationType of the swing under way: whack, stab (a spear) or none */
  swingType = 'whack';
  /** LivingEntity.swinging: a swing is under way */
  get isSwinging(): boolean { return this.swingDur >= 0; }
  /** the swing as the player model shows it: progress 0..1 at a partial tick and the swinging hand */
  swingProgress(partial: number): number { return this.swingDur >= 0 || this.anim > 0 || this.oAnim > 0 ? this.attack(partial) : 0; }
  /** FirstPersonHandsAndItems.itemUsed: the item drops out of view and comes back up */
  itemUsed(hand = 0) { if (hand === 0) this.height = 0; else this.heightOff = 0; }
  /** Player.resetAttackStrengthTicker (a swing that hit nothing) */
  resetAttackStrength() { this.swapTicker = 0; }
  /** once per game tick, after the input of that tick was handled */
  /** ItemActivation: an item that rises spinning before the eyes for two seconds (the totem of undying that saved the player) */
  private activation: { id: string; ticks: number; offX: number; offY: number } | null = null;
  /** the width over the height of the view (the activation's sideways sway) */
  aspect = 16 / 9;
  activate(st: Stack) { this.activation = { id: st.id, ticks: 40, offX: Math.random() * 2 - 1, offY: Math.random() * 2 - 1 }; }
  tick(next: Stack | null, pitch: number, yaw: number, nextOff: Stack | null = null) {
    if (this.activation && --this.activation.ticks <= 0) this.activation = null;
    // LivingEntity.baseTick
    this.oAnim = this.anim;
    if (this.swingDur >= 0) {
      if (this.swingDur > 0) this.anim = Math.min(this.swingTicks / this.swingDur, 1);
      if (this.swingTicks++ > this.swingDur) { this.swingDur = -1; this.anim = 0; }
    } else this.anim = 0;
    // LocalPlayer.aiStep
    if (!this.bobInit) { this.bobInit = true; this.xBob = pitch; this.yBob = yaw; }
    this.xBobO = this.xBob; this.yBobO = this.yBob;
    this.xBob += (pitch - this.xBob) * 0.5; this.yBob += (yaw - this.yBob) * 0.5;
    // Player.tick: the swap ticker restarts when a different item is selected
    this.swapTicker++;
    if (!same(this.last, next)) { if ((this.last?.id ?? null) !== (next?.id ?? null)) this.swapTicker = 0; this.last = next ? { id: next.id, count: next.count } : null; }
    // FirstPersonHandsAndItems.tick
    this.heldMain = next; this.heldOff = nextOff;
    this.oHeight = this.height;
    if (same(this.shown, next) || (next !== null && this.assets.items?.[next.id]?.noSwap)) this.shown = next;
    const scale = clamp((this.swapTicker + 1) / this.data.attackDelay(next?.id), 0, 1);
    const target = this.shown !== next ? 0 : scale * scale * scale;
    this.height += clamp(target - this.height, -0.4, 0.4);
    if (this.height < 0.1) this.shown = next;
    // the off hand: no attack cooldown, it only drops while its item changes
    this.oHeightOff = this.heightOff;
    if (same(this.shownOff, nextOff) || (nextOff !== null && this.assets.items?.[nextOff.id]?.noSwap)) this.shownOff = nextOff;
    this.heightOff += clamp((this.shownOff !== nextOff ? 0 : 1) - this.heightOff, -0.4, 0.4);
    if (this.heightOff < 0.1) this.shownOff = nextOff;
  }

  // ---------------- geometry
  private opaque(tex: number, x: number, y: number): boolean {
    const a = this.assets.atlas, s = a.size[tex];
    if (x < 0 || y < 0 || x >= s || y >= s || !this.alpha) return false;
    return this.alpha[((a.y[tex] + y) * this.alphaW + a.x[tex] + x) * 4 + 3] !== 0;
  }
  /** ItemModelGenerator.bakeExtrudedSprite: front, back and one side quad per pixel edge next to a transparent pixel */
  private extrude(tex: number, rgb: number[], out: GQuad[]) {
    const a = this.assets.atlas, S = a.size[tex], k = 16 / S;
    const U = (u: number) => (a.x[tex] + (u / 16) * S) / a.width, V = (v: number) => (a.y[tex] + (v / 16) * S) / a.height;
    // FaceInfo corner selection (0 = from, 1 = to) per face, uv corners (u0,v0) (u0,v1) (u1,v1) (u1,v0)
    const INFO: Record<string, number[][]> = {
      down: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], up: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], north: [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]],
      south: [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], west: [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], east: [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]],
    };
    const quad = (face: string, f: number[], t: number[], u0: number, v0: number, u1: number, v1: number) => {
      const P = INFO[face].map((c) => [(c[0] ? t[0] : f[0]) / 16, (c[1] ? t[1] : f[1]) / 16, (c[2] ? t[2] : f[2]) / 16]);
      const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
      // the quad faces where its geometry points (FaceBakery.calculateFacing), not where it was declared
      const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      let best = 1, bv = 0; for (let i = 0; i < 6; i++) { const d = DIRS[i][0] * g[0] + DIRS[i][1] * g[1] + DIRS[i][2] * g[2]; if (d > bv) { bv = d; best = i; } }
      // a tiny inset toward the centre keeps the edge texels from picking up the neighbouring sprite
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, a0 = u0 + (cu - u0) * 0.002, a1 = u1 + (cu - u1) * 0.002, b0 = v0 + (cv - v0) * 0.002, b1 = v1 + (cv - v1) * 0.002;
      out.push({ p: P.flat(), uv: [U(a0), V(b0), U(a0), V(b1), U(a1), V(b1), U(a1), V(b0)], n: [DIRS[best][0], DIRS[best][1], DIRS[best][2]], rgb });
    };
    quad('south', [0, 0, 7.5], [16, 16, 8.5], 0, 0, 16, 16);
    quad('north', [0, 0, 7.5], [16, 16, 8.5], 16, 0, 0, 16);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      if (!this.opaque(tex, x, y)) continue;
      const u0 = (x + 0.1) * k, u1 = (x + 0.9) * k, va = (y + 0.1) * k, vb = (y + 0.9) * k, xs = x * k, xe = (x + 1) * k, ys = 16 - y * k, ye = 16 - (y + 1) * k;
      if (!this.opaque(tex, x, y - 1)) quad('up', [xs, ys, 7.5], [xe, ys, 8.5], u0, va, u1, vb);
      if (!this.opaque(tex, x, y + 1)) quad('down', [xs, ye, 7.5], [xe, ye, 8.5], u0, va, u1, vb);
      if (!this.opaque(tex, x - 1, y)) quad('east', [xs, ys, 7.5], [xs, ye, 8.5], u0, vb, u1, va);
      if (!this.opaque(tex, x + 1, y)) quad('west', [xe, ys, 7.5], [xe, ye, 8.5], u0, vb, u1, va);
    }
  }
  /**
   * The model an item shows while it has been in use for some ticks (ConditionalItemModel on using_item with a
   * RangeSelectItemModel on use_duration): the index of the variant, or -1 when it looks the same as ever.
   */
  usingVariant(id: string, ticks: number): number {
    const u = this.assets.items?.[id]?.using; if (!u) return -1;
    let v = -1;
    for (let i = 0; i < u.length; i++) if (u[i].min === null || ticks >= u[i].min!) v = i;
    return v;
  }
  /** the variants of a loaded crossbow (ChargeType): with an arrow, with a rocket; and of a fishing rod with its line out */
  static readonly CHARGED_ARROW = -3; static readonly CHARGED_ROCKET = -4; static readonly CAST = -5;
  /** FishingRodCast: whether the rod in a hand (0 main, 1 off) has its line out */
  castIn: (hand: number) => boolean = () => false;
  /** a map's picture and marks (the game's maps), for a map held in a hand, and the text of banner names on it */
  mapLook: (id: number | undefined) => MapLook | null = () => null;
  mapText: WorldText | null = null;
  /** the camera's pitch of the frame being built (a map held in both hands tips with it) */
  private pitchNow = 0;
  /** the geometry of an item: as held (variant -1), in one of its in-use variants, as an icon or dropped (-2), or loaded (-3, -4) */
  private parts(id: string, variant = -1, color = -1, st: TintStack | null = null): GPart[] {
    id = modelId(id, st, this.assets.items);
    const item = this.assets.items?.[id], tinted = !!st && (!!item?.parts.some((p) => p.kinds) || (!!st.trim && !!item?.trims) || patterned(id, st));
    const key = (variant === -1 ? id : id + '#' + variant) + (color >= 0 ? '@' + color : '') + (tinted ? '%' + tintSig(st) : '');
    let g = this.geo.get(key);
    if (g) return g;
    g = [];
    const loaded = variant === -3 ? item?.charged?.arrow : variant === -4 ? item?.charged?.rocket : variant === -5 ? item?.cast : undefined;
    // (trimmed armour shows its trim: SelectItemModel on trim_material)
    const trimmed = st?.trim ? item?.trims?.[st.trim.material] : undefined;
    // (the properties of the block it places: SelectItemModel on block_state)
    const byState = st?.blockState && item?.blockStates ? item.blockStates.cases[st.blockState[item.blockStates.prop]] : undefined;
    // (a needle's frame: variants from -100 down)
    for (const part of (variant <= -100 ? item?.frames?.[-100 - variant] : variant >= 0 ? item?.using?.[variant]?.parts : variant === -2 ? trimmed ?? byState ?? item?.gui ?? item?.parts : loaded ?? trimmed ?? byState ?? item?.parts) ?? []) {
      const model = this.assets.models[part.model]; if (!model) continue;
      const quads: GQuad[] = [];
      // `color` stands in for the first tint (the potion colour of a thrown potion); the tints that come from the stack follow it
      const own = (i: number) => (tinted ? stackTint(part.kinds?.[i], st) : -1);
      const tint = (i: number) => { const c = i >= 0 && i < part.tints.length ? (i === 0 && color >= 0 ? color : own(i) >= 0 ? own(i) : part.tints[i]) : -1; return c < 0 ? [1, 1, 1] : [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]; };
      if (model.layers && model.layers.length) {
        model.layers.forEach((layer, li) => { const ti = this.models.modelTex(layer); if (ti >= 0) this.extrude(ti, tint(li), quads); });
      } else if (model.elements.length) {
        const baked = this.models.bake({ model: part.model, x: 0, y: 0, uvlock: false, weight: 1 });
        for (const q of baked.quads) quads.push({ p: Array.from(q.p), uv: Array.from(q.uv), n: [DIRS[q.dir][0], DIRS[q.dir][1], DIRS[q.dir][2]], rgb: tint(q.tint) });
      }
      // special models keep the display transform of blocks when their base model has none
      const plain = !!(model.elements.length || (model.layers && model.layers.length));
      const fp = model.fp ?? (plain ? null : { r: [0, 45, 0], t: [0, 0, 0], s: [0.4, 0.4, 0.4] });
      // ItemTransforms: a model without a left hand transform uses the right one (both are mirrored when applied)
      const fpl = model.fpl ?? (model.fp || plain ? fp : { r: [0, 225, 0], t: [0, 0, 0], s: [0.4, 0.4, 0.4] });
      const tp = model.tp ?? (plain ? null : { r: [75, 45, 0], t: [0, 2.5, 0], s: [0.375, 0.375, 0.375] }), tpl = model.tpl ?? tp;
      // dropped items: special models lie like blocks do
      const gnd = model.gnd ?? (model.elements.length || (model.layers && model.layers.length) ? null : { r: [0, 0, 0], t: [0, 3, 0], s: [0.25, 0.25, 0.25] });
      // models drawn by special renderers (chests, banners, heads...): the block entity model with its own texture
      const sp = part.special && this.special ? this.special(id, tinted ? st : null) : null;
      if (sp) { for (const grp of sp) g.push({ quads: grp.quads, fixed: model.fixed ?? null, head: model.head ?? null, shelf: model.shelf ?? null, gui: model.gui ?? null, fp, fpl, tp, tpl, gnd, shift: part.shift, tex: grp.tex, mode: grp.mode }); continue; }
      if (!quads.length && model.particle) {
        // other special models (shields, tridents...): a plain cube of the particle texture stands in for them
        const ti = this.models.tex(model.particle);
        if (ti >= 0) {
          const [u0, v0, u1, v1] = this.models.tileUV(ti), uv = [u0, v0, u0, v1, u1, v1, u1, v0];
          const F: [number[][], number[]][] = [
            [[[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], [0, -1, 0]], [[[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], [0, 1, 0]], [[[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]], [0, 0, -1]],
            [[[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], [0, 0, 1]], [[[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], [-1, 0, 0]], [[[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]], [1, 0, 0]],
          ];
          for (const [P, n] of F) quads.push({ p: P.flat(), uv, n, rgb: [1, 1, 1] });
        }
      }
      g.push({ quads, fixed: model.fixed ?? null, head: model.head ?? null, shelf: model.shelf ?? null, gui: model.gui ?? null, fp, fpl, tp, tpl, gnd, shift: part.shift });
    }
    this.geo.set(key, g); return g;
  }

  /** ItemStack.hasFoil: what the item's data says, or else whether it is enchanted */
  foil(id: string, st: TintStack | null | undefined): boolean {
    const o = this.data.get(id, 'enchantment_glint_override');
    if (o !== undefined) return !!o;
    const e = (st as { ench?: Record<string, number> } | null | undefined)?.ench; return !!e && Object.keys(e).length > 0;
  }
  /**
   * ItemRenderer.getFoilRenderType: the shimmer over a part of an item, as RenderTypes.glint over the atlas (scale 8) or
   * entityGlint over a special model's own texture (scale 0.5)
   */
  private glint(entityOut: EntityBatches | null, quads: GQuad[], special: boolean, view: Mat, light: number) {
    if (entityOut) this.emit(entityOut.get(GLINT_ITEM, GLINT), quads, view, light, glintMatrix(special ? 0.5 : 8, performance.now()));
  }
  private emit(out: DynBatch, quads: GQuad[], view: Mat, light: number, uvm: number[] | null = null) {
    const m = this.pose.m;
    // the shimmer: no shading, just its strength (the glint shader's GlintAlpha)
    if (uvm) {
      const c = Math.round(glintSettings.strength * 255), color = ((255 << 24) | (c << 16) | (c << 8) | c) >>> 0;
      for (const q of quads) for (const k of [0, 1, 2, 0, 2, 3]) {
        const x = q.p[k * 3], y = q.p[k * 3 + 1], z = q.p[k * 3 + 2], u = q.uv[k * 2], v = q.uv[k * 2 + 1];
        out.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], uvm[0] * u + uvm[1] * v + uvm[2], uvm[3] * u + uvm[4] * v + uvm[5], color, light);
      }
      return;
    }
    for (const q of quads) {
      // normal in world space: the pose works in view space, the lights are fixed in the world
      const nv = this.pose.normal(q.n[0], q.n[1], q.n[2]);
      const nx = view[0] * nv[0] + view[1] * nv[1] + view[2] * nv[2], ny = view[4] * nv[0] + view[5] * nv[1] + view[6] * nv[2], nz = view[8] * nv[0] + view[9] * nv[1] + view[10] * nv[2];
      const l = Math.min(1, (Math.max(0, L0[0] * nx + L0[1] * ny + L0[2] * nz) + Math.max(0, L1[0] * nx + L1[1] * ny + L1[2] * nz)) * 0.6 + 0.4);
      const r = Math.round(q.rgb[0] * l * 255), g = Math.round(q.rgb[1] * l * 255), b = Math.round(q.rgb[2] * l * 255), color = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const x = q.p[k * 3], y = q.p[k * 3 + 1], z = q.p[k * 3 + 2];
        out.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], q.uv[k * 2], q.uv[k * 2 + 1], color, light);
      }
    }
  }
  private bounds = new Map<string, [number, number]>();
  /** ItemTransform.apply; for a left hand the x translation and the y and z rotations change their sign */
  private applyDisplay(d: DisplayTransform | null, left = false, P: Pose = this.pose) {
    if (!d) return;
    const m = left ? -1 : 1;
    P.translate(m * clamp(d.t[0] / 16, -5, 5), clamp(d.t[1] / 16, -5, 5), clamp(d.t[2] / 16, -5, 5)); P.rotate(0, d.r[0]); P.rotate(1, m * d.r[1]); P.rotate(2, m * d.r[2]);
    P.scale(clamp(d.s[0], -4, 4), clamp(d.s[1], -4, 4), clamp(d.s[2], -4, 4));
  }
  /**
   * ItemInHandLayer: the item a model holds, in the pose of that model's hand. `left` picks the left hand transform.
   * The quads go to `out` (block atlas) or `entityOut` (special models) in world space relative to the camera.
   */
  emitHeld(P: Pose, out: DynBatch, entityOut: EntityBatches | null, id: string, left: boolean, light: number, variant = -1, st: TintStack | null = null) {
    const keep = this.pose; this.pose = P;
    const lw = lightWord(light), foil = this.foil(id, st);
    for (const part of this.parts(id, variant, -1, st)) {
      P.push(); this.applyDisplay(left ? part.tpl : part.tp, left, P); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      if (!part.tex) this.emit(out, part.quads, IDENTITY, lw); else if (entityOut) this.emit(entityOut.get(part.tex, part.mode ?? 0), part.quads, IDENTITY, lw);
      if (foil && (!part.tex || entityOut)) this.glint(entityOut, part.quads, !!part.tex, IDENTITY, lw);
      P.pop();
    }
    this.pose = keep;
  }
  /** ItemStackRenderState.getModelBoundingBox for the ground transform: lowest point and depth of the model */
  private groundBounds(id: string): [number, number] {
    let b = this.bounds.get(id); if (b) return b;
    let y0 = Infinity, z0 = Infinity, z1 = -Infinity; const P = this.pose, keep = P.m;
    for (const part of this.parts(id, -2)) {
      P.reset(); this.applyDisplay(part.gnd); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      const m = P.m;
      for (const q of part.quads) for (let k = 0; k < 4; k++) { const x = q.p[k * 3], y = q.p[k * 3 + 1], z = q.p[k * 3 + 2], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14]; y0 = Math.min(y0, wy); z0 = Math.min(z0, wz); z1 = Math.max(z1, wz); }
    }
    P.m = keep;
    b = [y0 === Infinity ? 0 : y0, z1 > z0 ? z1 - z0 : 0]; this.bounds.set(id, b); return b;
  }
  /**
   * ItemEntityRenderer: a dropped stack at a camera relative position, bobbing and spinning. `age` is the entity age in
   * ticks including the partial tick, `copies` how many models the stack shows.
   */
  emitDropped(out: DynBatch, id: string, copies: number, x: number, y: number, z: number, age: number, bobOffs: number, light: number, entityOut: EntityBatches | null = null, st: TintStack | null = null) {
    const P = this.pose, [minY] = this.groundBounds(id);
    P.reset(); P.translate(x, y + Math.sin(age / 10 + bobOffs) * 0.1 + 0.1 - minY + 0.0625, z);
    P.rotate(1, ((age / 20 + bobOffs) * 180) / Math.PI);
    this.cluster(out, id, copies, light, entityOut, st);
  }
  /**
   * ItemEntityRenderer.renderMultipleFromCount into a pose of its own: a stack as many models as its count shows, in their
   * ground transform (the item a vault has on show, an ominous item spawner's)
   */
  emitCluster(P0: Pose, out: DynBatch, st: TintStack & { id: string; count: number }, light: number, entityOut: EntityBatches | null = null) {
    const keep = this.pose, n = st.count, copies = n <= 1 ? 1 : n <= 16 ? 2 : n <= 32 ? 3 : n <= 48 ? 4 : 5;
    this.pose = P0;
    try { this.cluster(out, st.id, copies, light, entityOut, st); } finally { this.pose = keep; }
  }
  private cluster(out: DynBatch, id: string, copies: number, light: number, entityOut: EntityBatches | null, st: TintStack | null) {
    const P = this.pose, lw = lightWord(light), [, depth] = this.groundBounds(id), parts = this.parts(id, -2, -1, st), foil = this.foil(id, st);
    const draw = () => {
      for (const part of parts) {
        P.push(); this.applyDisplay(part.gnd); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
        if (!part.tex) this.emit(out, part.quads, IDENTITY, lw); else if (entityOut) this.emit(entityOut.get(part.tex, part.mode ?? 0), part.quads, IDENTITY, lw);
        if (foil && (!part.tex || entityOut)) this.glint(entityOut, part.quads, !!part.tex, IDENTITY, lw);
        P.pop();
      }
    };
    // the extra copies sit at offsets that only depend on the item
    let seed = 0; for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) | 0; return ((seed >>> 8) & 0xffff) / 65536; };
    if (depth > 0.0625) {
      draw();
      for (let i = 1; i < copies; i++) { P.push(); P.translate((rnd() * 2 - 1) * 0.15, (rnd() * 2 - 1) * 0.15, (rnd() * 2 - 1) * 0.15); draw(); P.pop(); }
    } else {
      const off = depth * 1.5;
      P.translate(0, 0, -((off * (copies - 1)) / 2)); draw(); P.translate(0, 0, off);
      for (let i = 1; i < copies; i++) { P.push(); P.translate((rnd() * 2 - 1) * 0.15 * 0.5, (rnd() * 2 - 1) * 0.15 * 0.5, 0); draw(); P.pop(); P.translate(0, 0, off); }
    }
  }
  /** ItemFrameRenderer: an item in its FIXED transform drawn into a pose (`head`: the HEAD transform, CustomHeadLayer) */
  emitFixed(P: Pose, out: DynBatch, entityOut: EntityBatches | null, id: string, light: number, st: TintStack | null = null, head = false, variant = -2) {
    const keep = this.pose; this.pose = P;
    const lw = lightWord(light), foil = this.foil(id, st);
    for (const part of this.parts(id, variant, -1, st)) {
      P.push(); this.applyDisplay((head ? part.head : part.fixed) ?? null, false, P); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      if (!part.tex) this.emit(out, part.quads, IDENTITY, lw); else if (entityOut) this.emit(entityOut.get(part.tex, part.mode ?? 0), part.quads, IDENTITY, lw);
      if (foil && (!part.tex || entityOut)) this.glint(entityOut, part.quads, !!part.tex, IDENTITY, lw);
      P.pop();
    }
    this.pose = keep;
  }
  /**
   * An item drawn into a pose in an ItemDisplayContext (an item display): 0 none, 1 and 2 third person left and right hand,
   * 3 and 4 first person, 5 head, 6 gui, 7 ground, 8 fixed, 9 on a shelf. The flat contexts take the item's flat model.
   */
  emitContext(P: Pose, out: DynBatch, entityOut: EntityBatches | null, id: string, ctx: number, light: number, st: TintStack | null = null) {
    const keep = this.pose; this.pose = P;
    const lw = lightWord(light), foil = this.foil(id, st), left = ctx === 1 || ctx === 3;
    for (const part of this.parts(id, ctx === 6 || ctx === 7 || ctx === 8 ? -2 : -1, -1, st)) {
      const tf = [null, part.tpl, part.tp, part.fpl, part.fp, part.head, part.gui, part.gnd, part.fixed, part.shelf][ctx] ?? null;
      P.push(); this.applyDisplay(tf, left, P); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      if (!part.tex) this.emit(out, part.quads, IDENTITY, lw); else if (entityOut) this.emit(entityOut.get(part.tex, part.mode ?? 0), part.quads, IDENTITY, lw);
      if (foil && (!part.tex || entityOut)) this.glint(entityOut, part.quads, !!part.tex, IDENTITY, lw);
      P.pop();
    }
    this.pose = keep;
  }
  private shelfPose = new Pose();
  /**
   * ShelfRenderer.submitItem: an item in its ON_SHELF transform, moved up or down by its extent in that transform
   * (ItemStackRenderState.getModelBoundingBox) so that its middle (or with `bottom` its foot) is at the pose's origin
   */
  emitShelf(P: Pose, out: DynBatch, entityOut: EntityBatches | null, id: string, light: number, st: TintStack | null, bottom: boolean) {
    const parts = this.parts(id, -2, -1, st), T = this.shelfPose;
    let lo = Infinity, hi = -Infinity;
    for (const part of parts) {
      T.reset(); this.applyDisplay(part.shelf ?? null, false, T); T.translate(-0.5, -0.5, -0.5); if (part.shift) T.translate(part.shift[0], part.shift[1], part.shift[2]);
      const m = T.m;
      for (const q of part.quads) for (let i = 0; i < q.p.length; i += 3) { const y = m[1] * q.p[i] + m[5] * q.p[i + 1] + m[9] * q.p[i + 2] + m[13]; if (y < lo) lo = y; if (y > hi) hi = y; }
    }
    if (lo === Infinity) { lo = 0; hi = 0; }
    P.translate(0, -lo + (bottom ? 0 : -(hi - lo) / 2), 0);
    const keep = this.pose; this.pose = P;
    const lw = lightWord(light), foil = this.foil(id, st);
    for (const part of parts) {
      P.push(); this.applyDisplay(part.shelf ?? null, false, P); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      if (!part.tex) this.emit(out, part.quads, IDENTITY, lw); else if (entityOut) this.emit(entityOut.get(part.tex, part.mode ?? 0), part.quads, IDENTITY, lw);
      if (foil && (!part.tex || entityOut)) this.glint(entityOut, part.quads, !!part.tex, IDENTITY, lw);
      P.pop();
    }
    this.pose = keep;
  }
  private modelGeo = new Map<string, GQuad[]>();
  /** a block model by its name drawn into a pose with the lighting of entities (the frame of an item frame) */
  emitModel(P: Pose, out: DynBatch, model: string, light: number) {
    let q = this.modelGeo.get(model);
    if (!q) {
      q = [];
      for (const b of this.models.bake({ model, x: 0, y: 0, uvlock: false, weight: 1 }).quads) q.push({ p: Array.from(b.p), uv: Array.from(b.uv), n: [DIRS[b.dir][0], DIRS[b.dir][1], DIRS[b.dir][2]], rgb: [1, 1, 1] });
      this.modelGeo.set(model, q);
    }
    const keep = this.pose; this.pose = P;
    this.emit(out, q, IDENTITY, lightWord(light));
    this.pose = keep;
  }
  /** an item in its ground transform drawn into a pose (the item a witch holds); `color` tints its first layer */
  emitGround(P: Pose, out: DynBatch, id: string, light: number, color = -1) {
    const keep = this.pose; this.pose = P;
    const lw = lightWord(light);
    for (const part of this.parts(id, -2, color)) {
      if (part.tex) continue;
      P.push(); this.applyDisplay(part.gnd, false, P); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]); this.emit(out, part.quads, IDENTITY, lw); P.pop();
    }
    this.pose = keep;
  }
  /** ThrownItemRenderer: a thrown item turned to face the camera, as it would lie on the ground; `color` tints its first layer */
  emitThrown(out: DynBatch, id: string, x: number, y: number, z: number, yaw: number, pitch: number, light: number, color = -1, scale = 1, angled = false) {
    const P = this.pose, lw = lightWord(light);
    P.reset(); P.translate(x, y, z); if (scale !== 1) P.scale(scale, scale, scale); P.rotate(1, 180 - yaw); P.rotate(0, -pitch);
    if (angled) { P.rotate(2, 180); P.rotate(1, 180); P.rotate(0, 90); }
    for (const part of this.parts(id, -2, color)) {
      if (part.tex) continue;
      P.push(); this.applyDisplay(part.gnd); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]); this.emit(out, part.quads, IDENTITY, lw); P.pop();
    }
  }
  /** SwingState.getAnimation */
  private attack(partial: number): number { return this.anim >= this.oAnim ? this.oAnim + (this.anim - this.oAnim) * partial : this.oAnim + (this.anim + 1 - this.oAnim) * partial; }

  /**
   * Fills the batches for one frame. `view` is the camera rotation (world to view, without view bobbing), `bob` the view
   * bobbing matrix or null, `light` the packed world light at the player's eyes, `use` the item use in progress.
   */
  get activating(): boolean { return !!this.activation; }
  /** the hands and what they hold (`arms`), and the item activation over them */
  build(partial: number, view: Mat, bob: Mat | null, pitch: number, yaw: number, light: number, use: UseState | null = null, arms = true) {
    this.items.reset(); this.skin.reset(); this.entity.reset(); this.pitchNow = pitch;
    if (!arms) { this.activationItem(partial); return; }
    const P = this.pose, lw = lightWord(light); P.reset();
    if (bob) P.mul(bob);
    P.rotate(0, (pitch - (this.xBobO + (this.xBob - this.xBobO) * partial)) * 0.1);
    P.rotate(1, (yaw - (this.yBobO + (this.yBob - this.yBobO) * partial)) * 0.1);
    const attack = this.attack(partial), swinging = this.swingDur >= 0 || attack > 0;
    const scale = (st: Stack | null) => (st ? this.assets.items?.[st.id]?.swapScale ?? 1 : 1);
    // FirstPersonHandsAndItemsRenderer.submitHandsWithItems: the main hand, then the off hand. While a bow or a crossbow is
    // drawn only the hand that draws it is shown, and a loaded crossbow in the main hand is held alone (evaluateWhichHandsToRender).
    const mainId = this.heldMain?.id, offId = this.heldOff?.id, ranged = (id?: string) => id === 'bow' || id === 'crossbow';
    const loaded = (st: Stack | null) => st?.id === 'crossbow' && chargeLook(st) !== -1;
    let only = -1;
    if (ranged(mainId) || ranged(offId)) {
      if (!use) only = loaded(this.heldMain) ? 0 : -1;
      else if (use.kind === 'bow' || use.kind === 'crossbow') only = use.hand;
      else only = use.hand === 0 && loaded(this.heldOff) ? 0 : -1;
    }
    if (only !== 1) {
      P.push();
      this.arm(0, this.shown, swinging && this.swingHand === 0 ? attack : 0, swinging && this.swingHand === 0, scale(this.shown) * (1 - (this.oHeight + (this.height - this.oHeight) * partial)), use && use.hand === 0 ? use : null, partial, view, lw);
      P.pop();
    }
    if (this.shownOff && only !== 0) {
      P.push();
      this.arm(1, this.shownOff, swinging && this.swingHand === 1 ? attack : 0, swinging && this.swingHand === 1, scale(this.shownOff) * (1 - (this.oHeightOff + (this.heightOff - this.oHeightOff) * partial)), use && use.hand === 1 ? use : null, partial, view, lw);
      P.pop();
    }
    this.activationItem(partial);
  }
  /** ScreenEffectRenderer.renderItemActivationAnimation: the item flies up from far away, spins and settles, at full light */
  private activationItem(partial: number) {
    const act = this.activation; if (!act) return;
    const P = this.pose, scale = (40 - act.ticks + partial) / 40, ts = scale * scale, tc = scale * ts;
    const smooth = 10.25 * tc * ts - 24.95 * ts * ts + 25.5 * tc - 13.8 * ts + 4 * scale, pi = smooth * Math.PI;
    const offX = act.offX * 0.3 * this.aspect, offY = act.offY * 0.3, sway = Math.abs(Math.sin(pi * 2));
    P.reset(); P.translate(offX * sway, offY * sway, -10 + 9 * Math.sin(pi));
    P.scale(0.8, 0.8, 0.8); P.rotate(1, 900 * Math.abs(Math.sin(pi))); P.rotate(0, 6 * Math.cos(scale * 8)); P.rotate(2, 6 * Math.cos(scale * 8));
    const lw = lightWord(0xff);
    for (const part of this.parts(act.id, -2)) {
      P.push(); this.applyDisplay(part.fixed ?? null); P.translate(-0.5, -0.5, -0.5); if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      this.emit(part.tex ? this.entity.get(part.tex, part.mode ?? 0) : this.items, part.quads, IDENTITY, lw);
      P.pop();
    }
  }
  /** renderPlayerArm: the bare arm (0 right, 1 left), swinging with the attack */
  private playerArm(hand: number, attack: number, inv: number, view: Mat, lw: number) {
    const P = this.pose, m = hand === 0 ? 1 : -1, sq = Math.sqrt(attack);
    P.translate(m * (-0.3 * Math.sin(sq * Math.PI) + 0.64000005), 0.4 * Math.sin(sq * Math.PI * 2) + -0.6 + inv * -0.6, -0.4 * Math.sin(attack * Math.PI) + -0.71999997);
    P.rotate(1, m * 45);
    P.rotate(1, m * Math.sin(sq * Math.PI) * 70);
    P.rotate(2, m * Math.sin(attack * attack * Math.PI) * -20);
    P.translate(m * -1, 3.6, 3.5);
    P.rotate(2, m * 120); P.rotate(0, 200); P.rotate(1, m * -135);
    P.translate(m * 5.6, 0, 0);
    this.handModel(hand, view, lw);
  }
  /** AvatarRenderer.renderRightHand and renderLeftHand: the arm part at its default pose (zRot 0.1, the left one -0.1) */
  private handModel(hand: number, view: Mat, lw: number) {
    const P = this.pose;
    // (the sleeve as the skin customisation has it)
    const s = this.slim, dy = (s ? 2.5 : 2) / 16;
    if (hand === 0) { const arm = s ? ARM_SLIM : ARM; P.translate(-5 / 16, dy, 0); P.rotate(2, 0.1 / DEG); this.emit(this.skin, this.sleeves[0] ? [...arm, ...(s ? SLEEVE_SLIM : SLEEVE)] : arm, view, lw); }
    else { const arm = s ? ARM_LEFT_SLIM : ARM_LEFT; P.translate(5 / 16, dy, 0); P.rotate(2, -0.1 / DEG); this.emit(this.skin, this.sleeves[1] ? [...arm, ...(s ? SLEEVE_LEFT_SLIM : SLEEVE_LEFT)] : arm, view, lw); }
  }
  /** renderTwoHandedMap and renderOneHandedMap */
  private mapInHand(hand: number, st: Stack, attack: number, inv: number, view: Mat, lw: number) {
    const P = this.pose, side = this.side(hand), m = side === 0 ? 1 : -1, sq = Math.sqrt(attack);
    if (hand === 0 && !this.shownOff) {
      // in front of the player between both hands, tipped up as they look down
      P.translate(0, (0.2 * Math.sin(attack * Math.PI)) / 2, -0.4 * Math.sin(sq * Math.PI));
      const tilt = mapTilt(this.pitchNow);
      P.translate(0, 0.04 + inv * -1.2 + tilt * -0.5, -0.72);
      P.rotate(0, tilt * -85);
      // renderMapHand for the right arm and the left
      P.push(); P.rotate(1, 90);
      for (const h of [0, 1]) { const k = h === 0 ? 1 : -1; P.push(); P.rotate(1, 92); P.rotate(0, 45); P.rotate(2, k * -41); P.translate(k * 0.3, -1.1, 0.45); this.handModel(h, view, lw); P.pop(); }
      P.pop();
      P.rotate(0, Math.sin(sq * Math.PI) * 20);
      P.scale(2, 2, 2);
      this.drawMap(st, lw);
      return;
    }
    // in one hand, to its side, with the bare arm under it
    P.translate(m * 0.125, -0.125, 0);
    P.push(); P.rotate(2, m * 10); this.playerArm(side, attack, inv, view, lw); P.pop();
    P.push();
    P.translate(m * 0.51, -0.08 + inv * -1.2, -0.75);
    const xs = Math.sin(sq * Math.PI);
    P.translate(m * -0.5 * xs, 0.4 * Math.sin(sq * Math.PI * 2) - 0.3 * xs, -0.3 * Math.sin(attack * Math.PI));
    P.rotate(0, xs * -45); P.rotate(1, m * xs * -30);
    this.drawMap(st, lw);
    P.pop();
  }
  /** renderMap: the paper (checkered under a map with data) a little larger than the picture, then the picture */
  private drawMap(st: Stack, lw: number) {
    const P = this.pose, look = this.mapLook(st.map);
    P.rotate(1, 180); P.rotate(2, 180); P.scale(0.38, 0.38, 0.38); P.translate(-0.5, -0.5, 0); P.scale(0.0078125, 0.0078125, 0.0078125);
    poseQuad(P, this.entity, look ? '_map/map_background_checkerboard' : '_map/map_background', NO_CULL, lw, [[-7, 135, 0, 0, 1], [135, 135, 0, 1, 1], [135, -7, 0, 1, 0], [-7, -7, 0, 0, 0]]);
    if (look) drawMapSurface(P, this.entity, look, false, lw, -0.02, this.mapText);
  }
  /**
   * submitArmWithItem: hand 0 is the main hand, 1 the off hand; the arm of each follows the main hand option (and
   * everything sideways is mirrored for the left arm)
   */
  private arm(hand: number, st: Stack | null, attack: number, swinging: boolean, inv: number, use: UseState | null, partial: number, view: Mat, lw: number) {
    const P = this.pose, side = this.side(hand), m = side === 0 ? 1 : -1, sq = Math.sqrt(attack);
    if (!st) {
      if (hand !== 0) return;
      this.playerArm(side, attack, inv, view, lw);
      return;
    }
    // a map (MAP_ID): held in both hands when it is in the main hand and the other is empty, else in one
    if (st.map !== undefined) { this.mapInHand(hand, st, attack, inv, view, lw); return; }
    // the use in progress counts for this hand only while it still shows the item that is used
    if (use && use.id !== st.id) use = null;
    if (st.id === 'crossbow') { this.crossbow(hand, st, attack, use, partial, inv, view, lw); return; }
    if (use && use.kind === 'eat') {
      // applyEatTransform: the item comes up to the mouth and bobs while it is eaten
      const left = use.left - partial + 1, prog = left / use.total;
      if (prog < 0.8) P.translate(0, Math.abs(Math.cos((left / 4) * Math.PI) * 0.1), 0);
      const pow = 1 - Math.pow(prog, 27);
      P.translate(pow * 0.6 * m, pow * -0.5, 0); P.rotate(1, m * pow * 90); P.rotate(0, pow * 10); P.rotate(2, m * pow * 30);
    }
    // applyItemArmTransform, swingArm (translation, then applyItemArmAttackTransform); a spear being charged keeps the
    // hand up (ItemUseAnimation.SPEAR has its own arm transform)
    const spear = !!use && use.kind === 'spear';
    P.translate(m * 0.56, -0.52 + (spear ? 0 : inv * -0.6), -0.72);
    if (spear) firstPersonUse(P, this.data.get(st.id, 'kinetic_weapon') ?? {}, use!.total - (use!.left - partial + 1), use!.feedback ?? 0, m);
    let variant = chargeLook(st);
    if (use) variant = this.usingVariant(st.id, use.total - use.left);
    else if (st.id === 'fishing_rod' && this.castIn(hand)) variant = Hand.CAST;
    if (use && use.kind === 'bow') {
      // ItemUseAnimation.BOW: the bow turns upright in front of the eye, comes closer as it is drawn and trembles when it is taut
      P.translate(m * -0.2785682, 0.18344387, 0.15731531);
      P.rotate(0, -13.935); P.rotate(1, m * 35.3); P.rotate(2, m * -9.785);
      const held = use.total - (use.left - partial + 1);
      let power = held / 20; power = (power * power + power * 2) / 3; if (power > 1) power = 1;
      if (power > 0.1) P.translate(0, Math.sin((held - 0.1) * 1.3) * (power - 0.1) * 0.004, 0);
      P.translate(0, 0, power * 0.04);
      P.scale(1, 1, 1 + power * 0.2);
      P.rotate(1, m * -45);
    }
    if (use && use.kind === 'brush') {
      // applyBrushTransform: the brush held flat and swept from side to side, once every ten ticks
      const t = 1 - ((use.left % 10) - partial + 1) / 10, swipe = -15 + 75 * Math.cos(t * 2 * Math.PI);
      if (m > 0) { P.translate(-0.25, 0.22, 0.35); P.rotate(0, -80); P.rotate(1, 90); P.rotate(2, 0); P.rotate(0, swipe); }
      else { P.translate(0.1, 0.83, 0.35); P.rotate(0, -80); P.rotate(1, -90); P.rotate(0, swipe); P.translate(-0.3, 0.22, 0.35); }
    }
    if (use && use.kind === 'trident') {
      // ItemUseAnimation.TRIDENT: the trident goes up over the shoulder, is drawn back over half a second and trembles once ready
      P.translate(m * -0.5, 0.7, 0.1);
      P.rotate(0, -55); P.rotate(1, m * 35.3); P.rotate(2, m * -9.785);
      const held = use.total - (use.left - partial + 1);
      let power = held / 10; if (power > 1) power = 1;
      if (power > 0.1) P.translate(0, Math.sin((held - 0.1) * 1.3) * (power - 0.1) * 0.004, 0);
      P.translate(0, 0, power * 0.2);
      P.scale(1, 1, 1 + power * 0.2);
      P.rotate(1, m * -45);
    }
    // (ItemUseAnimation.BLOCK: a shield moves by its blocking model alone); a stab (a spear) is thrust instead of swung;
    // during a riptide spin whatever is held points ahead along the flight
    if (!use && this.spinning) { P.translate(m * -0.4, 0.8, 0.3); P.rotate(1, m * 65); P.rotate(2, m * -85); }
    else if (!use && swinging && this.swingType === 'stab') firstPersonAttack(P, attack, m);
    else if (use ? use.kind === 'bundle' : swinging && this.swingType !== 'none') {
      // (ItemUseAnimation.BUNDLE: the arm swings as it would without the use)
      P.translate(m * -0.4 * Math.sin(sq * Math.PI), 0.2 * Math.sin(sq * Math.PI * 2), -0.2 * Math.sin(attack * Math.PI));
      P.rotate(1, m * (45 + Math.sin(attack * attack * Math.PI) * -20));
      const xz = Math.sin(sq * Math.PI);
      P.rotate(2, m * xz * -20); P.rotate(0, xz * -80); P.rotate(1, m * -45);
    }
    this.emitArmItem(side, st.id, variant, view, lw, st as TintStack);
  }
  /**
   * FirstPersonHandsAndItemsRenderer.submitArmWithItem for a crossbow: always held out in front, drawn back towards the face
   * while it charges, and once loaded raised to aim along the middle of the view (the main hand only, not while swinging)
   */
  private crossbow(hand: number, st: Stack, attack: number, use: UseState | null, partial: number, inv: number, view: Mat, lw: number) {
    const P = this.pose, side = this.side(hand), m = side === 0 ? 1 : -1, sq = Math.sqrt(attack), look = chargeLook(st);
    P.translate(m * 0.56, -0.52 + inv * -0.6, -0.72);
    let variant = look;
    if (use && use.left > 0 && look === -1) {
      P.translate(m * -0.4785682, -0.094387, 0.05731531);
      P.rotate(0, -11.935); P.rotate(1, m * 65.3); P.rotate(2, m * -9.785);
      const held = use.total - (use.left - partial + 1), charge = use.charge ?? 25;
      let power = charge > 0 ? held / charge : 1; if (power > 1) power = 1;
      if (power > 0.1) P.translate(0, Math.sin((held - 0.1) * 1.3) * (power - 0.1) * 0.004, 0);
      P.translate(0, 0, power * 0.04);
      P.scale(1, 1, 1 + power * 0.2);
      P.rotate(1, m * -45);
      // CrossbowPull: the ticks of use over the charge time, against the thresholds of a 25 tick charge
      variant = this.usingVariant(st.id, charge > 0 ? ((use.total - use.left) * 25) / charge : 25);
    } else {
      // swingArm, then the aim of a loaded crossbow
      P.translate(m * -0.4 * Math.sin(sq * Math.PI), 0.2 * Math.sin(sq * Math.PI * 2), -0.2 * Math.sin(attack * Math.PI));
      P.rotate(1, m * (45 + Math.sin(attack * attack * Math.PI) * -20));
      const xz = Math.sin(sq * Math.PI);
      P.rotate(2, m * xz * -20); P.rotate(0, xz * -80); P.rotate(1, m * -45);
      if (look !== -1 && attack < 0.001 && hand === 0) { P.translate(m * -0.641864, 0, 0); P.rotate(1, m * 10); }
    }
    this.emitArmItem(side, st.id, variant, view, lw, st as TintStack);
  }
  /** the item of an arm (0 right, 1 left) in its display transform for that hand */
  private emitArmItem(hand: number, id: string, variant: number, view: Mat, lw: number, st: TintStack | null = null) {
    const P = this.pose, foil = this.foil(id, st);
    for (const part of this.parts(id, variant, -1, st)) {
      P.push();
      // ItemTransform.apply, then the layer's local transformation
      this.applyDisplay(hand === 0 ? part.fp : part.fpl, hand !== 0);
      P.translate(-0.5, -0.5, -0.5);
      if (part.shift) P.translate(part.shift[0], part.shift[1], part.shift[2]);
      this.emit(part.tex ? this.entity.get(part.tex, part.mode ?? 0) : this.items, part.quads, view, lw);
      if (foil) this.glint(this.entity, part.quads, !!part.tex, view, lw);
      P.pop();
    }
  }
}
// a stack shows anew (the hand drops and comes back up) when it is another item or a loaded crossbow is no longer, or newly, loaded
function same(a: Stack | null, b: Stack | null): boolean { return a === b || (a !== null && b !== null && a.id === b.id && a.count === b.count && chargedLook(a) === chargedLook(b)); }
