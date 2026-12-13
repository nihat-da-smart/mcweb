// usage: npm run setup -- path/to/client.jar path/to/server.jar [path/to/assets folder or assets.zip]
//    or: npm run setup          (uses the files of the last setup, or looks for them in the usual places)
//    or: npm run fetch          (without the launcher: tools/fetch-game.mjs fetches them from Mojang, then runs this)
// Builds everything under public/ from your own game files (nothing from the game ships with this project):
//   1. extracts assets/ and data/ from the client jar
//   2. runs the server jar's data generator for the block and biome reports
//   3. runs tools/java/McwebDump against the server classes for per-state shapes, light and item data,
//      and tools/java/ModelDump against the client classes for the entity model geometry
//   4. bundles worldgen data, block models, textures and GUI assets
//   5. copies sounds and the title panorama from the launcher's assets folder (found automatically, or pass it as the third argument)
// Needs Node 20+ and Java 25+ (the Java runtime the Minecraft launcher installs works; set JAVA=/path/to/java to pick one).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { execFileSync, spawnSync } from 'node:child_process';

const root = process.cwd(), cache = path.join(root, '.cache'), clientDir = path.join(cache, 'client'), serverDir = path.join(cache, 'server'), pub = path.join(root, 'public');
const home = os.homedir(), memoFile = path.join(cache, 'setup.json');
// the launcher's game folder on macOS, Linux and Windows
const launcherDirs = [path.join(home, 'Library/Application Support/minecraft'), path.join(home, '.minecraft'), path.join(process.env.APPDATA || home, '.minecraft')];
let [clientJar, serverJar, assetsArg] = process.argv.slice(2).map((p) => path.resolve(p));
if (!clientJar && !serverJar) {
  // no arguments: the files the last setup used, or else a look in the usual places
  let last = {}; try { last = JSON.parse(fs.readFileSync(memoFile, 'utf8')); } catch { /* first run */ }
  const first = (list) => list.find((f) => f && fs.existsSync(f));
  serverJar = first([last.serverJar, path.join(root, 'server.jar'), path.join(root, '..', 'server.jar'), path.join(home, 'Downloads/server.jar'), path.join(home, 'Desktop/server.jar')]);
  let id = null;
  if (serverJar) { try { id = JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(fs.readFileSync(serverJar)), { filter: (f) => f.name === 'version.json' })['version.json'])).id; } catch { /* not a server jar */ } }
  const clients = [last.clientJar];
  if (id) for (const d of launcherDirs) clients.push(path.join(d, 'versions', id, id + '.jar'));
  if (id) for (const d of [root, path.join(root, '..'), path.join(home, 'Downloads'), path.join(home, 'Desktop')]) clients.push(path.join(d, id + '.jar'), path.join(d, 'client.jar'));
  clientJar = first(clients);
  assetsArg = first([last.assets]);
  if (!clientJar || !serverJar) {
    console.error('could not find ' + (!serverJar ? 'server.jar' : 'the client jar' + (id ? ' of version ' + id : '')) + ' by itself.');
    console.error('usage: npm run setup -- path/to/client.jar path/to/server.jar [assets folder or zip]');
    process.exit(1);
  }
  console.log('client jar: ' + clientJar + '\nserver jar: ' + serverJar);
} else if (!clientJar || !serverJar) { console.error('usage: npm run setup -- path/to/client.jar path/to/server.jar [assets folder or zip]'); process.exit(1); }
for (const f of [clientJar, serverJar, assetsArg]) if (f && !fs.existsSync(f)) { console.error('file not found: ' + f); process.exit(1); }

// ---- Java
function javaVersion(bin) {
  try { const r = spawnSync(bin, ['-version'], { encoding: 'utf8' }); const m = /version "(\d+)/.exec((r.stderr || '') + (r.stdout || '')); return m ? +m[1] : 0; } catch { return 0; }
}
function findJava() {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java', cands = [];
  if (process.env.JAVA) cands.push(process.env.JAVA);
  if (process.env.JAVA_HOME) cands.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  cands.push('java');
  // runtimes installed by the Minecraft launcher
  const roots = [
    path.join(home, 'Library/Application Support/minecraft/runtime'), path.join(home, '.minecraft/runtime'),
    path.join(process.env.APPDATA || '', '.minecraft/runtime'), path.join(process.env.LOCALAPPDATA || '', 'Packages/Microsoft.4297127D64EC6_8wekyb3d8bbwe/LocalCache/Local/runtime'),
    'C:/Program Files (x86)/Minecraft Launcher/runtime',
    // (the JDK tools/fetch-game.mjs fetched)
    path.join(cache, 'jdk'),
  ];
  const walk = (dir, depth) => {
    if (depth > 7 || !fs.existsSync(dir)) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, depth + 1); else if (e.name === exe && path.basename(dir) === 'bin') cands.push(p); }
  };
  for (const r of roots) walk(r, 0);
  let best = null, bestV = 0;
  for (const c of cands) { const v = javaVersion(c); if (v > bestV) { best = c; bestV = v; } }
  if (bestV < 25) { console.error(`Java 25 or newer is required (found ${bestV || 'none'}). Install a JDK 25+ or set JAVA=/path/to/java.`); process.exit(1); }
  console.log(`using Java ${bestV}: ${best}`);
  return best;
}
const java = findJava();

