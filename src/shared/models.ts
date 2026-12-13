// Runtime block model baking: blockstate variant/multipart resolution per state id, element baking with
// element rotation, blockstate rotation and uvlock, following the game's FaceBakery conventions.
import type { Blocks } from './blocks';
import { DIRS } from './stateinfo';

export interface AssetsJson {
  atlas: {
    width: number; height: number; names: string[]; x: number[]; y: number[]; size: number[]; alpha: number[]; avg: number[]; mip: string[]; bias: number[];
    /** the room around each sprite where the atlas was laid out again for the terrain's filtering (padAtlas) */
    pad?: number[];
    anims: { sprite: number; size: number; count: number; interpolate: boolean; frames: { index: number; time: number }[]; y: number }[];
  };
  models: Record<string, { ao: boolean; particle: string | null; elements: any[]; gui?: DisplayTransform | null; fp?: DisplayTransform | null; /** first person left hand, third person right and left hand, where the model defines them */ fpl?: DisplayTransform | null; tp?: DisplayTransform | null; tpl?: DisplayTransform | null; /** the ground transform: how the model lies as a dropped item */ gnd?: DisplayTransform | null; /** in an item frame (FIXED) */ fixed?: DisplayTransform | null; /** worn on the head (HEAD) */ head?: DisplayTransform | null; /** on a shelf (ON_SHELF) */ shelf?: DisplayTransform | null; side?: boolean; layers?: string[] }>;
  items?: Record<string, {
    parts: ItemPartJson[]; block: string | null; stack: number; name: string; noSwap?: boolean; swapScale?: number;
    /** the model of the icon and of the dropped item, where it differs from the one a hand holds */ gui?: ItemPartJson[];
    /** the models shown while the item is used, each from a number of ticks of use on (null: from the start) */ using?: { min: number | null; parts: ItemPartJson[] }[];
    /** a loaded crossbow's models by what it holds (ChargeType: arrow, rocket) */ charged?: Record<string, ItemPartJson[]>;
    /** a fishing rod with its line out (FishingRodCast) */ cast?: ItemPartJson[];
    /** trimmed armour's models by trim material (SelectItemModel on trim_material) */ trims?: Record<string, ItemPartJson[]>;
    /** SelectItemModel on block_state: the models by the value of one property of the block the stack places */ blockStates?: { prop: string; cases: Record<string, ItemPartJson[]> };
    /** a needle (compasses, the clock): every frame, and the tree that picks one (RangeSelectItemModel on compass and time) */
    frames?: ItemPartJson[][]; needle?: NeedleNode;
    /** an open bundle in the GUI, its back and its front (the selected item goes between) */ bundleOpen?: { back: ItemPartJson[]; front: ItemPartJson[] };
  }>;
  /** EquipmentClientInfo: the texture layers of an equipment asset per layer type (humanoid, humanoid_leggings) */
  equipment?: Record<string, Record<string, { texture: string; dye?: number; dyeable?: boolean }[]>>;
  /** EquipmentClientInfo.trimOverrides: the palette (or texture) a trim of a material or pattern takes on this equipment */
  equipmentTrims?: Record<string, { material: string | null; pattern: string | null; palette: string | null; texture: string | null }[]>;
  tabs?: { id: string; title: string; row: string; column: number; icon: string; items: string[] }[];
  /** the item ids in registry order */
  order?: string[];
  blockstates: Record<string, BlockstateDef>;
}
/**
 * a block state definition: its variants or its multipart; `under` is the definition of a resource pack below (or the game's)
 * that gives the states a pack's variants leave out their models (BlockStateModelLoader.loadBlockStateDefinitionStack)
 */
export interface BlockstateDef { variants?: [string, VariantDef[]][]; multipart?: { when: any; apply: VariantDef[] }[]; under?: BlockstateDef }
/**
 * the item model tree of a needle: a fixed frame, a RangeSelectItemModel on compass or time (its thresholds and frames), a
 * ConditionalItemModel on has_component, or a SelectItemModel on context_dimension
 */
