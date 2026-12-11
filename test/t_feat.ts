// Compares decorated chunks with chunks produced by the real game.
// usage: tsx test/t_feat.ts <truthdir> <x0> <x1> <z0> <z1> [only=a,b] [show=block] [n=30]
import fs from 'node:fs';
import { initWasm } from '../src/gen/wasm/host';
if (process.env.WASM === '1') console.log('WebAssembly noise:', initWasm());
import { TerrainGenerator, MIN_Y } from '../src/gen/chunkgen';
import { Decorator } from '../src/gen/decorate';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { StructurePlacer } from '../src/gen/struct/place';
import { biomeSteps, flatFeatures } from '../src/gen/presets';
const [dir, x0s, x1s, z0s, z1s, ...rest] = process.argv.slice(2);
const x0 = +x0s, x1 = +x1s, z0 = +z0s, z1 = +z1s;
const opt: Record<string, string> = {}; for (const a of rest) { const [k, v] = a.split('='); opt[k] = v ?? '1'; }
const data0 = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
// dim=the_nether / the_end: that dimension's settings over the shared data (as the worker builds it)
const dimArg = process.argv.find((a) => a.startsWith('dim='))?.slice(4), dd = dimArg ? data0.dims['minecraft:' + dimArg] : null;
const data = dd ? { ...data0, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? data0.featureOrder, dimId: 'minecraft:' + dimArg } : data0;
// norarity=1: the oracle datapack was built with NORARITY=1 (rarity filters removed from the kept features)
if (opt.norarity && opt.only) for (const n of opt.only.split(',')) { const p = data.placed['minecraft:' + n.replace('minecraft:', '')]; if (p) p.placement = p.placement.filter((m: any) => m.type !== 'minecraft:rarity_filter'); }
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
// single=<biome>: the Single Biome world type (one biome everywhere, decorated with that biome's features alone)
const single = opt.single ? 'minecraft:' + opt.single.replace('minecraft:', '') : null;
// flat=<preset>: a superflat world of that preset (default: the Superflat world type's own settings, as a server makes it)
const flat = !opt.flat ? null : opt.flat === 'default' ? data.worldPresets.find((p: any) => p.id === 'minecraft:flat').overworld.settings : data.flatPresets.find((p: any) => p.id === 'minecraft:' + opt.flat).settings;
const gen = new TerrainGenerator(data, blocks, 12345n, single ? { fixedBiome: single } : flat ? { flat } : {});
const deco = new Decorator(data, blocks, info, gen, 12345n);
if (single && !process.env.NOSB) deco.useSingleBiome(gen.fixed, biomeSteps(data, single));
if (flat) deco.useSingleBiome(gen.fixed, flatFeatures(data, gen, flat));
// structs=1: structures shape the terrain and are placed with the features (structures.json)
if (process.argv.includes('structs=1')) {
  const sj = JSON.parse(fs.readFileSync('public/structures.json', 'utf8')), dyn = new Uint8Array(blocks.stateBlock.length);
  for (let s = 0; s < dyn.length; s++) if (blocks.names[blocks.stateBlock[s]].endsWith('shulker_box')) dyn[s] = 1;
  const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, 12345n, dyn);
  gen.beardifier = (cx, cz) => sys.beardifier(cx, cz);
  deco.structures = new StructurePlacer(deco, sys);
}
if (opt.ld) (globalThis as any).__ld = true;
// isolated oracle chunks have no light data at all around them (see Rules.genLight)
if (opt.iso || opt.isopos) deco.rules.genLight = +(opt.light ?? 15);
const trace = opt.trace ? new Map<string, string>() : null; deco.L.trace = trace;
if (opt.only) deco.only = new Set(opt.only.split(',').map((s) => (s.includes(':') ? s : 'minecraft:' + s)));
const cache = (process.argv.includes('structs=1') ? '/tmp/tcache_s' : '/tmp/tcache') + (dimArg ? '_' + dimArg : '') + (single ? '_' + single.slice(10) : '') + (flat ? '_flat_' + opt.flat : ''); fs.mkdirSync(cache, { recursive: true });
interface C { blocks: Uint16Array; biomes: Uint8Array; wsWG: Int16Array; ofWG: Int16Array; }
const chunks = new Map<string, C>();
const t0 = Date.now();
function terrain(cx: number, cz: number): C {
  const k = cx + '_' + cz; let c = chunks.get(k);
  if (c) return c;
  const file = `${cache}/${k}.bin`;
  if (fs.existsSync(file)) {
    const b = fs.readFileSync(file); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    c = { blocks: new Uint16Array(ab, 0, 98304), wsWG: new Int16Array(ab, 196608, 256), ofWG: new Int16Array(ab, 196608 + 512, 256), biomes: new Uint8Array(ab, 196608 + 1024, 1536) };
  } else {
    const r = gen.generate(cx, cz, 3);
    c = { blocks: r.blocks, biomes: r.biomes, wsWG: r.wsWG, ofWG: r.ofWG };
    const out = new Uint8Array(196608 + 1024 + 1536);
    out.set(new Uint8Array(r.blocks.buffer, r.blocks.byteOffset, 196608), 0); out.set(new Uint8Array(r.wsWG.buffer, r.wsWG.byteOffset, 512), 196608); out.set(new Uint8Array(r.ofWG.buffer, r.ofWG.byteOffset, 512), 196608 + 512); out.set(r.biomes, 196608 + 1024);
    fs.writeFileSync(file, out);
  }
  chunks.set(k, c); return c;
}

