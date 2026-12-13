// Chunk lighting and meshing. Works on a 3x3 chunk region copy: computes sky/block light for the region,
// then tessellates the centre chunk with the game's AO / smooth lighting rules (BlockModelLighter port).
import { specialKinds } from './special';
import { Blocks } from './blocks';
import { StateInfo, F, DIRS, OPP } from './stateinfo';
import { StateModels, Quad, SHADE } from './models';
import { Tints, BiomeGetter } from './tint';
import { getSeed } from '../gen/num';
import * as num from '../gen/num';
import { LegacyRandom } from '../gen/random';

export const MIN_Y = -64, HEIGHT = 384, R = 48, LAYER = R * R, N = LAYER * HEIGHT;
export interface MeshBuffers { solid: ArrayBuffer; solidCount: number; trans: ArrayBuffer; transCount: number; /** x, y, z, state of the blocks that block entity renderers draw */ special: Int32Array; }
// vertex: 7 words: x y z u v (float32), color rgba8, light (block8, sky8, 0, 0)
const WORDS = 7;
class Buf {
  f = new Float32Array(WORDS * 4096); u = new Uint32Array(this.f.buffer); n = 0;
  private grow() { const nf = new Float32Array(this.f.length * 2); nf.set(this.f); this.f = nf; this.u = new Uint32Array(nf.buffer); }
  vert(x: number, y: number, z: number, tu: number, tv: number, color: number, light: number) {
    if (this.n + WORDS > this.f.length) this.grow();
    const f = this.f, o = this.n; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = tu; f[o + 4] = tv; this.u[o + 5] = color; this.u[o + 6] = light; this.n = o + WORDS;
  }
  done(): { buf: ArrayBuffer; count: number } { return { buf: this.f.buffer.slice(0, this.n * 4), count: this.n / WORDS }; }
}
// AO tables (BlockModelLighter.AdjacencyInfo): corners per face direction, vertex weight selectors, vertex remap
const D = 0, U = 1, NO = 2, S = 3, W = 4, E = 5, FD = 6, FU = 7, FN = 8, FS = 9, FW = 10, FE = 11;
const ADJ: { c: number[]; w: number[][] }[] = [
  { c: [W, E, NO, S], w: [[FW, S, FW, FS, W, FS, W, S], [FW, NO, FW, FN, W, FN, W, NO], [FE, NO, FE, FN, E, FN, E, NO], [FE, S, FE, FS, E, FS, E, S]] },
  { c: [E, W, NO, S], w: [[E, S, E, FS, FE, FS, FE, S], [E, NO, E, FN, FE, FN, FE, NO], [W, NO, W, FN, FW, FN, FW, NO], [W, S, W, FS, FW, FS, FW, S]] },
  { c: [U, D, E, W], w: [[U, FW, U, W, FU, W, FU, FW], [U, FE, U, E, FU, E, FU, FE], [D, FE, D, E, FD, E, FD, FE], [D, FW, D, W, FD, W, FD, FW]] },
  { c: [W, E, D, U], w: [[U, FW, FU, FW, FU, W, U, W], [D, FW, FD, FW, FD, W, D, W], [D, FE, FD, FE, FD, E, D, E], [U, FE, FU, FE, FU, E, U, E]] },
  { c: [U, D, NO, S], w: [[U, S, U, FS, FU, FS, FU, S], [U, NO, U, FN, FU, FN, FU, NO], [D, NO, D, FN, FD, FN, FD, NO], [D, S, D, FS, FD, FS, FD, S]] },
  { c: [D, U, NO, S], w: [[FD, S, FD, FS, D, FS, D, S], [FD, NO, FD, FN, D, FN, D, NO], [FU, NO, FU, FN, U, FN, U, NO], [FU, S, FU, FS, U, FS, U, S]] },
];
const REMAP = [[0, 1, 2, 3], [2, 3, 0, 1], [3, 0, 1, 2], [0, 1, 2, 3], [3, 0, 1, 2], [1, 2, 3, 0]];
const OFF = DIRS.map((d) => d[0] + d[2] * R + d[1] * LAYER);

