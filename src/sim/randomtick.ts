// Random ticks: the randomTick methods of block classes and ServerLevel.tickPrecipitation.
// The engine picks the positions (three per section that holds randomly ticking blocks, ServerLevel.tickChunk).
import type { Sim } from './sim';
import { F } from '../shared/stateinfo';

/** what the simulation needs to know about light, weather and climate */
export interface Environment {
  /** packed light: sky << 4 | block */
  packedLight(x: number, y: number, z: number): number;
  /** Level.getSkyDarken: 15 minus the dimension's sky light level */
  skyDarken(): number;
  raining(): boolean;
  /** not Biome.warmEnoughToRain at this position */
  coldEnoughToSnow(x: number, y: number, z: number): boolean;
  /** SaplingBlock.advanceTree: next stage, or the tree (growing it needs the feature code, which runs on a worker) */
  advanceTree?(x: number, y: number, z: number, state: number): void;
  /** the biome has precipitation at all */
  hasPrecipitation(x: number, y: number, z: number): boolean;
  /** EnvironmentAttributes.TURTLE_EGG_HATCH_CHANCE now; a young turtle hatched from an egg at a position (the i-th of the clutch) */
  turtleHatchChance?(): number; hatchTurtle?(x: number, y: number, z: number, i: number): void;
  /** NetherPortalBlock.randomTick: the mob side of it (a zombified piglin that may step out of the portal) */
  portalTick?(x: number, y: number, z: number): void;
}
type Fn = (s: number, x: number, y: number, z: number) => void;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
const NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
// Direction.Plane.HORIZONTAL order and the clockwise turn of each direction (indices into DX/DZ)
const HORIZONTAL = [2, 5, 3, 4], CW = [0, 1, 5, 4, 2, 3], CCW = [0, 1, 4, 5, 3, 2], OPP = [1, 0, 3, 2, 5, 4];

export class RandomTicks {
  private table: (Fn | null)[] = [];
  private motion: Uint8Array;
  constructor(private sim: Sim, private env: Environment) {
    this.motion = sim.rules.tag('blocks_motion_in_heightmap');
    this.build();
  }
  /** BlockState.randomTick, then FluidState.randomTick */
  tick(s: number, x: number, y: number, z: number) {
    const fn = this.table[this.sim.blocks.stateBlock[s]];
    if (fn && this.sim.info.flags[s] & F.RANDOM_TICK) fn(s, x, y, z);
  }

  // ---------------- light
  private blockLight(x: number, y: number, z: number) { return this.env.packedLight(x, y, z) & 15; }
  /** LevelReader.getRawBrightness(pos, darken) */
  private raw(x: number, y: number, z: number, darken: number) { const l = this.env.packedLight(x, y, z); return Math.max(l & 15, (l >> 4) - darken); }
  private maxLocalRaw(x: number, y: number, z: number) { return this.raw(x, y, z, this.env.skyDarken()); }
  /** Heightmap MOTION_BLOCKING: y of the first position above the highest block that blocks motion or holds fluid */
  private height(x: number, z: number): number {
    const sim = this.sim, fl = sim.info.fluid;
    for (let y = 319; y >= -64; y--) { const s = sim.get(x, y, z); if (this.motion[s] || fl[s] & 3) return y + 1; }
    return -64;
  }
  private isWater(x: number, y: number, z: number) { return this.sim.rules.fluidIn(this.sim.info.fluid[this.sim.get(x, y, z)], 'water'); }
  /** Level.isRainingAt */
  private rainingAt(x: number, y: number, z: number): boolean {
    if (!this.env.raining()) return false;
    if ((this.env.packedLight(x, y, z) >> 4) < 15 || this.height(x, z) > y) return false;
    return this.env.hasPrecipitation(x, y, z) && !this.env.coldEnoughToSnow(x, y, z);
  }