export type NeedleNode = { frame: number }
  | { range: 'compass' | 'time'; target?: string; source?: string; wobble: boolean; scale: number; thresholds: number[]; frames: number[]; fallback: number }
  | { component: string; on_true: NeedleNode; on_false: NeedleNode }
  | { dimension: Record<string, NeedleNode>; fallback: NeedleNode };
export interface ItemPartJson { model: string; tints: number[]; shift: number[] | null; special?: string; /** ItemTintSource kinds that depend on the stack ('potion', 'dye', 'firework'; '' for the others) */ kinds?: string[]; }
export interface VariantDef { model: string; x: number; y: number; uvlock: boolean; weight: number; }
export interface DisplayTransform { r: number[]; t: number[]; s: number[]; }
/** CardinalLighting by face (down, up, north, south, west, east): DEFAULT, or NETHER where the dimension type says so */
export const SHADE = [0.5, 1.0, 0.8, 0.8, 0.6, 0.6];
export function setCardinalLighting(type: string) { const v = type === 'nether' ? [0.9, 0.9, 0.8, 0.8, 0.6, 0.6] : [0.5, 1.0, 0.8, 0.8, 0.6, 0.6]; for (let i = 0; i < 6; i++) SHADE[i] = v[i]; }
export interface Quad {
  p: Float32Array;   // 4 vertices xyz in block units
  uv: Float32Array;  // 4 vertices atlas uv
  dir: number;       // nearest face direction of the final geometry
  cull: number;      // cull direction or -1
  tint: number; shade: number; layer: number; emission: number;
  mn: Float32Array; mx: Float32Array; // bounds
}
export interface Baked { quads: Quad[]; ao: boolean; }
export interface Slot { alts: Baked[]; weights: number[]; total: number; }