export class Mesher {
  private region = new Uint16Array(N); private sky = new Uint8Array(N); private blk = new Uint8Array(N);
  private queue = new Int32Array(1 << 20); private bottom = new Int16Array(LAYER);
  private rnd = new LegacyRandom(0n);
  private waterStill: number; private waterFlow: number; private lavaStill: number; private lavaFlow: number; private waterOverlay: number;
  private leafOrHalfTransparent: Uint8Array; private special: Uint8Array;
  /** DimensionType.hasSkyLight (the Nether and the End have none) */
  hasSkyLight = true;
  /** the smooth lighting option (ModelBlockRenderer.tesselateAmbientOcclusion, else tesselateFlat) */
  ao = true;
  /** the see-through leaves option: without it leaves are drawn solid (ModelBlockRenderer.forceOpaque), their gaps showing what colour the texture has there */
  cutoutLeaves = true;
  private leaves: Uint8Array;
  constructor(private blocks: Blocks, private info: StateInfo, private models: StateModels, private tints: Tints) {
    this.waterStill = models.tex('block/water_still'); this.waterFlow = models.tex('block/water_flow'); this.lavaStill = models.tex('block/lava_still'); this.lavaFlow = models.tex('block/lava_flow');
    this.waterOverlay = models.tex('block/water_overlay');
    this.special = specialKinds(blocks, info);
    this.leafOrHalfTransparent = new Uint8Array(info.count); this.leaves = new Uint8Array(info.count);
    for (let s = 0; s < info.count; s++) { const n = blocks.name(s), leaf = info.isA(n, 'LeavesBlock'); if (leaf) this.leaves[s] = 1; if (leaf || info.isA(n, 'HalfTransparentBlock')) this.leafOrHalfTransparent[s] = 1; }
  }

  /** the highest layer of the region that holds a block (-1: nothing but air): above it there is nothing to copy, light or mesh */
  private top = -1;
  /** chunks: 9 block arrays, index (dz+1)*3+(dx+1); missing neighbours are treated as air */
  private assemble(chunks: (Uint16Array | null)[]) {
    const reg = this.region;
    reg.fill(0);
    let top = -1;
    for (let cz = 0; cz < 3; cz++) for (let cx = 0; cx < 3; cx++) {
      const src = chunks[cz * 3 + cx]; if (!src) continue;
      // the air above the terrain is most of a chunk: find where it starts and copy what is below
      let last = src.length - 1; while (last >= 0 && src[last] === 0) last--;
      const h = last >> 8; if (h > top) top = h;
      for (let y = 0; y <= h; y++) for (let z = 0; z < 16; z++) {
        const d = (y * R + cz * 16 + z) * R + cx * 16, o = (y * 16 + z) * 16;
        for (let x = 0; x < 16; x++) reg[d + x] = src[o + x];
      }
    }
    this.top = top;
  }

  private computeLight() {
    const reg = this.region, sky = this.sky, blk = this.blk, info = this.info, opacity = info.opacity, lf = info.lightFaceFull, emission = info.emission, q = this.queue, bottom = this.bottom;
    // everything above the highest block is open sky (a dimension without sky light has none anywhere)
    const open = (this.top + 1) * LAYER;
    sky.fill(0, 0, open); sky.fill(this.hasSkyLight ? 15 : 0, open); blk.fill(0);
    let head = 0, tail = 0; const mask = q.length - 1;
    // direct sky light per column
    if (this.hasSkyLight) for (let c = 0; c < LAYER; c++) {
      let y = this.top, above = 0;
      for (; y >= 0; y--) { const i = y * LAYER + c, s = reg[i]; if (s !== 0 && (opacity[s] > 0 || lf[above * 6] || lf[s * 6 + 1])) break; sky[i] = 15; above = s; }
      bottom[c] = y + 1;
    }
    if (this.hasSkyLight) for (let z = 0; z < R; z++) for (let x = 0; x < R; x++) {
      const c = z * R + x, b = bottom[c]; if (b >= HEIGHT) continue;
      let top = b;
      if (x > 0) top = Math.max(top, bottom[c - 1]); if (x < R - 1) top = Math.max(top, bottom[c + 1]); if (z > 0) top = Math.max(top, bottom[c - R]); if (z < R - 1) top = Math.max(top, bottom[c + R]);
      for (let y = b; y <= Math.min(top, HEIGHT - 1); y++) { q[tail] = y * LAYER + c; tail = (tail + 1) & mask; }
    }
    const spread = (arr: Uint8Array) => {
      while (head !== tail) {
        const i = q[head]; head = (head + 1) & mask;
        const L = arr[i]; if (L <= 1) continue;
        const s = reg[i], x = i % R, z = ((i / R) | 0) % R, y = (i / LAYER) | 0;
        for (let d = 0; d < 6; d++) {
          if (d === 0 ? y === 0 : d === 1 ? y === HEIGHT - 1 : d === 2 ? z === 0 : d === 3 ? z === R - 1 : d === 4 ? x === 0 : x === R - 1) continue;
          const n = i + OFF[d], sn = reg[n], op = opacity[sn];
          if (op >= 15) continue;
          if (lf[s * 6 + d] || lf[sn * 6 + OPP[d]]) continue;
          const nl = L - (op > 1 ? op : 1);
          if (nl > arr[n]) { arr[n] = nl; q[tail] = n; tail = (tail + 1) & mask; }
        }
      }
    };
    spread(sky);
    for (let i = 0; i < open; i++) { const s = reg[i]; if (s !== 0 && emission[s]) { blk[i] = emission[s]; q[tail] = i; tail = (tail + 1) & mask; } }
    spread(blk);
  }

