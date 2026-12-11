// Leads (Leashable, LeadItem, LeashFenceKnotEntity): a mob or a boat on a lead follows whoever holds it (the player, a mob, a
// boat or a knot on a fence), is pulled back by a springy rope beyond six blocks and breaks free beyond twelve.
import type { Mob } from './entity';

/** LeashFenceKnotEntity: the knot on a fence post that leads are tied to */
export class Knot {
  removed = false; check = 0;
  constructor(readonly x: number, readonly y: number, readonly z: number) {}
  /** its position (the middle of the fence, 0.375 up) and its box (0.375 wide, 0.5 high) */
  get px(): number { return this.x + 0.5; } get py(): number { return this.y + 0.375; } get pz(): number { return this.z + 0.5; }
  box(): number[] { return [this.px - 0.1875, this.py, this.pz - 0.1875, this.px + 0.1875, this.py + 0.5, this.pz + 0.1875]; }
}
/** what holds a lead (a boat too: AbstractBoat is Leashable, and any Leashable may hold leads) */
export type Holder = Mob | 'player' | Knot | LeashBoat;
/** a boat as the leash code sees it (boats.ts keeps the rest) */
export interface LeashBoat { readonly isBoat: true; x: number; y: number; z: number; vx: number; vy: number; vz: number; yRot: number; dead: boolean }
/** what the leash code needs to know of a holder: where it stands, its size and turn and how it moves; quad: a happy ghast */
export interface HolderInfo { x: number; y: number; z: number; w: number; h: number; vx: number; vy: number; vz: number; yRot: number; gone: boolean; quad?: boolean }
/** something on a lead as the spring sees it: where it is, its turn, its size and its motion */
export interface LeashBody { x: number; y: number; z: number; yRot: number; width: number; height: number; vx: number; vy: number; vz: number }
/** Leashable.SHARED_QUAD_ATTACHMENT_POINTS: the four corners a happy ghast tows by */
const QUAD = [[-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]];
/**
 * Leashable.supportQuadLeash with getQuadLeashOffsets (front, front-back, left-right, height as shares of the box): what a happy
 * ghast tows by four ropes, and where the ropes are tied
 */
export const QUAD_LEASH: Record<string, number[]> = {
  boat: [0, 0.64, 0.382, 0.88], horse: [0.04, 0.52, 0.23, 0.87], skeleton_horse: [0.04, 0.52, 0.23, 0.87], zombie_horse: [0.04, 0.41, 0.18, 0.73],
  donkey: [0.04, 0.41, 0.18, 0.73], mule: [0.04, 0.41, 0.18, 0.73], llama: [0.04, 0.41, 0.18, 0.73], trader_llama: [0.04, 0.41, 0.18, 0.73],
  camel: [0.02, 0.48, 0.25, 0.82], camel_husk: [0.02, 0.48, 0.25, 0.82], sniffer: [-0.01, 0.63, 0.38, 1.15],
};
/** HappyGhast.getQuadLeashHolderOffsets */
export const GHAST_HOLDER = [-0.03125, 0.4375, 0.46875, 0.03125];
/** Leashable.createQuadLeashOffsets for a box (x, y, z each, not yet turned) */
export function quadOffsets(p: number[], width: number, height: number): number[][] {
  const fo = p[0] * width, fb = p[1] * width, lr = p[2] * width, hh = p[3] * height;
  return [[-lr, hh, fb + fo], [-lr, hh, -fb + fo], [lr, hh, -fb + fo], [lr, hh, fb + fo]];
}

/**
 * Leashable.checkElasticInteractions (computeElasticInteraction, computeDampenedSpringInteraction): past the slack the lead
 * pulls the attachment point towards the holder's (all four corners of both when a happy ghast tows, a quarter each),
 * turns the body by the torque and takes on a little of the holder's motion. False when the lead is slack.
 */
export function elasticPull(m: LeashBody, h: HolderInfo, mom: { v: number }, slack = 6, quad = false): boolean {
  const er = (m.yRot * Math.PI) / 180, ec = Math.cos(-er), es = Math.sin(-er), hr = (h.yRot * Math.PI) / 180, hc = Math.cos(-hr), hs = Math.sin(-hr);
  // ENTITY_ATTACHMENT_POINT (0, 0.5, 0.5) and LEASHER_ATTACHMENT_POINT (0, 0.5, 0), scaled by the boxes and turned with each
  const pts = quad ? QUAD : [[0, 0.5, 0.5]], hpts = quad ? QUAD : [[0, 0.5, 0]];
  let fx = 0, fy = 0, fz = 0, t = 0, n = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], ax = a[0] * m.width, ay = a[1] * m.height, az = a[2] * m.width, lx = ax * ec + az * es, lz = az * ec - ax * es;
    const b = hpts[i], bx = b[0] * h.w, by = b[1] * h.h, bz = b[2] * h.w;
    const ox = m.x + lx, oy = m.y + ay, oz = m.z + lz, px = h.x + bx * hc + bz * hs, py = h.y + by, pz = h.z + bz * hc - bx * hs;
    const dist = Math.hypot(ox - px, oy - py, oz - pz);
    if (dist < slack) continue;
    const k = (dist - slack) / dist;
    let dx = (px - ox) * k, dy = (py - oy) * k, dz = (pz - oz) * k;
    t += lz * dx - lx * dz;
    // the body's own movement along the pull takes most of the force away
    if (m.vx * dx + m.vy * dy + m.vz * dz >= 0) { dx *= 0.3; dy *= 0.3; dz *= 0.3; }
    fx += dx; fy += dy; fz += dz; n++;
  }
  if (!n) return false;
  const sc = quad ? 0.25 : 1;
  mom.v += 10 * t * sc;
  const rx = h.vx - m.vx, ry = h.vy - m.vy, rz = h.vz - m.vz;
  m.vx += fx * sc * 0.8 + rx * 0.11; m.vy += fy * sc * 0.2 + ry * 0.11; m.vz += fz * sc * 0.8 + rz * 0.11;
  return true;
}
/** Mob.canBeLeashed and its overrides (no monsters, villagers, bats or fish; an angry wolf neither) */
export function canBeLeashed(m: Mob): boolean {
  // (a kind's own rule: Nautilus and ZombieNautilus.canBeLeashed)
  const own = (m as unknown as { canLeash?(): boolean }).canLeash; if (own) return own.call(m);
  const t = m.def.type, cat = m.category;
  // (Panda.canBeLeashed: never)
  if (t === 'villager' || t === 'wandering_trader' || t === 'bat' || t === 'panda' || cat === 'water_creature' && t !== 'squid' && t !== 'glow_squid') return false;
  if (m.def.waterAnimal && t !== 'squid' && t !== 'glow_squid') return false;
  if (t === 'wolf' && (m as unknown as { angry?: boolean }).angry) return false;
  return !m.def.monster;
}