  // ---------------- precipitation
  /** ServerLevel.tickPrecipitation at a random column: water freezes in cold biomes, snow piles up while it rains */
  precipitation(x: number, z: number) {
    const sim = this.sim, b = sim.blocks, info = sim.info, top = this.height(x, z), by = top - 1;
    // Biome.shouldFreeze(level, below)
    if (this.env.coldEnoughToSnow(x, by, z) && by >= -64 && by < 320 && this.blockLight(x, by, z) < 10) {
      const s = sim.get(x, by, z);
      if (info.fluid[s] === (1 | 4 | (8 << 4)) && b.name(s) === 'water') {
        const surrounded = this.isWater(x - 1, by, z) && this.isWater(x + 1, by, z) && this.isWater(x, by, z - 1) && this.isWater(x, by, z + 1);
        if (!surrounded) sim.setBlock(x, by, z, b.id('ice'), 3);
      }
    }
    if (!this.env.raining()) return;
    // Biome.shouldSnow(level, top): a new layer of snow, or one more on the snow there up to the game rule
    // max_snow_accumulation_height (eight at most)
    const maxH = sim.snowHeight();
    if (maxH > 0 && this.env.hasPrecipitation(x, top, z) && this.env.coldEnoughToSnow(x, top, z) && top >= -64 && top < 320 && this.blockLight(x, top, z) < 10) {
      const s = sim.get(x, top, z), snow = b.id('snow');
      if ((info.flags[s] & F.AIR || b.name(s) === 'snow') && sim.rules.canSurvive(snow, x, top, z, sim)) {
        if (b.name(s) !== 'snow') sim.setBlock(x, top, z, snow, 3);
        else {
          const layers = +(b.get(s, 'layers') ?? 1);
          if (layers < Math.min(maxH, 8)) { const ns = b.with(s, 'layers', String(layers + 1)); sim.pushEntitiesUp?.(x, top, z, s, ns); sim.setBlock(x, top, z, ns, 3); }
        }
      }
    }
    // Block.handlePrecipitation for the block under the rain or snow: cauldrons fill (CauldronBlock, LayeredCauldronBlock)
    if (!this.env.hasPrecipitation(x, by, z)) return;
    const prec = this.env.coldEnoughToSnow(x, by, z) ? 2 : 1, cs = sim.get(x, by, z), cn = b.name(cs);
    const handle = () => sim.random.nextFloat() < (prec === 1 ? 0.05 : 0.1);
    // (GameEvent.BLOCK_CHANGE either way)
    if (cn === 'cauldron') { if (handle()) { sim.setBlock(x, by, z, b.id(prec === 1 ? 'water_cauldron' : 'powder_snow_cauldron'), 3); sim.gameEvent?.('block_change', x + 0.5, by + 0.5, z + 0.5, null); } }
    else if (cn === 'water_cauldron' || cn === 'powder_snow_cauldron') {
      if (handle() && b.get(cs, 'level') !== '3' && prec === (cn === 'water_cauldron' ? 1 : 2)) { const ns = b.with(cs, 'level', String(+b.get(cs, 'level')! + 1)); sim.setBlock(x, by, z, ns, 3); sim.gameEvent?.('block_change', x + 0.5, by + 0.5, z + 0.5, null, ns); }
    }
  }

  /**
   * PitcherCropBlock.grow on its lower half: up to the last of its five stages, with light of 8 or more on it; from the
   * third stage it is two blocks tall and needs the room above (air or its own upper half)
   */
  growPitcher(s: number, x: number, y: number, z: number, increase: number): boolean {
    const sim = this.sim, b = sim.blocks, age = +b.get(s, 'age')!, next = Math.min(age + increase, 4);
    if (!this.canGrowPitcher(s, x, y, z, next)) return false;
    const ns = b.with(s, 'age', String(next));
    sim.setBlock(x, y, z, ns, 2);
    if (next >= 3) sim.setBlock(x, y + 1, z, b.with(ns, 'half', 'upper'), 3);
    return true;
  }
  /** PitcherCropBlock.canGrow */
  canGrowPitcher(s: number, x: number, y: number, z: number, next: number): boolean {
    const sim = this.sim, b = sim.blocks, up = sim.get(x, y + 1, z);
    return +b.get(s, 'age')! < 4 && this.raw(x, y, z, 0) >= 8 && y + 1 < 320 && (next < 3 || (sim.info.flags[up] & F.AIR) !== 0 || b.name(up) === 'pitcher_crop');
  }
  /** LevelReader.getRawBrightness(pos, 0) for the other block code */
  rawBrightness(x: number, y: number, z: number): number { return this.raw(x, y, z, 0); }
  /** BlockState.randomTick of a block (a stem made ripe by bone meal tries for its fruit at once) */
  tickNow(s: number, x: number, y: number, z: number) { const fn = this.table[this.sim.blocks.stateBlock[s]]; if (fn) fn(s, x, y, z); }

