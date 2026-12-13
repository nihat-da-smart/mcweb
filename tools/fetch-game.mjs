// Fetches what setup needs from Mojang's own servers, as the launcher does, for a computer that has no launcher (a GitHub
// Codespace, a server): the client and server jars of a version (piston-data.mojang.com, checked against their sha1),
// and the launcher assets setup takes the sounds, the languages, the unicode font, the built-in resource packs and the
// title panorama from (the version's asset index and those of its objects). When no Java 25 or newer is installed it
// also fetches one (Eclipse Temurin, from its releases on GitHub). Everything goes under .cache/, which git leaves out:
//   .cache/game/<version>/client.jar and server.jar, .cache/game/assets/ (indexes/ and objects/), .cache/jdk/
// usage: node tools/fetch-game.mjs [version] [--setup]
//   version: the game version (by default the one this project is made for); --setup runs `npm run setup` with them after.
// The files are yours to use with your own copy of the game, as the launcher's are; nothing of them goes into git.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const VERSION = '26.3';
const args = process.argv.slice(2), version = args.find((a) => !a.startsWith('--')) ?? VERSION, runSetup = args.includes('--setup');
const root = process.cwd(), cache = path.join(root, '.cache'), gameDir = path.join(cache, 'game', version), assetsDir = path.join(cache, 'game', 'assets'), jdkDir = path.join(cache, 'jdk');
// (the hosts can be pointed elsewhere, for a mirror or a test)
const META = process.env.MCWEB_MOJANG_META ?? 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES = process.env.MCWEB_MOJANG_RESOURCES ?? 'https://resources.download.minecraft.net';
const TEMURIN = process.env.MCWEB_TEMURIN_RELEASES ?? 'https://api.github.com/repos/adoptium/temurin25-binaries/releases/latest';

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const mb = (n) => (n / 1e6).toFixed(1) + ' MB';
/** an address's body, a few tries over (the servers' hiccups) */
async function get(url, headers = {}) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'mcweb-setup', ...headers }, redirect: 'follow' });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { last = e; await new Promise((res) => setTimeout(res, 500 * (i + 1))); }
  }
  throw last;
}
const getJson = async (url, headers) => JSON.parse((await get(url, headers)).toString('utf8'));
/** a file fetched to `dest` unless it is there already with the right sha1 (written whole or not at all) */
async function file(url, dest, hash, size) {
  if (fs.existsSync(dest) && (!size || fs.statSync(dest).size === size) && (!hash || sha1(fs.readFileSync(dest)) === hash)) return false;
  const buf = await get(url);
  if (hash && sha1(buf) !== hash) throw new Error('wrong checksum for ' + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest + '.part', buf); fs.renameSync(dest + '.part', dest);
  return true;
}

// ---- the version: its jars and its asset index
console.log('looking up ' + version + '...');
const manifest = await getJson(META);
const entry = manifest.versions?.find((v) => v.id === version);
if (!entry) { console.error(`version ${version} is not in Mojang's version list (newest release: ${manifest.latest?.release})`); process.exit(1); }
const meta = await getJson(entry.url);
for (const side of ['client', 'server']) {
  const d = meta.downloads?.[side]; if (!d) { console.error('no ' + side + ' jar for ' + version); process.exit(1); }
  const dest = path.join(gameDir, side + '.jar');
  console.log((await file(d.url, dest, d.sha1, d.size)) ? `  ${side}.jar (${mb(d.size)})` : `  ${side}.jar already there`);
}

