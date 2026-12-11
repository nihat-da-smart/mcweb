// What else the game takes from the launcher's assets (not inside the jar): the list of languages and every language
// but English (LanguageManager, ClientLanguage), and the unicode font (UnihexProvider: the unifont .hex files that draw
// whatever the bitmap fonts do not have). Called by build-sounds.mjs with its reader of those assets.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';
import { keepLangKey, applyDeprecated } from './langkeys.mjs';

const json = (buf) => JSON.parse(buf.toString('utf8').replace(/^﻿/, ''));

/**
 * The languages (the "language" section of the assets' pack.mcmeta) into public/lang/languages.json, and each language's
 * strings (the deprecated keys taken out or moved, as the game loads them) into public/lang/<code>.json. English comes
 * from the jar with the rest of the interface.
 */
export function buildLanguages(read, list, pub, deprecatedFile) {
  const out = path.join(pub, 'lang'); fs.mkdirSync(out, { recursive: true });
  const meta = read('pack.mcmeta'), langs = {};
  if (meta) { try { Object.assign(langs, json(meta).language ?? {}); } catch { /* none */ } }
  const dep = fs.existsSync(deprecatedFile) ? JSON.parse(fs.readFileSync(deprecatedFile, 'utf8')) : {};
  let n = 0;
  for (const p of list()) {
    const m = /^minecraft\/lang\/([a-z0-9_]+)\.json$/.exec(p); if (!m || m[1] === 'en_us' || m[1] === 'deprecated') continue;
    const data = read(p); if (!data) continue;
    let all; try { all = json(data); } catch { continue; }
    applyDeprecated(all, dep);
    const kept = {}; for (const [k, v] of Object.entries(all)) if (keepLangKey(k) && typeof v === 'string') kept[k] = v;
    fs.writeFileSync(path.join(out, m[1] + '.json'), JSON.stringify(kept)); n++;
    // (with no list in the assets, a language names itself: its language.name and language.region)
    if (!meta && typeof all['language.name'] === 'string') langs[m[1]] ??= { name: all['language.name'], region: String(all['language.region'] ?? ''), bidirectional: false };
  }
  if (!langs.en_us) langs.en_us = { name: 'English', region: 'US', bidirectional: false };
  fs.writeFileSync(path.join(out, 'languages.json'), JSON.stringify(langs));
  return n;
}

// ---- the unicode font
/** UnihexProvider.readFromStream: each line a code point (4 to 6 hex digits), a colon, and a 16-row bitmap 8, 16, 24 or 32 wide */
function readHex(text, into) {
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const c = line.indexOf(':'); if (c < 4 || c > 6) continue;
    const cp = parseInt(line.slice(0, c), 16), data = line.slice(c + 1);
    const digits = data.length; if (digits !== 32 && digits !== 64 && digits !== 96 && digits !== 128) continue;
    const per = digits / 16, bits = per * 4, rows = new Int32Array(16);
    // (LineData: each row left aligned in 32 bits)
    for (let i = 0; i < 16; i++) rows[i] = (parseInt(data.slice(i * per, (i + 1) * per), 16) << (32 - bits)) | 0;
    into.set(cp, { rows, bitWidth: bits });
  }
}
const clz = (v) => Math.clz32(v), ctz = (v) => (v === 0 ? 32 : 31 - Math.clz32(v & -v));
/** LineData.calculateWidth: from the first set column to the last; a glyph with nothing set is its whole width and one more */
function dims(g) {
  let mask = 0; for (const r of g.rows) mask |= r;
  return mask === 0 ? [0, g.bitWidth] : [clz(mask), 32 - ctz(mask) - 1];
}
/** a provider of the font: its glyphs (code point to rows and the columns it uses) */
function loadUnihex(def, read) {
  const [ns, p] = String(def.hex_file).includes(':') ? String(def.hex_file).split(':') : ['minecraft', String(def.hex_file)];
  const zip = read(`${ns}/${p}`); if (!zip) return null;
  const bits = new Map();
  for (const [name, data] of Object.entries(unzipSync(new Uint8Array(zip)))) if (name.endsWith('.hex')) readHex(Buffer.from(data).toString('latin1'), bits);
  const glyphs = new Map();
  for (const o of def.size_overrides ?? []) {
    const from = String(o.from).codePointAt(0), to = String(o.to).codePointAt(0);
    for (let c = from; c <= to; c++) { const g = bits.get(c); if (g) { bits.delete(c); glyphs.set(c, { ...g, left: o.left, right: o.right }); } }
  }
  for (const [c, g] of bits) { const [left, right] = dims(g); glyphs.set(c, { ...g, left, right }); }
  return glyphs;
}
/** the providers of a font definition in order, references followed, with the filter each came under */
function providersOf(id, read, seen = new Set(), filter = null) {
  if (seen.has(id)) return []; seen.add(id);
  const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id];
  const buf = read(`${ns}/font/${p}.json`); if (!buf) return [];
  let def; try { def = json(buf); } catch { return []; }
  const out = [];
  for (const pr of def.providers ?? []) {
    const f = { ...(filter ?? {}), ...(pr.filter ?? {}) };
    if (pr.type === 'reference') out.push(...providersOf(String(pr.id), read, seen, f));
    else if (pr.type === 'unihex') out.push({ def: pr, filter: f });
  }
  return out;
}
/** FontOption filters: a provider for one setting of jp (Japanese glyph variants) is off for the other */
const active = (filter, jp) => filter.jp === undefined || filter.jp === jp;

