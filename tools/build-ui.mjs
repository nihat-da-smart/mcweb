// Builds the GUI bundle from an extracted client jar: public/ui/ui.png + ui.json (sprite atlas with nine-slice info),
// font sheets with glyph metrics, large GUI textures, language strings and splash texts.
// usage: node tools/build-ui.mjs <extracted-jar-dir>
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

const root = process.argv[2];
if (!root) throw new Error('usage: build-ui.mjs <extracted-jar-dir>');
const mc = path.join(root, 'assets/minecraft');
const out = path.resolve('public/ui');
fs.mkdirSync(out, { recursive: true });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const readPng = (p) => PNG.sync.read(fs.readFileSync(p));

// ---- sprite atlas
const spriteDirs = ['hud', 'hud/heart', 'hud/locator_bar_dot', 'dialog', 'boss_bar', 'widget', 'tooltip', 'container', 'container/creative_inventory', 'container/furnace', 'container/blast_furnace', 'container/smoker', 'container/slot', 'container/inventory', 'container/horse', 'container/enchanting_table', 'container/anvil', 'container/grindstone', 'container/smithing', 'container/villager', 'container/stonecutter', 'container/loom', 'container/cartography_table', 'container/brewing_stand', 'container/beacon', 'container/crafter', 'container/bundle', 'icon', 'transferable_list', 'world_list', 'gamemode_switcher', 'pause_menu', 'friends', 'statistics', 'toast', 'advancements', 'recipe_book', 'spectator'];
const sprites = [];
for (const d of [...spriteDirs, '../../mob_effect']) {
  const dir = path.join(mc, 'textures/gui/sprites', d);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.png')) continue;
    const p = path.join(dir, f), png = readPng(p), meta = fs.existsSync(p + '.mcmeta') ? readJson(p + '.mcmeta') : {};
    if (png.width > 256 || png.height > 256) continue;
    const sc = meta.gui && meta.gui.scaling;
    let nine = null;
    if (sc && sc.type === 'nine_slice') { const b = sc.border; nine = typeof b === 'number' ? [b, b, b, b] : [b.left, b.top, b.right, b.bottom]; }
    sprites.push({ name: d.replace('../../', '') + '/' + f.slice(0, -4), png, nine, w: sc && sc.width ? sc.width : png.width, h: sc && sc.height ? sc.height : png.height });
  }
}
// shelf packing, tallest first
sprites.sort((a, b) => b.png.height - a.png.height || b.png.width - a.png.width);
const AW = 512; let x = 0, y = 0, rowH = 0; const rects = {};
for (const s of sprites) {
  if (x + s.png.width + 1 > AW) { x = 0; y += rowH + 1; rowH = 0; }
  s.x = x; s.y = y; x += s.png.width + 1; rowH = Math.max(rowH, s.png.height);
}
const AH = y + rowH + 1, atlas = new PNG({ width: AW, height: AH }); atlas.data.fill(0);
for (const s of sprites) {
  PNG.bitblt(s.png, atlas, 0, 0, s.png.width, s.png.height, s.x, s.y);
  rects[s.name] = { x: s.x, y: s.y, w: s.png.width, h: s.png.height, gw: s.w, gh: s.h, nine: s.nine };
}
fs.writeFileSync(path.join(out, 'ui.png'), PNG.sync.write(atlas));

