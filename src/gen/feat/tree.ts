// Trees: TreeFeature with trunk placers, foliage placers and tree decorators, fallen trees and huge mushrooms.
import { f, sinT, cosT } from '../num';
import { sampleInt } from '../providers';
import type { RandomSource } from '../random';
import { JHashSet } from '../jhash';
import { FEATURES, Core, Prov, typeOf } from './core';
import { MIN_Y, DX, DZ, HORIZONTAL, NORTH, SOUTH, EAST, WEST, UP, AXIS_NAME, CLOCKWISE, OPPOSITE, DIR_ID, DIR_NAMES, MOTION_BLOCKING_NO_LEAVES } from './level';

// ---------------- positions and java.util.HashSet iteration order
let OX = 0, OZ = 0;
export const setOrigin = (x: number, z: number) => { OX = x; OZ = z; };
export const pack = (x: number, y: number, z: number) => ((x - OX + 1024) * 2048 + (z - OZ + 1024)) * 512 + (y + 64);
export const ux = (k: number) => Math.floor(k / 1048576) - 1024 + OX;
export const uz = (k: number) => (Math.floor(k / 512) & 2047) - 1024 + OZ;
export const uy = (k: number) => (k & 511) - 64;
const hashOf = (k: number) => { const h = (Math.imul(uy(k) + Math.imul(uz(k), 31), 31) + ux(k)) | 0; return h ^ (h >>> 16); };
/** HashSet<BlockPos> with the exact layout of java.util.HashMap, so that iteration order matches the game */
export class JSet extends JHashSet { constructor() { super(hashOf); } }
const byY = (a: number, b: number) => uy(a) - uy(b);
function shuffle<T>(list: T[], r: RandomSource) { for (let i = list.length; i > 1; i--) { const j = r.nextIntB(i), t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; } }

interface Attach { x: number; y: number; z: number; radiusOffset: number; heightOffset: number; double: boolean; }
const attach = (x: number, y: number, z: number, radiusOffset = 0, double = false): Attach => ({ x, y, z, radiusOffset, heightOffset: 0, double });

/** shared state of one tree placement; also the TreeDecorator.Context */
class Tree {
  roots = new JSet(); trunks = new JSet(); foliage = new JSet(); decorations = new JSet();
  trunkProv: Prov; foliageProv: Prov; belowProv: Prov | null; replaceable: Uint8Array; logsTag: Uint8Array; leavesTag: Uint8Array; growThrough: Uint8Array | null = null;
  logs: number[] = []; leaves: number[] = []; rootList: number[] = [];
  constructor(public D: Core, public c: any, public r: RandomSource) {
    this.trunkProv = D.prov(c.trunk_provider); this.foliageProv = c.foliage_provider !== undefined ? D.prov(c.foliage_provider) : () => 0;
    this.belowProv = c.below_trunk_provider !== undefined ? D.prov(c.below_trunk_provider) : null;
    this.replaceable = D.tag('replaceable_by_trees'); this.logsTag = D.tag('logs'); this.leavesTag = D.tag('leaves');
    const tp = c.trunk_placer;
    if (tp && tp.can_grow_through) this.growThrough = D.blockSet(tp.can_grow_through);
    setOrigin(D.L.ox, D.L.oz);
  }
  get L() { return this.D.L; }
  setTrunk(x: number, y: number, z: number, s: number) { this.trunks.add(pack(x, y, z)); this.L.set(x, y, z, s); }
  setFoliage(x: number, y: number, z: number, s: number) { this.foliage.add(pack(x, y, z)); this.L.set(x, y, z, s); }
  setRoot(x: number, y: number, z: number, s: number) { this.roots.add(pack(x, y, z)); this.L.set(x, y, z, s); }
  setDeco(x: number, y: number, z: number, s: number) { this.decorations.add(pack(x, y, z)); this.L.set(x, y, z, s); }
  /** TreeFeature.validTreePos */
  validTreePos(x: number, y: number, z: number): boolean { const s = this.L.get(x, y, z); return this.L.isAir(s) || this.replaceable[s] === 1; }
  /** TrunkPlacer.validTreePos (may be widened by the trunk placer) */
  trunkValid(x: number, y: number, z: number): boolean { const s = this.L.get(x, y, z); return this.L.isAir(s) || this.replaceable[s] === 1 || (this.growThrough !== null && this.growThrough[s] === 1); }
  isFree(x: number, y: number, z: number): boolean { return this.trunkValid(x, y, z) || this.logsTag[this.L.get(x, y, z)] === 1; }
  isAirOrLeaves(x: number, y: number, z: number): boolean { const s = this.L.get(x, y, z); return this.L.isAir(s) || this.leavesTag[s] === 1; }
  placeBelow(x: number, y: number, z: number) { if (!this.belowProv) return; const s = this.belowProv(this.r, x, y, z); if (s >= 0) this.setTrunk(x, y, z, s); }
  placeLog(x: number, y: number, z: number, axis?: string): boolean {
    if (!this.trunkValid(x, y, z)) return false;
    let s = this.trunkProv(this.r, x, y, z);
    if (axis) s = this.D.trySet(s, 'axis', axis);
    this.setTrunk(x, y, z, s); return true;
  }
  placeLogIfFree(x: number, y: number, z: number) { if (this.isFree(x, y, z)) this.placeLog(x, y, z); }
  tryPlaceLeaf(x: number, y: number, z: number): boolean {
    const L = this.L, cur = L.get(x, y, z), b = this.D.blocks;
    if (b.hasProp(cur, 'persistent') && b.get(cur, 'persistent') === 'true') return false;
    if (!(L.isAir(cur) || this.replaceable[cur] === 1)) return false;
    let s = this.foliageProv(this.r, x, y, z);
    if (b.hasProp(s, 'waterlogged')) s = b.with(s, 'waterlogged', String(L.isSourceWater(cur)));
    this.setFoliage(x, y, z, s); return true;
  }
  // decorator context
  isAir(x: number, y: number, z: number): boolean { return this.L.isEmpty(x, y, z); }
  placeVine(x: number, y: number, z: number, dir: number) { this.setDeco(x, y, z, this.D.id('vine', { [DIR_NAMES[dir]]: 'true' })); }
}

