// The End's bosses and props on screen: EnderDragonRenderer with EnderDragonModel.setupAnim (the neck and tail follow the
// flight history, the wings beat, the jaw works), its glowing eyes, the dissolve and the rays of light of a dying dragon
// and the beam from the crystal that heals it; EndCrystalRenderer with its three turning cubes and its beam; and
// DragonFireballRenderer, a flat picture that faces the camera.
import { LANDING, TAKEOFF, type EnderDragon, type Sample } from '../game/mobs/dragon';
import type { Crystal } from '../game/endfight';
import { LegacyRandom } from '../gen/random';
import { ModelSet, ModelPart, EntityBatches, NO_CULL, DECAL, RAYS, OV_NONE, OV_HURT, Sink, quatMul, quatAxis } from './geom';
import { Pose, diffuse } from './pose';
import { DynBatch, lightWord } from './dynamic';

const RAD = Math.PI / 180, f = Math.fround, HALF_SQRT_3 = f(Math.sqrt(3) / 2), SIN_45 = f(Math.sin(Math.PI / 4));
const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** EndCrystalRenderer.getY: how high the cubes float above the crystal's feet, less 1.4 */
export const crystalY = (t: number) => { let hh = f(f(Math.sin(t * 0.2)) / 2 + 0.5); hh = f(f(hh * hh + hh) * 0.4); return f(hh - 1.4); };
const QUAD = [0, 1, 2, 0, 2, 3];

