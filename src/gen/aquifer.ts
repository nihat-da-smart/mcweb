// Port of Aquifer.NoiseBasedAquifer (26.x).
import { Sampler, SamplerContext, Volume, acquire, release } from './density';
import type { PosFactory } from './state';
import { clampD, clampedMapD, mapD, floorDiv } from './num';

export class Bound {
  constructor(public s: Sampler, public c: SamplerContext) {}
  value(x: number, y: number, z: number) { return this.s.sampleValue(this.c, x, y, z); }
  /** caller must release() the returned buffer */
  volume(vol: Volume): Float32Array { const b = acquire(vol.size); this.s.sampleVolume(this.c, b, vol); return b; }
}
export interface FluidStatus { level: number; type: number; }
export interface FluidPicker { (y: number): FluidStatus; }
export const WAY_BELOW_MIN_Y = -4064;
const AIR = 0;
const at = (s: FluidStatus, y: number) => (y < s.level ? s.type : AIR);
const similarity = (d1: number, d2: number) => 1.0 - (d2 - d1) / 25.0;
const FLOWING = similarity(100, 144);
const OFFSETS = [[0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0], [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1]];
const gridY = (y: number) => floorDiv(y, 12);

export interface AquiferConfig { barrier: Bound; floodedness: Bound; spread: Bound; lava: Bound; exclusion: Bound; surfaceLevel: Bound; }

export interface AquiferLike {
  shouldScheduleFluidUpdate: boolean;
  /** -1 for "solid" (the default block), otherwise a block state id */
  computeSubstance(x: number, y: number, z: number, density: number): number;
}
/** Aquifer.createDisabled: the fluid of the dimension wherever the density leaves room (the Nether, the End) */
export class DisabledAquifer implements AquiferLike {
  shouldScheduleFluidUpdate = false;
  constructor(private picker: FluidPicker) {}
  computeSubstance(_x: number, y: number, _z: number, density: number): number { return density > 0.0 ? -1 : at(this.picker(y), y); }
}

