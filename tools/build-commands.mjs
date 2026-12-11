// The game's command tree (the data generator's commands report), cut down to the commands and branches the port runs:
// what the chat's command suggestions, usage hints and argument colours are worked out from.
// usage: node tools/build-commands.mjs <reports dir>
import fs from 'node:fs';
import path from 'node:path';

const reports = process.argv[2];
const file = path.join(reports, 'commands.json');
if (!fs.existsSync(file)) { console.log('commands: no report found, skipped'); process.exit(0); }
const tree = JSON.parse(fs.readFileSync(file, 'utf8'));

/** the commands of src/game/commands.ts */
const KEEP = ['advancement', 'clear', 'difficulty', 'effect', 'enchant', 'experience', 'fill', 'gamemode', 'gamerule', 'give', 'help', 'kill', 'locate',
  'me', 'recipe', 'say', 'seed', 'setblock', 'setworldspawn', 'spawnpoint', 'summon', 'teleport', 'time', 'tp', 'weather', 'xp'];
/** branches of those the port does not read (by the names along the path) */
const DROP = ['locate biome', 'locate poi', 'time of', 'time rate', 'teleport destination', 'teleport targets destination', 'teleport targets location facing'];

function prune(node, at) {
  const out = { type: node.type };
  if (node.parser) out.parser = node.parser;
  if (node.properties) out.properties = node.properties;
  if (node.executable) out.executable = true;
  if (node.redirect) out.redirect = node.redirect;
  const kids = {};
  for (const [name, child] of Object.entries(node.children ?? {})) {
    const p = at ? at + ' ' + name : name;
    if (!at && !KEEP.includes(name)) continue;
    if (DROP.includes(p)) continue;
    kids[name] = prune(child, p);
  }
  if (Object.keys(kids).length) out.children = kids;
  return out;
}
const out = prune(tree, '');
const missing = KEEP.filter((k) => !out.children?.[k]);
if (missing.length) console.warn('commands: not in the report: ' + missing.join(', '));
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/commands.json', JSON.stringify(out));
console.log(`commands: ${Object.keys(out.children ?? {}).length} commands, ${fs.statSync('public/commands.json').size >> 10} KB`);
