// The debug screen of 26.4 (DebugScreenOverlay): the entries of DebugScreenEntries put lines and facts into their groups
// (DebugGroups), which are laid out in two columns (DebugColumn) the way DebugGroupContents draws them; the list of which
// entries show always, only with the overlay or never (DebugScreenEntryList, its two profiles and its file); the charts of
// frame and tick times (F3+2); the 3D crosshair; and the screen that edits the list (DebugOptionsScreen, F3+F6).
// What the entries tell comes from the port: the browser stands in for the JVM and the machine where they ask about those.
import type { Game } from '../engine/game';
import { Gfx } from './gfx';
import { Button, Screen, TextField, LEFT, type Widget } from './ui';
import { keyDisplay } from '../engine/keys';
import { GAME_VERSION } from '../net/packets';
import { javaFixed } from '../game/cmd/javanum';
import { LoadingScreen, TitleScreen } from './screens';

export type Status = 'alwaysOn' | 'inOverlay' | 'never';
export type Profile = 'default' | 'performance';
type Side = 'left' | 'right';

// ---------------- DebugGroups
interface Group { readonly title: string; readonly accent: number | null; readonly prefer: Side | null; }
const group = (title: string, accent: number | null = null, prefer: Side | null = null): Group => ({ title, accent, prefer });
const HELP = group('Help'), MISC = group(''), PRIORITY = group('');
const LIGHT = group('Light', 0xffff00), LOOKING_AT_BLOCK = group('Looking At Block', 0xcc00ff), LOOKING_AT_FLUID = group('Looking At Fluid', 0xffcc00);
const LOOKING_AT_ENTITY = group('Looking At Entity', 0x00ffcc), MEMORY = group('Memory', 0xff9b00, 'right'), POSITION = group('Position', 0xffffff, 'left');
const CHUNK_RENDERING = group('Chunk Rendering', 0xf0b0a0), PERFORMANCE_IMPACTORS = group('Performance Impactors', 0x00ff00, 'right');
const SYSTEM_SPECS = group('System Specs', 0xff0000, 'right'), HEIGHTMAP = group('Heightmap', 0x00aaff), CHUNK_GENERATION = group('Chunk Generation', 0x99ffaa);
const SPAWN_COUNTS = group('Entity Spawn Counts', 0xff4444);

/** DebugFact: text with formatting codes, its values (DebugFacts.value) in white over the grey of the rest */
class Fact {
  s = '';
  text(t: string): this { this.s += '\u00a7r' + t; return this; }
  value(v: string | number): this { this.s += '\u00a7#ffffff' + v; return this; }
  /** Component.literal(t).withColor(rgb) */
  colored(t: string, rgb: number): this { this.s += '\u00a7#' + (rgb & 0xffffff).toString(16).padStart(6, '0') + t; return this; }
}
/** DebugCustomRenderer: something drawn under a group's lines */
interface Custom { draw(g: Gfx, left: number, top: number, side: Side): void; height(): number; width(groupWidth: number): number; }
/** DebugGroupContents */
class Contents {
  lines: string[] = []; facts: [string, string][] = []; customs: Custom[] = [];
  constructor(readonly group: Group) {}
  get empty() { return !this.lines.length && !this.facts.length && !this.customs.length; }
}
/** DebugScreenDisplayer */
interface Displayer {
  priority(line: string): void;
  add(group: Group, ...lines: string[]): void;
  fact(group: Group, name: string, build: (f: Fact) => unknown): void;
  custom(group: Group, r: Custom): void;
}

// ---------------- what the entries look at
/** Minecraft.getCameraEntity, where it is and where it looks */
interface Camera { x: number; y: number; z: number; yaw: number; pitch: number; bx: number; by: number; bz: number; ref: object | null; }
const wrapDeg = (v: number) => { let d = v % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };
/** Java's String.format with %.Nf (HALF_UP of the exact value) */
const fx = (v: number, n: number) => javaFixed(v, n);
const pad0 = (n: number, w: number) => (n < 0 ? '-' + String(-n).padStart(w - 1, '0') : String(n).padStart(w, '0'));
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const inLevel = (g: Game) => g.mode === 'play' && g.ready && !!g.world && !g.world.disposed && !!g.player;
function camera(g: Game): Camera | null {
  if (!inLevel(g)) return null;
  const e = g.spectated, p = g.player;
  const x = e ? e.x : p.x, y = e ? e.y : p.y, z = e ? e.z : p.z;
  return { x, y, z, yaw: e ? e.yaw : p.yaw, pitch: e ? e.pitch : p.pitch, bx: Math.floor(x), by: Math.floor(y), bz: Math.floor(z), ref: e ? e.ref : p };
}
/** Minecraft.showOnlyReducedInfo: the option, or what the server (the game rule) says of the player */
export function reducedInfo(g: Game): boolean { return g.options.reducedDebugInfo || (!!g.rules && !!g.rules.reducedDebugInfo && g.mode === 'play'); }
/** Entity.pick (twenty blocks): the block, or the block or fluid, in front of the camera */
function pickBlock(g: Game, fluids: boolean): { x: number; y: number; z: number } | null {
  const c = camera(g); if (!c) return null;
  const pr = (c.pitch * Math.PI) / 180, yr = (c.yaw * Math.PI) / 180, cp = Math.cos(pr);
  const eye = g.spectated ? g.spectated.eyeHeight : g.player.eyeHeight;
  const h = g.clip(c.x, c.y + eye, c.z, -Math.sin(yr) * cp, -Math.sin(pr), Math.cos(yr) * cp, 20, fluids ? 'any' : false);
  return h ? { x: h.x, y: h.y, z: h.z } : null;
}
/** Minecraft.crosshairPickEntity: the entity under the crosshair, as the commands see it */
function crosshairEntity(g: Game) {
  const ref = g.crosshairTarget(); if (!ref) return null;
  return g.cmdEntities.all().find((e) => e.ref === ref) ?? null;
}
/** the fluid of a state (FluidState): its id and properties, as the dump of the states has them */
function fluidOf(g: Game, state: number): { id: string; props: [string, string][] } {
  const fl = g.info.fluid[state]; if (!(fl & 3)) return { id: 'minecraft:empty', props: [] };
  const lava = (fl & 3) === 2, source = (fl & 4) !== 0, falling = (fl & 8) !== 0;
  const id = 'minecraft:' + (source ? '' : 'flowing_') + (lava ? 'lava' : 'water');
  // (StateDefinition: the properties sorted by name; a source has no level)
  return { id, props: source ? [['falling', String(falling)]] : [['falling', String(falling)], ['level', String(fl >> 4)]] };
}
/** a heightmap of the column (Heightmap.Types): the top of the blocks that count, less one (ChunkAccess.getHeight) */
function heightOf(g: Game, kind: 'surface' | 'ocean' | 'motion' | 'noLeaves', x: number, z: number): number {
  const w = g.world, info = g.info, tags = g.heightmapSets();
  for (let y = w.buildTop - 1; y >= w.minY; y--) {
    const s = w.getState(x, y, z);
    const hit = kind === 'surface' ? s !== 0 && !g.blocks.name(s).endsWith('air') : kind === 'ocean' ? !!tags.motion[s] : kind === 'motion' ? !!tags.motion[s] || (info.fluid[s] & 3) !== 0 : !!tags.noLeaves[s] || (info.fluid[s] & 3) !== 0;
    if (hit) return y;
  }
  return w.minY - 1;
}
/** the tags a block or fluid or entity type is in, sorted (Holder.tags) */
function tagsOf(map: Record<string, string[]> | undefined, id: string, short = false): string[] {
  if (!map) return [];
  const want = short ? id.replace(/^minecraft:/, '') : ns(id), out: string[] = [];
  for (const k in map) if (map[k].includes(want)) out.push('#' + ns(k));
  return out.sort();
}

