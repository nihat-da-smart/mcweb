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
// particle sprites and the blob shadow go next to them (the renderer loads all of these by name on first use),
// and the particle definitions (which sprites a particle type cycles through) become one small file
const tex = path.join(clientDir, 'assets/minecraft/textures');
let np = 0;
if (fs.existsSync(path.join(tex, 'particle'))) { const before = n; walk(path.join(tex, 'particle'), path.join(dst, '_particle')); np = n - before; }
// rain and snow (WeatherEffectRenderer)
for (const n of ['rain', 'snow']) if (fs.existsSync(path.join(tex, 'environment', n + '.png'))) { fs.mkdirSync(path.join(dst, '_env'), { recursive: true }); fs.copyFileSync(path.join(tex, 'environment', n + '.png'), path.join(dst, '_env', n + '.png')); }
if (fs.existsSync(path.join(tex, 'misc/shadow.png'))) { fs.mkdirSync(path.join(dst, '_misc'), { recursive: true }); fs.copyFileSync(path.join(tex, 'misc/shadow.png'), path.join(dst, '_misc/shadow.png')); }
const defs = {}, pdir = path.join(clientDir, 'assets/minecraft/particles');
if (fs.existsSync(pdir)) for (const f of fs.readdirSync(pdir).sort()) {
  if (!f.endsWith('.json')) continue;
  const j = JSON.parse(fs.readFileSync(path.join(pdir, f), 'utf8'));
  if (Array.isArray(j.textures)) defs[f.slice(0, -5)] = j.textures.map((t) => String(t).replace('minecraft:', ''));
}
fs.writeFileSync(path.resolve('public/particles.json'), JSON.stringify(defs));
console.log(`entity textures: ${n - np}, particle sprites: ${np}, particle types: ${Object.keys(defs).length}`);