// ---- large textures copied as they are
const copies = {
  'logo.png': 'textures/gui/title/minecraft.png', 'edition.png': 'textures/gui/title/edition.png', 'mojangstudios.png': 'textures/gui/title/mojangstudios.png',
  'menu_background.png': 'textures/gui/menu_background.png', 'inworld_menu_background.png': 'textures/gui/inworld_menu_background.png',
  'tab_header_background.png': 'textures/gui/tab_header_background.png', 'recipe_book.png': 'textures/gui/recipe_book.png',
  'advancements_window.png': 'textures/gui/advancements/window.png',
  'header_separator.png': 'textures/gui/header_separator.png', 'footer_separator.png': 'textures/gui/footer_separator.png',
  'menu_list_background.png': 'textures/gui/menu_list_background.png', 'inworld_menu_list_background.png': 'textures/gui/inworld_menu_list_background.png',
  'creative_items.png': 'textures/gui/container/creative_inventory/tab_items.png', 'creative_search.png': 'textures/gui/container/creative_inventory/tab_item_search.png',
  'creative_inventory.png': 'textures/gui/container/creative_inventory/tab_inventory.png', 'inventory.png': 'textures/gui/container/inventory.png',
  'steve.png': 'textures/entity/player/wide/steve.png',
  'crafting_table.png': 'textures/gui/container/crafting_table.png', 'furnace.png': 'textures/gui/container/furnace.png', 'blast_furnace.png': 'textures/gui/container/blast_furnace.png',
  'smoker.png': 'textures/gui/container/smoker.png', 'generic_54.png': 'textures/gui/container/generic_54.png', 'dispenser.png': 'textures/gui/container/dispenser.png',
  'hopper.png': 'textures/gui/container/hopper.png', 'horse.png': 'textures/gui/container/horse.png', 'nautilus.png': 'textures/gui/container/nautilus.png', 'enchanting_table.png': 'textures/gui/container/enchanting_table.png', 'anvil.png': 'textures/gui/container/anvil.png', 'grindstone.png': 'textures/gui/container/grindstone.png', 'smithing.png': 'textures/gui/container/smithing.png', 'shulker_box.png': 'textures/gui/container/shulker_box.png', 'villager.png': 'textures/gui/container/villager.png', 'stonecutter.png': 'textures/gui/container/stonecutter.png', 'loom.png': 'textures/gui/container/loom.png', 'cartography_table.png': 'textures/gui/container/cartography_table.png', 'brewing_stand.png': 'textures/gui/container/brewing_stand.png', 'beacon.png': 'textures/gui/container/beacon.png', 'crafter.png': 'textures/gui/container/crafter.png',
  'gamemode_switcher.png': 'textures/gui/container/gamemode_switcher.png', 'book.png': 'textures/gui/book.png', 'credits_vignette.png': 'textures/misc/credits_vignette.png',
  'unknown_pack.png': 'textures/misc/unknown_pack.png', 'unknown_server.png': 'textures/misc/unknown_server.png', 'vanilla_pack.png': '../../pack.png',
  'vignette.png': 'textures/misc/vignette.png', 'nausea.png': 'textures/misc/nausea.png', 'pumpkinblur.png': 'textures/misc/pumpkinblur.png', 'spyglass_scope.png': 'textures/misc/spyglass_scope.png', 'powder_snow_outline.png': 'textures/misc/powder_snow_outline.png',
};
const files = [];
for (const [dst, src] of Object.entries(copies)) { const p = path.join(mc, src); if (fs.existsSync(p)) { fs.copyFileSync(p, path.join(out, dst)); files.push(dst); } }
// the pictures of the sign editing screens, one per wood, and the backgrounds of the advancement tabs
for (const [dir, pre] of [['textures/gui/signs', 'sign_'], ['textures/gui/hanging_signs', 'hanging_sign_'], ['textures/gui/advancements/backgrounds', 'advancements_bg_']]) {
  const d = path.join(mc, dir); if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) if (f.endsWith('.png')) { fs.copyFileSync(path.join(d, f), path.join(out, pre + f)); files.push(pre + f); }
}
// title panorama (only useful when the jar ships real images)
const pano = [];
for (let i = 0; i < 6; i++) {
  const p = path.join(mc, `textures/gui/title/background/panorama_${i}.png`), have = path.join(out, `panorama_${i}.png`);
  if (fs.existsSync(p) && readPng(p).width > 16) { fs.copyFileSync(p, have); pano.push(i); }
  // the images build-sounds.mjs fetched from the launcher's assets stay in use when this script runs again on its own
  else if (fs.existsSync(have) && fs.statSync(have).size > 2000) pano.push(i);
}
for (let i = 0; i < 10; i++) { const p = path.join(mc, `textures/block/destroy_stage_${i}.png`); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, `destroy_${i}.png`)); }

// ---- font (bitmap providers of the default font)
const glyphs = {}; const sheets = [], altGlyphs = {};
const fontDef = path.join(mc, 'font/include/default.json');
const bitmaps = (def, glyphs) => {
  // later providers do not override earlier ones
  for (const pr of readJson(def).providers) {
    if (pr.type !== 'bitmap') continue;
    const file = pr.file.replace('minecraft:', ''), png = readPng(path.join(mc, 'textures', file));
    const rows = pr.chars.map((r) => Array.from(r)), cw = png.width / rows[0].length, ch = png.height / rows.length;
    const height = pr.height ?? 8, scale = height / ch, sheet = sheets.length;
    sheets.push(path.basename(file)); fs.copyFileSync(path.join(mc, 'textures', file), path.join(out, path.basename(file)));
    rows.forEach((row, gy) => row.forEach((c, gx) => {
      if (c === '\u0000' || c === ' ' || c in glyphs) return;
      let aw = 0;
      outer: for (let w = cw - 1; w >= 0; w--) for (let yy = 0; yy < ch; yy++) if (png.data[((gy * ch + yy) * png.width + gx * cw + w) * 4 + 3] !== 0) { aw = w + 1; break outer; }
      glyphs[c] = [sheet, gx * cw, gy * ch, cw, ch, Math.trunc(0.5 + aw * scale) + 1, pr.ascent, scale];
    }));
  }
};
if (fs.existsSync(fontDef)) bitmaps(fontDef, glyphs);
// the standard galactic alphabet of the enchanting table (the minecraft:alt font)
const altDef = path.join(mc, 'font/alt.json');
if (fs.existsSync(altDef)) bitmaps(altDef, altGlyphs);
fs.writeFileSync(path.join(out, 'font.json'), JSON.stringify({ sheets, glyphs, space: 4, alt: altGlyphs }));