// ---------------- the browser as the machine
let glInfo: { vendor: string; renderer: string; version: string } | null = null;
function gpu(g: Game): { vendor: string; renderer: string; version: string } {
  if (glInfo) return glInfo;
  const gl = g.renderer?.gl as WebGL2RenderingContext | undefined;
  if (!gl) return { vendor: '', renderer: '', version: '' };
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  let vendor = String(gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? ''), renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''), backend = '';
  // ANGLE's "ANGLE (vendor, device (0x...) and its shader models, backend)": the device's name, as the game's DeviceInfo has it
  const angle = /^ANGLE \((.*)\)$/.exec(renderer);
  if (angle) {
    const parts: string[] = []; let depth = 0, cur = '';
    for (const ch of angle[1]) { if (ch === '(') depth++; else if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
    parts.push(cur.trim());
    if (parts.length >= 2) { renderer = parts[1].replace(/\s*\(0x[0-9a-fA-F]+\)/g, '').replace(/\s+Direct3D.*$/, '').trim(); backend = parts[2] ?? ''; }
  }
  const google = /^Google Inc\. \((.*)\)$/.exec(vendor); if (google) vendor = google[1];
  glInfo = { vendor, renderer, version: String(gl.getParameter(gl.VERSION) ?? '') + (backend ? ' ' + backend : '') };
  return glInfo;
}
function browserName(): string {
  const ua = navigator.userAgent, m = /(Firefox|Edg|OPR|Chrome|Version)\/([\d.]+)/.exec(ua);
  if (!m) return ua;
  const name = m[1] === 'Edg' ? 'Edge' : m[1] === 'OPR' ? 'Opera' : m[1] === 'Version' ? 'Safari' : m[1];
  return name + ' ' + m[2];
}
interface HeapInfo { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number; }
const heap = (): HeapInfo | null => (performance as unknown as { memory?: HeapInfo }).memory ?? null;
const mib = (b: number) => Math.trunc(b / 1024 / 1024);
/** DebugEntryMemory.AllocationRateCalculator: the heap's growth over half a second, not across a collection */
class AllocationRate {
  private lastTime = 0; private lastHeap = -1; private lastRate = 0;
  rate(used: number): number {
    const t = Date.now(); if (t - this.lastTime < 500) return this.lastRate;
    // (no count of collections here: a heap that shrank was collected)
    if (this.lastTime !== 0 && used >= this.lastHeap) this.lastRate = Math.round((used - this.lastHeap) * (1000 / (t - this.lastTime)));
    this.lastTime = t; this.lastHeap = used;
    return this.lastRate;
  }
}
const allocation = new AllocationRate();

