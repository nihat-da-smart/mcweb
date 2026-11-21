// lists columns of a block (by name suffix) in truth and in our output for one chunk. usage: tsx test/t_dump.ts <truthdir> <cx> <cz> <suffix> [only=..] [log=1]
import fs from 'node:fs';
import { TerrainGenerator, MIN_Y } from '../src/gen/chunkgen';
import { Decorator } from '../src/gen/decorate';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
const [dir, cxs, czs, suffix, ...rest] = process.argv.slice(2);
const CX = +cxs, CZ = +czs;
const opt: Record<string, string> = {}; for (const a of rest) { const [k, v] = a.split('='); opt[k] = v ?? '1'; }
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const gen = new TerrainGenerator(data, blocks, 12345n);
const deco = new Decorator(data, blocks, info, gen, 12345n);
if (opt.only) deco.only = new Set(opt.only.split(',').map((s) => (s.includes(':') ? s : 'minecraft:' + s)));
interface C { blocks: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array; }
const chunks = new Map<string, C>();
function terrain(cx: number, cz: number): C {
  const k = cx + '_' + cz; let c = chunks.get(k);
  if (c) return c;
  const file = `/tmp/tcache/${k}.bin`;
  if (fs.existsSync(file)) { const b = fs.readFileSync(file); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); c = { blocks: new Uint16Array(ab, 0, 98304), wsWG: new Int16Array(ab, 196608, 256), ofWG: new Int16Array(ab, 196608 + 512, 256), biomes: new Uint8Array(ab, 196608 + 1024, 1536) }; }
  else { const r = gen.generate(cx, cz, 3); c = { blocks: r.blocks, biomes: r.biomes, wsWG: r.wsWG, ofWG: r.ofWG }; }
  chunks.set(k, c); return c;
}
const R = +(opt.r ?? 1);
if (opt.skip) (globalThis as any).__skip = +opt.skip;
for (let cx = CX - R; cx <= CX + R; cx++) for (let cz = CZ - R; cz <= CZ + R; cz++) {
  if (opt.single && (cx !== CX || cz !== CZ)) continue;
  const cs: C[] = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cs.push(terrain(cx + dx, cz + dz));
  (globalThis as any).__log = opt.log && cx === CX && cz === CZ ? (s: string) => console.log(s) : null;
  deco.decorate(cx, cz, cs.map((c) => c.blocks), cs.map((c) => c.biomes), cs.map((c) => c.wsWG), cs.map((c) => c.ofWG));
}
const truth = new Uint16Array(fs.readFileSync(`${dir}/${CX}_${CZ}.u16`).buffer.slice(0)), ours = terrain(CX, CZ).blocks;
const cols = (b: Uint16Array) => { const m = new Map<string, number[]>(); for (let i = 0; i < b.length; i++) if (blocks.name(b[i]).endsWith(suffix)) { const k = `${CX * 16 + (i & 15)},${CZ * 16 + ((i >> 4) & 15)}`; (m.get(k) ?? m.set(k, []).get(k)!).push((i >> 8) + MIN_Y); } return m; };
const fmt = (m: Map<string, number[]>) => [...m.entries()].map(([k, v]) => `${k}:${Math.min(...v)}-${Math.max(...v)}`).join('  ');
console.log('truth:', fmt(cols(truth))); console.log('ours: ', fmt(cols(ours)));
if (opt.diff) {
  const [bx0, bx1, bz0, bz1] = opt.diff.split(',').map(Number); const out: string[] = [];
  for (let i = 0; i < truth.length; i++) {
    if (truth[i] === ours[i]) continue;
    const x = CX * 16 + (i & 15), z = CZ * 16 + ((i >> 4) & 15), y = (i >> 8) + MIN_Y;
    if (x < bx0 || x > bx1 || z < bz0 || z > bz1) continue;
    out.push(`${x},${y},${z}: ${blocks.name(truth[i])}${JSON.stringify(blocks.propsOf(truth[i]))} -> ${blocks.name(ours[i])}${JSON.stringify(blocks.propsOf(ours[i]))}`);
  }
  console.log(out.length + ' mismatches in window'); console.log(out.slice(0, +(opt.n ?? 40)).join('\n'));
}
