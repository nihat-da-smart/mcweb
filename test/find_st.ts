import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const P = '/home/claude/work/mcweb/public/';
const data0 = JSON.parse(fs.readFileSync(P + 'worldgen.json', 'utf8'));
// DIM=the_nether / the_end: that dimension's settings over the shared data (as the worker builds it)
const dd = process.env.DIM ? data0.dims['minecraft:' + process.env.DIM] : null;
const data = dd ? { ...data0, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? data0.featureOrder, dimId: 'minecraft:' + process.env.DIM } : data0;
const blocks = new Blocks(JSON.parse(fs.readFileSync(P + 'blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync(P + 'states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync(P + 'structures.json', 'utf8'));
const seed = BigInt(process.argv[2] ?? '12345');
const gen = new TerrainGenerator(data, blocks, seed);
const dyn = new Uint8Array(blocks.stateBlock.length);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, seed, dyn);
const want = (process.argv[3] ?? 'swamp_hut,desert_pyramid,jungle_temple,igloo,buried_treasure').split(',');
const R = +(process.argv[4] ?? 40);
const sets = (sys as any).sets.filter((st: any) => st.structures.some((e: any) => want.includes(String(sj.structures[e.id]?.type).replace('minecraft:', ''))));
for (let cx = -R; cx <= R; cx++) for (let cz = -R; cz <= R; cz++) for (const set of sets) {
  if (!(sys as any).isStructureChunk(set, cx, cz)) continue;
  for (const e of set.structures) {
    const st = (sys as any).generate(e.id, cx, cz);
    if (st) console.log(st.type, st.id, 'chunk', cx, cz, 'box', st.box.x0, st.box.y0, st.box.z0, st.box.x1, st.box.y1, st.box.z1, 'pieces', st.pieces.length);
  }
}
console.log('done', R);