// ---------------- DebugScreenEntries
interface Entry {
  display?(d: Displayer, g: Game): void;
  /** DebugScreenEntry.isAllowed (default: not with reduced debug info) */
  allowed?(reduced: boolean, g: Game): boolean;
  /** DebugEntryCategory.RENDERER (the rest are SCREEN_TEXT) */
  renderer?: boolean;
}
const always = () => true;
/** DebugEntryNoop: a debug renderer the list turns on and off (the port draws only some of them) */
const noop = (reducedToo = false): Entry => ({ renderer: true, allowed: (r) => reducedToo || !r });
const ENTRIES: Record<string, Entry> = {
  game_version: {
    allowed: always,
    display: (d) => d.priority('Minecraft ' + GAME_VERSION + ' (' + GAME_VERSION + '/vanilla)'),
  },
  fps: {
    allowed: always,
    display: (d, g) => {
      const limit = g.frameLimit(performance.now());
      d.priority(`${g.fps} fps T: ${limit === 260 ? 'inf' : limit}${g.options.enableVsync ? ' (fifo)' : ' (immediate)'} @${g.debugOverlay.refreshLabel()}Hz`);
    },
  },
  tps: {
    allowed: always,
    display: (d, g) => {
      if (!inLevel(g)) return;
      const tr = g.tickRate, remote = g.remote;
      d.fact(MISC, 'Server', (f) => {
        let status = tr.stepTicks > 0 ? 'frozen - stepping' : tr.frozen ? 'frozen' : '';
        if (!remote) {
          const sprinting = tr.isSprinting(); if (sprinting) status = 'sprinting';
          f.value('Integrated').text(' @ ').value(fx(tr.smoothedMs, 1)).text('/').value(sprinting ? '-' : fx(tr.msPerTick(), 1)).text(' ms');
        } else f.text('"').value(remote.cfg.serverBrand ?? 'null').text('"');
        if (status) f.text(' (').value(status).text(')');
      });
      const conn = remote?.conn;
      d.fact(MISC, 'Packets', (f) => f.value(fx(conn?.averageSent ?? 0, 0)).text(' tx, ').value(fx(conn?.averageReceived ?? 0, 0)).text(' rx'));
    },
  },
  memory: {
    allowed: always,
    display: (d) => {
      const m = heap(); if (!m) return;
      const max = m.jsHeapSizeLimit, total = m.totalJSHeapSize, used = m.usedJSHeapSize;
      d.fact(MEMORY, 'Used', (f) => f.value(String(Math.trunc((used * 100) / max)).padStart(2)).text('% ').value(pad0(mib(used), 3)).text('/').value(pad0(mib(max), 3)).text('MiB'));
      d.fact(MEMORY, 'Alloc rate', (f) => f.value(pad0(mib(allocation.rate(used)), 3)).text('MiB/s'));
      d.fact(MEMORY, 'Allocated', (f) => f.value(String(Math.trunc((total * 100) / max)).padStart(2)).text('% ').value(pad0(mib(total), 3)).text('MiB'));
    },
  },
  detailed_memory: {
    allowed: always,
    display: (d) => {
      const m = heap(); if (!m) return;
      d.fact(MEMORY, 'Heap', (f) => f.text('i=').value(pad0(0, 3)).text('MiB u=').value(pad0(mib(m.usedJSHeapSize), 3)).text('MiB c=').value(pad0(mib(m.totalJSHeapSize), 3)).text('MiB m=').value(pad0(mib(m.jsHeapSizeLimit), 3)).text('MiB'));
    },
  },
  system_specs: {
    allowed: always,
    display: (d, g) => {
      const info = gpu(g), c = g.ui?.canvas;
      d.fact(SYSTEM_SPECS, 'Browser', (f) => f.value(browserName()));
      d.fact(SYSTEM_SPECS, 'CPU', (f) => f.value(`${navigator.hardwareConcurrency || 1}x <unknown>`));
      if (c) {
        d.fact(SYSTEM_SPECS, 'Display', (f) => f.value(c.width).text('x').value(c.height).text(' (').value(info.vendor).text(')'));
        d.fact(SYSTEM_SPECS, 'Window', (f) => f.value(c.clientWidth).text('x').value(c.clientHeight).text(' (').value(fx(c.width / Math.max(1, c.clientWidth), 2)).text('x pixel density)'));
      }
      d.add(SYSTEM_SPECS, info.renderer, info.version);
    },
  },
  looking_at_block_state: { display: (d, g) => lookingAtState(d, g, false) },
  looking_at_block_tags: {
    display: (d, g) => {
      const h = pickBlock(g, false); if (!h) return;
      const tags = tagsOf(g.worldgen.blockTags, g.blocks.name(g.world.getState(h.x, h.y, h.z)));
      if (tags.length) d.add(LOOKING_AT_BLOCK, ...tags);
    },
  },
  looking_at_fluid_state: { display: (d, g) => lookingAtState(d, g, true) },
  looking_at_fluid_tags: {
    display: (d, g) => {
      const h = pickBlock(g, true); if (!h) return;
      const tags = tagsOf(g.worldgen.fluidTags, fluidOf(g, g.world.getState(h.x, h.y, h.z)).id);
      if (tags.length) d.add(LOOKING_AT_FLUID, ...tags);
    },
  },
  looking_at_entity: {
    display: (d, g) => {
      const e = inLevel(g) ? crosshairEntity(g) : null; if (!e) return;
      d.fact(LOOKING_AT_ENTITY, 'Coordinates', (f) => f.value(fx(e.x, 2)).text(', ').value(fx(e.y, 2)).text(', ').value(fx(e.z, 2)));
      d.fact(LOOKING_AT_ENTITY, 'Type', (f) => f.value(ns(e.type)));
    },
  },
  looking_at_entity_tags: {
    display: (d, g) => {
      const e = inLevel(g) ? crosshairEntity(g) : null; if (!e) return;
      const tags = tagsOf(g.survival.gameData.entityTags, e.type, true);
      if (tags.length) d.add(LOOKING_AT_ENTITY, ...tags);
    },
  },
  chunk_render_stats: {
    allowed: always,
    display: (d, g) => {
      if (!inLevel(g)) return;
      let queued = 0; for (const c of g.world.chunks.values()) if (c.meshing) queued++;
      d.fact(CHUNK_RENDERING, 'Chunk Sections', (f) => f.value(g.renderer.drawn).text(' / ').value(g.world.countMeshed()));
      d.fact(CHUNK_RENDERING, 'View Distance', (f) => f.value(g.renderer.renderDist));
      d.fact(CHUNK_RENDERING, 'Queued', (f) => f.value(queued));
    },
  },
  // (NoiseBasedChunkGenerator.addDebugScreenInfo and the biome source's climate: the noise is with the workers, not here)
  chunk_generation_stats: {},
  chunk_source_stats: {
    allowed: always,
    display: (d, g) => {
      if (!inLevel(g)) return;
      const w = g.world, rd = g.renderer.renderDist, range = Math.max(2, rd) + 3, ents = g.cmdEntities.all();
      const sections = new Set<string>(), columns = new Set<string>();
      for (const e of ents) { sections.add(Math.floor(e.x / 16) + ',' + Math.floor(e.y / 16) + ',' + Math.floor(e.z / 16)); columns.add(Math.floor(e.x / 16) + ',' + Math.floor(e.z / 16)); }
      // (ClientChunkCache.Storage: the chunks within its square around the player)
      const pcx = Math.floor(g.player.x / 16), pcz = Math.floor(g.player.z / 16);
      let loaded = 0; for (const ch of w.chunks.values()) if (ch.blocks && Math.abs(ch.cx - pcx) <= range && Math.abs(ch.cz - pcz) <= range) loaded++;
      d.fact(PERFORMANCE_IMPACTORS, 'Client Chunks', (f) => f.value(loaded).text(' loaded (').value((range * 2 + 1) ** 2).text(' max)'));
      d.fact(PERFORMANCE_IMPACTORS, 'Client Entities', (f) => f.value(ents.length).text(' in ').value(sections.size).text(' sections (').value(loaded).text(' ticking chunks)'));
      if (!g.remote) {
        let live = 0; for (const ch of w.chunks.values()) if (ch.live) live++;
        // (the value of " loaded" in white as the game has it)
        d.fact(PERFORMANCE_IMPACTORS, 'Server Chunks', (f) => f.value(live).value(' loaded'));
        d.fact(PERFORMANCE_IMPACTORS, 'Server Entities', (f) => f.value([ents.length, ents.length, sections.size, columns.size, columns.size, 0, 0].join(',')));
      }
    },
  },
  entity_render_stats: {
    allowed: always,
    display: (d, g) => {
      if (!inLevel(g)) return;
      d.fact(MISC, 'Entities', (f) => f.value(g.renderedEntities).text(' / ').value(g.cmdEntities.all().length));
      d.fact(MISC, 'Simulation Distance', (f) => f.value(g.remote ? g.remote.simulationDistance : g.options.simulationDistance));
    },
  },
  particle_render_stats: { display: (d, g) => { if (inLevel(g) && g.effects) d.fact(PERFORMANCE_IMPACTORS, 'Particles', (f) => f.value(g.effects.countParticles())); } },
  chunk_section_status: { display: (d, g) => { if (inLevel(g)) d.custom(CHUNK_RENDERING, sectionStatus(g)); } },
  chunk_load_status: {
    display: (d, g) => { if (inLevel(g) && !g.remote) d.custom(CHUNK_GENERATION, loadStatus(g)); },
  },
  player_position: {
    display: (d, g) => {
      const c = camera(g); if (!c) return;
      const cx = c.bx >> 4, cz = c.bz >> 4, facing = ['south', 'west', 'north', 'east'][Math.floor(c.yaw / 90 + 0.5) & 3];
      const towards: Record<string, string> = { north: 'Towards negative Z', south: 'Towards positive Z', west: 'Towards negative X', east: 'Towards positive X' };
      d.fact(POSITION, 'XYZ', (f) => f.value(fx(c.x, 3)).text(' / ').value(fx(c.y, 5)).text(' / ').value(fx(c.z, 3)));
      d.fact(POSITION, 'Block', (f) => f.value(c.bx).text(' ').value(c.by).text(' ').value(c.bz));
      d.fact(POSITION, 'Chunk', (f) => f.value(cx).text(' ').value(c.by >> 4).text(' ').value(cz).text(' [').value(cx & 31).text(' ').value(cz & 31).text(' in ').value(`r.${cx >> 5}.${cz >> 5}.mca`).text(']'));
      d.fact(POSITION, 'Facing', (f) => f.value(facing).text(' (').value(towards[facing]).text(') (').value(fx(wrapDeg(c.yaw), 1)).text(' / ').value(fx(wrapDeg(c.pitch), 1)).text(')'));
      d.fact(POSITION, 'Dimension', (f) => f.value(g.world.dim));
      const forced = g.remote ? 0 : g.world.forced.size;
      if (forced) d.fact(POSITION, 'Forced Chunks', (f) => f.value(forced));
    },
  },
  player_section_position: {
    allowed: always,
    display: (d, g) => { const c = camera(g); if (c) d.fact(POSITION, 'Section-Relative', (f) => f.value(`${pad0(c.bx & 15, 2)} ${pad0(c.by & 15, 2)} ${pad0(c.bz & 15, 2)}`)); },
  },
  player_speed: {
    display: (d, g) => {
      if (!inLevel(g)) return;
      // (Entity.getKnownSpeed: how far it went in its last tick)
      const e = g.spectated?.ref as { x: number; y: number; z: number; ox?: number; oy?: number; oz?: number } | undefined, p = e && e.ox !== undefined ? e : g.player;
      d.fact(POSITION, 'Speed', (f) => f.value(fx(Math.hypot(p.x - (p.ox ?? p.x), p.y - (p.oy ?? p.y), p.z - (p.oz ?? p.z)), 3)).text(' blocks/tick'));
    },
  },
  light_levels: {
    display: (d, g) => {
      const c = camera(g); if (!c) return;
      const l = g.world.getLight(c.bx, c.by, c.bz), sky = l < 0 ? (c.by >= g.world.buildTop ? 15 : 0) : l >> 4, block = l < 0 ? 0 : l & 15;
      d.fact(MISC, 'Light', (f) => f.value(Math.max(sky, block)).text(' (').value(sky).text(' sky, ').value(block).text(' block)'));
    },
  },
  lightmap_texture: {
    allowed: always,
    display: (d, g) => { if (inLevel(g)) d.custom(LIGHT, lightmap(g)); },
  },
  heightmap: {
    display: (d, g) => {
      const c = camera(g); if (!c) return;
      const sp = !g.remote;
      // (the kinds the client is sent, and the server's others where there is a server at hand)
      const kinds: [string, 'surface' | 'ocean' | 'motion' | 'noLeaves', boolean][] = [['(WG) Surface', 'surface', false], ['Surface', 'surface', true], ['(WG) Ocean Floor', 'ocean', false], ['Ocean Floor', 'ocean', false], ['Motion', 'motion', true], ['Motion (w/o Leaves)', 'noLeaves', true]];
      for (const [name, kind, client] of kinds) d.fact(HEIGHTMAP, name, (f) => { if (client || sp) f.value(heightOf(g, kind, c.bx, c.bz)); });
    },
  },
  biome: {
    display: (d, g) => {
      const c = camera(g); if (!c || c.by < g.world.minY || c.by >= g.world.buildTop) return;
      d.fact(POSITION, 'Biome', (f) => f.value(ns(g.biomeNameAt(c.bx, c.by, c.bz) || 'plains')));
    },
  },
  local_difficulty: {
    display: (d, g) => {
      const c = camera(g); if (!c || g.remote || c.by < g.world.minY || c.by >= g.world.buildTop) return;
      const e = g.mobs.world.difficulty(c.x, c.z), special = e < 2 ? 0 : e > 4 ? 1 : (e - 2) / 2;
      d.fact(MISC, 'Local Difficulty', (f) => f.value(fx(e, 2)).text(' // ').value(fx(Math.fround(special), 2)));
    },
  },
  day_count: { display: (d, g) => { if (inLevel(g)) d.fact(MISC, 'Day', (f) => f.value(Math.floor(g.dayTime / 24000))); } },
  entity_spawn_counts: {
    display: (d, g) => {
      if (!inLevel(g) || g.remote) return;
      const s = g.mobs.spawnState();
      d.fact(SPAWN_COUNTS, 'Chunks', (f) => f.value(s.chunks));
      for (const [cat, name] of [['monster', 'Monsters'], ['creature', 'Creatures'], ['ambient', 'Ambients'], ['axolotls', 'Axolotls'], ['underground_water_creature', 'UG Water Creatures'], ['water_creature', 'Water Creatures'], ['water_ambient', 'Water Ambients'], ['misc', 'Misc']]) d.fact(SPAWN_COUNTS, name, (f) => f.value(s.counts[cat] ?? 0));
    },
  },
  sound_mood: {
    display: (d, g) => {
      if (!inLevel(g)) return;
      const [st, str] = g.sounds.channelsInUse();
      d.fact(MISC, 'Sounds', (f) => f.value(st).text('/').value(247).text(' static + ').value(str).text('/').value(8).text(' streaming'));
      d.fact(MISC, 'Mood', (f) => f.value(fx(Math.fround(g.ambience.moodiness * 100), 2)).text('%'));
    },
  },
  sound_cache: {
    allowed: always,
    display: (d, g) => { const [n, bytes] = g.sounds.cacheStats(); d.fact(MISC, 'Sound Cache', (f) => f.value(n).text(' buffers, ').value(Math.ceil(bytes / 1024 / 1024)).text(' MiB')); },
  },
  post_effects: {
    display: (d, g) => { if (!inLevel(g)) return; const ids = g.appliedPostEffects(); if (ids.length) d.fact(MISC, 'Post Effects', (f) => f.value(ids.map(ns).join(', '))); },
  },
  entity_hitboxes: noop(), chunk_borders: noop(), '3d_crosshair': noop(), chunk_section_paths: noop(),
  // (Minecraft.getGpuUtilization: a browser has no measure of it)
  gpu_utilization: { allowed: always },
  simple_performance_impactors: {
    allowed: always,
    display: (d, g) => {
      const o = g.options, tr = (k: string) => g.uiAssets.tr(k);
      d.fact(PERFORMANCE_IMPACTORS, 'OIT', (f) => f.value(o.improvedTransparency ? 'On' : 'Off'));
      d.fact(PERFORMANCE_IMPACTORS, 'Clouds', (f) => f.value(o.cloudStatus === 'off' ? 'Off' : o.cloudStatus === 'fast' ? 'Fast' : 'Fancy'));
      d.fact(PERFORMANCE_IMPACTORS, 'Biome Blend', (f) => f.value(o.biomeBlendRadius));
      const caption = tr('options.textureFiltering.' + o.textureFiltering);
      if (o.textureFiltering === 'anisotropic') d.fact(PERFORMANCE_IMPACTORS, 'Filtering', (f) => f.value(caption).text(' ').value(1 << o.maxAnisotropyBit).text('x'));
      else d.fact(PERFORMANCE_IMPACTORS, 'Filtering', (f) => f.value(caption));
      d.fact(PERFORMANCE_IMPACTORS, 'Multi-draw', (f) => f.value('Off'));
    },
  },
  chunk_section_octree: noop(), visualize_water_levels: noop(), visualize_heightmap: noop(), visualize_collision_boxes: noop(),
  visualize_entity_supporting_blocks: noop(), visualize_block_light_levels: noop(), visualize_sky_light_levels: noop(), visualize_solid_faces: noop(),
  visualize_chunks_on_server: noop(), visualize_sky_light_sections: noop(), chunk_section_visibility: noop(),
  // (only where the restricted debug features are: a development build)
  environment_attribute: { allowed: () => false }, visualize_environment_attribute: { renderer: true, allowed: () => false },
};
/** DebugEntryLookingAt.DebugEntryLookingAtState: where the block (or fluid) is, its type and its properties */
function lookingAtState(d: Displayer, g: Game, fluid: boolean) {
  const h = pickBlock(g, fluid); if (!h) return;
  const s = g.world.getState(h.x, h.y, h.z), gr = fluid ? LOOKING_AT_FLUID : LOOKING_AT_BLOCK;
  d.fact(gr, 'Coordinates', (f) => f.value(h.x).text(', ').value(h.y).text(', ').value(h.z));
  let id: string, props: [string, string][];
  if (fluid) ({ id, props } = fluidOf(g, s));
  else {
    const b = g.blocks.stateBlock[s]; id = 'minecraft:' + g.blocks.names[b];
    const ps = g.blocks.props[b]; let off = s - g.blocks.base[b]; props = new Array(ps.length);
    for (let i = ps.length - 1; i >= 0; i--) { const n = ps[i][1].length, v = off % n; props[i] = [ps[i][0], ps[i][1][v]]; off = (off - v) / n; }
  }
  d.fact(gr, 'Type', (f) => f.value(id));
  for (const [k, v] of props) d.fact(gr, k, (f) => (v === 'true' ? f.colored('true', 0x00ff00) : v === 'false' ? f.colored('false', 0xff0000) : f.value(v)));
}
/** DebugEntryChunkSectionStatus: the columns around the camera (3 pixels each, 2 apart), green with something drawn */
function sectionStatus(g: Game): Custom {
  const radius = g.renderer.renderDist + 1, size = (radius * 2 + 1) * 5 - 2;
  return {
    height: () => size, width: () => size,
    draw: (gx, left, top) => {
      const c = camera(g); if (!c) return;
      const x0 = c.bx >> 4, z0 = c.bz >> 4, w = g.world, r = g.renderer;
      for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
        const ch = w.get(x0 + dx, z0 + dz), x = left + (radius + dx) * 5, y = top + (radius + dz) * 5;
        // (white around what was drawn; a mesh with something in it; a compile on its way; no chunk; no light yet; nothing to draw)
        if (ch && r.visibleChunks.has(ch)) gx.fill(x - 1, y - 1, 5, 5, 0xffffffff);
        const col = ch && ch.hasMesh && r.hasGeometry(ch) ? 0xff00ff00 : ch && ch.meshing ? 0xffffff00 : !ch || !ch.blocks ? 0xffff0000 : !ch.light ? 0xffffcccc : 0xff000000;
        gx.fill(x, y, 3, 3, col);
      }
    },
  };
}
/** DebugEntryChunkLoadStatus: the chunks around the player by how far they came (LevelLoadingScreen's colours) */
function loadStatus(g: Game): Custom {
  const radius = 16 + 11, size = (radius * 2 + 1) * 5 - 1;
  return {
    height: () => size, width: () => size,
    draw: (gx, left, top) => {
      const c = camera(g); if (!c) return;
      const x0 = c.bx >> 4, z0 = c.bz >> 4, w = g.world, cx = left + Math.trunc(size / 2), cy = top + Math.trunc(size / 2), start = Math.trunc(size / 2) - 0;
      // (the centre marked in red, three cells on each side less the margin)
      gx.fill(cx - 3, cy - 3, 6, 6, 0xffff0000);
      for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
        const ch = w.get(x0 + dx, z0 + dz);
        // ChunkStatus: EMPTY, TERRAIN, FEATURES, LIGHT, FULL as the port's chunks come along
        const col = !ch ? 0x545454 : ch.live ? 0xffffff : ch.light ? 0xffe0a0 : ch.stage === 2 ? 0x21c600 : ch.stage === 1 ? 0x303572 : 0x545454;
        gx.fill(cx - start + (dx + radius) * 5, cy - start + (dz + radius) * 5, 3, 3, 0xff000000 | col);
      }
    },
  };
}
/** DebugEntryLightmapTexture: the light map, 64 pixels a side, sky light upwards and block light to the right */
function lightmap(g: Game): Custom {
  return {
    height: () => 64, width: () => 64,
    draw: (gx, left, top) => {
      const data = g.renderer.lightmapData(), c = gx.ctx;
      for (let sy = 0; sy < 16; sy++) for (let bx = 0; bx < 16; bx++) {
        const o = (sy * 16 + bx) * 4;
        c.fillStyle = `rgb(${data[o]},${data[o + 1]},${data[o + 2]})`;
        c.fillRect(left + bx * 4, top + (15 - sy) * 4, 4, 4);
      }
    },
  };
}

