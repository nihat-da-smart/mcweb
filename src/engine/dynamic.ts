// Geometry that changes every frame and shares the terrain shader: particles and blocks drawn outside the chunk meshes
// (falling blocks). Positions are relative to the camera.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';
import type { StateModels } from '../shared/models';
import type { Tints } from '../shared/tint';
import type { Mat } from './gl';

const WORDS = 7;
/** vertex buffer in the terrain format: x y z u v (float32), colour rgba8, light (block8, sky8, 0, 0) */
export class DynBatch {
  f = new Float32Array(WORDS * 6 * 256); u = new Uint32Array(this.f.buffer); n = 0;
  reset() { this.n = 0; }
  get count() { return this.n / WORDS; }
  vert(x: number, y: number, z: number, tu: number, tv: number, color: number, light: number) {
    if (this.n + WORDS > this.f.length) { const nf = new Float32Array(this.f.length * 2); nf.set(this.f); this.f = nf; this.u = new Uint32Array(nf.buffer); }
    const f = this.f, o = this.n; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = tu; f[o + 4] = tv; this.u[o + 5] = color; this.u[o + 6] = light; this.n = o + WORDS;
  }
}
const pack = (r: number, g: number, b: number, a: number) => ((Math.min(255, Math.max(0, Math.round(a * 255))) << 24) | (Math.min(255, Math.max(0, Math.round(b * 255))) << 16) | (Math.min(255, Math.max(0, Math.round(g * 255))) << 8) | Math.min(255, Math.max(0, Math.round(r * 255)))) >>> 0;
/** light word from a packed world light value (sky << 4 | block), or full sky light when unknown */
export const lightWord = (l: number) => (l < 0 ? 240 << 8 : ((l & 15) * 16) | (((l >> 4) & 15) * 16) << 8);

export interface Reader { getState(x: number, y: number, z: number): number; getLight(x: number, y: number, z: number): number; }

/** TerrainParticle: a tumbling fragment of a block texture */
interface Particle { x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; tex: number; uo: number; vo: number; color: number; onGround: boolean; stopped: boolean; trans: boolean; }

export class Effects {
  solid = new DynBatch(); trans = new DynBatch(); /** the destroy stage overlay, blended over the block */ crack = new DynBatch();
  private particles: Particle[] = [];
  private particleTex = new Map<number, number>();
  constructor(private blocks: Blocks, private info: StateInfo, private models: StateModels, private tints: Tints, private level: Reader, private biomeAt: (x: number, y: number, z: number) => number) {}

