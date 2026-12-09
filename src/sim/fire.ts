// Fire: BaseFireBlock and FireBlock (it ages, spreads to what burns nearby, eats it and goes out), SoulFireBlock, and the
// fire that lava starts (LavaFluid.randomTick). Ported from the game; what burns and how readily comes from its own table.
import type { Sim, Behaviour } from './sim';
import { F } from '../shared/stateinfo';
import type { Axis, PortalShape } from './portalshape';

const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];

export class Fire {
  /** Level.isRaining and isRainingAt (the weather tells) */
  raining: () => boolean = () => false;
  rainingAt: (x: number, y: number, z: number) => boolean = () => false;
  /** ServerLevel.canSpreadFireAround: the game rule fire_spread_radius_around_player */
  canSpread: (x: number, y: number, z: number) => boolean = () => true;
  /** Difficulty.getId: 0 peaceful to 3 hard */
  difficulty: () => number = () => 2;
  /** the environment attribute gameplay/increased_fire_burnout of the place (jungles, swamps and other damp biomes) */
  burnout: (x: number, y: number, z: number) => boolean = () => false;
  private fire: number; private tnt: number;
  constructor(private sim: Sim) { const b = sim.blocks; this.fire = b.has('fire') ? b.block('fire') : -1; this.tnt = b.has('tnt') ? b.block('tnt') : -1; }
  /** BaseFireBlock.getState */
  stateAt(x: number, y: number, z: number): number { return this.sim.rules.fireStateAt(x, y, z, this.sim); }
  private withAge(st: number, age: number): number { const b = this.sim.blocks; return b.stateBlock[st] === this.fire ? b.with(st, 'age', String(age)) : st; }
  /**
   * PortalShape.findEmptyPortalShape where portals can be lit (BaseFireBlock.inPortalDimension: the overworld and the
   * Nether): an empty obsidian frame around the position, along the preferred axis first; null elsewhere
   */
  emptyPortal: ((x: number, y: number, z: number, axis: Axis) => PortalShape | null) | null = null;
  /** BaseFireBlock.canBePlacedAt: air where the fire that belongs there can stay, or inside an empty portal frame */
  canBePlacedAt(x: number, y: number, z: number, facing = -1): boolean {
    const sim = this.sim;
    if (!(sim.info.flags[sim.get(x, y, z)] & F.AIR)) return false;
    return sim.rules.canSurvive(this.stateAt(x, y, z), x, y, z, sim) || this.isPortal(x, y, z, facing);
  }
  /** BaseFireBlock.isPortal: next to a frame block, a frame there to fill (the axis across the way the player faces) */
  private isPortal(x: number, y: number, z: number, facing: number): boolean {
    const sim = this.sim, find = this.emptyPortal;
    if (!find) return false;
    const frame = sim.shapes.portals.frame;
    for (let d = 0; d < 6; d++) {
      if (!frame[sim.get(x + DX[d], y + DY[d], z + DZ[d])]) continue;
      const axis: Axis = facing >= 2 ? (facing < 4 ? 'x' : 'z') : sim.random.nextIntB(2) === 0 ? 'x' : 'z';
      return find(x, y, z, axis) !== null;
    }
    return false;
  }
  /** light a fire at a position (flint and steel, fire charges, lava, lightning) */
  place(x: number, y: number, z: number, flags = 3): boolean { return this.sim.setBlock(x, y, z, this.stateAt(x, y, z), flags); }
  private nearRain(x: number, y: number, z: number): boolean { const r = this.rainingAt; return r(x, y, z) || r(x - 1, y, z) || r(x + 1, y, z) || r(x, y, z - 1) || r(x, y, z + 1); }
  /** FireBlock.getIgniteOdds(level, pos): how readily air catches fire from the blocks around it */
  private igniteOddsAt(x: number, y: number, z: number): number {
    const sim = this.sim, R = sim.rules;
    if (!(sim.info.flags[sim.get(x, y, z)] & F.AIR)) return 0;
    let odds = 0;
    for (let d = 0; d < 6; d++) odds = Math.max(R.igniteOdds(sim.get(x + DX[d], y + DY[d], z + DZ[d])), odds);
    return odds;
  }
  /** FireBlock.checkBurnOut: the block next to a fire burns away, perhaps leaving fire in its place; TNT goes off */
  private checkBurnOut(x: number, y: number, z: number, chance: number, age: number) {
    const sim = this.sim, r = sim.random, old = sim.get(x, y, z), odds = sim.rules.burnOdds(old);
    if (r.nextIntB(chance) >= odds) return;
    if (r.nextIntB(age + 10) < 5 && !this.rainingAt(x, y, z)) sim.setBlock(x, y, z, this.withAge(this.stateAt(x, y, z), Math.min(age + Math.trunc(r.nextIntB(5) / 4), 15)), 3);
    else sim.removeBlock(x, y, z);
    if (sim.blocks.stateBlock[old] === this.tnt && sim.onPrime) sim.onPrime(x, y, z);
  }
  /** FireBlock.tick */
  private tick(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, r = sim.random, R = sim.rules, block = b.stateBlock[s];
    sim.scheduleBlockTick(x, y, z, block, 30 + r.nextIntB(10));
    if (!this.canSpread(x, y, z)) return;
    if (!R.canSurvive(s, x, y, z, sim)) sim.removeBlock(x, y, z);
    const below = sim.get(x, y - 1, z), infini = R.tag('infiniburn_overworld')[below] === 1, age = +b.get(s, 'age')!;
    if (!infini && this.raining() && this.nearRain(x, y, z) && r.nextFloat() < Math.fround(0.2 + age * 0.03)) { sim.removeBlock(x, y, z); return; }
    const newAge = Math.min(15, age + Math.trunc(r.nextIntB(3) / 2));
    if (age !== newAge) sim.setBlock(x, y, z, b.with(s, 'age', String(newAge)), 260);
    if (!infini) {
      if (!R.validFireLocation(x, y, z, sim)) {
        if (((sim.info.sturdy[sim.get(x, y - 1, z)] >> 1) & 1) === 0 || age > 3) sim.removeBlock(x, y, z);
        return;
      }
      if (age === 15 && r.nextIntB(4) === 0 && !R.canBurn(sim.get(x, y - 1, z))) { sim.removeBlock(x, y, z); return; }
    }
    const damp = this.burnout(x, y, z), extra = damp ? -50 : 0;
    this.checkBurnOut(x + 1, y, z, 300 + extra, age); this.checkBurnOut(x - 1, y, z, 300 + extra, age);
    this.checkBurnOut(x, y - 1, z, 250 + extra, age); this.checkBurnOut(x, y + 1, z, 250 + extra, age);
    this.checkBurnOut(x, y, z - 1, 300 + extra, age); this.checkBurnOut(x, y, z + 1, 300 + extra, age);
    const diff = this.difficulty();
    for (let xx = -1; xx <= 1; xx++) for (let zz = -1; zz <= 1; zz++) for (let yy = -1; yy <= 4; yy++) {
      if (xx === 0 && yy === 0 && zz === 0) continue;
      let rate = 100; if (yy > 1) rate += (yy - 1) * 100;
      const tx = x + xx, ty = y + yy, tz = z + zz, ignite = this.igniteOddsAt(tx, ty, tz);
      if (ignite <= 0) continue;
      let odds = Math.trunc((ignite + 40 + diff * 7) / (age + 30));
      if (damp) odds = Math.trunc(odds / 2);
      if (odds > 0 && r.nextIntB(rate) <= odds && (!this.raining() || !this.nearRain(tx, ty, tz))) sim.setBlock(tx, ty, tz, this.withAge(this.stateAt(tx, ty, tz), Math.min(15, age + Math.trunc(r.nextIntB(5) / 4))), 3);
    }
  }
  /** LavaFluid.randomTick: lava sets fire to what burns beside and above it */
  lavaTick(x: number, y: number, z: number) {
    const sim = this.sim, r = sim.random, R = sim.rules, fl = sim.info.flags, air = (s: number) => (fl[s] & F.AIR) !== 0;
    /** BlockState.ignitedByLava */
    const lit = (bx: number, by: number, bz: number) => (fl[sim.get(bx, by, bz)] & F.IGNITED_BY_LAVA) !== 0;
    if (!this.canSpread(x, y, z)) return;
    const passes = r.nextIntB(3);
    if (passes > 0) {
      let tx = x, ty = y, tz = z;
      for (let pass = 0; pass < passes; pass++) {
        tx += r.nextIntB(3) - 1; ty += 1; tz += r.nextIntB(3) - 1;
        if (!sim.store.loaded(tx >> 4, tz >> 4)) return;
        const st = sim.get(tx, ty, tz);
        if (air(st)) { if (lit(tx, ty - 1, tz) || lit(tx, ty + 1, tz) || lit(tx, ty, tz - 1) || lit(tx, ty, tz + 1) || lit(tx - 1, ty, tz) || lit(tx + 1, ty, tz)) { this.place(tx, ty, tz); return; } }
        else if (R.tag('blocks_lava_fire_spread')[st]) return;
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const tx = x + r.nextIntB(3) - 1, tz = z + r.nextIntB(3) - 1;
        if (!sim.store.loaded(tx >> 4, tz >> 4)) return;
        // (the game works the fire out for the burning block's own place, one below where it puts it)
        if (air(sim.get(tx, y + 1, tz)) && lit(tx, y, tz)) sim.setBlock(tx, y + 1, tz, this.stateAt(tx, y, tz), 3);
      }
    }
  }
  behaviours(): Record<string, Behaviour> {
    const sim = this.sim, sb = sim.blocks.stateBlock;
    /** BaseFireBlock.onPlace: a fire in an empty portal frame lights the portal; a fire that cannot stay goes out at once */
    const placed = (s: number, x: number, y: number, z: number, old: number) => {
      if (sb[old] === sb[s]) return;
      const shape = this.emptyPortal ? this.emptyPortal(x, y, z, 'x') : null;
      if (shape) { const p = sim.shapes.portals, st = shape.axis === 'x' ? p.portalX : p.portalZ; for (const [px, py, pz] of p.positions(shape)) sim.setBlock(px, py, pz, st, 18); return; }
      if (!sim.rules.canSurvive(s, x, y, z, sim)) sim.removeBlock(x, y, z);
    };
    return {
      BaseFireBlock: { onPlace: placed },
      FireBlock: {
        onPlace: (s, x, y, z, old) => { placed(s, x, y, z, old); sim.scheduleBlockTick(x, y, z, sb[s], 30 + sim.random.nextIntB(10)); },
        tick: (s, x, y, z) => this.tick(s, x, y, z),
      },
    };
  }
}