// ---------------- DebugScreenEntryList
const STORE = 'mcweb.debug-profile';
/** DebugScreenEntries.PROFILES */
const PROFILES: Record<Profile, Record<string, Status>> = {
  default: { '3d_crosshair': 'inOverlay', game_version: 'inOverlay', tps: 'inOverlay', fps: 'inOverlay', memory: 'inOverlay', system_specs: 'inOverlay', player_position: 'inOverlay', player_section_position: 'inOverlay', simple_performance_impactors: 'inOverlay' },
  performance: { tps: 'inOverlay', fps: 'alwaysOn', gpu_utilization: 'inOverlay', memory: 'inOverlay', simple_performance_impactors: 'inOverlay' },
};
export class DebugEntryList {
  private statuses = new Map<string, Status>(); profile: Profile | null = 'default';
  overlayVisible = false; private enabled: string[] = []; version = 0; private reducedWas: boolean | null = null;
  constructor(private game: Game) {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw === null) this.resetToProfile('default');
      else {
        const o = JSON.parse(raw) as { profile?: string; custom?: Record<string, string> };
        if (o.profile === 'default' || o.profile === 'performance') this.resetToProfile(o.profile);
        else { this.statuses.clear(); for (const [k, v] of Object.entries(o.custom ?? {})) if (v === 'alwaysOn' || v === 'inOverlay' || v === 'never') this.statuses.set(k.replace(/^minecraft:/, ''), v); this.profile = null; }
      }
    } catch { this.resetToProfile('default'); this.save(); }
  }
  private resetToProfile(p: Profile) { this.profile = p; this.statuses = new Map(Object.entries(PROFILES[p])); }
  loadProfile(p: Profile) { this.resetToProfile(p); this.rebuild(); }
  status(id: string): Status { return this.statuses.get(id) ?? 'never'; }
  setStatus(id: string, s: Status) { this.profile = null; this.statuses.set(id, s); this.rebuild(); this.save(); }
  /** toggleStatus: on (always, or in the overlay while it shows) or off; true when it is now on */
  toggleStatus(id: string): boolean {
    switch (this.statuses.get(id)) {
      case 'alwaysOn': this.setStatus(id, 'never'); return false;
      case 'inOverlay': if (this.overlayVisible) { this.setStatus(id, 'never'); return false; } this.setStatus(id, 'alwaysOn'); return true;
      case 'never': this.setStatus(id, this.overlayVisible ? 'inOverlay' : 'alwaysOn'); return true;
      default: this.setStatus(id, 'alwaysOn'); return true;
    }
  }
  toggleOverlay() { this.setOverlayVisible(!this.overlayVisible); }
  setOverlayVisible(v: boolean) { if (this.overlayVisible !== v) { this.overlayVisible = v; this.rebuild(); } }
  /** rebuildCurrentList: what shows now, sorted by name (again when reduced debug info comes or goes) */
  rebuild() {
    const reduced = reducedInfo(this.game); this.reducedWas = reduced;
    this.enabled = [];
    for (const [id, s] of this.statuses) {
      if (s !== 'alwaysOn' && !(this.overlayVisible && s === 'inOverlay')) continue;
      const e = ENTRIES[id]; if (e && (e.allowed ? e.allowed(reduced, this.game) : !reduced)) this.enabled.push(id);
    }
    this.enabled.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    this.version++;
  }
  currentlyEnabled(): string[] { if (this.reducedWas !== reducedInfo(this.game)) this.rebuild(); return this.enabled; }
  isCurrentlyEnabled(id: string): boolean { return this.currentlyEnabled().includes(id); }
  isUsingProfile(p: Profile) { return this.profile === p; }
  save() {
    const o = this.profile ? { profile: this.profile } : { custom: Object.fromEntries([...this.statuses].map(([k, v]) => ['minecraft:' + k, v])) };
    try { localStorage.setItem(STORE, JSON.stringify(o)); } catch { /* storage full or blocked */ }
  }
}