// ---- 1. client jar
console.log('extracting client jar...');
fs.rmSync(clientDir, { recursive: true, force: true });
const files = unzipSync(new Uint8Array(fs.readFileSync(clientJar)), { filter: (f) => (/^(assets|data)\//.test(f.name) || f.name === 'version.json' || f.name === 'pack.png') && !f.name.endsWith('/') });
for (const [name, data] of Object.entries(files)) { const p = path.join(clientDir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); }
console.log('  ' + Object.keys(files).length + ' files');

// ---- 2. server data generator (also unpacks the server classes and libraries)
console.log('running the data generator (this takes a minute)...');
fs.rmSync(serverDir, { recursive: true, force: true }); fs.mkdirSync(serverDir, { recursive: true });
execFileSync(java, ['-DbundlerMainClass=net.minecraft.data.Main', '-jar', serverJar, '--reports', '--output', 'generated'], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });
const reports = path.join(serverDir, 'generated/reports');
if (!fs.existsSync(path.join(reports, 'blocks.json'))) { console.error('the data generator did not produce reports/blocks.json'); process.exit(1); }

// ---- 3. state dump
const jars = [];
const collect = (dir) => { if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) collect(p); else if (e.name.endsWith('.jar')) jars.push(p); } };
collect(path.join(serverDir, 'versions')); collect(path.join(serverDir, 'libraries'));
fs.mkdirSync(pub, { recursive: true });
console.log('dumping block state data...');
execFileSync(java, ['-cp', [path.join(root, 'tools/java'), ...jars].join(path.delimiter), 'McwebDump', path.join(pub, 'states.json'), path.join(pub, 'feature_order.json'), path.join(pub, 'items_dump.json')], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });
// the attributes, and which living things have them at what base value
console.log('dumping attributes...');
execFileSync(java, ['-cp', [path.join(root, 'tools/java'), ...jars].join(path.delimiter), 'AttrDump', path.join(pub, 'attributes.json')], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });
// what multiplayer needs to read a server's packets: the built-in registries' network ids and each entity's data
console.log('dumping network ids...');
execFileSync(java, ['-cp', [path.join(root, 'tools/java'), ...jars].join(path.delimiter), 'NetDump', path.join(root, 'tools/java/entity_classes.tsv'), path.join(pub, 'net.json')], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });

// entity and block entity models come from the client's own layer definitions
console.log('dumping entity models...');
try {
  execFileSync(java, ['-cp', [path.join(root, 'tools/java'), clientJar, ...jars].join(path.delimiter), 'ModelDump', path.join(pub, 'models.json')], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });
} catch (e) { console.warn('entity models were skipped (chests, banners and heads will be invisible): ' + e.message); }
try {
  execFileSync(java, ['-cp', [path.join(root, 'tools/java'), clientJar, ...jars].join(path.delimiter), 'AnimDump', clientJar, path.join(pub, 'animations.json')], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] });
} catch (e) { console.warn('entity animations were skipped (bats and the like will not move their wings): ' + e.message); }

// ---- 4. bundles
const run = (script, ...args) => execFileSync(process.execPath, [path.join(root, 'tools', script), ...args], { cwd: root, stdio: 'inherit' });
run('build-blocks.mjs', reports);
run('build-items.mjs', reports);
run('build-commands.mjs', reports, clientDir);
run('build-data.mjs', clientDir);
run('build-worldgen.mjs', clientDir, reports);
run('build-structures.mjs', clientDir);
run('build-assets.mjs', clientDir);
run('build-ui.mjs', clientDir);
run('build-entities.mjs', clientDir);

// ---- 5. sounds and panorama (optional): these live in the launcher's assets folder, not in the jar
{
  // the launcher's own folder, or a copy of it next to this project or on the desktop
  const guesses = [...launcherDirs.map((d) => path.join(d, 'assets')), path.join(root, '..', 'assets'), path.join(root, 'assets'), path.join(home, 'Desktop/assets'), path.join(home, 'Downloads/assets')];
  const assets = assetsArg || guesses.find((g) => fs.existsSync(path.join(g, 'indexes')));
  // remembered for the next run without arguments (after an update)
  try { fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(memoFile, JSON.stringify({ clientJar, serverJar, assets: assets ?? null })); } catch { /* not important */ }
  // the asset index of this version: the launcher keeps one per version, and the newest may hold a later version's panorama
  let indexId = null;
  try {
    const vid = JSON.parse(new TextDecoder().decode(files['version.json'])).id;
    const metas = [...launcherDirs, ...(assets ? [path.join(assets, '..')] : [])].map((d) => path.join(d, 'versions', vid, vid + '.json'));
    const meta = metas.find((f) => fs.existsSync(f));
    if (meta) indexId = JSON.parse(fs.readFileSync(meta, 'utf8')).assetIndex?.id ?? null;
  } catch { /* the newest index then */ }
  if (assets) { console.log('copying sounds from ' + assets); try { run('build-sounds.mjs', assets, ...(indexId ? [String(indexId)] : [])); } catch (e) { console.warn('sounds were skipped: ' + e.message); } }
  else console.log('no launcher assets folder found: the game will run without sound and with a live world behind the title screen.\n  (pass the assets folder or a zip of it as the third argument to add them)');
}
console.log('\nsetup complete. Start with: npm run dev');
