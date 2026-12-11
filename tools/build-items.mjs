// Builds public/itemdata.json: the default data components of every item (attribute modifiers, tool rules, food, durability, ...)
// from the data generator's reports. Components that every item has with the same value are stored once under "_default".
// usage: node tools/build-items.mjs <reports dir>
import fs from 'node:fs';
import path from 'node:path';

const reports = process.argv[2];
const dir = path.join(reports, 'minecraft/components/item');
const out = path.join(process.cwd(), 'public');
if (!fs.existsSync(dir)) { console.log('item components: no reports found, skipped'); process.exit(0); }
const strip = (s) => (typeof s === 'string' && s.startsWith('minecraft:') ? s.slice(10) : s);
// display-only components that the game logic never reads
const DROP = new Set(['item_name', 'item_model', 'lore', 'tooltip_display', 'sign_text_back', 'sign_text_front', 'recipes', 'writable_book_content', 'debug_stick_state', 'map_decorations']);
const clean = (v) => {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[strip(k)] = clean(v[k]); return o; }
  return strip(v);
};
const items = {}, counts = new Map();
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
for (const f of files) {
  const src = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), comps = src.components ?? src, o = {};
  for (const k of Object.keys(comps)) { const key = strip(k); if (DROP.has(key)) continue; o[key] = clean(comps[k]); }
  items[f.slice(0, -5)] = o;
  for (const k of Object.keys(o)) { const s = JSON.stringify(o[k]); let m = counts.get(k); if (!m) counts.set(k, (m = new Map())); m.set(s, (m.get(s) ?? 0) + 1); }
}
// defaults: for components present on every item, the most common value
const defaults = {};
for (const [k, m] of counts) {
  let total = 0, best = null, bestN = 0;
  for (const [s, n] of m) { total += n; if (n > bestN) { bestN = n; best = s; } }
  if (total === files.length) defaults[k] = JSON.parse(best);
}
for (const id of Object.keys(items)) { const o = items[id]; for (const k of Object.keys(defaults)) if (JSON.stringify(o[k]) === JSON.stringify(defaults[k])) delete o[k]; }
// the item registry's order (its protocol ids): what lists every item with a component goes in this order (the fuels a furnace's
// recipe book shows)
let order;
const regFile = path.join(reports, 'registries.json');
if (fs.existsSync(regFile)) {
  const entries = JSON.parse(fs.readFileSync(regFile, 'utf8'))['minecraft:item']?.entries ?? {};
  order = Object.keys(entries).sort((a, b) => entries[a].protocol_id - entries[b].protocol_id).map(strip);
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'itemdata.json'), JSON.stringify({ _default: defaults, items, order }));
console.log(`item components: ${files.length} items, ${Object.keys(defaults).length} shared defaults, ${(fs.statSync(path.join(out, 'itemdata.json')).size / 1024).toFixed(0)} KB`);
