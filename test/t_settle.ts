// A structure over several chunks decorated by different workers (each with its own structure starts: a desert pyramid,
// a shipwreck) settles at one height when the first chunk's decision is passed on, as the game's shared StructureStart
// does. usage: tsx test/t_settle.ts [seed cx cz [structure]]
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Decorator } from '../src/gen/decorate';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { StructurePlacer } from '../src/gen/struct/place';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const seed = BigInt(process.argv[2] ?? 3), PX = +(process.argv[3] ?? -44), PZ = +(process.argv[4] ?? -74), ID = process.argv[5] ?? 'minecraft:desert_pyramid';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync('public/structures.json', 'utf8'));
interface C { blocks: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array }
const base = new Map<string, C>();
function worker() {
  const gen = new TerrainGenerator(data, blocks, seed), deco = new Decorator(data, blocks, info, gen, seed);
  const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, seed, new Uint8Array(blocks.stateBlock.length));
  gen.beardifier = (cx, cz) => sys.beardifier(cx, cz); deco.structures = new StructurePlacer(deco, sys);
  return { gen, deco, sys };
}
const terrainW = worker(), start = terrainW.sys.startsAt(PX, PZ).find((s) => s.id === ID)!, B = start.box;
const cx0 = B.x0 >> 4, cx1 = B.x1 >> 4, cz0 = B.z0 >> 4, cz1 = B.z1 >> 4;
console.log(ID, 'box', B.x0, B.z0, '..', B.x1, B.z1, 'chunks', cx0, cz0, '..', cx1, cz1);
for (let cx = cx0 - 1; cx <= cx1 + 1; cx++) for (let cz = cz0 - 1; cz <= cz1 + 1; cz++) { const r = terrainW.gen.generate(cx, cz, 3); base.set(cx + ',' + cz, { blocks: r.blocks, biomes: r.biomes, wsWG: r.wsWG, ofWG: r.ofWG }); }
const copyWorld = () => new Map([...base].map(([k, c]) => [k, { blocks: c.blocks.slice(), biomes: c.biomes.slice(), wsWG: c.wsWG.slice(), ofWG: c.ofWG.slice() }]));
// (the chunks of the box, the last one first: the start's own chunk is not the first to decorate)
const order: number[][] = []; for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) order.push([cx, cz]); order.reverse();
/** decorates the pyramid's chunks, the n-th by worker n % workers.length; `share`: pass on what each settles */
function run(nWorkers: number, share: boolean) {
  const world = copyWorld(), ws = Array.from({ length: nWorkers }, worker);
  order.forEach(([cx, cz], n) => {
    const w = ws[n % nWorkers], cs: C[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cs.push(world.get((cx + dx) + ',' + (cz + dz))!);
    const r = w.deco.decorate(cx, cz, cs.map((c) => c.blocks), cs.map((c) => c.biomes), cs.map((c) => c.wsWG), cs.map((c) => c.ofWG));
    if (share) for (const o of ws) if (o !== w) for (const [k, v] of r.settled) o.sys.settled.set(k, v);
  });
  return world;
}
const differ = (a: Map<string, C>, b: Map<string, C>) => { let n = 0; for (const [k, c] of a) { const d = b.get(k)!.blocks; for (let i = 0; i < c.blocks.length; i++) if (c.blocks[i] !== d[i]) n++; } return n; };
const one = run(1, false), shared = run(2, true), apart = run(2, false);
console.log('two workers, shared:     blocks differing from one worker:', differ(one, shared));
console.log('two workers, not shared: blocks differing from one worker:', differ(one, apart));
