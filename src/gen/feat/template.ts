// Structure templates placed by features (TemplateFeature, FossilFeature): StructureTemplate.placeInWorld with rotation,
// structure processors, waterlogging of the placed blocks and the shape updates that follow.
import { f, getSeedBig } from '../num';
import { LegacyRandom, RandomSource } from '../random';
import { FEATURES, Core, typeOf } from './core';
import { MIN_Y, TOP_Y, DX, DY, DZ, UP, NORTH, SOUTH, EAST, WEST, CLOCKWISE, COUNTER_CLOCKWISE, OPPOSITE, DIR_NAMES, DIR_ID, OCEAN_FLOOR_WG } from './level';

/** Rotation.values(): NONE, CLOCKWISE_90, CLOCKWISE_180, COUNTERCLOCKWISE_90 */
const ROT_NAMES: Record<string, number> = { none: 0, clockwise_90: 1, '180': 2, clockwise_180: 2, counterclockwise_90: 3 };
const rotDir = (rot: number, d: number) => (d < 2 || rot === 0 ? d : rot === 1 ? CLOCKWISE[d] : rot === 2 ? OPPOSITE[d] : COUNTER_CLOCKWISE[d]);
/** StructureTemplate.transform without mirror, pivot at the origin */
const rotX = (rot: number, x: number, z: number) => (rot === 3 ? z : rot === 1 ? -z : rot === 2 ? -x : x);
const rotZ = (rot: number, x: number, z: number) => (rot === 3 ? -x : rot === 1 ? x : rot === 2 ? -z : z);

interface Tpl { sx: number; sy: number; sz: number; palettes: Int32Array[]; }
type Proc = (D: Core, s: number, x: number, y: number, z: number, r: RandomSource) => number;
interface Box { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; }

const TPL = new WeakMap<Core, Map<string, Tpl | null>>();
function template(D: Core, id: string): Tpl | null {
  let m = TPL.get(D); if (!m) { m = new Map(); TPL.set(D, m); }
  if (!id.includes(':')) id = 'minecraft:' + id;
  let t = m.get(id);
  if (t !== undefined) return t;
  const raw = D.data.structures?.[id];
  if (!raw) { m.set(id, null); return null; }
  const info = D.info, dynamic = D.tag('shulker_boxes'), blocks: number[] = raw.blocks;
  const palettes: Int32Array[] = (raw.palettes as any[][]).map((pal) => {
    const states = pal.map((q) => D.blocks.parse(q));
    // StructureTemplate.buildInfoList: full blocks, then other blocks, then block entities, each sorted by y, x, z
    const groups: number[][][] = [[], [], []];
    for (let i = 0; i < blocks.length; i += 4) {
      const s = states[blocks[i + 3]], hasNbt = raw.nbt && raw.nbt[i / 4] !== undefined;
      groups[hasNbt ? 2 : !dynamic[s] && info.collision[s] === 1 ? 0 : 1].push([blocks[i], blocks[i + 1], blocks[i + 2], s, hasNbt ? 1 : 0]);
    }
    const out: number[] = [];
    for (const g of groups) { g.sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2]); for (const q of g) out.push(...q); }
    return Int32Array.from(out);
  });
  t = { sx: raw.size[0], sy: raw.size[1], sz: raw.size[2], palettes };
  m.set(id, t); return t;
}

/** BlockState.rotate for the properties templates use (pillar axis, facing, side connections, 16 step rotation) */
export function rotateState(D: Core, s: number, rot: number): number {
  if (rot === 0) return s;
  const t = D.info.rotated(s, rot); if (t >= 0) return t;
  const b = D.blocks, props = b.props[b.stateBlock[s]];
  if (!props.length) return s;
  let out = s; const side: Record<string, string> = {}; let sides = false;
  for (const [name, values] of props) {
    if (name === 'axis') { if (rot !== 2) { const v = b.get(s, 'axis'); if (v === 'x' && values.includes('z')) out = b.with(out, 'axis', 'z'); else if (v === 'z' && values.includes('x')) out = b.with(out, 'axis', 'x'); } }
    else if (name === 'facing') { const v = DIR_NAMES[rotDir(rot, DIR_ID[b.get(s, 'facing')!])]; if (values.includes(v)) out = b.with(out, 'facing', v); }
    else if (name === 'rotation' && values.length === 16) out = b.with(out, 'rotation', String((+b.get(s, 'rotation')! + rot * 4) % 16));
    else if (name === 'north' || name === 'east' || name === 'south' || name === 'west') { side[name] = b.get(s, name)!; sides = true; }
  }
  if (sides) for (const d of [NORTH, EAST, SOUTH, WEST]) { const from = DIR_NAMES[d], to = DIR_NAMES[rotDir(rot, d)]; if (side[from] !== undefined && side[to] !== undefined) out = b.with(out, to, side[from]); }
  return out;
}

