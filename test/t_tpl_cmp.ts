// Compares the template pieces of structure starts (woodland mansions and the like) with the ones the game saved.
// usage: tsx test/t_tpl_cmp.ts <starts.json from oracle/structs2.py>
import fs from 'node:fs';
import { TerrainGenerator } from '../src/gen/chunkgen';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { StructureSystem } from '../src/gen/struct/starts';
import { initWasm } from '../src/gen/wasm/host';
initWasm();
const truth = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const sj = JSON.parse(fs.readFileSync('public/structures.json', 'utf8'));
const gen = new TerrainGenerator(data, blocks, 12345n);
const sys = new StructureSystem(sj, data.biomeTags, gen, blocks, info, 12345n, new Uint8Array(blocks.stateBlock.length));
const ROT: Record<string, number> = { NONE: 0, CLOCKWISE_90: 1, CLOCKWISE_180: 2, COUNTERCLOCKWISE_90: 3 }, MI: Record<string, number> = { NONE: 0, LEFT_RIGHT: 1, FRONT_BACK: 2 };
for (const t of truth.starts) {
  const ours = sys.startsAt(t.cx, t.cz).find((s) => s.id === t.id);
  if (!ours) { console.log(`${t.id} ${t.cx},${t.cz}: MISSING (${t.pieces.length} pieces in the game)`); continue; }
  let bad = 0;
  const n = Math.max(ours.pieces.length, t.pieces.length);
  for (let i = 0; i < n; i++) {
    const a = ours.pieces[i] as any, b = t.pieces[i];
    const sa = a ? `${a.templateName} ${a.pos.join(',')} r${a.ps.rot} m${a.ps.mirror} [${a.box.x0},${a.box.y0},${a.box.z0},${a.box.x1},${a.box.y1},${a.box.z1}]` : '-';
    const sb = b ? `${b.t} ${b.tp.join(',')} r${ROT[b.rot] ?? b.rot} m${MI[b.mi] ?? b.mi} [${(b.bb ?? []).join(',')}]` : '-';
    if (sa !== sb) { bad++; if (bad <= 8) console.log(`  #${i}\n    ours ${sa}\n    game ${sb}`); }
  }
  console.log(`${t.id} ${t.cx},${t.cz}: ${t.pieces.length} pieces in the game, ${ours.pieces.length} ours, ${bad} differ`);
}
