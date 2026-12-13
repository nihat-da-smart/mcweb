// Stateless job worker: terrain generation, feature decoration, meshing.
import { Blocks } from '../shared/blocks';
import { StateInfo } from '../shared/stateinfo';
import { StateModels, setCardinalLighting } from '../shared/models';
import { Tints, BiomeGetter } from '../shared/tint';
import { Mesher } from '../shared/mesher';
import { TerrainGenerator, MIN_Y, HEIGHT } from '../gen/chunkgen';
import { BiomeZoom } from '../gen/climate';
import { obfuscateSeed } from '../gen/num';
import { Decorator } from '../gen/decorate';
import { WorldgenRandom, Xoroshiro } from '../gen/random';
import { setShared, transferable } from '../shared/shared';
import { initWasm } from '../gen/wasm/host';
import { StructureSystem } from '../gen/struct/starts';
import { StructurePlacer, type GenOut } from '../gen/struct/place';
import { BB, hasDynamicShape } from '../gen/struct/jigsaw';
import { placeInWorld, settings as placeSettings, rotProc } from '../gen/struct/tplace';
import { LegacyRandom } from '../gen/random';
import { biomeSteps, flatFeatures } from '../gen/presets';
import { grassBonemeal } from '../gen/feat/bonemeal';
/** Block.hasDynamicShape */

let gen: TerrainGenerator, mesher: Mesher, zoom: BiomeZoom, deco: Decorator | null = null, structSys: StructureSystem | null = null;
/** the block models and the biomes' colours of the meshes (the resource packs change them) */
let meshModels: StateModels | null = null, meshTints: Tints | null = null;
/** the state table and blocks the mesher reads (their ice culling follows the block tags) */
let meshInfo: StateInfo | null = null, meshBlocks: Blocks | null = null;
/** the structures, pools and templates for the /place command (there also when the world generates no structures) */
let cmdSys: StructureSystem | null = null, cmdPlacer: StructurePlacer | null = null;
const QMIN = MIN_Y >> 2;

// biomes at block positions around the chunk being meshed (as far beyond it on each side as the largest biome blend
// reaches, seven blocks), -1: not looked up yet
const BW = 30, BEYOND = 7, bcache = new Int16Array(BW * BW * HEIGHT);
function biomeGetter(cx: number, cz: number, biomes: (Uint8Array | null)[], blockBiomes?: (Uint8Array | null)[]): BiomeGetter {
  const uni = new Int16Array(96);
  let mixed = false;
  // (a chunk with a biome per block, set by /fillbiome: no layer is taken as one biome)
  const own = blockBiomes && blockBiomes.some((a) => a) ? blockBiomes : null;
  for (let qy = 0; qy < 96; qy++) {
    let b = own ? -1 : -2;
    if (!own) outer: for (const arr of biomes) { if (!arr) continue; for (let c = 0; c < 16; c++) { const v = arr[qy + c * 96]; if (b === -2) b = v; else if (b !== v) { b = -1; break outer; } } }
    uni[qy] = b; if (b < 0) mixed = true;
  }
  // a tint is the average over the 25 columns around a block (BiomeColors), so every position is asked for again and again
  // by its neighbours: each is worked out once per job
  if (mixed) bcache.fill(-1);
  const bx = (cx - 1) * 4, bz = (cz - 1) * 4, x0 = cx * 16 - BEYOND, z0 = cz * 16 - BEYOND;
  const slow = (x: number, y: number, z: number): number => {
    if (own) {
      const ox = x - (cx - 1) * 16, oz = z - (cz - 1) * 16, a = ox >= 0 && ox < 48 && oz >= 0 && oz < 48 ? own[(oz >> 4) * 3 + (ox >> 4)] : null;
      if (a) return a[((Math.min(Math.max(y, MIN_Y), MIN_Y + 383) - MIN_Y) << 8) | ((z & 15) << 4) | (x & 15)];
    }
    zoom.locate(x, Math.min(Math.max(y, MIN_Y), MIN_Y + 383), z);
    const lx = Math.min(Math.max(zoom.qx - bx, 0), 11), lz = Math.min(Math.max(zoom.qz - bz, 0), 11), ly = Math.min(Math.max(zoom.qy - QMIN, 0), 95);
    const arr = biomes[(lz >> 2) * 3 + (lx >> 2)];
    return arr ? arr[ly + ((lx & 3) + (lz & 3) * 4) * 96] : 0;
  };
  return (x, y, z) => {
    const q0 = Math.min(Math.max(((y - 2) >> 2) - QMIN, 0), 95), q1 = Math.min(q0 + 1, 95);
    if (uni[q0] >= 0 && uni[q0] === uni[q1]) return uni[q0];
    const lx = x - x0, lz = z - z0, ly = y - MIN_Y;
    if (lx < 0 || lx >= BW || lz < 0 || lz >= BW || ly < 0 || ly >= HEIGHT) return slow(x, y, z);
    const k = (ly * BW + lz) * BW + lx;
    let v = bcache[k];
    if (v < 0) v = bcache[k] = slow(x, y, z);
    return v;
  };
}

