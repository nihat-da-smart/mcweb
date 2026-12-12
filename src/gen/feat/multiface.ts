// MultifaceBlock placement and MultifaceSpreader (glow lichen, sculk veins).
import type { RandomSource } from '../random';
import type { Core } from './core';
import { DX, DY, DZ, OPPOSITE, DIR_NAMES } from './level';

export function shuffle<T>(list: T[], r: RandomSource) { for (let i = list.length; i > 1; i--) { const j = r.nextIntB(i), t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; } }
/** spread types: 0 same position, 1 same plane, 2 wrap around (MultifaceSpreader.DEFAULT_SPREAD_ORDER) */
export interface MfConfig { block: number; types: number[]; sculk: boolean; }
export const mfConfig = (D: Core, block: number, types = [0, 1, 2]): MfConfig => ({ block, types, sculk: D.blocks.names[block] === 'sculk_vein' });
/** MultifaceBlock.hasFace: any block with that boolean face property set */
export const hasFace = (D: Core, s: number, d: number) => D.blocks.get(s, DIR_NAMES[d]) === 'true';
/** MultifaceBlock.getStateForPlacement(oldState, level, pos, direction); -1 when the face cannot be placed */
export function multifaceState(D: Core, block: number, old: number, x: number, y: number, z: number, dir: number): number {
  const L = D.L, b = D.blocks, same = b.stateBlock[old] === block;
  if (same && b.get(old, DIR_NAMES[dir]) === 'true') return -1;
  if (!D.rules.multifaceAttach(L.get(x + DX[dir], y + DY[dir], z + DZ[dir]), dir)) return -1;
  let s = same ? old : b.id(b.names[block]);
  if (!same && L.isSourceWater(old)) s = b.with(s, 'waterlogged', 'true');
  return b.with(s, DIR_NAMES[dir], 'true');
}
function canReplace(D: Core, cfg: MfConfig, sx: number, sy: number, sz: number, px: number, py: number, pz: number, face: number, existing: number): boolean {
  const L = D.L, b = D.blocks, sb = b.stateBlock;
  const basic = L.isAir(existing) || sb[existing] === cfg.block || existing === L.WATER;
  if (!cfg.sculk) return basic;
  const an = b.names[sb[L.get(px + DX[face], py + DY[face], pz + DZ[face])]];
  if (an === 'sculk' || an === 'sculk_catalyst' || an === 'moving_piston') return false;
  if (Math.abs(px - sx) + Math.abs(py - sy) + Math.abs(pz - sz) === 2 && L.sturdy(L.get(sx - DX[face], sy - DY[face], sz - DZ[face]), face)) return false;
  const fl = L.fluid[existing];
  if ((fl & 3) !== 0 && (fl & 7) !== 5) return false;
  if (D.tag('fire')[existing]) return false;
  return L.replaceable(existing) || basic;
}
/** MultifaceSpreader.spreadFromFaceTowardDirection (with `dry`, getSpreadFromFaceTowardDirection: whether it could, placing nothing) */
export function spreadDir(D: Core, cfg: MfConfig, state: number, x: number, y: number, z: number, fromFace: number, sd: number, post: boolean, dry = false): boolean {
  if (sd >> 1 === fromFace >> 1) return false;
  const L = D.L, otherSource = cfg.sculk && D.blocks.stateBlock[state] !== cfg.block;
  if (!(otherSource || (hasFace(D, state, fromFace) && !hasFace(D, state, sd)))) return false;
  for (const t of cfg.types) {
    let px = x, py = y, pz = z, face = sd;
    if (t === 1) { px += DX[sd]; py += DY[sd]; pz += DZ[sd]; face = fromFace; }
    else if (t === 2) { px += DX[sd] + DX[fromFace]; py += DY[sd] + DY[fromFace]; pz += DZ[sd] + DZ[fromFace]; face = OPPOSITE[sd]; }
    const existing = L.get(px, py, pz);
    if (!canReplace(D, cfg, x, y, z, px, py, pz, face, existing)) continue;
    const ns = multifaceState(D, cfg.block, existing, px, py, pz, face);
    if (ns < 0) continue;
    if (dry) return true;
    if (post) L.markPost(px, py, pz);
    return L.set(px, py, pz, ns);
  }
  return false;
}
/** MultifaceSpreader.spreadFromFaceTowardRandomDirection */
export function spreadRandom(D: Core, cfg: MfConfig, state: number, x: number, y: number, z: number, fromFace: number, r: RandomSource, post: boolean): boolean {
  const dirs = [0, 1, 2, 3, 4, 5]; shuffle(dirs, r);
  for (const sd of dirs) if (spreadDir(D, cfg, state, x, y, z, fromFace, sd, post)) return true;
  return false;
}
/** MultifaceSpreader.spreadAll: number of faces that were placed */
export function spreadAll(D: Core, cfg: MfConfig, state: number, x: number, y: number, z: number, post: boolean): number {
  let n = 0; const otherSource = cfg.sculk && D.blocks.stateBlock[state] !== cfg.block;
  for (let face = 0; face < 6; face++) {
    if (!(otherSource || hasFace(D, state, face))) continue;
    for (let sd = 0; sd < 6; sd++) if (spreadDir(D, cfg, state, x, y, z, face, sd, post)) n++;
  }
  return n;
}
