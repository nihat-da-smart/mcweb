import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
const [dir, oursDir, ...cols] = process.argv.slice(2);
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const ab = (n: string) => n.replace('warped_', 'w_').replace('nether_', 'n_').replace('_block', '').replace('twisting_vines', 'tv').replace('shroomlight', 'SHR');
for (const c of cols) {
  const [x, y0, z, y1] = c.split(',').map(Number), cx = x >> 4, cz = z >> 4;
  const t = new Uint16Array(fs.readFileSync(`${dir}/${cx}_${cz}.u16`).buffer.slice(0)), o = new Uint16Array(fs.readFileSync(`${oursDir}/${cx}_${cz}.u16`).buffer.slice(0));
  let s = `${x},${z}:`;
  for (let y = y0; y <= y1; y++) { const i = ((y + 64) * 16 + (z & 15)) * 16 + (x & 15), a = ab(blocks.name(t[i])), b = ab(blocks.name(o[i])); s += ` ${y}:${a}${a === b ? '' : '/' + b}`; }
  console.log(s);
}