const FACE_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
// FaceInfo vertex order: which of (min|max) per axis, 4 vertices per face (0 = min, 1 = max)
const FACE_INFO: number[][][] = [
  [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]],
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]],
  [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]],
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]],
  [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]],
];
function defaultUV(d: number, f: number[], t: number[]): number[] {
  switch (d) {
    case 0: return [f[0], 16 - t[2], t[0], 16 - f[2]];
    case 1: return [f[0], f[2], t[0], t[2]];
    case 2: return [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]];
    case 3: return [f[0], 16 - t[1], t[0], 16 - f[1]];
    case 4: return [f[2], 16 - t[1], t[2], 16 - f[1]];
    default: return [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]];
  }
}
/** projection of a point (0..1 block units) onto a face's default uv space (0..1) */
function projUV(d: number, p: number[]): [number, number] {
  switch (d) {
    case 0: return [p[0], 1 - p[2]];
    case 1: return [p[0], p[2]];
    case 2: return [1 - p[0], 1 - p[1]];
    case 3: return [p[0], 1 - p[1]];
    case 4: return [p[2], 1 - p[1]];
    default: return [1 - p[2], 1 - p[1]];
  }
}
type M3 = number[]; // row-major 3x3
const mulMV = (m: M3, v: number[]) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const mulMM = (a: M3, b: M3): M3 => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
const rnd = (v: number) => Math.round(v * 1e6) / 1e6;
function rotAxis(axis: string, deg: number): M3 {
  const a = (deg * Math.PI) / 180, c = rnd(Math.cos(a)), s = rnd(Math.sin(a));
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
function nearestDir(n: number[]): number { let best = -1, bv = 0; for (let i = 0; i < 6; i++) { const v = DIRS[i][0] * n[0] + DIRS[i][1] * n[1] + DIRS[i][2] * n[2]; if (v >= 0 && v > bv) { bv = v; best = i; } } return best; }

export class StateModels {
  private bakedCache = new Map<string, Baked>();
  private slotCache = new Map<number, Slot[]>();
  private texIndex = new Map<string, number>();
  constructor(public blocks: Blocks, public assets: AssetsJson) { assets.atlas.names.forEach((n, i) => this.texIndex.set(n, i)); }
  /** the baked models let go (the resource packs changed the sprites: the layer of a face follows its sprite's transparency) */
  clearCache() { this.bakedCache.clear(); this.slotCache.clear(); }
  /** the resource packs changed the models, block states or sprites: everything is baked again from what the assets say now */
  reset() { this.clearCache(); this.texIndex.clear(); this.assets.atlas.names.forEach((n, i) => this.texIndex.set(n, i)); }
  tex(name: string): number { return this.texIndex.get(name) ?? -1; }
  /** a sprite a model names (one the atlas does not have: the missing texture, where a resource pack's model needed it) */
  modelTex(name: string): number { return this.texIndex.get(name) ?? this.texIndex.get('missingno') ?? -1; }
  /**
   * the definition that gives a state its model, and how far down the stack of resource packs it is: the top one, unless its
   * variants leave the state out
   */
  private defFor(state: number, name: string, props: Record<string, string>): [BlockstateDef, number] | null {
    let def: BlockstateDef | undefined = this.assets.blockstates[name], depth = 0;
    while (def) {
      if (!def.variants || def.variants.some(([key]) => keyMatches(key, props))) return [def, depth];
      def = def.under; depth++;
    }
    return null;
  }
  /** uv rect (u0, v0, u1, v1) of a texture tile in atlas space */
  tileUV(index: number): [number, number, number, number] { const a = this.assets.atlas, x = a.x[index], y = a.y[index], s = a.size[index]; return [x / a.width, y / a.height, (x + s) / a.width, (y + s) / a.height]; }

  /** identifies what a state looks like: states with equal keys render the same (leaf distances, powered flags without a model, ...) */
  renderKey(state: number): string {
    const b = this.blocks, name = b.name(state);
    if (!this.assets.blockstates[name]) return name;
    const props = b.propsOf(state), found = this.defFor(state, name, props);
    if (!found) return name;
    const [def, depth] = found, pre = depth ? name + '#' + depth : name;
    if (def.variants) { for (const [key] of def.variants) if (keyMatches(key, props)) return pre + '|' + key; return pre; }
    let k = pre; (def.multipart ?? []).forEach((part, i) => { if (matches(part.when, props)) k += '|' + i; });
    return k;
  }
  slots(state: number): Slot[] {
    let s = this.slotCache.get(state);
    if (s) return s;
    s = [];
    const b = this.blocks, name = b.name(state), props = this.assets.blockstates[name] ? b.propsOf(state) : null, def = props ? this.defFor(state, name, props)?.[0] : undefined;
    if (def && props) {
      const mk = (vs: VariantDef[]): Slot => ({ alts: vs.map((v) => this.bake(v)), weights: vs.map((v) => v.weight), total: vs.reduce((t, v) => t + v.weight, 0) });
      if (def.variants) {
        for (const [key, vs] of def.variants) if (keyMatches(key, props)) { s.push(mk(vs)); break; }
      } else if (def.multipart) {
        for (const part of def.multipart) if (matches(part.when, props)) s.push(mk(part.apply));
      }
    }
    this.slotCache.set(state, s);
    return s;
  }

  bake(v: VariantDef): Baked {
    const key = `${v.model}|${v.x}|${v.y}|${v.uvlock ? 1 : 0}`;
    let baked = this.bakedCache.get(key);
    if (baked) return baked;
    const model = this.assets.models[v.model], quads: Quad[] = [];
    baked = { quads, ao: model ? model.ao : true };
    this.bakedCache.set(key, baked);
    if (!model) return baked;
    const atlas = this.assets.atlas;
    // blockstate rotation: x then y, clockwise (negative angles)
    const hasRot = v.x !== 0 || v.y !== 0;
    const R = hasRot ? mulMM(rotAxis('y', -v.y), rotAxis('x', -v.x)) : null;
    for (const el of model.elements) {
      const f: number[] = el.from, t: number[] = el.to;
      // element rotation matrix (with optional rescale) around origin
      let E: M3 | null = null, origin = [0.5, 0.5, 0.5];
      const r = el.rotation;
      if (r) {
        origin = (r.origin ?? [8, 8, 8]).map((q: number) => q / 16);
        if (r.axis !== undefined) E = r.angle ? rotAxis(r.axis, r.angle) : null;
        else E = mulMM(rotAxis('z', r.z ?? 0), mulMM(rotAxis('y', r.y ?? 0), rotAxis('x', r.x ?? 0)));
        if (E && r.rescale) {
          const sc = [0, 1, 2].map((ax) => { const u = [0, 0, 0]; u[ax] = 1; const tv = mulMV(E!, u); return 1 / Math.max(Math.abs(tv[0]), Math.abs(tv[1]), Math.abs(tv[2])); });
          E = E.map((val, i) => val * sc[i % 3]); // post-multiply by scale (scale columns)
        }
      }
      for (let d = 0; d < 6; d++) {
        const face = el.faces[FACE_NAMES[d]];
        if (!face || !face.tex) continue;
        const ti = this.modelTex(face.tex); if (ti < 0) continue;
        const uvr: number[] = face.uv ?? defaultUV(d, f, t);
        const steps = (((face.rot || 0) / 90) | 0) & 3;
        const pos: number[][] = [], uvs: number[][] = [], orig: number[][] = [];
        for (let i = 0; i < 4; i++) {
          const c = FACE_INFO[d][i];
          let p = [(c[0] ? t[0] : f[0]) / 16, (c[1] ? t[1] : f[1]) / 16, (c[2] ? t[2] : f[2]) / 16];
          if (E) { const q = mulMV(E, [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]); p = [q[0] + origin[0], q[1] + origin[1], q[2] + origin[2]]; }
          orig.push(p);
          if (R) { const q = mulMV(R, [p[0] - 0.5, p[1] - 0.5, p[2] - 0.5]); p = [rnd(q[0] + 0.5), rnd(q[1] + 0.5), rnd(q[2] + 0.5)]; }
          pos.push(p);
          const vi = (i + steps) & 3;
          uvs.push([(vi === 0 || vi === 1 ? uvr[0] : uvr[2]) / 16, (vi === 0 || vi === 3 ? uvr[1] : uvr[3]) / 16]);
        }
        // final facing from the geometric normal
        const e1 = [pos[1][0] - pos[0][0], pos[1][1] - pos[0][1], pos[1][2] - pos[0][2]], e2 = [pos[2][0] - pos[0][0], pos[2][1] - pos[0][1], pos[2][2] - pos[0][2]];
        // GeometryUtils.normal(p0, p1, p2) = (p1 - p0) x (p2 - p0)
        let dir = nearestDir([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
        if (dir < 0) dir = 1;
        if (v.uvlock && R) {
          // uv lock: keep the texture oriented in world space. The lock is a 90 degree step rotation of uv space; find it by comparing
          // how the default projection of two face vertices changes under the blockstate rotation.
          const nd = nearestDir(mulMV(R, [DIRS[d][0], DIRS[d][1], DIRS[d][2]]));
          const a0 = projUV(d, orig[0]), a1 = projUV(d, orig[2]), b0 = projUV(nd, pos[0]), b1 = projUV(nd, pos[2]);
          const da = [a1[0] - a0[0], a1[1] - a0[1]], db = [b1[0] - b0[0], b1[1] - b0[1]];
          let k = 0, best = -Infinity;
          for (let q = 0; q < 4; q++) { // rotate da by q*90 degrees and compare with db
            const c = [1, 0, -1, 0][q], s = [0, 1, 0, -1][q], rx = da[0] * c - da[1] * s, ry = da[0] * s + da[1] * c, dot = rx * db[0] + ry * db[1];
            if (dot > best + 1e-9) { best = dot; k = q; }
          }
          if (k) for (const u of uvs) { const c = [1, 0, -1, 0][k], s = [0, 1, 0, -1][k], x = u[0] - 0.5, y = u[1] - 0.5; u[0] = x * c - y * s + 0.5; u[1] = x * s + y * c + 0.5; }
        }
        // FaceBakery.recalculateWinding: an element without a rotation of its own gets its corners back into the vertex order of the
        // face it ended up on (FaceInfo), so that the per vertex light of the block lighter lands on the right corners after a
        // blockstate rotation; the texture coordinates travel with their corners
        if (!r && R) {
          const lo = [9, 9, 9], hi = [-9, -9, -9];
          for (const q of pos) for (let a = 0; a < 3; a++) { if (q[a] < lo[a]) lo[a] = q[a]; if (q[a] > hi[a]) hi[a] = q[a]; }
          for (let i = 0; i < 4; i++) {
            const c = FACE_INFO[dir][i], wx = c[0] ? hi[0] : lo[0], wy = c[1] ? hi[1] : lo[1], wz = c[2] ? hi[2] : lo[2];
            let j = -1; for (let k = i; k < 4; k++) if (pos[k][0] === wx && pos[k][1] === wy && pos[k][2] === wz) { j = k; break; }
            if (j < 0) break;
            if (j !== i) { const tp = pos[i]; pos[i] = pos[j]; pos[j] = tp; const tu = uvs[i]; uvs[i] = uvs[j]; uvs[j] = tu; }
          }
        }
        // atlas coordinates with a tiny inset toward the face uv center to avoid bleeding
        const ax = atlas.x[ti], ay = atlas.y[ti], asz = atlas.size[ti];
        const cu = (uvs[0][0] + uvs[1][0] + uvs[2][0] + uvs[3][0]) / 4, cv = (uvs[0][1] + uvs[1][1] + uvs[2][1] + uvs[3][1]) / 4;
        const P = new Float32Array(12), UV = new Float32Array(8), mn = new Float32Array([9, 9, 9]), mx = new Float32Array([-9, -9, -9]);
        for (let i = 0; i < 4; i++) {
          P.set(pos[i], i * 3);
          for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[i][a]); mx[a] = Math.max(mx[a], pos[i][a]); }
          const u = uvs[i][0] + (cu - uvs[i][0]) * 0.002, w = uvs[i][1] + (cv - uvs[i][1]) * 0.002;
          UV[i * 2] = (ax + Math.min(1, Math.max(0, u)) * asz) / atlas.width; UV[i * 2 + 1] = (ay + Math.min(1, Math.max(0, w)) * asz) / atlas.height;
        }
        let cull = -1;
        if (face.cull) { const cd = FACE_NAMES.indexOf(face.cull); cull = R ? nearestDir(mulMV(R, [DIRS[cd][0], DIRS[cd][1], DIRS[cd][2]])) : cd; }
        const shadeDir = el.shadeDir ? FACE_NAMES.indexOf(el.shadeDir) : dir;
        quads.push({ p: P, uv: UV, dir, cull, tint: face.tint, shade: el.shade === false ? 1 : SHADE[shadeDir], layer: atlas.alpha[ti] === 2 ? 2 : atlas.alpha[ti], emission: el.emission || 0, mn, mx });
      }
    }
    return baked;
  }
}

/** VariantSelector.predicate: a variant's key ("" for every state, else property=value pairs split by commas) holds for the state */
function keyMatches(key: string, props: Record<string, string>): boolean {
  if (key === '') return true;
  for (const kv of key.split(',')) { const i = kv.indexOf('='); if (props[kv.slice(0, i)] !== kv.slice(i + 1)) return false; }
  return true;
}
function matches(when: any, props: Record<string, string>): boolean {
  if (!when) return true;
  if (when.OR) return (when.OR as any[]).some((w) => matches(w, props));
  if (when.AND) return (when.AND as any[]).every((w) => matches(w, props));
  for (const k in when) {
    let val = String(when[k]); const neg = val.startsWith('!'); if (neg) val = val.slice(1);
    const hit = val.split('|').includes(props[k]);
    if (hit === neg) return false;
  }
  return true;
}