/** the options the meshes follow: smooth lighting, see-through leaves and the biome blend */
function meshOptions(o: { ao: boolean; cutoutLeaves: boolean; blend: number }) {
  mesher.ao = o.ao; mesher.cutoutLeaves = o.cutoutLeaves;
  if (meshTints) meshTints.blend = Math.min(7, Math.max(0, Math.trunc(o.blend)));
}
self.onmessage = async (e: MessageEvent) => {
  const m = e.data, t0 = performance.now(), ms = () => performance.now() - t0;
  try {
    if (m.type === 'init') {
      setShared(!!m.shared);
      // the face shading of the dimension (the Nether's sides are lit more evenly) is baked into the models
      setCardinalLighting(String(m.dimType?.cardinal_light ?? 'default'));
      const [worldgen, blocksJ, statesJ, assets, structsJ] = await Promise.all(['worldgen.json', 'blocks.json', 'states.json', 'assets.json', 'structures.json'].map((f) => fetch(m.base + f).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
      // (the atlas, models and block states as the resource packs in use left them, or the transparency of the sprites: the
      // layer of each face follows it)
      if (m.assets) Object.assign(assets, m.assets); else if (Array.isArray(m.alpha)) assets.atlas.alpha = m.alpha;
      // (the world generation of the world's data packs over the game's, their structures among it)
      if (m.worldgenOverlay) Object.assign(worldgen, m.worldgenOverlay);
      const sd = m.worldgenOverlay?.structData;
      if (structsJ && sd) for (const k of ['sets', 'structures', 'pools', 'processors']) if (sd[k]) structsJ[k] = { ...structsJ[k], ...sd[k] };
      const blocks = new Blocks(blocksJ), info = new StateInfo(statesJ), models = (meshModels = new StateModels(blocks, assets));
      const seed = BigInt(m.seed);
      // the noise loops run as WebAssembly where the browser has it (the same results, about three times as fast)
      const fast = m.wasm !== false && initWasm();
      // another dimension: its noise settings, biome source, dimension type and feature order over the shared data
      const dim = String(m.dim ?? 'minecraft:overworld'), dd = worldgen.dims?.[dim];
      let wg = dd ? { ...worldgen, settings: dd.settings ?? worldgen.settings, dimension: dd.dimension ?? worldgen.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? worldgen.featureOrder, dimId: dim } : worldgen;
      // the world type's overworld: other noise settings (Large Biomes, Amplified), one biome (Single Biome), superflat or
      // the debug world; a data pack's overworld takes the place of the world type's (WorldDimensions.bake), as its fixed
      // biome does. A dimension's own generator (a data pack's): the noise, superflat (FlatLevelSource) or the debug world
      const preset = String(m.worldGen?.preset ?? 'normal'), over = !dd, stem = over && !!worldgen.overworldStem;
      if (over && !stem && worldgen.settingsVariants?.[preset]) wg = { ...worldgen, settings: worldgen.settingsVariants[preset] };
      const own = dd ?? (stem ? worldgen : null);
      const kind = own ? String(own.generator ?? 'noise') : preset === 'flat' ? 'flat' : preset === 'debug_all_block_states' ? 'debug' : 'noise';
      const flat = kind === 'flat' ? (own ? own.flat : m.worldGen?.flat) ?? null : null;
      const single = (dd ? dd.fixedBiome : worldgen.fixedBiome) ?? (over && !stem && preset === 'single_biome_surface' ? String(m.worldGen?.biome ?? 'minecraft:plains') : null);
      gen = new TerrainGenerator(wg, blocks, seed, { flat, fixedBiome: single, debug: kind === 'debug', checkerboard: own?.checkerboard ?? null, endSource: !!own?.end });
      zoom = new BiomeZoom(obfuscateSeed(seed), true);
      const tints = (meshTints = new Tints(blocks, gen.biomeNames, worldgen.biomes, m.grass, m.foliage, m.dry));
      mesher = new Mesher(blocks, info, models, tints);
      info.setIceCulling(blocks.names, blocks.stateBlock, blocks.stateSet(gen.data.blockTags['minecraft:face_occluding_ice_blocks'] ?? []));
      meshInfo = info; meshBlocks = blocks;
      mesher.hasSkyLight = wg.dimension?.has_skylight !== false;
      if (m.meshOptions) meshOptions(m.meshOptions);
      deco = new Decorator(wg, blocks, info, gen, seed);
      // (the debug world places nothing but its blocks)
      if (gen.fixed >= 0) deco.useSingleBiome(gen.fixed, gen.debug ? Array.from({ length: 11 }, () => []) : flat ? flatFeatures(wg, gen, flat) : biomeSteps(wg, gen.biomeNames[gen.fixed]));
      // structures (data built by an older setup has none): their starts shape the terrain and their pieces are placed with the features
      // (WorldOptions.generateStructures: none at all when the world was made without them)
      let structInfo: { structures: string[]; pools: string[]; templates: Record<string, number[]> } | null = null;
      if (structsJ) {
        const dynamic = new Uint8Array(blocks.stateBlock.length);
        for (let s = 0; s < dynamic.length; s++) if (hasDynamicShape(blocks.names[blocks.stateBlock[s]])) dynamic[s] = 1;
        const sys = new StructureSystem(structsJ, wg.biomeTags, gen, blocks, info, seed, dynamic), placer = new StructurePlacer(deco, sys);
        cmdSys = sys; cmdPlacer = placer;
        // (the templates of the world and its packs)
        if (m.templateFiles) sys.setTemplateFiles(m.templateFiles);
        if (m.structures !== false && m.worldGen?.structures !== false && !gen.debug) {
          gen.beardifier = (cx, cz) => sys.beardifier(cx, cz);
          structSys = sys;
          deco.structures = placer;
          // (the pieces the world's chunks have settled so far)
          if (Array.isArray(m.settled)) for (const [k, v] of m.settled as [string, number[]][]) sys.settled.set(k, v);
        }
        // (what the commands may name: the structures, the template pools and the templates with their sizes)
        if (m.structInfo) structInfo = { structures: Object.keys(structsJ.structures), pools: Object.keys(structsJ.pools), templates: Object.fromEntries(Object.entries(structsJ.templates as Record<string, any>).map(([k, v]) => [k, v.size])) };
      }
      (self as any).postMessage({ type: 'ready', biomeNames: gen.biomeNames, wasm: fast, ms: ms(), structInfo });
    } else if (m.type === 'gen') {
      const r = gen.generate(m.cx, m.cz);
      (self as any).postMessage({ type: 'gen', ms: ms(), cx: m.cx, cz: m.cz, blocks: r.blocks, biomes: r.biomes, post: r.post, wsWG: r.wsWG, ofWG: r.ofWG }, transferable([r.blocks.buffer, r.post.buffer, r.wsWG.buffer, r.ofWG.buffer]));
    } else if (m.type === 'deco') {
      const r = deco!.decorate(m.cx, m.cz, m.chunks, m.biomes, m.wsWG, m.ofWG);
      (self as any).postMessage({ type: 'deco', ms: ms(), cx: m.cx, cz: m.cz, chunks: m.chunks, changed: r.changed, post: r.post, ticks: r.ticks, bes: r.bes, ents: r.ents, settled: r.settled.length ? r.settled : undefined }, transferable(m.chunks.map((c: Uint16Array) => c.buffer)));
    } else if (m.type === 'meshOptions') {
      meshOptions(m);
    } else if (m.type === 'blockTags') {
      // (in place: the generator and the decorator hold the same table)
      const t = gen.data.blockTags as Record<string, string[]>;
      for (const k of Object.keys(t)) if (!(k in m.tags)) delete t[k];
      Object.assign(t, m.tags);
      gen.retag(); deco?.retag();
      if (meshInfo && meshBlocks) meshInfo.setIceCulling(meshBlocks.names, meshBlocks.stateBlock, meshBlocks.stateSet(t['minecraft:face_occluding_ice_blocks'] ?? []));
    } else if (m.type === 'resources') {
      // the resource packs changed: the sprites' transparency (the layer of the faces) and the colour maps of the biomes
      if (meshModels && m.assets) { Object.assign(meshModels.assets, m.assets); meshModels.reset(); }
      if (m.grass && m.foliage && m.dry) meshTints?.recolor(m.grass, m.foliage, m.dry);
    } else if (m.type === 'mesh') {
      const r = mesher.mesh(m.chunks, m.cx, m.cz, biomeGetter(m.cx, m.cz, m.biomes, m.blockBiomes));
      (self as any).postMessage({ type: 'mesh', ms: ms(), cx: m.cx, cz: m.cz, rev: m.rev, solid: r.solid, solidCount: r.solidCount, trans: r.trans, transCount: r.transCount, light: r.sky, special: r.special }, [r.solid, r.trans, r.sky.buffer, r.special.buffer]);
    } else if (m.type === 'feature') {
      // a configured feature placed in the live world (a sapling growing): runs on copies of the 3x3 chunks and reports what it wrote
      const L = deco!.L, cx = m.x >> 4, cz = m.z >> 4;
      L.begin(cx, cz, m.chunks, m.biomes, m.wsWG, m.ofWG);
      for (let k = 0; k < m.clear.length; k += 4) L.set(m.clear[k], m.clear[k + 1], m.clear[k + 2], m.clear[k + 3]);
      L.rec = [];
      const random = new WorldgenRandom(Xoroshiro.fromSeed(BigInt(m.seed)));
      let ok = false;
      // (the block entities it makes: a bee nest's bees)
      const bes: { x: number; y: number; z: number; nbt: unknown }[] = [];
      deco!.bes = bes;
      // (bone meal on a grass block is its own procedure over the features it may place: GrassBlock.performBonemeal)
      try { ok = m.feature === '#grass_bonemeal' ? grassBonemeal(deco!, random, m.x, m.y, m.z) : deco!.placeConfigured(m.feature, random, m.x, m.y, m.z); } finally { deco!.bes = null; }
      const rec = L.rec; L.rec = null;
      const seen = new Set<number>(), writes: number[] = [];
      if (ok) for (let k = 0; k < rec.length; k += 3) {
        const ci = rec[k], i = rec[k + 1], key = ci * 98304 + i; if (seen.has(key)) continue; seen.add(key);
        const st = m.chunks[ci][i]; if (st === rec[k + 2]) continue;
        writes.push(((cx - 1 + (ci % 3)) << 4) + (i & 15), (i >> 8) + MIN_Y, ((cz - 1 + Math.floor(ci / 3)) << 4) + ((i >> 4) & 15), st);
      }
      (self as any).postMessage({ type: 'feature', id: m.id, ok, writes: Int32Array.from(writes), bes: ok ? bes : [] });
    } else if (m.type === 'placeInfo') {
      // the /place command first asks what a structure or a jigsaw would cover (both are worked out again for the placing)
      let box: number[] | null = null;
      try {
        if (cmdSys && m.kind === 'structure') { const st = cmdSys.generate(m.structure, m.cx, m.cz, true); if (st) box = [st.box.x0, st.box.y0, st.box.z0, st.box.x1, st.box.y1, st.box.z1]; }
        else if (cmdSys && m.kind === 'jigsaw') {
          const pieces = cmdSys.jigsawPieces(m.pool, m.target, m.depth, m.x, m.y, m.z);
          if (pieces) { const b = pieces[0].box.copy(); for (const p of pieces) b.encapsulateBox(p.box); box = [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1]; }
        }
      } catch (err: any) { (self as any).postMessage({ type: 'placeInfo', id: m.id, box: null, error: String(err?.stack ?? err) }); return; }
      (self as any).postMessage({ type: 'placeInfo', id: m.id, box });
    } else if (m.type === 'place') {
      // PlaceCommand: a template, a structure or a jigsaw placed in the live world, on copies of the chunks it covers (the ones
      // not loaded are left null), reporting what it wrote and how (see Level.recMode), and what was placed besides
      const L = deco!.L, out: GenOut = { bes: [], ents: [], placed: [] };
      let ok = false, error: string | null = null;
      L.beginLive(m.rect, m.chunks, m.biomes);
      L.rec = []; L.recMode = []; L.wmode = 0;
      try {
        // (the level's random for the pieces; a template's own seed, the time when it is 0: StructureBlockEntity.createRandom)
        const random = new LegacyRandom(BigInt(m.seed));
        if (m.kind === 'template') {
          // (a template of the world or of a pack comes with the message; the game's own the generator has)
          const t = m.templateData && cmdSys ? cmdSys.makeTemplate(m.templateData) : cmdSys?.template(m.template), seed = BigInt(String(m.tseed)) === 0n ? BigInt(Date.now()) : BigInt(String(m.tseed));
          const st = placeSettings({ rot: m.rot, mirror: m.mirror, knownShape: m.strict, ignoreEntities: !!m.ignoreEntities, live: true, procs: m.integrity < 1 ? [rotProc(m.integrity, null)] : [], random: m.integrity < 1 ? new LegacyRandom(seed) : null });
          L.wmode = m.strict ? 0 : 1;
          ok = !!t && placeInWorld(deco!, t, m.pos, m.pos, st, new LegacyRandom(seed), out);
        } else if (m.kind === 'structure') {
          const st = cmdSys?.generate(m.structure, m.cx, m.cz, true);
          if (st) {
            ok = true;
            const c0x = st.box.x0 >> 4, c0z = st.box.z0 >> 4, c1x = st.box.x1 >> 4, c1z = st.box.z1 >> 4;
            // ChunkPos.rangeClosed: along x, then the next row
            for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) cmdPlacer!.placeInChunkLive(st, new BB(cx << 4, L.minY, cz << 4, (cx << 4) + 15, L.topY, (cz << 4) + 15), random, out, cx, cz);
          }
        } else if (m.kind === 'jigsaw') {
          const pieces = cmdSys?.jigsawPieces(m.pool, m.target, m.depth, m.pos[0], m.pos[1], m.pos[2]);
          if (pieces) { ok = true; cmdPlacer!.placeJigsawLive(pieces, m.pos, random, out, !!m.keepJigsaws); }
        }
      } catch (err: any) { error = String(err?.stack ?? err); ok = false; }
      const rec = L.rec!, modes = L.recMode!; L.rec = null; L.recMode = null; L.wmode = 0;
      // each block written once: where it was first written (the order), its last kind of write and its final state
      const order: number[] = [], seen = new Map<number, number>();
      for (let k = 0, j = 0; k < rec.length; k += 3, j++) {
        const key = rec[k] * 98304 + rec[k + 1], at = seen.get(key);
        if (at === undefined) { seen.set(key, order.length); order.push(rec[k], rec[k + 1], rec[k + 2], modes[j]); } else order[at + 3] = modes[j];
      }
      const writes: number[] = [], w = m.rect.w;
      if (ok) for (let k = 0; k < order.length; k += 4) {
        const ci = order[k], i = order[k + 1], c = m.chunks[ci]; if (!c) continue;
        const s = L.chunks[ci][i]; if (s === order[k + 2]) continue;
        writes.push(((m.rect.cx0 + (ci % w)) << 4) + (i & 15), (i >> 8) + MIN_Y, ((m.rect.cz0 + Math.floor(ci / w)) << 4) + ((i >> 4) & 15), s, order[k + 3]);
      }
      (self as any).postMessage({ type: 'place', id: m.id, ok, error, writes: Int32Array.from(writes), bes: ok ? out.bes : [], ents: ok ? out.ents : [], placed: Int32Array.from(ok ? out.placed! : []), ticks: Int32Array.from(ok ? L.ticks : []) });
    } else if (m.type === 'settled') {
      // pieces another worker settled
      if (structSys) for (const [k, v] of m.entries as [string, number[]][]) structSys.settled.set(k, v);
    } else if (m.type === 'templateFile') {
      cmdSys?.setTemplateFile(m.id, m.bytes);
    } else if (m.type === 'templateFiles') {
      cmdSys?.setTemplateFiles(m.files);
    } else if (m.type === 'templateJson') {
      // one of the game's own templates as the generator has it (to be written as a world's file)
      (self as any).postMessage({ type: 'templateJson', id: m.id, json: (cmdSys?.data as any)?.templates?.[m.template] ?? null });
    } else if (m.type === 'spawn') {
      const p = gen.findSpawn();
      (self as any).postMessage({ type: 'spawn', id: m.id, x: p[0], z: p[1] });
    } else if (m.type === 'structs') {
      // the chunk's structure references (StructureManager.getAllStructuresAt): each start whose box reaches over the chunk,
      // with its box and the boxes of its pieces that do
      const x0 = m.cx << 4, z0 = m.cz << 4;
      const refs = (structSys?.referencing(m.cx, m.cz) ?? []).map((st) => (structSys!.applySettled(st), {
        id: st.id, box: [st.box.x0, st.box.y0, st.box.z0, st.box.x1, st.box.y1, st.box.z1],
        pieces: st.pieces.filter((p) => p.box.intersectsXZ(x0, z0, x0 + 15, z0 + 15)).map((p) => [p.box.x0, p.box.y0, p.box.z0, p.box.x1, p.box.y1, p.box.z1]),
        so: (structSys!.data as any).structures?.[st.id]?.spawn_overrides,
      }));
      (self as any).postMessage({ type: 'structs', id: m.id, refs });
    } else if (m.type === 'locateStructure') {
      // the /locate command: the nearest start of these structures
      const known = !!structSys && m.ids.some((id: string) => !!(structSys!.data as any).structures?.[id]);
      (self as any).postMessage({ type: 'locateStructure', id: m.id, unknown: !known, pos: known ? structSys!.locate(m.ids, m.x, m.y, m.z) : null });
    } else if (m.type === 'locateBiome') {
      // BiomeSource.findClosestBiome3d: out from the source in a spiral of steps (BlockPos.spiralAround), each column at
      // heights out from its own (Mth.outFromOrigin), the first biome wanted
      const possible = new Set(gen.possibleBiomeNames()), want = new Set<number>();
      for (const b of m.biomes as string[]) if (possible.has(b)) want.add(gen.biomeNames.indexOf(b));
      let found: [number, number, number, string] | null = null;
      if (want.size) {
        const ys: number[] = [], o = Math.min(Math.max(m.y, m.minY), m.maxY);
        for (let cur = o; ; ) {
          ys.push(cur);
          const d = Math.abs(o - cur), neg = cur <= o, canPos = o + d + m.vstep <= m.maxY;
          let next = o + d + m.vstep;
          if (!neg || !canPos) { const nn = o - d - (neg ? m.vstep : 0); if (nn >= m.minY) next = nn; }
          const nd = Math.abs(o - next);
          if (!(o - nd >= m.minY || o + nd <= m.maxY) || next === cur) break;
          cur = next;
        }
        const legs = 4 * Math.floor(m.radius / m.hstep), dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
        let cx = 0, cz = 1, leg = -1, legSize = 0, legIndex = 0;
        outer: for (;;) {
          const d = dirs[(leg + 4) % 4]; cx += d[0]; cz += d[1];
          if (legIndex >= legSize) { if (leg >= legs) break; leg++; legIndex = 0; legSize = (leg >> 1) + 1; }
          legIndex++;
          const x = m.x + cx * m.hstep, z = m.z + cz * m.hstep;
          for (const y of ys) { const b = gen.uncachedBiome(x >> 2, y >> 2, z >> 2); if (want.has(b)) { found = [x, y, z, gen.biomeNames[b]]; break outer; } }
        }
      }
      (self as any).postMessage({ type: 'locateBiome', id: m.id, pos: found });
    } else if (m.type === 'locate') {
      // the eye of ender's search for the nearest stronghold
      (self as any).postMessage({ type: 'locate', id: m.id, pos: structSys?.locateRings(m.ids, m.x, m.y, m.z) ?? null });
    } else if (m.type === 'gatewayExit') {
      // TheEndGatewayBlockEntity.findExitPortalXZPosTentative (on the terrain alone): 1024 blocks out from the middle along the
      // gateway's direction, back towards the middle while the chunk there has land, then out again while it has none
      const l = Math.hypot(m.x, m.z), dx = l < 1.0e-5 ? 0 : m.x / l, dz = l < 1.0e-5 ? 0 : m.z / l, seen = new Map<string, boolean>();
      const empty = (x: number, z: number) => {
        const cx = Math.floor(x / 16), cz = Math.floor(z / 16), k = cx + ',' + cz; let e = seen.get(k);
        if (e === undefined) { const b = gen.generate(cx, cz).blocks; e = true; for (let i = 0; i < b.length; i++) if (b[i] !== 0) { e = false; break; } seen.set(k, e); }
        return e;
      };
      let ox = dx * 1024, oz = dz * 1024;
      for (let n = 16; !empty(ox, oz) && n-- > 0; ) { ox -= dx * 16; oz -= dz * 16; }
      for (let n = 16; empty(ox, oz) && n-- > 0; ) { ox += dx * 16; oz += dz * 16; }
      (self as any).postMessage({ type: 'gatewayExit', id: m.id, x: ox, z: oz });
    } else if (m.type === 'surface') {
      // a chunk that is not loaded, for a look at its ground (World.peekChunk): the terrain of it and of those around it, then
      // its own features
      const chunks: Uint16Array[] = [], biomes: any[] = [], ws: any[] = [], of: any[] = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const r = gen.generate(m.cx + dx, m.cz + dz); chunks.push(r.blocks); biomes.push(r.biomes); ws.push(r.wsWG); of.push(r.ofWG); }
      if (deco) deco.decorate(m.cx, m.cz, chunks, biomes, ws, of);
      const b = chunks[4];
      (self as any).postMessage({ type: 'surface', id: m.id, blocks: b }, transferable([b.buffer]));
    } else if (m.type === 'mapBiomes') {
      // MapItem.renderBiomePreviewMap: the biome at sea level under each pixel of a map
      const out: number[] = new Array(16384);
      for (let row = 0; row < 128; row++) for (let col = 0; col < 128; col++) out[row * 128 + col] = gen.biomeAtBlock(m.x0 + col * m.step, m.y, m.z0 + row * m.step);
      (self as any).postMessage({ type: 'mapBiomes', id: m.id, biomes: out });
    } else if (m.type === 'biome') {
      // spawn search helper: uncached biome at quart position
      (self as any).postMessage({ type: 'biome', id: m.id, biome: gen.uncachedBiome(m.qx, m.qy, m.qz) });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: 'error', job: m.type, cx: m.cx, cz: m.cz, message: String(err && err.stack ? err.stack : err) });
  }
};
