// usage: node tools/build-entities.mjs <extracted client dir>
// Copies the entity textures (chests, banners, skulls, mobs...) to public/entity. Their models come from tools/java/ModelDump.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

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
// the paintings and their back (the paintings atlas)
if (fs.existsSync(path.join(tex, 'painting'))) walk(path.join(tex, 'painting'), path.join(dst, '_painting'));
// the map's paper and the marks drawn on maps (MapRenderer, the map decorations atlas)
if (fs.existsSync(path.join(tex, 'map'))) walk(path.join(tex, 'map'), path.join(dst, '_map'));
// rain and snow (WeatherEffectRenderer)
for (const n of ['rain', 'snow', 'end_sky']) if (fs.existsSync(path.join(tex, 'environment', n + '.png'))) { fs.mkdirSync(path.join(dst, '_env'), { recursive: true }); fs.copyFileSync(path.join(tex, 'environment', n + '.png'), path.join(dst, '_env', n + '.png')); }
// the End's flash (SkyRenderer.END_FLASH_SPRITE, in the celestial atlas)
if (fs.existsSync(path.join(tex, 'environment', 'celestial', 'end_flash.png'))) { fs.mkdirSync(path.join(dst, '_env'), { recursive: true }); fs.copyFileSync(path.join(tex, 'environment', 'celestial', 'end_flash.png'), path.join(dst, '_env', 'end_flash.png')); }
// the world border's forcefield (WorldBorderRenderer.FORCEFIELD_LOCATION)
if (fs.existsSync(path.join(tex, 'misc', 'forcefield.png'))) { fs.mkdirSync(path.join(dst, '_env'), { recursive: true }); fs.copyFileSync(path.join(tex, 'misc', 'forcefield.png'), path.join(dst, '_env', 'forcefield.png')); }
// armour trims (PalettedTextureManager): each pattern of each armour layer in the colours of each trim palette, as
// _trims/<layer>/<pattern>_<palette>.png; a pattern's .mcmeta names the palette its own colours come from
let nt = 0;
{
  const trims = path.join(tex, 'trims/entity'), pals = path.join(tex, 'palettes');
  const read = (p) => PNG.sync.read(fs.readFileSync(p));
  const palettes = fs.existsSync(path.join(pals, 'trim')) ? fs.readdirSync(path.join(pals, 'trim')).filter((f) => f.endsWith('.png')).sort() : [];
  for (const layer of fs.existsSync(trims) ? fs.readdirSync(trims).sort() : []) {
    const dir = path.join(trims, layer); if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort()) {
      const meta = fs.existsSync(path.join(dir, f + '.mcmeta')) ? JSON.parse(fs.readFileSync(path.join(dir, f + '.mcmeta'), 'utf8')) : {};
      const baseName = String(meta.palette?.base_palette ?? 'trim_base').replace(/^minecraft:/, ''), basePath = path.join(pals, baseName + '.png');
      if (!fs.existsSync(basePath)) continue;
      const src = read(path.join(dir, f)), k = read(basePath).data;
      for (const pf of palettes) {
        const v = read(path.join(pals, 'trim', pf)).data; if (v.length !== k.length) continue;
        // PaletteMapping: a colour of the base palette becomes the one at its place in the other, alpha kept
        const map = new Map();
        for (let i = 0; i < k.length; i += 4) if (k[i + 3] !== 0) map.set((k[i] << 16) | (k[i + 1] << 8) | k[i + 2], i);
        const out = new PNG({ width: src.width, height: src.height }), d = src.data, o = out.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3], j = a === 0 ? undefined : map.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
          if (j === undefined) { o[i] = d[i]; o[i + 1] = d[i + 1]; o[i + 2] = d[i + 2]; o[i + 3] = a; continue; }
          o[i] = v[j]; o[i + 1] = v[j + 1]; o[i + 2] = v[j + 2]; o[i + 3] = Math.trunc((a * v[j + 3]) / 255);
        }
        fs.mkdirSync(path.join(dst, '_trims', layer), { recursive: true });
        fs.writeFileSync(path.join(dst, '_trims', layer, f.slice(0, -4) + '_' + pf), PNG.sync.write(out)); nt++;
      }
    }
  }
}
if (fs.existsSync(path.join(tex, 'misc/shadow.png'))) { fs.mkdirSync(path.join(dst, '_misc'), { recursive: true }); fs.copyFileSync(path.join(tex, 'misc/shadow.png'), path.join(dst, '_misc/shadow.png')); }
const defs = {}, pdir = path.join(clientDir, 'assets/minecraft/particles');
if (fs.existsSync(pdir)) for (const f of fs.readdirSync(pdir).sort()) {
  if (!f.endsWith('.json')) continue;
  const j = JSON.parse(fs.readFileSync(path.join(pdir, f), 'utf8'));
  if (Array.isArray(j.textures)) defs[f.slice(0, -5)] = j.textures.map((t) => String(t).replace('minecraft:', ''));
}
fs.writeFileSync(path.resolve('public/particles.json'), JSON.stringify(defs));
console.log(`entity textures: ${n - np}, particle sprites: ${np}, particle types: ${Object.keys(defs).length}, armour trims: ${nt}`);
