// Sculk patches: SculkPatchFeature driving a world generation SculkSpreader (charge cursors that convert blocks to sculk and grow veins).
import { f } from '../num';
import type { RandomSource } from '../random';
import { FEATURES, Core } from './core';
import { DX, DY, DZ, OPPOSITE, DIR_NAMES, UP } from './level';
import { shuffle, hasFace, mfConfig, spreadAll, MfConfig } from './multiface';

interface Cursor { x: number; y: number; z: number; charge: number; decayDelay: number; updateDelay: number; facings: number[] | null; }
// SculkSpreader.createWorldGenSpreader()
const GROWTH_SPAWN_COST = 50, NO_GROWTH_RADIUS = 1, CHARGE_DECAY_RATE = 5, ADDITIONAL_DECAY_RATE = 10;
/** offsets of the 18 non corner neighbours in BlockPos.betweenClosed order (x fastest, then y, then z) */
const NEIGHBOURS: number[][] = [];
for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if ((x === 0 || y === 0 || z === 0) && !(x === 0 && y === 0 && z === 0)) NEIGHBOURS.push([x, y, z]);

class Spreader {
  cursors: Cursor[] = []; sculk: number; vein: number; veinCfg: MfConfig; sameCfg: MfConfig; replaceable: Uint8Array; replaceableLevel: Uint8Array;
  constructor(public D: Core, public r: RandomSource, public ox: number, public oy: number, public oz: number) {
    const b = D.blocks;
    this.sculk = b.block('sculk'); this.vein = b.block('sculk_vein');
    this.veinCfg = mfConfig(D, this.vein); this.sameCfg = mfConfig(D, this.vein, [0]);
    this.replaceable = D.tag('sculk_replaceable_world_gen'); this.replaceableLevel = D.tag('sculk_replaceable');
  }
  private behaviour(s: number): number { const bi = this.D.blocks.stateBlock[s]; return bi === this.sculk ? 1 : bi === this.vein ? 2 : 0; }
  addCursors(charge: number) {
    while (charge > 0) { const c = Math.min(charge, 1000); if (this.cursors.length < 32) this.cursors.push({ x: this.ox, y: this.oy, z: this.oz, charge: c, decayDelay: 1, updateDelay: 0, facings: null }); charge -= c; }
  }
  updateCursors(spreadVeins: boolean) {
    if (!this.cursors.length) return;
    const kept: Cursor[] = [];
    for (const c of this.cursors) { this.update(c, spreadVeins); if (c.charge > 0) kept.push(c); }
    this.cursors = kept;
  }
  /** SculkVeinBlock.onDischarged */
  private veinDischarged(s: number, x: number, y: number, z: number) {
    const L = this.D.L, b = this.D.blocks;
    if (b.stateBlock[s] !== this.vein) return;
    for (let d = 0; d < 6; d++) if (b.get(s, DIR_NAMES[d]) === 'true' && b.stateBlock[L.get(x + DX[d], y + DY[d], z + DZ[d])] === this.sculk) s = b.with(s, DIR_NAMES[d], 'false');
    let any = false; for (let d = 0; d < 6; d++) if (b.get(s, DIR_NAMES[d]) === 'true') any = true;
    if (!any) s = (L.fluid[L.get(x, y, z)] & 3) === 0 ? 0 : L.WATER;
    L.set(x, y, z, s);
  }
  private discharged(kind: number, s: number, x: number, y: number, z: number) { if (kind === 2) this.veinDischarged(s, x, y, z); }
  private attemptSpreadVein(kind: number, c: Cursor, s: number): boolean {
    const D = this.D, L = D.L, b = D.blocks;
    if (kind !== 0) return spreadAll(D, this.veinCfg, s, c.x, c.y, c.z, true) > 0;
    if (c.facings === null) return spreadAll(D, this.sameCfg, L.get(c.x, c.y, c.z), c.x, c.y, c.z, true) > 0;
    if (c.facings.length === 0) return spreadAll(D, this.veinCfg, s, c.x, c.y, c.z, true) > 0;
    if (!L.isAir(s) && (L.fluid[s] & 7) !== 5) return false;
    // SculkVeinBlock.regrow
    let ns = b.id('sculk_vein'), any = false;
    for (const d of c.facings) if (D.rules.multifaceAttach(L.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d]), d)) { ns = b.with(ns, DIR_NAMES[d], 'true'); any = true; }
    if (!any) return false;
    if ((L.fluid[s] & 3) !== 0) ns = b.with(ns, 'waterlogged', 'true');
    L.set(c.x, c.y, c.z, ns);
    return true;
  }
  private useCharge(kind: number, c: Cursor, spreadVeins: boolean): number {
    const D = this.D, L = D.L, b = D.blocks, r = this.r;
    if (kind === 0) return c.decayDelay > 0 ? c.charge : 0;
    if (kind === 2) {
      if (spreadVeins && this.placeSculk(c.x, c.y, c.z)) return c.charge - 1;
      return r.nextIntB(CHARGE_DECAY_RATE) === 0 ? Math.floor(f(c.charge * 0.5)) : c.charge;
    }
    const charge = c.charge;
    if (!(charge !== 0 && r.nextIntB(CHARGE_DECAY_RATE) === 0)) return charge;
    const dx = c.x - this.ox, dy = c.y - this.oy, dz = c.z - this.oz, distSq = dx * dx + dy * dy + dz * dz, close = distSq < NO_GROWTH_RADIUS * NO_GROWTH_RADIUS;
    if (!close && this.canPlaceGrowth(c.x, c.y, c.z)) {
      if (r.nextIntB(GROWTH_SPAWN_COST) < charge) {
        let s = r.nextIntB(11) === 0 ? b.id('sculk_shrieker', { can_summon: 'true' }) : b.id('sculk_sensor');
        if (b.hasProp(s, 'waterlogged') && (L.fluid[L.get(c.x, c.y + 1, c.z)] & 3) !== 0) s = b.with(s, 'waterlogged', 'true');
        // (with the block entity the growth needs: LevelChunk.createBlockEntity once the chunk is in the world)
        if (L.set(c.x, c.y + 1, c.z, s)) D.bes?.push({ x: c.x, y: c.y + 1, z: c.z, nbt: {} });
      }
      return Math.max(0, charge - GROWTH_SPAWN_COST);
    }
    if (r.nextIntB(ADDITIONAL_DECAY_RATE) !== 0) return charge;
    if (close) return charge - 1;
    const outer = f(f(Math.sqrt(distSq)) - NO_GROWTH_RADIUS), outerSq = f(outer * outer), maxReach = (24 - NO_GROWTH_RADIUS) * (24 - NO_GROWTH_RADIUS), factor = Math.min(1.0, f(outerSq / maxReach));
    return charge - Math.max(1, Math.trunc(f(f(charge * factor) * 0.5)));
  }
  private canPlaceGrowth(x: number, y: number, z: number): boolean {
    const L = this.D.L, above = L.get(x, y + 1, z);
    if (!(L.isAir(above) || above === L.WATER || (this.D.blocks.stateBlock[above] === this.D.blocks.stateBlock[L.WATER] && (L.fluid[above] & 7) === 5))) return false;
    const inhibitors = this.D.tag('sculk_growth_inhibitors'); let n = 0;
    for (let dz = -4; dz <= 4; dz++) for (let dy = 0; dy <= 2; dy++) for (let dx = -4; dx <= 4; dx++) if (inhibitors[L.get(x + dx, y + dy, z + dz)] && ++n > 2) return false;
    return true;
  }
  /** SculkVeinBlock.attemptPlaceSculk */
  private placeSculk(x: number, y: number, z: number): boolean {
    const D = this.D, L = D.L, b = D.blocks, state = L.get(x, y, z), dirs = [0, 1, 2, 3, 4, 5];
    shuffle(dirs, this.r);
    for (const d of dirs) {
      if (!hasFace(D, state, d)) continue;
      const sx = x + DX[d], sy = y + DY[d], sz = z + DZ[d];
      if (!this.replaceable[L.get(sx, sy, sz)]) continue;
      const sculk = b.id('sculk');
      L.set(sx, sy, sz, sculk);
      spreadAll(D, this.veinCfg, sculk, sx, sy, sz, true);
      const skip = OPPOSITE[d];
      for (let k = 0; k < 6; k++) {
        if (k === skip) continue;
        const vx = sx + DX[k], vy = sy + DY[k], vz = sz + DZ[k], vs = L.get(vx, vy, vz);
        if (b.stateBlock[vs] === this.vein) this.veinDischarged(vs, vx, vy, vz);
      }
      return true;
    }
    return false;
  }
  private movementPos(c: Cursor): number[] | null {
    const D = this.D, L = D.L, b = D.blocks, list = NEIGHBOURS.slice(); shuffle(list, this.r);
    let rx = c.x, ry = c.y, rz = c.z;
    const unob = (d: number) => !L.sturdy(L.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d]), OPPOSITE[d]);
    for (const o of list) {
      const nx = c.x + o[0], ny = c.y + o[1], nz = c.z + o[2];
      const ddx = this.ox - nx, ddz = this.oz - nz;
      if (ddx * ddx + ddz * ddz > 144) continue;
      const t = L.get(nx, ny, nz), kind = this.behaviour(t);
      if (kind === 0) continue;
      let free: boolean;
      if (Math.abs(o[0]) + Math.abs(o[1]) + Math.abs(o[2]) === 1) free = true;
      else {
        const dX = o[0] < 0 ? 4 : 5, dY = o[1] < 0 ? 0 : 1, dZ = o[2] < 0 ? 2 : 3;
        free = o[0] === 0 ? unob(dY) || unob(dZ) : o[1] === 0 ? unob(dX) || unob(dZ) : unob(dX) || unob(dY);
      }
      if (!free) continue;
      rx = nx; ry = ny; rz = nz;
      if (kind === 2) { let access = false; for (let d = 0; d < 6; d++) if (b.get(t, DIR_NAMES[d]) === 'true' && this.replaceableLevel[L.get(nx + DX[d], ny + DY[d], nz + DZ[d])]) { access = true; break; } if (access) break; }
    }
    return rx === c.x && ry === c.y && rz === c.z ? null : [rx, ry, rz];
  }
  private update(c: Cursor, spreadVeins: boolean) {
    if (c.charge <= 0) return;
    if (c.updateDelay > 0) { c.updateDelay--; return; }
    const D = this.D, L = D.L, b = D.blocks;
    let s = L.get(c.x, c.y, c.z), kind = this.behaviour(s);
    if (spreadVeins && this.attemptSpreadVein(kind, c, s)) { if (kind !== 1) { s = L.get(c.x, c.y, c.z); kind = this.behaviour(s); } }
    c.charge = this.useCharge(kind, c, spreadVeins);
    if (c.charge <= 0) { this.discharged(kind, s, c.x, c.y, c.z); return; }
    const move = this.movementPos(c);
    if (move) { this.discharged(kind, s, c.x, c.y, c.z); c.x = move[0]; c.y = move[1]; c.z = move[2]; s = L.get(c.x, c.y, c.z); }
    else { this.discharged(kind, s, c.x, c.y, c.z); c.charge = 0; return; }
    if (this.behaviour(s) !== 0) { const faces: number[] = []; if (b.stateBlock[s] === this.vein) for (let d = 0; d < 6; d++) if (b.get(s, DIR_NAMES[d]) === 'true') faces.push(d); c.facings = faces; }
    c.decayDelay = kind === 0 ? Math.max(c.decayDelay - 1, 0) : 1;
    c.updateDelay = 1;
  }
}
FEATURES.sculk_patch = (D, c, r, ox, oy, oz) => {
  const L = D.L, b = D.blocks, start = L.get(ox, oy, oz), sbk = b.stateBlock[start], sculk = b.block('sculk'), vein = b.block('sculk_vein');
  if (sbk !== sculk && sbk !== vein) {
    if (!L.isAir(start) && start !== L.WATER) return false;
    let full = false;
    for (let d = 0; d < 6; d++) if (L.flags[L.get(ox + DX[d], oy + DY[d], oz + DZ[d])] & 8192) { full = true; break; }
    if (!full) return false;
  }
  const sp = new Spreader(D, r, ox, oy, oz), total = (c.spread_rounds ?? 0) + (c.growth_rounds ?? 0);
  for (let round = 0; round < total; round++) {
    for (let i = 0; i < c.charge_count; i++) sp.addCursors(c.amount_per_charge);
    const veins = round < (c.spread_rounds ?? 0);
    for (let i = 0; i < c.spread_attempts; i++) sp.updateCursors(veins);
    sp.cursors = [];
  }
  return true;
};
void UP; void DY;
