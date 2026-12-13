// SpeleothemBlock, PointedDripstoneBlock, SulfurSpikeBlock and (26.4) IcicleBlock: a stalactite that loses its hold falls
// with everything hanging under it (the tip hurts what it lands on), a stalagmite without its footing breaks; a stalactite
// under a dripstone block with water above grows (a sulfur spike under sulfur, an icicle under packed ice where it is cold
// and dark enough), down or as a stalagmite under it until the two meet; an icicle in the warm melts away or drops; and what
// is above the block a stalactite hangs from seeps through it: mud dries to clay, a cauldron under the tip fills.
import { MIN_Y, TOP_Y, type Sim, type Behaviour, type FallingEntity } from './sim';
import { F } from '../shared/stateinfo';

const f = Math.fround;
/** SpeleothemBlock.REQUIRED_SPACE_TO_DRIP_THROUGH_NON_SOLID_BLOCK: Block.column(4, 0, 16) */
const COLUMN = [0.375, 0, 0.375, 0.625, 1, 0.625];
/** fluids by their kind in the fluid table: none, water, lava */
export const NO_FLUID = 0, WATER = 1, LAVA = 2;

const sim_fluid = (sim: Sim, x: number, y: number, z: number) => sim.info.fluid[sim.get(x, y, z)];
export class Speleothems {
  private spel: Uint8Array;
  private pointed: number; private sulfurSpike: number; private dripstoneBlock: number; private sulfurBlock: number; private icicle: number; private packedIce: number;
  /** BlockTags.MELTS_ICICLE_ABOVE (magma) */
  private meltsIcicle: Uint8Array;
  private mud: number; private water: number;
  private cauldron: number; private waterCauldron: number; private lavaCauldron: number;
  constructor(private sim: Sim) {
    const b = sim.blocks, id = (n: string) => b.names.indexOf(n);
    // (26.4: SpeleothemBlock.isSpeleothemWithDirection and isTip: of the tag and a speleothem block too)
    this.spel = sim.rules.tag('speleothems').map((v, st) => (v && sim.info.isA(b.name(st), 'SpeleothemBlock') ? 1 : 0));
    this.pointed = id('pointed_dripstone'); this.sulfurSpike = id('sulfur_spike'); this.dripstoneBlock = id('dripstone_block'); this.sulfurBlock = id('sulfur');
    this.icicle = id('icicle'); this.packedIce = id('packed_ice'); this.meltsIcicle = sim.rules.tag('melts_icicle_above');
    this.mud = id('mud'); this.water = id('water');
    this.cauldron = id('cauldron'); this.waterCauldron = id('water_cauldron'); this.lavaCauldron = id('lava_cauldron');
  }
  private sb(s: number) { return this.sim.blocks.stateBlock[s]; }
  private dir(s: number) { return this.sim.blocks.get(s, 'vertical_direction'); }
  private thickness(s: number) { return this.sim.blocks.get(s, 'thickness'); }
  /** SpeleothemBlock.isSpeleothemWithDirection */
  private withDir(s: number, d: string) { return this.spel[s] === 1 && this.dir(s) === d; }
  isStalactite(s: number) { return this.withDir(s, 'down'); }
  private isTip(s: number, merged: boolean) { if (this.spel[s] !== 1) return false; const t = this.thickness(s); return t === 'tip' || (merged && t === 'tip_merge'); }
  /** SpeleothemBlock.isFreeHangingStalactite */
  freeHanging(s: number) { return this.isStalactite(s) && this.thickness(s) === 'tip' && this.sim.blocks.get(s, 'waterlogged') === 'false'; }
  /** SpeleothemBlock.findBlockVertical: the first y along the way (not counting the start) that the target takes, while the path holds */
  private findVertical(x: number, y: number, z: number, step: number, path: (s: number, y: number) => boolean, target: (s: number) => boolean, max: number): number | null {
    for (let i = 1; i < max; i++) {
      y += step; const s = this.sim.get(x, y, z);
      if (target(s)) return y;
      if (y < MIN_Y || y >= TOP_Y || !path(s, y)) return null;
    }
    return null;
  }
  /** SpeleothemBlock.findTip: the tip of the speleothem the block belongs to, within max blocks */
  private findTip(s: number, x: number, y: number, z: number, max: number, merged: boolean): number | null {
    if (this.isTip(s, merged)) return y;
    const d = this.dir(s), block = this.sb(s);
    return this.findVertical(x, y, z, d === 'up' ? 1 : -1, (t) => this.sb(t) === block && this.dir(t) === d, (t) => this.isTip(t, merged), max);
  }
  /** PointedDripstoneBlock.findRootBlock: the block the speleothem grows from */
  private findRoot(s: number, x: number, y: number, z: number, max: number): number | null {
    const d = this.dir(s), block = this.sb(s);
    return this.findVertical(x, y, z, d === 'up' ? -1 : 1, (t) => this.sb(t) === block && this.dir(t) === d, (t) => this.sb(t) !== block, max);
  }
  /**
   * PointedDripstoneBlock.getFluidAboveStalactite: what is over the block a stalactite hangs from (mud counts as water where
   * water does not dry up): its height and state, and the fluid; null for no stalactite or no root within eleven blocks
   */
  fluidAbove(s: number, x: number, y: number, z: number): { y: number; state: number; fluid: number; source: boolean } | null {
    if (!this.isStalactite(s)) return null;
    const root = this.findRoot(s, x, y, z, 11); if (root === null) return null;
    const ay = root + 1, above = this.sim.get(x, ay, z), mud = this.sb(above) === this.mud && !this.sim.waterEvaporates, fl = this.sim.info.fluid[above];
    // (26.4: FluidInfo.canFillCauldron, only a source (or mud) seeps through to fill a cauldron or dry to clay)
    return { y: ay, state: above, fluid: mud ? WATER : fl & 3, source: mud || (fl & 4) !== 0 };
  }
  /** PointedDripstoneBlock.canDripThrough: air, or a block that is neither solid nor a fluid and leaves the middle open */
  private canDripThrough(s: number, x: number, z: number): boolean {
    const info = this.sim.info;
    if (info.flags[s] & F.AIR) return true;
    if (info.flags[s] & F.SOLID_RENDER) return false;
    if (info.fluid[s] !== 0) return false;
    const sh = info.shapes[info.collision[s]], o = info.flags[s] & F.OFFSET ? info.offset(this.sim.blocks.name(s), x, z) : null;
    for (let i = 0; i < sh.length; i += 6) {
      const ox = o ? o[0] : 0, oy = o ? o[1] : 0, oz = o ? o[2] : 0;
      if (sh[i] + ox < COLUMN[3] && sh[i + 3] + ox > COLUMN[0] && sh[i + 1] + oy < COLUMN[4] && sh[i + 4] + oy > COLUMN[1] && sh[i + 2] + oz < COLUMN[5] && sh[i + 5] + oz > COLUMN[2]) return false;
    }
    return true;
  }
  /** AbstractCauldronBlock.canReceiveStalactiteDrip: an empty cauldron takes either, a water cauldron (of rain) more water */
  private takesDrip(s: number, fluid: number): boolean {
    const blk = this.sb(s);
    return blk === this.cauldron ? true : blk === this.waterCauldron ? fluid === WATER : false;
  }
  /** PointedDripstoneBlock.findStalactiteTipAboveCauldron: a free hanging stalactite over the cauldron, with room to drip */
  tipAboveCauldron(x: number, y: number, z: number): number | null {
    return this.findVertical(x, y, z, 1, (t) => this.canDripThrough(t, x, z), (t) => this.freeHanging(t), 11);
  }
  /** SpeleothemBlock.tick: a stalagmite that cannot stand breaks, else the stalactite falls with what hangs under it */
  tick(s: number, x: number, y: number, z: number) {
    const sim = this.sim;
    if (this.withDir(s, 'up') && !sim.rules.canSurvive(s, x, y, z, sim)) { sim.destroyBlock(x, y, z, true); return; }
    this.spawnFalling(s, x, y, z);
  }
  /**
   * SpeleothemBlock.spawnFallingStalactite: each piece falls; the tip hurts by a point a block for every piece of the
   * stalactite (at least six), forty at most
   */
  private spawnFalling(s: number, x: number, y: number, z: number) {
    const sim = this.sim;
    let fy = y, fs = s;
    while (this.isStalactite(fs)) {
      const e: FallingEntity | null = sim.fallingBlock(fs, x, fy, z);
      if (this.isTip(fs, true)) { if (e) e.hurt = { perBlock: f(Math.max(1 + y - fy, 6)), max: 40, type: 'falling_stalactite' }; break; }
      fy--; fs = sim.get(x, fy, z);
    }
  }
  /**
   * PointedDripstoneBlock.randomTick (maybeTransferFluid) and SpeleothemBlock.randomTick: the fluid over the root seeps
   * through now and then (water about one tick in six, lava one in seventeen): mud above dries to clay, or a cauldron under
   * the tip fills a little later; then, rarely, the stalactite grows
   */
  randomTick(s: number, x: number, y: number, z: number, blockLight: (x: number, y: number, z: number) => number = () => 0) {
    const sim = this.sim, r = sim.random, blk = this.sb(s);
    // IcicleBlock.randomTick: a piece below the first that would melt drops with what hangs under it (a loose tip, one over
    // air), or breaks where it stands (a stalagmite, a tip resting on something)
    if (blk === this.icicle && !this.startPos(s, x, y, z) && !this.stalagmiteStartPos(s, x, y, z) && this.wouldMelt(x, y, z, blockLight)) {
      if (!this.withDir(s, 'up') && (!this.isTip(s, true) || (sim.info.flags[sim.get(x, y - 1, z)] & F.AIR) !== 0)) this.spawnFalling(s, x, y, z);
      else sim.destroyBlock(x, y, z, true);
      return;
    }
    if (blk === this.pointed) this.transferFluid(s, x, y, z, r.nextFloat());
    if (r.nextFloat() < f(0.011377778) && this.startPos(s, x, y, z)) this.grow(s, x, y, z, blockLight);
  }
  /** SpeleothemBlock.isStalactiteStartPos: the top piece of a stalactite */
  private startPos(s: number, x: number, y: number, z: number) { return this.isStalactite(s) && this.sb(this.sim.get(x, y + 1, z)) !== this.sb(s); }
  /** SpeleothemBlock.isStalagmiteStartPos: the bottom piece of a stalagmite */
  private stalagmiteStartPos(s: number, x: number, y: number, z: number) { return this.withDir(s, 'up') && this.sb(this.sim.get(x, y - 1, z)) !== this.sb(s); }
  /**
   * IcicleBlock.wouldMelt: where water evaporates, in block light over 4, or within two blocks above something of
   * melts_icicle_above (magma)
   */
  private wouldMelt(x: number, y: number, z: number, blockLight: (x: number, y: number, z: number) => number): boolean {
    const sim = this.sim;
    return sim.waterEvaporates || blockLight(x, y, z) > 4 || this.meltsIcicle[sim.get(x, y - 1, z)] === 1 || this.meltsIcicle[sim.get(x, y - 2, z)] === 1;
  }
  private transferFluid(s: number, x: number, y: number, z: number, v: number) {
    const sim = this.sim;
    if (v > f(0.17578125)) return;
    if (!this.startPos(s, x, y, z)) return;
    const fa = this.fluidAbove(s, x, y, z); if (!fa || !fa.source) return;
    // (Fluid.dripstoneTransferProbability: water one in about six, lava one in seventeen, compared as a double)
    const p = fa.fluid === WATER ? 0.17578125 : fa.fluid === LAVA ? 0.05859375 : -1; if (p < 0 || v >= p) return;
    const tip = this.findTip(s, x, y, z, 11, false); if (tip === null) return;
    if (this.sb(fa.state) === this.mud && fa.fluid === WATER) {
      // the mud dries to clay (what stands on it is lifted), and a drop shows under the tip
      const clay = sim.blocks.id('clay');
      sim.setBlock(x, fa.y, z, clay, 3);
      sim.pushEntitiesUp?.(x, fa.y, z, fa.state, clay);
      sim.gameEvent?.('block_change', x + 0.5, fa.y + 0.5, z + 0.5, null, clay);
      sim.event(1504, x, tip, z);
      return;
    }
    // PointedDripstoneBlock.findFillableCauldronBelowStalactiteTip: the drop reaches it after 50 ticks and a tick a block
    const cy = this.findVertical(x, tip, z, -1, (t) => this.canDripThrough(t, x, z), (t) => this.takesDrip(t, fa.fluid), 11);
    if (cy === null) return;
    sim.event(1504, x, tip, z);
    sim.scheduleBlockTick(x, cy, z, this.sb(sim.get(x, cy, z)), 50 + tip - cy);
  }
  /** AbstractCauldronBlock.tick: the drop arrives, if a stalactite with water or lava over its root still hangs above */
  cauldronTick(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, tip = this.tipAboveCauldron(x, y, z); if (tip === null) return;
    // (PointedDripstoneBlock.getCauldronFillFluidType: only from a source, 26.4)
    const fa = this.fluidAbove(sim.get(x, tip, z), x, tip, z), fluid = fa && fa.source && (fa.fluid === WATER || fa.fluid === LAVA) ? fa.fluid : NO_FLUID;
    if (fluid === NO_FLUID || !this.takesDrip(s, fluid)) return;
    let ns: number;
    if (this.sb(s) === this.cauldron) ns = b.id(fluid === WATER ? 'water_cauldron' : 'lava_cauldron');
    else { const level = +(b.get(s, 'level') ?? 3); if (level >= 3) return; ns = b.with(s, 'level', String(level + 1)); }
    sim.setBlock(x, y, z, ns, 3);
    sim.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, ns);
    sim.event(fluid === LAVA ? 1046 : 1047, x, y, z);
  }
  /**
   * SpeleothemBlock.canGrow: under its own block (dripstone with a water source over it, sulfur, or packed ice where an icicle
   * would not melt, the piece itself a stalactite)
   */
  private canGrow(blk: number, s: number, x: number, y: number, z: number, blockLight: (x: number, y: number, z: number) => number): boolean {
    const sim = this.sim, above = this.sb(sim.get(x, y + 1, z));
    if (blk === this.pointed) { const fl = sim.info.fluid[sim.get(x, y + 2, z)]; return above === this.dripstoneBlock && (fl & 3) === WATER && (fl & 4) !== 0; }
    if (blk === this.icicle) return above === this.packedIce && !this.wouldMelt(x, y, z, blockLight) && this.isStalactite(s);
    return blk === this.sulfurSpike && above === this.sulfurBlock;
  }
  /**
   * SpeleothemBlock.growStalactiteOrStalagmiteIfPossible: (26.4) a direction picked from getNaturalGrowthDirections, up or
   * down (VERTICAL_DIRECTION's values, up first) and only down for an icicle; getMaxGrowthLength: seven, a sulfur spike two,
   * an icicle four
   */
  private grow(s: number, x: number, y: number, z: number, blockLight: (x: number, y: number, z: number) => number) {
    const sim = this.sim, blk = this.sb(s);
    if (!this.canGrow(blk, s, x, y, z, blockLight)) return;
    const tip = this.findTip(s, x, y, z, blk === this.sulfurSpike ? 2 : blk === this.icicle ? 4 : 7, false); if (tip === null) return;
    const ts = sim.get(x, tip, z);
    if (!this.freeHanging(ts) || !this.canTipGrow(ts, x, tip, z)) return;
    const down = blk === this.icicle ? sim.random.nextIntB(1) === 0 : sim.random.nextIntB(2) === 1;
    if (down) this.growTo(blk, x, tip, z, -1);
    else this.growStalagmiteBelow(blk, x, tip, z);
  }
  /** SpeleothemBlock.canTipGrow: free (no fluid) in front of the tip, or the unmerged tip of one coming the other way */
  private canTipGrow(ts: number, x: number, y: number, z: number): boolean {
    const step = this.dir(ts) === 'up' ? 1 : -1, n = this.sim.get(x, y + step, z);
    if (this.sim.info.fluid[n] !== 0) return false;
    return (this.sim.info.flags[n] & F.AIR) !== 0 || this.unmergedTip(n, step > 0 ? 'down' : 'up', this.sb(ts));
  }
  private unmergedTip(s: number, d: string, blk: number) { return this.isTip(s, false) && this.dir(s) === d && this.sb(s) === blk; }
  /** SpeleothemBlock.grow: into air or water, or meeting the tip coming the other way */
  private growTo(blk: number, x: number, y: number, z: number, step: number) {
    const sim = this.sim, ty = y + step, n = sim.get(x, ty, z);
    // (SpeleothemBlock.shouldMergeTips: icicles do not)
    if (this.unmergedTip(n, step > 0 ? 'down' : 'up', blk) && blk !== this.icicle) {
      // SpeleothemBlock.createMergedTips
      const upTip = this.dir(n) === 'up', stalactite = upTip ? ty + 1 : ty, stalagmite = upTip ? ty : ty - 1;
      this.create(blk, x, stalactite, z, 'down', 'tip_merge'); this.create(blk, x, stalagmite, z, 'up', 'tip_merge');
    } else if ((sim.info.flags[n] & F.AIR) !== 0 || this.sb(n) === this.water) this.create(blk, x, ty, z, step > 0 ? 'up' : 'down', 'tip');
  }
  /** SpeleothemBlock.createSpeleothem */
  private create(blk: number, x: number, y: number, z: number, d: string, thickness: string) {
    // (FluidState.isSourceOfType(WATER): waterlogged in a water source)
    const fl = sim_fluid(this.sim, x, y, z), sim = this.sim, b = sim.blocks, wet = (fl & 3) === WATER && (fl & 4) !== 0;
    sim.setBlock(x, y, z, b.with(b.with(b.with(b.base[blk], 'vertical_direction', d), 'thickness', thickness), 'waterlogged', wet ? 'true' : 'false'), 3);
  }
  /** SpeleothemBlock.growStalagmiteBelow: down from the tip to the first stalagmite tip or footing within ten blocks */
  private growStalagmiteBelow(blk: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks;
    for (let i = 0; i < 10; i++) {
      y--; const s = sim.get(x, y, z);
      if (sim.info.fluid[s] !== 0) return;
      if (this.unmergedTip(s, 'up', blk) && this.canTipGrow(s, x, y, z)) { this.growTo(blk, x, y, z, 1); return; }
      // isValidSpeleothemPlacement for a stalagmite here (and no water under it)
      const probe = b.with(b.base[blk], 'vertical_direction', 'up');
      if (sim.rules.canSurvive(probe, x, y, z, sim) && (sim.info.fluid[sim.get(x, y - 1, z)] & 3) !== WATER) { this.growTo(blk, x, y - 1, z, 1); return; }
      // PointedDripstoneBlock.blocksStalagmiteScan (sulfur spikes look on through anything)
      if (blk === this.pointed && !this.canDripThrough(s, x, z)) return;
    }
  }
  behaviours(): Record<string, Behaviour> {
    return {
      SpeleothemBlock: { tick: (s, x, y, z) => this.tick(s, x, y, z) },
      AbstractCauldronBlock: { tick: (s, x, y, z) => this.cauldronTick(s, x, y, z) },
    };
  }
}