// ---------------- trunk placers
type TrunkPlacer = (T: Tree, p: any, h: number, x: number, y: number, z: number) => Attach[];
const TRUNKS: Record<string, TrunkPlacer> = {
  // (26.4: trunk_width, a square trunk from its north west corner; two wide is a double trunk to the foliage)
  straight_trunk_placer: (T, p, h, x, y, z) => {
    const w = p.trunk_width !== undefined ? sampleInt(p.trunk_width, T.r) : 1, a = (w - 1) >> 1, bb = w >> 1;
    for (let zz = z - a; zz <= z + bb; zz++) for (let xx = x - a; xx <= x + bb; xx++) T.placeBelow(xx, y - 1, zz);
    for (let i = 0; i < h; i++) for (let zz = z - a; zz <= z + bb; zz++) for (let xx = x - a; xx <= x + bb; xx++) T.placeLog(xx, y + i, zz);
    return [attach(x - a, y + h, z - a, 0, w === 2)];
  },
  dark_oak_trunk_placer: (T, _p, h, x, y, z) => {
    const r = T.r, out: Attach[] = [];
    T.placeBelow(x, y - 1, z); T.placeBelow(x + 1, y - 1, z); T.placeBelow(x, y - 1, z + 1); T.placeBelow(x + 1, y - 1, z + 1);
    const lean = HORIZONTAL[r.nextIntB(4)], leanHeight = h - r.nextIntB(4); let leanSteps = 2 - r.nextIntB(3), tx = x, tz = z; const ey = y + h - 1;
    for (let dy = 0; dy < h; dy++) {
      if (dy >= leanHeight && leanSteps > 0) { tx += DX[lean]; tz += DZ[lean]; leanSteps--; }
      const yy = y + dy;
      if (T.isAirOrLeaves(tx, yy, tz)) { T.placeLog(tx, yy, tz); T.placeLog(tx + 1, yy, tz); T.placeLog(tx, yy, tz + 1); T.placeLog(tx + 1, yy, tz + 1); }
    }
    out.push(attach(tx, ey, tz, 0, true));
    for (let ox = -1; ox <= 2; ox++) for (let oz = -1; oz <= 2; oz++) {
      if ((ox < 0 || ox > 1 || oz < 0 || oz > 1) && r.nextIntB(3) <= 0) {
        const len = r.nextIntB(3) + 2;
        for (let b = 0; b < len; b++) T.placeLog(x + ox, ey - b - 1, z + oz);
        out.push(attach(x + ox, ey, z + oz));
      }
    }
    return out;
  },
  fancy_trunk_placer: (T, _p, treeHeight, ox, oy, oz) => {
    const r = T.r, height = treeHeight + 2, trunkHeight = Math.floor(height * 0.618);
    T.placeBelow(ox, oy - 1, oz);
    const clustersPerY = Math.min(1, Math.floor(1.382 + Math.pow((1.0 * height) / 13.0, 2.0))), trunkTop = oy + trunkHeight;
    let relY = height - 5;
    const coords: { x: number; y: number; z: number; base: number }[] = [{ x: ox, y: oy + relY, z: oz, base: trunkTop }];
    const floorF = (v: number) => Math.floor(v);
    const logAxis = (sx: number, sz: number, px: number, pz: number) => { const xd = Math.abs(px - sx), zd = Math.abs(pz - sz), m = Math.max(xd, zd); return m > 0 ? (xd === m ? 'x' : 'z') : 'y'; };
    const makeLimb = (sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, doPlace: boolean): boolean => {
      if (!doPlace && sx === ex && sy === ey && sz === ez) return true;
      const dx0 = ex - sx, dy0 = ey - sy, dz0 = ez - sz, steps = Math.max(Math.abs(dx0), Math.abs(dy0), Math.abs(dz0));
      const dx = steps ? f(dx0 / steps) : 0, dy = steps ? f(dy0 / steps) : 0, dz = steps ? f(dz0 / steps) : 0;
      for (let i = 0; i <= steps; i++) {
        const px = sx + floorF(f(0.5 + f(i * dx))), py = sy + floorF(f(0.5 + f(i * dy))), pz = sz + floorF(f(0.5 + f(i * dz)));
        if (doPlace) T.placeLog(px, py, pz, logAxis(sx, sz, px, pz));
        else if (!T.isFree(px, py, pz)) return false;
      }
      return true;
    };
    const treeShape = (y: number): number => {
      if (y < f(height * f(0.3))) return -1.0;
      const radius = f(height / 2.0), adjacent = f(radius - y); let distance = f(Math.sqrt(f(f(radius * radius) - f(adjacent * adjacent))));
      if (adjacent === 0) distance = radius; else if (Math.abs(adjacent) >= radius) return 0.0;
      return f(distance * 0.5);
    };
    const trim = (localY: number) => localY >= height * 0.2;
    for (; relY >= 0; relY--) {
      const shape = treeShape(relY);
      if (shape < 0) continue;
      for (let i = 0; i < clustersPerY; i++) {
        const radius = 1.0 * shape * (r.nextFloat() + 0.328), angle = f(r.nextFloat() * 2.0) * Math.PI;
        const x = radius * Math.sin(angle) + 0.5, z = radius * Math.cos(angle) + 0.5;
        const cx = ox + Math.floor(x), cy = oy + relY - 1, cz = oz + Math.floor(z);
        if (makeLimb(cx, cy, cz, cx, cy + 5, cz, false)) {
          const dx = ox - cx, dz = oz - cz, branchHeight = cy - Math.sqrt(dx * dx + dz * dz) * 0.381, branchTop = branchHeight > trunkTop ? trunkTop : Math.trunc(branchHeight);
          if (makeLimb(ox, branchTop, oz, cx, cy, cz, false)) coords.push({ x: cx, y: cy, z: cz, base: branchTop });
        }
      }
    }
    makeLimb(ox, oy, oz, ox, oy + trunkHeight, oz, true);
    for (const c of coords) if (!(c.x === ox && c.y === c.base && c.z === oz) && trim(c.base - oy)) makeLimb(ox, c.base, oz, c.x, c.y, c.z, true);
    const out: Attach[] = [];
    for (const c of coords) if (trim(c.base - oy)) out.push(attach(c.x, c.y, c.z));
    return out;
  },
  giant_trunk_placer: (T, _p, h, x, y, z) => {
    T.placeBelow(x, y - 1, z); T.placeBelow(x + 1, y - 1, z); T.placeBelow(x, y - 1, z + 1); T.placeBelow(x + 1, y - 1, z + 1);
    for (let hh = 0; hh < h; hh++) {
      T.placeLogIfFree(x, y + hh, z);
      if (hh < h - 1) { T.placeLogIfFree(x + 1, y + hh, z); T.placeLogIfFree(x + 1, y + hh, z + 1); T.placeLogIfFree(x, y + hh, z + 1); }
    }
    return [attach(x, y + h, z, 0, true)];
  },
  mega_jungle_trunk_placer: (T, p, h, x, y, z) => {
    const r = T.r, out = TRUNKS.giant_trunk_placer(T, p, h, x, y, z);
    for (let bh = h - 2 - r.nextIntB(4); bh > Math.trunc(h / 2); bh -= 2 + r.nextIntB(4)) {
      const angle = f(r.nextFloat() * f(Math.PI * 2)); let bx = 0, bz = 0;
      for (let b = 0; b < 5; b++) {
        bx = Math.trunc(f(1.5 + f(cosT(angle) * b))); bz = Math.trunc(f(1.5 + f(sinT(angle) * b)));
        T.placeLog(x + bx, y + bh - 3 + (b >> 1), z + bz);
      }
      out.push(attach(x + bx, y + bh, z + bz, -2, false));
    }
    return out;
  },
  forking_trunk_placer: (T, _p, h, x, y, z) => {
    const r = T.r, out: Attach[] = [];
    T.placeBelow(x, y - 1, z);
    const lean = HORIZONTAL[r.nextIntB(4)], leanHeight = h - r.nextIntB(4) - 1; let leanSteps = 3 - r.nextIntB(3), tx = x, tz = z, ey = -1000;
    for (let yo = 0; yo < h; yo++) {
      const yy = y + yo;
      if (yo >= leanHeight && leanSteps > 0) { tx += DX[lean]; tz += DZ[lean]; leanSteps--; }
      if (T.placeLog(tx, yy, tz)) ey = yy + 1;
    }
    if (ey !== -1000) out.push(attach(tx, ey, tz, 1, false));
    tx = x; tz = z;
    const branch = HORIZONTAL[r.nextIntB(4)];
    if (branch !== lean) {
      const branchPos = leanHeight - r.nextIntB(2) - 1; let steps = 1 + r.nextIntB(3); ey = -1000;
      for (let yo = branchPos; yo < h && steps > 0; steps--) {
        if (yo >= 1) { const yy = y + yo; tx += DX[branch]; tz += DZ[branch]; if (T.placeLog(tx, yy, tz)) ey = yy + 1; }
        yo++;
      }
      if (ey !== -1000) out.push(attach(tx, ey, tz, 0, false));
    }
    return out;
  },
  cherry_trunk_placer: (T, p, h, x, y, z) => {
    const r = T.r;
    T.placeBelow(x, y - 1, z);
    const first = Math.max(0, h - 1 + sampleInt(p.branch_start_offset_from_top, r));
    let second = Math.max(0, h - 1 + sampleInt(secondOffset(p), r));
    if (second >= first) second++;
    const count = sampleInt(p.branch_count, r), middle = count === 3, both = count >= 2;
    const trunkHeight = middle ? h : both ? Math.max(first, second) + 1 : first + 1;
    for (let i = 0; i < trunkHeight; i++) T.placeLog(x, y + i, z);
    const out: Attach[] = [];
    if (middle) out.push(attach(x, y + trunkHeight, z));
    const dir = HORIZONTAL[r.nextIntB(4)], axis = AXIS_NAME[dir];
    const branch = (bd: number, offset: number, continues: boolean): Attach => {
      let lx = x, ly = y + offset, lz = z;
      const endOff = h - 1 + sampleInt(p.branch_end_offset_from_top, r), extend = continues || endOff < offset;
      const dist = sampleInt(p.branch_horizontal_length, r) + (extend ? 1 : 0), ex = x + DX[bd] * dist, ey = y + endOff, ez = z + DZ[bd] * dist;
      for (let i = 0; i < (extend ? 2 : 1); i++) { lx += DX[bd]; lz += DZ[bd]; T.placeLog(lx, ly, lz, axis); }
      const up = ey > ly;
      for (;;) {
        const d = Math.abs(lx - ex) + Math.abs(ly - ey) + Math.abs(lz - ez);
        if (d === 0) return attach(ex, ey + 1, ez);
        const vertical = r.nextFloat() < f(Math.abs(ey - ly) / d);
        if (vertical) { ly += up ? 1 : -1; T.placeLog(lx, ly, lz); } else { lx += DX[bd]; lz += DZ[bd]; T.placeLog(lx, ly, lz, axis); }
      }
    };
    out.push(branch(dir, first, first < trunkHeight - 1));
    if (both) out.push(branch(OPPOSITE[dir], second, second < trunkHeight - 1));
    return out;
  },
  bending_trunk_placer: (T, p, h, x, y, z) => {
    const r = T.r, dir = HORIZONTAL[r.nextIntB(4)], logHeight = h - 1, out: Attach[] = [], minLeaves = p.min_height_for_leaves ?? 1;
    let px = x, py = y, pz = z;
    T.placeBelow(x, y - 1, z);
    for (let i = 0; i <= logHeight; i++) {
      if (i + 1 >= logHeight + r.nextIntB(2)) { px += DX[dir]; pz += DZ[dir]; }
      if (T.validTreePos(px, py, pz)) T.placeLog(px, py, pz);
      if (i >= minLeaves) out.push(attach(px, py, pz));
      py++;
    }
    const len = sampleInt(p.bend_length, r);
    for (let i = 0; i <= len; i++) {
      if (T.validTreePos(px, py, pz)) T.placeLog(px, py, pz);
      out.push(attach(px, py, pz));
      px += DX[dir]; pz += DZ[dir];
    }
    return out;
  },
  upwards_branching_trunk_placer: (T, p, h, x, y, z) => {
    const r = T.r, out: Attach[] = [], prob = f(p.place_branch_per_log_probability);
    for (let hp = 0; hp < h; hp++) {
      const cur = y + hp;
      if (T.placeLog(x, cur, z) && hp < h - 1 && r.nextFloat() < prob) {
        const bd = HORIZONTAL[r.nextIntB(4)], len = sampleInt(p.extra_branch_length, r), pos = Math.max(0, len - sampleInt(p.extra_branch_length, r) - 1);
        let steps = sampleInt(p.extra_branch_steps, r), along = cur + pos, lx = x, lz = z, idx = pos, ly = cur;
        while (idx < h && steps > 0) {
          if (idx >= 1) {
            const ph = cur + idx; lx += DX[bd]; lz += DZ[bd]; along = ph; ly = ph;
            if (T.placeLog(lx, ph, lz)) along++;
            out.push(attach(lx, ly, lz));
          }
          idx++; steps--;
        }
        if (along - cur > 1) { out.push(attach(lx, along, lz)); out.push(attach(lx, along - 2, lz)); }
      }
      if (hp === h - 1) out.push(attach(x, cur + 1, z));
    }
    return out;
  },
  poplar_trunk_placer: (T, p, h, x, y, z) => {
    const r = T.r;
    T.placeBelow(x, y - 1, z);
    const upTo = h - sampleInt(p.trunk_height_above_branches, r);
    for (let i = 0; i < h; i++) {
      T.placeLog(x, y + i, z);
      const all = [0, 1, 2, 3, 4, 5]; shuffle(all, r); const dirs = all.filter((d) => d >= 2);
      if (upTo - 1 === i) { const n = sampleInt(p.branch_amount, r); for (let k = 0; k < n; k++) { const d = dirs[k]; T.placeLog(x + DX[d], y + i, z + DZ[d], AXIS_NAME[d]); } }
    }
    return [attach(x, y + upTo, z)];
  },
};
// CherryTrunkPlacer: the second branch offset is UniformInt.of(min, max - 1) of the first one
const secondOffset = (p: any) => { const o = p.branch_start_offset_from_top; return { min_inclusive: o.min_inclusive, max_inclusive: o.max_inclusive - 1 }; };

