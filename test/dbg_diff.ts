// mismatches of one chunk: truth vs dumped ours, grouped by column
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
const [dir, cxS, czS, oursDir] = process.argv.slice(2);
const cx = +cxS, cz = +czS;
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8')));
const t = new Uint16Array(fs.readFileSync(`${dir}/${cx}_${cz}.u16`).buffer.slice(0)), o = new Uint16Array(fs.readFileSync(`${oursDir}/${cx}_${cz}.u16`).buffer.slice(0));
const lines: string[] = [];
for (let i = 0; i < t.length; i++) if (t[i] !== o[i]) { const x = (i & 15) + cx * 16, z = ((i >> 4) & 15) + cz * 16, y = (i >> 8) - 64; lines.push(`${x},${y},${z} ${blocks.name(t[i])} -> ${blocks.name(o[i])}`); }
console.log(lines.length); console.log(lines.slice(0, +(process.argv[6] ?? 60)).join('\n'));
