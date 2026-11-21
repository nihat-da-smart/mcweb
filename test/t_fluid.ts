// Fluid behaviour on synthetic terrain (flat floor, pit, ledge): prints the layout so it can be compared with the game by eye.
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
const world = new Map<string, number>();
const stone = blocks.id('stone');
let floorY = 63;
const store: Store = {
  get: (x, y, z) => world.get(x + ',' + y + ',' + z) ?? (y <= floorY ? stone : 0),
  set: (x, y, z, s) => { world.set(x + ',' + y + ',' + z, s); return true; },
  loaded: () => true, ticking: () => true,
};
function show(sim: Sim, y: number, r: number, label: string) {
  console.log(label);
  for (let z = -r; z <= r; z++) {
    let row = '';
    for (let x = -r; x <= r; x++) { const s = sim.get(x, y, z), n = blocks.name(s); row += n === 'water' || n === 'lava' ? (+blocks.get(s, 'level')! >= 8 ? 'F' : blocks.get(s, 'level')) : n === 'air' ? '.' : n === 'stone' ? '#' : n === 'obsidian' ? 'O' : n === 'cobblestone' ? 'C' : n === 'bubble_column' ? 'B' : '?'; }
    console.log(row);
  }
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  sim.setBlock(0, 64, 0, blocks.id('water'), 11);
  for (let i = 0; i < 100; i++) sim.tick();
  show(sim, 64, 8, 'water source on a flat floor after 100 ticks (expect a diamond: levels 1..7)');
  sim.setBlock(0, 64, 0, 0, 3);
  for (let i = 0; i < 200; i++) sim.tick();
  show(sim, 64, 8, 'source removed, 200 ticks later (expect empty)'); console.log('pending', sim.pendingTicks());
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  sim.setBlock(0, 64, 0, blocks.id('lava'), 11);
  for (let i = 0; i < 400; i++) sim.tick();
  show(sim, 64, 5, 'lava source on a flat floor after 400 ticks (expect a diamond: levels 2, 4, 6)');
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  // hole 3 blocks east of the source: water should run only towards it
  world.set('3,63,0', 0);
  sim.setBlock(0, 64, 0, blocks.id('water'), 11);
  for (let i = 0; i < 60; i++) sim.tick();
  show(sim, 64, 5, 'water with a hole 3 east (expect a single stream to the hole)');
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  // two sources with a gap: infinite water
  sim.setBlock(0, 64, 0, blocks.id('water'), 11); sim.setBlock(2, 64, 0, blocks.id('water'), 11);
  for (let i = 0; i < 20; i++) sim.tick();
  show(sim, 64, 3, 'two sources one apart (expect a new source between them)');
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  sim.setBlock(0, 64, 0, blocks.id('lava'), 11);
  for (let i = 0; i < 100; i++) sim.tick();
  sim.setBlock(4, 64, 0, blocks.id('water'), 11);
  for (let i = 0; i < 100; i++) sim.tick();
  show(sim, 64, 6, 'lava then water 4 east (expect cobblestone where flowing lava met water)');
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  world.set('0,63,0', blocks.id('magma_block'));
  for (let y = 64; y < 70; y++) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) world.set(x + ',' + y + ',' + z, blocks.id('water'));
  sim.setBlock(0, 64, 0, 0, 3); sim.setBlock(0, 64, 0, blocks.id('water'), 11);
  for (let i = 0; i < 40; i++) sim.tick();
  let col = ''; for (let y = 64; y < 71; y++) col += blocks.name(sim.get(0, y, 0)) + (blocks.name(sim.get(0, y, 0)) === 'bubble_column' ? '(drag=' + blocks.get(sim.get(0, y, 0), 'drag') + ')' : '') + ' ';
  console.log('water column above magma after re-placing the bottom block:', col);
}
{
  world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  // a sand block placed in the air falls 5 blocks; gravel on top of it follows
  sim.setBlock(0, 69, 0, blocks.id('sand'), 11); sim.setBlock(0, 70, 0, blocks.id('gravel'), 11);
  const log: string[] = [];
  for (let i = 0; i < 40; i++) { sim.tick(); if (sim.entities.length) log.push(sim.entities.map((e) => e.y.toFixed(2)).join('/')); }
  let col = ''; for (let y = 64; y < 72; y++) col += blocks.name(sim.get(0, y, 0)) + ' ';
  console.log('sand placed at y=69 with gravel above, after 40 ticks:', col, '| entity heights per tick:', log.slice(0, 16).join(' '));
  // sand next to a block that is removed: nothing happens until a neighbour update arrives
  sim.setBlock(3, 64, 0, blocks.id('sand'), 11); world.set('3,63,0', 0);
  for (let i = 0; i < 10; i++) sim.tick();
  const before = blocks.name(sim.get(3, 64, 0));
  sim.setBlock(4, 64, 0, blocks.id('stone'), 3);
  for (let i = 0; i < 30; i++) sim.tick();
  console.log('sand over a silently removed floor:', before, '-> after a neighbour update:', blocks.name(sim.get(3, 64, 0)), 'landed at', [63, 62, 61, 60].map((y) => blocks.name(sim.get(3, y, 0))).join(' '));
}
