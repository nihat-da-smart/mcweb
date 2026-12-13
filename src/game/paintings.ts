// Paintings (Painting, HangingEntity, HangingEntityItem): a painting goes up on the side of a block, the largest of the
// placeable pictures that fits there (or the one the item names), over solid blocks only. It drops when hit, when a block
// behind it goes (looked at every five seconds) or in a blast.
import type { Game, Hit } from '../engine/game';
import { F } from '../shared/stateinfo';
import { collectBoxes, intersectsAny } from './mobs/physics';
import { Pose, diffuse } from '../engine/pose';
import { lightWord } from '../engine/dynamic';
import { CULL } from '../engine/geom';

/** Direction: down, up, north, south, west, east */
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
/** Direction.get2DDataValue (south 0, west 1, north 2, east 3) and getCounterClockWise */
const D2 = [-1, -1, 2, 0, 1, 3], CCW = [-1, -1, 4, 5, 3, 2];
/** a quad's corner order into two triangles */
const QUAD = [0, 1, 2, 0, 2, 3];

export interface Painting {
  id: number;
  /** the block it hangs in, the way it faces, and its picture */
  x: number; y: number; z: number; dir: number; variant: string;
  check: number; removed: boolean;
}
type Variant = { asset: string; w: number; h: number };

export class Paintings {
  list: Painting[] = []; nextId = 1; private pose = new Pose();
  constructor(private g: Game) {}
  clear() { this.list = []; }
  private v(p: Painting): Variant { return this.g.survival.gameData.paintings?.[p.variant] ?? { asset: 'kebab', w: 1, h: 1 }; }
  /** Painting.calculateBoundingBox: against the wall, shifted half a block for an even size */
  box(p: Painting): number[] {
    const v = this.v(p), d = p.dir, left = CCW[d];
    const ho = v.w % 2 === 0 ? 0.5 : 0, vo = v.h % 2 === 0 ? 0.5 : 0;
    const cx = p.x + 0.5 - DX[d] * 0.46875 + DX[left] * ho, cy = p.y + 0.5 + vo, cz = p.z + 0.5 - DZ[d] * 0.46875 + DZ[left] * ho;
    const sx = DX[d] ? 0.0625 : v.w, sy = v.h, sz = DZ[d] ? 0.0625 : v.w;
    return [cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2];
  }
  private meets(a: number[], b: number[]): boolean { return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2]; }
  /** HangingEntity.survives: room for it, solid blocks (or diodes) behind all of it, and no other hanging thing in the way */
  survives(p: Painting): boolean {
    const g = this.g, w = g.world, b = this.box(p), out: number[] = [], hook = g.info.entityBoxes;
    g.info.entityBoxes = null;
    try { collectBoxes(w, g.blocks, g.info, b, out); } finally { g.info.entityBoxes = hook; }
    if (intersectsAny(b, out)) return false;
    // calculateSupportBox: the box half a block back into the wall
    const s = [b[0] - DX[p.dir] * 0.5 + 1e-7, b[1] + 1e-7, b[2] - DZ[p.dir] * 0.5 + 1e-7, b[3] - DX[p.dir] * 0.5 - 1e-7, b[4] - 1e-7, b[5] - DZ[p.dir] * 0.5 - 1e-7];
    for (let x = Math.floor(s[0]); x <= Math.floor(s[3]); x++) for (let y = Math.floor(s[1]); y <= Math.floor(s[4]); y++) for (let z = Math.floor(s[2]); z <= Math.floor(s[5]); z++) {
      const st = w.getState(x, y, z);
      if (!(g.info.flags[st] & F.SOLID) && !g.info.isA(g.blocks.name(st), 'DiodeBlock')) return false;
    }
    // canCoexist(false): no other painting in the way, nor an item frame facing the same way
    if (this.list.some((o) => o !== p && !o.removed && this.meets(this.box(o), b))) return false;
    return !g.itemFrames.list.some((f) => !f.removed && f.dir === p.dir && this.meets(g.itemFrames.box(f), b));
  }
  /** HangingEntityItem.useOn (Painting.create): on the side of a block, the variant of the item or the largest placeable one that fits */
  place(h: Hit, item: { variant?: string }): number {
    const g = this.g, x = h.x + DX[h.face], y = h.y + DY[h.face], z = h.z + DZ[h.face];
    if (h.face < 2 || !g.survival.mayBuild) return 0;
    const p: Painting = { id: this.nextId++, x, y, z, dir: h.face, variant: '', check: 0, removed: false };
    const all = g.survival.gameData.paintings ?? {};
    if (item.variant && all[item.variant]) p.variant = item.variant;
    else {
      const fits = (g.survival.gameData.paintingTags?.placeable ?? []).filter((v) => { p.variant = v; return !!all[v] && this.survives(p); });
      if (!fits.length) return 1;
      const most = Math.max(...fits.map((v) => all[v].w * all[v].h)), best = fits.filter((v) => all[v].w * all[v].h === most);
      p.variant = best[Math.floor(Math.random() * best.length)];
    }
    if (!this.survives(p)) return 1;
    g.sounds.play('entity.painting.place', 1, 1, this.center(p));
    this.list.push(p);
    g.survival.consumeHeld();
    { const c = this.center(p); g.vibes.post('entity_place', c[0], c[1], c[2], g.mobs.player); }
    return 1;
  }
  center(p: Painting): [number, number, number] { const b = this.box(p); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; }
  /**
   * BlockAttachedEntity.hurtServer (GameEvent.ENTITY_DIE from whoever broke it; not for one that lost its wall, `died`
   * false), then Painting.dropItem: the sound, and the painting (none for a creative player); without the game rule
   * entity_drops neither
   */
  kill(p: Painting, by: 'player' | null, died = true) {
    if (p.removed) return;
    p.removed = true;
    const g = this.g, c = this.center(p);
    // (26.4: GameEvent.ENTITY_DIE from the painting itself; whoever broke it is behind it, getLastDamagingEntity)
    if (died) g.vibes.post('entity_die', c[0], c[1], c[2], { thing: 'attached', owner: by === 'player' ? g.mobs.player : null });
    if (!g.rules.entityDrops) return;
    g.sounds.play('entity.painting.break', 1, 1, c);
    if (by === 'player' && g.survival.creative) return;
    g.survival.entities.spawn(c[0] + DX[p.dir] * 0.15, c[1], c[2] + DZ[p.dir] * 0.15, { id: 'painting', count: 1 });
  }
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => unknown, by: 'player' | null) {
    for (const p of this.list) { if (p.removed) continue; const c = this.center(p); if (hit(c[0], c[1], c[2], c[1], this.box(p))) this.kill(p, by); }
  }
  tick() {
    const w = this.g.world;
    for (const p of this.list) {
      if (p.removed || !w.isLoaded(p.x, p.z)) continue;
      if (p.check++ >= 100) { p.check = 0; if (!this.survives(p)) this.kill(p, null, false); }
    }
    if (this.list.some((p) => p.removed)) this.list = this.list.filter((p) => !p.removed);
  }
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { painting: Painting; dist: number } | null {
    let best: Painting | null = null, bd = reach;
    for (const p of this.list) {
      if (p.removed) continue;
      const b = this.box(p); let t0 = 0, t1 = bd, hit = true; const o = [ox, oy, oz], d = [dx, dy, dz];
      for (let a = 0; a < 3 && hit; a++) {
        if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) hit = false; continue; }
        let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) hit = false;
      }
      if (hit && t0 < bd) { bd = t0; best = p; }
    }
    return best ? { painting: best, dist: bd } : null;
  }
  /**
   * PaintingRenderer: a sixteenth thick, the picture on the front cut into one square per block (each with the light of its
   * block), the back and the edges from the back texture
   */
  draw(cx: number, cy: number, cz: number) {
    const g = this.g, P = this.pose;
    for (const p of this.list) {
      // (the chunk it hangs in is not there to see)
      if (p.removed || !g.world.isLoaded(p.x, p.z)) continue;
      const [ex, ey, ez] = this.center(p);
      const v = this.v(p), w = v.w, h = v.h, ox = -w / 2, oy = -h / 2, E = 0.03125;
      // (Entity.shouldRenderAtSqrDistance: as far as its box's size says, a sixteenth of a block deep)
      if (!g.entityShown('painting', ex, ey, ez, (w + h + 0.0625) / 3, { x: cx, y: cy, z: cz })) continue;
      P.reset(); P.translate(ex - cx, ey - cy, ez - cz); P.rotate(1, 180 - D2[p.dir] * 90);
      const front = g.special.batches.get('_painting/' + v.asset, CULL), back = g.special.batches.get('_painting/back', CULL), m = P.m;
      const shade = (nx: number, ny: number, nz: number) => { const n = P.normal(nx, ny, nz), l = Math.min(255, Math.round(diffuse(n[0], n[1], n[2]) * 255)); return (0xff000000 | (l << 16) | (l << 8) | l) >>> 0; };
      const cF = shade(0, 0, -1), cB = shade(0, 0, 1), cU = shade(0, 1, 0), cD = shade(0, -1, 0), cL = shade(-1, 0, 0), cR = shade(1, 0, 0);
      const quad = (b: typeof front, q: number[][], col: number, lw: number) => { for (const k of QUAD) { const [x, y, z, u, vv] = q[k]; b.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], u, vv, col, lw); } };
      for (let sx = 0; sx < w; sx++) for (let sy = 0; sy < h; sy++) {
        const x0 = ox + sx + 1, x1 = ox + sx, y0 = oy + sy + 1, y1 = oy + sy;
        // the light of the block behind this square (extractRenderState)
        const sox = sx + ox + 0.5, soy = sy + oy + 0.5;
        let bx = p.x, bz = p.z; const by = Math.floor(ey + soy);
        if (p.dir === 2) bx = Math.floor(ex + sox); else if (p.dir === 4) bz = Math.floor(ez - sox); else if (p.dir === 3) bx = Math.floor(ex - sox); else bz = Math.floor(ez + sox);
        const l = g.world.getLight(bx, by, bz), lw = lightWord(l < 0 ? 0xf0 : l);
        const fu0 = (w - sx) / w, fu1 = (w - sx - 1) / w, fv0 = (h - sy) / h, fv1 = (h - sy - 1) / h;
        quad(front, [[x0, y1, -E, fu1, fv0], [x1, y1, -E, fu0, fv0], [x1, y0, -E, fu0, fv1], [x0, y0, -E, fu1, fv1]], cF, lw);
        quad(back, [[x0, y0, E, 1, 0], [x1, y0, E, 0, 0], [x1, y1, E, 0, 1], [x0, y1, E, 1, 1]], cB, lw);
        if (sy === h - 1) quad(back, [[x0, y0, -E, 0, 0], [x1, y0, -E, 1, 0], [x1, y0, E, 1, 0.0625], [x0, y0, E, 0, 0.0625]], cU, lw);
        if (sy === 0) quad(back, [[x0, y1, E, 0, 0], [x1, y1, E, 1, 0], [x1, y1, -E, 1, 0.0625], [x0, y1, -E, 0, 0.0625]], cD, lw);
        if (sx === w - 1) quad(back, [[x0, y0, E, 0.0625, 0], [x0, y1, E, 0.0625, 1], [x0, y1, -E, 0, 1], [x0, y0, -E, 0, 0]], cL, lw);
        if (sx === 0) quad(back, [[x1, y0, -E, 0.0625, 0], [x1, y1, -E, 0.0625, 1], [x1, y1, E, 0, 1], [x1, y0, E, 0, 0]], cR, lw);
      }
    }
  }
  save(): unknown { return this.list.filter((p) => !p.removed).map((p) => ({ p: [p.x, p.y, p.z], d: p.dir, v: p.variant })); }
  load(o: unknown) {
    this.list = [];
    if (!Array.isArray(o)) return;
    for (const s of o as any[]) if (Array.isArray(s?.p) && typeof s.v === 'string') this.list.push({ id: this.nextId++, x: s.p[0], y: s.p[1], z: s.p[2], dir: s.d ?? 3, variant: s.v, check: 0, removed: false });
  }
}
