// Structures placed from templates: shipwrecks (ShipwreckPieces), ocean ruins (OceanRuinPieces) and ruined portals
// (RuinedPortalStructure and RuinedPortalPiece), translated from the game's code.
import type { Core } from '../feat/core';
import type { RandomSource } from '../random';
import { WORLD_SURFACE_WG, OCEAN_FLOOR_WG, MIN_Y } from '../feat/level';
import { BB, type Template } from './jigsaw';
import { HORIZONTAL, DX, DZ, OPPOSITE, DIR_NAMES, type PieceCtx } from './piece';
import { TemplateStructurePiece } from './simple';
import { settings, ignoreProc, rotProc, ruleProc, cappedProc, ageProc, protectedProc, lavaSubmergedProc, blackstoneProc, templateBox, transformPos, type TProc } from './tplace';

const fr = Math.fround;

// ---------------------------------------------------------------- shipwrecks
const SHIP_BEACHED = ['with_mast', 'sideways_full', 'sideways_fronthalf', 'sideways_backhalf', 'rightsideup_full', 'rightsideup_fronthalf', 'rightsideup_backhalf', 'with_mast_degraded', 'rightsideup_full_degraded', 'rightsideup_fronthalf_degraded', 'rightsideup_backhalf_degraded'];
const SHIP_OCEAN = ['with_mast', 'upsidedown_full', 'upsidedown_fronthalf', 'upsidedown_backhalf', 'sideways_full', 'sideways_fronthalf', 'sideways_backhalf', 'rightsideup_full', 'rightsideup_fronthalf', 'rightsideup_backhalf', 'with_mast_degraded', 'upsidedown_full_degraded', 'upsidedown_fronthalf_degraded', 'upsidedown_backhalf_degraded', 'sideways_full_degraded', 'sideways_fronthalf_degraded', 'sideways_backhalf_degraded', 'rightsideup_full_degraded', 'rightsideup_fronthalf_degraded', 'rightsideup_backhalf_degraded'];
const SHIP_LOOT: Record<string, string> = { map_chest: 'chests/shipwreck_map', treasure_chest: 'chests/shipwreck_treasure', supply_chest: 'chests/shipwreck_supply' };
export class ShipwreckPiece extends TemplateStructurePiece {
  private heightAdjusted = false;
  constructor(t: Template, name: string, pos: number[], rot: number, private beached: boolean) {
    super('shipwreck', 0, t, name, settings({ rot, pivot: [4, 0, 15] }), pos);
  }
  get tooBig() { return this.template.sx > 32 || this.template.sy > 32; }
  calculateBeachedPosition(minY: number, random: RandomSource) { return minY - Math.trunc(this.template.sy / 2) - random.nextIntB(3); }
  adjustPositionHeight(h: number) { this.heightAdjusted = true; this.pos = [this.pos[0], h, this.pos[2]]; }
  settledState() { return this.heightAdjusted ? [this.pos[1]] : null; }
  /** (and the box the first chunk's TemplateStructurePiece.postProcess left) */
  applySettled(v: number[]) { this.adjustPositionHeight(v[0]); this.box = templateBox(this.template, this.pos, this.ps.rot, this.ps.pivot, this.ps.mirror); }
  handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number) {
    const loot = SHIP_LOOT[marker]; if (!loot) return;
    // RandomizableContainer.setBlockEntityLootTable: the chest below the marker
    const L = c.D.L, s = L.get(x, y - 1, z);
    if ((c.D.info.flags[s] & 256) !== 0 && c.D.blocks.names[c.D.blocks.stateBlock[s]].includes('chest')) c.out.bes.push({ x, y: y - 1, z, nbt: { LootTable: 'minecraft:' + loot, LootTableSeed: String(c.random.nextLong()) } });
  }
  postProcess(c: PieceCtx) {
    if (!this.ps.procs.length) this.ps.procs.push(ignoreProc(c.D, ['structure_block', 'air']));
    if (!this.heightAdjusted && !this.tooBig) {
      const L = c.D.L, type = this.beached ? WORLD_SURFACE_WG : OCEAN_FLOOR_WG, sx = this.template.sx, sz = this.template.sz, base = sx * sz;
      let minY = 320, mean = 0;
      if (base === 0) mean = L.height(type, this.pos[0], this.pos[2]);
      else {
        for (let x = this.pos[0]; x <= this.pos[0] + sx - 1; x++) for (let z = this.pos[2]; z <= this.pos[2] + sz - 1; z++) { const h = L.height(type, x, z); mean += h; minY = Math.min(minY, h); }
        mean = Math.trunc(mean / base);
      }
      this.adjustPositionHeight(this.beached ? this.calculateBeachedPosition(minY, c.random) : mean);
    }
    super.postProcess(c);
  }
}
/** ShipwreckStructure.generatePieces */
export function shipwreckPieces(template: (n: string) => Template | null, random: RandomSource, cx: number, cz: number, beached: boolean, lowestY: (x: number, z: number, sx: number, sz: number) => number, meanY: (x: number, sx: number, z: number, sz: number) => number): ShipwreckPiece[] {
  const rot = random.nextIntB(4), list = beached ? SHIP_BEACHED : SHIP_OCEAN, name = 'shipwreck/' + list[random.nextIntB(list.length)];
  const piece = new ShipwreckPiece(template('minecraft:' + name)!, name, [cx << 4, 90, cz << 4], rot, beached);
  if (piece.tooBig) {
    const bb = piece.box, xs = bb.x1 - bb.x0 + 1, zs = bb.z1 - bb.z0 + 1;
    // (the game passes the sizes in the wrong places for beached wrecks; kept as it is)
    piece.adjustPositionHeight(beached ? piece.calculateBeachedPosition(lowestY(bb.x0, xs, bb.z0, zs), random) : meanY(bb.x0, xs, bb.z0, zs));
  }
  return [piece];
}

