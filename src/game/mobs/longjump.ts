// The leaps of goats and frogs (LongJumpToRandomPos, LongJumpToPreferredBlock, LongJumpMidJump, LongJumpUtil): a spot
// nearby that cannot simply be walked to is picked at random (the further the likelier), the mob looks at it for two
// seconds and then leaps along an arc it has checked for room, without friction until it lands.
import type { BrainMob } from './piglin';
import { trackBlock } from './piglin';
import { pathTypeAt } from './path';
import { F } from '../../shared/stateinfo';

const f = Math.fround;
/** LongJumpToRandomPos.ALLOWED_ANGLES */
const ANGLES = [65, 70, 75, 80];
export interface LongJumpOptions {
  /** how far out and up or down it looks for a spot */
  width: number; height: number;
  /** the jump strength times this is the fastest it may leap */
  maxVel: number;
  /** the time between leaps (the shorter half of it after a leap that came to nothing) */
  cooldown: [number, number];
  sound(): string;
  /** the width and height of its box while it leaps (Pose.LONG_JUMPING) */
  dims(): [number, number];
  /** whether it may land on a block (by default something solid under it, nothing in the way) */
  acceptable?(x: number, y: number, z: number): boolean;
  /** LongJumpToPreferredBlock: blocks it likes to land on, and the chance it looks for them first */
  prefer?: { tag: string; chance: number };
}
const uniform = (m: BrainMob, r: [number, number]) => r[0] + m.rnd.int(r[1] - r[0] + 1);

