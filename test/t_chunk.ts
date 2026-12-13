// Compares generated terrain with chunks produced by the real game. usage: tsx test/t_chunk.ts <truthdir> <stages 1|2|3> [maxChunks]
import fs from 'node:fs';
import { TerrainGenerator, MIN_Y } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { initWasm } from '../src/gen/wasm/host';
const [dir, stagesS, maxS] = process.argv.slice(2);
if (process.env.WASM === '1') console.log('WebAssembly noise:', initWasm());
const stages = +stagesS, max = +(maxS ?? 1000);
const data0 = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
// DIM=the_nether / the_end: that dimension's settings over the shared data (as the worker builds it)
const dimArg = process.env.DIM, dd = dimArg ? data0.dims['minecraft:' + dimArg] : null;
// SETTINGS=large_biomes / amplified: that world type's noise settings (as the worker picks them)
if (process.env.SETTINGS) data0.settings = data0.settingsVariants[process.env.SETTINGS];
const data = dd ? { ...data0, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? data0.featureOrder, dimId: 'minecraft:' + dimArg } : data0;
const dimMinQ = dd ? (dd.dimension.min_y - MIN_Y) >> 2 : 0, dimMaxQ = dd ? dimMinQ + (dd.dimension.height >> 2) : 96;
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const gen = new TerrainGenerator(data, blocks, 12345n);
const meta = JSON.parse(fs.readFileSync(dir + '/meta.json', 'utf8'));
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.u16')).slice(0, max);
let total = 0, bad = 0, badChunks = 0, bioBad = 0, bioTotal = 0; const kinds = new Map<string, number>(); const ex: string[] = [];
const t0 = Date.now();
for (const file of files) {
  const [cx, cz] = file.replace('.u16', '').split('_').map(Number);
  const truth = new Uint16Array(fs.readFileSync(`${dir}/${file}`).buffer.slice(0));
  const r = gen.generate(cx, cz, stages);
  let cb = 0;
  for (let i = 0; i < truth.length; i++) {
    total++;
    if (truth[i] !== r.blocks[i]) {
      cb++; const k = `${blocks.name(truth[i])} -> ${blocks.name(r.blocks[i])}`; kinds.set(k, (kinds.get(k) ?? 0) + 1);
      if (ex.length < 12) { const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) + MIN_Y; ex.push(`${cx * 16 + x},${y},${cz * 16 + z}: ${k}`); }
    }
  }
  if (cb) { bad += cb; badChunks++; }
  // biomes (truth index (qy*4+qz)*4+qx)
  const tb = fs.readFileSync(`${dir}/${cx}_${cz}.bio`);
  if (tb.length === 16 * 384 * 16) {
    // 26.4: a biome per block (the zoom over the noise biomes, CachedChunkBiomeResolver), every fourth block checked
    for (let y = MIN_Y + dimMinQ * 4; y < MIN_Y + dimMaxQ * 4; y += 2) for (let z = 0; z < 16; z += 3) for (let x = 0; x < 16; x += 3) {
      bioTotal++; if (meta.biomes[tb[((y - MIN_Y) * 16 + z) * 16 + x]] !== gen.biomeNames[gen.biomeAt(cx * 16 + x, y, cz * 16 + z)]) bioBad++;
    }
  } else for (let qy = dimMinQ; qy < dimMaxQ; qy++) for (let qz = 0; qz < 4; qz++) for (let qx = 0; qx < 4; qx++) {
    bioTotal++; if (meta.biomes[tb[(qy * 4 + qz) * 4 + qx]] !== gen.biomeNames[r.biomes[qy + (qx + qz * 4) * 96]]) bioBad++;
  }
}
console.log(`${dir} stages=${stages}: chunks ${files.length}, block mismatches ${bad}/${total} in ${badChunks} chunks, biome mismatches ${bioBad}/${bioTotal}, ${((Date.now() - t0) / files.length).toFixed(0)} ms/chunk`);
console.log([...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${v}x ${k}`).join('\n'));
console.log(ex.join('\n'));
