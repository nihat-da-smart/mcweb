// Decorates isolated chunks, runs the post-processing step on the 3x3 around each and compares with chunks saved by the real game.
// usage: tsx test/t_post.ts <truthdir> isopos=<file> [iso=x0,x1,z0,z1,sp] [at=cx,cz] [only=a,b] [norarity=1] [order=center|xz|zx|none] [n=20] [ex=14] [show=block]
import fs from 'node:fs';
import { TerrainGenerator, MIN_Y } from '../src/gen/chunkgen';
import { Decorator } from '../src/gen/decorate';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { LegacyRandom } from '../src/gen/random';
import { Sim, Store } from '../src/sim/sim';
const [dir, ...rest] = process.argv.slice(2);
const opt: Record<string, string> = {}; for (const a of rest) { const [k, v] = a.split('='); opt[k] = v ?? '1'; }
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
if (opt.norarity && opt.only) for (const n of opt.only.split(',')) { const p = data.placed['minecraft:' + n.replace('minecraft:', '')]; if (p) p.placement = p.placement.filter((m: any) => m.type !== 'minecraft:rarity_filter'); }
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const gen = new TerrainGenerator(data, blocks, 12345n);
const deco = new Decorator(data, blocks, info, gen, 12345n);
deco.rules.genLight = +(opt.light ?? 15);
if (opt.only) deco.only = new Set(opt.only.split(',').map((s) => (s.includes(':') ? s : 'minecraft:' + s)));
const cache = '/tmp/tcache'; fs.mkdirSync(cache, { recursive: true });
interface C { blocks: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array; post: number[]; }
const chunks = new Map<string, C>();
function terrain(cx: number, cz: number): C {
  const k = cx + '_' + cz; let c = chunks.get(k);
  if (c) return c;
  const file = `${cache}/${k}.bin`, pfile = `${cache}/${k}.post`;
  if (fs.existsSync(file) && fs.existsSync(pfile)) {
    const b = fs.readFileSync(file); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    const pb = fs.readFileSync(pfile); const packed = new Int32Array(pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength));
    c = { blocks: new Uint16Array(ab, 0, 98304), wsWG: new Int16Array(ab, 196608, 256), ofWG: new Int16Array(ab, 196608 + 512, 256), biomes: new Uint8Array(ab, 196608 + 1024, 1536), post: Array.from(packed) };
  } else {
    const r = gen.generate(cx, cz, 3);
    c = { blocks: r.blocks, biomes: r.biomes, wsWG: r.wsWG, ofWG: r.ofWG, post: Array.from(r.post) };
    const out = new Uint8Array(196608 + 1024 + 1536);
    out.set(new Uint8Array(r.blocks.buffer, r.blocks.byteOffset, 196608), 0); out.set(new Uint8Array(r.wsWG.buffer, r.wsWG.byteOffset, 512), 196608); out.set(new Uint8Array(r.ofWG.buffer, r.ofWG.byteOffset, 512), 196608 + 512); out.set(r.biomes, 196608 + 1024);
    fs.writeFileSync(file, out); fs.writeFileSync(pfile, new Uint8Array(Int32Array.from(r.post).buffer));
  }
  chunks.set(k, c); return c;
}
const isoRaw: string[] = [];
if (opt.isopos) isoRaw.push(...fs.readFileSync(opt.isopos, 'utf8').trim().split(';').filter((q) => q));
if (opt.iso) { const [a0, a1, b0, b1, sp] = opt.iso.split(',').map(Number); for (let cx = a0; cx <= a1; cx += sp) for (let cz = b0; cz <= b1; cz += sp) isoRaw.push(cx + ',' + cz); }
const isoCount = new Map<string, number>(); for (const q of isoRaw) isoCount.set(q, (isoCount.get(q) ?? 0) + 1);
const list = [...isoCount.keys()].filter((q) => !opt.at || opt.at === q).map((q) => q.split(',').map(Number) as [number, number]);