// ---------------- the charts (AbstractDebugChart)
/** LocalSampleLogger: the last 240 samples, each with its dimensions (milliseconds) */
class Samples {
  private data: Float64Array[] = []; private start = 0; size = 0;
  constructor(private dims: number) { for (let i = 0; i < 240; i++) this.data.push(new Float64Array(dims)); }
  log(...v: number[]) { const i = (this.start + this.size) % 240; for (let d = 0; d < this.dims; d++) this.data[i][d] = v[d] ?? 0; if (this.size < 240) this.size++; else this.start = (this.start + 1) % 240; }
  get(i: number, d = 0) { return this.data[(this.start + i) % 240][d]; }
  reset() { this.start = 0; this.size = 0; }
}
const lerpInt = (a: number, p0: number, p1: number) => p0 + Math.floor(a * (p1 - p0));
/** ARGB.srgbLerp */
function lerpColor(a: number, c0: number, c1: number): number {
  const ch = (s: number) => lerpInt(a, (c0 >>> s) & 255, (c1 >>> s) & 255);
  return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}
function sampleColor(v: number, min: number, c0: number, mid: number, c1: number, max: number, c2: number): number {
  v = Math.min(Math.max(v, min), max);
  return v < mid ? lerpColor(Math.fround((v - min) / (mid - min)), c0, c1) : lerpColor(Math.fround((v - mid) / (max - mid)), c1, c2);
}
const fillXY = (g: Gfx, x0: number, y0: number, x1: number, y1: number, c: number) => { if (x1 > x0 && y1 > y0) g.fill(x0, y0, x1 - x0, y1 - y0, c); };
const hLine = (g: Gfx, x0: number, x1: number, y: number, c: number) => fillXY(g, Math.min(x0, x1), y, Math.max(x0, x1) + 1, y + 1, c);
const vLine = (g: Gfx, x: number, y0: number, y1: number, c: number) => fillXY(g, x, Math.min(y0, y1) + 1, x + 1, Math.max(y0, y1), c);
function shadedString(g: Gfx, s: string, x: number, y: number) { fillXY(g, x, y, x + g.a.textWidth(s) + 1, y + 9, 0x90505050); g.text(s, x + 1, y + 1, 0xe0e0e0, false); }
interface ChartKind {
  display(ms: number): string; height(ms: number): number; color(ms: number): number;
  aggregate(s: Samples, i: number): number; extraBars?(g: Gfx, s: Samples, i: number, x: number, bottom: number): void;
  labels(g: Gfx, left: number, width: number, bottom: number): void;
}
function drawChart(g: Gfx, s: Samples, k: ChartKind, left: number, width: number, bottom: number) {
  fillXY(g, left, bottom - 60, left + width, bottom, 0x90505050);
  let avg = 0, min = Infinity, max = -Infinity;
  const startIndex = Math.max(0, 240 - (width - 2)), count = s.size - startIndex;
  for (let i = 0; i < count; i++) {
    const x = left + i + 1, idx = startIndex + i, v = k.aggregate(s, idx);
    min = Math.min(min, v); max = Math.max(max, v); avg += v;
    const main = s.get(idx), h = k.height(main);
    fillXY(g, x, bottom - h, x + 1, bottom, k.color(main));
    k.extraBars?.(g, s, idx, x, bottom);
  }
  hLine(g, left, left + width - 1, bottom - 60, 0xffffffff); hLine(g, left, left + width - 1, bottom - 1, 0xffffffff);
  vLine(g, left, bottom - 60, bottom, 0xffffffff); vLine(g, left + width - 1, bottom - 60, bottom, 0xffffffff);
  if (count > 0) {
    const minT = k.display(min) + ' min', avgT = k.display(avg / count) + ' avg', maxT = k.display(max) + ' max';
    g.text(minT, left + 2, bottom - 69, 0xe0e0e0); g.centered(avgT, left + Math.trunc(width / 2), bottom - 69, 0xe0e0e0); g.text(maxT, left + width - g.a.textWidth(maxT) - 2, bottom - 69, 0xe0e0e0);
  }
  k.labels(g, left, width, bottom);
}

