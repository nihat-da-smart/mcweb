// Port of the 26.x world carvers (cave, canyon) writing into a carving mask.
import { f, sinT, cosT } from './num';
import { LegacyRandom, RandomSource } from './random';
import { sampleFloat, sampleInt, sampleHeight, GenY } from './providers';

export class CarvingMask {
  height: number; bits: Uint8Array; any = false;
  constructor(public minY: number, public maxY: number) { this.height = maxY - minY + 1; this.bits = new Uint8Array(256 * this.height); }
  carve(x: number, y: number, z: number) { this.bits[y - this.minY + (z + (x << 4)) * this.height] = 1; this.any = true; }
  /** CarvingMask.Column.isCarved (local x and z) */
  isCarved(x: number, y: number, z: number): boolean { const i = y - this.minY; return i >= 0 && i < this.height && this.bits[i + (z + (x << 4)) * this.height] === 1; }
  /** visit runs per column in the game's order: x outer, z inner, ascending runs */
  visit(fn: (x: number, z: number, bottomY: number, topY: number) => void) {
    const h = this.height, b = this.bits;
    for (let col = 0; col < 256; col++) {
      const base = col * h; let i = 0;
      while (i < h) {
        if (!b[base + i]) { i++; continue; }
        let j = i; while (j + 1 < h && b[base + j + 1]) j++;
        fn((col >> 4) & 15, col & 15, i + this.minY, j + this.minY);
        i = j + 1;
      }
    }
  }
}
type Skip = (xd: number, yd: number, zd: number, y: number) => boolean;
const PI_F = f(Math.PI), TWO_PI_F = f(Math.PI * 2), HALF_PI_F = f(Math.PI / 2);

function carveEllipsoid(cx: number, cz: number, x: number, y: number, z: number, hr: number, vr: number, out: CarvingMask, skip: Skip) {
  const midX = (cx << 4) + 8, midZ = (cz << 4) + 8, maxDelta = 16.0 + hr * 2.0;
  if (Math.abs(x - midX) > maxDelta || Math.abs(z - midZ) > maxDelta) return;
  const minBX = cx << 4, minBZ = cz << 4;
  const x0 = Math.max(Math.floor(x - hr) - minBX - 1, 0), x1 = Math.min(Math.floor(x + hr) - minBX, 15);
  const y0 = Math.max(Math.floor(y - vr) - 1, out.minY), y1 = Math.min(Math.floor(y + vr) + 1, out.maxY);
  const z0 = Math.max(Math.floor(z - hr) - minBZ - 1, 0), z1 = Math.min(Math.floor(z + hr) - minBZ, 15);
  for (let xi = x0; xi <= x1; xi++) {
    const xd = (minBX + xi + 0.5 - x) / hr;
    for (let zi = z0; zi <= z1; zi++) {
      const zd = (minBZ + zi + 0.5 - z) / hr;
      if (xd * xd + zd * zd >= 1.0) continue;
      for (let wy = y1; wy > y0; wy--) { const yd = (wy - 0.5 - y) / vr; if (!skip(xd, yd, zd, wy)) out.carve(xi, wy, zi); }
    }
  }
}
function canReach(cx: number, cz: number, x: number, z: number, step: number, total: number, thickness: number): boolean {
  const xd = x - ((cx << 4) + 8), zd = z - ((cz << 4) + 8), rem = total - step, rr = f(f(thickness + 2) + 16);
  return xd * xd + zd * zd - rem * rem <= rr * rr;
}

export interface Carver { isStartChunk(r: RandomSource): boolean; carve(g: GenY, r: RandomSource, cx: number, cz: number, sx: number, sz: number, out: CarvingMask): void; }

