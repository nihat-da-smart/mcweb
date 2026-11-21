// Builds public/blocks.json (block registry: names, properties, state id layout) from the data generator's blocks.json report.
// usage: node tools/build-blocks.mjs <reports-dir>
import fs from 'node:fs';
import path from 'node:path';
const reports = process.argv[2];
const src = JSON.parse(fs.readFileSync(path.join(reports, 'blocks.json'), 'utf8'));
const blocks = [];
for (const [name, b] of Object.entries(src)) {
  const props = Object.entries(b.properties ?? {}).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const base = Math.min(...b.states.map((s) => s.id));
  const def = b.states.find((s) => s.default).id - base;
  // verify layout: last property varies fastest
  for (const s of b.states) {
    let idx = 0;
    for (const [k, vals] of props) idx = idx * vals.length + vals.indexOf(s.properties[k]);
    if (idx !== s.id - base) throw new Error('unexpected state layout for ' + name);
  }
  blocks.push([name.replace(/^minecraft:/, ''), base, def, props, b.definition?.type?.replace(/^minecraft:/, '') ?? '']);
}
blocks.sort((a, b) => a[1] - b[1]);
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/blocks.json', JSON.stringify({ blocks }));
console.log('blocks', blocks.length, 'states', blocks.reduce((n, b) => n + b[3].reduce((m, p) => m * p[1].length, 1), 0));
