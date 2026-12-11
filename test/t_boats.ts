// Boats against the real server: boats with nobody in them (on water, falling into it, sliding on ice, carried by a current,
// over bubble columns, bumping into each other), and where every boat is after each tick.
//   npx tsx test/t_boats.ts gen <spec.txt>            write the script (played on the real server by oracle/cmds.sh)
//   npx tsx test/t_boats.ts check <spec.txt> <truth>  play the script on the simulation and compare with <truth>/ents.txt
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Rules } from '../src/gen/feat/rules';
import { ShapeUpdater } from '../src/gen/feat/shape';
import { Sim, Store } from '../src/sim/sim';
import { Boats, type Boat } from '../src/game/boats';

interface Api { set(x: number, y: number, z: number, state: string): void; fill(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, state: string): void; boat(tag: string, x: number, y: number, z: number, motion?: [number, number, number], item?: string, yRot?: number): void; }
interface Scene { name: string; ticks: number; build(a: Api): void; }
const Y0 = 100;
/** a walled pool: stone around, water inside from y 1 to `depth` */
const pool = (a: Api, x0: number, z0: number, x1: number, z1: number, depth: number) => { a.fill(x0, 0, z0, x1, depth + 1, z1, 'stone'); a.fill(x0 + 1, 1, z0 + 1, x1 - 1, depth, z1 - 1, 'water'); };
const scenes: Scene[] = [
  {
    // a pool three deep: a boat on the surface, boats dropped into it, one at the bottom, boats given a push
    name: 'float', ticks: 90,
    build: (a) => {
      pool(a, 0, 0, 24, 14, 3);
      a.boat('surf', 3.5, 3.8888888955116272, 3.5);
      a.boat('drop3', 8.5, 7, 3.5);
      a.boat('drop9', 13.5, 13, 3.5);
      a.boat('sunk', 19.5, 1, 3.5);
      a.boat('glide', 3.5, 3.6, 8.5, [0.4, 0, 0]);
      a.boat('glidez', 12.5, 3.6, 6.5, [0, 0, 0.3], 'spruce_boat', 45);
      a.boat('raft', 19.5, 3.7, 10.5, [-0.2, 0.3, 0.1], 'bamboo_raft', -30);
    },
  },
  {
    // boats sliding on ice, packed ice, blue ice, stone, slime and soul sand; one into a wall
    name: 'ground', ticks: 80,
    build: (a) => {
      a.fill(0, 0, 0, 44, 0, 26, 'stone');
      const strip = (z: number, block: string) => a.fill(0, 0, z - 1, 44, 0, z + 1, block);
      strip(2, 'ice'); a.boat('ice', 2.5, 1, 2.5, [0.6, 0, 0]);
      strip(6, 'packed_ice'); a.boat('packed', 2.5, 1, 6.5, [0.6, 0, 0.02], 'birch_boat', 10);
      strip(10, 'blue_ice'); a.boat('blue', 2.5, 1, 10.5, [1.2, 0, 0]);
      a.boat('stone', 2.5, 1, 14.5, [0.8, 0, 0]);
      strip(18, 'slime_block'); a.boat('slime', 2.5, 1, 18.5, [0.5, 0, 0]);
      strip(22, 'soul_sand'); a.boat('soul', 2.5, 0.875, 22.5, [0.5, 0, 0]);
      // into a wall at the end of an ice strip
      a.fill(20, 1, 1, 20, 2, 3, 'stone'); a.boat('wall', 12.5, 1, 2.5, [0.9, 0, 0.05], 'acacia_boat', 80);
      // on its way down: onto slime (a bounce), honey (none) and a block edge
      a.set(30, 1, 18, 'slime_block'); a.set(31, 1, 18, 'slime_block'); a.set(30, 1, 19, 'slime_block'); a.set(31, 1, 19, 'slime_block');
      a.boat('bounce', 31.0, 8, 19.0);
      a.set(36, 1, 18, 'honey_block'); a.set(37, 1, 18, 'honey_block'); a.set(36, 1, 19, 'honey_block'); a.set(37, 1, 19, 'honey_block');
      a.boat('honey', 37.0, 8, 19.0);
      a.set(40, 1, 22, 'stone'); a.boat('edge', 40.3, 6, 22.2);
    },
  },
  {
    // a channel with a spring at one end: the current carries boats down it; a waterfall into a pool
    name: 'current', ticks: 100,
    build: (a) => {
      a.fill(0, 0, 0, 20, 2, 6, 'stone'); a.fill(1, 1, 1, 19, 2, 5, 'air'); a.fill(1, 1, 1, 1, 1, 5, 'water');
      a.boat('drift', 3.5, 1.2, 3.0);
      // a step down: the water falls a block into a pool
      a.fill(22, 0, 0, 40, 4, 8, 'stone'); a.fill(23, 3, 1, 30, 4, 7, 'air'); a.fill(23, 3, 1, 23, 3, 7, 'water'); a.fill(31, 1, 1, 39, 4, 7, 'air'); a.fill(31, 1, 1, 39, 2, 7, 'water');
      a.boat('fall', 25.5, 3.2, 4.0);
    },
  },
  {
    // bubble columns: up over soul sand, down over magma, under boats on the surface
    name: 'bubbles', ticks: 110,
    build: (a) => {
      pool(a, 0, 0, 14, 6, 4);
      a.fill(2, 0, 2, 4, 0, 4, 'soul_sand'); a.boat('up', 3.5, 4.6, 3.5);
      a.fill(9, 0, 2, 11, 0, 4, 'magma_block'); a.boat('down', 10.5, 4.6, 3.5);
    },
  },
  {
    // boats that meet: head on, from behind on ice, one drifting into one at rest on water
    name: 'meet', ticks: 70,
    build: (a) => {
      a.fill(0, 0, 0, 30, 0, 10, 'stone'); a.fill(0, 0, 0, 30, 0, 4, 'ice');
      a.boat('h1', 3.5, 1, 2.5, [0.5, 0, 0]); a.boat('h2', 15.5, 1, 2.5, [-0.5, 0, 0], 'oak_boat', 180);
      pool(a, 0, 6, 30, 12, 2);
      a.boat('w1', 4.5, 2.6, 9.0, [0.3, 0, 0]); a.boat('w2', 9.5, 2.6, 9.0);
    },
  },
];
const pick = (process.env.SCENES ?? '').split(',').filter((q) => q);
const use = scenes.filter((sc) => !pick.length || pick.some((q) => sc.name.startsWith(q)));
const [mode, specFile, truthDir] = process.argv.slice(2);
const CELL = 48, SETTLE = 60;
type Cmd = { k: 'set' | 'fill' | 'boat'; a: any[] };
const until = new Map<string, number>();
const built = use.map((sc, i) => {
  const ox = 2, oz = 2 + i * CELL, cmds: Cmd[] = [];
  sc.build({
    set: (x, y, z, st) => cmds.push({ k: 'set', a: [ox + x, Y0 + y, oz + z, st] }),
    fill: (x1, y1, z1, x2, y2, z2, st) => cmds.push({ k: 'fill', a: [ox + x1, Y0 + y1, oz + z1, ox + x2, Y0 + y2, oz + z2, st] }),
    boat: (tag, x, y, z, motion, item, yRot) => { cmds.push({ k: 'boat', a: [sc.name + '_' + tag, ox + x, Y0 + y, oz + z, motion ?? [0, 0, 0], item ?? 'oak_boat', yRot ?? 0] }); until.set(sc.name + '_' + tag, sc.ticks); },
  });
  return { sc, cmds };
});
const total = Math.max(...use.map((sc) => sc.ticks));
if (mode === 'gen') {
  const out: string[] = [`# ${use.length} boat scenes, ${total} ticks`, `# area -16 -16 79 ${Math.ceil((use.length * CELL) / 16) * 16 + 15}`];
  // blocks first, time for the water to settle and the bubble columns to form, then the boats, then tick by tick
  for (const { cmds } of built) for (const c of cmds) { if (c.k === 'set') out.push(`set ${c.a.join(' ')}`); else if (c.k === 'fill') out.push(`fill ${c.a.join(' ')}`); }
  out.push(`step ${SETTLE}`);
  const tags: string[] = [];
  const d = (v: number) => (Number.isInteger(v) ? v + '.0d' : v + 'd');
  for (const { cmds } of built) for (const c of cmds) {
    if (c.k !== 'boat') continue;
    const [tag, x, y, z, m, item, yRot] = c.a, n = (v: number) => (Number.isInteger(v) ? v + '.0' : String(v));
    out.push(`cmd summon minecraft:${item} ${n(x)} ${n(y)} ${n(z)} {Tags:["${tag}"],Motion:[${d(m[0])},${d(m[1])},${d(m[2])}],Rotation:[${yRot}f,0f]}`); tags.push(tag);
  }
  for (let t = 0; t <= total; t++) {
    if (t > 0) out.push('step 1');
    for (const tag of tags) out.push(`ent ${tag}`);
  }
  fs.writeFileSync(specFile, out.join('\n') + '\n');
  console.log(`wrote ${out.length} lines, ${tags.length} boats, ${total} ticks`);
} else {
  const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
  const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
  const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
  const rules = new Rules(blocks, info, data.blockTags, data.fluidTags), shapes = new ShapeUpdater(blocks, info, rules);
  const world = new Map<number, number>(), key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (z + 512)) * 512 + (y + 64);
  const store: Store = { get: (x, y, z) => world.get(key(x, y, z)) ?? 0, set: (x, y, z, s) => { world.set(key(x, y, z), s); return true; }, loaded: () => true, ticking: () => true };
  const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  const tagSets = new Map<string, Uint8Array>();
  const boats = new Boats({
    blocks, info, level: { getState: (x, y, z) => sim.get(x, y, z) }, peers: () => [], random: () => 0.5,
    tag: (s, t) => { let set = tagSets.get(t); if (!set) { set = blocks.stateSet(data.blockTags['minecraft:' + t] ?? []); tagSets.set(t, set); } return set[s] === 1; },
  });
  // (Level.getEntityCollisions: the boats are solid to each other)
  info.entityBoxes = (r, out) => boats.collisionBoxes(r, out);
  const parse = (str: string): number => {
    const m = /^(?:minecraft:)?([a-z0-9_]+)(?:\[([^\]]*)\])?$/.exec(str)!; let s = blocks.id(m[1]);
    if (m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); s = blocks.with(s, k, v); }
    return s;
  };
  const place = (x: number, y: number, z: number, s: number) => { const old = sim.get(x, y, z); if (old === s) return; sim.setBlock(x, y, z, s, 2 | 256); sim.updateNeighboursOnBlockSet(x, y, z, old); };
  const step = () => { sim.tick(); boats.tick(); sim.tickBlockEntities(); };
  for (const { cmds } of built) for (const c of cmds) {
    if (c.k === 'set') place(c.a[0], c.a[1], c.a[2], parse(c.a[3]));
    else if (c.k === 'fill') { const [x1, y1, z1, x2, y2, z2, st] = c.a, s = parse(st); for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) place(x, y, z, s); }
  }
  for (let i = 0; i < SETTLE; i++) step();
  const byTag = new Map<string, Boat>();
  for (const { cmds } of built) for (const c of cmds) {
    if (c.k !== 'boat') continue;
    const [tag, x, y, z, m, item, yRot] = c.a as [string, number, number, number, number[], string, number];
    const e = boats.add(item, x, y, z, yRot)!; e.vx = m[0]; e.vy = m[1]; e.vz = m[2]; byTag.set(tag, e);
  }
  const truth = fs.readFileSync(truthDir + '/ents.txt', 'utf8').split('\n').filter((l) => l).map((l) => l.split(' '));
  const at = new Map<string, string[]>(); for (const l of truth) at.set(l[0] + ' ' + l[1], l.slice(2));
  const firstBad = new Map<string, string>(); let checked = 0, worst = 0;
  const tol = +(process.env.TOL ?? 1e-9);
  for (let t = 0; t <= total; t++) {
    if (t > 0) step();
    for (const [tag, e] of byTag) {
      const want = at.get(`${t + SETTLE} ${tag}`); if (!want || t > until.get(tag)!) continue; checked++;
      if (firstBad.has(tag)) continue;
      if (want[0] === 'gone') { if (!e.dead) firstBad.set(tag, `tick ${t}: the game's boat is gone, ours is at ${e.x} ${e.y} ${e.z}`); continue; }
      if (e.dead) { firstBad.set(tag, `tick ${t}: our boat is gone, the game's is at ${want.slice(0, 3).join(' ')}`); continue; }
      const w = want.map(Number), got = [e.x, e.y, e.z, e.vx, e.vy, e.vz, e.yRot];
      let bad = -1; for (let i = 0; i < 7; i++) { const d = Math.abs(w[i] - got[i]); if (i < 6) worst = Math.max(worst, d); if (d > (i === 6 ? 1e-3 : tol) && bad < 0) bad = i; }
      if (bad >= 0) firstBad.set(tag, `tick ${t}: ${['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw'][bad]} game ${w[bad]} ours ${got[bad]}   (game pos ${w.slice(0, 3).join(' ')} motion ${w.slice(3, 6).join(' ')} yaw ${w[6]}; ours pos ${got.slice(0, 3).join(' ')} motion ${got.slice(3, 6).join(' ')} yaw ${got[6]} status ${e.status})`);
    }
  }
  for (const [tag, msg] of firstBad) console.log(`FAIL ${tag}  ${msg}`);
  console.log(`${byTag.size} boats over ${total} ticks: ${checked} samples, ${firstBad.size} differ, largest difference ${worst.toExponential(2)}`);
}
