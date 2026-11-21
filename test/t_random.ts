// Random tick behaviour on small synthetic worlds: prints what happened so it can be compared with the game's rules.
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo, F } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Rules } from '../src/gen/feat/rules';
import { ShapeUpdater } from '../src/gen/feat/shape';
import { Sim, Store } from '../src/sim/sim';
import { RandomTicks } from '../src/sim/randomtick';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const rules = new Rules(blocks, info, data.blockTags, data.fluidTags), shapes = new ShapeUpdater(blocks, info, rules);
const world = new Map<string, number>();
let floor = blocks.id('stone'), floorY = 63, blockLight = 0, skyLight = 15;
const store: Store = {
  get: (x, y, z) => world.get(x + ',' + y + ',' + z) ?? (y <= floorY ? floor : 0),
  set: (x, y, z, s) => { world.set(x + ',' + y + ',' + z, s); return true; },
  loaded: () => true, ticking: () => true, light: () => Math.max(blockLight, skyLight),
};
function setup(seed: bigint) {
  world.clear(); floor = blocks.id('stone'); blockLight = 0; skyLight = 15;
  const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(seed));
  const rt = new RandomTicks(sim, { packedLight: () => (skyLight << 4) | blockLight, skyDarken: () => 0, raining: () => false, coldEnoughToSnow: () => false, hasPrecipitation: () => true });
  return { sim, rt };
}
/** game ticks with three random ticks per 16x16x16 section, like ServerLevel.tickChunk, over the box (-8..7, 48..79, -8..7) */
function run(sim: Sim, rt: RandomTicks, ticks: number, each?: (t: number) => boolean | void): number {
  const r = new LegacyRandom(99n);
  for (let t = 1; t <= ticks; t++) {
    sim.tick();
    for (let sec = 0; sec < 2; sec++) for (let i = 0; i < 3; i++) {
      const x = r.nextIntB(16) - 8, y = 48 + sec * 16 + r.nextIntB(16), z = r.nextIntB(16) - 8, s = sim.get(x, y, z);
      if (info.flags[s] & F.RANDOM_TICK) rt.tick(s, x, y, z);
    }
    if (each && each(t)) return t;
  }
  return ticks;
}
const name = (s: number) => { const p = blocks.propsOf(s), k = Object.keys(p).filter((q) => ['age', 'moisture', 'distance', 'stage', 'leaves', 'snowy', 'layers', 'facing', 'berries'].includes(q)); return blocks.name(s) + (k.length ? '(' + k.map((q) => q + '=' + p[q]).join(',') + ')' : ''); };
const column = (sim: Sim, x: number, z: number, y0: number, y1: number) => { const o = []; for (let y = y0; y <= y1; y++) o.push(name(sim.get(x, y, z))); return o.join(' '); };
const count = (sim: Sim, n: string, y0 = 48, y1 = 79) => { let c = 0; for (let x = -8; x < 8; x++) for (let z = -8; z < 8; z++) for (let y = y0; y <= y1; y++) if (blocks.name(sim.get(x, y, z)) === n) c++; return c; };
{
  const { sim, rt } = setup(1n);
  for (let x = -2; x <= 2; x++) for (let y = 66; y <= 68; y++) for (let z = -2; z <= 2; z++) sim.setBlock(x, y, z, blocks.id('oak_leaves', { distance: '7', persistent: 'false' }), 2);
  const n0 = count(sim, 'oak_leaves'); const t = run(sim, rt, 20000, () => count(sim, 'oak_leaves') === 0);
  console.log(`leaves without a log: ${n0} blocks, all gone after ${t} ticks (expected: each decays at its first random tick, about 1365 ticks apart per block)`);
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) sim.setBlock(x, 66, z, blocks.id('oak_leaves', { distance: '7', persistent: 'true' }), 2);
  run(sim, rt, 5000); console.log(`persistent leaves after 5000 ticks: ${count(sim, 'oak_leaves')} of 25`);
}
{
  const { sim, rt } = setup(2n); floor = blocks.id('dirt');
  sim.setBlock(0, 63, 0, blocks.id('grass_block'), 3);
  const seen: string[] = [];
  run(sim, rt, 60000, (t) => { if (t % 15000 === 0) seen.push(t + ': ' + count(sim, 'grass_block', 60, 63)); });
  console.log('grass spreading over a 16x16 dirt floor (grass blocks at 15000 tick steps): ' + seen.join(', '));
  sim.setBlock(0, 64, 0, blocks.id('stone'), 3); sim.setBlock(1, 64, 0, blocks.id('glass'), 3); sim.setBlock(2, 64, 0, blocks.id('oak_slab', { type: 'bottom' }), 3); sim.setBlock(3, 64, 0, blocks.id('oak_slab', { type: 'top' }), 3);
  sim.setBlock(4, 64, 0, blocks.id('snow'), 3);
  // a water source boxed in by glass so that it cannot flow over the other test blocks
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) sim.setBlock(6 + dx, 64, 5 + dz, blocks.id('glass'), 3);
  sim.setBlock(6, 64, 5, blocks.id('water'), 3);
  run(sim, rt, 30000);
  console.log('grass under stone / glass / bottom slab / top slab / snow layer / water: ' + [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [6, 5]].map(([x, z]) => name(sim.get(x, 63, z))).join(' / ') + '  (expected dirt, grass, dirt, grass, snowy grass, dirt)');
}
{
  const { sim, rt } = setup(3n); floor = blocks.id('dirt');
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) sim.setBlock(x, 63, z, blocks.id('farmland'), 3);
  sim.setBlock(0, 63, 0, blocks.id('water'), 3);
  run(sim, rt, 3000);
  console.log('farmland 1 and 4 blocks from water after 3000 ticks: ' + name(sim.get(1, 63, 0)) + ', ' + name(sim.get(4, 63, 4)) + '  (expected moisture 7)');
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (x || z) sim.setBlock(x, 64, z, blocks.id('wheat'), 3);
  const ages: string[] = [];
  const t = run(sim, rt, 200000, (tt) => { if (tt % 10000 === 0) { let sum = 0, n = 0; for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (blocks.name(sim.get(x, 64, z)) === 'wheat') { sum += +blocks.get(sim.get(x, 64, z), 'age')!; n++; } ages.push((sum / n).toFixed(1)); return sum === 7 * n; } });
  console.log(`a full field of wheat on wet farmland: mean age per 10000 ticks ${ages.join(' ')}; all ripe after ${t} ticks`);
  const { sim: s2, rt: r2 } = setup(4n); floor = blocks.id('dirt');
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) s2.setBlock(x, 63, z, blocks.id('farmland'), 3);
  run(s2, r2, 40000);
  console.log('dry farmland with nothing planted after 40000 ticks: ' + count(s2, 'farmland', 63, 63) + ' farmland left of 25 (expected 0)');
}
{
  const { sim, rt } = setup(5n); floor = blocks.id('sand');
  sim.setBlock(1, 63, 0, blocks.id('water'), 3); sim.setBlock(0, 64, 0, blocks.id('sugar_cane'), 3); sim.setBlock(5, 64, 5, blocks.id('cactus'), 3);
  run(sim, rt, 150000);
  console.log('sugar cane: ' + column(sim, 0, 0, 64, 67) + '   cactus: ' + column(sim, 5, 5, 64, 67) + '  (expected three high, then air or a cactus flower)');
}
{
  const { sim, rt } = setup(6n);
  for (let y = 64; y <= 75; y++) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) sim.setBlock(x, y, z, blocks.id('water'), 2);
  sim.setBlock(0, 64, 0, blocks.id('kelp', { age: '0' }), 3);
  run(sim, rt, 150000);
  console.log('kelp in 12 deep water: ' + column(sim, 0, 0, 64, 76));
}
{
  const { sim, rt } = setup(7n); floor = blocks.id('dirt');
  sim.setBlock(0, 63, 0, blocks.id('farmland', { moisture: '7' }), 3); sim.setBlock(1, 63, 0, blocks.id('water'), 3);
  sim.setBlock(0, 64, 0, blocks.id('melon_stem'), 3);
  run(sim, rt, 400000, () => count(sim, 'melon', 64, 64) > 0);
  console.log('melon stem: ' + name(sim.get(0, 64, 0)) + ', melons around it: ' + count(sim, 'melon', 64, 64));
  sim.setBlock(4, 64, 4, blocks.id('bamboo_sapling'), 3);
  run(sim, rt, 300000);
  let h = 0; while (blocks.name(sim.get(4, 65 + h, 4)) === 'bamboo') h++;
  console.log('bamboo height above the sapling after 300000 ticks: ' + h + ', top: ' + name(sim.get(4, 64 + h, 4)) + ' (the game stops between 12 and 16)');
}
{
  const { sim, rt } = setup(8n);
  sim.setBlock(0, 64, 0, blocks.id('ice'), 3); sim.setBlock(2, 64, 0, blocks.id('snow'), 3);
  run(sim, rt, 20000); const cold = name(sim.get(0, 64, 0)) + ', ' + name(sim.get(2, 64, 0));
  blockLight = 12; run(sim, rt, 20000);
  console.log('ice and snow without block light: ' + cold + '; with block light 12: ' + name(sim.get(0, 64, 0)) + ', ' + name(sim.get(2, 64, 0)) + '  (ice melts above 11 minus its opacity, snow above 11)');
}
{
  const { sim, rt } = setup(9n);
  for (let y = 64; y <= 72; y++) sim.setBlock(0, y, 1, blocks.id('stone'), 3);
  sim.setBlock(0, 72, 0, blocks.id('vine', { south: 'true' }), 3);
  run(sim, rt, 300000);
  console.log('vine on a 9 high wall, column below the first vine: ' + column(sim, 0, 0, 64, 72).replace(/vine/g, 'V').replace(/air/g, '.') + '  vines in total: ' + count(sim, 'vine'));
}
