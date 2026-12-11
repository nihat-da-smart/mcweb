// Finds woodland mansions near the origin: the placement chunks of the set, the biome there, and the start when there is one.
// usage: tsx test/find_mansion.ts <seed> <radius in chunks>
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const P = '/home/claude/work/mcweb/public/';
const data = JSON.parse(fs.readFileSync(P + 'worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync(P + 'blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync(P + 'states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync(P + 'structures.json', 'utf8'));
const seed = BigInt(process.argv[2] ?? '12345'), R = +(process.argv[3] ?? 200);
const gen = new TerrainGenerator(data, blocks, seed);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, seed, new Uint8Array(blocks.stateBlock.length)) as any;
const set = sys.sets.find((s: any) => s.id === 'minecraft:woodland_mansions');
console.log('set', !!set, set?.p);
let cand = 0;
for (let cx = -R; cx <= R; cx++) for (let cz = -R; cz <= R; cz++) {
  if (!sys.isStructureChunk(set, cx, cz)) continue;
  cand++;
  const b = gen.uncachedBiome(((cx << 4) + 7) >> 2, 70 >> 2, ((cz << 4) + 7) >> 2);
  const st = sys.generate('minecraft:mansion', cx, cz);
  console.log('chunk', cx, cz, gen.biomeNames[b], st ? `START box ${st.box.x0},${st.box.y0},${st.box.z0} ${st.box.x1},${st.box.y1},${st.box.z1} pieces ${st.pieces.length}` : '-');
}
console.log('candidates', cand);
