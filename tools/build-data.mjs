// usage: node tools/build-data.mjs <extracted client jar dir>
// Bundles the gameplay data the survival game needs into public/gamedata.json:
// block loot tables with the predicates they name, crafting and cooking recipes, and item tags (flattened).
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(path.resolve(process.argv[2]), 'data/minecraft'), pub = path.join(process.cwd(), 'public');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const files = (dir, rel = '') => {
  const out = [], d = path.join(root, dir, rel);
  if (!fs.existsSync(d)) return out;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...files(dir, path.join(rel, e.name)));
    else if (e.name.endsWith('.json')) out.push(path.join(rel, e.name).replace(/\\/g, '/').slice(0, -5));
  }
  return out;
};
const short = (id) => (id.startsWith('minecraft:') ? id.slice(10) : id);

// item tags, with references to other tags resolved
const rawTags = {};
for (const n of files('tags/item')) rawTags[n] = read(path.join(root, 'tags/item', n + '.json')).values;
const itemTags = {};
const resolve = (n, seen = new Set()) => {
  if (itemTags[n]) return itemTags[n];
  const out = [];
  if (seen.has(n)) return out; seen.add(n);
  for (const v of rawTags[n] ?? []) {
    const id = typeof v === 'string' ? v : v.id;
    if (id.startsWith('#')) { for (const x of resolve(short(id.slice(1)), seen)) if (!out.includes(x)) out.push(x); }
    else if (!out.includes(short(id))) out.push(short(id));
  }
  return (itemTags[n] = out);
};
for (const n in rawTags) resolve(n);

