// Lists the structure starts around the origin. usage: tsx test/t_struct.ts [radius in chunks] [filter]
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const R = +(process.argv[2] ?? 20), filter = process.argv[3] ?? '';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync('public/structures.json', 'utf8'));
const gen = new TerrainGenerator(data, blocks, 12345n);
const dynamic = new Uint8Array(blocks.stateBlock.length);
for (let s = 0; s < dynamic.length; s++) if (blocks.names[blocks.stateBlock[s]].endsWith('shulker_box')) dynamic[s] = 1;
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, 12345n, dynamic);
const t0 = Date.now(); let n = 0;
for (let cx = -R; cx <= R; cx++) for (let cz = -R; cz <= R; cz++) for (const st of sys.startsAt(cx, cz)) {
  if (filter && !st.id.includes(filter)) continue;
  n++;
  const b = st.box, p0 = st.pieces[0];
  console.log(`${st.id} chunk ${cx},${cz}: ${st.pieces.length} pieces, box ${b.x0},${b.y0},${b.z0} .. ${b.x1},${b.y1},${b.z1}, start ${p0.elem.template ?? p0.elem.kind} at ${p0.x},${p0.y},${p0.z} rot ${p0.rot}`);
  if (process.env.PIECES) for (const p of st.pieces) console.log(`   ${p.elem.template ?? p.elem.feature ?? p.elem.kind} ${p.x},${p.y},${p.z} r${p.rot} box ${p.box.x0},${p.box.y0},${p.box.z0}..${p.box.x1},${p.box.y1},${p.box.z1} j${p.junctions.length}`);
}
console.log(n, 'starts in', Date.now() - t0, 'ms');