class CaveCarver implements Carver {
  private prob: number;
  constructor(private d: any) { this.prob = f(d.probability); }
  isStartChunk(r: RandomSource) { return r.nextFloat() <= this.prob; }
  carve(g: GenY, r: RandomSource, cx: number, cz: number, sx: number, sz: number, out: CarvingMask) {
    const d = this.d, maxDistance = 112;
    const count = sampleInt(d.count, r);
    for (let cave = 0; cave < count; cave++) {
      const x = (sx << 4) + r.nextIntB(16), y = sampleHeight(d.y, r, g), z = (sz << 4) + r.nextIntB(16);
      const hrm = sampleFloat(d.horizontal_radius_multiplier, r), vrm = sampleFloat(d.vertical_radius_multiplier, r);
      const startVrm = sampleFloat(d.start_vertical_radius_multiplier ?? 1, r), floorLevel = sampleFloat(d.floor_level, r);
      const skip: Skip = (xd, yd, zd) => (yd <= floorLevel ? true : xd * xd + yd * yd + zd * zd >= 1.0);
      let tunnels = 1;
      if (r.nextIntB(4) === 0) {
        const yScale = sampleFloat(d.room_vertical_radius_multiplier, r), thickness = f(1 + f(r.nextFloat() * 6));
        const hr = 1.5 + f(sinT(HALF_PI_F) * thickness);
        carveEllipsoid(cx, cz, x + 1.0, y, z, hr, hr * yScale, out, skip);
        tunnels += r.nextIntB(4);
      }
      for (let i = 0; i < tunnels; i++) {
        const hRot = f(r.nextFloat() * TWO_PI_F), vRot = f(f(r.nextFloat() - 0.5) / 4);
        let thickness = sampleFloat(d.thickness, r);
        if (d.weird_thickness_bias && r.nextIntB(10) === 0) { const a = r.nextFloat(), b = r.nextFloat(); thickness = f(thickness * f(f(f(a * b) * 3) + 1)); }
        const distance = maxDistance - r.nextIntB(maxDistance >> 2);
        this.tunnel(cx, cz, r.nextLong(), x, y, z, hrm, vrm, thickness, hRot, vRot, 0, distance, startVrm, out, skip);
      }
    }
  }
  private tunnel(cx: number, cz: number, seed: bigint, x: number, y: number, z: number, hrm: number, vrm: number, thickness: number, hRot: number, vRot: number, step: number, dist: number, yScale: number, out: CarvingMask, skip: Skip) {
    const r = new LegacyRandom(seed);
    const split = r.nextIntB(dist >> 1) + (dist >> 2), steep = r.nextIntB(6) === 0;
    let yRota = 0, xRota = 0;
    const k092 = f(0.92), k07 = f(0.7), k01 = f(0.1), k09 = f(0.9), k075 = f(0.75);
    for (let cur = step; cur < dist; cur++) {
      const hr = 1.5 + f(sinT(f(f(PI_F * cur) / dist)) * thickness), vr = hr * yScale;
      const cosX = cosT(vRot);
      x += f(cosT(hRot) * cosX); y += sinT(vRot); z += f(sinT(hRot) * cosX);
      vRot = f(vRot * (steep ? k092 : k07)); vRot = f(vRot + f(xRota * k01)); hRot = f(hRot + f(yRota * k01));
      xRota = f(xRota * k09); yRota = f(yRota * k075);
      let a = r.nextFloat(), b = r.nextFloat(), c = r.nextFloat(); xRota = f(xRota + f(f(f(a - b) * c) * 2));
      a = r.nextFloat(); b = r.nextFloat(); c = r.nextFloat(); yRota = f(yRota + f(f(f(a - b) * c) * 4));
      if (cur === split && thickness > 1) {
        let s = r.nextLong(), t = f(f(r.nextFloat() * 0.5) + 0.5);
        this.tunnel(cx, cz, s, x, y, z, hrm, vrm, t, f(hRot - HALF_PI_F), f(vRot / 3), cur, dist, 1.0, out, skip);
        s = r.nextLong(); t = f(f(r.nextFloat() * 0.5) + 0.5);
        this.tunnel(cx, cz, s, x, y, z, hrm, vrm, t, f(hRot + HALF_PI_F), f(vRot / 3), cur, dist, 1.0, out, skip);
        return;
      }
      if (r.nextIntB(4) !== 0) {
        if (!canReach(cx, cz, x, z, cur, dist, thickness)) return;
        carveEllipsoid(cx, cz, x, y, z, hr * hrm, vr * vrm, out, skip);
      }
    }
  }
}
class CanyonCarver implements Carver {
  private prob: number;
  constructor(private d: any) { this.prob = f(d.probability); }
  isStartChunk(r: RandomSource) { return r.nextFloat() <= this.prob; }
  carve(g: GenY, r: RandomSource, cx: number, cz: number, sx: number, sz: number, out: CarvingMask) {
    const d = this.d, sh = d.shape, maxDistance = 112;
    let x = (sx << 4) + r.nextIntB(16); let y = sampleHeight(d.y, r, g); let z = (sz << 4) + r.nextIntB(16);
    let hRot = f(r.nextFloat() * TWO_PI_F), vRot = sampleFloat(d.vertical_rotation, r);
    const yScale = sampleFloat(sh.y_scale, r), thickness = sampleFloat(sh.thickness, r);
    const distance = Math.trunc(f(maxDistance * sampleFloat(sh.distance_factor, r)));
    const rr = new LegacyRandom(r.nextLong());
    // initWidthFactors
    const depth = g.height, wf = new Float32Array(depth); let w = 1;
    for (let yi = 0; yi < depth; yi++) { if (yi === 0 || rr.nextIntB(sh.width_smoothness) === 0) { const a = rr.nextFloat(), b = rr.nextFloat(); w = f(1 + f(a * b)); } wf[yi] = f(w * w); }
    let yRota = 0, xRota = 0;
    const k07 = f(0.7), k005 = f(0.05), k08 = f(0.8), defF = f(sh.vertical_radius_default_factor), cenF = f(sh.vertical_radius_center_factor), k075 = f(0.75);
    const minGenY = g.minY;
    const skip: Skip = (xd, yd, zd, wy) => (xd * xd + zd * zd) * wf[wy - minGenY - 1] + (yd * yd) / 6.0 >= 1.0;
    for (let cur = 0; cur < distance; cur++) {
      let hr = 1.5 + f(sinT(f(f(cur * PI_F) / distance)) * thickness); let vr = hr * yScale;
      hr *= sampleFloat(sh.horizontal_radius_factor, rr);
      // updateVerticalRadius
      const vm = f(1 - f(Math.abs(f(0.5 - f(cur / distance))) * 2)), factor = f(defF + f(cenF * vm));
      vr = factor * vr * f(f(rr.nextFloat() * f(1 - k075)) + k075);
      const xc = cosT(vRot), xs = sinT(vRot);
      x += f(cosT(hRot) * xc); y += xs; z += f(sinT(hRot) * xc);
      vRot = f(vRot * k07); vRot = f(vRot + f(xRota * k005)); hRot = f(hRot + f(yRota * k005));
      xRota = f(xRota * k08); yRota = f(yRota * 0.5);
      let a = rr.nextFloat(), b = rr.nextFloat(), c = rr.nextFloat(); xRota = f(xRota + f(f(f(a - b) * c) * 2));
      a = rr.nextFloat(); b = rr.nextFloat(); c = rr.nextFloat(); yRota = f(yRota + f(f(f(a - b) * c) * 4));
      if (rr.nextIntB(4) !== 0) {
        if (!canReach(cx, cz, x, z, cur, distance, thickness)) return;
        carveEllipsoid(cx, cz, x, y, z, hr, vr, out, skip);
      }
    }
  }
}
export function makeCarver(def: any): Carver {
  const t = String(def.type).replace('minecraft:', '');
  if (t === 'cave' || t === 'nether_cave') return new CaveCarver(def);
  if (t === 'canyon') return new CanyonCarver(def);
  throw new Error('carver ' + def.type);
}
