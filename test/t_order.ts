// Infers the order in which the real game decorated the chunks of an oracle world and reports how exactly our decoration reproduces it.
// At every step the undecorated chunk whose simulated writes agree best with the oracle is decorated next.
// usage: tsx test/t_order.ts <truthdir> <x0> <x1> <z0> <z1> (the force loaded chunk range) [only=a,b] [out=file] [n=30]
import fs from 'node:fs';
import { TerrainGenerator, MIN_Y } from '../src/gen/chunkgen';
import { Decorator } from '../src/gen/decorate';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
const [dir, x0s, x1s, z0s, z1s, ...rest] = process.argv.slice(2);
const x0 = +x0s, x1 = +x1s, z0 = +z0s, z1 = +z1s;
const opt: Record<string, string> = {}; for (const a of rest) { const [k, v] = a.split('='); opt[k] = v ?? '1'; }
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const gen = new TerrainGenerator(data, blocks, 12345n);
const deco = new Decorator(data, blocks, info, gen, 12345n);
if (opt.only) deco.only = new Set(opt.only.split(',').map((s) => (s.includes(':') ? s : 'minecraft:' + s)));
const cache = '/tmp/tcache'; fs.mkdirSync(cache, { recursive: true });
interface C { blocks: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array; }
const chunks = new Map<string, C>(), truths = new Map<string, Uint16Array | null>();
function terrain(cx: number, cz: number): C {
  const k = cx + '_' + cz; let c = chunks.get(k);
  if (c) return c;
  const file = `${cache}/${k}.bin`;
  if (fs.existsSync(file)) { const b = fs.readFileSync(file); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); c = { blocks: new Uint16Array(ab, 0, 98304), wsWG: new Int16Array(ab, 196608, 256), ofWG: new Int16Array(ab, 196608 + 512, 256), biomes: new Uint8Array(ab, 196608 + 1024, 1536) }; }
  else {
    const r = gen.generate(cx, cz, 3); c = { blocks: r.blocks, biomes: r.biomes, wsWG: r.wsWG, ofWG: r.ofWG };
    const out = new Uint8Array(196608 + 1024 + 1536);
    out.set(new Uint8Array(r.blocks.buffer, r.blocks.byteOffset, 196608), 0); out.set(new Uint8Array(r.wsWG.buffer, r.wsWG.byteOffset, 512), 196608); out.set(new Uint8Array(r.ofWG.buffer, r.ofWG.byteOffset, 512), 196608 + 512); out.set(r.biomes, 196608 + 1024);
    fs.writeFileSync(file, out);
  }
  chunks.set(k, c); return c;
}
function truth(cx: number, cz: number): Uint16Array | null {
  const k = cx + '_' + cz; let t = truths.get(k);
  if (t === undefined) { const f = `${dir}/${k}.u16`; t = fs.existsSync(f) ? new Uint16Array(fs.readFileSync(f).buffer.slice(0)) : null; truths.set(k, t); }
  return t;
}
function run(cx: number, cz: number, rec: number[] | null): C[] {
  const cs: C[] = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cs.push(terrain(cx + dx, cz + dz));
  deco.L.rec = rec;
  deco.decorate(cx, cz, cs.map((c) => c.blocks), cs.map((c) => c.biomes), cs.map((c) => c.wsWG), cs.map((c) => c.ofWG));
  deco.L.rec = null;
  return cs;
}
/** number of positions written by decorating (cx, cz) now whose final value differs from the oracle; the writes are undone */
function score(cx: number, cz: number): number {
  const rec: number[] = [], cs = run(cx, cz, rec); let bad = 0; const seen = new Set<number>();
  for (let i = rec.length - 3; i >= 0; i -= 3) {
    const ci = rec[i], idx = rec[i + 1], key = ci * 98304 + idx;
    if (!seen.has(key)) { seen.add(key); const t = truth(cx + (ci % 3) - 1, cz + Math.floor(ci / 3) - 1); if (t && t[idx] !== cs[ci].blocks[idx]) bad++; }
  }
  for (let i = rec.length - 3; i >= 0; i -= 3) cs[rec[i]].blocks[rec[i + 1]] = rec[i + 2];
  return bad;
}
const pending: [number, number][] = [];
for (let cx = x0 - 1; cx <= x1 + 1; cx++) for (let cz = z0 - 1; cz <= z1 + 1; cz++) pending.push([cx, cz]);
for (let cx = x0 - 2; cx <= x1 + 2; cx++) for (let cz = z0 - 2; cz <= z1 + 2; cz++) terrain(cx, cz);
const order: [number, number][] = []; let residual = 0; const t0 = Date.now(); let sims = 0;
while (pending.length) {
  let best = -1, bestScore = Infinity;
  for (let i = 0; i < pending.length; i++) {
    const s = score(pending[i][0], pending[i][1]); sims++;
    if (s < bestScore) { bestScore = s; best = i; if (s === 0) break; }
  }
  const [cx, cz] = pending.splice(best, 1)[0];
  run(cx, cz, null); order.push([cx, cz]); residual += bestScore;
  if (opt.v) console.log(`#${order.length} chunk ${cx},${cz} score ${bestScore}`);
}
console.log(`order inferred with ${sims} simulations in ${((Date.now() - t0) / 1000).toFixed(1)}s, residual write mismatches ${residual}`);
if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(order));
let total = 0, bad = 0; const kinds = new Map<string, number>(), grid = new Map<string, number>(); const ex: string[] = [];
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
  const t = truth(cx, cz); if (!t) continue; const ours = terrain(cx, cz).blocks;
  for (let i = 0; i < t.length; i++) {
    total++;
    if (t[i] === ours[i]) continue;
    bad++; grid.set(cx + ',' + cz, (grid.get(cx + ',' + cz) ?? 0) + 1);
    const an = blocks.name(t[i]), bn = blocks.name(ours[i]), k = an === bn ? `${an} (state)` : `${an} -> ${bn}`; kinds.set(k, (kinds.get(k) ?? 0) + 1);
    if (ex.length < +(opt.ex ?? 12) && (!opt.show || an === opt.show || bn === opt.show)) ex.push(`${cx * 16 + (i & 15)},${(i >> 8) + MIN_Y},${cz * 16 + ((i >> 4) & 15)}: ${an}${JSON.stringify(blocks.propsOf(t[i]))} -> ${bn}${JSON.stringify(blocks.propsOf(ours[i]))}`);
  }
}
console.log(`mismatches ${bad}/${total} (${((bad / total) * 100).toFixed(4)}%)`);
console.log('missing feature types:', [...deco.missing.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
console.log([...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, +(opt.n ?? 30)).map(([k, v]) => `${v}x ${k}`).join('\n'));
console.log(ex.join('\n'));
for (let cz = z0; cz <= z1; cz++) { let row = String(cz).padStart(4) + ' '; for (let cx = x0; cx <= x1; cx++) row += String(grid.get(cx + ',' + cz) ?? 0).padStart(6); console.log(row); }
console.log('order:', order.map((p) => p.join(',')).join(' '));
