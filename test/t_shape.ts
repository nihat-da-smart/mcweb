// Connecting blocks after neighbour updates: stairs corners, wall sides and posts, fences. Prints states to compare with the game.
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Rules } from '../src/gen/feat/rules';
import { ShapeUpdater } from '../src/gen/feat/shape';
import { Sim, Store } from '../src/sim/sim';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const rules = new Rules(blocks, info, data.blockTags, data.fluidTags), shapes = new ShapeUpdater(blocks, info, rules);
const world = new Map<string, number>(), stone = blocks.id('stone');
const store: Store = { get: (x, y, z) => world.get(x + ',' + y + ',' + z) ?? (y <= 63 ? stone : 0), set: (x, y, z, s) => { world.set(x + ',' + y + ',' + z, s); return true; }, loaded: () => true, ticking: () => true, light: () => 15 };
const fresh = () => { world.clear(); return new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n)); };
const st = (sim: Sim, x: number, y: number, z: number, keys: string[]) => { const s = sim.get(x, y, z), p = blocks.propsOf(s); return blocks.name(s) + '[' + keys.filter((k) => k in p).map((k) => k + '=' + p[k]).join(',') + ']'; };
{
  const sim = fresh(), S = (f: string) => blocks.id('oak_stairs', { facing: f });
  // a stair facing north with a stair facing east behind it (to the north): outer corner; then one in front (south) facing west: inner
  sim.setBlock(0, 64, 0, S('north'), 3); sim.setBlock(0, 64, -1, S('east'), 3);
  console.log('stairs north + east stair behind: ' + st(sim, 0, 64, 0, ['facing', 'shape']) + '  (expected outer_right)');
  sim.setBlock(0, 64, -1, 0, 3); sim.setBlock(0, 64, 1, S('west'), 3);
  console.log('behind removed, west stair in front: ' + st(sim, 0, 64, 0, ['facing', 'shape']) + '  (expected inner_left), the front stair: ' + st(sim, 0, 64, 1, ['facing', 'shape']));
  sim.setBlock(0, 64, 1, 0, 3);
  console.log('front removed: ' + st(sim, 0, 64, 0, ['facing', 'shape']) + '  (expected straight)');
}
{
  const sim = fresh(), W = blocks.id('cobblestone_wall'), K = ['north', 'east', 'south', 'west', 'up'];
  const place = (x: number, y: number, z: number, s: number) => { sim.setBlock(x, y, z, shapes.fromNeighbours(s, x, y, z, sim, null, null), 3); };
  place(0, 64, 0, W); console.log('single wall: ' + st(sim, 0, 64, 0, K) + '  (expected all none, up=true)');
  place(1, 64, 0, W); place(2, 64, 0, W);
  console.log('three walls in a row, the middle one: ' + st(sim, 1, 64, 0, K) + '  (expected east=low, west=low, up=false), an end: ' + st(sim, 0, 64, 0, K));
  place(1, 65, 0, stone);
  console.log('stone on the middle wall: ' + st(sim, 1, 64, 0, K) + '  (expected east=tall, west=tall, up=false)');
  sim.setBlock(1, 65, 0, 0, 3); place(1, 65, 0, blocks.id('torch'));
  console.log('torch on the middle wall: ' + st(sim, 1, 64, 0, K) + '  (expected low sides, up=true)');
  sim.setBlock(1, 65, 0, 0, 3); place(1, 64, 1, W);
  console.log('wall added to the south: ' + st(sim, 1, 64, 0, K) + '  (expected east, south, west low, up=true)');
  place(3, 64, 0, blocks.id('oak_fence')); place(2, 64, -1, blocks.id('glass_pane'));
  console.log('wall next to a fence and a pane: ' + st(sim, 2, 64, 0, K) + ', fence: ' + st(sim, 3, 64, 0, K) + ', pane: ' + st(sim, 2, 64, -1, K) + '  (walls ignore fences, panes connect)');
}
{
  const sim = fresh(), K = ['face', 'facing', 'hanging'];
  sim.setBlock(0, 64, 0, stone, 3); sim.setBlock(1, 64, 0, blocks.id('stone_button', { face: 'wall', facing: 'east' }), 3); sim.setBlock(0, 65, 0, blocks.id('lever', { face: 'floor' }), 3);
  sim.setBlock(0, 63, 5, 0, 3); sim.setBlock(0, 62, 5, blocks.id('lantern', { hanging: 'true' }), 3); sim.setBlock(-1, 64, 0, blocks.id('oak_wall_sign', { facing: 'west' }), 3);
  const before = [st(sim, 1, 64, 0, K), st(sim, 0, 65, 0, K), st(sim, -1, 64, 0, K)].join(' ');
  sim.setBlock(0, 64, 0, 0, 3); for (let i = 0; i < 5; i++) sim.tick();
  console.log('button, lever and wall sign on a stone block: ' + before + ' -> after removing it: ' + [st(sim, 1, 64, 0, K), st(sim, 0, 65, 0, K), st(sim, -1, 64, 0, K)].join(' ') + '  (expected air)');
  world.set('0,63,5', stone); sim.setBlock(0, 63, 5, 0, 3); for (let i = 0; i < 5; i++) sim.tick();
  console.log('hanging lantern after its ceiling block is removed: ' + st(sim, 0, 62, 5, K) + '  (expected air)');
}