/** LongJumpToRandomPos (200 ticks at most); the leap goes in data.jumpCd, the cooldown counted down by the mob */
export class LongJumpToRandomPos {
  running = false;
  private end = 0; private tries = 0; private at = [0, 0, 0]; private cands: number[][] = []; private jump: number[] | null = null; private start = 0;
  private notPreferred: number[][] = []; private wantPreferred = false;
  constructor(private m: BrainMob, private o: LongJumpOptions) {}
  /** LongJumpToRandomPos.defaultAcceptableLandingSpot */
  static defaultAcceptable(m: BrainMob, x: number, y: number, z: number): boolean {
    const w = m.world;
    return (w.info.flags[w.getState(x, y - 1, z)] & F.SOLID_RENDER) !== 0 && m.malus(pathTypeAt(w, w.types, x, y, z)) === 0;
  }
  private cooldown() { this.m.data.jumpCd = Math.trunc(uniform(this.m, this.o.cooldown) / 2); }
  /** the behaviour's turn: `may` says whether its activity runs and the memories let it start */
  tick(now: number, may: boolean) {
    const m = this.m, M = m.mem, w = m.world, o = this.o;
    if (!this.running) {
      if (!may) return;
      // checkExtraStartConditions: on firm ground, out of water and lava, not on honey (else a shorter wait)
      if (!m.onGround || m.inWater || m.inLava || w.blocks.name(w.getState(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z))) === 'honey_block') { this.cooldown(); return; }
      this.running = true; this.end = now + 200; this.jump = null; this.tries = 20; this.at = [m.x, m.y, m.z];
      // every block within reach, the further the likelier
      const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
      this.cands = [];
      for (let x = bx - o.width; x <= bx + o.width; x++) for (let y = by - o.height; y <= by + o.height; y++) for (let z = bz - o.width; z <= bz + o.width; z++) {
        if (x === bx && y === by && z === bz) continue;
        this.cands.push([x, y, z, (x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2]);
      }
      // LongJumpToPreferredBlock.start: half the time it looks for the blocks it likes first
      this.notPreferred = []; this.wantPreferred = !!o.prefer && m.rnd.float() < o.prefer.chance;
    }
    // canStillUse: still where it stood, tries left, out of water, a jump chosen or still to choose
    const still = this.at[0] === m.x && this.at[1] === m.y && this.at[2] === m.z;
    if (now > this.end || !(still && this.tries > 0 && !m.inWater && (this.jump || this.cands.length))) {
      this.running = false;
      if (!M.has('long_jump_mid_jump')) { this.cooldown(); M.erase('look_target'); }
      return;
    }
    if (this.jump) {
      // two seconds after choosing, the leap: along the body, without friction until it lands
      if (now - this.start >= 40) {
        m.yRot = m.yBodyRot; m.discardFriction = true;
        const v = this.jump, len = Math.hypot(v[0], v[1], v[2]), jb = m.effects.amp('jump_boost'), k = (len + (jb >= 0 ? f(0.1 * (jb + 1)) : 0)) / len;
        m.vx = v[0] * k; m.vy = v[1] * k; m.vz = v[2] * k;
        M.set('long_jump_mid_jump', true);
        m.playSound(o.sound(), 1, 1);
      }
      return;
    }
    this.tries--;
    // pickCandidate: until one it can land on, leap to, and not simply walk to
    while (this.cands.length) {
      const c = this.candidate(); if (!c) continue;
      const [x, y, z] = c;
      if (x === Math.floor(m.x) && z === Math.floor(m.z)) continue;
      if (!(o.acceptable ? o.acceptable(x, y, z) : LongJumpToRandomPos.defaultAcceptable(m, x, y, z))) continue;
      const v = this.optimalJump(x + 0.5, y + 0.5, z + 0.5);
      if (!v) continue;
      m.setLook(trackBlock(x, y, z));
      const path = m.nav.createPath(x, y, z, 0, 8);
      if (!path || !path.reached) { this.jump = v; this.start = now; return; }
    }
  }
  /** getJumpCandidate: one at random by its weight (LongJumpToPreferredBlock: the liked ones first, the others kept for later) */
  private candidate(): number[] | null {
    const pick = (): number[] | null => {
      let total = 0; for (const c of this.cands) total += c[3];
      if (total <= 0) return this.cands.shift() ?? null;
      let sel = this.m.rnd.int(total), i = 0;
      for (; i < this.cands.length; i++) { sel -= this.cands[i][3]; if (sel < 0) break; }
      return this.cands.splice(Math.min(i, this.cands.length - 1), 1)[0];
    };
    if (!this.wantPreferred) return pick();
    const w = this.m.world, tag = this.o.prefer!.tag;
    while (this.cands.length) {
      const c = pick(); if (!c) continue;
      if (w.blockTag(w.getState(c[0], c[1] - 1, c[2]), tag)) return c;
      this.notPreferred.push(c);
    }
    return this.notPreferred.shift() ?? null;
  }
  /** calculateOptimalJumpVector: the first of the allowed angles, in a random order, that gets it there */
  private optimalJump(tx: number, ty: number, tz: number): number[] | null {
    const angles = [...ANGLES], m = this.m;
    for (let i = angles.length - 1; i > 0; i--) { const j = m.rnd.int(i + 1); [angles[i], angles[j]] = [angles[j], angles[i]]; }
    const max = f(0.42 * f(this.o.maxVel));
    for (const a of angles) { const v = this.jumpVector(tx, ty, tz, max, a); if (v) return v; }
    return null;
  }
  /** LongJumpUtil.calculateJumpVectorForAngle: the speed to reach the target at an angle, if not too fast and nothing is in the way */
  private jumpVector(tx: number, ty: number, tz: number, maxV: number, angle: number): number[] | null {
    const m = this.m;
    let px = tx - m.x, pz = tz - m.z;
    const pl = Math.hypot(px, pz); if (pl >= 1.0e-4) { px = (px / pl) * 0.5; pz = (pz / pl) * 0.5; } else { px = 0; pz = 0; }
    const dx = tx - px - m.x, dy = ty - m.y, dz = tz - pz - m.z;
    const ang = f(f(angle * f(Math.PI)) / 180), xz = Math.atan2(dz, dx), r2 = dx * dx + dz * dz, r = Math.sqrt(r2), g = 0.08;
    const sin2 = Math.sin(f(2 * ang)), cos2 = Math.cos(ang) ** 2, sin = Math.sin(ang), cos = Math.cos(ang), sxz = Math.sin(xz), cxz = Math.cos(xz);
    const v0sqr = (r2 * g) / (r * sin2 - 2 * dy * cos2);
    if (v0sqr < 0) return null;
    const v0 = Math.sqrt(v0sqr); if (v0 > maxV) return null;
    const v0r = v0 * cos, v0y = v0 * sin;
    // the arc in samples, the box of the leap moving from each to the next without touching anything
    const samples = Math.ceil(r / v0r) * 2, [bw, bh] = this.o.dims(), hw = bw / 2;
    let ri = 0, prev: number[] | null = null;
    for (let i = 0; i < samples - 1; i++) {
      ri += r / samples;
      const yi = (sin / cos) * ri - (ri * ri * g) / (2 * v0sqr * cos * cos);
      const p = [m.x + ri * cxz, m.y + yi, m.z + ri * sxz];
      if (prev && !this.clearTransition(prev, p, hw, bh)) return null;
      prev = p;
    }
    const k = f(0.95);
    return [v0r * cxz * k, v0y * k, v0r * sxz * k];
  }
  /** LongJumpUtil.isClearTransition: the box swept in steps of nine tenths of its smaller side */
  private clearTransition(a: number[], b: number[], hw: number, h: number): boolean {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(d[0], d[1], d[2]), min = Math.min(hw * 2, h);
    const checks = Math.ceil(len / min), n = len < 1.0e-4 ? [0, 0, 0] : d.map((v) => v / len);
    let p = a;
    for (let i = 0; i < checks; i++) {
      p = i === checks - 1 ? b : [p[0] + n[0] * min * f(0.9), p[1] + n[1] * min * f(0.9), p[2] + n[2] * min * f(0.9)];
      if (!this.m.noCollisionAt([p[0] - hw, p[1], p[2] - hw, p[0] + hw, p[1] + h, p[2] + hw])) return false;
    }
    return true;
  }
}

/** LongJumpMidJump (100 ticks at most): in the leaping pose until it lands, which cuts the run short with a thud */
export class LongJumpMidJump {
  running = false; private end = 0;
  constructor(private m: BrainMob, private cooldown: [number, number], private landing: string, private pose: (on: boolean) => void) {}
  tick(now: number, may: boolean) {
    const m = this.m;
    if (!this.running) { if (!may) return; this.running = true; this.end = now + 100; m.discardFriction = true; this.pose(true); }
    if (now <= this.end && !m.onGround) return;
    this.running = false;
    if (m.onGround) { m.vx *= f(0.1); m.vz *= f(0.1); m.playSound(this.landing, 2, 1); }
    m.discardFriction = false; this.pose(false);
    m.mem.erase('long_jump_mid_jump');
    m.data.jumpCd = uniform(m, this.cooldown);
  }
}
