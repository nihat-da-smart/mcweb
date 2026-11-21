// usage: node tools/build-entities.mjs <extracted client dir>
// Copies the entity textures (chests, banners, skulls, mobs...) to public/entity. Their models come from tools/java/ModelDump.
import fs from 'node:fs';
import path from 'node:path';

const clientDir = path.resolve(process.argv[2] ?? '.cache/client');
const src = path.join(clientDir, 'assets/minecraft/textures/entity'), dst = path.resolve('public/entity');
if (!fs.existsSync(src)) { console.error('no entity textures in ' + clientDir); process.exit(1); }
fs.rmSync(dst, { recursive: true, force: true });
let n = 0;
const walk = (dir, out) => {
  fs.mkdirSync(out, { recursive: true });
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, path.join(out, e.name)); else if (e.name.endsWith('.png')) { fs.copyFileSync(p, path.join(out, e.name)); n++; }
  }
};
walk(src, dst);
console.log(`entity textures: ${n}`);
