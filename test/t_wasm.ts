// The WebAssembly noise loops against the TypeScript ones: same chunks, bit for bit, and how long each takes.
// usage: npx tsx test/t_wasm.ts [chunks]   (the timings are fairer after bundling it with esbuild)
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { initWasm, disableWasm } from '../src/gen/wasm/host';
const n = +(process.argv[2] ?? 60);
// run from the project folder, after setup (the generator data comes out of your jars)
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const at = (i: number): [number, number] => [(i % 20) * 37 - 300, Math.floor(i / 20) * 53 - 200];
function run(seed: bigint) {
  const gen = new TerrainGenerator(data, blocks, seed);
  for (let i = 0; i < 6; i++) gen.generate(900 + i, 900);
  const out = [], t0 = performance.now();
  for (let i = 0; i < n; i++) { const [cx, cz] = at(i); out.push(gen.generate(cx, cz)); }
  return { out, ms: (performance.now() - t0) / n };
}
let bad = 0, total = 0;
for (const seed of [12345n, -7379792620528906219n]) {
  disableWasm();
  const js = run(seed);
  if (!initWasm()) throw new Error('no WebAssembly here');
  const wa = run(seed);
  for (let i = 0; i < n; i++) {
    const a = js.out[i], b = wa.out[i];
    for (const k of ['blocks', 'biomes', 'wsWG', 'ofWG', 'post'] as const) {
      const x = a[k] as ArrayLike<number>, y = b[k] as ArrayLike<number>;
      total += x.length;
      if (x.length !== y.length) { bad += Math.abs(x.length - y.length) + 1; continue; }
      for (let j = 0; j < x.length; j++) if (x[j] !== y[j]) bad++;
    }
  }
  console.log(`seed ${seed}: ${n} chunks, TypeScript ${js.ms.toFixed(1)} ms/chunk, WebAssembly ${wa.ms.toFixed(1)} ms/chunk`);
}
console.log(`differences: ${bad} of ${total} values`);
process.exit(bad ? 1 : 0);
