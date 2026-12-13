// Bone meal: BoneMealItem (on a block from the hand or a dispenser, and the water plants it grows in water) and the
// BonemealableBlock side of every block it works on (isValidBonemealTarget, isBonemealSuccess, performBonemeal), with the
// green specks of growth of level event 1505 (BoneMealItem.addGrowthParticles). What needs the world generation's features
// (grass, moss, nylium, huge mushrooms and fungi) runs on a worker like a growing tree.
import type { Game } from '../engine/game';
import { F } from '../shared/stateinfo';
import type { Core } from '../gen/feat/core';
import { spreadRandom, spreadDir, mfConfig, hasFace, shuffle, type MfConfig } from '../gen/feat/multiface';

type Fn = (s: number, x: number, y: number, z: number) => void | Promise<void>;
interface Handler {
  valid(s: number, x: number, y: number, z: number): boolean;
  /** isBonemealSuccess (always, unless given) */
  success?(s: number, x: number, y: number, z: number): boolean;
  perform: Fn;
  /** BonemealableBlock.Type.NEIGHBOR_SPREADER: the specks spread over the blocks around, above it */
  spreader?: boolean;
}
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
/** Direction.Plane.HORIZONTAL: north, east, south, west */
const HORIZONTAL = [2, 5, 3, 4];
/** the growing plants: which way each grows, its head and body blocks, how many blocks bone meal adds, what it grows into */
const PLANTS: Record<string, { up: boolean; head: string; body: string; water: boolean; vines: boolean }> = {
  kelp: { up: true, head: 'kelp', body: 'kelp_plant', water: true, vines: false },
  weeping_vines: { up: false, head: 'weeping_vines', body: 'weeping_vines_plant', water: false, vines: true },
  twisting_vines: { up: true, head: 'twisting_vines', body: 'twisting_vines_plant', water: false, vines: true },
};

export class Bonemeal {
  private table = new Map<number, Handler | null>();
  private lichen: { D: Core; cfg: MfConfig } | null = null;
  constructor(private g: Game) {}