// ---------------- foliage placers
type Skip = (r: RandomSource, dx: number, y: number, dz: number, radius: number, double: boolean) => boolean;
interface Foliage {
  height: (T: Tree, p: any, treeHeight: number) => number;
  radius?: (T: Tree, p: any, trunkHeight: number) => number;
  create: (T: Tree, p: any, treeHeight: number, a: Attach, foliageHeight: number, leafRadius: number, offset: number) => void;
}
function row(T: Tree, ox: number, oy: number, oz: number, radius: number, y: number, double: boolean, skip: Skip, signed?: Skip) {
  const off = double ? 1 : 0, r = T.r;
  for (let dx = -radius; dx <= radius + off; dx++) for (let dz = -radius; dz <= radius + off; dz++) {
    let s: boolean;
    if (signed) s = signed(r, dx, y, dz, radius, double);
    else if (double) s = skip(r, Math.min(Math.abs(dx), Math.abs(dx - 1)), y, Math.min(Math.abs(dz), Math.abs(dz - 1)), radius, double);
    else s = skip(r, Math.abs(dx), y, Math.abs(dz), radius, double);
    if (!s) T.tryPlaceLeaf(ox + dx, oy + y, oz + dz);
  }
}
const blobSkip: Skip = (r, dx, y, dz, radius) => dx === radius && dz === radius && (r.nextIntB(2) === 0 || y === 0);
const megaSkip: Skip = (_r, dx, _y, dz, radius) => (dx + dz >= 7 ? true : dx * dx + dz * dz > radius * radius);
const cornerSkip: Skip = (_r, dx, _y, dz, radius) => dx === radius && dz === radius && radius > 0;
const FOLIAGE: Record<string, Foliage> = {
  blob_foliage_placer: {
    height: (_T, p) => p.height,
    create: (T, _p, _th, a, fh, lr, off) => { const h = fh + a.heightOffset; for (let yo = off; yo >= off - h; yo--) row(T, a.x, a.y, a.z, Math.max(lr + a.radiusOffset - 1 - Math.trunc(yo / 2), 0), yo, a.double, blobSkip); },
  },
  fancy_foliage_placer: {
    height: (_T, p) => p.height,
    create: (T, _p, _th, a, fh, lr, off) => {
      const skip: Skip = (_r, dx, _y, dz, radius) => f(f(f(dx + 0.5) * f(dx + 0.5)) + f(f(dz + 0.5) * f(dz + 0.5))) > radius * radius;
      for (let yo = off; yo >= off - fh; yo--) row(T, a.x, a.y, a.z, lr + (yo !== off && yo !== off - fh ? 1 : 0), yo, a.double, skip);
    },
  },
  bush_foliage_placer: {
    height: (_T, p) => p.height,
    create: (T, _p, _th, a, fh, lr, off) => {
      const skip: Skip = (r, dx, _y, dz, radius) => dx === radius && dz === radius && r.nextIntB(2) === 0, h = fh + a.heightOffset;
      for (let yo = off; yo >= off - h; yo--) row(T, a.x, a.y, a.z, lr + a.radiusOffset - 1 - yo, yo, a.double, skip);
    },
  },
  spruce_foliage_placer: {
    height: (T, p, th) => Math.max(4, th - sampleInt(p.trunk_height, T.r)),
    create: (T, _p, _th, a, fh, lr, off) => {
      let cur = T.r.nextIntB(2), max = 1, min = 0; const h = fh + a.heightOffset;
      for (let yo = off; yo >= -h; yo--) {
        row(T, a.x, a.y, a.z, cur, yo, a.double, cornerSkip);
        if (cur >= max) { cur = min; min = 1; max = Math.min(max + 1, lr + a.radiusOffset); } else cur++;
      }
    },
  },
  pine_foliage_placer: {
    height: (T, p) => sampleInt(p.height, T.r),
    radius: (T, p, trunkHeight) => sampleInt(p.radius, T.r) + T.r.nextIntB(Math.max(trunkHeight + 1, 1)),
    create: (T, _p, _th, a, fh, lr, off) => {
      let cur = 0; const h = fh + a.heightOffset;
      for (let yo = off; yo >= off - h; yo--) {
        row(T, a.x, a.y, a.z, cur, yo, a.double, cornerSkip);
        if (cur >= 1 && yo === off - h + 1) cur--; else if (cur < lr + a.radiusOffset) cur++;
      }
    },
  },
  acacia_foliage_placer: {
    height: () => 0,
    create: (T, _p, _th, a, fh, lr, off) => {
      const skip: Skip = (_r, dx, y, dz, radius) => (y === 0 ? (dx > 1 || dz > 1) && dx !== 0 && dz !== 0 : dx === radius && dz === radius && radius > 0), h = fh + a.heightOffset, py = a.y + off;
      row(T, a.x, py, a.z, lr + a.radiusOffset, -1 - h, a.double, skip); row(T, a.x, py, a.z, lr - 1, -h, a.double, skip); row(T, a.x, py, a.z, lr + a.radiusOffset - 1, 0, a.double, skip);
    },
  },
  dark_oak_foliage_placer: {
    height: () => 4,
    create: (T, _p, _th, a, _fh, lr, off) => {
      const base: Skip = (_r, dx, y, dz, radius, double) => (y === -1 && !double ? dx === radius && dz === radius : y === 1 ? dx + dz > radius * 2 - 2 : false);
      const signed: Skip = (r, dx, y, dz, radius, double) => {
        if (y !== 0 || !double || (dx !== -radius && dx < radius) || (dz !== -radius && dz < radius)) {
          return double ? base(r, Math.min(Math.abs(dx), Math.abs(dx - 1)), y, Math.min(Math.abs(dz), Math.abs(dz - 1)), radius, double) : base(r, Math.abs(dx), y, Math.abs(dz), radius, double);
        }
        return true;
      };
      const py = a.y + off;
      if (a.double) {
        row(T, a.x, py, a.z, lr + 2, -1, true, base, signed); row(T, a.x, py, a.z, lr + 3, 0, true, base, signed); row(T, a.x, py, a.z, lr + 2, 1, true, base, signed);
        if (T.r.nextBoolean()) row(T, a.x, py, a.z, lr, 2, true, base, signed);
      } else { row(T, a.x, py, a.z, lr + 2, -1, false, base, signed); row(T, a.x, py, a.z, lr + 1, 0, false, base, signed); }
    },
  },
  random_spread_foliage_placer: {
    height: (T, p) => sampleInt(p.foliage_height, T.r),
    create: (T, p, _th, a, fh, lr) => {
      const r = T.r;
      for (let i = 0; i < p.leaf_placement_attempts; i++) {
        const dx = r.nextIntB(lr) - r.nextIntB(lr), dy = r.nextIntB(fh) - r.nextIntB(fh), dz = r.nextIntB(lr) - r.nextIntB(lr);
        T.tryPlaceLeaf(a.x + dx, a.y + dy, a.z + dz);
      }
    },
  },
  mega_pine_foliage_placer: {
    height: (T, p) => sampleInt(p.crown_height, T.r),
    create: (T, _p, _th, a, fh, lr, off) => {
      let prev = 0; const h = fh + a.heightOffset;
      for (let yy = a.y - h + off; yy <= a.y + off; yy++) {
        const yo = a.y - yy, smooth = lr + a.radiusOffset + Math.floor(f(f(yo / h) * 3.5));
        const jag = yo > 0 && smooth === prev && (yy & 1) === 0 ? smooth + 1 : smooth;
        row(T, a.x, yy, a.z, jag, 0, a.double, megaSkip);
        prev = smooth;
      }
    },
  },
  jungle_foliage_placer: {
    height: (_T, p) => p.height,
    create: (T, _p, _th, a, fh, lr, off) => {
      const h = (a.double ? fh : 1 + T.r.nextIntB(2)) + a.heightOffset;
      for (let yo = off; yo >= off - h; yo--) row(T, a.x, a.y, a.z, lr + a.radiusOffset + 1 - yo, yo, a.double, megaSkip);
    },
  },
  cherry_foliage_placer: {
    height: (T, p) => sampleInt(p.height, T.r),
    create: (T, p, _th, a, fh, lr, off) => {
      const wide = f(p.wide_bottom_layer_hole_chance), corner = f(p.corner_hole_chance), hang = f(p.hanging_leaves_chance), ext = f(p.hanging_leaves_extension_chance), r = T.r;
      const skip: Skip = (rr, dx, y, dz, radius) => {
        if (y === -1 && (dx === radius || dz === radius) && rr.nextFloat() < wide) return true;
        const isCorner = dx === radius && dz === radius;
        return radius > 2 ? isCorner || (dx + dz > radius * 2 - 2 && rr.nextFloat() < corner) : isCorner && rr.nextFloat() < corner;
      };
      const py = a.y + off, cur = lr + a.radiusOffset - 1, h = fh + a.heightOffset, dbl = a.double;
      row(T, a.x, py, a.z, cur - 2, h - 3, dbl, skip); row(T, a.x, py, a.z, cur - 1, h - 4, dbl, skip);
      for (let y = h - 5; y >= 0; y--) row(T, a.x, py, a.z, cur, y, dbl, skip);
      const hanging = (radius: number, y: number) => {
        row(T, a.x, py, a.z, radius, y, dbl, skip);
        const o = dbl ? 1 : 0, lx = a.x, ly = py - 1, lz = a.z;
        const ext1 = (x: number, yy: number, z: number, chance: number): boolean => {
          if (Math.abs(x - lx) + Math.abs(yy - ly) + Math.abs(z - lz) >= 7) return false;
          return r.nextFloat() > chance ? false : T.tryPlaceLeaf(x, yy, z);
        };
        for (const along of HORIZONTAL) {
          const toEdge = CLOCKWISE[along], edgeOff = toEdge === SOUTH || toEdge === EAST ? radius + o : radius;
          let x = a.x + DX[toEdge] * edgeOff - DX[along] * radius, z = a.z + DZ[toEdge] * edgeOff - DZ[along] * radius; const yy = py + y - 1;
          for (let k = -radius; k < radius + o; k++) {
            if (T.foliage.has(pack(x, yy + 1, z)) && ext1(x, yy, z, hang)) ext1(x, yy - 1, z, ext);
            x += DX[along]; z += DZ[along];
          }
        }
      };
      hanging(cur, -1); hanging(cur - 1, -2);
    },
  },
  poplar_foliage_placer: {
    height: (T, p) => sampleInt(p.height, T.r),
    create: (T, p, _th, a, fh, lr, off) => {
      const r = T.r, dbl = a.double, py = a.y + off, cur = lr + a.radiusOffset - 1, flip = r.nextBoolean(), h = fh + a.heightOffset, hole = f(p.side_hole_chance ?? 0), o = dbl ? 1 : 0;
      const partial = (y: number) => h - 1 === y || h - 2 === y;
      const cut = (dx: number, dz: number, radius: number, part: boolean) => {
        const small = flip ? (dx > 0 && dz > 0) || (dz < 0 && dx < 0) : (dx > 0 && dz < 0) || (dz > 0 && dx < 0);
        return small ? radius - 1 : part ? radius + 1 : radius;
      };
      const within = (radius: number, ax: number, az: number, c: number, extra: number) => ax + az <= radius * 2 - (c + extra);
      const prow = (radius: number, y: number) => {
        for (let dx = -radius; dx <= radius + o; dx++) for (let dz = -radius; dz <= radius + o; dz++) {
          const part = partial(y), c = cut(dx, dz, radius, part), ax = Math.abs(dx), az = Math.abs(dz);
          if (part && (ax === radius || az === radius)) continue;
          const extra = r.nextFloat() <= hole ? 1 : 0;
          if (within(radius, ax, az, c, extra)) T.tryPlaceLeaf(a.x + dx, py + y, a.z + dz);
        }
      };
      prow(cur - 2, h - 1); prow(cur - 1, h - 2); prow(cur - 1, h - 3);
      for (let y = h - 4; y >= 1; y--) prow(cur, y);
      { // replaceLeavesWithLog
        const y = h - 4, radius = cur;
        for (let dx = -radius; dx <= radius + o; dx++) for (let dz = -radius; dz <= radius + o; dz++) {
          const az = Math.abs(dz), ax = Math.abs(dx);
          if (within(radius, ax, az, cut(dx, dz, radius, partial(y)), 2) && ((az === 0 && radius - ax >= 4) || (ax === 0 && radius - az >= 4))) {
            const x = a.x + dx, yy = py + y, z = a.z + dz;
            if (T.L.get(x, yy, z) === T.foliageProv(r, x, yy, z)) T.setFoliage(x, yy, z, T.D.trySet(T.trunkProv(r, x, yy, z), 'axis', az === 0 ? 'x' : 'z'));
          }
        }
      }
      prow(cur - 1, 0); prow(Math.min(Math.max(cur - 2, 1), 2), -1);
    },
  },
};

