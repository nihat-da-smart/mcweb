// Block use interactions on synthetic terrain: doors, trapdoors, fence gates, buttons, levers, note blocks, cake.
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
const store: Store = { get: (x, y, z) => world.get(x + ',' + y + ',' + z) ?? (y <= 63 ? stone : 0), set: (x, y, z, s) => { world.set(x + ',' + y + ',' + z, s); return true; }, loaded: () => true, ticking: () => true };
let fails = 0;
const check = (what: string, got: unknown, want: unknown) => { const ok = got === want; if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok ? '' : `: got ${got}, want ${want}`)); };
const st = (name: string, props: Record<string, string> = {}) => { let s = blocks.id(name); for (const k in props) s = blocks.with(s, k, props[k]); return s; };
const fresh = () => { world.clear(); const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n)); const sounds: string[] = []; sim.onSound = (n) => sounds.push(n); return { sim, sounds }; };
const ctx = { facing: 2, emptyHand: true };
{
  const { sim, sounds } = fresh();
  sim.setBlock(0, 64, 0, st('oak_door', { half: 'lower', facing: 'north' }), 11); sim.setBlock(0, 65, 0, st('oak_door', { half: 'upper', facing: 'north' }), 3);
  check('door use result', sim.useBlock(0, 64, 0, ctx), 1);
  check('door lower open', blocks.get(sim.get(0, 64, 0), 'open'), 'true'); check('door upper follows', blocks.get(sim.get(0, 65, 0), 'open'), 'true');
  check('door upper keeps its half', blocks.get(sim.get(0, 65, 0), 'half'), 'upper');
  sim.useBlock(0, 65, 0, ctx);
  check('door closes from the upper half', blocks.get(sim.get(0, 64, 0), 'open'), 'false');
  check('door sounds', sounds.join(','), 'block.wooden_door.open,block.wooden_door.close');
  sim.setBlock(2, 64, 0, st('iron_door', { half: 'lower' }), 11); sim.setBlock(2, 65, 0, st('iron_door', { half: 'upper' }), 3);
  check('iron door ignores hands', sim.useBlock(2, 64, 0, ctx), 0);
  sim.setBlock(0, 63, 0, 0, 3);
  check('door breaks without floor', blocks.name(sim.get(0, 64, 0)) + '/' + blocks.name(sim.get(0, 65, 0)), 'air/air');
}
{
  const { sim, sounds } = fresh();
  sim.setBlock(0, 64, 0, st('oak_fence_gate', { facing: 'south' }), 11);
  sim.useBlock(0, 64, 0, { facing: 2, emptyHand: true });
  check('gate turns away from the player', blocks.get(sim.get(0, 64, 0), 'facing') + ' ' + blocks.get(sim.get(0, 64, 0), 'open'), 'north true');
  sim.useBlock(0, 64, 0, { facing: 2, emptyHand: true });
  check('gate closes', blocks.get(sim.get(0, 64, 0), 'open'), 'false');
  check('gate sounds', sounds.join(','), 'block.fence_gate.open,block.fence_gate.close');
  sim.setBlock(4, 64, 0, st('oak_trapdoor'), 11); sim.useBlock(4, 64, 0, ctx);
  check('trapdoor opens', blocks.get(sim.get(4, 64, 0), 'open'), 'true');
  check('iron trapdoor ignores hands', (sim.setBlock(6, 64, 0, st('iron_trapdoor'), 11), sim.useBlock(6, 64, 0, ctx)), 0);
}
{
  const { sim, sounds } = fresh();
  sim.setBlock(0, 64, 0, st('stone_button', { face: 'floor' }), 11); sim.setBlock(2, 64, 0, st('oak_button', { face: 'floor' }), 11);
  check('button press', sim.useBlock(0, 64, 0, ctx), 1); sim.useBlock(2, 64, 0, ctx);
  check('pressed button consumes', sim.useBlock(0, 64, 0, ctx), 2);
  let stoneT = -1, oakT = -1;
  for (let t = 1; t <= 40; t++) { sim.tick(); if (stoneT < 0 && blocks.get(sim.get(0, 64, 0), 'powered') === 'false') stoneT = t; if (oakT < 0 && blocks.get(sim.get(2, 64, 0), 'powered') === 'false') oakT = t; }
  check('stone button stays 20 ticks', stoneT, 20); check('wooden button stays 30 ticks', oakT, 30);
  check('button sounds', sounds.join(','), 'block.stone_button.click_on,block.wooden_button.click_on,block.stone_button.click_off,block.wooden_button.click_off');
  sim.setBlock(4, 64, 0, st('lever', { face: 'floor' }), 11); sim.useBlock(4, 64, 0, ctx);
  check('lever on', blocks.get(sim.get(4, 64, 0), 'powered'), 'true');
}
{
  const { sim, sounds } = fresh();
  check('note block reads the block below', shapes.noteInstrument(0, 64, 0, sim), 'basedrum');
  sim.setBlock(0, 64, 0, st('note_block', { instrument: 'basedrum' }), 11);
  sim.useBlock(0, 64, 0, ctx);
  check('note cycles', blocks.get(sim.get(0, 64, 0), 'note'), '1'); check('note sound', sounds.join(','), 'block.note_block.basedrum');
  sim.setBlock(0, 63, 0, st('oak_planks'), 3);
  check('instrument follows the block below', blocks.get(sim.get(0, 64, 0), 'instrument'), 'bass');
  sim.setBlock(2, 64, 0, st('cake'), 11); for (let i = 0; i < 6; i++) sim.useBlock(2, 64, 0, ctx);
  check('cake after six bites', blocks.get(sim.get(2, 64, 0), 'bites'), '6'); sim.useBlock(2, 64, 0, ctx);
  check('cake eaten', blocks.name(sim.get(2, 64, 0)), 'air');
  sim.setBlock(4, 64, 0, st('candle', { lit: 'true' }), 11);
  check('candle needs an empty hand', sim.useBlock(4, 64, 0, { facing: 2, emptyHand: false }), 0); sim.useBlock(4, 64, 0, ctx);
  check('candle put out', blocks.get(sim.get(4, 64, 0), 'lit'), 'false');
}
console.log(fails ? fails + ' FAILED' : 'all passed');
