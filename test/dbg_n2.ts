import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const P = '/home/claude/work/mcweb/public/';
const data0 = JSON.parse(fs.readFileSync(P + 'worldgen.json', 'utf8')), dd = data0.dims['minecraft:the_nether'];
const data = { ...data0, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder };
const blocks = new Blocks(JSON.parse(fs.readFileSync(P + 'blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync(P + 'states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync(P + 'structures.json', 'utf8'));
const gen = new TerrainGenerator(data, blocks, 12345n);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, 12345n, new Uint8Array(blocks.stateBlock.length));
const R = +(process.argv[2] ?? 40), want = process.argv[3] ?? 'minecraft:nether_complexes';
for (const s of (sys as any).sets) { if (s.id !== want) continue; for (let cx = -R; cx <= R; cx++) for (let cz = -R; cz <= R; cz++) if ((sys as any).isStructureChunk(s, cx, cz)) { const l = (sys as any).startsAt(cx, cz); for (const st of l) console.log(st.id, cx, cz, 'pieces', st.pieces.length, 'box', st.box.x0, st.box.y0, st.box.z0, st.box.x1, st.box.y1, st.box.z1); } }
