// Structures from the extracted client jar into public/structures.json: the structure sets (where structures may
// start), the structures, the jigsaw template pools, every processor list and every structure template.
// A template's blocks are packed as base64 (x, y, z, palette index: one byte each, in the order of the file).
// usage: node tools/build-structures.mjs <extracted-jar-dir>
import fs from 'node:fs';
import path from 'node:path';
import { readNbt } from './nbt.mjs';
const [root] = process.argv.slice(2);
const data = path.join(root, 'data/minecraft');
const wg = path.join(data, 'worldgen');
const out = path.resolve('public');
fs.mkdirSync(out, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const walk = (dir, base = '') => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base + e.name + '/') : [base + e.name])) : []);
const registry = (dir) => { const o = {}; for (const f of walk(dir).sort()) if (f.endsWith('.json')) o['minecraft:' + f.slice(0, -5)] = readJson(path.join(dir, f)); return o; };
const short = (id) => id.replace(/^minecraft:/, '');
/** a palette entry as "name[key=value,...]" */
const stateString = (p) => {
  const props = p.Properties ?? p.properties;
  const keys = props ? Object.keys(props) : [];
  return short(p.Name ?? p.id) + (keys.length ? '[' + keys.map((k) => k + '=' + props[k]).join(',') + ']' : '');
};
const plain = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)));
const templates = {};
let blockCount = 0;
for (const f of walk(path.join(data, 'structure')).sort()) {
  if (!f.endsWith('.nbt')) continue;
  const n = readNbt(fs.readFileSync(path.join(data, 'structure', f)));
  const palettes = (n.palettes ?? [n.palette]).map((pal) => pal.map(stateString));
  const packed = Buffer.alloc(n.blocks.length * 4);
  const nbt = {};
  n.blocks.forEach((b, i) => {
    packed[i * 4] = b.pos[0]; packed[i * 4 + 1] = b.pos[1]; packed[i * 4 + 2] = b.pos[2]; packed[i * 4 + 3] = b.state;
    if (b.nbt) nbt[i] = plain(b.nbt);
  });
  const entities = (n.entities ?? []).map((e) => ({ pos: e.pos, blockPos: e.blockPos, nbt: plain(e.nbt) }));
  blockCount += n.blocks.length;
  const t = { size: n.size, palettes, blocks: packed.toString('base64') };
  if (Object.keys(nbt).length) t.nbt = nbt;
  if (entities.length) t.entities = entities;
  templates['minecraft:' + f.slice(0, -4)] = t;
}
const bundle = {
  sets: registry(path.join(wg, 'structure_set')),
  structures: registry(path.join(wg, 'structure')),
  pools: registry(path.join(wg, 'template_pool')),
  processors: registry(path.join(wg, 'processor_list')),
  templates,
};
fs.writeFileSync(path.join(out, 'structures.json'), JSON.stringify(bundle));
console.log('structures:', Object.keys(bundle.sets).length, 'sets,', Object.keys(bundle.structures).length, 'structures,', Object.keys(bundle.pools).length, 'pools,', Object.keys(templates).length, 'templates,', blockCount, 'blocks');