// ---------------- tree decorators
type Decorator = (T: Tree, p: any) => void;
function lowestTrunkOrRoot(T: Tree): number[] {
  if (!T.rootList.length) return T.logs.slice();
  if (T.logs.length && uy(T.rootList[0]) === uy(T.logs[0])) return T.logs.concat(T.rootList);
  return T.rootList.slice();
}
const DECORATORS: Record<string, Decorator> = {
  beehive: (T, p) => {
    const r = T.r, logs = T.logs, leaves = T.leaves;
    if (!logs.length) return;
    if (r.nextFloat() >= f(p.probability)) return;
    const hiveY = leaves.length ? Math.max(uy(leaves[0]) - 1, uy(logs[0]) + 1) : Math.min(uy(logs[0]) + 1 + r.nextIntB(3), uy(logs[logs.length - 1]));
    const spots: number[] = [];
    for (const k of logs) if (uy(k) === hiveY) for (const d of [EAST, SOUTH, WEST]) spots.push(pack(ux(k) + DX[d], hiveY, uz(k) + DZ[d]));
    if (!spots.length) return;
    shuffle(spots, r);
    for (const k of spots) {
      const x = ux(k), y = uy(k), z = uz(k);
      if (T.isAir(x, y, z) && T.isAir(x, y, z + 1)) {
        T.setDeco(x, y, z, T.D.id('bee_nest', { facing: 'south' }));
        // BeehiveBlockEntity.Occupant.create: two or three bees, each some way through its time inside
        const n = 2 + r.nextIntB(2), bees: unknown[] = [];
        for (let i = 0; i < n; i++) bees.push({ data: { t: 'bee' }, ticks: r.nextIntB(599), min: 600 });
        T.D.bes?.push({ x, y, z, nbt: { bees } });
        return;
      }
    }
  },
  leave_vine: (T, p) => {
    const r = T.r, prob = f(p.probability);
    const hang = (x: number, y: number, z: number, dir: number) => { T.placeVine(x, y, z, dir); let n = 4; for (let yy = y - 1; T.isAir(x, yy, z) && n > 0; n--, yy--) T.placeVine(x, yy, z, dir); };
    for (const k of T.leaves) {
      const x = ux(k), y = uy(k), z = uz(k);
      if (r.nextFloat() < prob && T.isAir(x - 1, y, z)) hang(x - 1, y, z, EAST);
      if (r.nextFloat() < prob && T.isAir(x + 1, y, z)) hang(x + 1, y, z, WEST);
      if (r.nextFloat() < prob && T.isAir(x, y, z - 1)) hang(x, y, z - 1, SOUTH);
      if (r.nextFloat() < prob && T.isAir(x, y, z + 1)) hang(x, y, z + 1, NORTH);
    }
  },
  trunk_vine: (T) => {
    const r = T.r;
    for (const k of T.logs) {
      const x = ux(k), y = uy(k), z = uz(k);
      if (r.nextIntB(3) > 0 && T.isAir(x - 1, y, z)) T.placeVine(x - 1, y, z, EAST);
      if (r.nextIntB(3) > 0 && T.isAir(x + 1, y, z)) T.placeVine(x + 1, y, z, WEST);
      if (r.nextIntB(3) > 0 && T.isAir(x, y, z - 1)) T.placeVine(x, y, z - 1, SOUTH);
      if (r.nextIntB(3) > 0 && T.isAir(x, y, z + 1)) T.placeVine(x, y, z + 1, NORTH);
    }
  },
  alter_ground: (T, p) => {
    const list = lowestTrunkOrRoot(T), prov = T.D.prov(p.provider), r = T.r;
    if (!list.length) return;
    const minY = uy(list[0]);
    const blockAt = (x: number, y: number, z: number) => {
      for (let dy = 2; dy >= -3; dy--) {
        const s = prov(r, x, y + dy, z);
        if (s >= 0) { T.setDeco(x, y + dy, z, s); break; }
        if (!T.isAir(x, y + dy, z) && dy < 0) break;
      }
    };
    const circle = (x: number, y: number, z: number) => { for (let xx = -2; xx <= 2; xx++) for (let zz = -2; zz <= 2; zz++) if (Math.abs(xx) !== 2 || Math.abs(zz) !== 2) blockAt(x + xx, y, z + zz); };
    for (const k of list) {
      if (uy(k) !== minY) continue;
      const x = ux(k), y = uy(k), z = uz(k);
      circle(x - 1, y, z - 1); circle(x + 2, y, z - 1); circle(x - 1, y, z + 2); circle(x + 2, y, z + 2);
      for (let i = 0; i < 5; i++) { const pl = r.nextIntB(64), xx = pl % 8, zz = pl >> 3; if (xx === 0 || xx === 7 || zz === 0 || zz === 7) circle(x - 3 + xx, y, z - 3 + zz); }
    }
  },
  attached_to_leaves: (T, p) => {
    const r = T.r, black = new Set<number>(), list = T.leaves.slice(), dirs: number[] = p.directions.map((d: string) => DIR_ID[d]), prob = f(p.probability), prov = T.D.prov(p.block_provider), need: number = p.required_empty_blocks, rxz: number = p.exclusion_radius_xz, ry: number = p.exclusion_radius_y;
    shuffle(list, r);
    for (const k of list) {
      const d = dirs[r.nextIntB(dirs.length)], x = ux(k) + DX[d], y = uy(k) + (d === UP ? 1 : d === 0 ? -1 : 0), z = uz(k) + DZ[d];
      if (black.has(pack(x, y, z)) || !(r.nextFloat() < prob)) continue;
      let ok = true;
      for (let i = 1; i <= need; i++) if (!T.isAir(ux(k) + DX[d] * i, uy(k) + (d === UP ? i : d === 0 ? -i : 0), uz(k) + DZ[d] * i)) { ok = false; break; }
      if (!ok) continue;
      for (let ax = -rxz; ax <= rxz; ax++) for (let ay = -ry; ay <= ry; ay++) for (let az = -rxz; az <= rxz; az++) black.add(pack(x + ax, y + ay, z + az));
      T.setDeco(x, y, z, prov(r, x, y, z));
    }
  },
  attached_to_logs: (T, p) => {
    const r = T.r, list = T.logs.slice(), dirs: number[] = p.directions.map((d: string) => DIR_ID[d]), prob = f(p.probability), prov = T.D.prov(p.block_provider);
    shuffle(list, r);
    for (const k of list) {
      const d = dirs[r.nextIntB(dirs.length)], x = ux(k) + DX[d], y = uy(k) + (d === UP ? 1 : d === 0 ? -1 : 0), z = uz(k) + DZ[d];
      if (r.nextFloat() <= prob && T.isAir(x, y, z)) T.setDeco(x, y, z, prov(r, x, y, z));
    }
  },
  place_on_ground: (T, p) => {
    const list = lowestTrunkOrRoot(T), r = T.r, L = T.L;
    if (!list.length) return;
    const minY = uy(list[0]); let minX = ux(list[0]), maxX = minX, minZ = uz(list[0]), maxZ = minZ;
    for (const k of list) if (uy(k) === minY) { minX = Math.min(minX, ux(k)); maxX = Math.max(maxX, ux(k)); minZ = Math.min(minZ, uz(k)); maxZ = Math.max(maxZ, uz(k)); }
    const rad = p.radius ?? 2, hgt = p.height ?? 1, tries = p.tries ?? 128, prov = T.D.prov(p.block_state_provider), vine = T.D.blocks.block('vine');
    for (let i = 0; i < tries; i++) {
      const x = r.nextIntB(maxX - minX + 2 * rad + 1) + minX - rad, y = r.nextIntB(2 * hgt + 1) + minY - hgt, z = r.nextIntB(maxZ - minZ + 2 * rad + 1) + minZ - rad;
      const above = L.get(x, y + 1, z);
      if ((L.isAir(above) || T.D.blocks.stateBlock[above] === vine) && (L.flags[L.get(x, y, z)] & 4) !== 0 && L.height(MOTION_BLOCKING_NO_LEAVES, x, z) <= y + 1) { const st = prov(r, x, y + 1, z); T.setDeco(x, y + 1, z, st); }
    }
  },
  shelf_mushroom: (T, p) => {
    const r = T.r, logs = T.logs, L = T.L, D = T.D, water = L.WATER, shelf = D.blocks.block('shelf_mushroom');
    if (r.nextFloat() >= f(p.placement_probability ?? p.probability)) return;
    if (!logs.length) return;
    const isShelf = (x: number, y: number, z: number) => D.blocks.stateBlock[L.get(x, y, z)] === shelf;
    const waterNear = (x: number, y: number, z: number) => L.get(x, y, z) === water || L.get(x + 1, y, z) === water || L.get(x - 1, y, z) === water || L.get(x, y, z - 1) === water || L.get(x, y, z + 1) === water;
    const replaceable = (x: number, y: number, z: number) => L.replaceable(L.get(x, y, z)) && !waterNear(x, y, z);
    const put = (x: number, y: number, z: number, facing: number) => T.setDeco(x, y, z, D.id('shelf_mushroom', { age: String(r.nextIntB(2)), facing: DIR_NAMES[facing] }));
    const adjacentShelf = (x: number, y: number, z: number) => { for (const d of HORIZONTAL) if (isShelf(x + DX[d], y, z + DZ[d])) return true; return false; };
    const first = logs[0], last = logs[logs.length - 1];
    if (uy(first) === uy(last)) {
      const dirs = ux(first) !== ux(last) ? [NORTH, SOUTH] : [EAST, WEST];
      for (const k of logs) for (const d of dirs) {
        if (r.nextFloat() > 0.25) continue;
        const x = ux(k) + DX[d], y = uy(k), z = uz(k) + DZ[d];
        if (replaceable(x, y, z) && !adjacentShelf(x, y, z) && !adjacentShelf(ux(k), y, uz(k))) put(x, y, z, d);
      }
    } else {
      const d0 = HORIZONTAL[r.nextIntB(4)], dirs = [d0, CLOCKWISE[d0]], baseY = uy(first);
      for (const k of logs) {
        const dy = uy(k) - baseY;
        if (dy < 1 || dy > 4) continue;
        for (const d of dirs) {
          if (r.nextFloat() > 0.25) continue;
          const x = ux(k) + DX[d], y = uy(k), z = uz(k) + DZ[d];
          if (!replaceable(x, y, z) || isShelf(x, y - 1, z)) continue;
          put(x, y, z, d); break;
        }
      }
    }
  },
  pale_moss: (T, p) => {
    const r = T.r, list = T.logs.slice(), D = T.D;
    shuffle(list, r);
    if (!list.length) return;
    let origin = list[0]; for (const k of list) if (uy(k) < uy(origin)) origin = k;
    if (r.nextFloat() < f(p.ground_probability)) { const ox = ux(origin), oy = uy(origin), oz = uz(origin); D.placeConfigured('minecraft:pale_moss_patch', r, ox, oy + 1, oz); setOrigin(D.L.ox, D.L.oz); }
    const hanger = (x: number, y: number, z: number) => {
      while (T.isAir(x, y - 1, z) && !(r.nextFloat() < 0.5)) { T.setDeco(x, y, z, D.id('pale_hanging_moss', { tip: 'false' })); y--; }
      T.setDeco(x, y, z, D.id('pale_hanging_moss', { tip: 'true' }));
    };
    const tp = f(p.trunk_probability), lp = f(p.leaves_probability);
    for (const k of T.logs) if (r.nextFloat() < tp && T.isAir(ux(k), uy(k) - 1, uz(k))) hanger(ux(k), uy(k) - 1, uz(k));
    for (const k of T.leaves) if (r.nextFloat() < lp && T.isAir(ux(k), uy(k) - 1, uz(k))) hanger(ux(k), uy(k) - 1, uz(k));
  },
  creaking_heart: (T, p) => {
    const r = T.r, L = T.L;
    if (!T.logs.length) return;
    if (r.nextFloat() >= f(p.probability)) return;
    const list = T.logs.slice(); shuffle(list, r);
    for (const k of list) {
      const x = ux(k), y = uy(k), z = uz(k); let ok = true;
      for (let d = 0; d < 6; d++) if (!T.logsTag[L.get(x + DX[d], y + (d === 1 ? 1 : d === 0 ? -1 : 0), z + DZ[d])]) { ok = false; break; }
      // (its block entity comes with it, as the chunk would make one for the block)
      if (ok) { T.setDeco(x, y, z, T.D.id('creaking_heart', { creaking_heart_state: 'dormant', natural: 'true' })); T.D.bes?.push({ x, y, z, nbt: {} }); return; }
    }
  },
  cocoa: (T, p) => {
    const r = T.r;
    if (r.nextFloat() >= f(p.probability)) return;
    if (!T.logs.length) return;
    const treeY = uy(T.logs[0]);
    for (const k of T.logs) {
      if (uy(k) - treeY > 2) continue;
      for (const d of HORIZONTAL) {
        if (!(r.nextFloat() <= 0.25)) continue;
        const o = OPPOSITE[d], x = ux(k) + DX[o], y = uy(k), z = uz(k) + DZ[o];
        if (T.isAir(x, y, z)) T.setDeco(x, y, z, T.D.id('cocoa', { age: String(r.nextIntB(3)), facing: DIR_NAMES[d] }));
      }
    }
  },
};
function decorate(T: Tree, list: any[]) {
  T.logs = T.trunks.toArray().sort(byY); T.leaves = T.foliage.toArray().sort(byY); T.rootList = T.roots.toArray().sort(byY);
  for (const d of list) { const fn = DECORATORS[typeOf(d)]; if (fn) fn(T, d); else T.D.missing.set('decorator ' + typeOf(d), (T.D.missing.get('decorator ' + typeOf(d)) ?? 0) + 1); }
}