/**
 * The unicode font as pages of 256 code points: each page a picture of 16 by 16 cells (each glyph's columns from its first
 * to its last, as the game cuts them) and the width of each glyph (0: none), for the font as it is and with the Japanese
 * glyph variants (only the pages those change). Into public/font/.
 */
export function buildUnifont(read, pub, clientRead) {
  const both = (p) => read(p) ?? clientRead(p);
  const provs = providersOf('minecraft:include/unifont', both);
  if (!provs.some((p) => p.def.type === 'unihex')) return 0;
  const loaded = provs.map((p) => ({ ...p, glyphs: loadUnihex(p.def, both) })).filter((p) => p.glyphs);
  if (!loaded.length) return 0;
  const out = path.join(pub, 'font'); fs.mkdirSync(out, { recursive: true });
  const fontOf = (jp) => {
    const m = new Map();
    for (const p of loaded) if (active(p.filter, jp)) for (const [c, g] of p.glyphs) if (!m.has(c)) m.set(c, g);
    return m;
  };
  const base = fontOf(false), jp = fontOf(true), meta = { base: {}, jp: {} };
  const pageOf = (font) => { const pages = new Map(); for (const [c, g] of font) { const k = c >> 8; let l = pages.get(k); if (!l) pages.set(k, (l = [])); l.push([c, g]); } return pages; };
  const same = (a, b) => a === b || (a && b && a.left === b.left && a.right === b.right && a.rows.every((r, i) => r === b.rows[i]));
  let pages = 0;
  for (const [variant, font] of [['base', base], ['jp', jp]]) {
    for (const [page, list] of pageOf(font)) {
      if (variant === 'jp' && list.every(([c, g]) => same(g, base.get(c)))) continue;
      const widths = new Uint8Array(256); let cell = 8;
      for (const [c, g] of list) { const w = g.right - g.left + 1; widths[c & 255] = Math.max(1, Math.min(255, w)); cell = Math.max(cell, Math.ceil(w / 8) * 8); }
      const png = new PNG({ width: 16 * cell, height: 256 });
      for (const [c, g] of list) {
        const cx = (c & 15) * cell, cy = ((c >> 4) & 15) * 16, w = g.right - g.left + 1;
        // UnihexProvider.unpackBitsToBytes: bit 31 - column, nothing outside the 32 bits
        for (let y = 0; y < 16; y++) for (let j = 0; j < w && j < cell; j++) {
          const bit = 31 - (g.left + j); if (bit < 0 || bit > 31 || ((g.rows[y] >>> bit) & 1) === 0) continue;
          const o = ((cy + y) * png.width + cx + j) * 4; png.data[o] = png.data[o + 1] = png.data[o + 2] = png.data[o + 3] = 255;
        }
      }
      const name = `${variant}_${page.toString(16)}.png`;
      fs.writeFileSync(path.join(out, name), PNG.sync.write(png));
      meta[variant][page.toString(16)] = [cell, Buffer.from(widths).toString('base64')];
      pages++;
    }
  }
  fs.writeFileSync(path.join(out, 'unifont.json'), JSON.stringify(meta));
  return pages;
}

/**
 * The game's built-in resource packs (ClientPackSource: the "resourcepacks" folder of the assets, Programmer Art and High
 * Contrast) into public/resourcepacks/<id>.zip, with index.json listing them.
 */
export function buildResourcePacks(read, list, pub) {
  const out = path.join(pub, 'resourcepacks'), names = [];
  fs.rmSync(out, { recursive: true, force: true });
  for (const p of list()) {
    const m = /^minecraft\/resourcepacks\/([a-z0-9_.-]+)\.zip$/.exec(p); if (!m) continue;
    const data = read(p); if (!data) continue;
    fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, m[1] + '.zip'), data); names.push(m[1]);
  }
  names.sort();
  if (names.length) fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(names));
  return names;
}
