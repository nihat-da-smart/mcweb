// Copies sounds, sounds.json and the title panorama from the launcher's assets (the files the game downloads, which are
// not inside the jar) into public/. usage: node tools/build-sounds.mjs <assets> [index-id]
//   <assets> may be: the launcher "assets" folder (with indexes/ and objects/), a zip of that folder,
//   or a folder that already has the minecraft/sounds layout.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildLanguages, buildUnifont, buildResourcePacks } from './launcher-extras.mjs';

const [src, wantIndex] = process.argv.slice(2);
if (!src) { console.error('usage: build-sounds.mjs <assets folder or zip> [index id]'); process.exit(1); }
const pub = path.resolve('public');

// ---- minimal zip reader (central directory, stored and deflated entries, zip64 aware)
class Zip {
  constructor(file) {
    this.fd = fs.openSync(file, 'r'); const size = fs.fstatSync(this.fd).size;
    const tailLen = Math.min(size, 65557 + 20), tail = Buffer.alloc(tailLen); fs.readSync(this.fd, tail, 0, tailLen, size - tailLen);
    let e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); if (e < 0) throw new Error('not a zip file: ' + file);
    let count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
    const loc = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]));
    if (loc >= 0 && (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff)) {
      const off64 = Number(tail.readBigUInt64LE(loc + 8)), r = Buffer.alloc(56); fs.readSync(this.fd, r, 0, 56, off64);
      count = Number(r.readBigUInt64LE(32)); cdSize = Number(r.readBigUInt64LE(40)); cdOff = Number(r.readBigUInt64LE(48));
    }
    const cd = Buffer.alloc(cdSize); fs.readSync(this.fd, cd, 0, cdSize, cdOff);
    this.entries = new Map(); let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10); let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24), off = cd.readUInt32LE(p + 42);
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), name = cd.toString('utf8', p + 46, p + 46 + nl);
      let x = p + 46 + nl; const xe = x + el;
      while (x + 4 <= xe) { const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2); if (id === 1) { let q = x + 4; if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(q)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(q)); q += 8; } if (off === 0xffffffff) off = Number(cd.readBigUInt64LE(q)); } x += 4 + len; }
      this.entries.set(name, { method, csize, usize, off });
      p += 46 + nl + el + cl;
    }
  }
  has(name) { return this.entries.has(name); }
  names() { return [...this.entries.keys()]; }
  read(name) {
    const e = this.entries.get(name); if (!e) return null;
    const h = Buffer.alloc(30); fs.readSync(this.fd, h, 0, 30, e.off);
    const start = e.off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), buf = Buffer.alloc(e.csize); fs.readSync(this.fd, buf, 0, e.csize, start);
    return e.method === 0 ? buf : zlib.inflateRawSync(buf);
  }
}