  mesh(chunks: (Uint16Array | null)[], cx: number, cz: number, biomeAt: BiomeGetter): MeshBuffers & { sky: Uint8Array } {
    this.assemble(chunks); this.computeLight();
    const reg = this.region, sky = this.sky, blk = this.blk, info = this.info, flags = info.flags, models = this.models, blocks = this.blocks;
    const solid = new Buf(), trans = new Buf(), special = this.special, sp: number[] = [];
    const baseX = (cx - 1) * 16, baseZ = (cz - 1) * 16;
    // LightCoordsUtil.getLightCoords: packed block | sky << 8 (levels 0..15)
    const lightAt = (i: number): number => { const s = reg[i]; if (flags[s] & F.EMISSIVE) return 15 | (15 << 8); const b = blk[i], e = info.emission[s]; return (b < e ? e : b) | (sky[i] << 8); };
    const shadeAt = (i: number) => (flags[reg[i]] & F.SHADE ? 0.2 : 1.0);
    // smoothBlend on (block, sky) pairs scaled by 16
    const blend = (n1: number, n2: number, n3: number, c: number): number => {
      if ((c >> 8) > 2 || (c & 255) > 2) {
        if (n1 === 0) n1 = c; else if (n1 >> 8 === 0) n1 |= c & 0xff00;
        if (n2 === 0) n2 = c; else if (n2 >> 8 === 0) n2 |= c & 0xff00;
        if (n3 === 0) n3 = c; else if (n3 >> 8 === 0) n3 |= c & 0xff00;
      }
      const b = (((n1 & 255) + (n2 & 255) + (n3 & 255) + (c & 255)) * 16) >> 2, sk = (((n1 >> 8) + (n2 >> 8) + (n3 >> 8) + (c >> 8)) * 16) >> 2;
      return b | (sk << 8);
    };
    const shape = new Float32Array(12), vShade = new Float32Array(4), vLight = new Int32Array(4);
    const faceVisible = new Int8Array(6);
    // the tint of a block is the same for all its faces: looked up once per tint index (bit set in tintMask)
    const tintOf = new Int32Array(8); let tintMask = 0;
    const rnd = this.rnd;
    let top = HEIGHT - 1;
    // find highest non-air layer of the centre chunk to bound the loop
    outer: for (; top >= 0; top--) for (let z = 16; z < 32; z++) { const b = top * LAYER + z * R + 16; for (let x = 0; x < 16; x++) if (reg[b + x] !== 0) break outer; }
    for (let y = 0; y <= top; y++) for (let z = 16; z < 32; z++) for (let x = 16; x < 32; x++) {
      const i = y * LAYER + z * R + x, s = reg[i];
      if (s === 0) continue;
      const wx = baseX + x, wy = MIN_Y + y, wz = baseZ + z, lx = x - 16, lz = z - 16;
      const fl = info.fluid[s];
      if (fl) this.fluid(trans, solid, i, s, fl, lx, wy, lz, wx, wz, biomeAt, lightAt);
      if (special[s]) sp.push(wx, wy, wz, s);
      if (flags[s] & F.INVISIBLE) continue;
      const slots = models.slots(s);
      if (!slots.length) continue;
      let seeded = false, ox = 0, oy = 0, oz = 0;
      if (flags[s] & F.OFFSET) { const o = info.offset(blocks.name(s), wx, wz); ox = o[0]; oy = o[1]; oz = o[2]; }
      faceVisible.fill(-1); tintMask = 0;
      const block = blocks.stateBlock[s];
      // (a solid leaf's vertices say so with an alpha of 254: the terrain shader draws them without cutting anything out)
      const opaqueAlpha = !this.cutoutLeaves && this.leaves[s] ? 254 : 255;
      let useAO = true, first = true;
      for (const slot of slots) {
        let baked = slot.alts[0];
        if (slot.alts.length > 1) {
          if (!seeded) { const lo = getSeed(wx, wy, wz); rnd.setSeed(num.big(num.H, lo)); seeded = true; }
          let pick = rnd.nextIntB(slot.total), k = 0;
          while (k < slot.weights.length - 1 && pick >= slot.weights[k]) { pick -= slot.weights[k]; k++; }
          baked = slot.alts[k];
        }
        if (first) { useAO = this.ao && info.emission[s] === 0 && baked.ao; first = false; }
        for (const qd of baked.quads) {
          const cd = qd.cull;
          if (cd >= 0) {
            if (faceVisible[cd] < 0) { const ni = i + OFF[cd]; const ns = wy + DIRS[cd][1] < MIN_Y || wy + DIRS[cd][1] >= MIN_Y + HEIGHT ? 0 : reg[ni]; faceVisible[cd] = info.shouldRenderFace(s, ns, cd, blocks.stateBlock[ns] === block) ? 1 : 0; }
            if (!faceVisible[cd]) continue;
          }
          const dir = qd.dir, mn = qd.mn, mx = qd.mx;
          // prepareQuadShape
          let cubic: boolean; const fullC = (flags[s] & F.FULL_COLLISION) !== 0;
          switch (dir) {
            case 0: cubic = mn[1] === mx[1] && (mn[1] < 1e-4 || fullC); break;
            case 1: cubic = mn[1] === mx[1] && (mx[1] > 0.9999 || fullC); break;
            case 2: cubic = mn[2] === mx[2] && (mn[2] < 1e-4 || fullC); break;
            case 3: cubic = mn[2] === mx[2] && (mx[2] > 0.9999 || fullC); break;
            case 4: cubic = mn[0] === mx[0] && (mn[0] < 1e-4 || fullC); break;
            default: cubic = mn[0] === mx[0] && (mx[0] > 0.9999 || fullC);
          }
          const yEdge = (dd: number) => (dd === 0 ? y === 0 : dd === 1 ? y === HEIGHT - 1 : false);
          if (useAO) {
            let partial: boolean;
            if (dir < 2) partial = mn[0] >= 1e-4 || mn[2] >= 1e-4 || mx[0] <= 0.9999 || mx[2] <= 0.9999;
            else if (dir < 4) partial = mn[0] >= 1e-4 || mn[1] >= 1e-4 || mx[0] <= 0.9999 || mx[1] <= 0.9999;
            else partial = mn[1] >= 1e-4 || mn[2] >= 1e-4 || mx[1] <= 0.9999 || mx[2] <= 0.9999;
            const base = cubic && !yEdge(dir) ? i + OFF[dir] : i, adj = ADJ[dir], c = adj.c;
            const safe = (idx: number) => (idx < 0 || idx >= N ? i : idx);
            const p0 = safe(base + OFF[c[0]]), p1 = safe(base + OFF[c[1]]), p2 = safe(base + OFF[c[2]]), p3 = safe(base + OFF[c[3]]);
            const l0 = lightAt(p0), l1 = lightAt(p1), l2 = lightAt(p2), l3 = lightAt(p3), s0 = shadeAt(p0), s1 = shadeAt(p1), s2 = shadeAt(p2), s3 = shadeAt(p3);
            const od = OFF[dir];
            const perm = (p: number) => (flags[reg[safe(p + od)]] & F.LIGHT_PERMEABLE) !== 0;
            const m0 = perm(p0), m1 = perm(p1), m2 = perm(p2), m3 = perm(p3);
            let sc02 = s0, lc02 = l0, sc03 = s0, lc03 = l0, sc12 = s0, lc12 = l0, sc13 = s0, lc13 = l0;
            if (m2 || m0) { const p = safe(p0 + OFF[c[2]]); sc02 = shadeAt(p); lc02 = lightAt(p); }
            if (m3 || m0) { const p = safe(p0 + OFF[c[3]]); sc03 = shadeAt(p); lc03 = lightAt(p); }
            if (m2 || m1) { const p = safe(p1 + OFF[c[2]]); sc12 = shadeAt(p); lc12 = lightAt(p); }
            if (m3 || m1) { const p = safe(p1 + OFF[c[3]]); sc13 = shadeAt(p); lc13 = lightAt(p); }
            let lightCenter = lightAt(i);
            const nextI = yEdge(dir) ? i : i + od;
            if (cubic || !(flags[reg[nextI]] & F.SOLID_RENDER)) lightCenter = yEdge(dir) ? 15 << 8 : lightAt(nextI);
            const shadeCenter = shadeAt(cubic ? base : i);
            const t1 = (s3 + s0 + sc03 + shadeCenter) * 0.25, t2 = (s2 + s0 + sc02 + shadeCenter) * 0.25, t3 = (s2 + s1 + sc12 + shadeCenter) * 0.25, t4 = (s3 + s1 + sc13 + shadeCenter) * 0.25;
            const b1 = blend(l3, l0, lc03, lightCenter), b2 = blend(l2, l0, lc02, lightCenter), b3 = blend(l2, l1, lc12, lightCenter), b4 = blend(l3, l1, lc13, lightCenter);
            const rm = REMAP[dir];
            if (partial) {
              shape[W] = mn[0]; shape[E] = mx[0]; shape[D] = mn[1]; shape[U] = mx[1]; shape[NO] = mn[2]; shape[S] = mx[2];
              shape[FW] = 1 - mn[0]; shape[FE] = 1 - mx[0]; shape[FD] = 1 - mn[1]; shape[FU] = 1 - mx[1]; shape[FN] = 1 - mn[2]; shape[FS] = 1 - mx[2];
              for (let v = 0; v < 4; v++) {
                const w = adj.w[v], w1 = shape[w[0]] * shape[w[1]], w2 = shape[w[2]] * shape[w[3]], w3 = shape[w[4]] * shape[w[5]], w4 = shape[w[6]] * shape[w[7]];
                vShade[rm[v]] = Math.min(1, Math.max(0, t1 * w1 + t2 * w2 + t3 * w3 + t4 * w4));
                const sk = Math.trunc((b1 >> 8) * w1 + (b2 >> 8) * w2 + (b3 >> 8) * w3 + (b4 >> 8) * w4), bl = Math.trunc((b1 & 255) * w1 + (b2 & 255) * w2 + (b3 & 255) * w3 + (b4 & 255) * w4);
                vLight[rm[v]] = (bl & 255) | ((sk & 255) << 8);
              }
            } else {
              vShade[rm[0]] = t1; vShade[rm[1]] = t2; vShade[rm[2]] = t3; vShade[rm[3]] = t4;
              vLight[rm[0]] = b1; vLight[rm[1]] = b2; vLight[rm[2]] = b3; vLight[rm[3]] = b4;
            }
          } else {
            let l: number;
            if (cd >= 0) l = yEdge(cd) ? (cd === 1 ? 15 << 8 : 0) : this.flatLight(s, i + OFF[cd], lightAt);
            else l = cubic && !yEdge(dir) ? this.flatLight(s, i + OFF[dir], lightAt) : this.flatLight(s, i, lightAt);
            const packed = ((l & 255) * 16) | (((l >> 8) * 16) << 8);
            vShade.fill(1); vLight.fill(packed);
          }
          let tr = 255, tg = 255, tb = 255;
          if (qd.tint >= 0) {
            const ti = qd.tint; let col: number;
            if (ti < 8 && tintMask & (1 << ti)) col = tintOf[ti];
            else { col = this.tints.color(s, ti, wx, wy, wz, biomeAt); if (ti < 8) { tintOf[ti] = col; tintMask |= 1 << ti; } }
            if (col >= 0) { tr = (col >> 16) & 255; tg = (col >> 8) & 255; tb = col & 255; }
          }
          const out = qd.layer === 2 ? trans : solid, P = qd.p, UV = qd.uv, sh = qd.shade;
          // two triangles: 0 1 2, 0 2 3
          for (let k = 0; k < 6; k++) {
            const v = k === 0 ? 0 : k === 1 ? 1 : k === 2 ? 2 : k === 3 ? 0 : k === 4 ? 2 : 3;
            const m = vShade[v] * sh;
            let light = vLight[v];
            if (qd.emission) { const e = qd.emission * 16; light = Math.max(light & 255, e) | (Math.max(light >> 8, e) << 8); }
            out.vert(lx + P[v * 3] + ox, wy + P[v * 3 + 1] + oy, lz + P[v * 3 + 2] + oz, UV[v * 2], UV[v * 2 + 1],
              (Math.round(tr * m) | (Math.round(tg * m) << 8) | (Math.round(tb * m) << 16) | (opaqueAlpha << 24)) >>> 0, light);
          }
        }
      }
    }
    const a = solid.done(), b = trans.done();
    // centre chunk sky light copy (for entities / gameplay), packed sky << 4 | block
    const outLight = new Uint8Array(16 * 16 * HEIGHT);
    for (let y = 0; y < HEIGHT; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) { const i = y * LAYER + (z + 16) * R + x + 16; outLight[(y * 16 + z) * 16 + x] = (sky[i] << 4) | blk[i]; }
    return { solid: a.buf, solidCount: a.count, trans: b.buf, transCount: b.count, sky: outLight, special: Int32Array.from(sp) };
  }
  private flatLight(state: number, i: number, lightAt: (i: number) => number): number {
    // LightCoordsUtil.getLightCoords(state, level, pos): light at pos, block raised to the state's own emission
    if (this.info.flags[state] & F.EMISSIVE) return 15 | (15 << 8);
    const l = lightAt(i), e = this.info.emission[state];
    return (l & 255) < e ? (l & 0xff00) | e : l;
  }