// block store over the generated chunks
const store: Store = {
  get(x, y, z) { const c = chunks.get((x >> 4) + '_' + (z >> 4)); return c ? c.blocks[((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15)] : 0; },
  set(x, y, z, s) { const c = chunks.get((x >> 4) + '_' + (z >> 4)); if (!c) return false; c.blocks[((y - MIN_Y) * 16 + (z & 15)) * 16 + (x & 15)] = s; return true; },
  loaded(cx, cz) { return chunks.has(cx + '_' + cz); },
  ticking() { return true; },
};
const sim = new Sim(blocks, info, deco.rules, deco.shapes, store, new LegacyRandom(1n));
let tDeco = 0, tPost = 0, nMarks = 0;
const order = opt.order ?? 'center';
for (const [cx, cz] of list) {
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) terrain(cx + dx, cz + dz);
  const cs: C[] = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cs.push(terrain(cx + dx, cz + dz));
  let t = Date.now();
  deco.repeat = isoCount.get(cx + ',' + cz) ?? 1;
  const r = deco.decorate(cx, cz, cs.map((c) => c.blocks), cs.map((c) => c.biomes), cs.map((c) => c.wsWG), cs.map((c) => c.ofWG));
  tDeco += Date.now() - t; t = Date.now();
  if (order === 'none') continue;
  // marks per chunk: terrain first, then features
  const marks = new Map<string, number[]>();
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const c = terrain(cx + dx, cz + dz), out: number[] = [];
    for (const p of c.post) out.push((cx + dx) * 16 + (p & 15), (p >> 8) + MIN_Y, (cz + dz) * 16 + ((p >> 4) & 15));
    marks.set((cx + dx) + '_' + (cz + dz), out);
  }
  for (let i = 0; i < r.post.length; i += 3) { const m = marks.get((r.post[i] >> 4) + '_' + (r.post[i + 2] >> 4)); if (m) m.push(r.post[i], r.post[i + 1], r.post[i + 2]); }
  const ring: [number, number][] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) ring.push([dx, dz]);
  if (order === 'center') ring.sort((a, b) => (Math.abs(a[0]) + Math.abs(a[1]) === 0 ? -1 : 0) - (Math.abs(b[0]) + Math.abs(b[1]) === 0 ? -1 : 0));
  if (order === 'zx') ring.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  if (order === 'rev') ring.reverse();
  for (const [dx, dz] of ring) { const m = marks.get((cx + dx) + '_' + (cz + dz))!; nMarks += m.length / 3; sim.postProcess(m); }
  tPost += Date.now() - t;
}
let total = 0, bad = 0; const kinds = new Map<string, number>(); const ex: string[] = []; const perPos = new Map<string, number>();
for (const [px, pz] of list) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
  const cx = px + dx, cz = pz + dz;
  if (!fs.existsSync(`${dir}/${cx}_${cz}.u16`)) { console.log('no truth for', cx, cz); continue; }
  const truth = new Uint16Array(fs.readFileSync(`${dir}/${cx}_${cz}.u16`).buffer.slice(0)), ours = terrain(cx, cz).blocks;
  for (let i = 0; i < truth.length; i++) {
    total++;
    const a = truth[i], b = ours[i];
    if (a === b) continue;
    bad++; perPos.set(px + ',' + pz, (perPos.get(px + ',' + pz) ?? 0) + 1);
    const an = blocks.name(a), bn = blocks.name(b), k = an === bn ? `${an} (state)` : `${an} -> ${bn}`; kinds.set(k, (kinds.get(k) ?? 0) + 1);
    if (ex.length < +(opt.ex ?? 14) && (!opt.show || an === opt.show || bn === opt.show)) { const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) + MIN_Y; ex.push(`${cx * 16 + x},${y},${cz * 16 + z}: ${an}${JSON.stringify(blocks.propsOf(a))} -> ${bn}${JSON.stringify(blocks.propsOf(b))}`); }
  }
}
console.log(`positions ${list.length}, decoration ${(tDeco / list.length).toFixed(1)} ms, post-processing ${(tPost / list.length).toFixed(1)} ms per position (${nMarks} marks, ${sim.stats.sets} block changes, ${sim.pendingTicks()} ticks pending), mismatches ${bad}/${total}`);
console.log('missing feature types:', [...deco.missing.entries()].map(([k, v]) => `${k} ${v}`).join(', '));
console.log([...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, +(opt.n ?? 20)).map(([k, v]) => `${v}x ${k}`).join('\n'));
console.log(ex.join('\n'));
console.log('per position:', [...perPos.entries()].map(([k, v]) => `${k}: ${v}`).join(' | '));