// ---- source abstraction: read(virtualPath) -> Buffer | null, list() -> virtual paths
let read, list;
const stat = fs.statSync(src);
if (stat.isDirectory() && fs.existsSync(path.join(src, 'minecraft/sounds.json'))) {
  const walk = (d, b = '') => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), b + e.name + '/') : [b + e.name]));
  const all = walk(src);
  read = (p) => { const f = path.join(src, p); return fs.existsSync(f) ? fs.readFileSync(f) : null; }; list = () => all;
} else if (!stat.isDirectory() && new Zip(src).names().some((n) => /(^|\/)minecraft\/sounds\.json$/.test(n) && !n.startsWith('__MACOSX'))) {
  // a zip of already resolved assets (minecraft/sounds.json, minecraft/sounds/...)
  const zip = new Zip(src), names = zip.names().filter((n) => !n.startsWith('__MACOSX')), hit = names.find((n) => /(^|\/)minecraft\/sounds\.json$/.test(n));
  const prefix = hit.slice(0, hit.length - 'minecraft/sounds.json'.length), all = names.filter((n) => n.startsWith(prefix) && !n.endsWith('/')).map((n) => n.slice(prefix.length));
  read = (p) => zip.read(prefix + p); list = () => all;
} else {
  let getObject, indexes;
  if (stat.isDirectory()) {
    const root = fs.existsSync(path.join(src, 'indexes')) ? src : path.join(src, 'assets');
    indexes = fs.readdirSync(path.join(root, 'indexes')).filter((f) => f.endsWith('.json')).map((f) => ({ id: f.slice(0, -5), load: () => JSON.parse(fs.readFileSync(path.join(root, 'indexes', f), 'utf8')) }));
    getObject = (h) => { const f = path.join(root, 'objects', h.slice(0, 2), h); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
  } else {
    const zip = new Zip(src), names = zip.names(), ix = names.filter((n) => /(^|\/)indexes\/[^/]+\.json$/.test(n) && !n.startsWith('__MACOSX'));
    if (!ix.length) throw new Error('no indexes/*.json inside ' + src);
    const prefix = ix[0].slice(0, ix[0].indexOf('indexes/'));
    indexes = ix.map((n) => ({ id: path.basename(n, '.json'), load: () => JSON.parse(zip.read(n).toString('utf8')) }));
    getObject = (h) => zip.read(`${prefix}objects/${h.slice(0, 2)}/${h}`);
  }
  // pick the requested index, else the newest numeric one
  indexes.sort((a, b) => (parseFloat(b.id) || 0) - (parseFloat(a.id) || 0));
  const chosen = indexes.find((i) => i.id === wantIndex) ?? indexes[0];
  console.log('asset index: ' + chosen.id);
  const objects = chosen.load().objects;
  read = (p) => (objects[p] ? getObject(objects[p].hash) : null); list = () => Object.keys(objects);
}

// ---- sounds
const defs = JSON.parse((read('minecraft/sounds.json') ?? Buffer.from('{}')).toString('utf8'));
const out = path.join(pub, 'sounds'); fs.mkdirSync(out, { recursive: true });
let n = 0, bytes = 0;
for (const p of list()) {
  if (!p.startsWith('minecraft/sounds/') || !p.endsWith('.ogg')) continue;
  const data = read(p); if (!data) continue;
  const dst = path.join(out, p.slice('minecraft/sounds/'.length)); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, data); n++; bytes += data.length;
}
// compact sounds.json: event -> list of [name, volume, pitch, weight, stream, isEvent, attenuation]
const compact = {};
for (const [ev, d] of Object.entries(defs)) compact[ev] = (d.sounds ?? []).map((s) => (typeof s === 'string' ? [s.replace('minecraft:', ''), 1, 1, 1, 0, 0, 16] : [String(s.name).replace('minecraft:', ''), s.volume ?? 1, s.pitch ?? 1, s.weight ?? 1, s.stream ? 1 : 0, s.type === 'event' ? 1 : 0, s.attenuation_distance ?? 16]));
fs.writeFileSync(path.join(pub, 'sounds.json'), JSON.stringify(compact));
// the closed caption of each event (SoundEventRegistration.subtitle, shown by the SubtitleOverlay)
const captions = {};
for (const [ev, d] of Object.entries(defs)) if (d.subtitle) captions[ev] = String(d.subtitle);
fs.writeFileSync(path.join(pub, 'subtitles.json'), JSON.stringify(captions));

// ---- title panorama
const ui = path.join(pub, 'ui'), uiJson = path.join(ui, 'ui.json'); const pano = [];
if (fs.existsSync(uiJson)) {
  for (let i = 0; i < 6; i++) { const d = read(`minecraft/textures/gui/title/background/panorama_${i}.png`); if (d && d.length > 2000) { fs.writeFileSync(path.join(ui, `panorama_${i}.png`), d); pano.push(i); } }
  const ov = read('minecraft/textures/gui/title/background/panorama_overlay.png'); if (ov) fs.writeFileSync(path.join(ui, 'panorama_overlay.png'), ov);
  const j = JSON.parse(fs.readFileSync(uiJson, 'utf8')); if (pano.length === 6) j.panorama = pano; j.panoramaOverlay = !!ov; fs.writeFileSync(uiJson, JSON.stringify(j));
}
console.log(`sounds: events=${Object.keys(compact).length} files=${n} (${Math.round(bytes / 1e6)} MB) panorama=${pano.length}`);

// ---- the other languages and the unicode font (the jar has English and the bitmap fonts only)
const clientAssets = path.resolve('.cache/client/assets');
const clientRead = (p) => { const f = path.join(clientAssets, p); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
try {
  const nLang = buildLanguages(read, list, pub, path.join(clientAssets, 'minecraft/lang/deprecated.json'));
  const nFont = buildUnifont(read, pub, clientRead);
  console.log(`languages: ${nLang} besides English, unicode font: ${nFont} pages`);
} catch (e) { console.warn('languages and the unicode font were skipped: ' + e.message); }
// ---- the built-in resource packs (Programmer Art, High Contrast)
try { const packs = buildResourcePacks(read, list, pub); console.log(`resource packs: ${packs.join(', ') || 'none'}`); }
catch (e) { console.warn('the built-in resource packs were skipped: ' + e.message); }