  /** texture index of the particle sprite of a block state (the model's "particle" texture) */
  private particleSprite(state: number): number {
    let t = this.particleTex.get(state);
    if (t !== undefined) return t;
    t = -1;
    const def = this.models.assets.blockstates[this.blocks.name(state)];
    if (def) {
      let model: string | undefined;
      if (def.variants) {
        const props = this.blocks.propsOf(state);
        for (const [key, vs] of def.variants) { let ok = true; if (key !== '') for (const kv of key.split(',')) { const i = kv.indexOf('='); if (props[kv.slice(0, i)] !== kv.slice(i + 1)) { ok = false; break; } } if (ok) { model = vs[0]?.model; break; } }
      } else if (def.multipart && def.multipart.length) model = def.multipart[0].apply[0]?.model;
      const p = model ? this.models.assets.models[model]?.particle : null;
      if (p) t = this.models.tex(p);
    }
    this.particleTex.set(state, t); return t;
  }
  /** ClientLevel.addDestroyBlockEffect: a grid of fragments for every box of the block's shape */
  destroyBlock(x: number, y: number, z: number, state: number) {
    const tex = this.particleSprite(state); if (tex < 0) return;
    const info = this.info, shape = info.shapes[info.outline[state]]; if (!shape || !shape.length) return;
    // tint index 0, except for grass blocks (their particle is plain dirt)
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, x, y, z, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    const color = pack(r, g, b, 1), trans = this.models.assets.atlas.alpha[tex] === 2;
    for (let i = 0; i < shape.length; i += 6) {
      const wx = Math.min(1, shape[i + 3] - shape[i]), wy = Math.min(1, shape[i + 4] - shape[i + 1]), wz = Math.min(1, shape[i + 5] - shape[i + 2]);
      const cx = Math.max(2, Math.ceil(wx / 0.25)), cy = Math.max(2, Math.ceil(wy / 0.25)), cz = Math.max(2, Math.ceil(wz / 0.25));
      for (let xx = 0; xx < cx; xx++) for (let yy = 0; yy < cy; yy++) for (let zz = 0; zz < cz; zz++) {
        const rx = (xx + 0.5) / cx, ry = (yy + 0.5) / cy, rz = (zz + 0.5) / cz;
        this.addTerrain(x + rx * wx + shape[i], y + ry * wy + shape[i + 1], z + rz * wz + shape[i + 2], rx - 0.5, ry - 0.5, rz - 0.5, tex, color, trans);
      }
    }
  }
  /** ClientLevel.addBreakingBlockEffects: one small chip from the face of a block that is being dug */
  hitBlock(x: number, y: number, z: number, face: number, state: number) {
    const tex = this.particleSprite(state); if (tex < 0) return;
    const info = this.info, a = info.shapes[info.outline[state]]; if (!a || !a.length) return;
    // the bounds of the whole shape
    let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0;
    for (let i = 0; i < a.length; i += 6) { x0 = Math.min(x0, a[i]); y0 = Math.min(y0, a[i + 1]); z0 = Math.min(z0, a[i + 2]); x1 = Math.max(x1, a[i + 3]); y1 = Math.max(y1, a[i + 4]); z1 = Math.max(z1, a[i + 5]); }
    const R = Math.random, q = Math.fround(0.2), o = Math.fround(0.1);
    let xp = x + R() * (x1 - x0 - q) + o + x0, yp = y + R() * (y1 - y0 - q) + o + y0, zp = z + R() * (z1 - z0 - q) + o + z0;
    if (face === 0) yp = y + y0 - o; else if (face === 1) yp = y + y1 + o; else if (face === 2) zp = z + z0 - o; else if (face === 3) zp = z + z1 + o; else if (face === 4) xp = x + x0 - o; else if (face === 5) xp = x + x1 + o;
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, x, y, z, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    this.addTerrain(xp, yp, zp, 0, 0, 0, tex, pack(r, g, b, 1), this.models.assets.atlas.alpha[tex] === 2, 0.2, 0.6);
  }
  private addTerrain(x: number, y: number, z: number, xa: number, ya: number, za: number, tex: number, color: number, trans: boolean, power = 1, scale = 1) {
    if (this.particles.length > 16384) return;
    const R = Math.random;
    // Particle(level, x, y, z, xa, ya, za)
    const life = Math.trunc(4.0 / (R() * 0.9 + 0.1));
    let vx = xa + (R() * 2 - 1) * 0.4, vy = ya + (R() * 2 - 1) * 0.4, vz = za + (R() * 2 - 1) * 0.4;
    const speed = (R() + R() + 1) * 0.15, dd = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx = (vx / dd) * speed * 0.4; vy = (vy / dd) * speed * 0.4 + 0.1; vz = (vz / dd) * speed * 0.4;
    // SingleQuadParticle size, halved by TerrainParticle
    const size = ((0.1 * (R() * 0.5 + 0.5) * 2.0) / 2) * scale;
    // Particle.setPower
    if (power !== 1) { vx *= power; vy = (vy - 0.1) * power + 0.1; vz *= power; }
    this.particles.push({ x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, age: 0, life, size, tex, uo: R() * 3, vo: R() * 3, color, onGround: false, stopped: false, trans });
  }
  /** the movement a 0.2 block wide particle box can make (Entity.collideBoundingBox against block shapes) */
  private collide(p: Particle, mx: number, my: number, mz: number): [number, number, number] {
    const info = this.info, lvl = this.level, E = 1.0e-7, w = 0.1, box = [p.x - w, p.y, p.z - w, p.x + w, p.y + 0.2, p.z + w], boxes: number[] = [];
    const x0 = Math.floor(Math.min(box[0], box[0] + mx) - E), x1 = Math.floor(Math.max(box[3], box[3] + mx) + E);
    const y0 = Math.floor(Math.min(box[1], box[1] + my) - E) - 1, y1 = Math.floor(Math.max(box[4], box[4] + my) + E);
    const z0 = Math.floor(Math.min(box[2], box[2] + mz) - E), z1 = Math.floor(Math.max(box[5], box[5] + mz) + E);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const sh = info.collision[lvl.getState(x, y, z)]; if (sh === 0) continue;
      const a = info.shapes[sh];
      for (let i = 0; i < a.length; i += 6) boxes.push(x + a[i], y + a[i + 1], z + a[i + 2], x + a[i + 3], y + a[i + 4], z + a[i + 5]);
    }
    const res: [number, number, number] = [0, 0, 0], mv = [mx, my, mz];
    if (!boxes.length) return [mx, my, mz];
    for (const ax of Math.abs(mx) < Math.abs(mz) ? [1, 2, 0] : [1, 0, 2]) {
      let d = mv[ax]; if (Math.abs(d) < E) continue;
      const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
      for (let i = 0; i < boxes.length; i += 6) {
        if (!(box[3 + a1] - E > boxes[i + a1] && box[a1] + E < boxes[i + 3 + a1] && box[3 + a2] - E > boxes[i + a2] && box[a2] + E < boxes[i + 3 + a2])) continue;
        if (d > 0) { const nd = boxes[i + ax] - box[3 + ax]; if (nd >= -E) d = Math.min(d, nd); }
        else { const nd = boxes[i + 3 + ax] - box[ax]; if (nd <= E) d = Math.max(d, nd); }
      }
      if (Math.abs(d) < E) d = 0;
      res[ax] = d; box[ax] += d; box[ax + 3] += d;
    }
    return res;
  }
  /** Particle.tick for every particle (once per game tick) */
  tick() {
    const ps = this.particles; let n = 0;
    for (const p of ps) {
      p.ox = p.x; p.oy = p.y; p.oz = p.z;
      if (p.age++ >= p.life) continue;
      p.vy -= 0.04;
      if (!p.stopped) {
        const m = this.collide(p, p.vx, p.vy, p.vz);
        p.x += m[0]; p.y += m[1]; p.z += m[2];
        if (Math.abs(p.vy) >= 1.0e-5 && Math.abs(m[1]) < 1.0e-5) p.stopped = true;
        p.onGround = m[1] !== p.vy && p.vy < 0;
        if (m[0] !== p.vx) p.vx = 0;
        if (m[2] !== p.vz) p.vz = 0;
      }
      p.vx *= 0.98; p.vy *= 0.98; p.vz *= 0.98;
      if (p.onGround) { p.vx *= 0.7; p.vz *= 0.7; }
      ps[n++] = p;
    }
    ps.length = n;
  }
  get particleCount() { return this.particles.length; }

  /** emits one block model at a camera relative position (used for falling blocks) */
  block(state: number, x: number, y: number, z: number, light: number) {
    const lw = lightWord(light);
    for (const slot of this.models.slots(state)) {
      const baked = slot.alts[0]; if (!baked) continue;
      for (const q of baked.quads) {
        const out = q.layer === 2 ? this.trans : this.solid, sh = q.shade, c = pack(sh, sh, sh, 1), P = q.p, UV = q.uv;
        for (const k of [0, 1, 2, 0, 2, 3]) out.vert(x + P[k * 3], y + P[k * 3 + 1], z + P[k * 3 + 2], UV[k * 2], UV[k * 2 + 1], c, lw);
      }
    }
  }
  /** the cracks on a block that is being dug (camera relative position): its faces again with the destroy stage texture */
  crackBlock(state: number, x: number, y: number, z: number, stage: number) {
    const tex = this.models.tex('block/destroy_stage_' + Math.min(9, Math.max(0, stage))); if (tex < 0) return;
    const [u0, v0, u1, v1] = this.models.tileUV(tex), lw = 240, white = pack(1, 1, 1, 1), cl = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
    for (const slot of this.models.slots(state)) {
      const baked = slot.alts[0]; if (!baked) continue;
      for (const q of baked.quads) {
        const P = q.p, axis = q.dir >> 1; // 0 y, 1 z, 2 x
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const px = P[k * 3], py = P[k * 3 + 1], pz = P[k * 3 + 2];
          // the texture is laid over the face by position, like the game's decal texture generator
          const u = axis === 2 ? (q.dir === 5 ? 1 - pz : pz) : q.dir === 2 ? 1 - px : px, v = axis === 0 ? pz : 1 - py;
          this.crack.vert(x + px, y + py, z + pz, u0 + (u1 - u0) * cl(u), v0 + (v1 - v0) * cl(v), white, lw);
        }
      }
    }
  }
  /** fills the batches for this frame: falling blocks and particles, interpolated by the partial tick */
  build(view: Mat, camX: number, camY: number, camZ: number, partial: number, falling: { x: number; y: number; z: number; ox: number; oy: number; oz: number; state: number }[]) {
    this.solid.reset(); this.trans.reset(); this.crack.reset();
    for (const e of falling) {
      const x = e.ox + (e.x - e.ox) * partial, y = e.oy + (e.y - e.oy) * partial, z = e.oz + (e.z - e.oz) * partial;
      // FallingBlockRenderer: skipped while the entity still overlaps the same block in the world
      if (this.level.getState(Math.floor(x), Math.floor(y), Math.floor(z)) === e.state) continue;
      this.block(e.state, x - 0.5 - camX, y - camY, z - 0.5 - camZ, this.level.getLight(Math.floor(x), Math.floor(y + 0.5), Math.floor(z)));
    }
    if (!this.particles.length) return;
    // camera axes in world space (rows of the view rotation)
    const rx = view[0], ry = view[4], rz = view[8], ux = view[1], uy = view[5], uz = view[9];
    const atlas = this.models.assets.atlas;
    for (const p of this.particles) {
      const x = p.ox + (p.x - p.ox) * partial - camX, y = p.oy + (p.y - p.oy) * partial - camY, z = p.oz + (p.z - p.oz) * partial - camZ, s = p.size;
      const ax = atlas.x[p.tex], ay = atlas.y[p.tex], asz = atlas.size[p.tex];
      const u0 = (ax + ((p.uo + 1) / 4) * asz) / atlas.width, u1 = (ax + (p.uo / 4) * asz) / atlas.width, v0 = (ay + (p.vo / 4) * asz) / atlas.height, v1 = (ay + ((p.vo + 1) / 4) * asz) / atlas.height;
      const lw = lightWord(this.level.getLight(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))), out = p.trans ? this.trans : this.solid;
      // corners (-1,-1) (-1,1) (1,1) (1,-1) with uv (u1,v1) (u1,v0) (u0,v0) (u0,v1)
      const c = [[-1, -1, u1, v1], [-1, 1, u1, v0], [1, 1, u0, v0], [1, -1, u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { const q = c[k]; out.vert(x + (rx * q[0] + ux * q[1]) * s, y + (ry * q[0] + uy * q[1]) * s, z + (rz * q[0] + uz * q[1]) * s, q[2], q[3], p.color, lw); }
    }
  }
}
