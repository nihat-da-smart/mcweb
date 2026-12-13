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
/**
 * 26.4's report names an argument's type and its settings in one object (`argument`); the port reads them as the older
 * reports gave them (`parser` and `properties`), so the new names are turned back into those
 */
function legacyArgument(a) {
  const { type, ...rest } = a;
  const num = { 'minecraft:bool': 'brigadier:bool', 'minecraft:double': 'brigadier:double', 'minecraft:float': 'brigadier:float', 'minecraft:integer': 'brigadier:integer', 'minecraft:long': 'brigadier:long' };
  if (num[type]) return { parser: num[type], properties: Object.keys(rest).length ? rest : undefined };
  const str = { 'minecraft:greedy_string': 'greedy', 'minecraft:quoted_string': 'phrase', 'minecraft:word': 'word' };
  if (str[type]) return { parser: 'brigadier:string', properties: { type: str[type] } };
  if (type === 'minecraft:entity') return { parser: type, properties: { type: rest.players_only ? 'players' : 'entities', amount: rest.single_result ? 'single' : 'multiple' } };
  if (type === 'minecraft:score_holder') return { parser: type, properties: { amount: rest.multiple ? 'multiple' : 'single' } };
  // (TimeArgument: no lower bound given is Integer.MIN_VALUE)
  if (type === 'minecraft:time') return { parser: type, properties: { min: rest.min ?? -2147483648, ...(rest.max !== undefined ? { max: rest.max } : {}) } };
  return { parser: type, properties: Object.keys(rest).length ? rest : undefined };
}
function prune(node, at) {
  const out = { type: node.type };
  if (node.argument) { const a = legacyArgument(node.argument); out.parser = a.parser; if (a.properties) out.properties = a.properties; }
  // (a node's own suggestions, SerializableCustomSuggestion: those the client makes itself; ask_server's are the
  // server's, which the port's own providers give)
  const cs = node.custom_suggestion;
  if (cs && cs.type !== 'minecraft:ask_server') { out.suggestions = cs.type; if (cs.values) out.suggestion_values = cs.values; }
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
  // (in the registry's own order, by protocol id: the debug world lays its entities out in it)
  for (const k of ['minecraft:entity_type', 'minecraft:particle_type', 'minecraft:sound_event', 'minecraft:attribute', 'minecraft:mob_effect', 'minecraft:potion', 'minecraft:block', 'minecraft:item', 'minecraft:data_component_type']) if (regs[k]) out.registries[k] = Object.entries(regs[k].entries).sort((a, b) => (a[1].protocol_id ?? 0) - (b[1].protocol_id ?? 0)).map(([id]) => id);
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
