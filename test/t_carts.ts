// Minecarts against the real server: tracks with carts on them, and where every cart is after each tick.
//   npx tsx test/t_carts.ts gen <spec.txt>            write the script (played on the real server by oracle/cmds.sh)
//   npx tsx test/t_carts.ts check <spec.txt> <truth>  play the script on the simulation and compare with <truth>/ents.txt
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Rules } from '../src/gen/feat/rules';
import { ShapeUpdater } from '../src/gen/feat/shape';
import { Sim, Store } from '../src/sim/sim';
import { Carts, CartType } from '../src/game/carts';
import { ItemData } from '../src/shared/itemdata';
import { Items } from '../src/game/items';

interface Api { set(x: number, y: number, z: number, state: string): void; fill(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, state: string): void; cart(tag: string, x: number, y: number, z: number, motion?: [number, number, number], type?: CartType, nbt?: string): void; watch(label: string, x: number, y: number, z: number, state: string): void; }
interface Scene { name: string; ticks: number; build(a: Api): void; }
const Y0 = 100;
const rails = (a: Api, x0: number, x1: number, z: number, block = 'rail', y = 1) => { for (let x = x0; x <= x1; x++) a.set(x, y, z, block); };
const scenes: Scene[] = [
  {
    // straight track: a cart at rest, carts given a push (they slow down), one faster than the speed limit, one that runs off the end
    name: 'flat', ticks: 60,
    build: (a) => {
      a.fill(0, 0, 0, 30, 0, 12, 'stone');
      rails(a, 1, 28, 1); a.cart('rest', 3.5, 1.0625, 1.5);
      rails(a, 1, 28, 3); a.cart('slow', 3.5, 1.0625, 3.5, [0.1, 0, 0]);
      rails(a, 1, 28, 5); a.cart('fast', 3.5, 1.0625, 5.5, [0.4, 0, 0]);
      rails(a, 1, 28, 7); a.cart('toofast', 3.5, 1.0625, 7.5, [1.5, 0, 0]);
      rails(a, 1, 10, 9); a.cart('off', 3.5, 1.0625, 9.5, [0.3, 0, 0]);
      rails(a, 1, 28, 11); a.cart('west', 20.5, 1.0625, 11.5, [-0.25, 0, 0]); a.set(12, 1, 11, 'stone');
    },
  },
  {
    // powered rails: starting against a block, speeding up, braking on unpowered ones; a detector rail on the way
    name: 'powered', ticks: 80,
    build: (a) => {
      a.fill(0, 0, 0, 40, 0, 12, 'stone');
      a.set(1, 1, 1, 'stone'); rails(a, 2, 4, 1, 'powered_rail'); rails(a, 5, 30, 1); a.set(2, 1, 2, 'redstone_block'); a.cart('start', 2.5, 1.0625, 1.5);
      rails(a, 1, 12, 3); rails(a, 13, 15, 3, 'powered_rail'); rails(a, 16, 30, 3); a.cart('brake', 3.5, 1.0625, 3.5, [0.4, 0, 0]);
      rails(a, 1, 8, 5); rails(a, 9, 14, 5, 'powered_rail'); rails(a, 15, 38, 5); a.set(10, 1, 6, 'redstone_block'); a.cart('boost', 3.5, 1.0625, 5.5, [0.1, 0, 0]);
      rails(a, 1, 9, 7); a.set(10, 1, 7, 'detector_rail'); rails(a, 11, 30, 7); a.set(10, 1, 8, 'redstone_wire'); a.cart('detect', 3.5, 1.0625, 7.5, [0.3, 0, 0]); a.watch('det', 10, 1, 7, 'detector_rail[powered=true]'); a.watch('wire', 10, 1, 8, 'redstone_wire[power=15]');
      // a detector rail that switches the powered rails behind it on
      rails(a, 1, 6, 9); a.set(7, 1, 9, 'detector_rail'); rails(a, 8, 12, 9, 'powered_rail'); rails(a, 13, 34, 9); a.cart('self', 3.5, 1.0625, 9.5, [0.2, 0, 0]); a.watch('selfp', 8, 1, 9, 'powered_rail[powered=true]');
      // north to south
      for (let z = 1; z <= 11; z++) a.set(36, 1, z, z <= 3 ? 'powered_rail' : 'rail'); a.set(36, 1, 0, 'stone'); a.set(37, 1, 1, 'redstone_block'); a.cart('south', 36.5, 1.0625, 1.5);
    },
  },
  {
    // slopes and bends
    name: 'shapes', ticks: 90,
    build: (a) => {
      a.fill(0, 0, 0, 40, 0, 24, 'stone');
      // up a slope and down again
      for (let i = 0; i < 4; i++) { a.fill(8 + i, 1, 1, 8 + i, 1 + i, 1, 'stone'); a.fill(16 - i, 1, 1, 16 - i, 1 + i, 1, 'stone'); }
      a.fill(12, 1, 1, 12, 4, 1, 'stone');
      rails(a, 1, 7, 1); for (let i = 0; i < 4; i++) { a.set(8 + i, 2 + i, 1, 'rail'); a.set(16 - i, 2 + i, 1, 'rail'); } a.set(12, 5, 1, 'rail'); rails(a, 17, 30, 1);
      a.cart('hill', 2.5, 1.0625, 1.5, [0.4, 0, 0]);
      // a cart that starts on a slope rolls down
      for (let i = 0; i < 5; i++) a.fill(20 + i, 1, 4, 20 + i, 1 + i, 4, 'stone');
      rails(a, 5, 19, 4); for (let i = 0; i < 5; i++) a.set(20 + i, 2 + i, 4, 'rail');
      a.cart('roll', 23.5, 5.5625, 4.5);
      // bends: a ring, and an S
      for (const [x, z] of [[2, 8], [3, 8], [4, 8], [5, 8], [5, 9], [5, 10], [5, 11], [4, 11], [3, 11], [2, 11], [2, 10], [2, 9]]) a.set(x, 1, z, 'rail');
      a.cart('ring', 3.5, 1.0625, 8.5, [0.3, 0, 0]);
      for (const [x, z] of [[10, 8], [11, 8], [12, 8], [13, 8], [13, 9], [13, 10], [14, 10], [15, 10], [16, 10], [16, 11], [16, 12], [16, 13], [16, 14]]) a.set(x, 1, z, 'rail');
      a.cart('ess', 10.5, 1.0625, 8.5, [0.35, 0, 0]);
      // north-south slope
      for (let i = 0; i < 3; i++) a.fill(30, 1, 10 + i, 30, 1 + i, 10 + i, 'stone');
      for (let z = 4; z <= 9; z++) a.set(30, 1, z, 'rail'); for (let i = 0; i < 3; i++) a.set(30, 2 + i, 10 + i, 'rail');
      a.cart('nsroll', 30.5, 4.5625, 12.5);
    },
  },
  {
    // carts that meet: head on, from behind, one at rest; a cart that drops off a ledge and one that lands beside the track
    name: 'meet', ticks: 70,
    build: (a) => {
      a.fill(0, 0, 0, 40, 0, 16, 'stone');
      rails(a, 1, 28, 1); a.cart('a1', 4.5, 1.0625, 1.5, [0.3, 0, 0]); a.cart('a2', 14.5, 1.0625, 1.5);
      rails(a, 1, 28, 3); a.cart('b1', 4.5, 1.0625, 3.5, [0.3, 0, 0]); a.cart('b2', 20.5, 1.0625, 3.5, [-0.3, 0, 0]);
      rails(a, 1, 28, 5); a.cart('c1', 4.5, 1.0625, 5.5, [0.4, 0, 0]); a.cart('c2', 8.5, 1.0625, 5.5, [0.1, 0, 0]);
      rails(a, 1, 28, 7); a.cart('d1', 4.5, 1.0625, 7.5, [0.2, 0, 0]); a.cart('d2', 6.0, 1.0625, 7.5); a.cart('d3', 7.5, 1.0625, 7.5);
      // off a ledge: the track ends in the air three blocks up
      a.fill(1, 1, 10, 8, 3, 10, 'stone'); rails(a, 1, 8, 10, 'rail', 4); a.cart('drop', 3.5, 4.0625, 10.5, [0.35, 0, 0]);
      // a cart on plain ground with a push, and one in the air
      a.cart('ground', 20.5, 1, 10.5, [0.3, 0, 0.1]); a.cart('air', 26.5, 4, 12.5, [0.1, 0, 0]);
      // a bend met from the side: two carts into a junction
      for (const [x, z] of [[30, 13], [31, 13], [32, 13], [33, 13], [34, 13], [32, 12], [32, 11], [32, 10]]) a.set(x, 1, z, 'rail');
      a.cart('j1', 30.5, 1.0625, 13.5, [0.3, 0, 0]); a.cart('j2', 32.5, 1.0625, 10.5, [0, 0, 0.3]);
    },
  },
  {
    // three carts in a row; a cart against a wall; carts that carry things (the fuller, the sooner they stop); a furnace cart under steam
    name: 'kinds', ticks: 80,
    build: (a) => {
      a.fill(0, 0, 0, 40, 0, 26, 'stone');
      rails(a, 1, 28, 1); a.cart('d1', 4.5, 1.0625, 1.5, [0.2, 0, 0]); a.cart('d2', 6.0, 1.0625, 1.5); a.cart('d3', 7.5, 1.0625, 1.5);
      rails(a, 1, 12, 3); a.set(13, 1, 3, 'stone'); a.cart('wall', 4.5, 1.0625, 3.5, [0.4, 0, 0]);
      const stack = (n: number, count = 64) => `Items:[${Array.from({ length: n }, (_, i) => `{Slot:${i}b,id:"minecraft:stone",count:${count}}`).join(',')}]`;
      rails(a, 1, 28, 5); a.cart('chest0', 3.5, 1.0625, 5.5, [0.4, 0, 0], 'chest_minecart');
      rails(a, 1, 28, 7); a.cart('chest9', 3.5, 1.0625, 7.5, [0.4, 0, 0], 'chest_minecart', stack(9));
      rails(a, 1, 28, 9); a.cart('chest27', 3.5, 1.0625, 9.5, [0.4, 0, 0], 'chest_minecart', stack(27));
      rails(a, 1, 28, 11); a.cart('hopper1', 3.5, 1.0625, 11.5, [0.4, 0, 0], 'hopper_minecart', stack(1, 1));
      rails(a, 1, 28, 13); a.cart('tnt', 3.5, 1.0625, 13.5, [0.4, 0, 0], 'tnt_minecart');
      rails(a, 1, 28, 15); a.cart('cold', 3.5, 1.0625, 15.5, [0.4, 0, 0], 'furnace_minecart');
      rails(a, 1, 38, 17); a.cart('steam', 3.5, 1.0625, 17.5, [0, 0, 0], 'furnace_minecart', 'Fuel:3600s,PushX:1.0d,PushZ:0.0d');
      // a furnace cart that pushes an ordinary one, and one that pulls round a bend
      rails(a, 1, 38, 19); a.cart('loco', 3.5, 1.0625, 19.5, [0, 0, 0], 'furnace_minecart', 'Fuel:3600s,PushX:1.0d,PushZ:0.0d'); a.cart('wagon', 5.5, 1.0625, 19.5);
      for (const [x, z] of [[2, 22], [3, 22], [4, 22], [5, 22], [6, 22], [6, 23], [6, 24], [6, 25]]) a.set(x, 1, z, 'rail');
      a.cart('bend', 2.5, 1.0625, 22.5, [0, 0, 0], 'furnace_minecart', 'Fuel:3600s,PushX:1.0d,PushZ:0.0d');
      // TNT on an activator rail: primed, gone eighty ticks later (the test stops before); a detector rail read by a comparator
      rails(a, 12, 20, 22); a.set(15, 1, 22, 'activator_rail'); a.set(15, 1, 23, 'redstone_block'); a.cart('boom', 12.5, 1.0625, 22.5, [0.3, 0, 0], 'tnt_minecart');
      rails(a, 22, 30, 24); a.set(26, 1, 24, 'detector_rail'); a.set(26, 1, 25, 'comparator[facing=north]'); a.set(26, 1, 26, 'redstone_wire');
      a.cart('read', 26.5, 1.0625, 24.5, [0, 0, 0], 'chest_minecart', stack(14)); a.watch('cmp7', 26, 1, 26, 'redstone_wire[power=8]'); a.watch('cmpon', 26, 1, 25, 'comparator[powered=true]');
    },
  },
  {
    // powered rails on slopes (up with power, held without), a zigzag at speed, a crossing, rails that end at a drop
    name: 'more', ticks: 100,
    build: (a) => {
      a.fill(0, 0, 0, 44, 0, 30, 'stone');
      for (let i = 0; i < 6; i++) a.fill(6 + i, 1, 1, 6 + i, 1 + i, 1, 'stone');
      rails(a, 1, 5, 1, 'powered_rail'); for (let i = 0; i < 6; i++) a.set(6 + i, 2 + i, 1, 'powered_rail'); a.fill(12, 1, 1, 20, 6, 1, 'stone'); for (let x = 12; x <= 20; x++) a.set(x, 7, 1, 'rail');
      a.set(0, 1, 1, 'stone'); a.set(1, 1, 2, 'redstone_block'); a.set(8, 3, 2, 'redstone_block'); a.set(8, 2, 2, 'stone'); a.set(8, 1, 2, 'stone');
      a.cart('climb', 1.5, 1.0625, 1.5);
      // an unpowered powered rail on a slope holds a cart that is put on it; a plain slope lets it go
      for (let i = 0; i < 4; i++) a.fill(26 + i, 1, 1, 26 + i, 1 + i, 1, 'stone');
      rails(a, 22, 25, 1); for (let i = 0; i < 4; i++) a.set(26 + i, 2 + i, 1, i === 2 ? 'powered_rail' : 'rail');
      a.cart('held', 28.5, 4.5625, 1.5); a.cart('above', 29.5, 5.5625, 1.5);
      // a zigzag: diagonal travel
      { let x = 2, z = 5; const pts: [number, number][] = []; for (let i = 0; i < 12; i++) { pts.push([x, z]); if (i % 2 === 0) x++; else z++; } for (const [px, pz] of pts) a.set(px, 1, pz, 'rail'); }
      a.cart('zig', 2.5, 1.0625, 5.5, [0.4, 0, 0]);
      // a crossing: the cart goes straight over
      rails(a, 14, 26, 8); for (let z = 5; z <= 11; z++) a.set(20, 1, z, 'rail');
      a.cart('cross', 15.5, 1.0625, 8.5, [0.35, 0, 0]); a.cart('crossns', 20.5, 1.0625, 5.5, [0, 0, 0.05]);
      // a long powered straight: top speed; then plain rails until it stands
      rails(a, 1, 16, 14, 'powered_rail'); a.set(0, 1, 14, 'stone'); for (const x of [1, 9, 16]) a.set(x, 1, 15, 'redstone_block'); rails(a, 17, 43, 14);
      a.cart('top', 1.5, 1.0625, 14.5);
      // down a slope onto flat rails and into a wall; down a slope with nothing at the bottom
      for (let i = 0; i < 5; i++) a.fill(1 + i, 1, 18, 1 + i, 5 - i, 18, 'stone');
      for (let i = 0; i < 5; i++) a.set(1 + i, 6 - i, 18, 'rail'); rails(a, 6, 14, 18); a.set(15, 1, 18, 'stone');
      a.cart('down', 1.5, 6.5625, 18.5, [0.05, 0, 0]);
      for (let i = 0; i < 4; i++) a.fill(20 + i, 1, 18, 20 + i, 4 - i, 18, 'stone');
      for (let i = 0; i < 4; i++) a.set(20 + i, 5 - i, 18, 'rail');
      a.cart('ramp', 20.5, 5.5625, 18.5, [0.05, 0, 0]);
      // a cart pushed onto a bend from the wrong side, and two carts side by side on neighbouring tracks
      for (const [x, z] of [[30, 20], [31, 20], [32, 20], [32, 21], [32, 22]]) a.set(x, 1, z, 'rail'); a.set(33, 1, 20, 'rail'); a.set(34, 1, 20, 'rail');
      a.cart('side', 34.5, 1.0625, 20.5, [-0.3, 0, 0]);
      rails(a, 1, 20, 24); rails(a, 1, 20, 25); a.cart('p1', 3.5, 1.0625, 24.5, [0.3, 0, 0]); a.cart('p2', 3.5, 1.0625, 25.5, [0.2, 0, 0]);
      // an activator rail under an ordinary cart, a detector rail that powers the rail it stands on next
      rails(a, 24, 40, 24); a.set(30, 1, 24, 'activator_rail'); a.set(30, 1, 25, 'redstone_block'); a.cart('act', 25.5, 1.0625, 24.5, [0.3, 0, 0]);
      rails(a, 24, 27, 27); a.set(28, 1, 27, 'detector_rail'); a.set(29, 1, 27, 'detector_rail'); rails(a, 30, 34, 27, 'powered_rail'); rails(a, 35, 42, 27);
      a.cart('chain', 25.5, 1.0625, 27.5, [0.15, 0, 0]); a.watch('chainp', 34, 1, 27, 'powered_rail[powered=true]');
    },
  },
];
const pick = (process.env.SCENES ?? '').split(',').filter((q) => q);
const use = scenes.filter((sc) => !pick.length || pick.some((q) => sc.name.startsWith(q)));
const [mode, specFile, truthDir] = process.argv.slice(2);
const CELL = 48;
type Cmd = { k: 'set' | 'fill' | 'cart' | 'watch'; a: any[] };
/** a scene is compared for its own number of ticks (what happens to it after that is not its subject) */
const until = new Map<string, number>();
const built = use.map((sc, i) => {
  const ox = 2, oz = 2 + i * CELL, cmds: Cmd[] = [];
  sc.build({
    set: (x, y, z, st) => cmds.push({ k: 'set', a: [ox + x, Y0 + y, oz + z, st] }),
    fill: (x1, y1, z1, x2, y2, z2, st) => cmds.push({ k: 'fill', a: [ox + x1, Y0 + y1, oz + z1, ox + x2, Y0 + y2, oz + z2, st] }),
    cart: (tag, x, y, z, motion, type, nbt) => { cmds.push({ k: 'cart', a: [sc.name + '_' + tag, ox + x, Y0 + y, oz + z, motion ?? [0, 0, 0], type ?? 'minecart', nbt ?? ''] }); until.set(sc.name + '_' + tag, sc.ticks); },
    watch: (label, x, y, z, st) => { cmds.push({ k: 'watch', a: [sc.name + '_' + label, ox + x, Y0 + y, oz + z, st] }); until.set(sc.name + '_' + label, sc.ticks); },
  });
  return { sc, cmds };
});
const total = Math.max(...use.map((sc) => sc.ticks));
if (mode === 'gen') {
  const out: string[] = [`# ${use.length} cart scenes, ${total} ticks`, `# area -16 -16 79 ${Math.ceil((use.length * CELL) / 16) * 16 + 15}`];
  // blocks first (with a tick so that every rail has found its shape), then the carts, then tick by tick
  for (const { cmds } of built) for (const c of cmds) { if (c.k === 'set') out.push(`set ${c.a.join(' ')}`); else if (c.k === 'fill') out.push(`fill ${c.a.join(' ')}`); }
  out.push('step 1');
  const tags: string[] = [], watches: Cmd[] = [];
  const d = (v: number) => (Number.isInteger(v) ? v + '.0d' : v + 'd');
  for (const { cmds } of built) for (const c of cmds) {
    // (a whole number as a coordinate would mean the middle of that block)
    if (c.k === 'cart') { const [tag, x, y, z, m, type, nbt] = c.a, n = (v: number) => (Number.isInteger(v) ? v + '.0' : String(v)); out.push(`cmd summon minecraft:${type} ${n(x)} ${n(y)} ${n(z)} {Tags:["${tag}"],Motion:[${d(m[0])},${d(m[1])},${d(m[2])}]${nbt ? ',' + nbt : ''}}`); tags.push(tag); }
    else if (c.k === 'watch') watches.push(c);
  }
  for (let t = 0; t <= total; t++) {
    if (t > 0) out.push('step 1');
    for (const tag of tags) out.push(`ent ${tag}`);
    for (const w of watches) out.push(`blk ${w.a.join(' ')}`);
  }
  fs.writeFileSync(specFile, out.join('\n') + '\n');
  console.log(`wrote ${out.length} lines, ${tags.length} carts, ${total} ticks`);
} else {
  const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
  const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
  const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
  const rules = new Rules(blocks, info, data.blockTags, data.fluidTags), shapes = new ShapeUpdater(blocks, info, rules);
  const world = new Map<number, number>(), key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (z + 512)) * 512 + (y + 64);
  const store: Store = { get: (x, y, z) => world.get(key(x, y, z)) ?? 0, set: (x, y, z, s) => { world.set(key(x, y, z), s); return true; }, loaded: () => true, ticking: () => true };
  const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  const itemData = new ItemData(JSON.parse(fs.readFileSync('public/itemdata.json', 'utf8')));
  const items = new Items(itemData, JSON.parse(fs.readFileSync('public/gamedata.json', 'utf8')).itemTags);
  const carts = new Carts({
    blocks, info, level: { getState: (x, y, z) => sim.get(x, y, z) }, rails: sim.rails, peers: () => [], random: () => 0.5,
    containerSignal: (list) => { let pct = 0; for (const it of list) if (it) pct = Math.fround(pct + Math.fround(it.count / Math.min(99, items.maxStack(it.id)))); pct = Math.fround(pct / list.length); return Math.floor(Math.fround(pct * 14)) + (pct > 0 ? 1 : 0); },
    touch: (b) => { for (let x = Math.floor(b[0]); x <= Math.floor(b[3]); x++) for (let y = Math.floor(b[1]); y <= Math.floor(b[4]); y++) for (let z = Math.floor(b[2]); z <= Math.floor(b[5]); z++) sim.entityInside(x, y, z); },
  });
  sim.rails.cartCount = (x0, y0, z0, x1, y1, z1) => { let n = 0; for (const c of carts.inBox(x0, y0, z0, x1, y1, z1)) { void c; n++; } return n; };
  sim.rails.cartSignal = (x0, y0, z0, x1, y1, z1) => { for (const c of carts.inBox(x0, y0, z0, x1, y1, z1)) if (c.items) return carts.h.containerSignal!(c.items); return -1; };
  const parse = (str: string): number => {
    const m = /^(?:minecraft:)?([a-z0-9_]+)(?:\[([^\]]*)\])?$/.exec(str)!; let s = blocks.id(m[1]);
    if (m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); s = blocks.with(s, k, v); }
    return s;
  };
  // the setblock and fill commands: flags 2, then updateNeighboursOnBlockSet
  const place = (x: number, y: number, z: number, s: number) => { const old = sim.get(x, y, z); if (old === s) return; sim.setBlock(x, y, z, s, 2 | 256); sim.updateNeighboursOnBlockSet(x, y, z, old); };
  const step = () => { sim.tick(); carts.tick(); sim.tickBlockEntities(); };
  for (const { cmds } of built) for (const c of cmds) {
    if (c.k === 'set') place(c.a[0], c.a[1], c.a[2], parse(c.a[3]));
    else if (c.k === 'fill') { const [x1, y1, z1, x2, y2, z2, st] = c.a, s = parse(st); for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) place(x, y, z, s); }
  }
  step();
  const byTag = new Map<string, ReturnType<Carts['add']>>(), watches: Cmd[] = [];
  for (const { cmds } of built) for (const c of cmds) {
    if (c.k === 'cart') {
      const [tag, x, y, z, m, type, nbt] = c.a as [string, number, number, number, number[], CartType, string]; const e = carts.add(type, x, y, z); e.vx = m[0]; e.vy = m[1]; e.vz = m[2]; byTag.set(tag, e);
      // what the test carts carry: Fuel and PushX/PushZ of a furnace cart, the Items of a chest or hopper cart
      const num = (k: string) => { const q = new RegExp(k + ':(-?[0-9.]+)').exec(nbt); return q ? +q[1] : 0; };
      if (type === 'furnace_minecart') { e.fuel = num('Fuel'); e.pushX = num('PushX'); e.pushZ = num('PushZ'); }
      for (const it of nbt.matchAll(/\{Slot:(\d+)b,id:"minecraft:([a-z0-9_]+)",count:(\d+)\}/g)) e.items![+it[1]] = { id: it[2], count: +it[3] };
    }
    else if (c.k === 'watch') watches.push(c);
  }
  const truth = fs.readFileSync(truthDir + '/ents.txt', 'utf8').split('\n').filter((l) => l).map((l) => l.split(' '));
  const at = new Map<string, string[]>(); for (const l of truth) at.set(l[0] + ' ' + l[1], l.slice(2));
  const firstBad = new Map<string, string>(); let checked = 0, worst = 0;
  const tol = +(process.env.TOL ?? 1e-9);
  for (let t = 0; t <= total; t++) {
    if (t > 0) step();
    for (const [tag, e] of byTag) {
      const want = at.get(`${t + 1} ${tag}`); if (!want || t > until.get(tag)!) continue; checked++;
      if (firstBad.has(tag)) continue;
      if (want[0] === 'gone') { if (!e.dead) firstBad.set(tag, `tick ${t}: the game's cart is gone, ours is at ${e.x} ${e.y} ${e.z}`); continue; }
      if (e.dead) { firstBad.set(tag, `tick ${t}: our cart is gone, the game's is at ${want.slice(0, 3).join(' ')}`); continue; }
      const w = want.map(Number), got = [e.x, e.y, e.z, e.vx, e.vy, e.vz, e.yRot];
      let bad = -1; for (let i = 0; i < 7; i++) { const d = Math.abs(w[i] - got[i]); if (i < 6) worst = Math.max(worst, d); if (d > (i === 6 ? 1e-3 : tol) && bad < 0) bad = i; }
      if (bad >= 0) firstBad.set(tag, `tick ${t}: ${['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw'][bad]} game ${w[bad]} ours ${got[bad]}   (game pos ${w.slice(0, 3).join(' ')} motion ${w.slice(3, 6).join(' ')} yaw ${w[6]}; ours pos ${got.slice(0, 3).join(' ')} motion ${got.slice(3, 6).join(' ')} yaw ${got[6]})`);
    }
    for (const wt of watches) {
      const [label, x, y, z, st] = wt.a, want = at.get(`${t + 1} ${label}`); if (!want || t > until.get(label)!) continue; checked++;
      if (firstBad.has(label)) continue;
      const m = /^([a-z_]+)\[([a-z]+)=([a-z0-9]+)\]$/.exec(st)!, s = sim.get(x, y, z), is = blocks.name(s) === m[1] && blocks.get(s, m[2]) === m[3];
      if (is !== (want[0] === '1')) firstBad.set(label, `tick ${t}: ${st} at ${x} ${y} ${z} is ${want[0] === '1'} in the game, ${is} here`);
    }
  }
  for (const [tag, msg] of firstBad) console.log(`FAIL ${tag}  ${msg}`);
  console.log(`${byTag.size} carts and ${watches.length} blocks over ${total} ticks: ${checked} samples, ${firstBad.size} differ, largest difference ${worst.toExponential(2)}`);
}
