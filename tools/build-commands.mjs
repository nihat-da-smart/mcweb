// The game's command tree (the data generator's commands report) of a singleplayer world, with the registries its
// arguments name: the game cuts it down to what it runs, and reads commands, suggestions and usage from it.
// usage: node tools/build-commands.mjs <reports dir>
import fs from 'node:fs';
import path from 'node:path';

const reports = process.argv[2];
const file = path.join(reports, 'commands.json');
if (!fs.existsSync(file)) { console.log('commands: no report found, skipped'); process.exit(0); }
const tree = JSON.parse(fs.readFileSync(file, 'utf8'));

/** the commands only a dedicated server has (Commands.CommandSelection: not in a singleplayer world) */
const DEDICATED = ['ban', 'ban-ip', 'banlist', 'deop', 'op', 'pardon', 'pardon-ip', 'perf', 'save-all', 'save-off', 'save-on', 'setidletimeout', 'stop', 'transfer', 'whitelist'];
function prune(node, at) {
  const out = { type: node.type };
  if (node.parser) out.parser = node.parser;
  if (node.properties) out.properties = node.properties;
  if (node.executable) out.executable = true;
  if (node.redirect) out.redirect = node.redirect;
  const kids = {};
  for (const [name, child] of Object.entries(node.children ?? {})) {
    const p = at ? at + ' ' + name : name;
    if (!at && DEDICATED.includes(name)) continue;
    kids[name] = prune(child, p);
  }
  if (Object.keys(kids).length) out.children = kids;
  return out;
}
const out = prune(tree, '');
// the registries the arguments check against (what the port runs is worked out by the game from this)
const regFile = path.join(reports, 'registries.json');
if (fs.existsSync(regFile)) {
  const regs = JSON.parse(fs.readFileSync(regFile, 'utf8')); out.registries = {};
  for (const k of ['minecraft:entity_type', 'minecraft:particle_type', 'minecraft:sound_event', 'minecraft:attribute', 'minecraft:mob_effect', 'minecraft:potion', 'minecraft:block', 'minecraft:item', 'minecraft:data_component_type']) if (regs[k]) out.registries[k] = Object.keys(regs[k].entries);
}
// the registries a data pack fills (the client jar's data folder): damage types, world clocks, dialogs
const clientDir = process.argv[3];
if (clientDir) for (const k of ['damage_type', 'world_clock', 'dialog']) {
  const dir = path.join(clientDir, 'data/minecraft', k); if (!fs.existsSync(dir)) continue;
  out.registries ??= {};
  out.registries['minecraft:' + k] = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => 'minecraft:' + f.slice(0, -5)).sort();
}
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/commands.json', JSON.stringify(out));
console.log(`commands: ${Object.keys(out.children ?? {}).length} commands, ${fs.statSync('public/commands.json').size >> 10} KB`);
