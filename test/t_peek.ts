import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const [dir, ...pts] = process.argv.slice(2);
for (const p of pts) {
  const [x, y, z] = p.split(',').map(Number); const cx = x >> 4, cz = z >> 4;
  const t = new Uint16Array(fs.readFileSync(`${dir}/${cx}_${cz}.u16`).buffer.slice(0));
  const s = t[((y + 64) * 16 + (z & 15)) * 16 + (x & 15)];
  console.log(p, blocks.name(s), JSON.stringify(blocks.propsOf(s)));
}
