// Finds chunk positions for every overworld biome (seed 12345). usage: tsx test/find_biomes.ts [range chunks] [per biome]
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const gen = new TerrainGenerator(data, blocks, 12345n);
const R = +(process.argv[2] ?? 500), PER = +(process.argv[3] ?? 2), STEP = 6;
const found = new Map<string, [number, number][]>();
const want = gen.biomeNames.length;
const at = (cx: number, cz: number, y: number) => gen.biomeNames[gen.uncachedBiome(cx * 4 + 2, y >> 2, cz * 4 + 2)];
outer: for (let ring = 0; ring <= R; ring += STEP) {
  for (let cx = -ring; cx <= ring; cx += STEP) for (let cz = -ring; cz <= ring; cz += STEP) {
    if (Math.max(Math.abs(cx), Math.abs(cz)) !== ring) continue;
    for (const y of [70, 0, -45]) {
      const b = at(cx, cz, y); const l = found.get(b) ?? found.set(b, []).get(b)!;
      if (l.length >= PER) continue;
      // prefer positions where the neighbouring chunks have the same biome at that height
      if (at(cx + 1, cz, y) !== b || at(cx - 1, cz, y) !== b || at(cx, cz + 1, y) !== b || at(cx, cz - 1, y) !== b) continue;
      if (l.some((p) => Math.abs(p[0] - cx) < 12 && Math.abs(p[1] - cz) < 12)) continue;
      l.push([cx, cz]);
    }
  }
  if (found.size >= want && [...found.values()].every((l) => l.length >= PER)) break outer;
}
const out: Record<string, [number, number][]> = {}; for (const [k, v] of found) out[k.replace('minecraft:', '')] = v;
fs.writeFileSync('/tmp/biome_pos.json', JSON.stringify(out));
console.log(Object.keys(out).length, 'of', want, 'biomes');
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.map((p) => p.join(',')).join(' ')}`).join('\n'));
console.log('missing:', gen.biomeNames.filter((n) => !found.has(n)).join(' '));