export class Aquifer implements AquiferLike {
  shouldScheduleFluidUpdate = false;
  private minGridX: number; private minGridY: number; private minGridZ: number; private gridSizeX: number; private gridSizeZ: number;
  private cache: (FluidStatus | null)[]; private locX: Int32Array; private locY: Int32Array; private locZ: Int32Array; private locSet: Uint8Array;
  private skipAboveY: number; private surfaceCache = new Map<number, number>(); private scratch: any;
  private barrierValue = NaN;
  constructor(private cfg: AquiferConfig, private factory: PosFactory, volume: Volume, private picker: FluidPicker, private lavaId: number, private waterId: number) {
    this.scratch = factory.scratch();
    this.minGridX = (volume.minX - 5) >> 4;
    const maxGridX = ((volume.maxX() - 5) >> 4) + 1;
    this.gridSizeX = maxGridX - this.minGridX + 1;
    this.minGridY = gridY(volume.minY + 1) - 1;
    const maxGridY = gridY(volume.maxY() + 1) + 1, gridSizeY = maxGridY - this.minGridY + 1;
    this.minGridZ = (volume.minZ - 5) >> 4;
    const maxGridZ = ((volume.maxZ() - 5) >> 4) + 1;
    this.gridSizeZ = maxGridZ - this.minGridZ + 1;
    const total = this.gridSizeX * gridSizeY * this.gridSizeZ;
    this.cache = new Array(total).fill(null); this.locX = new Int32Array(total); this.locY = new Int32Array(total); this.locZ = new Int32Array(total); this.locSet = new Uint8Array(total);
    const maxAdj = this.maxSurfaceLevel(this.minGridX << 4, this.minGridZ << 4, (maxGridX << 4) + 9, (maxGridZ << 4) + 9) + 8;
    const skipGridY = gridY(maxAdj + 12) + 1;
    this.skipAboveY = skipGridY * 12 + 11 - 1;
  }
  private key(x: number, z: number) { return (x + 33554432) * 67108864 + (z + 33554432); }
  private surfaceLevel(x: number, z: number): number {
    const qx = (x >> 2) << 2, qz = (z >> 2) << 2, k = this.key(qx, qz);
    let v = this.surfaceCache.get(k);
    if (v === undefined) { v = Math.floor(this.cfg.surfaceLevel.value(qx, 0, qz)); this.surfaceCache.set(k, v); }
    return v;
  }
  private maxSurfaceLevel(minX: number, minZ: number, maxX: number, maxZ: number): number {
    const q0x = minX >> 2, q1x = maxX >> 2, q0z = minZ >> 2, q1z = maxZ >> 2;
    const vol = new Volume(q1x - q0x + 1, 1, q1z - q0z + 1, q0x << 2, 0, q0z << 2, 4, 1, 4);
    const buf = this.cfg.surfaceLevel.volume(vol);
    let max = -2147483648;
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) {
      const lvl = Math.floor(buf[vol.index(x, 0, z)]);
      this.surfaceCache.set(this.key(vol.blockX(x), vol.blockZ(z)), lvl);
      if (lvl > max) max = lvl;
    }
    release(buf);
    return max;
  }
  private index(gx: number, gy: number, gz: number) { return ((gy - this.minGridY) * this.gridSizeZ + (gz - this.minGridZ)) * this.gridSizeX + (gx - this.minGridX); }

  /** returns -1 for "solid" (use default block), otherwise a block state id */
  computeSubstance(x: number, y: number, z: number, density: number): number {
    if (density > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const global = this.picker(y);
    if (y > this.skipAboveY) { this.shouldScheduleFluidUpdate = false; return at(global, y); }
    if (at(global, y) === this.lavaId) { this.shouldScheduleFluidUpdate = false; return this.lavaId; }
    const xa = (x - 5) >> 4, ya = gridY(y + 1), za = (z - 5) >> 4;
    let d1 = 2147483647, d2 = 2147483647, d3 = 2147483647, d4 = 2147483647, i1 = 0, i2 = 0, i3 = 0, i4 = 0;
    for (let x1 = 0; x1 <= 1; x1++) for (let y1 = -1; y1 <= 1; y1++) for (let z1 = 0; z1 <= 1; z1++) {
      const gx = xa + x1, gy = ya + y1, gz = za + z1, idx = this.index(gx, gy, gz);
      if (!this.locSet[idx]) {
        const r = this.factory.atInto(this.scratch, gx, gy, gz) as any;
        this.locX[idx] = (gx << 4) + r.nextIntB(10); this.locY[idx] = gy * 12 + r.nextIntB(9); this.locZ[idx] = (gz << 4) + r.nextIntB(10);
        this.locSet[idx] = 1;
      }
      const dx = this.locX[idx] - x, dy = this.locY[idx] - y, dz = this.locZ[idx] - z, d = dx * dx + dy * dy + dz * dz;
      if (d1 >= d) { i4 = i3; i3 = i2; i2 = i1; i1 = idx; d4 = d3; d3 = d2; d2 = d1; d1 = d; }
      else if (d2 >= d) { i4 = i3; i3 = i2; i2 = idx; d4 = d3; d3 = d2; d2 = d; }
      else if (d3 >= d) { i4 = i3; i3 = idx; d4 = d3; d3 = d; }
      else if (d4 >= d) { i4 = idx; d4 = d; }
    }
    const s1 = this.status(i1), sim12 = similarity(d1, d2), fluid = at(s1, y);
    if (sim12 <= 0.0) {
      if (sim12 >= FLOWING) { const s2 = this.status(i2); this.shouldScheduleFluidUpdate = !same(s1, s2); } else this.shouldScheduleFluidUpdate = false;
      return fluid;
    }
    if (fluid === this.waterId && at(this.picker(y - 1), y - 1) === this.lavaId) { this.shouldScheduleFluidUpdate = true; return fluid; }
    this.barrierValue = NaN;
    const s2 = this.status(i2);
    const b12 = sim12 * this.pressure(x, y, z, s1, s2);
    if (density + b12 > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const s3 = this.status(i3), sim13 = similarity(d1, d3);
    if (sim13 > 0.0) { const b13 = sim12 * sim13 * this.pressure(x, y, z, s1, s3); if (density + b13 > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; } }
    const sim23 = similarity(d2, d3);
    if (sim23 > 0.0) { const b23 = sim12 * sim23 * this.pressure(x, y, z, s2, s3); if (density + b23 > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; } }
    const f12 = !same(s1, s2), f23 = sim23 >= FLOWING && !same(s2, s3), f13 = sim13 >= FLOWING && !same(s1, s3);
    if (!f12 && !f23 && !f13) this.shouldScheduleFluidUpdate = sim13 >= FLOWING && similarity(d1, d4) >= FLOWING && !same(s1, this.status(i4));
    else this.shouldScheduleFluidUpdate = true;
    return fluid;
  }
  private pressure(x: number, y: number, z: number, a: FluidStatus, b: FluidStatus): number {
    const t1 = at(a, y), t2 = at(b, y);
    if ((t1 === this.lavaId && t2 === this.waterId) || (t1 === this.waterId && t2 === this.lavaId)) return 2.0;
    const diff = Math.abs(a.level - b.level);
    if (diff === 0) return 0.0;
    const avg = 0.5 * (a.level + b.level), above = y + 0.5 - avg, base = diff / 2.0;
    const edge = base - Math.abs(above);
    let gradient: number;
    if (above > 0.0) { const c = 0.0 + edge; gradient = c > 0.0 ? c / 1.5 : c / 2.5; }
    else { const c = 3.0 + edge; gradient = c > 0.0 ? c / 3.0 : c / 10.0; }
    let noise: number;
    if (!(gradient < -2.0) && !(gradient > 2.0)) {
      if (this.barrierValue !== this.barrierValue) this.barrierValue = this.cfg.barrier.value(x, y, z);
      noise = this.barrierValue;
    } else noise = 0.0;
    return 2.0 * (noise + gradient);
  }
  private status(idx: number): FluidStatus {
    let s = this.cache[idx];
    if (s) return s;
    s = this.computeFluid(this.locX[idx], this.locY[idx], this.locZ[idx]);
    this.cache[idx] = s;
    return s;
  }
  private computeFluid(x: number, y: number, z: number): FluidStatus {
    const global = this.picker(y);
    let lowest = 2147483647; const top = y + 12, bottom = y - 12; let centerUnder = false;
    for (const o of OFFSETS) {
      const sx = x + (o[0] << 4), sz = z + (o[1] << 4);
      const lvl = this.surfaceLevel(sx, sz), adj = lvl + 8;
      const start = o[0] === 0 && o[1] === 0;
      if (start && bottom > adj) return global;
      const pokes = top > adj;
      if (pokes || start) {
        const gs = this.picker(adj);
        if (at(gs, adj) !== AIR) { if (start) centerUnder = true; if (pokes) return gs; }
      }
      lowest = Math.min(lowest, lvl);
    }
    const level = this.computeSurfaceLevel(x, y, z, global, lowest, centerUnder);
    return { level, type: this.computeFluidType(x, y, z, global, level) };
  }
  private computeSurfaceLevel(x: number, y: number, z: number, global: FluidStatus, lowest: number, centerUnder: boolean): number {
    let partially: number, fully: number;
    if (this.cfg.exclusion.value(x, y, z) > 0.0) { partially = -1.0; fully = -1.0; }
    else {
      const below = lowest + 8 - y;
      const factor = centerUnder ? clampedMapD(below, 0.0, 64.0, 1.0, 0.0) : 0.0;
      const n = clampD(this.cfg.floodedness.value(x, y, z), -1.0, 1.0);
      const fullyT = mapD(factor, 1.0, 0.0, -0.3, 0.8), partT = mapD(factor, 1.0, 0.0, -0.8, 0.4);
      partially = n - partT; fully = n - fullyT;
    }
    if (fully > 0.0) return global.level;
    if (partially > 0.0) {
      const cx = floorDiv(x, 16), cy = floorDiv(y, 40), cz = floorDiv(z, 16), mid = cy * 40 + 20;
      const spread = Math.fround(this.cfg.spread.value(cx, cy, cz) * 10);
      const q = Math.floor(spread / 3) * 3;
      return Math.min(lowest, mid + q);
    }
    return WAY_BELOW_MIN_Y;
  }
  private computeFluidType(x: number, y: number, z: number, global: FluidStatus, level: number): number {
    let type = global.type;
    if (level <= -10 && level !== WAY_BELOW_MIN_Y && global.type !== this.lavaId) {
      const v = this.cfg.lava.value(floorDiv(x, 64), floorDiv(y, 40), floorDiv(z, 64));
      if (Math.abs(v) > 0.3) type = this.lavaId;
    }
    return type;
  }
}
const same = (a: FluidStatus, b: FluidStatus) => a.level === b.level && a.type === b.type;
