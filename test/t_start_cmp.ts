// Compares the pieces (boxes) of structure starts with the ones the game saved. usage: tsx test/t_start_cmp.ts <starts.json> [seed]
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const truth = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), seed = BigInt(process.argv[3] ?? '12345');
const P = 'public/';
const data0 = JSON.parse(fs.readFileSync(P + 'worldgen.json', 'utf8'));
// DIM=the_nether / the_end: that dimension's settings over the shared data (as the worker builds it)
const dd = process.env.DIM ? data0.dims['minecraft:' + process.env.DIM] : null;
const data = dd ? { ...data0, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? data0.featureOrder, dimId: 'minecraft:' + process.env.DIM } : data0;
const blocks = new Blocks(JSON.parse(fs.readFileSync(P + 'blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync(P + 'states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync(P + 'structures.json', 'utf8'));
const gen = new TerrainGenerator(data, blocks, seed);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, seed, new Uint8Array(blocks.stateBlock.length));
for (const t of truth.starts) {
  if (sj.structures[t.id]?.type === 'minecraft:jigsaw') continue;
  const ours = sys.startsAt(t.cx, t.cz).find((s) => s.id === t.id);
  if (!ours) { console.log(`${t.id} ${t.cx},${t.cz}: MISSING (${t.pieces.length} pieces in the game)`); continue; }
  let bad = 0;
  for (let i = 0; i < Math.max(ours.pieces.length, t.pieces.length); i++) {
    const a = ours.pieces[i], b = t.pieces[i];
    const sa = a ? [a.box.x0, a.box.y0, a.box.z0, a.box.x1, a.box.y1, a.box.z1].join(',') : '-', sb = b ? (b.bb ?? []).join(',') : '-';
    if (sa !== sb) { bad++; if (bad <= 4) console.log(`  #${i} ours ${sa} game ${sb}`); }
  }
  console.log(`${t.id} ${t.cx},${t.cz}: ${t.pieces.length} pieces in the game, ${ours.pieces.length} ours, ${bad} differ`);
}