// every loot table under its path (blocks/stone, entities/cow, till/rooted_dirt, ...)
const loot = {};
for (const n of files('loot_table')) { const j = read(path.join(root, 'loot_table', n + '.json')); delete j.random_sequence; loot[n] = j; }
// what tools turn blocks into when used on them (hoe, shovel, axe), and the named numbers of fuel and composting
const transformers = {};
for (const n of files('block_transformer')) transformers[n] = read(path.join(root, 'block_transformer', n + '.json'));
// (26.4) what dispensers do with each item: the lists of dispense behaviours the items' dispense_behavior component names
const dispenseBehaviors = {};
for (const n of files('dispense_behavior')) dispenseBehaviors[n] = read(path.join(root, 'dispense_behavior', n + '.json'));
const numbers = {};
const numberKinds = {};
for (const dir of ['context_int_provider', 'context_float_provider']) for (const n of files(dir)) { numbers[n] = read(path.join(root, dir, n + '.json')); numberKinds[n] = dir === 'context_int_provider' ? 'int' : 'float'; }
const predicates = {};
for (const n of files('predicate')) predicates[n] = read(path.join(root, 'predicate', n + '.json'));
const recipes = {};
for (const n of files('recipe')) {
  // (the brewing stand's recipes live in a folder of their own; nothing else does)
  if (n.includes('/') && !n.startsWith('brewing/')) continue;
  // (show_notification is kept only where it is off: the crafting table's recipe unlocks without a toast)
  const j = read(path.join(root, 'recipe', n + '.json')); if (j.show_notification !== false) delete j.show_notification; recipes[n] = j;
}
// entity type tags (loot tables ask what killed a mob: a creeper only drops a music disc to #skeletons)
const rawEntityTags = {};
for (const n of files('tags/entity_type')) rawEntityTags[n] = read(path.join(root, 'tags/entity_type', n + '.json')).values;
const entityTags = {};
const resolveEntity = (n, seen = new Set()) => {
  if (entityTags[n]) return entityTags[n];
  const list = [];
  if (seen.has(n)) return list; seen.add(n);
  for (const v of rawEntityTags[n] ?? []) {
    const id = typeof v === 'string' ? v : v.id;
    if (id.startsWith('#')) { for (const x of resolveEntity(short(id.slice(1)), seen)) if (!list.includes(x)) list.push(x); }
    else if (!list.includes(short(id))) list.push(short(id));
  }
  return (entityTags[n] = list);
};
for (const n in rawEntityTags) resolveEntity(n);
// jukebox songs: the sound, how long it plays and what a comparator reads from the jukebox
const jukeboxSongs = {};
for (const n of files('jukebox_song')) { const j = read(path.join(root, 'jukebox_song', n + '.json')); jukeboxSongs[n] = { sound: short(typeof j.sound_event === 'string' ? j.sound_event : j.sound_event?.sound_id ?? ''), length: j.length_in_seconds ?? 0, comparator: j.comparator_output ?? 0, name: j.description?.translate ?? '' }; }
// enchantments (the definitions with their effects) and the enchantment and damage type tags, flattened
const enchantments = {};
for (const n of files('enchantment')) enchantments[n] = read(path.join(root, 'enchantment', n + '.json'));
const flatTags = (dir) => {
  const raw = {}, out = {};
  for (const n of files(dir)) raw[n] = read(path.join(root, dir, n + '.json')).values;
  const res = (n, seen = new Set()) => {
    if (out[n]) return out[n];
    const list = [];
    if (seen.has(n)) return list; seen.add(n);
    for (const v of raw[n] ?? []) {
      const id = typeof v === 'string' ? v : v.id;
      if (id.startsWith('#')) { for (const x of res(short(id.slice(1)), seen)) if (!list.includes(x)) list.push(x); }
      else if (!list.includes(short(id))) list.push(short(id));
    }
    return (out[n] = list);
  };
  for (const n in raw) res(n);
  return out;
};
const enchantmentTags = flatTags('tags/enchantment'), damageTags = flatTags('tags/damage_type');
// villager trades: the trades, the sets a villager draws from at each level, and the tags that group them
const villagerTrades = {}, tradeSets = {};
for (const n of files('villager_trade')) villagerTrades[n] = read(path.join(root, 'villager_trade', n + '.json'));
for (const n of files('trade_set')) tradeSets[n] = read(path.join(root, 'trade_set', n + '.json'));
const tradeTags = flatTags('tags/villager_trade');
// armour trims: the materials (their palette and the colour of their name) and the patterns (their texture, decal or not)
const trimMaterials = {}, trimPatterns = {};
for (const n of files('trim_material')) { const j = read(path.join(root, 'trim_material', n + '.json')); trimMaterials[n] = { palette: short(j.palette_id ?? j.asset_name ?? n), color: j.description?.color ?? null, key: j.description?.translate ?? '' }; }
for (const n of files('trim_pattern')) { const j = read(path.join(root, 'trim_pattern', n + '.json')); trimPatterns[n] = { asset: short(j.asset_id ?? n), decal: !!j.decal, key: j.description?.translate ?? '' }; }
// painting variants (the picture, its size in blocks, its title and author) and the tags that group them (placeable)
const paintings = {};
for (const n of files('painting_variant')) { const j = read(path.join(root, 'painting_variant', n + '.json')); paintings[n] = { asset: short(j.asset_id ?? n), w: j.width ?? 1, h: j.height ?? 1, title: j.title?.translate ?? '', author: j.author?.translate ?? '' }; }
const paintingTags = flatTags('tags/painting_variant');
// banner patterns (their texture and the key of their name) and the tags that group them (no_item_required, pattern_item/*)
const bannerPatterns = {};
for (const n of files('banner_pattern')) { const j = read(path.join(root, 'banner_pattern', n + '.json')); bannerPatterns[n] = { asset: short(j.asset_id ?? n), key: j.translation_key ?? '' }; }
const bannerPatternTags = flatTags('tags/banner_pattern');
// instruments (goat horns: the sound, how far it carries, how long it sounds, the key of its name) and their tags
const instruments = {};
for (const n of files('instrument')) { const j = read(path.join(root, 'instrument', n + '.json')); instruments[n] = { sound: short(typeof j.sound_event === 'string' ? j.sound_event : j.sound_event?.sound_id ?? ''), range: j.range ?? 0, duration: j.use_duration ?? 0, key: j.description?.translate ?? '' }; }
const instrumentTags = flatTags('tags/instrument');
// trial spawner configurations (what each trial sends, how many, and the rewards it ejects)
const trialSpawners = {};
for (const n of files('trial_spawner')) trialSpawners[n] = read(path.join(root, 'trial_spawner', n + '.json'));
// game event tags (what vibrations are, what wardens and shriekers hear, what sneaking keeps quiet)
const gameEventTags = flatTags('tags/game_event');
// sulfur cube archetypes (what a swallowed block makes of the cube: its attributes, bounce, buoyancy, explosion, heat, sounds)
const sulfurCubeArchetypes = {};
for (const n of files('sulfur_cube_archetype')) sulfurCubeArchetypes[n] = read(path.join(root, 'sulfur_cube_archetype', n + '.json'));
// dialogs (Dialogs: the pause screen's custom options, quick actions and server links) and the tags that list them
const dialogs = {};
for (const n of files('dialog')) dialogs[n] = read(path.join(root, 'dialog', n + '.json'));
const dialogTags = flatTags('tags/dialog');
// the tags as written (a data pack's tags are laid over these, and what refers to a tag sees the change)
const rawBlockTags = {};
for (const n of files('tags/block')) rawBlockTags[n] = read(path.join(root, 'tags/block', n + '.json')).values;
const tagSources = { item: rawTags, block: rawBlockTags, entity_type: rawEntityTags };
// the damage types (message, exhaustion, scaling, effects, death message type), the chat types (how each kind of chat
// message is put) and the mob variants (their pictures, models and where they spawn), as the registries hold them
const raws = (dir) => { const o = {}; for (const n of files(dir)) o[n] = read(path.join(root, dir, n + '.json')); return o; };
const damageTypes = raws('damage_type'), chatTypes = raws('chat_type'), variants = {};
// the game tests and their environments (GameTestInstance and TestEnvironmentDefinition)
const testInstances = raws('test_instance'), testEnvironments = raws('test_environment');
for (const r of ['wolf_variant', 'wolf_sound_variant', 'cat_variant', 'cat_sound_variant', 'pig_variant', 'pig_sound_variant', 'cow_variant', 'cow_sound_variant', 'chicken_variant', 'chicken_sound_variant', 'frog_variant', 'zombie_nautilus_variant']) variants[r] = raws(r);
const out = { numberKinds, tagSources, dialogs, dialogTags, itemTags, entityTags, loot, predicates, recipes, transformers, dispenseBehaviors, numbers, jukeboxSongs, enchantments, enchantmentTags, damageTags, villagerTrades, tradeSets, tradeTags, trimMaterials, trimPatterns, paintings, paintingTags, bannerPatterns, bannerPatternTags, instruments, instrumentTags, trialSpawners, gameEventTags, sulfurCubeArchetypes, damageTypes, chatTypes, variants, testInstances, testEnvironments };
fs.writeFileSync(path.join(pub, 'gamedata.json'), JSON.stringify(out));
console.log(`gamedata: ${Object.keys(itemTags).length} item tags, ${Object.keys(loot).length} loot tables, ${Object.keys(transformers).length} block transformers, ${Object.keys(predicates).length} predicates, ${Object.keys(recipes).length} recipes, ${(fs.statSync(path.join(pub, 'gamedata.json')).size / 1024).toFixed(0)} KB`);
// advancements (story/root, recipes/misc/bread, ...) into a file of their own, with the minecraft: namespace taken off every
// key and value (the game reads ids without it)
const strip = (o) => {
  if (typeof o === 'string') return o.replace(/(^#?)minecraft:/, '$1');
  if (Array.isArray(o)) return o.map(strip);
  if (o && typeof o === 'object') { const r = {}; for (const k in o) r[short(k)] = strip(o[k]); return r; }
  return o;
};
const advancements = {};
for (const n of files('advancement')) advancements[n] = strip(read(path.join(root, 'advancement', n + '.json')));
fs.writeFileSync(path.join(pub, 'advancements.json'), JSON.stringify(advancements));
console.log(`advancements: ${Object.keys(advancements).length}, ${(fs.statSync(path.join(pub, 'advancements.json')).size / 1024).toFixed(0)} KB`);
// the game's feature packs (BuiltInPackSource: data/minecraft/datapacks/<name>, the experiments of the Create World screen),
// each as a zip of its own for the data packs of a world
{
  const { zipSync } = await import('fflate');
  const dir = path.join(root, 'datapacks'), out = path.join(pub, 'datapacks'), names = [];
  fs.rmSync(out, { recursive: true, force: true });
  if (fs.existsSync(dir)) {
    fs.mkdirSync(out, { recursive: true });
    for (const name of fs.readdirSync(dir).sort()) {
      const base = path.join(dir, name); if (!fs.statSync(base).isDirectory()) continue;
      const entries = {}, walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) { const p = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(p, r); else entries[r] = new Uint8Array(fs.readFileSync(p)); } };
      walk(base, '');
      // (a fixed time on every entry: the same zip on every setup)
      fs.writeFileSync(path.join(out, name + '.zip'), zipSync(entries, { mtime: new Date(2000, 0, 1) }));
      names.push(name);
    }
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(names));
  }
  console.log(`feature packs: ${names.join(', ') || 'none'}`);
}
