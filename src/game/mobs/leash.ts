// Leads (Leashable, LeadItem, LeashFenceKnotEntity): a mob on a lead follows whoever holds it (the player, another mob, or
// a knot on a fence), is pulled back by a springy rope beyond six blocks and breaks free beyond twelve.
import type { Mob } from './entity';

/** LeashFenceKnotEntity: the knot on a fence post that leads are tied to */
export class Knot {
  removed = false; check = 0;
  constructor(readonly x: number, readonly y: number, readonly z: number) {}
  /** its position (the middle of the fence, 0.375 up) and its box (0.375 wide, 0.5 high) */
  get px(): number { return this.x + 0.5; } get py(): number { return this.y + 0.375; } get pz(): number { return this.z + 0.5; }
  box(): number[] { return [this.px - 0.1875, this.py, this.pz - 0.1875, this.px + 0.1875, this.py + 0.5, this.pz + 0.1875]; }
}
/** what holds a lead */
export type Holder = Mob | 'player' | Knot;
/** what the leash code needs to know of a holder: where it stands, its size and how it moves */
export interface HolderInfo { x: number; y: number; z: number; w: number; h: number; vx: number; vy: number; vz: number; gone: boolean }

/** Leashable.computeDampenedSpringInteraction and checkElasticInteractions for one attachment point each */
export function elasticPull(m: Mob, h: HolderInfo, mom: { v: number }): boolean {
  const yr = (m.yRot * Math.PI) / 180, c = Math.cos(-yr), s = Math.sin(-yr);
  // ENTITY_ATTACHMENT_POINT (0, 0.5, 0.5) scaled by the box and turned with the mob; the holder's (0, 0.5, 0)
  const ax = 0, ay = 0.5 * m.height, az = 0.5 * m.width;
  const lx = ax * c + az * s, lz = az * c - ax * s;
  const ox = m.x + lx, oy = m.y + ay, oz = m.z + lz, px = h.x, py = h.y + 0.5 * h.h, pz = h.z;
  const dist = Math.hypot(ox - px, oy - py, oz - pz);
  if (dist < 6) return false;
  const k = (dist - 6) / dist;
  let fx = (px - ox) * k, fy = (py - oy) * k, fz = (pz - oz) * k;
  const torque = lz * fx - lx * fz;
  // the mob's own movement along the pull takes most of the force away
  if (m.vx * fx + m.vy * fy + m.vz * fz >= 0) { fx *= 0.3; fy *= 0.3; fz *= 0.3; }
  mom.v += 10 * torque;
  const rx = h.vx - m.vx, ry = h.vy - m.vy, rz = h.vz - m.vz;
  m.vx += fx * 0.8 + rx * 0.11; m.vy += fy * 0.2 + ry * 0.11; m.vz += fz * 0.8 + rz * 0.11;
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