function processors(D: Core, def: any): Proc[] {
  if (def === undefined || def === null) return [];
  if (typeof def === 'string') def = D.data.processors?.[def.includes(':') ? def : 'minecraft:' + def];
  const list: any[] = Array.isArray(def) ? def : def?.processors ?? [];
  return list.map((p): Proc => {
    switch (typeOf({ type: p.processor_type })) {
      case 'block_rot': {
        const integrity = f(p.integrity), rottable = p.rottable_blocks !== undefined ? D.blockSet(p.rottable_blocks) : null;
        return (_D, s, _x, _y, _z, r) => ((!rottable || rottable[s] === 1) && !(r.nextFloat() <= integrity) ? -1 : s);
      }
      case 'protected_blocks': { const set = D.blockSet(p.value); return (D2, s, x, y, z) => (set[D2.L.get(x, y, z)] === 1 ? -1 : s); }
      case 'rule': {
        const rules = (p.rules as any[]).map((q) => ({ input: D.rule(q.input_predicate), loc: D.rule(q.location_predicate), out: D.state(q.output_state) }));
        return (D2, s, x, y, z) => {
          let rr: RandomSource | null = null; const rnd = () => (rr ??= new LegacyRandom(getSeedBig(x, y, z)));
          for (const q of rules) if (q.input(s, rnd() as any, y) && q.loc(D2.L.get(x, y, z), rnd() as any, y)) return q.out;
          return s;
        };
      }
      case 'nop': return (_D, s) => s;
      default: { const k = 'processor ' + p.processor_type; D.missing.set(k, (D.missing.get(k) ?? 0) + 1); return (_D, s) => s; }
    }
  });
}

/** StructureTemplate.placeInWorld */
function placeInWorld(D: Core, t: Tpl, px: number, py: number, pz: number, rot: number, box: Box | null, procs: Proc[], r: RandomSource): boolean {
  if (!t.palettes.length) return false;
  const L = D.L, b = D.blocks, infos = t.palettes[r.nextIntB(t.palettes.length)];
  if (infos.length === 0 || t.sx < 1 || t.sy < 1 || t.sz < 1) return false;
  const inside = (x: number, y: number, z: number) => box === null || (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1 && z >= box.z0 && z <= box.z1);
  // processBlockInfos
  const todo: number[] = [];
  for (let i = 0; i < infos.length; i += 5) {
    const x = px + rotX(rot, infos[i], infos[i + 2]), y = py + infos[i + 1], z = pz + rotZ(rot, infos[i], infos[i + 2]);
    if (!inside(x, y, z)) continue;
    let s = infos[i + 3];
    for (const p of procs) { s = p(D, s, x, y, z, r); if (s < 0) break; }
    if (s >= 0) todo.push(x, y, z, s);
  }
  const placed: number[] = [], toFill: number[] = [], locked = new Set<string>();
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  const waterlog = (x: number, y: number, z: number, s: number, fluid: number) => {
    if (b.get(s, 'waterlogged') !== 'false' || (fluid & 7) !== 5) return;
    L.set(x, y, z, b.with(s, 'waterlogged', 'true')); L.fluidTick(x, y, z, 5);
  };
  for (let i = 0; i < todo.length; i += 4) {
    const x = todo[i], y = todo[i + 1], z = todo[i + 2];
    if (!inside(x, y, z)) continue;
    const prev = L.fluid[L.get(x, y, z)], s = rotateState(D, todo[i + 3], rot);
    if (!L.set(x, y, z, s)) continue;
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z; if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
    placed.push(x, y, z);
    if ((L.fluid[s] & 4) !== 0) locked.add(x + ',' + y + ',' + z);
    else if (b.hasProp(s, 'waterlogged')) { waterlog(x, y, z, s, prev); if ((prev & 4) === 0) toFill.push(x, y, z); }
  }
  const FILL_DIRS = [UP, NORTH, EAST, SOUTH, WEST];
  for (let filled = true; filled && toFill.length; ) {
    filled = false;
    for (let i = 0; i < toFill.length; i += 3) {
      const x = toFill[i], y = toFill[i + 1], z = toFill[i + 2]; let fluid = L.fluid[L.get(x, y, z)];
      for (let k = 0; k < FILL_DIRS.length && (fluid & 4) === 0; k++) {
        const d = FILL_DIRS[k], nx = x + DX[d], ny = y + DY[d], nz = z + DZ[d], nf = L.fluid[L.get(nx, ny, nz)];
        if ((nf & 4) !== 0 && !locked.has(nx + ',' + ny + ',' + nz)) fluid = nf;
      }
      if ((fluid & 4) === 0) continue;
      const s = L.get(x, y, z);
      if (!b.hasProp(s, 'waterlogged')) continue;
      waterlog(x, y, z, s, fluid); filled = true; toFill.splice(i, 3); i -= 3;
    }
  }
  if (x0 <= x1) {
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1, shape = new Uint8Array(sx * sy * sz);
    for (let i = 0; i < placed.length; i += 3) shape[((placed[i] - x0) * sy + (placed[i + 1] - y0)) * sz + (placed[i + 2] - z0)] = 1;
    D.shapes.updateShapeAtEdge(L, L, L.random, shape, sx, sy, sz, x0, y0, z0);
    for (let i = 0; i < placed.length; i += 3) {
      const x = placed[i], y = placed[i + 1], z = placed[i + 2], s = L.get(x, y, z), ns = D.shapes.fromNeighbours(s, x, y, z, L, L, L.random);
      if (ns !== s) L.set(x, y, z, ns);
    }
  }
  return true;
}