  // ---------------- fluids (FluidRenderer port)
  private fluidKind(state: number): number { return this.info.fluid[state] & 3; }
  private ownHeight(state: number): number { const fl = this.info.fluid[state]; return (fl >> 4) / 9; }
  private height(kind: number, i: number): number {
    const s = this.region[i];
    if (this.fluidKind(s) === kind) { const above = i + LAYER < N ? this.region[i + LAYER] : 0; return this.fluidKind(above) === kind ? 1 : this.ownHeight(s); }
    return this.info.flags[s] & F.SOLID ? -1 : 0;
  }
  private avgHeight(kind: number, self: number, h2: number, h1: number, corner: number): number {
    if (h1 >= 1 || h2 >= 1) return 1;
    let sum = 0, weight = 0;
    const add = (h: number) => { if (h >= 0.8) { sum += h * 10; weight += 10; } else if (h >= 0) { sum += h; weight += 1; } };
    if (h1 > 0 || h2 > 0) { const hc = this.height(kind, corner); if (hc >= 1) return 1; add(hc); }
    add(self); add(h1); add(h2);
    return sum / weight;
  }
  private occludedByState(dir: number, height: number, state: number): boolean {
    const occ = this.info.faces[state * 6 + OPP[dir]];
    if (occ === 0) return false;
    if (occ === 1) return dir !== 1 || height === 1;
    // partial occluder: compare against the fluid column cross section (approximation: only full covers occlude)
    return this.info.faceFull[state * 6 + OPP[dir]] === 1 && (dir !== 1 || height === 1);
  }
  private fluid(trans: Buf, solid: Buf, i: number, s: number, fl: number, lx: number, wy: number, lz: number, wx: number, wz: number, biomeAt: BiomeGetter, lightAt: (i: number) => number) {
    const reg = this.region, kind = fl & 3, info = this.info, y = (i / LAYER) | 0;
    const at = (d: number) => (d === 0 && y === 0) || (d === 1 && y === HEIGHT - 1) ? 0 : reg[i + OFF[d]];
    const sD = at(0), sU = at(1), sN = at(2), sS = at(3), sW = at(4), sE = at(5);
    const same = (st: number) => this.fluidKind(st) === kind;
    const selfOcc = (d: number) => this.occludedByState(OPP[d], 1, s);
    const renderUp = !same(sU);
    const renderDown = !same(sD) && !selfOcc(0) && !this.occludedByState(0, 0.8888889, sD);
    const rN = !same(sN) && !selfOcc(2), rS = !same(sS) && !selfOcc(3), rW = !same(sW) && !selfOcc(4), rE = !same(sE) && !selfOcc(5);
    if (!(renderUp || renderDown || rN || rS || rW || rE)) return;
    const out = kind === 1 ? trans : solid;
    let color = 0xffffff;
    if (kind === 1) color = this.tints.waterColor(wx, wy, wz, biomeAt);
    const hSelf = this.height(kind, i);
    let hNE: number, hNW: number, hSE: number, hSW: number;
    if (hSelf >= 1) { hNE = hNW = hSE = hSW = 1; }
    else {
      const hN = this.height(kind, i - R), hS = this.height(kind, i + R), hE = this.height(kind, i + 1), hW = this.height(kind, i - 1);
      hNE = this.avgHeight(kind, hSelf, hN, hE, i - R + 1); hNW = this.avgHeight(kind, hSelf, hN, hW, i - R - 1);
      hSE = this.avgHeight(kind, hSelf, hS, hE, i + R + 1); hSW = this.avgHeight(kind, hSelf, hS, hW, i + R - 1);
    }
    const bottomOffs = renderDown ? 0.001 : 0;
    const still = this.models.tileUV(kind === 1 ? this.waterStill : this.lavaStill), flowT = this.models.tileUV(kind === 1 ? this.waterFlow : this.lavaFlow);
    const lightHere = (idx: number) => { const l = lightAt(idx), e = info.emission[s]; const b = Math.max(l & 255, e); return (b * 16) | (((l >> 8) * 16) << 8); };
    const col = (shade: number) => (Math.round(((color >> 16) & 255) * shade) | (Math.round(((color >> 8) & 255) * shade) << 8) | (Math.round((color & 255) * shade) << 16) | (255 << 24)) >>> 0;
    const face = (b: Buf, v: number[][], c: number, light: number, back: boolean) => {
      for (const k of [0, 1, 2, 0, 2, 3]) b.vert(v[k][0], v[k][1], v[k][2], v[k][3], v[k][4], c, light);
      if (back) for (const k of [0, 3, 2, 0, 2, 1]) b.vert(v[k][0], v[k][1], v[k][2], v[k][3], v[k][4], c, light);
    };
    if (renderUp && !this.occludedByState(1, Math.min(hNW, hSW, hSE, hNE), sU)) {
      hNW -= 0.001; hSW -= 0.001; hSE -= 0.001; hNE -= 0.001;
      // flow direction
      const flow = this.flow(i, s, kind);
      let u00: number, v00: number, u01: number, v01: number, u10: number, v10: number, u11: number, v11: number;
      if (flow[0] === 0 && flow[1] === 0) { u00 = still[0]; v00 = still[1]; u01 = u00; v01 = still[3]; u10 = still[2]; v10 = v01; u11 = u10; v11 = v00; }
      else {
        const angle = Math.fround(Math.atan2(flow[1], flow[0]) - Math.PI / 2), sn = Math.sin(angle) * 0.25, cs = Math.cos(angle) * 0.25;
        const U0 = (t: number) => flowT[0] + (flowT[2] - flowT[0]) * t, V0 = (t: number) => flowT[1] + (flowT[3] - flowT[1]) * t;
        u00 = U0(0.5 + (-cs - sn)); v00 = V0(0.5 + (-cs + sn)); u01 = U0(0.5 + (-cs + sn)); v01 = V0(0.5 + (cs + sn));
        u10 = U0(0.5 + (cs + sn)); v10 = V0(0.5 + (cs - sn)); u11 = U0(0.5 + (cs - sn)); v11 = V0(0.5 + (-cs - sn));
      }
      // shouldRenderBackwardUpFace: any neighbour above (3x3) that is not the same fluid and not solid render
      let back = false;
      if (y < HEIGHT - 1) for (let dz = -1; dz <= 1 && !back; dz++) for (let dx = -1; dx <= 1; dx++) { const ns = reg[i + LAYER + dz * R + dx]; if (!same(ns) && !(info.flags[ns] & F.SOLID_RENDER)) { back = true; break; } }
      face(out, [[lx, wy + hNW, lz, u00, v00], [lx, wy + hSW, lz + 1, u01, v01], [lx + 1, wy + hSE, lz + 1, u10, v10], [lx + 1, wy + hNE, lz, u11, v11]], col(1), lightHere(i), back);
    }
    if (renderDown) {
      const l = y > 0 ? lightHere(i - LAYER) : 0;
      face(out, [[lx, wy + bottomOffs, lz, still[0], still[1]], [lx + 1, wy + bottomOffs, lz, still[2], still[1]], [lx + 1, wy + bottomOffs, lz + 1, still[2], still[3]], [lx, wy + bottomOffs, lz + 1, still[0], still[3]]], col(SHADE[0]), l, false);
    }
    const sideLight = lightHere(i);
    const sides: [boolean, number, number, number, number, number, number, number, number][] = [
      [rN, hNW, hNE, lx, lx + 1, lz + 0.001, lz + 0.001, sN, 2], [rS, hSE, hSW, lx + 1, lx, lz + 1 - 0.001, lz + 1 - 0.001, sS, 3],
      [rW, hSW, hNW, lx + 0.001, lx + 0.001, lz + 1, lz, sW, 4], [rE, hNE, hSE, lx + 1 - 0.001, lx + 1 - 0.001, lz, lz + 1, sE, 5],
    ];
    for (const [cond, hh0, hh1, x0, x1, z0, z1, fs, dir] of sides) {
      if (!cond || this.occludedByState(dir, Math.max(hh0, hh1), fs)) continue;
      let t = flowT, overlay = false;
      if (kind === 1 && this.waterOverlay >= 0 && this.leafOrHalfTransparent[fs]) { t = this.models.tileUV(this.waterOverlay); overlay = true; }
      const UU = (q: number) => t[0] + (t[2] - t[0]) * q, VV = (q: number) => t[1] + (t[3] - t[1]) * q;
      const u0 = UU(0), u1 = UU(0.5), v01 = VV((1 - hh0) * 0.5), v02 = VV((1 - hh1) * 0.5), v1 = VV(0.5);
      const shade = SHADE[1] * (dir < 4 ? SHADE[2] : SHADE[4]);
      face(out, [[x0, wy + hh0, z0, u0, v01], [x1, wy + hh1, z1, u1, v02], [x1, wy + bottomOffs, z1, u1, v1], [x0, wy + bottomOffs, z0, u0, v1]], col(shade), sideLight, !overlay);
    }
  }
  /** FlowingFluid.getFlow (horizontal part) */
  private flow(i: number, s: number, kind: number): [number, number] {
    const reg = this.region, own = this.ownHeight(s); let fx = 0, fz = 0;
    const steps: [number, number, number][] = [[-R, 0, -1], [R, 0, 1], [-1, -1, 0], [1, 1, 0]];
    for (const [off, sx, sz] of steps) {
      const ns = reg[i + off], nk = this.fluidKind(ns);
      if (!(nk === 0 || nk === kind)) continue;
      let h = nk === kind ? this.ownHeight(ns) : 0, dist = 0;
      if (h === 0) {
        if (!(this.info.flags[ns] & F.SOLID)) { const bi = i + off - LAYER; if (bi >= 0) { const bs = reg[bi], bk = this.fluidKind(bs); if (bk === 0 || bk === kind) { h = bk === kind ? this.ownHeight(bs) : 0; if (h > 0) dist = own - (h - 0.8888889); } } }
      } else if (h > 0) dist = own - h;
      if (dist !== 0) { fx += sx * dist; fz += sz * dist; }
    }
    const len = Math.hypot(fx, fz);
    return len < 1e-5 ? [0, 0] : [fx / len, fz / len];
  }
}