// ---------------- the tree feature
function sizeAtHeight(ms: any, treeHeight: number, y: number): number {
  if (typeOf(ms) === 'three_layers_feature_size') { if (y < (ms.limit ?? 1)) return ms.lower_size ?? 0; return y >= treeHeight - (ms.upper_limit ?? 1) ? ms.upper_size ?? 1 : ms.middle_size ?? 1; }
  return y < (ms.limit ?? 1) ? ms.lower_size ?? 0 : ms.upper_size ?? 1;
}
/**
 * TreeFeature.updateLeaves (26.4): a search out from the logs, a distance at a time, that lowers the distance of the leaves
 * it reaches (the shape holds the logs, decorations and roots from the start, and what it reached); then the foliage joins
 * the shape and the blocks at its edge update their shapes
 */
function updateLeaves(T: Tree, all: number[]): void {
  const L = T.L, D = T.D, b = D.blocks;
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  for (const k of all) { const x = ux(k), y = uy(k), z = uz(k); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1, shape = new Uint8Array(sx * sy * sz);
  const inside = (x: number, y: number, z: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1, idx = (x: number, y: number, z: number) => ((x - x0) * sy + (y - y0)) * sz + (z - z0);
  const logs = T.trunks.toArray();
  for (const k of logs) shape[idx(ux(k), uy(k), uz(k))] = 1;
  for (const k of T.decorations.toArray()) shape[idx(ux(k), uy(k), uz(k))] = 1;
  for (const k of T.roots.toArray()) shape[idx(ux(k), uy(k), uz(k))] = 1;
  // (LeavesBlock.DISTANCE: only leaves have it, scaffolding's distance is another property)
  const prevents = D.tag('prevents_nearby_leaf_decay'), leafDist = (s: number) => D.info.isA(b.names[b.stateBlock[s]], 'LeavesBlock');
  let distance = 0, cur = logs.slice(), next: number[] = [];
  while (cur.length || next.length) {
    if (!cur.length) { cur = next; next = []; distance++; }
    const k = cur.pop()!, x = ux(k), y = uy(k), z = uz(k), nd = distance + 1;
    for (let d = 0; d < 6; d++) {
      const nx = x + DX[d], ny = y + (d === 1 ? 1 : d === 0 ? -1 : 0), nz = z + DZ[d];
      if (!inside(nx, ny, nz) || shape[idx(nx, ny, nz)]) continue;
      // LeavesBlock.getOptionalDistanceAt: 0 for what keeps leaves alive, the distance of leaves, else none
      const s = L.get(nx, ny, nz);
      const existing = prevents[s] ? 0 : leafDist(s) ? +b.get(s, 'distance')! : -1;
      if (existing < 0 || existing < nd) continue;
      L.set(nx, ny, nz, b.with(s, 'distance', String(nd)));
      shape[idx(nx, ny, nz)] = 1;
      if (nd + 1 < 7) next.push(pack(nx, ny, nz));
    }
  }
  for (const k of T.foliage.toArray()) shape[idx(ux(k), uy(k), uz(k))] = 1;
  T.D.shapes.updateShapeAtEdge(L, L, L.random, shape, sx, sy, sz, x0, y0, z0);
}
// ---------------- root placers
/** MangroveRootPlacer.placeRoots: (ox, oy, oz) is the tree origin, (tx, ty, tz) the trunk origin above it */
function mangroveRoots(T: Tree, rp: any, ox: number, oy: number, oz: number, tx: number, ty: number, tz: number): boolean {
  const D = T.D, L = T.L, r = T.r, b = D.blocks, mp = rp.mangrove_root_placement;
  const through = D.blockSet(mp.can_grow_through), muddyIn = D.blockSet(mp.muddy_roots_in), muddyProv = D.prov(mp.muddy_roots_provider), rootProv = D.prov(rp.root_provider);
  const above = rp.above_root_placement, aboveProv = above ? D.prov(above.above_root_provider) : null, aboveChance = above ? f(above.above_root_placement_chance) : 0;
  const maxLen: number = mp.max_root_length, maxWidth: number = mp.max_root_width, skew = f(mp.random_skew_chance);
  const can = (x: number, y: number, z: number) => { const s = L.get(x, y, z); return L.isAir(s) || T.replaceable[s] === 1 || through[s] === 1; };
  for (let y = oy; y < ty; y++) if (!can(ox, y, oz)) return false;
  const all: number[][] = [[tx, ty - 1, tz]];
  const potential = (x: number, y: number, z: number, dir: number): number[][] => {
    const width = Math.abs(x - tx) + Math.abs(y - ty) + Math.abs(z - tz), below = [x, y - 1, z], nx = x + DX[dir], nz = z + DZ[dir];
    if (width > maxWidth - 3 && width <= maxWidth) return r.nextFloat() < skew ? [below, [nx, y - 1, nz]] : [below];
    if (width > maxWidth) return [below];
    if (r.nextFloat() < skew) return [below];
    return r.nextBoolean() ? [[nx, y, nz]] : [below];
  };
  const simulate = (x: number, y: number, z: number, dir: number, list: number[][], layer: number): boolean => {
    if (layer === maxLen || list.length > maxLen) return false;
    for (const p of potential(x, y, z, dir)) {
      if (!can(p[0], p[1], p[2])) continue;
      list.push(p);
      if (!simulate(p[0], p[1], p[2], dir, list, layer + 1)) return false;
    }
    return true;
  };
  for (const dir of HORIZONTAL) {
    const px = tx + DX[dir], pz = tz + DZ[dir], list: number[][] = [];
    if (!simulate(px, ty, pz, dir, list, 0)) return false;
    for (const q of list) all.push(q);
    all.push([px, ty, pz]);
  }
  const wl = (s: number, x: number, y: number, z: number) => (b.hasProp(s, 'waterlogged') ? b.with(s, 'waterlogged', String(L.isWater(L.get(x, y, z)))) : s);
  for (const [x, y, z] of all) {
    if (muddyIn[L.get(x, y, z)]) { T.setRoot(x, y, z, wl(muddyProv(r, x, y, z), x, y, z)); continue; }
    if (!can(x, y, z)) continue;
    T.setRoot(x, y, z, wl(rootProv(r, x, y, z), x, y, z));
    if (aboveProv && r.nextFloat() < aboveChance && L.isAir(L.get(x, y + 1, z))) T.setRoot(x, y + 1, z, wl(aboveProv(r, x, y + 1, z), x, y + 1, z));
  }
  return true;
}
FEATURES.tree = (D, c, r, ox, oy, oz) => {
  const T = new Tree(D, c, r), tp = c.trunk_placer, fp = c.foliage_placer, trunk = TRUNKS[typeOf(tp)], fol = FOLIAGE[typeOf(fp)];
  if (!trunk || !fol) { const k = 'tree part ' + (!trunk ? typeOf(tp) : typeOf(fp)); D.missing.set(k, (D.missing.get(k) ?? 0) + 1); return false; }
  const rp = c.root_placer;
  if (rp && typeOf(rp) !== 'mangrove_root_placer') { const k = 'root placer ' + typeOf(rp); D.missing.set(k, (D.missing.get(k) ?? 0) + 1); return false; }
  const treeHeight = tp.base_height + r.nextIntB(tp.height_rand_a + 1) + r.nextIntB(tp.height_rand_b + 1);
  const foliageHeight = fol.height(T, fp, treeHeight), trunkHeight = treeHeight - foliageHeight;
  const leafRadius = fol.radius ? fol.radius(T, fp, trunkHeight) : sampleInt(fp.radius, r);
  // the trunk starts above the origin when a root placer lifts it
  const rootY = oy;
  if (rp) oy += sampleInt(rp.trunk_offset_y, r);
  const minY = Math.min(rootY, oy), maxY = Math.max(rootY, oy) + treeHeight + 1;
  if (!(minY >= D.L.minY + 1 && maxY <= D.L.topY)) return false;
  const ms = c.minimum_size, minClipped: number | undefined = ms.min_clipped_height, ignoreVines = !!c.ignore_vines, vine = D.blocks.block('vine');
  let clipped = treeHeight;
  scan: for (let y = 0; y <= treeHeight + 1; y++) {
    const rad = sizeAtHeight(ms, treeHeight, y);
    for (let x = -rad; x <= rad; x++) for (let z = -rad; z <= rad; z++) {
      if (!T.isFree(ox + x, oy + y, oz + z) || (!ignoreVines && D.blocks.stateBlock[D.L.get(ox + x, oy + y, oz + z)] === vine)) { clipped = y - 2; break scan; }
    }
  }
  if (!(clipped >= treeHeight || (minClipped !== undefined && clipped >= minClipped))) return false;
  if (rp && !mangroveRoots(T, rp, ox, rootY, oz, ox, oy, oz)) return false;
  const attachments = trunk(T, tp, clipped, ox, oy, oz);
  for (const a of attachments) fol.create(T, fp, clipped, a, foliageHeight, leafRadius, sampleInt(fp.offset, r));
  if (!T.trunks.size && !T.foliage.size) return false;
  if (c.decorators && c.decorators.length) decorate(T, c.decorators);
  const all = T.roots.toArray().concat(T.trunks.toArray(), T.foliage.toArray(), T.decorations.toArray());
  if (!all.length) return false;
  updateLeaves(T, all);
  return true;
};

// ---------------- fallen trees
FEATURES.fallen_tree = (D, c, r, ox, oy, oz) => {
  const L = D.L, prov = D.prov(c.trunk_provider), replaceable = D.tag('replaceable_by_trees');
  setOrigin(L.ox, L.oz);
  const valid = (x: number, y: number, z: number) => { const s = L.get(x, y, z); return L.isAir(s) || replaceable[s] === 1; };
  const solidBelow = (x: number, y: number, z: number) => L.sturdy(L.get(x, y - 1, z), UP);
  const putLog = (x: number, y: number, z: number, axis?: string) => { let s = prov(r, x, y, z); if (axis) s = D.trySet(s, 'axis', axis); L.set(x, y, z, s); L.markAbove(x, y, z); return pack(x, y, z); };
  const run = (logs: number[], decos: any[]) => {
    if (!decos || !decos.length) return;
    const T = new Tree(D, { trunk_provider: c.trunk_provider }, r);
    for (const k of logs) T.trunks.add(k);
    T.setDeco = (x, y, z, s) => { L.set(x, y, z, s); };
    decorate(T, decos);
  };
  run([putLog(ox, oy, oz)], c.stump_decorators);
  const dir = HORIZONTAL[r.nextIntB(4)], len = sampleInt(c.log_length, r) - 2, start = 2 + r.nextIntB(2);
  let x = ox + DX[dir] * start, y = oy + 1, z = oz + DZ[dir] * start;
  for (let i = 0; i < 6; i++) { if (valid(x, y, z) && solidBelow(x, y, z)) break; y--; }
  let gap = 0, px = x, pz = z;
  for (let i = 0; i < len; i++) {
    if (!valid(px, y, pz)) return true;
    if (!solidBelow(px, y, pz)) { if (++gap > 2) return true; } else gap = 0;
    px += DX[dir]; pz += DZ[dir];
  }
  const set = new JSet();
  for (let i = 0; i < len; i++) { set.add(putLog(x, y, z, AXIS_NAME[dir])); x += DX[dir]; z += DZ[dir]; }
  run(set.toArray(), c.log_decorators);
  return true;
};

// ---------------- huge mushrooms
function hugeMushroom(brown: boolean): (D: Core, c: any, r: RandomSource, ox: number, oy: number, oz: number) => boolean {
  return (D, c, r, ox, oy, oz) => {
    const L = D.L, cap = D.prov(c.cap_provider), stem = D.prov(c.stem_provider), rad: number = c.foliage_radius ?? 2, on = D.pred(c.can_place_on), repl = D.tag('replaceable_by_mushrooms'), leaves = D.tag('leaves'), b = D.blocks;
    let h = r.nextIntB(3) + 4; if (r.nextIntB(12) === 0) h *= 2;
    if (!(oy >= L.minY + 1 && oy + h + 1 <= L.topY - 1)) return false;
    if (!on(ox, oy - 1, oz)) return false;
    for (let dy = 0; dy <= h; dy++) {
      const radius = brown ? (dy <= 3 ? 0 : rad) : 0;
      for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) { const s = L.get(ox + dx, oy + dy, oz + dz); if (!L.isAir(s) && !leaves[s]) return false; }
    }
    const put = (x: number, y: number, z: number, s: number) => { const cur = L.get(x, y, z); if (L.isAir(cur) || repl[cur]) L.set(x, y, z, s); };
    const bool = (v: boolean) => (v ? 'true' : 'false');
    if (brown) {
      for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
        const minX = dx === -rad, maxX = dx === rad, minZ = dz === -rad, maxZ = dz === rad, xEdge = minX || maxX, zEdge = minZ || maxZ;
        if (xEdge && zEdge) continue;
        let s = cap(r, ox, oy, oz);
        if (b.hasProp(s, 'west') && b.hasProp(s, 'east') && b.hasProp(s, 'north') && b.hasProp(s, 'south')) {
          s = b.with(s, 'west', bool(minX || (zEdge && dx === 1 - rad))); s = b.with(s, 'east', bool(maxX || (zEdge && dx === rad - 1)));
          s = b.with(s, 'north', bool(minZ || (xEdge && dz === 1 - rad))); s = b.with(s, 'south', bool(maxZ || (xEdge && dz === rad - 1)));
        }
        put(ox + dx, oy + h, oz + dz, s);
      }
    } else {
      for (let dy = h - 3; dy <= h; dy++) {
        const radius = dy < h ? rad : rad - 1, center = rad - 2;
        for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
          const xEdge = dx === -radius || dx === radius, zEdge = dz === -radius || dz === radius;
          if (!(dy >= h || xEdge !== zEdge)) continue;
          let s = cap(r, ox, oy, oz);
          if (b.hasProp(s, 'west') && b.hasProp(s, 'east') && b.hasProp(s, 'north') && b.hasProp(s, 'south') && b.hasProp(s, 'up')) {
            s = b.with(s, 'up', bool(dy >= h - 1)); s = b.with(s, 'west', bool(dx < -center)); s = b.with(s, 'east', bool(dx > center)); s = b.with(s, 'north', bool(dz < -center)); s = b.with(s, 'south', bool(dz > center));
          }
          put(ox + dx, oy + dy, oz + dz, s);
        }
      }
    }
    for (let dy = 0; dy < h; dy++) put(ox, oy + dy, oz, stem(r, ox, oy, oz));
    return true;
  };
}
FEATURES.huge_red_mushroom = hugeMushroom(false);
FEATURES.huge_brown_mushroom = hugeMushroom(true);
void f; void sinT; void WEST;
