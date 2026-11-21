// Compares TS density/noise evaluation with the real game (Java probe). usage: tsx test/t_density.ts [seed]
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { RandomState } from '../src/gen/state';
import { SamplerContext, EMPTY_UNCACHED, Volume } from '../src/gen/density';
const seed = BigInt(process.argv[2] ?? '12345');
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const rs = new RandomState(data, seed);
let s = 987654321; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) | 0; return ((s >>> 8) & 0xffffff) / 0x1000000; };
const ri = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const queries: string[] = []; const mine: (() => number[])[] = []; const labels: string[] = [];
const bits = (v: number) => { const b = new Float32Array([v]); return new Int32Array(b.buffer)[0]; };
for (const n of ['continentalness', 'erosion', 'surface', 'offset', 'aquifer_barrier', 'jagged', 'temperature', 'ore_gap'])
  for (let i = 0; i < 40; i++) { const x = (rnd() - 0.5) * 3000, y = (rnd() - 0.5) * 300, z = (rnd() - 0.5) * 3000; queries.push(`n minecraft:${n} ${x} ${y} ${z}`); labels.push('noise ' + n); mine.push(() => [rs.noise(n).get(x, y, z)]); }
const fns = Object.keys(data.density).filter((k) => k.startsWith('minecraft:overworld/') || !k.includes('/'));
for (const k of fns) for (let i = 0; i < 60; i++) {
  const x = ri(-2000, 2000), y = ri(-64, 319), z = ri(-2000, 2000);
  queries.push(`v ${k} ${x} ${y} ${z}`); labels.push('value ' + k);
  mine.push(() => [rs.compiler.getSampler(rs.compiler.ref(k)).sampleValue(EMPTY_UNCACHED, x, y, z)]);
}
for (const k of fns) for (let i = 0; i < 3; i++) {
  const cx = ri(-60, 60) * 16, cz = ri(-60, 60) * 16;
  const vols = [[16, 384, 16, cx, -64, cz, 1, 1, 1], [4, 96, 4, cx, -64, cz, 4, 4, 4], [5, 1, 5, cx, 0, cz, 4, 1, 4], [3, 7, 2, cx + 3, 11, cz - 5, 1, 1, 1]];
  const a = vols[i % vols.length + (i === 2 ? 1 : 0)] ?? vols[0];
  queries.push(`V ${k} ${a.join(' ')}`); labels.push('volume ' + k);
  mine.push(() => { const vol = new Volume(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8]); const out = new Float32Array(vol.size); const ctx = new SamplerContext(true); rs.compiler.getSampler(rs.compiler.ref(k)).sampleVolume(ctx, out, vol); return Array.from(out); });
}
const probe = '/home/claude/work/oracle/probe';
const cp = '.:' + fs.readFileSync(probe + '/cp.txt', 'utf8').trim();
execFileSync('/usr/lib/jvm/java-25-openjdk-amd64/bin/java', ['-cp', cp, 'Probe', String(seed), '/tmp/probe_out.txt'], { cwd: probe, input: queries.join('\n') + '\n', stdio: ['pipe', 'ignore', 'ignore'] });
const truth = fs.readFileSync('/tmp/probe_out.txt', 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number));
const stats = new Map<string, { n: number; bad: number; maxd: number; ex?: string }>();
for (let i = 0; i < queries.length; i++) {
  let got: number[]; let err = '';
  try { got = mine[i](); } catch (e: any) { got = []; err = e.message; }
  const st = stats.get(labels[i]) ?? { n: 0, bad: 0, maxd: 0 }; stats.set(labels[i], st);
  const t = truth[i];
  if (err) { st.n++; st.bad++; st.ex = 'ERR ' + err; continue; }
  for (let j = 0; j < t.length; j++) {
    st.n++;
    if (bits(got[j]) !== t[j]) { st.bad++; const tv = new Float32Array(new Int32Array([t[j]]).buffer)[0]; const d = Math.abs(tv - got[j]); if (d > st.maxd || !st.ex) { st.maxd = Math.max(d, st.maxd); st.ex = `${queries[i].slice(0, 70)} [${j}] java=${tv} ts=${got[j]}`; } }
  }
}
let allOk = true;
for (const [k, v] of stats) if (v.bad) { allOk = false; console.log(`MISMATCH ${k}: ${v.bad}/${v.n} maxdiff=${v.maxd.toExponential(2)} e.g. ${v.ex}`); }
console.log(allOk ? `ALL MATCH (${queries.length} queries, ${[...stats.values()].reduce((a, b) => a + b.n, 0)} values)` : 'some mismatches');