  // ---------------- the item
  /**
   * BoneMealItem.useOn: the block clicked grows (growCrop), or water in front of a sturdy face grows its plants
   * (growWaterPlant); one bone meal is used up either way, with the vibration and the specks. False when nothing happened.
   */
  use(x: number, y: number, z: number, face: number): boolean {
    const g = this.g, sv = g.survival, st = sv.inv.held!;
    const grew = this.growCrop(x, y, z);
    let at: number[] | null = grew ? [x, y, z] : null;
    if (!grew) {
      const tx = x + DX[face], ty = y + DY[face], tz = z + DZ[face];
      if (!((g.info.sturdy[g.world.getState(x, y, z)] >> face) & 1) || !this.growWaterPlant(tx, ty, tz, face)) return false;
      at = [tx, ty, tz];
    }
    sv.consumeHeld();
    // (ItemStack.causeUseVibration on what is left of the stack: none once the last one is used)
    if (st.count > 0) sv.useVibration(st, 'item_interact_finish');
    this.after(grew, at![0], at![1], at![2]);
    return true;
  }
  /** the dispenser's bone meal (DispenseItemBehavior): growCrop, else growWaterPlant without a clicked face */
  dispense(x: number, y: number, z: number): boolean {
    const grew = this.growCrop(x, y, z);
    if (!grew && !this.growWaterPlant(x, y, z, -1)) return false;
    this.after(grew, x, y, z);
    return true;
  }
  /** level event 1505 once the block is what it grows into (after the worker's work, where there is some) */
  private after(grew: boolean | Promise<void>, x: number, y: number, z: number) {
    if (grew instanceof Promise) grew.then(() => this.growthEvent(x, y, z, 15)); else this.growthEvent(x, y, z, 15);
  }
  /**
   * BoneMealItem.growCrop: a block that bone meal works on, here and now (the roll of isBonemealSuccess may still let
   * nothing happen; the bone meal is used all the same). A promise while a worker works the growth out.
   */
  growCrop(x: number, y: number, z: number): boolean | Promise<void> {
    const s = this.g.world.getState(x, y, z), h = this.handler(s);
    if (!h || !h.valid(s, x, y, z)) return false;
    if (h.success && !h.success(s, x, y, z)) return true;
    return h.perform(s, x, y, z) ?? true;
  }
  /**
   * BoneMealItem.growWaterPlant: in full water, 128 tries a random walk away (none through full blocks) to plant seagrass, or
   * where corals grow from bone meal a coral (a wall fan on the clicked side first) or another of the underwater plants; some
   * seagrass met grows tall
   */
  growWaterPlant(x: number, y: number, z: number, face: number): boolean {
    const g = this.g, w = g.world, b = g.blocks, info = g.info, sim = g.sim, r = sim.random;
    const fullWater = (s: number) => b.name(s) === 'water' && info.fluid[s] >> 4 === 8;
    if (!fullWater(w.getState(x, y, z))) return false;
    const seagrass = b.id('seagrass'), wg = g.worldgen;
    const coralBiomes = new Set<string>(wg.biomeTags?.['minecraft:produces_corals_from_bonemeal'] ?? []);
    const pick = (tag: string): number | null => { const l: string[] = (wg.blockTags?.['minecraft:' + tag] ?? []).filter((n: string) => b.has(n.replace(/^minecraft:/, ''))); return l.length ? b.id(l[r.nextIntB(l.length)].replace(/^minecraft:/, '')) : null; };
    const wallCorals = sim.rules.tag('wall_corals');
    tries: for (let j = 0; j < 128; j++) {
      let tx = x, ty = y, tz = z, grow = seagrass;
      for (let i = 0; i < Math.trunc(j / 16); i++) {
        tx += r.nextIntB(3) - 1; ty += Math.trunc(((r.nextIntB(3) - 1) * r.nextIntB(3)) / 2); tz += r.nextIntB(3) - 1;
        if (info.flags[w.getState(tx, ty, tz)] & F.FULL_COLLISION) continue tries;
      }
      if (coralBiomes.has(g.biomeNameAt(tx, ty, tz))) {
        if (j === 0 && face >= 2) { const c = pick('wall_corals'); if (c !== null) grow = b.hasProp(c, 'facing') ? b.with(c, 'facing', DIRN[face]) : c; }
        else if (r.nextIntB(4) === 0) { const c = pick('underwater_bonemeals'); if (c !== null) grow = c; }
      }
      if (wallCorals[grow] && b.hasProp(grow, 'facing')) for (let d = 0; !sim.rules.canSurvive(grow, tx, ty, tz, sim) && d < 4; d++) grow = b.with(grow, 'facing', DIRN[HORIZONTAL[r.nextIntB(4)]]);
      if (!sim.rules.canSurvive(grow, tx, ty, tz, sim)) continue;
      const here = w.getState(tx, ty, tz);
      if (fullWater(here)) sim.setBlock(tx, ty, tz, grow, 3);
      else if (b.stateBlock[here] === b.stateBlock[seagrass]) {
        const h = this.handler(here);
        if (h && h.valid(here, tx, ty, tz) && r.nextIntB(10) === 0) h.perform(here, tx, ty, tz);
      }
    }
    return true;
  }
  /** BoneMealItem.addGrowthParticles with the sound: specks in the block, spread around above it, or around in water */
  growthEvent(x: number, y: number, z: number, count: number) {
    const g = this.g, s = g.world.getState(x, y, z), h = this.handler(s);
    if (h) { if (h.spreader) this.specks(x, y + 1, z, count * 3, 3, 1, false); else this.g.itemUse.growthParticles(x, y, z, count); }
    else if (g.blocks.name(s) === 'water') this.specks(x, y, z, count * 3, 3, 1, false);
    g.sounds.play('item.bone_meal.use', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
  }
  /** ParticleUtils.spawnParticles with happy villager specks (only over something solid, unless they may float) */
  private specks(x: number, y: number, z: number, count: number, xz: number, ys: number, floating: boolean) {
    const g = this.g, R = Math.random, gs = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    for (let i = 0; i < count; i++) {
      const vx = gs() * 0.02, vy = gs() * 0.02, vz = gs() * 0.02, start = 0.5 - xz;
      const px = x + start + R() * xz * 2, py = y + R() * ys, pz = z + start + R() * xz * 2;
      if (floating || !(g.info.flags[g.world.getState(Math.floor(px), Math.floor(py) - 1, Math.floor(pz))] & F.AIR)) g.effects.spawn('happy_villager', px, py, pz, vx, vy, vz);
    }
  }

  // ---------------- the blocks
  handler(s: number): Handler | null {
    const block = this.g.blocks.stateBlock[s];
    let h = this.table.get(block);
    if (h === undefined) { h = this.make(this.g.blocks.names[block]); this.table.set(block, h); }
    return h;
  }
  private make(name: string): Handler | null {
    const g = this.g, b = g.blocks, info = g.info, sim = g.sim, r = sim.random, w = g.world;
    const is = (c: string) => info.isA(name, c), get = (x: number, y: number, z: number) => w.getState(x, y, z);
    const air = (s: number) => (info.flags[s] & F.AIR) !== 0, inside = (y: number) => y >= -64 && y < 320;
    const age = (s: number) => +b.get(s, 'age')!, maxAge = (s: number) => Math.max(...b.props[b.stateBlock[s]].find((p) => p[0] === 'age')![1].map(Number));
    const set = (x: number, y: number, z: number, s: number, flags = 3) => sim.setBlock(x, y, z, s, flags);
    const survives = (s: number, x: number, y: number, z: number) => sim.rules.canSurvive(s, x, y, z, sim);
    const waterSource = (s: number) => (info.fluid[s] & 7) === 5;
    const pop = (x: number, y: number, z: number) => { const item = info.blockData.get(name)?.item ?? name; g.survival.entities.popResource(x, y, z, { id: item, count: 1 }); };
    // BonemealableBlock.getSpreadableNeighbourPos: an empty side (in this order, or shuffled) where the block could stand
    const spreadSpot = (s: number, x: number, y: number, z: number, shuffled: boolean): number[] | null => {
      const dirs = [...HORIZONTAL]; if (shuffled) shuffle(dirs, r);
      for (const d of dirs) { const nx = x + DX[d], nz = z + DZ[d]; if (air(get(nx, y, nz)) && survives(s, nx, y, nz)) return [nx, y, nz]; }
      return null;
    };
    const spreading = (place: () => number): Handler => ({
      valid: (_s, x, y, z) => spreadSpot(place(), x, y, z, false) !== null,
      perform: (_s, x, y, z) => { const p = spreadSpot(place(), x, y, z, true); if (p) set(p[0], p[1], p[2], place()); },
    });
    // a feature of the world generation placed by a worker; what it wrote goes into the world if the block is still there
    const feature = (id: string, x: number, y: number, z: number, from: [number, number, number, number], flags: number, clear: number[] = []): Promise<void> => {
      const job = w.placeFeature(id, x, y, z, clear);
      if (!job) return Promise.resolve();
      return job.then((res) => {
        if (!res.ok || g.world !== w || get(from[0], from[1], from[2]) !== from[3]) return;
        for (let k = 0; k < clear.length; k += 4) set(clear[k], clear[k + 1], clear[k + 2], clear[k + 3], flags);
        const wr = res.writes; for (let k = 0; k < wr.length; k += 4) set(wr[k], wr[k + 1], wr[k + 2], wr[k + 3], flags);
        if (res.bes?.length) g.survival.blockEntities.fromStructure(res.bes);
      });
    };

    // ---- the crops and their kin
    if (is('CaveVinesBlock') || is('CaveVinesPlantBlock')) return { valid: (s) => b.get(s, 'berries') !== 'true', perform: (s, x, y, z) => { set(x, y, z, b.with(s, 'berries', 'true'), 2); } };
    if (is('CropBlock') && b.hasProp(b.id(name), 'age')) return {
      valid: (s) => age(s) < maxAge(s),
      // getBonemealAgeIncrease: two to five stages, a third of that for beetroots, one for torchflowers
      perform: (s, x, y, z) => { let inc = is('TorchflowerCropBlock') ? 1 : 2 + r.nextIntB(4); if (is('BeetrootBlock')) inc = Math.trunc(inc / 3); set(x, y, z, b.with(s, 'age', String(Math.min(maxAge(s), age(s) + inc))), 2); },
    };
    if (is('PitcherCropBlock')) {
      const lower = (s: number, x: number, y: number, z: number): [number, number] | null => { const l = b.get(s, 'half') === 'lower' ? s : get(x, y - 1, z); return b.name(l) === 'pitcher_crop' && b.get(l, 'half') === 'lower' ? [l, b.get(s, 'half') === 'lower' ? y : y - 1] : null; };
      return {
        valid: (s, x, y, z) => { const l = lower(s, x, y, z); return !!l && g.randomTicks.canGrowPitcher(l[0], x, l[1], z, age(l[0]) + 1); },
        perform: (s, x, y, z) => { const l = lower(s, x, y, z); if (l) g.randomTicks.growPitcher(l[0], x, l[1], z, 1); },
      };
    }
    if (is('StemBlock')) return {
      valid: (s) => age(s) !== 7,
      // (ripe, it tries for its fruit at once: BlockState.randomTick)
      perform: (s, x, y, z) => { const a = Math.min(7, age(s) + 2 + r.nextIntB(4)), ns = b.with(s, 'age', String(a)); set(x, y, z, ns, 2); if (a === 7) g.randomTicks.tickNow(ns, x, y, z); },
    };
    if (is('SweetBerryBushBlock') || is('CocoaBlock') || is('ShelfMushroomBlock')) return { valid: (s) => age(s) < maxAge(s), perform: (s, x, y, z) => { set(x, y, z, b.with(s, 'age', String(age(s) + 1)), 2); } };
    if (is('MangrovePropaguleBlock')) {
      const hanging = (s: number) => b.get(s, 'hanging') === 'true', grown = (s: number) => b.get(s, 'age') === '4';
      return {
        valid: (s) => !hanging(s) || !grown(s),
        success: (s) => (hanging(s) ? !grown(s) : r.nextFloat() < 0.45),
        perform: (s, x, y, z) => { if (hanging(s) && !grown(s)) set(x, y, z, sim.cycle(s, 'age'), 2); else g.trees.advance(x, y, z, s); },
      };
    }
    if (is('SaplingBlock')) return { valid: (s, x, y, z) => g.trees.canGrow(x, y, z, s) && g.trees.minHeightOk(y, s), success: () => r.nextFloat() < 0.45, perform: (s, x, y, z) => g.trees.advance(x, y, z, s) };
    if (name === 'azalea' || name === 'flowering_azalea') return {
      valid: (s, x, y, z) => g.trees.minHeightOk(y, s, 2) && (info.fluid[get(x, y + 1, z)] & 3) === 0,
      success: () => r.nextFloat() < 0.45,
      perform: (s, x, y, z) => g.trees.grow(x, y, z, s),
    };
    if (is('TallGrassBlock')) {
      const grown = b.id(name === 'fern' ? 'large_fern' : 'tall_grass');
      return {
        valid: (_s, x, y, z) => survives(grown, x, y, z) && air(get(x, y + 1, z)) && inside(y + 1),
        // DoublePlantBlock.placeAt
        perform: (_s, x, y, z) => { set(x, y, z, b.with(grown, 'half', 'lower'), 2); set(x, y + 1, z, b.with(grown, 'half', 'upper'), 2); },
      };
    }
    if (is('TallFlowerBlock')) return { valid: () => true, perform: (_s, x, y, z) => pop(x, y, z) };
    if (is('FlowerBedBlock')) return {
      valid: () => true,
      perform: (s, x, y, z) => { const n = +b.get(s, 'flower_amount')!; if (n < 4) set(x, y, z, b.with(s, 'flower_amount', String(n + 1)), 2); else pop(x, y, z); },
    };
    if (is('BushBlock') || is('FireflyBushBlock')) return spreading(() => b.id(name));
    if (is('ShortDryGrassBlock')) return { valid: () => true, perform: (_s, x, y, z) => { set(x, y, z, b.id('tall_dry_grass')); } };
    if (is('TallDryGrassBlock')) return spreading(() => b.id('short_dry_grass'));

    // ---- what spreads over the ground
    if (is('GrassBlock')) return {
      valid: (_s, x, y, z) => air(get(x, y + 1, z)) && inside(y + 1), spreader: true,
      perform: (s, x, y, z) => feature('#grass_bonemeal', x, y, z, [x, y, z, s], 2),
    };
    if (is('BonemealableFeaturePlacerBlock')) {
      const id = name === 'pale_moss_block' ? 'minecraft:pale_moss_patch_bonemeal' : 'minecraft:moss_patch_bonemeal';
      return { valid: (_s, x, y, z) => air(get(x, y + 1, z)), spreader: true, perform: (s, x, y, z) => feature(id, x, y + 1, z, [x, y, z, s], 2) };
    }
    if (is('NyliumBlock')) return {
      valid: (_s, x, y, z) => air(get(x, y + 1, z)) && inside(y + 1), spreader: true,
      perform: (s, x, y, z) => (inside(y + 1) ? feature('minecraft:nylium_bonemeal', x, y + 1, z, [x, y, z, s], 2) : undefined),
    };
    if (is('NetherrackBlock')) {
      const nylium = sim.rules.tag('nylium'), around = (x: number, y: number, z: number, fn: (s: number) => void) => { for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) fn(get(x + dx, y + dy, z + dz)); };
      return {
        valid: (_s, x, y, z) => { if (!(info.flags[get(x, y + 1, z)] & F.SKY_DOWN)) return false; let any = false; around(x, y, z, (s) => { if (nylium[s]) any = true; }); return any; },
        spreader: true,
        // the nylium beside it, red or blue (either at random when both are there)
        perform: (_s, x, y, z) => {
          let red = false, blue = false; around(x, y, z, (s) => { const n = b.name(s); if (n === 'warped_nylium') blue = true; else if (n === 'crimson_nylium') red = true; });
          if (blue && red) set(x, y, z, b.id(r.nextBoolean() ? 'warped_nylium' : 'crimson_nylium')); else if (blue) set(x, y, z, b.id('warped_nylium')); else if (red) set(x, y, z, b.id('crimson_nylium'));
        },
      };
    }
    if (is('RootedDirtBlock')) return { valid: (_s, x, y, z) => air(get(x, y - 1, z)) && inside(y - 1), perform: (_s, x, y, z) => { set(x, y - 1, z, b.id('hanging_roots')); } };
    if (is('MangroveLeavesBlock')) return { valid: (_s, x, y, z) => air(get(x, y - 1, z)), perform: (_s, x, y, z) => { set(x, y - 1, z, b.id('mangrove_propagule', { hanging: 'true', age: '0' }), 2); } };
    if (is('GlowLichenBlock')) return {
      // MultifaceSpreader.canSpreadInAnyDirection from any face, and spreadFromRandomFaceTowardRandomDirection
      valid: (s, x, y, z) => { const l = this.lichenLevel(s); for (let f = 0; f < 6; f++) for (let d = 0; d < 6; d++) if (spreadDir(l.D, l.cfg, s, x, y, z, f, d, false, true)) return true; return false; },
      perform: (s, x, y, z) => {
        const l = this.lichenLevel(s), faces = [0, 1, 2, 3, 4, 5]; shuffle(faces, r);
        for (const f of faces) if (hasFace(l.D, s, f) && spreadRandom(l.D, l.cfg, s, x, y, z, f, r, false)) return;
      },
    };
    if (is('HangingMossBlock')) {
      const tip = (x: number, y: number, z: number) => { let ty = y; while (b.name(get(x, ty - 1, z)) === name) ty--; return ty; };
      return {
        valid: (_s, x, y, z) => { const gy = tip(x, y, z) - 1; return air(get(x, gy, z)) && inside(gy); },
        perform: (s, x, y, z) => { const gy = tip(x, y, z) - 1; if (air(get(x, gy, z))) set(x, gy, z, b.with(s, 'tip', 'true')); },
      };
    }
    if (is('MossyCarpetBlock')) {
      // MossyCarpetBlock.createTopperWithSideChance (every side kept): a carpet over it on the sides it has walls for
      const carpet = b.block(name), topper = (x: number, y: number, z: number): number => {
        const above = get(x, y + 1, z), isCarpet = b.stateBlock[above] === carpet;
        if (!((!isCarpet || b.get(above, 'bottom') !== 'true') && (isCarpet || (info.flags[above] & F.REPLACEABLE)))) return 0;
        const top = sim.shapes.mossyCarpetState(b.with(b.id(name), 'bottom', 'false'), x, y + 1, z, sim, true);
        return HORIZONTAL.some((d) => b.get(top, DIRN[d]) !== 'none') && top !== above ? top : 0;
      };
      return {
        valid: (s, x, y, z) => b.get(s, 'bottom') === 'true' && topper(x, y, z) !== 0,
        perform: (_s, x, y, z) => { const t = topper(x, y, z); if (t) set(x, y + 1, z, t); },
      };
    }

    // ---- water plants
    if (is('SeaPickleBlock')) {
      const corals = sim.rules.tag('coral_blocks');
      return {
        valid: (s, x, y, z) => b.get(s, 'waterlogged') === 'true' && !!corals[get(x, y - 1, z)],
        // more pickles in the water on coral blocks around it (a diamond five wide, two high), and itself four
        perform: (s, x, y, z) => {
          let zSpan = 1, zOff = 0;
          for (let i = 0; i < 5; i++) {
            for (let k = 0; k < zSpan; k++) for (let py = y - 1; py < y + 1; py++) {
              const px = x - 2 + i, pz = z - zOff + k;
              if ((px !== x || py !== y || pz !== z) && r.nextIntB(6) === 0 && b.name(get(px, py, pz)) === 'water' && corals[get(px, py - 1, pz)]) set(px, py, pz, b.id('sea_pickle', { pickles: String(r.nextIntB(4) + 1) }));
            }
            if (i < 2) { zSpan += 2; zOff++; } else { zSpan -= 2; zOff--; }
          }
          set(x, y, z, b.with(s, 'pickles', '4'), 2);
        },
      };
    }
    if (is('SeagrassBlock')) return {
      valid: (_s, x, y, z) => b.name(get(x, y + 1, z)) === 'water',
      perform: (_s, x, y, z) => { const t = b.id('tall_seagrass'); set(x, y, z, b.with(t, 'half', 'lower'), 2); set(x, y + 1, z, b.with(t, 'half', 'upper'), 2); },
    };

    // ---- what grows on (GrowingPlantHeadBlock, and its body that finds the head)
    const plant = Object.values(PLANTS).find((p) => p.head === name || p.body === name);
    if (plant && (is('GrowingPlantHeadBlock') || is('GrowingPlantBodyBlock'))) {
      const dy = plant.up ? 1 : -1, headBlock = b.block(plant.head), bodyBlock = b.block(plant.body);
      const into = (s: number) => (plant.water ? b.name(s) === 'water' : air(s));
      // BlockUtil.getTopConnectedBlock: along the body to the head (none if it ends in something else)
      const headY = (s: number, x: number, y: number, z: number): number | null => {
        if (b.stateBlock[s] === headBlock) return y;
        let hy = y; do hy += dy; while (b.stateBlock[get(x, hy, z)] === bodyBlock);
        return b.stateBlock[get(x, hy, z)] === headBlock ? hy : null;
      };
      // NetherVines.getBlocksToGrowWhenBonemealed: one more each time with a chance shrinking by 0.826; kelp one
      const count = () => { if (!plant.vines) return 1; let p = 1, n = 0; while (r.nextDouble() < p) { p *= 0.826; n++; } return n; };
      return {
        valid: (s, x, y, z) => { const hy = headY(s, x, y, z); return hy !== null && into(get(x, hy + dy, z)) && inside(hy + dy); },
        perform: (s, x, y, z) => {
          const hy = headY(s, x, y, z); if (hy === null) return;
          const head = get(x, hy, z); let fy = hy + dy, next = Math.min(age(head) + 1, 25);
          for (let i = 0, n = count(); i < n && into(get(x, fy, z)) && inside(fy); i++) { set(x, fy, z, b.with(head, 'age', String(next))); fy += dy; next = Math.min(next + 1, 25); }
        },
      };
    }

    // ---- bamboo
    if (is('BambooSaplingBlock')) return { valid: (_s, x, y, z) => air(get(x, y + 1, z)) && inside(y + 1), perform: (_s, x, y, z) => { set(x, y + 1, z, b.id('bamboo', { leaves: 'small' })); } };
    if (is('BambooStalkBlock')) {
      const isB = (s: number) => b.name(s) === 'bamboo';
      const above = (x: number, y: number, z: number) => { let h = 0; while (h < 16 && isB(get(x, y + h + 1, z))) h++; return h; };
      const below = (x: number, y: number, z: number) => { let h = 0; while (h < 16 && isB(get(x, y - h - 1, z))) h++; return h; };
      // BambooStalkBlock.growBamboo: the leaves move up the stalk, a tall one may stop growing
      const grow = (s: number, x: number, y: number, z: number, height: number) => {
        const b1 = get(x, y - 1, z), b2 = get(x, y - 2, z); let leaves = 'none';
        if (height >= 1) {
          if (!isB(b1) || b.get(b1, 'leaves') === 'none') leaves = 'small';
          else { leaves = 'large'; if (isB(b2)) { set(x, y - 1, z, b.with(b1, 'leaves', 'small')); set(x, y - 2, z, b.with(b2, 'leaves', 'none')); } }
        }
        const a = b.get(s, 'age') !== '1' && !isB(b2) ? 0 : 1, stage = (height < 11 || !(r.nextFloat() < 0.25)) && height !== 15 ? 0 : 1;
        set(x, y + 1, z, b.id('bamboo', { age: String(a), leaves, stage: String(stage) }));
      };
      return {
        valid: (_s, x, y, z) => { const ha = above(x, y, z), hb = below(x, y, z), gy = y + ha + 1; return ha + hb + 1 < 16 && b.get(get(x, y + ha, z), 'stage') !== '1' && inside(gy) && air(get(x, gy, z)); },
        perform: (_s, x, y, z) => {
          let ha = above(x, y, z), total = ha + below(x, y, z) + 1;
          for (let i = 0, n = 1 + r.nextIntB(2); i < n; i++) {
            const ty = y + ha, top = get(x, ty, z);
            if (total >= 16 || b.get(top, 'stage') === '1' || !air(get(x, ty + 1, z)) || !inside(ty + 1)) return;
            grow(top, x, ty, z, total); ha++; total++;
          }
        },
      };
    }

    // ---- dripleaves
    const canGrowLeaf = (x: number, y: number, z: number) => { const s = get(x, y, z), n = b.name(s); return inside(y) && (air(s) || n === 'water' || n === 'small_dripleaf'); };
    const leaf = (x: number, y: number, z: number, facing: string, stem: boolean) => set(x, y, z, b.id(stem ? 'big_dripleaf_stem' : 'big_dripleaf', { waterlogged: String(waterSource(get(x, y, z))), facing }));
    if (is('BigDripleafBlock')) return {
      valid: (_s, x, y, z) => canGrowLeaf(x, y + 1, z),
      perform: (s, x, y, z) => { if (!canGrowLeaf(x, y + 1, z)) return; const f = b.get(s, 'facing')!; set(x, y, z, b.id('big_dripleaf_stem', { waterlogged: String(b.get(s, 'waterlogged') === 'true'), facing: f })); leaf(x, y + 1, z, f, false); },
    };
    if (is('BigDripleafStemBlock')) {
      const top = (x: number, y: number, z: number): number | null => { let hy = y; do hy++; while (b.name(get(x, hy, z)) === 'big_dripleaf_stem'); return b.name(get(x, hy, z)) === 'big_dripleaf' ? hy : null; };
      return {
        valid: (_s, x, y, z) => { const hy = top(x, y, z); return hy !== null && canGrowLeaf(x, hy + 1, z); },
        perform: (s, x, y, z) => { const hy = top(x, y, z); if (hy === null) return; const f = b.get(s, 'facing')!; leaf(x, hy, z, f, true); leaf(x, hy + 1, z, f, false); },
      };
    }
    // (26.4: SmallDripleafBlock.hasOtherHalf, a half without its other half does not grow)
    const otherHalf = (s: number, x: number, y: number, z: number) => {
      const lower = b.get(s, 'half') === 'lower', o = get(x, lower ? y + 1 : y - 1, z);
      return b.name(o) === name && b.get(o, 'half') === (lower ? 'upper' : 'lower');
    };
    if (is('SmallDripleafBlock')) return {
      valid: (s, x, y, z) => otherHalf(s, x, y, z),
      // BigDripleafBlock.placeWithRandomHeight from the lower half: a stem two to five tall where there is room, a leaf on top
      perform: (s, x, y, z) => {
        if (!otherHalf(s, x, y, z)) return;
        let by = y, st = s; if (b.get(s, 'half') !== 'lower') { by = y - 1; st = get(x, by, z); if (!otherHalf(st, x, by, z)) return; }
        const f = b.get(st, 'facing')!;
        set(x, by + 1, z, sim.legacyBlock(info.fluid[get(x, by + 1, z)]), 18);
        const want = 2 + r.nextIntB(4); let h = 0;
        while (h < want && canGrowLeaf(x, by + h, z)) h++;
        const leafY = by + h - 1;
        for (let py = by; py < leafY; py++) leaf(x, py, z, f, true);
        leaf(x, leafY, z, f, false);
      },
    };

    // ---- the big growths of mushrooms and fungi (a worker places the feature; the mushroom is lifted out for it)
    if (is('MushroomBlock')) {
      const id = 'minecraft:huge_' + name, def = g.worldgen.features?.[id];
      return {
        valid: (_s, _x, y) => !!def && String(def.type).includes('huge_') && inside(y + 4 + (def.foliage_radius ?? 0)),
        success: () => r.nextFloat() < 0.4,
        perform: (s, x, y, z) => feature(id, x, y, z, [x, y, z, s], 3, [x, y, z, b.id('air')]),
      };
    }
    if (is('NetherFungusBlock')) {
      const kind = name.replace(/_fungus$/, ''), id = 'minecraft:' + kind + '_fungus_planted', base = kind + '_nylium';
      return {
        valid: (_s, x, y, z) => b.name(get(x, y - 1, z)) === base && inside(y + 1),
        success: () => r.nextFloat() < 0.4,
        perform: (s, x, y, z) => feature(id, x, y, z, [x, y, z, s], 3),
      };
    }
    return null;
  }
  /** the live world as the world generation's multiface code expects it (glow lichen spreading) */
  private lichenLevel(s: number): { D: Core; cfg: MfConfig } {
    if (this.lichen && this.lichen.cfg.block === this.g.blocks.stateBlock[s]) return this.lichen;
    const g = this.g, sim = g.sim, info = g.info, b = g.blocks;
    const L = {
      get: (x: number, y: number, z: number) => sim.get(x, y, z),
      // (MultifaceSpreader.DefaultSpreaderConfig.placeBlock: flags 2)
      set: (x: number, y: number, z: number, st: number) => sim.setBlock(x, y, z, st, 2),
      isAir: (st: number) => (info.flags[st] & F.AIR) !== 0, fluid: info.fluid,
      sturdy: (st: number, dir: number, type = 0) => ((info.sturdy[st] >> (type * 6 + dir)) & 1) === 1,
      replaceable: (st: number) => (info.flags[st] & F.REPLACEABLE) !== 0, isSourceWater: (st: number) => (info.fluid[st] & 7) === 5,
      WATER: b.id('water'), markPost: () => {},
    };
    const D = { L, blocks: b, info, rules: sim.rules, tag: (n: string) => sim.rules.tag(n) } as unknown as Core;
    return (this.lichen = { D, cfg: mfConfig(D, b.stateBlock[s]) });
  }
}
