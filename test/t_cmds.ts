// Command scripts for the real server and for the simulation: redstone circuits, fluids and falling blocks on a flat test
// world, with time-shifted copies of every scene so that one saved world shows each scene at several moments.
//   npx tsx test/t_cmds.ts gen <spec.txt>            write the script (played on the real server by oracle/cmds.sh)
//   npx tsx test/t_cmds.ts check <spec.txt> <truth>  play the script on the simulation and compare with the saved chunks
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo, F } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Rules } from '../src/gen/feat/rules';
import { ShapeUpdater } from '../src/gen/feat/shape';
import { Sim, Store } from '../src/sim/sim';
import { ItemData } from '../src/shared/itemdata';
import { Items } from '../src/game/items';
import { BlockEntities } from '../src/game/blockentity';
import { Transfer } from '../src/game/transfer';
import { WorldBorder } from '../src/game/worldborder';
import { scenes as allScenes } from './scenes';

// SCENES=piston_,wire_ keeps the scenes whose names start with one of the prefixes (the same value for gen and check)
const pick = (process.env.SCENES ?? '').split(',').filter((q) => q);
// (a leading ! leaves those scenes out instead: SCENES=!piston_)
const drop = pick.filter((q) => q.startsWith('!')).map((q) => q.slice(1)), keep = pick.filter((q) => !q.startsWith('!'));
const scenes = allScenes.filter((sc) => (!keep.length || keep.some((q) => sc.name.startsWith(q))) && !drop.some((q) => sc.name.startsWith(q)));