// ---- the launcher assets setup reads (tools/build-sounds.mjs): the sounds, the languages and the font, the built-in
// resource packs and the title panorama; the rest of the index (icons, Realms) is left out
const ai = meta.assetIndex;
const indexBuf = await get(ai.url);
if (ai.sha1 && sha1(indexBuf) !== ai.sha1) { console.error('wrong checksum for the asset index'); process.exit(1); }
fs.mkdirSync(path.join(assetsDir, 'indexes'), { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'indexes', ai.id + '.json'), indexBuf);
const WANTED = [/^pack\.mcmeta$/, /^minecraft\/sounds\.json$/, /^minecraft\/sounds\//, /^minecraft\/lang\//, /^minecraft\/font\//, /^minecraft\/resourcepacks\//, /^minecraft\/textures\/gui\/title\/background\//];
const objects = Object.entries(JSON.parse(indexBuf.toString('utf8')).objects ?? {}).filter(([name]) => WANTED.some((w) => w.test(name)));
// (each object once: names may share one)
const byHash = new Map(objects.map(([, o]) => [o.hash, o.size]));
let done = 0, fetched = 0, bytes = 0;
const queue = [...byHash.entries()];
const worker = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [hash, size] = next;
    if (await file(`${RESOURCES}/${hash.slice(0, 2)}/${hash}`, path.join(assetsDir, 'objects', hash.slice(0, 2), hash), hash, size)) { fetched++; bytes += size; }
    if (++done % 500 === 0) console.log(`  assets: ${done} of ${byHash.size}`);
  }
};
console.log(`assets (index ${ai.id}): ${byHash.size} files`);
await Promise.all(Array.from({ length: 16 }, worker));
console.log(`  ${fetched} fetched (${mb(bytes)}), ${byHash.size - fetched} already there`);

// ---- Java 25 or newer: the one installed, or Eclipse Temurin's
function javaVersion(bin) {
  try { const r = spawnSync(bin, ['-version'], { encoding: 'utf8' }); const m = /version "(\d+)/.exec((r.stderr || '') + (r.stdout || '')); return m ? +m[1] : 0; } catch { return 0; }
}
const found = (dir) => { if (!fs.existsSync(dir)) return null; for (const d of fs.readdirSync(dir)) { const j = path.join(dir, d, 'bin', 'java'); if (fs.existsSync(j) && javaVersion(j) >= 25) return j; } return null; };
let java = [process.env.JAVA, process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java'), 'java'].filter(Boolean).find((j) => javaVersion(j) >= 25) ?? found(jdkDir);
if (!java) {
  if (process.platform !== 'linux') { console.error('no Java 25 or newer here: install a JDK 25 (or the Minecraft launcher, whose runtime setup finds)'); process.exit(1); }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  console.log('fetching Java 25 (Eclipse Temurin, ' + arch + ')...');
  const rel = await getJson(TEMURIN, process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {});
  const asset = rel.assets?.find((a) => new RegExp(`^OpenJDK25U-jdk_${arch}_linux_hotspot_.*\\.tar\\.gz$`).test(a.name));
  if (!asset) { console.error('no Temurin 25 JDK for linux ' + arch + ' in ' + rel.tag_name); process.exit(1); }
  const tgz = path.join(cache, asset.name);
  await file(asset.browser_download_url, tgz, null, asset.size);
  fs.mkdirSync(jdkDir, { recursive: true });
  const t = spawnSync('tar', ['-xzf', tgz, '-C', jdkDir], { stdio: 'inherit' });
  if (t.status !== 0) { console.error('could not unpack ' + tgz); process.exit(1); }
  fs.rmSync(tgz, { force: true });
  java = found(jdkDir);
  if (!java) { console.error('the JDK did not unpack to a working java'); process.exit(1); }
}
console.log('Java: ' + java);

const client = path.relative(root, path.join(gameDir, 'client.jar')), server = path.relative(root, path.join(gameDir, 'server.jar')), assets = path.relative(root, assetsDir);
if (runSetup) {
  const r = spawnSync(process.execPath, [path.join(root, 'tools/setup.mjs'), client, server, assets], { stdio: 'inherit', env: { ...process.env, JAVA: java } });
  process.exit(r.status ?? 1);
} else console.log(`next: npm run setup -- ${client} ${server} ${assets}`);