// ---- language strings and splashes
const langPath = path.join(mc, 'lang/en_us.json'); let lang = {};
if (fs.existsSync(langPath)) {
  const all = readJson(langPath);
  // DeprecatedTranslationsInfo.applyToMap: keys taken away, and keys moved to their new names (the game's own loading does this)
  const depPath = path.join(mc, 'lang/deprecated.json');
  if (fs.existsSync(depPath)) {
    const dep = readJson(depPath);
    for (const k of dep.removed ?? []) delete all[k];
    for (const [from, to] of Object.entries(dep.renamed ?? {})) { const v = all[from]; delete all[from]; if (v === undefined) delete all[to]; else all[to] = v; }
  }
  for (const [k, v] of Object.entries(all)) if (/^(menu\.|gui\.|options\.|effect\.|potion\.|selectWorld\.|createWorld\.|itemGroup\.|container\.|title\.|key\.|gameMode\.|debug\.|narrator\.|narration\.|generator\.|flat_world_preset\.|chat_restriction\.|restrictions_screen\.|advMode\.|gamerule\.|editGamerule\.|biome\.minecraft\.|multiplayer\.downloadingTerrain|multiplayer\.confirm_command\.|pack\.|dataPack\.|death\.|deathScreen\.|entity\.minecraft\.|block\.minecraft\.bed\.|block\.minecraft\.beacon\.|sign\.edit|hanging_sign\.edit|block\.minecraft\.tnt\.disabled|attribute\.name\.|attribute\.modifier\.|item\.modifiers\.|block\.minecraft\.spawn\.|block\.minecraft\.set_spawn|sleep\.|multiplayer\.stopSleeping|controls\.|inventory\.|chat\.|chat_screen\.|commands\.|command\.|argument\.|arguments\.|parsing\.|clear\.failed|screenshot\.|multiplayer\.socialInteractions\.not_available|permissions\.requires|item\.durability|item\.unbreakable|record\.|jukebox_song\.|mount\.|enchantment\.|merchant\.|filled_map\.|book\.|upgrade\.|trim_pattern\.|trim_material\.|painting\.|instrument\.|item\.|block\.minecraft\.|event\.minecraft\.|color\.minecraft\.|difficulty\.lock\.|build\.tooHigh|lectern\.|soundCategory\.|subtitles\.|stat\.|stat_type\.|stats\.|music\.|tutorial\.|advancements\.|advancement\.advancementNotFound|recipe\.|spectatorMenu\.|team\.|snbt\.)/.test(k)) lang[k] = v;
}
fs.writeFileSync(path.join(out, 'lang.json'), JSON.stringify(lang));
const splash = path.join(mc, 'texts/splashes.txt');
fs.writeFileSync(path.join(out, 'splashes.txt'), fs.existsSync(splash) ? fs.readFileSync(splash) : '');
// the end poem and the credits (WinScreen)
for (const t of ['end.txt', 'credits.json', 'postcredits.txt']) { const p = path.join(mc, 'texts', t); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, t)); }
// version.json of the client jar (F3 + V prints it)
let version = null; try { version = readJson(path.join(root, 'version.json')); } catch { /* an older extraction without it */ }
// the waypoint styles of the locator bar (waypoint_style/*.json)
const waypointStyles = {}, ws = path.join(mc, 'waypoint_style');
if (fs.existsSync(ws)) for (const f of fs.readdirSync(ws)) if (f.endsWith('.json')) waypointStyles['minecraft:' + f.slice(0, -5)] = readJson(path.join(ws, f));
fs.writeFileSync(path.join(out, 'ui.json'), JSON.stringify({ width: AW, height: AH, sprites: rects, files, panorama: pano.length === 6 ? pano : [], panoramaOverlay: fs.existsSync(path.join(out, 'panorama_overlay.png')), version, waypointStyles }));
console.log(`ui: sprites=${sprites.length} atlas=${AW}x${AH} glyphs=${Object.keys(glyphs).length} lang=${Object.keys(lang).length} panorama=${pano.length}`);
