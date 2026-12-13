// Multi-noise biome lookup (Climate.RTree port) and BiomeManager zoom.
import { f, mul64, add64 } from './num';
import * as num from './num';

const DIMS = 7;
abstract class Node { lo = new Float64Array(DIMS); hi = new Float64Array(DIMS); abstract search(t: Float64Array, cand: Leaf | null): Leaf;
  distance(t: Float64Array): number { let d = 0; for (let i = 0; i < DIMS; i++) { const v = t[i], above = v - this.hi[i] + 1, below = this.lo[i] - v; /* Climate.Parameter.distance: the max is exclusive since 26.4 */ const x = above > 0 ? above : below > 0 ? below : 0; d += x * x; } return d; } }
class Leaf extends Node { constructor(lo: number[], hi: number[], public value: number) { super(); this.lo.set(lo); this.hi.set(hi); } search() { return this; } }
class SubTree extends Node {
  children: Node[];
  constructor(children: Node[]) {
    super(); this.children = children.slice();
    for (let d = 0; d < DIMS; d++) { let lo = Infinity, hi = -Infinity; for (const c of children) { lo = Math.min(lo, c.lo[d]); hi = Math.max(hi, c.hi[d]); } this.lo[d] = lo; this.hi[d] = hi; }
  }
  search(t: Float64Array, cand: Leaf | null): Leaf {
    let min = cand === null ? Infinity : cand.distance(t); let closest = cand;
    for (const child of this.children) {
      const cd = child.distance(t);
      if (min > cd) { const leaf = child.search(t, closest); const ld = child === leaf ? cd : leaf.distance(t); if (min > ld) { min = ld; closest = leaf; } }
    }
    return closest!;
  }
}
const center = (n: Node, d: number) => Math.trunc((n.lo[d] + n.hi[d]) / 2);
function sortNodes(nodes: Node[], dim: number, abs: boolean) {
  nodes.sort((a, b) => { for (let k = 0; k < DIMS; k++) { const d = (dim + k) % DIMS; let x = center(a, d), y = center(b, d); if (abs) { x = Math.abs(x); y = Math.abs(y); } if (x !== y) return x < y ? -1 : 1; } return 0; });
}
function bucketize(nodes: Node[], per: number): SubTree[] {
  const buckets: SubTree[] = []; let cur: Node[] = [];
  const expected = Math.trunc(Math.pow(per, Math.floor(Math.log(nodes.length - 0.01) / Math.log(per))));
  for (const n of nodes) { cur.push(n); if (cur.length >= expected) { buckets.push(new SubTree(cur)); cur = []; } }
  if (cur.length) buckets.push(new SubTree(cur));
  return buckets;
}
function build(children: Node[], per: number): Node {
  if (children.length === 1) return children[0];
  if (children.length <= per) {
    const mag = (n: Node) => { let t = 0; for (let d = 0; d < DIMS; d++) t += Math.abs(center(n, d)); return t; };
    children.sort((a, b) => mag(a) - mag(b));
    return new SubTree(children);
  }
  let minCost = Infinity, minDim = -1, minBuckets: SubTree[] | null = null;
  for (let d = 0; d < DIMS; d++) {
    sortNodes(children, d, false);
    const buckets = bucketize(children, per); let total = 0;
    for (const b of buckets) for (let k = 0; k < DIMS; k++) total += Math.abs(b.hi[k] - b.lo[k]);
    if (minCost > total) { minCost = total; minDim = d; minBuckets = buckets; }
  }
  sortNodes(minBuckets!, minDim, true);
  return new SubTree(minBuckets!.map((b) => build(b.children, per)));
}
export const quantize = (v: number) => Math.trunc(f(f(v) * 10000));

export class BiomeSource {
  names: string[] = []; private root: Node; private last: Leaf | null = null; private target = new Float64Array(DIMS);
  /** biomes in order of first appearance in the parameter list (BiomeSource.possibleBiomes order) */
  constructor(params: { biome: string; parameters: Record<string, number | number[]> }[]) {
    const leaves: Node[] = [];
    const ORDER = ['temperature', 'humidity', 'continentalness', 'erosion', 'depth', 'weirdness', 'offset'];
    for (const p of params) {
      let bi = this.names.indexOf(p.biome); if (bi < 0) { bi = this.names.length; this.names.push(p.biome); }
      const lo: number[] = [], hi: number[] = [];
      for (const k of ORDER) { const v = p.parameters[k]; if (Array.isArray(v)) { lo.push(quantize(v[0])); hi.push(quantize(v[1])); } else { lo.push(quantize(v)); hi.push(quantize(v)); } }
      leaves.push(new Leaf(lo, hi, bi));
    }
    this.root = build(leaves, 19);
  }
  /** inputs are float climate values; returns biome index */
  find(temp: number, hum: number, cont: number, ero: number, depth: number, weird: number): number {
    const t = this.target;
    t[0] = quantize(temp); t[1] = quantize(hum); t[2] = quantize(cont); t[3] = quantize(ero); t[4] = quantize(depth); t[5] = quantize(weird); t[6] = 0;
    const leaf = this.root.search(t, this.last);
    this.last = leaf;
    return leaf.value;
  }
}