const [mode, specFile, truthDir] = process.argv.slice(2);
const Y0 = 100, CELL = 24, COLS = 16;
// one cell per scene and time, laid out in rows of COLS cells
const cells: { sc: (typeof scenes)[number]; d: number; ox: number; oz: number }[] = [];
for (const sc of scenes) for (const d of sc.times) { const i = cells.length; cells.push({ sc, d, ox: (i % COLS) * CELL + 2, oz: Math.floor(i / COLS) * CELL + 2 }); }
if (mode === 'gen') {
  // a cell starts (build + trigger) so that it has run its number of ticks when the script ends
  const starts: { t: number; cmds: string[] }[] = []; let total = 0;
  for (const sc of scenes) total = Math.max(total, ...sc.times);
  for (const { sc, d, ox, oz } of cells) {
    const cmds: string[] = [];
    const at = (x: number, y: number, z: number) => `${ox + x} ${Y0 + y} ${oz + z}`;
    sc.build({ set: (x, y, z, st) => cmds.push(`set ${at(x, y, z)} ${st}`), fill: (x1, y1, z1, x2, y2, z2, st) => cmds.push(`fill ${at(x1, y1, z1)} ${at(x2, y2, z2)} ${st}`), step: () => { throw new Error('scenes run on the shared clock'); } });
    starts.push({ t: total - d, cmds });
  }
  starts.sort((a, b) => a.t - b.t);
  const out: string[] = [`# ${scenes.length} scenes, ${starts.length} cells, ${total} ticks`]; let now = 0;
  for (const s of starts) { if (s.t > now) { out.push(`step ${s.t - now}`); now = s.t; } out.push(...s.cmds); }
  if (total > now) out.push(`step ${total - now}`);
  const w = COLS * CELL, d = Math.ceil(cells.length / COLS) * CELL;
  out.splice(1, 0, `# area -16 -16 ${Math.ceil(w / 16) * 16 + 15} ${Math.ceil(d / 16) * 16 + 15}`);
  fs.writeFileSync(specFile, out.join('\n') + '\n');
  console.log(`wrote ${out.length} lines, ${cells.length} cells, ${total} ticks`);
} else {
  const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
  const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
  const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
  const rules = new Rules(blocks, info, data.blockTags, data.fluidTags), shapes = new ShapeUpdater(blocks, info, rules);
  const world = new Map<number, number>(), key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (z + 512)) * 512 + (y + 64);
  // the contents of containers are the engine's business: a stand-in for the game with just enough around the real
  // block entity and hopper code (nothing to see or hear, nobody who opens a chest)
  const hopperState = new Uint8Array(info.count); for (let i = 0; i < info.count; i++) if (info.isA(blocks.name(i), 'HopperBlock')) hopperState[i] = 1;
  let bes: BlockEntities | null = null;
  const store: Store = { get: (x, y, z) => world.get(key(x, y, z)) ?? 0, set: (x, y, z, s) => { world.set(key(x, y, z), s); if (hopperState[s] && bes) bes.ensure(x, y, z); return true; }, loaded: () => true, ticking: () => true };
  const sim = new Sim(blocks, info, rules, shapes, store, new LegacyRandom(1n));
  // (REDSTONE_EXP=1: the redstone experiment's wiring, to see it run; the server's truth is without it)
  if (process.env.REDSTONE_EXP) sim.redstoneExperiments = true;
  const gameData = JSON.parse(fs.readFileSync('public/gamedata.json', 'utf8')), itemData = new ItemData(JSON.parse(fs.readFileSync('public/itemdata.json', 'utf8')));
  const game: any = {
    blocks, info, sim, worldgen: data, itemData, mode: 'none', world: { getState: (x: number, y: number, z: number) => store.get(x, y, z), markUnsaved() {} },
    sounds: { play() {} }, recordEvent() {}, effects: { spawn() {} }, vibes: { atBlock() {}, post() {} }, projectiles: { prime: () => true, dispenseArrow() {} }, mobs: { list: [], catSittingOn: () => false, gameEvent() {} }, itemUse: { pourAt: () => false, scoopAt: () => null, growAt: () => false, eggType: () => null },
    survival: { items: new Items(itemData, gameData.itemTags), entities: { items: [], spawn() {} }, gameData, giveXp() {} },
    // (the world border of a new world: everything ticks inside it)
    border: new WorldBorder(),
  };
  bes = game.survival.blockEntities = new BlockEntities(game); const transfer: Transfer = (game.survival.transfer = new Transfer(game));
  sim.containerSignal = (s, x, y, z) => transfer.signal(s, x, y, z);
  sim.onDispense = (s, x, y, z) => transfer.dispense(s, x, y, z);
  sim.jukeboxSignal = (x, y, z, analog) => bes!.jukeboxSignal(x, y, z, analog);
  // nobody plays on the oracle server: fire is never near a player, so it neither ages nor spreads (ServerLevel.canSpreadFireAround)
  sim.fire.canSpread = () => false;
  sim.onEvent = (type, x, y, z) => { if (type === 9003) bes!.removed(x, y, z); };
  // a state may carry the items of a container: chest[facing=north]{Items:[{Slot:0b,id:"minecraft:stone",count:5}]}
  let nbtItems: [number, string, number][] = [];
  const parse = (str: string): [number, string[]] => {
    const m = /^(?:minecraft:)?([a-z0-9_]+)(?:\[([^\]]*)\])?(\{.*\})?$/.exec(str)!; let s = blocks.id(m[1]); const given: string[] = [];
    if (m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); s = blocks.with(s, k, v); given.push(k); }
    nbtItems = [];
    if (m[3]) for (const it of m[3].matchAll(/\{Slot:(\d+)b,id:"minecraft:([a-z0-9_]+)",count:(\d+)\}/g)) nbtItems.push([+it[1], it[2], +it[3]]);
    // a jukebox that starts with a disc in it (RecordItem): slot 0
    const rec = m[3] ? /RecordItem:\{id:"minecraft:([a-z0-9_]+)",count:(\d+)\}/.exec(m[3]) : null; if (rec) nbtItems.push([0, rec[1], +rec[2]]);
    return [s, given];
  };
  /** the block entity data of a setblock command: the container starts with these items */
  const fillContainer = (x: number, y: number, z: number, list: [number, string, number][]) => {
    bes!.removed(x, y, z);
    const e = bes!.ensure(x, y, z); if (!e) return;
    for (const [slot, id, count] of list) e.items![slot] = { id, count };
  };
  /** BlockInput.place with the flags of the setblock and fill commands */
  const place = (x: number, y: number, z: number, st: number, given: string[]): boolean => {
    let s = shapes.fromNeighbours(st, x, y, z, sim, sim, sim.random);
    if (info.flags[s] & F.AIR) s = st;
    if (s !== st) for (const k of given) if (blocks.hasProp(s, k)) s = blocks.with(s, k, blocks.get(st, k)!);
    return sim.setBlock(x, y, z, s, 2 | 256);
  };
  let cmds = 0;
  for (const line of fs.readFileSync(specFile, 'utf8').split('\n')) {
    const p = line.split(' ');
    if (p[0] === 'step') for (let i = 0; i < +p[1]; i++) { sim.tick(); sim.tickBlockEntities(); bes.tick(); }
    else if (p[0] === 'set') { const [x, y, z] = [+p[1], +p[2], +p[3]], [st, given] = parse(p[4]), list = nbtItems, old = sim.get(x, y, z); cmds++; const placed = place(x, y, z, st, given); if (list.length) fillContainer(x, y, z, list); if (placed) sim.updateNeighboursOnBlockSet(x, y, z, old); }
    else if (p[0] === 'fill') {
      const [x1, y1, z1, x2, y2, z2] = p.slice(1, 7).map(Number), [st, given] = parse(p[7]), done: number[][] = []; cmds++;
      for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) { const old = sim.get(x, y, z); if (place(x, y, z, st, given)) done.push([x, y, z, old]); }
      for (const d of done) sim.updateNeighboursOnBlockSet(d[0], d[1], d[2], d[3]);
    }
  }
  // compare every cell with the saved chunks
  const chunks = new Map<string, Uint16Array | null>();
  const truth = (x: number, y: number, z: number): number => {
    const k = (x >> 4) + '_' + (z >> 4); let c = chunks.get(k);
    if (c === undefined) { const f = `${truthDir}/${k}.u16`; c = fs.existsSync(f) ? new Uint16Array(fs.readFileSync(f).buffer.slice(0)) : null; chunks.set(k, c); }
    return c ? c[((y + 64) * 16 + (z & 15)) * 16 + (x & 15)] : -1;
  };
  let bad = 0, n = 0, missing = 0, badCells = 0; const only = process.argv[5], show = +(process.argv[6] ?? 6);
  const RANDOM_AGE = new Set(['weeping_vines', 'twisting_vines', 'kelp', 'cave_vines']);
  const describe = (s: number) => { const p = blocks.propsOf(s), k = Object.keys(p); return blocks.name(s) + (k.length ? '[' + k.map((q) => q + '=' + p[q]).join(',') + ']' : ''); };
  for (const { sc, d, ox, oz } of cells) {
    if (only && sc.name !== only) continue;
    let diff = 0; const lines: string[] = []; n++;
    for (let y = -2; y < 20; y++) for (let z = -2; z < CELL - 2; z++) for (let x = -2; x < CELL - 2; x++) {
      const t = truth(ox + x, Y0 + y, oz + z), m = sim.get(ox + x, Y0 + y, oz + z);
      if (t < 0) { missing++; continue; }
      // (a vine head made from a body takes a random age from the level's random, which the server's run cannot share)
      if (t !== m && !(blocks.name(t) === blocks.name(m) && RANDOM_AGE.has(blocks.name(t)) && blocks.with(t, 'age', '0') === blocks.with(m, 'age', '0'))) { diff++; if (lines.length < show) lines.push(`    (${x},${y},${z}) game ${describe(t)}  ours ${describe(m)}`); }
    }
    if (diff) { bad += diff; badCells++; console.log(`FAIL ${sc.name} after ${d} ticks: ${diff} blocks differ`); for (const l of lines) console.log(l); }
  }
  console.log(`${cmds} commands, ${n} cells compared, ${badCells} cells and ${bad} blocks differ${missing ? ', ' + missing + ' positions without saved chunk' : ''}`);
}