export class DragonRenderer {
  private P = new Pose(); private s: Sink = { batch: null as unknown as DynBatch, r: 1, g: 1, b: 1, a: 1, light: 0 };
  constructor(private models: ModelSet) {}
  private put(b: DynBatch, x: number, y: number, z: number, u: number, v: number, col: number, lw: number) {
    const m = this.P.m;
    b.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], u, v, col, lw);
  }

  /** EnderDragonRenderer.submit; `egg` is the top of the exit podium (for the head's pitch while it lands or takes off) */
  drawDragon(d: EnderDragon, out: EntityBatches, cx: number, cy: number, cz: number, pt: number, light: number, egg: number[]) {
    const M = this.models; if (!M.has('ender_dragon#main')) return;
    const P = this.P, s = this.s, root = M.get('ender_dragon#main');
    const x = lerp(d.ox, d.x, pt), y = lerp(d.oy, d.y, pt), z = lerp(d.oz, d.z, pt);
    const dying = d.health <= 0, hpt = dying ? 0 : pt, hist = (k: number): Sample => d.history.at(k, hpt);
    const flap = lerp(d.oFlapTime, d.flapTime, pt), deathTime = d.dragonDeathTime > 0 ? d.dragonDeathTime + pt : 0;
    const landing = d.phase.id === LANDING || d.phase.id === TAKEOFF, sitting = d.phase.sitting;
    const eggDist = (egg[0] + 0.5 - d.x) ** 2 + (egg[1] + 0.5 - d.y) ** 2 + (egg[2] + 0.5 - d.z) ** 2;
    // EnderDragonRenderState.getHeadPartYOffset (the distance to the egg is a squared one)
    const partY = (part: number, b: Sample, p: Sample) => (landing ? part / Math.max(eggDist / 4, 1) : sitting ? part : part === 6 ? 0 : p.y - b.y);
    this.animate(root, flap * Math.PI * 2, hist, partY);
    P.reset(); P.translate(x - cx, y - cy, z - cz);
    P.push();
    P.rotate(1, -hist(7).yRot); P.rotate(0, (hist(5).y - hist(10).y) * 10);
    P.translate(0, 0, 1); P.scale(-1, -1, 1); P.translate(0, -1.501, 0);
    // the body; a dying dragon dissolves through the exploding texture
    s.r = s.g = s.b = 1; s.flat = false; s.light = lightWord(light);
    if (deathTime > 0) { s.batch = out.get('enderdragon/dragon|enderdragon/dragon_exploding', NO_CULL); s.a = Math.max(0, 1 - deathTime / 200); }
    else { s.batch = out.get('enderdragon/dragon', NO_CULL, d.hurtTime > 0 ? OV_HURT : OV_NONE); s.a = 1; }
    root.render(P, s);
    // RenderTypes.eyes: unshaded, at full brightness, blended over
    s.batch = out.get('enderdragon/dragon_eyes', DECAL); s.light = lightWord(255); s.flat = true; s.a = 1;
    root.render(P, s); s.flat = false;
    if (deathTime > 0) { P.push(); P.translate(0, -1, -2); this.rays(out, deathTime / 200); P.pop(); }
    P.pop();
    // the beam from the crystal it heals from, to just above its middle
    const c = d.nearestCrystal;
    if (c && !c.dead) this.beam(out, c.x - x, c.y + crystalY(c.time + pt) - y, c.z - z, d.tickCount + pt, light);
  }
  /** EnderDragonModel.setupAnim */
  private animate(root: ModelPart, ft: number, hist: (k: number) => Sample, partY: (part: number, b: Sample, p: Sample) => number) {
    root.resetAll();
    const head = root.child('head'), body = root.child('body'), neck: ModelPart[] = [], tail: ModelPart[] = [];
    for (let i = 0; i < 5; i++) neck.push(root.child('neck' + i));
    for (let i = 0; i < 12; i++) tail.push(root.child('tail' + i));
    head.child('jaw').xRot = (Math.sin(ft) + 1) * 0.2;
    let bounce = Math.sin(ft - 1) + 1; bounce = (bounce * bounce + bounce * 2) * 0.05;
    root.y = (bounce - 2) * 16; root.z = -48; root.xRot = bounce * 2 * RAD;
    let xx = neck[0].x, yy = neck[0].y, zz = neck[0].z;
    let start = hist(6);
    const rot2 = wrap(hist(5).yRot - hist(10).yRot), rot = wrap(hist(5).yRot + rot2 / 2);
    for (let i = 0; i < 5; i++) {
      const n = neck[i], p = hist(5 - i), nx = Math.cos(i * 0.45 + ft) * 0.15;
      n.yRot = wrap(p.yRot - start.yRot) * RAD * 1.5;
      n.xRot = nx + partY(i, start, p) * RAD * 1.5 * 5;
      n.zRot = -wrap(p.yRot - rot) * RAD * 1.5;
      n.x = xx; n.y = yy; n.z = zz;
      xx -= Math.sin(n.yRot) * Math.cos(n.xRot) * 10; yy += Math.sin(n.xRot) * 10; zz -= Math.cos(n.yRot) * Math.cos(n.xRot) * 10;
    }
    head.x = xx; head.y = yy; head.z = zz;
    const cur = hist(0);
    head.yRot = wrap(cur.yRot - start.yRot) * RAD;
    head.xRot = wrap(partY(6, start, cur)) * RAD * 1.5 * 5;
    head.zRot = -wrap(cur.yRot - rot) * RAD;
    body.zRot = -rot2 * 1.5 * RAD;
    const lw = body.child('left_wing'), lwt = lw.child('left_wing_tip'), rw = body.child('right_wing'), rwt = rw.child('right_wing_tip');
    lw.xRot = 0.125 - Math.cos(ft) * 0.2; lw.yRot = -0.25; lw.zRot = -(Math.sin(ft) + 0.125) * 0.8;
    lwt.zRot = (Math.sin(ft + 2) + 0.5) * 0.75;
    rw.xRot = lw.xRot; rw.yRot = -lw.yRot; rw.zRot = -lw.zRot; rwt.zRot = -lwt.zRot;
    for (const side of ['left', 'right']) {
      const fl = body.child(side + '_front_leg'), flt = fl.child(side + '_front_leg_tip'), ff = flt.child(side + '_front_foot');
      const rl = body.child(side + '_hind_leg'), rlt = rl.child(side + '_hind_leg_tip'), rf = rlt.child(side + '_hind_foot');
      rl.xRot = 1 + bounce * 0.1; rlt.xRot = 0.5 + bounce * 0.1; rf.xRot = 0.75 + bounce * 0.1;
      fl.xRot = 1.3 + bounce * 0.1; flt.xRot = -0.5 - bounce * 0.1; ff.xRot = 0.75 + bounce * 0.1;
    }
    let tx = 0; yy = tail[0].y; zz = tail[0].z; xx = tail[0].x;
    start = hist(11);
    for (let i = 0; i < 12; i++) {
      const p = hist(12 + i), t = tail[i];
      tx += Math.sin(i * 0.45 + ft) * 0.05;
      t.yRot = (wrap(p.yRot - start.yRot) * 1.5 + 180) * RAD;
      t.xRot = tx + (p.y - start.y) * RAD * 1.5 * 5;
      t.zRot = wrap(p.yRot - rot) * RAD * 1.5;
      t.x = xx; t.y = yy; t.z = zz;
      yy += Math.sin(t.xRot) * 10; zz -= Math.cos(t.yRot) * Math.cos(t.xRot) * 10; xx -= Math.sin(t.yRot) * Math.cos(t.xRot) * 10;
    }
  }
  /** EnderDragonRenderer.submitRays: up to sixty fans of light, each turned further than the one before (a fixed random sequence) */
  private rays(out: EntityBatches, t: number) {
    const P = this.P, b = out.get('_rays', RAYS), lw = lightWord(255), r = new LegacyRandom(432n);
    const over = Math.min(t > 0.8 ? (t - 0.8) / 0.2 : 0, 1), inner = ((Math.round((1 - over) * 255) << 24) | 0xffffff) >>> 0, outer = 0x00ff00ff;
    const count = Math.floor(((t + t * t) / 2) * 60), TAU = Math.PI * 2;
    for (let i = 0; i < count; i++) {
      P.rotateRad(0, r.nextFloat() * TAU); P.rotateRad(1, r.nextFloat() * TAU); P.rotateRad(2, r.nextFloat() * TAU);
      P.rotateRad(0, r.nextFloat() * TAU); P.rotateRad(1, r.nextFloat() * TAU); P.rotateRad(2, r.nextFloat() * TAU + t * (Math.PI / 2));
      const len = r.nextFloat() * 20 + 5 + over * 10, w = r.nextFloat() * 2 + 1 + over * 2;
      const L = [-HALF_SQRT_3 * w, len, -0.5 * w], R = [HALF_SQRT_3 * w, len, -0.5 * w], B = [0, len, w];
      for (const [p, q] of [[L, R], [R, B], [B, L]]) {
        this.put(b, 0, 0, 0, 0, 0, inner, lw); this.put(b, p[0], p[1], p[2], 0, 0, outer, lw); this.put(b, q[0], q[1], q[2], 0, 0, outer, lw);
      }
    }
  }
  /**
   * EnderDragonRenderer.submitCrystalBeams from the pose's origin (two blocks up) along an offset: an eight sided tube,
   * narrow and dark at the start, wide and bright at the end, its texture running along it
   */
  private beam(out: EntityBatches, dx: number, dy: number, dz: number, t: number, light: number) {
    const P = this.P, hl = Math.sqrt(dx * dx + dz * dz), len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    P.push(); P.translate(0, 2, 0); P.rotateRad(1, -Math.atan2(dz, dx) - Math.PI / 2); P.rotateRad(0, -Math.atan2(hl, dy) - Math.PI / 2);
    const v0 = -t * 0.01, v1 = len / 32 - t * 0.01, b = out.get('~end_crystal/end_crystal_beam', NO_CULL), lw = lightWord(light);
    const n = P.normal(0, -1, 0), l = Math.min(255, Math.round(diffuse(n[0], n[1], n[2]) * 255));
    const black = 0xff000000, white = (0xff000000 | (l << 16) | (l << 8) | l) >>> 0;
    let ls = 0, lc = 0.75, lu = 0;
    for (let i = 1; i <= 8; i++) {
      const sn = Math.sin((i * Math.PI * 2) / 8) * 0.75, cs = Math.cos((i * Math.PI * 2) / 8) * 0.75, u = i / 8;
      const q = [[ls * 0.2, lc * 0.2, 0, lu, v0, black], [ls, lc, len, lu, v1, white], [sn, cs, len, u, v1, white], [sn * 0.2, cs * 0.2, 0, u, v0, black]];
      for (const k of QUAD) this.put(b, q[k][0], q[k][1], q[k][2], q[k][3], q[k][4], q[k][5], lw);
      ls = sn; lc = cs; lu = u;
    }
    P.pop();
  }

  /** EndCrystalRenderer.submit with EndCrystalModel.setupAnim: the cubes bob and turn, each about its own tilted axis */
  drawCrystal(c: Crystal, out: EntityBatches, cx: number, cy: number, cz: number, pt: number, light: number) {
    const M = this.models; if (!M.has('end_crystal#main')) return;
    const P = this.P, s = this.s, age = c.time + pt, root = M.get('end_crystal#main');
    root.resetAll();
    const base = root.child('base'), outer = root.child('outer_glass'), inner = outer.child('inner_glass'), cube = inner.child('cube');
    base.visible = c.showBottom;
    const turn = age * 3, tilt = quatAxis(Math.PI / 3, SIN_45, 0, SIN_45), spin = quatAxis(turn * RAD, 0, 1, 0);
    outer.y += (crystalY(age) * 16) / 2;
    outer.quat = quatMul(spin, tilt); inner.quat = quatMul(tilt, spin); cube.quat = quatMul(tilt, spin);
    P.reset(); P.translate(c.x - cx, c.y - cy, c.z - cz);
    P.push(); P.scale(2, 2, 2); P.translate(0, -0.5, 0);
    s.batch = out.get('end_crystal/end_crystal', NO_CULL); s.light = lightWord(light); s.r = s.g = s.b = 1; s.a = 1; s.flat = false;
    root.render(P, s);
    P.pop();
    // a crystal of the respawn sends its beam to its target: from the target back to the crystal
    if (c.beam) {
      const bx = c.beam[0] + 0.5 - c.x, by = c.beam[1] + 0.5 - c.y, bz = c.beam[2] + 0.5 - c.z;
      P.translate(bx, by, bz); this.beam(out, -bx, -by + crystalY(age), -bz, age, light);
    }
  }

  /**
   * TheEndGatewayRenderer with BeaconRenderer.submitBeaconBeam: while a gateway is new (magenta, as high as the world) or
   * cooling down after a trip (purple, fifty blocks), a beam grows and shrinks through it, an inner one that turns and a
   * faint wider glow. (x, y, z): the block's corner relative to the camera
   */
  /** TheEndGatewayRenderer: magenta while it opens (as high as the world), purple for the two seconds after a trip */
  drawGatewayBeam(out: EntityBatches, x: number, y: number, z: number, age: number, cooldown: number, pt: number, gameTime: number, maxY: number) {
    const spawning = age < 200;
    let s = spawning ? Math.min(Math.max((age + pt) / 200, 0), 1) : 1 - Math.min(Math.max((cooldown - pt) / 40, 0), 1);
    s = Math.fround(Math.sin(s * Math.PI));
    const h = Math.floor(s * (spawning ? maxY : 50)); if (h <= 0) return;
    const t = (((gameTime % 40) + 40) % 40) + pt;
    this.lightBeam(out, '~end_portal/end_gateway_beam', x, y, z, s, t, -h, h * 2, spawning ? 0xc74ebd : 0x8932b8, 0.15, 0.175);
  }
  /** BeaconRenderer.submit: a section of beam per colour from the block up, the last one to the top of the sky */
  drawBeaconBeam(out: EntityBatches, x: number, y: number, z: number, sections: number[], pt: number, gameTime: number, camDist: number) {
    const t = (((gameTime % 40) + 40) % 40) + pt, sc = Math.max(1, camDist / 96);
    let start = 0;
    for (let i = 0; i < sections.length; i += 2) {
      const last = i === sections.length - 2, h = last ? 2048 : sections[i + 1];
      this.lightBeam(out, '~beacon/beacon_beam', x, y, z, 1, t, start, h, sections[i], 0.2 * sc, 0.25 * sc);
      start += sections[i + 1];
    }
  }
  /** BeaconRenderer.submitBeaconBeam: a turning square core and a still, faint glow around it, the texture scrolling up */
  private lightBeam(out: EntityBatches, tex: string, x: number, y: number, z: number, scale: number, t: number, start: number, height: number, color: number, r1: number, r2: number) {
    const end = start + height, P = this.P, lw = lightWord(255), abgr = (a: number) => ((a << 24) | ((color & 255) << 16) | (color & 0xff00) | ((color >> 16) & 255)) >>> 0;
    const scroll = height < 0 ? t : -t, off = Math.fround(Math.fround(scroll * 0.2) - Math.floor(scroll * 0.1)), voff = off - Math.floor(off);
    const lo = Math.min(start, end), hi = Math.max(start, end);
    P.reset(); P.translate(x + 0.5, y, z + 0.5);
    // the four sides of a beam, each only from the side it faces (the pipelines cull)
    const part = (b: DynBatch, col: number, c: number[], v1: number, v2: number) => {
      const [wnx, wnz, enx, enz, wsx, wsz, esx, esz] = c;
      for (const [ax, az, bx, bz] of [[wnx, wnz, enx, enz], [esx, esz, wsx, wsz], [enx, enz, esx, esz], [wsx, wsz, wnx, wnz]]) {
        const m = P.m, X = (px: number, pz: number) => m[0] * px + m[8] * pz + m[12], Z = (px: number, pz: number) => m[2] * px + m[10] * pz + m[14];
        // facing the camera: the side's outward normal against the way to its middle
        const mx = (X(ax, az) + X(bx, bz)) / 2, mz = (Z(ax, az) + Z(bx, bz)) / 2, nx = Z(bx, bz) - Z(ax, az), nz = -(X(bx, bz) - X(ax, az));
        if (nx * mx + nz * mz > 0) continue;
        // in pieces of eight blocks: the fog is worked out at the corners (the game's beam shader does it for every pixel)
        for (let y0 = lo; y0 < hi; y0 += 8) {
          const y1 = Math.min(y0 + 8, hi), w0 = v2 + ((v1 - v2) * (y0 - start)) / (end - start), w1 = v2 + ((v1 - v2) * (y1 - start)) / (end - start);
          const q = [[ax, y1, az, 1, w1], [ax, y0, az, 1, w0], [bx, y0, bz, 0, w0], [bx, y1, bz, 0, w1]];
          for (const k of QUAD) this.put(b, q[k][0], q[k][1], q[k][2], q[k][3], q[k][4], col, lw);
        }
      }
    };
    const v2 = -1 + voff;
    P.push(); P.rotate(1, t * 2.25 - 45);
    part(out.get(tex, NO_CULL), abgr(255), [0, r1, r1, 0, -r1, 0, 0, -r1], height * scale * (0.5 / r1) + v2, v2);
    P.pop();
    part(out.get(tex, DECAL), abgr(32), [-r2, -r2, r2, -r2, -r2, r2, r2, r2], height * scale + v2, v2);
  }

  /** DragonFireballRenderer: a quad of two blocks turned to the camera, at full block light */
  drawFireball(out: EntityBatches, x: number, y: number, z: number, yaw: number, pitch: number, light: number) {
    const P = this.P, b = out.get('enderdragon/dragon_fireball', NO_CULL), lw = lightWord(light < 0 ? 0xff : (light & 0xf0) | 15);
    P.reset(); P.translate(x, y, z); P.scale(2, 2, 2); P.rotate(1, 180 - yaw); P.rotate(0, -pitch);
    const n = P.normal(0, 1, 0), l = Math.min(255, Math.round(diffuse(n[0], n[1], n[2]) * 255)), col = (0xff000000 | (l << 16) | (l << 8) | l) >>> 0;
    const q = [[-0.5, -0.25, 0, 0, 1], [0.5, -0.25, 0, 1, 1], [0.5, 0.75, 0, 1, 0], [-0.5, 0.75, 0, 0, 0]];
    for (const k of QUAD) this.put(b, q[k][0], q[k][1], q[k][2], q[k][3], q[k][4], col, lw);
  }
}