const t1 = Date.now();
let n = 0;
let list: [number, number][] = [];
for (let cz = z0 - 1; cz <= z1 + 1; cz++) for (let cx = x0 - 1; cx <= x1 + 1; cx++) list.push([cx, cz]);
// iso=x0,x1,z0,z1,spacing: only the chunks of that lattice were decorated by the oracle (isolated from each other)
if (opt.iso) { const [a0, a1, b0, b1, sp] = opt.iso.split(',').map(Number); list = []; for (let cx = a0; cx <= a1; cx += sp) for (let cz = b0; cz <= b1; cz += sp) list.push([cx, cz]); }
// isopos=file with "cx,cz;cx,cz;...": isolated decorated chunks anywhere; the 3x3 around each is compared
const isoRaw = opt.isopos ? fs.readFileSync(opt.isopos, 'utf8').trim().split(';').filter((q) => q) : [];
const isoCount = new Map<string, number>(); for (const q of isoRaw) isoCount.set(q, (isoCount.get(q) ?? 0) + 1);
const isoList: [number, number][] | null = opt.isopos ? [...new Set(isoRaw)].map((q) => q.split(',').map(Number) as [number, number]) : null;
if (isoList) list = isoList.filter((p) => !opt.at || opt.at === p.join(','));
if (!isoList) for (let cz = z0 - 2; cz <= z1 + 2; cz++) for (let cx = x0 - 2; cx <= x1 + 2; cx++) terrain(cx, cz);
const ord = opt.order ?? 'xz';
if (ord === 'xz') list.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
const ring = (p: [number, number]) => (p[0] < x0 || p[0] > x1 || p[1] < z0 || p[1] > z1 ? 1 : 0);
const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, cheb = (p: [number, number]) => Math.max(Math.abs(p[0] - mx), Math.abs(p[1] - mz));
if (ord === 'ring') list.sort((p, q) => cheb(p) - cheb(q) || p[0] - q[0] || p[1] - q[1]);
if (ord === 'ringr') list.sort((p, q) => cheb(q) - cheb(p) || p[0] - q[0] || p[1] - q[1]);
if (ord === 'inner') list.sort((p, q) => ring(p) - ring(q) || p[0] - q[0] || p[1] - q[1]);
if (ord === 'innerzx') list.sort((p, q) => ring(p) - ring(q) || p[1] - q[1] || p[0] - q[0]);
if (ord === 'file') { const o: [number, number][] = JSON.parse(fs.readFileSync(opt.orderfile, 'utf8')); const rank = new Map(o.map((p, i) => [p.join(','), i] as [string, number])); list.sort((p, q) => (rank.get(p.join(',')) ?? 1e9) - (rank.get(q.join(',')) ?? 1e9)); }
if (ord === 'xzr') list.sort((p, q) => q[0] - p[0] || q[1] - p[1]);
if (ord === 'zxr') list.reverse();
if (ord === 'xrz') list.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
if (ord === 'xzr2') list.sort((p, q) => p[0] - q[0] || q[1] - p[1]);
if (ord === 'zrx') list.sort((p, q) => q[1] - p[1] || p[0] - q[0]);
if (ord === 'zxr2') list.sort((p, q) => p[1] - q[1] || q[0] - p[0]);
for (const [cx, cz] of list) {
  const cs: C[] = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cs.push(terrain(cx + dx, cz + dz));
  deco.repeat = isoCount.get(cx + ',' + cz) ?? 1;
  const dr = deco.decorate(cx, cz, cs.map((c) => c.blocks), cs.map((c) => c.biomes), cs.map((c) => c.wsWG), cs.map((c) => c.ofWG)); n++;
  // bes=1: the loot containers and the entities the structures placed
  if (opt.bes) { for (const b of dr.bes) if (b.nbt?.LootTable) console.log('be', b.x, b.y, b.z, b.nbt.LootTable, b.nbt.LootTableSeed); for (const e of dr.ents) console.log('ent', JSON.stringify(e)); }
}
const t2 = Date.now();
// dump=dir: our decorated chunks of the compared area, as <cx>_<cz>.u16
if (opt.dump) { fs.mkdirSync(opt.dump, { recursive: true }); for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) { const b = terrain(cx, cz).blocks; fs.writeFileSync(`${opt.dump}/${cx}_${cz}.u16`, new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); } }
const attributed = new Map<string, number>(), unattributed = new Map<string, number>();
let total = 0, bad = 0; const kinds = new Map<string, number>(); const ex: string[] = []; const want = new Map<string, number>(), got = new Map<string, number>();
const grid = new Map<string, number>();
const compare: [number, number][] = [];
if (isoList) { for (const [px, pz] of list) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) compare.push([px + dx, pz + dz]); }
else for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) compare.push([cx, cz]);
const perPos = new Map<string, number>();
for (const [cx, cz] of compare) {
  if (!fs.existsSync(`${dir}/${cx}_${cz}.u16`)) { console.log('no truth for', cx, cz); continue; }
  const truth = new Uint16Array(fs.readFileSync(`${dir}/${cx}_${cz}.u16`).buffer.slice(0)), ours = terrain(cx, cz).blocks;
  for (let i = 0; i < truth.length; i++) {
    total++;
    const a = truth[i], b = ours[i];
    if (opt.count) { const an = blocks.name(a), bn = blocks.name(b); if (an === opt.count) want.set('truth', (want.get('truth') ?? 0) + 1); if (bn === opt.count) got.set('ours', (got.get('ours') ?? 0) + 1); }
    if (a === b) continue;
    if (opt.ymin !== undefined && (i >> 8) + MIN_Y < +opt.ymin) continue;
    if (opt.ymax !== undefined && (i >> 8) + MIN_Y > +opt.ymax) continue;
    bad++; grid.set(cx + ',' + cz, (grid.get(cx + ',' + cz) ?? 0) + 1);
    if (isoList) { const near = list.find((p) => Math.abs(p[0] - cx) <= 1 && Math.abs(p[1] - cz) <= 1)!; perPos.set(near.join(','), (perPos.get(near.join(',')) ?? 0) + 1); }
    if (trace) {
      const w = trace.get(`${cx * 16 + (i & 15)},${(i >> 8) + MIN_Y},${cz * 16 + ((i >> 4) & 15)}`);
      if (w) attributed.set(w, (attributed.get(w) ?? 0) + 1); else unattributed.set(blocks.name(a), (unattributed.get(blocks.name(a)) ?? 0) + 1);
    }
    if (opt.writer && trace && (trace.get(`${cx * 16 + (i & 15)},${(i >> 8) + MIN_Y},${cz * 16 + ((i >> 4) & 15)}`) ?? 'none') !== 'minecraft:' + opt.writer) continue;
    const an = blocks.name(a), bn = blocks.name(b), k = an === bn ? `${an} (state)` : `${an} -> ${bn}`; kinds.set(k, (kinds.get(k) ?? 0) + 1);
    if (ex.length < +(opt.ex ?? 14) && (!opt.show || an === opt.show || bn === opt.show)) { const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) + MIN_Y; ex.push(`${cx * 16 + x},${y},${cz * 16 + z}: ${an}${JSON.stringify(blocks.propsOf(a))} -> ${bn}${JSON.stringify(blocks.propsOf(b))}`); }
  }
}
console.log(`terrain ${((t1 - t0) / 1000).toFixed(1)}s, decoration ${((t2 - t1) / n).toFixed(1)} ms/chunk (${n} chunks), mismatches ${bad}/${total} (${((bad / total) * 100).toFixed(4)}%)`);
if (opt.count) console.log('count', opt.count, 'truth', want.get('truth') ?? 0, 'ours', got.get('ours') ?? 0);
console.log('missing feature types:', [...deco.missing.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
console.log([...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, +(opt.n ?? 30)).map(([k, v]) => `${v}x ${k}`).join('\n'));
console.log(ex.join('\n'));
if (isoList) {
  const names: Record<string, [number, number][]> = fs.existsSync('/tmp/biome_pos.json') ? JSON.parse(fs.readFileSync('/tmp/biome_pos.json', 'utf8')) : {};
  const label = (k: string) => Object.entries(names).filter(([, v]) => v.some((p) => p.join(',') === k)).map(([n]) => n).join('+');
  console.log('per position:', list.map((p) => `${p.join(',')} ${label(p.join(','))}: ${perPos.get(p.join(',')) ?? 0}`).join(' | '));
}
if (opt.grid && !isoList) for (let cz = z0; cz <= z1; cz++) { let row = String(cz).padStart(4) + ' '; for (let cx = x0; cx <= x1; cx++) row += String(grid.get(cx + ',' + cz) ?? 0).padStart(6); console.log(row); }
if (trace) {
  const order: string[] = data.featureOrder.flat().map((n: string) => (n.includes(':') ? n : 'minecraft:' + n));
  console.log('mismatches at positions we wrote, by feature (in generation order):');
  console.log(order.filter((n) => attributed.has(n)).map((n) => `${n.replace('minecraft:', '')} ${attributed.get(n)}`).join(', '));
  console.log('truth blocks at positions we never wrote:', [...unattributed.entries()].sort((p, q) => q[1] - p[1]).slice(0, 40).map(([k, v]) => `${k} ${v}`).join(', '));
}