// ---------------- DebugScreenOverlay
class Column {
  previous: Group[] = []; private current: Group[] = []; height = 2;
  constructor(readonly side: Side) {}
  clear() { this.previous = []; this.current = []; }
  newFrame() { this.previous = this.current; this.current = []; this.height = 2; }
  full(max: number) { return this.height >= max; }
  add(c: Contents, g: Gfx, sw: number) { this.height += drawContents(c, g, this.height, this.side, sw) + 9; this.current.push(c.group); }
}
/** DebugGroupContents.extract: the title, the facts with their names lined up, the lines, what is drawn; the accent at the edge */
function drawContents(c: Contents, g: Gfx, top: number, side: Side, sw: number): number {
  let full = 0; for (const l of c.lines) full = Math.max(full, g.formattedWidth(l));
  const tw = c.group.title ? g.formattedWidth(c.group.title) : 0;
  if (tw + 3 > full) full = tw + 3;
  let fh = (c.lines.length + c.facts.length) * 9; if (tw > 0) fh += 9;
  let nameW = 0; for (const [n] of c.facts) nameW = Math.max(nameW, g.formattedWidth(n));
  for (const [, v] of c.facts) full = Math.max(full, nameW + 5 + g.formattedWidth(v));
  for (const r of c.customs) { full = Math.max(full, r.width(full)); fh += r.height(); }
  const left = side === 'left' ? 3 : sw - 3 - full;
  let y = top;
  if (tw > 0) { fillXY(g, left - 1, y - 1, left + full + 1, y + 8, 0x90303030); g.formatted(c.group.title, left + 3, y, 0xffffff, false); y += 9; }
  fillXY(g, left - 1, y - 1, left + full + 1, top + fh + 1, 0x90505050);
  for (const [n, v] of c.facts) { g.formatted(n + ':', left + (nameW - g.formattedWidth(n)), y, 0xe0e0e0, false); g.formatted(v, left + nameW + 5, y, 0xd0d0d0, false); y += 9; }
  if (c.facts.length && c.lines.length) y += 2;
  for (const l of c.lines) { if (l) g.formatted(l, left, y, 0xe0e0e0, false); y += 9; }
  for (const r of c.customs) { r.draw(g, left, y, side); y += r.height(); }
  if (c.group.accent !== null) {
    const a = 0xff000000 | c.group.accent;
    if (side === 'left') fillXY(g, 0, top - 1, 1, top + fh + 1, a); else fillXY(g, sw - 1, top - 1, sw, top + fh + 1, a);
  }
  return fh;
}

export class DebugOverlay {
  readonly list: DebugEntryList;
  private left = new Column('left'); private right = new Column('right'); private lastVersion = -1;
  /** the charts the debug keys show (F3+2: frame times, and the ticks of the world when it is here) */
  renderFpsCharts = false;
  private frameTimes = new Samples(1); private tickTimes = new Samples(4);
  /** requestAnimationFrame's pace, for the refresh rate */
  private rafGaps: number[] = []; private lastRaf = 0;
  constructor(private game: Game) { this.list = new DebugEntryList(game); }
  clearColumns() { this.left.clear(); this.right.clear(); }
  /** Minecraft.runTick: every frame's length (including the wait of the framerate limit) */
  logFrame(ms: number) { this.frameTimes.log(ms); }
  /** MinecraftServer.logFullTickTime with the parts of the tick (the whole, the tick itself, the tasks, the wait), while the charts show */
  logTick(full: number, tick: number) { if (this.showFpsCharts) this.tickTimes.log(full, tick, 0, Math.max(0, full - tick)); }
  get showFpsCharts() { return this.list.overlayVisible && this.renderFpsCharts; }
  /** DebugScreenOverlay.toggleFpsCharts */
  toggleFpsCharts() { this.renderFpsCharts = !this.list.overlayVisible || !this.renderFpsCharts; if (this.renderFpsCharts) this.list.setOverlayVisible(true); else this.tickTimes.reset(); }
  /** toggleLightmapTexture */
  toggleLightmapTexture() { const on = !this.list.isCurrentlyEnabled('lightmap_texture'); this.list.setStatus('lightmap_texture', on ? 'inOverlay' : 'never'); if (on) this.list.setOverlayVisible(true); }
  /** the time between two animation frames, to tell the display's refresh rate (VideoMode.refreshRateLabel) */
  rafTick(now: number) { if (this.lastRaf) { this.rafGaps.push(now - this.lastRaf); if (this.rafGaps.length > 120) this.rafGaps.shift(); } this.lastRaf = now; }
  refreshLabel(): string {
    if (this.rafGaps.length < 10) return '0';
    const sorted = [...this.rafGaps].sort((a, b) => a - b), median = sorted[sorted.length >> 1];
    return String(Math.round(1000 / median));
  }
  /** DebugScreenOverlay.showDebugScreen: the overlay, or entries that are always on */
  shows(): boolean { return this.list.overlayVisible || this.list.currentlyEnabled().length > 0; }

  render(g: Gfx) {
    const game = this.game, list = this.list, visible = list.currentlyEnabled();
    if (!visible.length) { this.clearColumns(); return; }
    if (this.lastVersion !== list.version) { this.lastVersion = list.version; this.clearColumns(); }
    const leftP = new Contents(PRIORITY), rightP = new Contents(PRIORITY), groups = new Map<Group, Contents>();
    const of = (gr: Group) => { let c = groups.get(gr); if (!c) groups.set(gr, (c = new Contents(gr))); return c; };
    const d: Displayer = {
      priority: (line) => (leftP.lines.length > rightP.lines.length ? rightP : leftP).lines.push(line),
      add: (gr, ...lines) => { of(gr).lines.push(...lines); },
      fact: (gr, name, build) => { const f = new Fact(); build(f); of(gr).facts.push([name, f.s]); },
      custom: (gr, r) => { of(gr).customs.push(r); },
    };
    for (const id of visible) { try { ENTRIES[id]?.display?.(d, game); } catch (e) { console.warn('debug entry ' + id, e); } }
    const misc = groups.get(MISC); if (misc) { groups.delete(MISC); groups.set(MISC, misc); }
    if (list.overlayVisible) {
      const k = game.options.keys, tr = game.uiAssets.tr.bind(game.uiAssets);
      const bind = (key: { key: string; unbound: boolean }) => '[' + (k.debugModifier.unbound ? '' : keyDisplay(k.debugModifier.key, tr) + '+') + keyDisplay(key.key, tr) + ']';
      const chart = (key: { key: string; unbound: boolean }, name: string, on: boolean) => bind(key) + ' ' + name + ' ' + (on ? 'visible' : 'hidden');
      d.add(HELP,
        'Debug charts: ' + chart(k.debugProfilingChart, 'Profiler', false) + '; ' + chart(k.debugFpsCharts, inLevel(game) && !game.remote ? 'fps + tps' : 'fps', this.renderFpsCharts) + ';',
        chart(k.debugNetworkCharts, game.remote ? 'Bandwidth + Ping' : 'Ping', false) + '; ' + chart(k.debugLightmapTexture, 'Lightmap', list.isCurrentlyEnabled('lightmap_texture')));
      d.add(HELP, 'To edit: press ' + bind(k.debugDebugOptions));
    }
    // the debug screen's own GUI scale where it is smaller than the rest
    const standard = g.scale, opt = game.options.debugGuiScale, ui = game.ui;
    let scale = opt === -1 ? standard : opt === 0 ? Math.trunc(ui.scaleFor(0) / 2) : ui.scaleFor(opt);
    let sw = g.width, sh = g.height; const c = g.ctx; c.save();
    if (scale < standard && scale > 0) { c.scale(scale / standard, scale / standard); sw = Math.trunc(c.canvas.width / scale); sh = Math.trunc(c.canvas.height / scale); } else scale = standard;
    this.left.newFrame(); this.right.newFrame();
    if (leftP.lines.length) this.left.add(leftP, g, sw);
    if (rightP.lines.length) this.right.add(rightP, g, sw);
    for (const [k, v] of groups) if (v.empty) groups.delete(k);
    for (const col of [this.left, this.right]) for (const gr of col.previous) if (!col.full(sh)) { const v = groups.get(gr); if (v) { groups.delete(gr); col.add(v, g, sw); } }
    for (const [k, v] of groups) {
      const p = v.group.prefer;
      if (p === 'left' && !this.left.full(sh)) { this.left.add(v, g, sw); groups.delete(k); }
      else if (p === 'right' && !this.right.full(sh)) { this.right.add(v, g, sw); groups.delete(k); }
    }
    for (const v of groups.values()) {
      if (this.left.height < this.right.height && !this.left.full(sh)) this.left.add(v, g, sw);
      else if (!this.right.full(sh)) this.right.add(v, g, sw);
    }
    if (this.showFpsCharts) {
      const maxW = Math.trunc(sw / 2), fw = Math.min(242, maxW);
      drawChart(g, this.frameTimes, FPS_CHART(game), 0, fw, sh);
      if (this.tickTimes.size > 0) { const tw = Math.min(242, maxW); drawChart(g, this.tickTimes, TPS_CHART(game), sw - tw, tw, sh); }
    }
    c.restore();
  }
}
/** FpsDebugChart: a frame's time against 30 and 60 frames a second, the limit in cyan */
const FPS_CHART = (game: Game): ChartKind => ({
  display: (ms) => Math.round(ms) + ' ms',
  height: (ms) => Math.round((ms * 60) / Math.fround(33.333332)),
  color: (ms) => sampleColor(ms, 0, 0xff00ff00, 28, 0xffffff00, 56, 0xffff0000),
  aggregate: (s, i) => s.get(i),
  labels(g, left, width, bottom) {
    shadedString(g, '30 fps', left + 1, bottom - 59); shadedString(g, '60 fps', left + 1, bottom - 29);
    hLine(g, left, left + width - 1, bottom - 30, 0xffffffff);
    const limit = game.options.framerateLimit;
    if (limit > 0 && limit <= 250) hLine(g, left, left + width - 1, bottom - this.height(1000 / limit) - 1, 0xff00ffff);
  },
});
/** TpsDebugChart: a tick's time against the time a tick has, split into the tick, the tasks and the rest */
const TPS_CHART = (game: Game): ChartKind => {
  const mspt = () => game.tickRate.msPerTick();
  const height = (ms: number) => Math.round((ms * 60) / mspt());
  return {
    display: (ms) => Math.round(ms) + ' ms', height,
    color: (ms) => { const m = mspt(); return sampleColor(ms, m, 0xff00ff00, m * 1.125, 0xffffff00, m * 1.25, 0xffff0000); },
    aggregate: (s, i) => s.get(i) - s.get(i, 3),
    extraBars(g, s, i, x, bottom) {
      const tick = s.get(i, 1), th = height(tick); fillXY(g, x, bottom - th, x + 1, bottom, 0xff991111);
      const tasks = s.get(i, 2), ah = height(tasks); fillXY(g, x, bottom - th - ah, x + 1, bottom - th, 0xffba995f);
      const other = s.get(i) - s.get(i, 3) - tick - tasks, oh = height(other); fillXY(g, x, bottom - oh - ah - th, x + 1, bottom - ah - th, 0xff5f0e8c);
    },
    labels(g, left, _w, bottom) { shadedString(g, fx(Math.fround(1000 / mspt()), 1) + ' tps', left + 1, bottom - 59); },
  };
};