  // ---------------- block classes
  private build() {
    const sim = this.sim, b = sim.blocks, info = sim.info, rules = sim.rules, r = sim.random;
    const get = (x: number, y: number, z: number) => sim.get(x, y, z);
    const isAir = (s: number) => (info.flags[s] & F.AIR) !== 0;
    const prop = (s: number, p: string) => +b.get(s, p)!;
    const maxOf = (s: number, p: string) => { const d = b.props[b.stateBlock[s]].find((q) => q[0] === p)!; return d[1].length - 1; };
    const dirt = b.id('dirt'), snowTag = rules.tag('snow'), growsCrops = rules.tag('grows_crops'), maintains = rules.tag('maintains_farmland'), sandTag = rules.tag('sand');
    const overrides = rules.tag('overrides_mushroom_light_requirement');

    // SpreadingSnowyBlock.canStayAlive: LightEngine.getLightDampeningInto(state, above, UP, above.getLightDampening()) < 15
    const canStayAlive = (x: number, y: number, z: number): boolean => {
      const above = get(x, y + 1, z);
      if (b.name(above) === 'snow' && b.get(above, 'layers') === '1') return true;
      const fl = info.fluid[above];
      if ((fl & 3) !== 0 && fl >> 4 === 8) return false;
      return lightThroughTop(above);
    };
    // LightEngine.getLightDampeningInto(state, above, UP, above.getLightDampening()) < 15: some light gets in through the top
    const lightThroughTop = (above: number) => !info.lightFaceFull[above * 6] && info.opacity[above] < 15;
    const spreading: Fn = (s, x, y, z) => {
      if (!canStayAlive(x, y, z)) { sim.setBlock(x, y, z, dirt, 3); return; }
      if (this.maxLocalRaw(x, y + 1, z) < 9) return;
      const def = b.id(b.name(s));
      for (let i = 0; i < 4; i++) {
        const tx = x + r.nextIntB(3) - 1, ty = y + r.nextIntB(5) - 3, tz = z + r.nextIntB(3) - 1;
        if (get(tx, ty, tz) === dirt && canStayAlive(tx, ty, tz) && !rules.fluidIn(info.fluid[get(tx, ty + 1, tz)], 'water')) {
          sim.setBlock(tx, ty, tz, b.with(def, 'snowy', snowTag[get(tx, ty + 1, tz)] ? 'true' : 'false'), 3);
        }
      }
    };
    // CropBlock.getGrowthSpeed
    const growthSpeed = (block: number, x: number, y: number, z: number): number => {
      let speed = 1.0;
      for (let xx = -1; xx <= 1; xx++) for (let zz = -1; zz <= 1; zz++) {
        let bs = 0.0; const s = get(x + xx, y - 1, z + zz);
        if (growsCrops[s]) { bs = 1.0; if (b.hasProp(s, 'moisture') && prop(s, 'moisture') > 0) bs = 3.0; }
        if (xx !== 0 || zz !== 0) bs /= 4.0;
        speed = Math.fround(speed + bs);
      }
      const is = (dx: number, dz: number) => b.stateBlock[get(x + dx, y, z + dz)] === block;
      const horizontal = is(-1, 0) || is(1, 0), vertical = is(0, -1) || is(0, 1);
      if (horizontal && vertical) speed /= 2.0; else if (is(-1, -1) || is(1, -1) || is(1, 1) || is(-1, 1)) speed /= 2.0;
      return speed;
    };
    const growRoll = (block: number, x: number, y: number, z: number) => r.nextIntB(Math.trunc(Math.fround(25.0 / growthSpeed(block, x, y, z))) + 1) === 0;
    const crop: Fn = (s, x, y, z) => {
      if (this.raw(x, y, z, 0) < 9) return;
      const age = prop(s, 'age');
      if (age < maxOf(s, 'age') && growRoll(b.stateBlock[s], x, y, z)) sim.setBlock(x, y, z, b.with(s, 'age', String(age + 1)), 2);
    };
    const stem = (fruit: string, attached: string, support: string): Fn => (s, x, y, z) => {
      if (this.raw(x, y, z, 0) < 9 || !growRoll(b.stateBlock[s], x, y, z)) return;
      const age = prop(s, 'age');
      if (age < 7) { sim.setBlock(x, y, z, b.with(s, 'age', String(age + 1)), 2); return; }
      const d = HORIZONTAL[r.nextIntB(4)], fx = x + DX[d], fz = z + DZ[d];
      if (isAir(get(fx, y, fz)) && rules.tag(support)[get(fx, y - 1, fz)]) {
        sim.setBlock(fx, y, fz, b.id(fruit), 3);
        sim.setBlock(x, y, z, b.id(attached, { facing: NAMES[d] }), 3);
      }
    };
    const ageUp = (max: number, chance: number, needsLight: boolean, event = false): Fn => (s, x, y, z) => {
      const age = prop(s, 'age');
      if (!(age < max && r.nextIntB(chance) === 0 && (!needsLight || this.raw(x, y + 1, z, 0) >= 9))) return;
      const ns = b.with(s, 'age', String(age + 1));
      sim.setBlock(x, y, z, ns, 2);
      // (SweetBerryBushBlock.randomTick: GameEvent.BLOCK_CHANGE)
      if (event) sim.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, ns);
    };
    // BambooStalkBlock.growBamboo
    const growBamboo = (s: number, x: number, y: number, z: number, height: number) => {
      const below = get(x, y - 1, z), two = get(x, y - 2, z), isB = (q: number) => b.name(q) === 'bamboo';
      let leaves = 'none';
      if (height >= 1) {
        if (!isB(below) || b.get(below, 'leaves') === 'none') leaves = 'small';
        else {
          leaves = 'large';
          if (isB(two)) { sim.setBlock(x, y - 1, z, b.with(below, 'leaves', 'small'), 3); sim.setBlock(x, y - 2, z, b.with(two, 'leaves', 'none'), 3); }
        }
      }
      const age = b.get(s, 'age') !== '1' && !isB(two) ? 0 : 1;
      const stage = (height < 11 || !(r.nextFloat() < 0.25)) && height !== 15 ? 0 : 1;
      sim.setBlock(x, y + 1, z, b.id('bamboo', { age: String(age), leaves, stage: String(stage) }), 3);
    };
    // GrowingPlantHeadBlock
    const head = (dir: number, probability: number, canGrowInto: (s: number) => boolean, berries = false): Fn => (s, x, y, z) => {
      if (prop(s, 'age') >= 25 || !(r.nextDouble() < probability)) return;
      const gy = y + DY[dir];
      if (!canGrowInto(get(x, gy, z))) return;
      // getGrowIntoState: the next age (cycling), cave vines roll for berries
      let ns = b.with(s, 'age', String((prop(s, 'age') + 1) % 26));
      if (berries) ns = b.with(ns, 'berries', r.nextFloat() < 0.11 ? 'true' : 'false');
      sim.setBlock(x, gy, z, ns, 3);
    };
    // BlockPos.betweenClosed count of a block in the box used by vines and mushrooms: at most 4 may be found
    const fewNearby = (block: number, x: number, y: number, z: number): boolean => {
      let n = 0;
      for (let dx = -4; dx <= 4; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -4; dz <= 4; dz++) if (b.stateBlock[get(x + dx, y + dy, z + dz)] === block && ++n > 4) return false;
      return true;
    };
    const attach = (x: number, y: number, z: number, dir: number) => rules.multifaceAttach(get(x, y, z), dir);
    const vineDef = b.has('vine') ? b.id('vine') : 0;
    const vine: Fn = (s, x, y, z) => {
      // (the game rule spread_vines, before any roll)
      if (!sim.spreadVines() || r.nextIntB(4) !== 0) return;
      const d = r.nextIntB(6), block = b.stateBlock[s], has = (st: number, dir: number) => b.get(st, NAMES[dir]) === 'true';
      if (d >= 2 && !has(s, d)) {
        if (!fewNearby(block, x, y, z)) return;
        const tx = x + DX[d], tz = z + DZ[d], edge = get(tx, y, tz);
        if (isAir(edge)) {
          const cw = CW[d], ccw = CCW[d], hasCw = has(s, cw), hasCcw = has(s, ccw);
          const cx = tx + DX[cw], cz = tz + DZ[cw], qx = tx + DX[ccw], qz = tz + DZ[ccw], opp = OPP[d];
          if (hasCw && attach(cx, y, cz, cw)) sim.setBlock(tx, y, tz, b.with(vineDef, NAMES[cw], 'true'), 2);
          else if (hasCcw && attach(qx, y, qz, ccw)) sim.setBlock(tx, y, tz, b.with(vineDef, NAMES[ccw], 'true'), 2);
          else if (hasCw && isAir(get(cx, y, cz)) && attach(x + DX[cw], y, z + DZ[cw], opp)) sim.setBlock(cx, y, cz, b.with(vineDef, NAMES[opp], 'true'), 2);
          else if (hasCcw && isAir(get(qx, y, qz)) && attach(x + DX[ccw], y, z + DZ[ccw], opp)) sim.setBlock(qx, y, qz, b.with(vineDef, NAMES[opp], 'true'), 2);
          else if (r.nextFloat() < 0.05 && attach(tx, y + 1, tz, 1)) sim.setBlock(tx, y, tz, b.with(vineDef, 'up', 'true'), 2);
        } else if (attach(tx, y, tz, d)) sim.setBlock(x, y, z, b.with(s, NAMES[d], 'true'), 2);
        return;
      }
      if (d === 1 && y < 319) {
        // canSupportAtFace(UP)
        if (attach(x, y + 1, z, 1)) { sim.setBlock(x, y, z, b.with(s, 'up', 'true'), 2); return; }
        if (isAir(get(x, y + 1, z))) {
          if (!fewNearby(block, x, y, z)) return;
          let above = s;
          for (const h of HORIZONTAL) if (r.nextBoolean() || !attach(x + DX[h], y + 1, z + DZ[h], h)) above = b.with(above, NAMES[h], 'false');
          if (HORIZONTAL.some((h) => has(above, h))) sim.setBlock(x, y + 1, z, above, 2);
          return;
        }
      }
      if (y > -64) {
        const below = get(x, y - 1, z);
        if (isAir(below) || b.stateBlock[below] === block) {
          const before = isAir(below) ? vineDef : below; let after = before;
          for (const h of HORIZONTAL) if (r.nextBoolean() && has(s, h)) after = b.with(after, NAMES[h], 'true');
          if (before !== after && HORIZONTAL.some((h) => has(after, h))) sim.setBlock(x, y - 1, z, after, 2);
        }
      }
    };
    const mushroom: Fn = (s, x, y, z) => {
      if (r.nextIntB(25) !== 0 || !fewNearby(b.stateBlock[s], x, y, z)) return;
      // MushroomBlock.canSpreadTo: an empty block over one that overrides the light, or dark enough over a sturdy centre
      const ok = (px: number, py: number, pz: number) => {
        if (!isAir(get(px, py, pz))) return false;
        const below = get(px, py - 1, pz);
        return overrides[below] === 1 || (this.rawBrightness(px, py, pz) < 13 && ((info.sturdy[below] >> 7) & 1) === 1);
      };
      let px = x, py = y, pz = z;
      let ox = px + r.nextIntB(3) - 1, oy = py + r.nextIntB(2) - r.nextIntB(2), oz = pz + r.nextIntB(3) - 1;
      for (let i = 0; i < 4; i++) {
        if (ok(ox, oy, oz)) { px = ox; py = oy; pz = oz; }
        ox = px + r.nextIntB(3) - 1; oy = py + r.nextIntB(2) - r.nextIntB(2); oz = pz + r.nextIntB(3) - 1;
      }
      if (ok(ox, oy, oz)) sim.setBlock(ox, oy, oz, s, 2);
    };
    const farmland: Fn = (s, x, y, z) => {
      const moisture = prop(s, 'moisture');
      let near = false;
      for (let dx = -4; dx <= 4 && !near; dx++) for (let dy = 0; dy <= 1 && !near; dy++) for (let dz = -4; dz <= 4; dz++) if (this.isWater(x + dx, y + dy, z + dz)) { near = true; break; }
      if (!near && !this.rainingAt(x, y + 1, z)) {
        if (moisture > 0) sim.setBlock(x, y, z, b.with(s, 'moisture', String(moisture - 1)), 2);
        else if (!maintains[get(x, y + 1, z)]) sim.turnToBase(s, x, y, z);
      } else if (moisture < 7) sim.setBlock(x, y, z, b.with(s, 'moisture', '7'), 2);
    };
    const amethystStages = ['small_amethyst_bud', 'medium_amethyst_bud', 'large_amethyst_bud', 'amethyst_cluster'];
    const budding: Fn = (_s, x, y, z) => {
      if (r.nextIntB(5) !== 0) return;
      const d = r.nextIntB(6), gx = x + DX[d], gy = y + DY[d], gz = z + DZ[d], rel = get(gx, gy, gz), fl = info.fluid[rel];
      let next: string | null = null;
      if (isAir(rel) || (b.name(rel) === 'water' && (fl & 3) === 1 && fl >> 4 === 8)) next = amethystStages[0];
      else { const i = amethystStages.indexOf(b.name(rel)); if (i >= 0 && i < 3 && b.get(rel, 'facing') === NAMES[d]) next = amethystStages[i + 1]; }
      if (next) sim.setBlock(gx, gy, gz, b.id(next, { facing: NAMES[d], waterlogged: (fl & 3) === 1 && (fl & 4) !== 0 ? 'true' : 'false' }), 3);
    };
    const byClass: Record<string, Fn> = {
      LeavesBlock: (s, x, y, z) => { if (b.get(s, 'persistent') === 'false' && b.get(s, 'distance') === '7') sim.setBlock(x, y, z, sim.legacyBlock(info.fluid[s]), 3); },
      SpreadingSnowyBlock: spreading,
      // LiquidBlock.randomTick is the fluid's: lava starts fires (LavaFluid.randomTick)
      // (ServerLevel.tickChunk then gives the fluid its own random tick as well, so lava gets two in a row)
      LiquidBlock: (s, x, y, z) => { if ((info.fluid[s] & 3) === 2) { sim.fire.lavaTick(x, y, z); sim.fire.lavaTick(x, y, z); } },
      // RedStoneOreBlock: the glow of ore that was touched goes out
      RedStoneOreBlock: (s, x, y, z) => { if (b.get(s, 'lit') === 'true') sim.setBlock(x, y, z, b.with(s, 'lit', 'false'), 3); },
      BeetrootBlock: (s, x, y, z) => { if (r.nextIntB(3) !== 0) crop(s, x, y, z); },
      // the torchflower crop has two stages and turns into the flower at age 2
      TorchflowerCropBlock: (s, x, y, z) => {
        if (r.nextIntB(3) === 0 || this.raw(x, y, z, 0) < 9 || !growRoll(b.stateBlock[s], x, y, z)) return;
        const age = prop(s, 'age');
        sim.setBlock(x, y, z, age + 1 >= 2 ? b.id('torchflower') : b.with(s, 'age', String(age + 1)), 2);
      },
      CropBlock: crop,
      // EyeblossomBlock.randomTick and FlowerPotBlock.randomTick: open at night, closed by day (the game decides)
      EyeblossomBlock: (s, x, y, z) => this.sim.eyeblossom?.(s, x, y, z, true),
      FlowerPotBlock: (s, x, y, z) => this.sim.eyeblossom?.(s, x, y, z, true),
      SugarCaneBlock: (s, x, y, z) => {
        if (!isAir(get(x, y + 1, z))) return;
        let height = 1; while (b.stateBlock[get(x, y - height, z)] === b.stateBlock[s]) height++;
        if (height >= 3) return;
        const age = prop(s, 'age');
        if (age === 15) { sim.setBlock(x, y + 1, z, b.id('sugar_cane'), 3); sim.setBlock(x, y, z, b.with(s, 'age', '0'), 260); }
        else sim.setBlock(x, y, z, b.with(s, 'age', String(age + 1)), 260);
      },
      CactusBlock: (s, x, y, z) => {
        if (!isAir(get(x, y + 1, z))) return;
        let height = 1; const age = prop(s, 'age'), cactus = b.id('cactus');
        while (b.stateBlock[get(x, y - height, z)] === b.stateBlock[s]) if (++height === 3 && age === 15) return;
        if (age === 8 && rules.canSurvive(cactus, x, y + 1, z, sim)) {
          if (r.nextDouble() <= (height >= 3 ? 0.25 : 0.1) && b.has('cactus_flower')) sim.setBlock(x, y + 1, z, b.id('cactus_flower'), 3);
        } else if (age === 15 && height < 3) { sim.setBlock(x, y + 1, z, cactus, 3); sim.setBlock(x, y, z, b.with(s, 'age', '0'), 260); }
        if (age < 15) sim.setBlock(x, y, z, b.with(s, 'age', String(age + 1)), 260);
      },
      // ChorusFlowerBlock.randomTick: a flower grows up into a column, branches out sideways or dies
      ChorusFlowerBlock: (s, x, y, z) => {
        const plantB = b.has('chorus_plant') ? b.block('chorus_plant') : -1, sb = b.stateBlock, tag = (n: string) => rules.tag(n);
        if (plantB < 0 || !isAir(get(x, y + 1, z)) || y + 1 > sim.maxY) return;
        const age = prop(s, 'age'); if (age >= 5) return;
        const HX = [0, 1, 0, -1], HZ = [-1, 0, 1, 0];
        const emptyAround = (px: number, py: number, pz: number, ignore: number) => { for (let d = 0; d < 4; d++) if (d !== ignore && !isAir(get(px + HX[d], py, pz + HZ[d]))) return false; return true; };
        const plantAt = (px: number, py: number, pz: number) => {
          const st = b.id('chorus_plant'), j = (n: number) => sb[n] === plantB || sb[n] === sb[s], d = get(px, py - 1, pz);
          return b.with(b.with(b.with(b.with(b.with(b.with(st, 'down', String(j(d) || tag('supports_chorus_plant')[d] === 1)), 'up', String(j(get(px, py + 1, pz)))), 'north', String(j(get(px, py, pz - 1)))), 'east', String(j(get(px + 1, py, pz)))), 'south', String(j(get(px, py, pz + 1)))), 'west', String(j(get(px - 1, py, pz))));
        };
        const grown = (px: number, py: number, pz: number, a: number) => { sim.setBlock(px, py, pz, b.with(s, 'age', String(a)), 2); sim.sound('block.chorus_flower.grow', px, py, pz); };
        const dead = () => { sim.setBlock(x, y, z, b.with(s, 'age', '5'), 2); sim.sound('block.chorus_flower.death', x, y, z); };
        let up = false, onSupport = false;
        const below = get(x, y - 1, z);
        if (tag('supports_chorus_flower')[below]) up = true;
        else if (sb[below] === plantB) {
          let height = 1;
          for (let i = 0; i < 4; i++) {
            const t = get(x, y - (height + 1), z);
            if (sb[t] !== plantB) { if (tag('supports_chorus_flower')[t]) onSupport = true; break; }
            height++;
          }
          if (height < 2 || height <= r.nextIntB(onSupport ? 5 : 4)) up = true;
        } else if (isAir(below)) up = true;
        if (up && emptyAround(x, y + 1, z, -1) && isAir(get(x, y + 2, z))) { sim.setBlock(x, y, z, plantAt(x, y, z), 2); grown(x, y + 1, z, age); }
        else if (age < 4) {
          let n = r.nextIntB(4); if (onSupport) n++;
          let branched = false;
          for (let i = 0; i < n; i++) {
            const d = r.nextIntB(4), tx = x + HX[d], tz = z + HZ[d];
            if (isAir(get(tx, y, tz)) && isAir(get(tx, y - 1, tz)) && emptyAround(tx, y, tz, (d + 2) & 3)) { grown(tx, y, tz, age + 1); branched = true; }
          }
          if (branched) sim.setBlock(x, y, z, plantAt(x, y, z), 2); else dead();
        } else dead();
      },
      BambooSaplingBlock: (_s, x, y, z) => { if (r.nextIntB(3) === 0 && isAir(get(x, y + 1, z)) && this.raw(x, y + 1, z, 0) >= 9) sim.setBlock(x, y + 1, z, b.id('bamboo', { leaves: 'small' }), 3); },
      BambooStalkBlock: (s, x, y, z) => {
        if (b.get(s, 'stage') !== '0') return;
        if (r.nextIntB(3) === 0 && isAir(get(x, y + 1, z)) && this.raw(x, y + 1, z, 0) >= 9) {
          let below = 0; while (below < 16 && b.name(get(x, y - below - 1, z)) === 'bamboo') below++;
          if (below + 1 < 16) growBamboo(s, x, y, z, below + 1);
        }
      },
      KelpBlock: head(1, 0.14, (s) => b.name(s) === 'water'),
      CaveVinesBlock: head(0, 0.1, isAir, true),
      WeepingVinesBlock: head(0, 0.1, isAir), TwistingVinesBlock: head(1, 0.1, isAir),
      VineBlock: vine, MushroomBlock: mushroom, FarmlandBlock: farmland,
      // IceBlock.melt: into water, or into nothing where water evaporates
      IceBlock: (s, x, y, z) => {
        if (this.blockLight(x, y, z) <= 11 - info.opacity[s]) return;
        if (sim.waterEvaporates) { sim.setBlock(x, y, z, b.id('air'), 3); return; }
        sim.setBlock(x, y, z, b.id('water'), 3); sim.gameEvent?.('block_destroy', x + 0.5, y + 0.5, z + 0.5, null, s);
      },
      // SnowLayerBlock.randomTick: in block light above 11 it melts away (GameEvent.BLOCK_DESTROY)
      SnowLayerBlock: (s, x, y, z) => { if (this.blockLight(x, y, z) > 11) { sim.setBlock(x, y, z, b.id('air'), 3); sim.gameEvent?.('block_destroy', x + 0.5, y + 0.5, z + 0.5, null, s); } },
      SweetBerryBushBlock: ageUp(3, 5, true, true), CocoaBlock: ageUp(2, 5, false), NetherWartBlock: ageUp(3, 10, false),
      BuddingAmethystBlock: budding,
      // PointedDripstoneBlock and SpeleothemBlock.randomTick: seeping water or lava, and growth
      SpeleothemBlock: (s, x, y, z) => sim.speleothems.randomTick(s, x, y, z, (bx, by, bz) => this.blockLight(bx, by, bz)),
      SaplingBlock: (s, x, y, z) => {
        if (this.maxLocalRaw(x, y + 1, z) >= 9 && r.nextIntB(7) === 0) { if (this.env.advanceTree) this.env.advanceTree(x, y, z, s); else if (b.get(s, 'stage') === '0') sim.setBlock(x, y, z, b.with(s, 'stage', '1'), 260); }
      },
      // TurtleEggBlock.randomTick: by the chance of the hour, an egg on sand cracks; cracked twice, it hatches its young
      TurtleEggBlock: (s, x, y, z) => {
        const chance = this.env.turtleHatchChance?.() ?? 0;
        if (!(chance > 0 && r.nextFloat() < chance) || !sandTag[get(x, y - 1, z)]) return;
        const hatch = prop(s, 'hatch');
        // (GameEvent.BLOCK_CHANGE for a crack, BLOCK_DESTROY for the hatching)
        if (hatch < 2) { sim.sound('entity.turtle.egg_crack', x, y, z, 0.7, 0.9 + r.nextFloat() * 0.2); sim.setBlock(x, y, z, b.with(s, 'hatch', String(hatch + 1)), 2); sim.gameEvent?.('block_change', x + 0.5, y + 0.5, z + 0.5, null, s); return; }
        sim.sound('entity.turtle.egg_hatch', x, y, z, 0.7, 0.9 + r.nextFloat() * 0.2);
        sim.removeBlock(x, y, z);
        sim.gameEvent?.('block_destroy', x + 0.5, y + 0.5, z + 0.5, null, s);
        for (let i = 0; i < prop(s, 'eggs'); i++) { sim.event(2001, x, y, z, s); this.env.hatchTurtle?.(x, y, z, i); }
      },
      // DriedGhastBlock.randomTick: in water, or still damp, it asks for its tick in 5000 ticks (once)
      DriedGhastBlock: (s, x, y, z) => {
        if ((b.get(s, 'waterlogged') === 'true' || prop(s, 'hydration') > 0) && !sim.hasBlockTick(x, y, z)) sim.blockTick(x, y, z, 5000);
      },
      // NyliumBlock.randomTick: covered so that no light gets in through its top, it is netherrack again
      NyliumBlock: (_s, x, y, z) => { if (!lightThroughTop(get(x, y + 1, z))) sim.setBlock(x, y, z, b.id('netherrack'), 3); },
      // PitcherCropBlock.randomTick: a stage, as often as crops around it would grow
      PitcherCropBlock: (s, x, y, z) => { if (growRoll(b.stateBlock[s], x, y, z)) this.growPitcher(s, x, y, z, 1); },
      NetherPortalBlock: (_s, x, y, z) => this.env.portalTick?.(x, y, z),
      // MangrovePropaguleBlock: hanging ones ripen, planted ones grow like saplings (without the light check)
      MangrovePropaguleBlock: (s, x, y, z) => {
        if (b.get(s, 'hanging') !== 'true') { if (r.nextIntB(7) === 0) { if (this.env.advanceTree) this.env.advanceTree(x, y, z, s); else if (b.get(s, 'stage') === '0') sim.setBlock(x, y, z, b.with(s, 'stage', '1'), 260); } }
        else if (b.get(s, 'age') !== '4') sim.setBlock(x, y, z, sim.cycle(s, 'age'), 2);
      },
    };
    // ChangeOverTimeBlock.changeOverTime (WeatheringCopper): about once a day a block of copper asks whether to age a stage;
    // the copper that weathers within four blocks (Manhattan) has its say: one that is younger holds it back, the older ones
    // make it likelier (new copper ages a quarter slower)
    const cu = sim.copper, cuAge = cu.age, sbl = b.stateBlock;
    const weathering: Fn = (s, x, y, z) => {
      if (!(r.nextFloat() < Math.fround(0.05688889))) return;
      const own = cuAge[sbl[s]]; let same = 0, older = 0;
      for (let dx = -4; dx <= 4; dx++) {
        const rx = 4 - Math.abs(dx);
        for (let dy = -rx; dy <= rx; dy++) {
          const rz = rx - Math.abs(dy);
          for (let dz = -rz; dz <= rz; dz++) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            const a = cuAge[sbl[get(x + dx, y + dy, z + dz)]]; if (a < 0) continue;
            if (a < own) return;
            if (a > own) older++; else same++;
          }
        }
      }
      const chance = Math.fround((older + 1) / (older + same + 1)), actual = Math.fround(Math.fround(chance * chance) * (own === 0 ? 0.75 : 1));
      if (r.nextFloat() < actual) { const ns = cu.nextState(s); if (ns >= 0) sim.setBlock(x, y, z, ns, 3); }
    };
    Object.assign(byClass, {
      WeatheringCopperFullBlock: weathering, WeatheringCopperStairBlock: weathering, WeatheringCopperSlabBlock: weathering, WeatheringCopperTrapDoorBlock: weathering,
      WeatheringCopperBarsBlock: weathering, WeatheringCopperChainBlock: weathering, WeatheringLanternBlock: weathering, WeatheringCopperGrateBlock: weathering,
      WeatheringCopperBulbBlock: weathering, WeatheringLightningRodBlock: weathering, WeatheringCopperGolemStatueBlock: weathering,
      // WeatheringCopperDoorBlock: the lower half ages, the upper half follows it (DoorBlock.updateShape)
      WeatheringCopperDoorBlock: (s: number, x: number, y: number, z: number) => { if (b.get(s, 'half') === 'lower') weathering(s, x, y, z); },
      // WeatheringCopperChestBlock: the left half or a single chest, while nobody has it open (the right half takes the change
      // from its partner: CopperChestBlock.updateShape)
      WeatheringCopperChestBlock: (s: number, x: number, y: number, z: number) => { if (b.get(s, 'type') !== 'right' && (sim.openCount?.(x, y, z) ?? 0) === 0) weathering(s, x, y, z); },
    } as Record<string, Fn>);
    const byName: Record<string, Fn> = {
      melon_stem: stem('melon', 'attached_melon_stem', 'supports_melon_stem_fruit'),
      pumpkin_stem: stem('pumpkin', 'attached_pumpkin_stem', 'supports_pumpkin_stem_fruit'),
    };
    for (let i = 0; i < b.names.length; i++) {
      let fn: Fn | null = byName[b.names[i]] ?? null;
      if (!fn) for (const c of info.blockData.get(b.names[i])?.cls ?? []) if (byClass[c]) { fn = byClass[c]; break; }
      this.table.push(fn);
    }
  }
}
