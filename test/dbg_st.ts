import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const P = 'public/';
const data = JSON.parse(fs.readFileSync(P + 'worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync(P + 'blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync(P + 'states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync(P + 'structures.json', 'utf8'));
const gen = new TerrainGenerator(data, blocks, 12345n);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, 12345n, new Uint8Array(blocks.stateBlock.length));
const set = (sys as any).setById.get('minecraft:desert_pyramids');
console.log('set', !!set, (sys as any).sets.map((s: any) => s.id).join(' '));
const names = gen.biomeNames;
let n = 0;
for (let cx = -64; cx <= 64; cx++) for (let cz = -64; cz <= 64; cz++) {
  if (!set || !(sys as any).isStructureChunk(set, cx, cz)) continue;
  n++;
  const mx = (cx << 4) + 8, mz = (cz << 4) + 8;
  const y = sys.firstFree(mx, mz) - 1;
  console.log('cand', cx, cz, 'surface', y, 'biome', names[gen.uncachedBiome(mx >> 2, y >> 2, mz >> 2)]);
}
console.log('candidates', n);