// ---------------------------------------------------------------- ocean ruins
const WARM = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => 'underwater_ruin/warm_' + i);
const BIG_WARM = [4, 5, 6, 7].map((i) => 'underwater_ruin/big_warm_' + i);
const COLD = (k: string) => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `underwater_ruin/${k}_${i}`);
const BIG_COLD = (k: string) => [1, 2, 3, 8].map((i) => `underwater_ruin/big_${k}_${i}`);
const ARCHY = {
  warm: { input: { predicate_type: 'minecraft:block_match', block: 'minecraft:sand' }, location: { predicate_type: 'minecraft:always_true' }, output: 'suspicious_sand', loot: 'minecraft:archaeology/ocean_ruin_warm' },
  cold: { input: { predicate_type: 'minecraft:block_match', block: 'minecraft:gravel' }, location: { predicate_type: 'minecraft:always_true' }, output: 'suspicious_gravel', loot: 'minecraft:archaeology/ocean_ruin_cold' },
};
export class OceanRuinPiece extends TemplateStructurePiece {
  constructor(t: Template, name: string, pos: number[], rot: number, private integrity: number, private temp: 'warm' | 'cold', private large: boolean) {
    super('ocean_ruin', 0, t, name, settings({ rot }), pos);
  }
  private procs(D: Core): TProc[] {
    return [rotProc(this.integrity, null), ignoreProc(D, ['structure_block', 'air']), cappedProc(ruleProc(D, [ARCHY[this.temp]]), 5)];
  }
  handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number) {
    const L = c.D.L, b = c.D.blocks;
    if (marker === 'chest') {
      const water = (L.fluid[L.get(x, y, z)] & 3) === 1;
      L.set(x, y, z, b.with(b.parse('chest'), 'waterlogged', water ? 'true' : 'false'));
      c.out.bes.push({ x, y, z, nbt: { LootTable: 'minecraft:' + (this.large ? 'chests/underwater_ruin_big' : 'chests/underwater_ruin_small'), LootTableSeed: String(c.random.nextLong()) } });
    } else if (marker === 'drowned') {
      c.out.ents.push({ x: x + 0.5, y, z: z + 0.5, yaw: 0, nbt: { id: 'minecraft:drowned', PersistenceRequired: 1 } });
      L.set(x, y, z, y > 63 ? 0 : b.parse('water'));
    }
  }
  /** OceanRuinPiece.postProcess: on the ocean floor, or lower where the floor under it falls away */
  postProcess(c: PieceCtx) {
    if (!this.ps.procs.length) this.ps.procs.push(...this.procs(c.D));
    const L = c.D.L, h = L.height(OCEAN_FLOOR_WG, this.pos[0], this.pos[2]);
    this.pos = [this.pos[0], h, this.pos[2]];
    const cr = transformPos(this.template.sx - 1, 0, this.template.sz - 1, 0, this.ps.rot, [0, 0, 0]), corner = [cr[0] + this.pos[0], this.pos[1], cr[2] + this.pos[2]];
    this.pos = [this.pos[0], this.getHeight(c, this.pos, corner), this.pos[2]];
    super.postProcess(c);
  }
  private getHeight(c: PieceCtx, pos: number[], corner: number[]): number {
    const L = c.D.L, ice = c.D.tag('ice');
    let newY = pos[1], minY = 512, area = 0;
    const topY = newY - 1;
    const x0 = Math.min(pos[0], corner[0]), x1 = Math.max(pos[0], corner[0]), z0 = Math.min(pos[2], corner[2]), z1 = Math.max(pos[2], corner[2]);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      let floorY = pos[1] - 1, s = L.get(x, floorY, z);
      while ((L.isAir(s) || (L.fluid[s] & 3) === 1 || ice[s]) && floorY > L.minY + 1) { floorY--; s = L.get(x, floorY, z); }
      minY = Math.min(minY, floorY);
      if (floorY < topY - 2) area++;
    }
    const width = Math.abs(pos[0] - corner[0]);
    if (topY - minY > 2 && area > width - 2) newY = minY + 1;
    return newY;
  }
}
/** OceanRuinPieces.addPieces: one ruin, and around a large one now and then a cluster of small ones */
export function oceanRuinPieces(template: (n: string) => Template | null, random: RandomSource, cx: number, cz: number, temp: 'warm' | 'cold', largeProb: number, clusterProb: number): OceanRuinPiece[] {
  const out: OceanRuinPiece[] = [], t = (n: string) => template('minecraft:' + n)!, pos = [cx << 4, 90, cz << 4];
  const rot = random.nextIntB(4);
  const addPiece = (p: number[], r: number, large: boolean, integrity: number) => {
    if (temp === 'warm') { const n = large ? BIG_WARM[random.nextIntB(BIG_WARM.length)] : WARM[random.nextIntB(WARM.length)]; out.push(new OceanRuinPiece(t(n), n, p, r, integrity, temp, large)); return; }
    const bricks = large ? BIG_COLD('brick') : COLD('brick'), cracked = large ? BIG_COLD('cracked') : COLD('cracked'), mossy = large ? BIG_COLD('mossy') : COLD('mossy');
    const i = random.nextIntB(bricks.length);
    out.push(new OceanRuinPiece(t(bricks[i]), bricks[i], p, r, integrity, temp, large));
    out.push(new OceanRuinPiece(t(cracked[i]), cracked[i], p, r, fr(0.7), temp, large));
    out.push(new OceanRuinPiece(t(mossy[i]), mossy[i], p, r, fr(0.5), temp, large));
  };
  const large = random.nextFloat() <= fr(largeProb);
  addPiece(pos, rot, large, large ? fr(0.9) : fr(0.8));
  if (large && random.nextFloat() <= fr(clusterProb)) {
    // addClusterRuins: four to eight small ones on a ring around the big one, none overlapping it
    const parent = [pos[0], 90, pos[2]], pc = transformPos(15, 0, 15, 0, rot, [0, 0, 0]), corner = [pc[0] + parent[0], 90, pc[2] + parent[2]];
    const parentBB = BB.corners(parent[0], parent[1], parent[2], corner[0], corner[1], corner[2]);
    const bl = [Math.min(parent[0], corner[0]), parent[1], Math.min(parent[2], corner[2])];
    const ni = (a: number, b: number) => (a >= b ? a : random.nextIntB(b - a + 1) + a);
    const all: number[][] = [];
    const add = (dx: number, dz: number) => all.push([bl[0] + dx, bl[1], bl[2] + dz]);
    { const a = -16 + ni(1, 8), b = 16 + ni(1, 7); add(a, b); }
    { const a = -16 + ni(1, 8), b = ni(1, 7); add(a, b); }
    { const a = -16 + ni(1, 8), b = -16 + ni(4, 8); add(a, b); }
    { const a = ni(1, 7), b = 16 + ni(1, 7); add(a, b); }
    { const a = ni(1, 7), b = -16 + ni(4, 6); add(a, b); }
    { const a = 16 + ni(1, 7), b = 16 + ni(3, 8); add(a, b); }
    { const a = 16 + ni(1, 7), b = ni(1, 7); add(a, b); }
    { const a = 16 + ni(1, 7), b = -16 + ni(4, 8); add(a, b); }
    const n = ni(4, 8);
    for (let i = 0; i < n; i++) {
      if (!all.length) continue;
      const p = all.splice(random.nextIntB(all.length), 1)[0], r = random.nextIntB(4);
      const nc = transformPos(5, 0, 6, 0, r, [0, 0, 0]), nb = BB.corners(p[0], p[1], p[2], nc[0] + p[0], nc[1] + p[1], nc[2] + p[2]);
      if (!nb.intersects(parentBB)) addPiece(p, r, false, fr(0.8));
    }
  }
  return out;
}