/** DebugCrosshairRenderer: three short lines along the world's axes a block in front of the eyes (red x, green y, blue z) */
export function draw3dCrosshair(g: Gfx, game: Game) {
  const v = game.camView, c = g.ctx, W = c.canvas.width, H = c.canvas.height, s = 0.01 * g.scale;
  const f = 1 / Math.tan((v.fov * Math.PI) / 360), yr = (v.yaw * Math.PI) / 180, xr = (v.pitch * Math.PI) / 180;
  const proj = (lx: number, ly: number, lz: number): [number, number, number] => {
    // scale(-s, s, -s), rotateY(yaw), rotateX(pitch), translate(0, 0, -1)
    let x = -s * lx, y = s * ly, z = -s * lz;
    const x1 = x * Math.cos(yr) + z * Math.sin(yr), z1 = -x * Math.sin(yr) + z * Math.cos(yr); x = x1; z = z1;
    const y2 = y * Math.cos(xr) - z * Math.sin(xr), z2 = y * Math.sin(xr) + z * Math.cos(xr); y = y2; z = z2 - 1;
    return [W / 2 + ((x * f * H) / 2) / -z, H / 2 - ((y * f * H) / 2) / -z, z];
  };
  const o = proj(0, 0, 0), axes: [[number, number, number], string][] = [[proj(1, 0, 0), '#ff0000'], [proj(0, 1, 0), '#00ff00'], [proj(0, 0, 1), '#7f7fff']];
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.lineCap = 'butt';
  const line = (e: [number, number, number], col: string, w: number) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(o[0], o[1]); c.lineTo(e[0], e[1]); c.stroke(); };
  for (const [e] of axes) line(e, '#000000', 4);
  // (the coloured lines over the outline, the nearer over the farther)
  for (const [e, col] of [...axes].sort((a, b) => a[0][2] - b[0][2])) line(e, col, 2);
  c.restore();
}