/** BiomeManager.getBiome fuzzy zoom: returns the quart position (packed in out[0..2]) to read the noise biome from */
/** cells the biome zoom remembers the offsets of (a power of two) */
const ZC = 4096;
export class BiomeZoom {
  private sh: number; private sl: number;
  /**
   * `xyz`: the fiddled distance summed x, y, z (CachedChunkBiomeResolver, which gives the biomes a chunk stores since 26.4)
   * rather than z, y, x (BiomeManager, for places without a chunk)
   */
  constructor(zoomSeed: bigint, private xyz = false) { this.sh = num.bigHi(zoomSeed); this.sl = num.bigLo(zoomSeed); }
  qx = 0; qy = 0; qz = 0;
  // the three offsets of a quart cell depend on nothing but the cell, and neighbouring positions ask for the same eight
  // cells over and over: the last ones are remembered (a miss costs 32 64-bit multiplications)
  private ck = new Int32Array(ZC * 3).fill(0x7fffffff); private cv = new Float64Array(ZC * 3);
  locate(x: number, y: number, z: number): void {
    const ax = x - 2, ay = y - 2, az = z - 2, px = ax >> 2, py = ay >> 2, pz = az >> 2;
    const fx = (ax & 3) / 4.0, fy = (ay & 3) / 4.0, fz = (az & 3) / 4.0;
    let minI = 0, minD = Infinity;
    for (let i = 0; i < 8; i++) {
      const xe = (i & 4) === 0, ye = (i & 2) === 0, ze = (i & 1) === 0;
      const d = this.fiddled(xe ? px : px + 1, ye ? py : py + 1, ze ? pz : pz + 1, xe ? fx : fx - 1.0, ye ? fy : fy - 1.0, ze ? fz : fz - 1.0);
      if (minD > d) { minI = i; minD = d; }
    }
    this.qx = (minI & 4) === 0 ? px : px + 1; this.qy = (minI & 2) === 0 ? py : py + 1; this.qz = (minI & 1) === 0 ? pz : pz + 1;
  }
  private fiddled(xr: number, yr: number, zr: number, dx: number, dy: number, dz: number): number {
    const ck = this.ck, cv = this.cv, k = (((Math.imul(xr, 73856093) ^ Math.imul(yr, 19349663) ^ Math.imul(zr, 83492791)) >>> 0) & (ZC - 1)) * 3;
    if (ck[k] !== xr || ck[k + 1] !== yr || ck[k + 2] !== zr) {
      let h = this.sh, l = this.sl;
      // rval = LCG.next(rval, c): rval *= rval * M + I; rval += c
      const step = (ch: number, cl: number) => {
        let tl = mul64(h, l, 0x5851F42D | 0, 0x4C957F2D | 0), th = num.H;
        tl = add64(th, tl, 0x14057B7E | 0, 0xF767814F | 0); th = num.H;
        tl = mul64(h, l, th, tl); th = num.H;
        l = add64(th, tl, ch, cl); h = num.H;
      };
      step(xr >> 31, xr); step(yr >> 31, yr); step(zr >> 31, zr); step(xr >> 31, xr); step(yr >> 31, yr); step(zr >> 31, zr);
      const fid = () => ((((l >>> 24) | (h << 8)) & 1023) / 1024.0 - 0.5) * 0.9;
      cv[k] = fid(); step(this.sh, this.sl);
      cv[k + 1] = fid(); step(this.sh, this.sl);
      cv[k + 2] = fid();
      ck[k] = xr; ck[k + 1] = yr; ck[k + 2] = zr;
    }
    const a = dz + cv[k + 2], b = dy + cv[k + 1], c = dx + cv[k];
    return this.xyz ? c * c + b * b + a * a : a * a + b * b + c * c;
  }
}