// ---------------------------------------------------------------- ruined portals
const PORTALS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => 'ruined_portal/portal_' + i);
const GIANT_PORTALS = [1, 2, 3].map((i) => 'ruined_portal/giant_portal_' + i);
const RULE = (input: any, output: string) => ({ input, location: { predicate_type: 'minecraft:always_true' }, output });
const RANDOM_MATCH = (block: string, p: number) => ({ predicate_type: 'minecraft:random_block_match', block: 'minecraft:' + block, probability: p });
const MATCH = (block: string) => ({ predicate_type: 'minecraft:block_match', block: 'minecraft:' + block });
const PORTAL_RULES = {
  gold: RULE(RANDOM_MATCH('gold_block', 0.3), 'air'),
  lavaOcean: RULE(MATCH('lava'), 'magma_block'), lavaCold: RULE(MATCH('lava'), 'netherrack'), lavaWarm: RULE(RANDOM_MATCH('lava', 0.2), 'magma_block'),
  magma: RULE(RANDOM_MATCH('netherrack', 0.07), 'magma_block'),
};
export interface PortalProps { cold: boolean; mossiness: number; airPocket: boolean; overgrown: boolean; vines: boolean; blackstone: boolean }
export class RuinedPortalPiece extends TemplateStructurePiece {
  constructor(t: Template, name: string, pos: number[], private placement: string, private props: PortalProps, rot: number, mirror: number, pivot: number[]) {
    super('ruined_portal', 0, t, name, settings({ rot, mirror, pivot }), pos);
  }
  private procs(D: Core): TProc[] {
    const p = this.props, rules = [PORTAL_RULES.gold, this.placement === 'on_ocean_floor' ? PORTAL_RULES.lavaOcean : p.cold ? PORTAL_RULES.lavaCold : PORTAL_RULES.lavaWarm];
    if (!p.cold) rules.push(PORTAL_RULES.magma);
    const l = [ignoreProc(D, p.airPocket ? ['structure_block'] : ['structure_block', 'air']), ruleProc(D, rules), ageProc(D, p.mossiness), protectedProc(D, '#minecraft:features_cannot_replace'), lavaSubmergedProc(D)];
    if (p.blackstone) l.push(blackstoneProc(D));
    return l;
  }
  handleDataMarker() {}
  /** RuinedPortalPiece.postProcess: the whole portal by the chunk that holds its middle, then netherrack around and below it, vines and leaves */
  postProcess(c: PieceCtx) {
    if (!this.ps.procs.length) this.ps.procs.push(...this.procs(c.D));
    const box = templateBox(this.template, this.pos, this.ps.rot, this.ps.pivot, this.ps.mirror), ctr = box.center();
    if (!c.box.inside(ctr[0], ctr[1], ctr[2])) return;
    c.box.encapsulateBox(box);
    super.postProcess(c);
    const random = c.random;
    this.spreadNetherrack(c, random);
    this.addNetherrackDripColumnsBelowPortal(c, random);
    if (this.props.vines || this.props.overgrown) {
      const b = this.box;
      for (let z = b.z0; z <= b.z1; z++) for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
        if (this.props.vines) this.maybeAddVines(c, random, x, y, z);
        if (this.props.overgrown) this.maybeAddLeavesAbove(c, random, x, y, z);
      }
    }
  }
  private maybeAddVines(c: PieceCtx, random: RandomSource, x: number, y: number, z: number) {
    const L = c.D.L, b = c.D.blocks, s = L.get(x, y, z);
    if (L.isAir(s) || b.names[b.stateBlock[s]] === 'vine') return;
    const d = HORIZONTAL[random.nextIntB(4)], nx = x + DX[d], nz = z + DZ[d];
    if (!L.isAir(L.get(nx, y, nz))) return;
    // Block.isFaceFull of the collision shape towards the vine
    if (!c.D.info.faceFull[s * 6 + d] || c.D.info.collision[s] === 0) return;
    L.set(nx, y, nz, b.with(b.parse('vine'), DIR_NAMES[OPPOSITE[d]], 'true'));
  }
  private maybeAddLeavesAbove(c: PieceCtx, random: RandomSource, x: number, y: number, z: number) {
    const L = c.D.L, b = c.D.blocks;
    if (random.nextFloat() < fr(0.5) && b.names[b.stateBlock[L.get(x, y, z)]] === 'netherrack' && L.isAir(L.get(x, y + 1, z))) L.set(x, y + 1, z, b.with(b.parse('jungle_leaves'), 'persistent', 'true'));
  }
  private addNetherrackDripColumnsBelowPortal(c: PieceCtx, random: RandomSource) {
    const L = c.D.L, b = c.D.blocks, bb = this.box;
    for (let x = bb.x0 + 1; x < bb.x1; x++) for (let z = bb.z0 + 1; z < bb.z1; z++) if (b.names[b.stateBlock[L.get(x, bb.y0, z)]] === 'netherrack') this.addNetherrackDripColumn(c, random, x, bb.y0 - 1, z);
  }
  private addNetherrackDripColumn(c: PieceCtx, random: RandomSource, x: number, y: number, z: number) {
    this.placeNetherrackOrMagma(c, random, x, y, z);
    for (let cap = 8; cap > 0 && random.nextFloat() < fr(0.5); cap--) { y--; this.placeNetherrackOrMagma(c, random, x, y, z); }
  }
  private spreadNetherrack(c: PieceCtx, random: RandomSource) {
    const L = c.D.L, follow = this.placement === 'on_land_surface' || this.placement === 'on_ocean_floor', bb = this.box, ctr = bb.center();
    const prob = [1, 1, 1, 1, 1, 1, 1, 0.9, 0.9, 0.8, 0.7, 0.6, 0.4, 0.2].map(fr), max = prob.length;
    const avg = Math.trunc((bb.x1 - bb.x0 + 1 + (bb.z1 - bb.z0 + 1)) / 2), adj = random.nextIntB(Math.max(1, 8 - Math.trunc(avg / 2)));
    const hm = this.placement === 'on_ocean_floor' ? OCEAN_FLOOR_WG : WORLD_SURFACE_WG;
    for (let x = ctr[0] - max; x <= ctr[0] + max; x++) for (let z = ctr[2] - max; z <= ctr[2] + max; z++) {
      const d = Math.max(0, Math.abs(x - ctr[0]) + Math.abs(z - ctr[2]) + adj);
      if (d >= max || !(random.nextDouble() < prob[d])) continue;
      const surface = L.height(hm, x, z) - 1, y = follow ? surface : Math.min(bb.y0, surface);
      if (Math.abs(y - bb.y0) <= 3 && this.canReplace(c, L.get(x, y, z))) {
        this.placeNetherrackOrMagma(c, random, x, y, z);
        if (this.props.overgrown) this.maybeAddLeavesAbove(c, random, x, y, z);
        this.addNetherrackDripColumn(c, random, x, y - 1, z);
      }
    }
  }
  private canReplace(c: PieceCtx, s: number): boolean {
    const b = c.D.blocks, n = b.names[b.stateBlock[s]];
    return n !== 'air' && n !== 'obsidian' && !c.D.tag('features_cannot_replace')[s] && (this.placement === 'in_nether' || n !== 'lava');
  }
  private placeNetherrackOrMagma(c: PieceCtx, random: RandomSource, x: number, y: number, z: number) {
    if (!this.canReplace(c, c.D.L.get(x, y, z))) return;
    c.D.L.set(x, y, z, c.D.blocks.parse(!this.props.cold && random.nextFloat() < fr(0.07) ? 'magma_block' : 'netherrack'));
  }
}