FEATURES.template = (D, c, r, ox, oy, oz) => {
  // WeightedList.getRandomOrThrow
  const entries: any[] = c.templates; let total = 0; for (const e of entries) total += e.weight ?? 1;
  let pick = r.nextIntB(total), entry = entries[0];
  for (const e of entries) { pick -= e.weight ?? 1; if (pick < 0) { entry = e; break; } }
  const rots: number[] = entry.data.rotations ? entry.data.rotations.map((q: string) => ROT_NAMES[q] ?? 0) : [0, 1, 2, 3];
  const rot = rots[r.nextIntB(rots.length)], t = template(D, entry.data.id);
  if (!t) { const k = 'structure ' + entry.data.id; D.missing.set(k, (D.missing.get(k) ?? 0) + 1); return false; }
  // the template is centred on the origin: offsets along the rotated west and north directions
  const dw = rotDir(rot, WEST), dn = rotDir(rot, NORTH), hx = t.sx >> 1, hz = t.sz >> 1;
  const x = ox + DX[dw] * hx + DX[dn] * hz, z = oz + DZ[dw] * hx + DZ[dn] * hz;
  return placeInWorld(D, t, x, oy, z, rot, null, processors(D, c.processors), r);
};

FEATURES.fossil = (D, c, r, ox, oy, oz) => {
  const L = D.L, rot = r.nextIntB(4), index = r.nextIntB(c.fossil_structures.length);
  const base = template(D, c.fossil_structures[index]), overlay = template(D, c.overlay_structures[index]);
  if (!base || !overlay) { D.missing.set('fossil structures', (D.missing.get('fossil structures') ?? 0) + 1); return false; }
  const cx = ox >> 4, cz = oz >> 4, box: Box = { x0: cx * 16 - 16, y0: L.minY, z0: cz * 16 - 16, x1: cx * 16 + 31, y1: L.topY - 1, z1: cz * 16 + 31 };
  const sizeX = rot === 1 || rot === 3 ? base.sz : base.sx, sizeZ = rot === 1 || rot === 3 ? base.sx : base.sz;
  const lowX = ox + Math.trunc(-sizeX / 2), lowZ = oz + Math.trunc(-sizeZ / 2);
  let lowest = oy;
  for (let xs = 0; xs < sizeX; xs++) for (let zs = 0; zs < sizeZ; zs++) lowest = Math.min(lowest, L.height(OCEAN_FLOOR_WG, lowX + xs, lowZ + zs));
  const targetY = Math.max(lowest - 15 - r.nextIntB(10), L.minY + 10);
  // StructureTemplate.getZeroPositionWithTransform
  const ex = base.sx - 1, ez = base.sz - 1;
  const tx = lowX + (rot === 1 ? ez : rot === 2 ? ex : 0), tz = lowZ + (rot === 3 ? ex : rot === 2 ? ez : 0);
  // empty corners of the rotated bounding box
  const ax = tx, az = tz, bx = tx + rotX(rot, ex, ez), bz = tz + rotZ(rot, ex, ez);
  const mnx = Math.min(ax, bx), mxx = Math.max(ax, bx), mnz = Math.min(az, bz), mxz = Math.max(az, bz), mny = targetY, mxy = targetY + base.sy - 1;
  let empty = 0;
  for (const x of [mnx, mxx]) for (const y of [mny, mxy]) for (const z of [mnz, mxz]) { const s = L.get(x, y, z); if (L.isAir(s) || s === L.WATER || s === L.LAVA || D.blocks.stateBlock[s] === D.blocks.stateBlock[L.WATER] || D.blocks.stateBlock[s] === D.blocks.stateBlock[L.LAVA]) empty++; }
  if (empty > c.max_empty_corners_allowed) return false;
  placeInWorld(D, base, tx, targetY, tz, rot, box, processors(D, c.fossil_processors), r);
  placeInWorld(D, overlay, tx, targetY, tz, rot, box, processors(D, c.overlay_processors), r);
  return true;
};