// ---------------- DebugOptionsScreen
export class DebugOptionsScreen extends Screen {
  title: string; private search!: TextField; private rows: { id: string | null; label: string; allowed: boolean; buttons: Button[] }[] = [];
  private scroll = 0; private filter = ''; private profileButtons: Button[] = [];
  constructor(private game: Game) { super(); this.title = game.uiAssets.tr('debug.options.title'); }
  private tr(k: string, ...a: (string | number)[]) { return this.game.uiAssets.tr(k, ...a); }
  private get list() { return this.game.debugOverlay.list; }
  private get top() { return 61; }
  private get bottom() { return this.height - 33; }
  private rowLeft() { return Math.trunc(this.width / 2) - 175; }
  init() {
    this.rows = [];
    const g = this.ui.g, rowWidth = 350, titleW = g.a.textWidth(this.title), rowW = Math.trunc(rowWidth / 3) + 8 + titleW + 8 + Math.trunc(rowWidth / 3);
    const lines = g.split('\u00a7#df5050' + this.tr('debug.options.warning'), rowWidth), blockH = 20 + 8 + lines.length * 9, y0 = Math.trunc((61 - blockH) / 2);
    const x0 = Math.trunc(this.width / 2) - Math.trunc(rowW / 2);
    const old = this.search;
    this.search = this.add(new TextField(x0 + Math.trunc(rowWidth / 3) + 8 + titleW + 8, y0, Math.trunc(rowWidth / 3), 20, (v) => { this.filter = v; this.build(); }));
    this.search.hint = '\u00a7#a0a0a0' + this.tr('debug.options.search'); this.search.maxLength = 32;
    if (old) this.search.value = old.value;
    this.search.focused = true;
    this.header = { x: x0 + Math.trunc(rowWidth / 3) + 8, y: y0 + 5, warn: lines, warnY: y0 + 28 };
    // the footer: the two profiles, the debug screen's GUI scale and Done
    const fw = 120 + 4 + 120 + 4 + 110 + 4 + 60, fx0 = Math.trunc(this.width / 2) - Math.trunc(fw / 2), fy = this.height - 33 + Math.trunc((33 - 20) / 2);
    this.profileButtons = [];
    (['default', 'performance'] as Profile[]).forEach((p, i) => {
      const b: Button = this.add(new Button(fx0 + i * 124, fy, 120, 20, this.tr('debug.options.profile.' + p), () => {
        this.list.loadProfile(p); this.list.save(); this.refresh();
        for (const o of this.profileButtons) o.active = true;
        b.active = false;
      }));
      b.active = !this.list.isUsingProfile(p); this.profileButtons.push(b);
    });
    const o = this.game.options, gsText = () => this.tr('options.guiScale') + ': ' + (o.debugGuiScale === -1 ? this.tr('options.debugGuiScale.unchanged') : o.debugGuiScale === 0 ? this.tr('options.guiScale.auto') : String(o.debugGuiScale));
    const gs: Button = this.add(new Button(fx0 + 248, fy, 110, 20, gsText(), () => {
      const max = this.ui.maxScale(), back = this.ui.shift;
      o.debugGuiScale = back ? (o.debugGuiScale <= -1 ? max : o.debugGuiScale - 1) : (o.debugGuiScale >= max ? -1 : o.debugGuiScale + 1);
      o.save(); gs.label = gsText();
    }));
    gs.tooltip = this.tr('options.debugGuiScale.tooltip');
    this.add(new Button(fx0 + 362, fy, 60, 20, this.tr('gui.done'), () => this.onEscape()));
    this.build();
  }
  private header = { x: 0, y: 0, warn: [] as string[], warnY: 0 };
  /** OptionList.updateSearch: the entries whose name holds the search, under the headings of their categories */
  private build() {
    for (const r of this.rows) for (const b of r.buttons) { const i = this.widgets.indexOf(b); if (i >= 0) this.widgets.splice(i, 1); }
    this.rows = [];
    const ids = Object.keys(ENTRIES).filter((id) => { const e = ENTRIES[id]; return (e.allowed ? e.allowed(false, this.game) : true) && id.includes(this.filter); });
    ids.sort((a, b) => (+!!ENTRIES[a].renderer - +!!ENTRIES[b].renderer) || (a < b ? -1 : a > b ? 1 : 0));
    let cat: boolean | null = null;
    for (const id of ids) {
      const r = !!ENTRIES[id].renderer;
      if (r !== cat) { cat = r; this.rows.push({ id: null, label: '\u00a7n\u00a7l' + this.tr(r ? 'debug.options.category.renderer' : 'debug.options.category.text'), allowed: true, buttons: [] }); }
      const e = ENTRIES[id], allowed = e.allowed ? e.allowed(reducedInfo(this.game), this.game) : !reducedInfo(this.game);
      const mk = (s: Status, text: string) => { const b = this.add(new Button(0, 0, 60, 16, text, () => this.set(id, s))); return b; };
      this.rows.push({ id, label: allowed ? id : '\u00a7o' + id, allowed, buttons: [mk('never', this.tr('options.off')), mk('inOverlay', this.tr('debug.entry.overlay')), mk('alwaysOn', this.tr('debug.entry.always'))] });
    }
    this.scroll = Math.min(this.scroll, this.maxScroll());
    this.refresh();
  }
  private set(id: string, s: Status) {
    this.list.setStatus(id, s);
    for (const b of this.profileButtons) b.active = true;
    this.refresh();
  }
  /** OptionEntry.refreshEntry: the button of the status in its colour, not to be pressed; the others grey */
  refresh() {
    const COLORS: Record<Status, string> = { never: '\u00a7#ffffff', inOverlay: '\u00a7#ffff55', alwaysOn: '\u00a7#df5050' };
    const TEXT: Record<Status, string> = { never: 'options.off', inOverlay: 'debug.entry.overlay', alwaysOn: 'debug.entry.always' };
    for (const r of this.rows) {
      if (!r.id) continue;
      const cur = this.list.status(r.id);
      (['never', 'inOverlay', 'alwaysOn'] as Status[]).forEach((s, i) => { const b = r.buttons[i], on = cur === s; b.active = !on; b.label = (on ? COLORS[s] : '\u00a7#bababa') + this.tr(TEXT[s]); });
    }
  }
  private contentHeight() { return this.rows.length * 20 + 4; }
  private maxScroll() { return Math.max(0, this.contentHeight() - (this.bottom - this.top)); }
  private place() {
    let y = this.top + 2 - Math.trunc(this.scroll);
    const x = this.rowLeft() + 2, bx = x + 346 - 180;
    for (const r of this.rows) {
      r.buttons.forEach((b, i) => { b.x = bx + i * 60; b.y = y + 2; b.visible = y + 20 > this.top && y < this.bottom; });
      y += 20;
    }
  }
  /** the debug screen is drawn apart and blurred as one picture */
  private behind: { canvas: HTMLCanvasElement; g: Gfx } | null = null;
  renderBackground(g: Gfx) {
    // DebugOptionsScreen.extractBlurredBackground: the debug screen behind, blurred with the world
    const blur = this.game.options.menuBackgroundBlurriness, c = g.ctx, W = c.canvas.width, H = c.canvas.height;
    if (this.game.debugOverlay.shows()) {
      if (blur > 0) {
        if (!this.behind) { const cv = document.createElement('canvas'); this.behind = { canvas: cv, g: new Gfx(cv.getContext('2d')!, g.a) }; }
        const b = this.behind; if (b.canvas.width !== W || b.canvas.height !== H) { b.canvas.width = W; b.canvas.height = H; }
        b.g.begin(W, H, g.scale); this.game.debugOverlay.render(b.g);
        c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.filter = `blur(${blur * 0.8}px)`; c.drawImage(b.canvas, 0, 0); c.restore();
      } else this.game.debugOverlay.render(g);
    }
    super.renderBackground(g);
  }
  render(g: Gfx, mx: number, my: number, now: number) {
    this.renderBackground(g); this.place();
    const top = this.top, bottom = this.bottom, f = g.a.files;
    g.text(this.title, this.header.x, this.header.y, 0xffffff);
    this.header.warn.forEach((l, i) => g.centeredFormatted(l, this.width / 2, this.header.warnY + i * 9, 0xffffff));
    g.fill(0, top, this.width, bottom - top, 0x70000000);
    if (f.header_separator) g.tiled(f.header_separator, 0, top - 2, this.width, 2, 32); if (f.footer_separator) g.tiled(f.footer_separator, 0, bottom, this.width, 2, 32);
    const inList = my >= top && my < bottom;
    c2d(g, () => {
      let y = top + 2 - Math.trunc(this.scroll);
      const x = this.rowLeft() + 2;
      for (const r of this.rows) {
        if (y + 20 > top && y < bottom) {
          if (!r.id) g.centeredFormatted(r.label, this.width / 2, y + 6, 0xffffff);
          else {
            g.formatted(r.label, x, y + 2 + 5, r.allowed ? 0xffffff : 0x808080);
            for (const b of r.buttons) b.render(g, inList ? mx : -1, inList ? my : -1);
            if (!r.allowed && inList && my >= y && my < y + 20 && mx >= x && mx < r.buttons[0].x) this.tip = this.tr('debug.options.notAllowed.tooltip');
          }
        }
        y += 20;
      }
    }, top, bottom, this.width);
    const max = this.maxScroll();
    if (max > 0) {
      const h = bottom - top, sh = Math.min(Math.max(Math.trunc((h * h) / this.contentHeight()), 32), h - 8), sy = Math.max(top, Math.trunc((Math.trunc(this.scroll) * (h - sh)) / max) + top);
      const bx = Math.trunc(this.width / 2) + 175 + 6 + 2;
      g.sprite('widget/scroller_background', bx, top, 6, h); g.sprite('widget/scroller', bx, sy, 6, sh);
    }
    const listed = new Set<Widget>(this.rows.flatMap((r) => r.buttons));
    for (const w of this.widgets) if (w.visible && !listed.has(w)) w.render(g, mx, my, now);
    // (a button's tooltip under the button, MenuTooltipPositioner; the one of a row not allowed beside the pointer)
    let tipOf: Button | null = null;
    for (const w of this.widgets) if (w instanceof Button && w.tooltip && w.visible && mx >= w.x && my >= w.y && mx < w.x + w.w && my < w.y + w.h) { this.tip = w.tooltip; tipOf = w; }
    if (this.tip) { if (tipOf) g.widgetTooltip(g.split(this.tip, 170), mx, my, tipOf.x, tipOf.y, tipOf.w, tipOf.h); else g.tooltip(g.split(this.tip, 170), mx, my); this.tip = null; }
  }
  private tip: string | null = null;
  mouseDown(mx: number, my: number, button: number, dbl = false): boolean {
    this.place();
    const inList = my >= this.top && my < this.bottom, listed = new Set<Widget>(this.rows.flatMap((r) => r.buttons));
    let hit = false;
    for (const w of this.widgets) {
      if (!w.visible || (listed.has(w) && !inList)) continue;
      if (w.mouseDown && w.mouseDown(mx, my, button, dbl, this.ui.shift)) hit = true; else if (w.focused && button === LEFT) w.focused = false;
    }
    return hit;
  }
  mouseScrolled(_mx: number, _my: number, _sx: number, sy: number): boolean { this.scroll = Math.min(Math.max(this.scroll - sy * 10, 0), this.maxScroll()); return true; }
  onEscape() {
    // (Screen.onClose: back to the game, or with no world to the title screen)
    this.ui.open(this.game.mode === 'play' ? null : new TitleScreen(this.game));
  }
}
/** the list cut at its top and bottom */
function c2d(g: Gfx, f: () => void, top: number, bottom: number, width: number) { const c = g.ctx; c.save(); c.beginPath(); c.rect(0, top, width, bottom - top); c.clip(); f(); c.restore(); }
/** KeyboardHandler: F3+F6 opens the debug options, or closes them (not over a screen that cannot be left, the loading of a world) */
export function toggleDebugOptions(game: Game) {
  const ui = game.ui, s = ui.screen;
  if (s instanceof DebugOptionsScreen) { s.onEscape(); return; }
  if (s instanceof LoadingScreen) return;
  ui.open(new DebugOptionsScreen(game));
}
