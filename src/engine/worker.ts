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
import { StructurePlacer } from '../gen/struct/place';
import { biomeSteps, flatFeatures } from '../gen/presets';
/** Block.hasDynamicShape */
const DYNAMIC = new Set(['moving_piston', 'bamboo', 'scaffolding', 'powder_snow', 'pointed_dripstone', 'sulfur_spike']);

let gen: TerrainGenerator, mesher: Mesher, zoom: BiomeZoom, deco: Decorator | null = null, structSys: StructureSystem | null = null;
const QMIN = MIN_Y >> 2;

// biomes at block positions around the chunk being meshed (two blocks beyond it on each side), -1: not looked up yet
const BW = 20, bcache = new Int16Array(BW * BW * HEIGHT);
function biomeGetter(cx: number, cz: number, biomes: (Uint8Array | null)[]): BiomeGetter {
  const uni = new Int16Array(96);
  let mixed = false;
  for (let qy = 0; qy < 96; qy++) {
    let b = -2;
    outer: for (const arr of biomes) { if (!arr) continue; for (let c = 0; c < 16; c++) { const v = arr[qy + c * 96]; if (b === -2) b = v; else if (b !== v) { b = -1; break outer; } } }
    uni[qy] = b; if (b < 0) mixed = true;
  }
  // a tint is the average over the 25 columns around a block (BiomeColors), so every position is asked for again and again
  // by its neighbours: each is worked out once per job
  if (mixed) bcache.fill(-1);
  const bx = (cx - 1) * 4, bz = (cz - 1) * 4, x0 = cx * 16 - 2, z0 = cz * 16 - 2;
  const slow = (x: number, y: number, z: number): number => {
    zoom.locate(x, y, z);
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

self.onmessage = async (e: MessageEvent) => {
  const m = e.data, t0 = performance.now(), ms = () => performance.now() - t0;
  try {
    if (m.type === 'init') {
      setShared(!!m.shared);
      // the face shading of the dimension (the Nether's sides are lit more evenly) is baked into the models
      setCardinalLighting(String(m.dimType?.cardinal_light ?? 'default'));
      const [worldgen, blocksJ, statesJ, assets, structsJ] = await Promise.all(['worldgen.json', 'blocks.json', 'states.json', 'assets.json', 'structures.json'].map((f) => fetch(m.base + f).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
      const blocks = new Blocks(blocksJ), info = new StateInfo(statesJ), models = new StateModels(blocks, assets);
      const seed = BigInt(m.seed);
      // the noise loops run as WebAssembly where the browser has it (the same results, about three times as fast)
      const fast = m.wasm !== false && initWasm();
      // another dimension: its noise settings, biome source, dimension type and feature order over the shared data
      const dim = String(m.dim ?? 'minecraft:overworld'), dd = worldgen.dims?.[dim];
      let wg = dd ? { ...worldgen, settings: dd.settings, dimension: dd.dimension, biomeParams: dd.biomeParams, featureOrder: dd.featureOrder ?? worldgen.featureOrder, dimId: dim } : worldgen;
      // the world type's overworld: other noise settings (Large Biomes, Amplified), one biome (Single Biome), or superflat
      const preset = String(m.worldGen?.preset ?? 'normal'), over = !dd;
      if (over && worldgen.settingsVariants?.[preset]) wg = { ...worldgen, settings: worldgen.settingsVariants[preset] };
      const flat = over && preset === 'flat' ? (m.worldGen?.flat ?? null) : null, single = over && preset === 'single_biome_surface' ? String(m.worldGen?.biome ?? 'minecraft:plains') : null;
      gen = new TerrainGenerator(wg, blocks, seed, { flat, fixedBiome: single });
      zoom = new BiomeZoom(obfuscateSeed(seed));
      const tints = new Tints(blocks, gen.biomeNames, worldgen.biomes, m.grass, m.foliage, m.dry);
      mesher = new Mesher(blocks, info, models, tints);
      mesher.hasSkyLight = wg.dimension?.has_skylight !== false;
      deco = new Decorator(wg, blocks, info, gen, seed);
      if (gen.fixed >= 0) deco.useSingleBiome(gen.fixed, flat ? flatFeatures(wg, gen, flat) : biomeSteps(wg, gen.biomeNames[gen.fixed]));
      // structures (data built by an older setup has none): their starts shape the terrain and their pieces are placed with the features
      // (WorldOptions.generateStructures: none at all when the world was made without them)
      if (structsJ && m.structures !== false && m.worldGen?.structures !== false) {
        const dynamic = new Uint8Array(blocks.stateBlock.length);
        for (let s = 0; s < dynamic.length; s++) { const n = blocks.names[blocks.stateBlock[s]]; if (n.endsWith('shulker_box') || DYNAMIC.has(n)) dynamic[s] = 1; }
        const sys = new StructureSystem(structsJ, wg.biomeTags, gen, blocks, info, seed, dynamic);
        gen.beardifier = (cx, cz) => sys.beardifier(cx, cz);
        structSys = sys;
        deco.structures = new StructurePlacer(deco, sys);
      }
      (self as any).postMessage({ type: 'ready', biomeNames: gen.biomeNames, wasm: fast, ms: ms() });
    } else if (m.type === 'gen') {
      const r = gen.generate(m.cx, m.cz);
      (self as any).postMessage({ type: 'gen', ms: ms(), cx: m.cx, cz: m.cz, blocks: r.blocks, biomes: r.biomes, post: r.post, wsWG: r.wsWG, ofWG: r.ofWG }, transferable([r.blocks.buffer, r.post.buffer, r.wsWG.buffer, r.ofWG.buffer]));
    } else if (m.type === 'deco') {
      const r = deco!.decorate(m.cx, m.cz, m.chunks, m.biomes, m.wsWG, m.ofWG);
      (self as any).postMessage({ type: 'deco', ms: ms(), cx: m.cx, cz: m.cz, chunks: m.chunks, changed: r.changed, post: r.post, ticks: r.ticks, bes: r.bes, ents: r.ents }, transferable(m.chunks.map((c: Uint16Array) => c.buffer)));
    } else if (m.type === 'mesh') {
      const r = mesher.mesh(m.chunks, m.cx, m.cz, biomeGetter(m.cx, m.cz, m.biomes));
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
      try { ok = deco!.placeConfigured(m.feature, random, m.x, m.y, m.z); } finally { deco!.bes = null; }
      const rec = L.rec; L.rec = null;
      const seen = new Set<number>(), writes: number[] = [];
      if (ok) for (let k = 0; k < rec.length; k += 3) {
        const ci = rec[k], i = rec[k + 1], key = ci * 98304 + i; if (seen.has(key)) continue; seen.add(key);
        const st = m.chunks[ci][i]; if (st === rec[k + 2]) continue;
        writes.push(((cx - 1 + (ci % 3)) << 4) + (i & 15), (i >> 8) + MIN_Y, ((cz - 1 + Math.floor(ci / 3)) << 4) + ((i >> 4) & 15), st);
      }
      (self as any).postMessage({ type: 'feature', id: m.id, ok, writes: Int32Array.from(writes), bes: ok ? bes : [] });
    } else if (m.type === 'spawn') {
      const p = gen.findSpawn();
      (self as any).postMessage({ type: 'spawn', id: m.id, x: p[0], z: p[1] });
    } else if (m.type === 'structs') {
      // the chunk's structure references (StructureManager.getAllStructuresAt): each start whose box reaches over the chunk,
      // with its box and the boxes of its pieces that do
      const x0 = m.cx << 4, z0 = m.cz << 4;
      const refs = (structSys?.referencing(m.cx, m.cz) ?? []).map((st) => ({
        id: st.id, box: [st.box.x0, st.box.y0, st.box.z0, st.box.x1, st.box.y1, st.box.z1],
        pieces: st.pieces.filter((p) => p.box.intersectsXZ(x0, z0, x0 + 15, z0 + 15)).map((p) => [p.box.x0, p.box.y0, p.box.z0, p.box.x1, p.box.y1, p.box.z1]),
        so: (structSys!.data as any).structures?.[st.id]?.spawn_overrides,
      }));
      (self as any).postMessage({ type: 'structs', id: m.id, refs });
    } else if (m.type === 'locateStructure') {
      // the /locate command: the nearest start of these structures
      const known = !!structSys && m.ids.some((id: string) => !!(structSys!.data as any).structures?.[id]);
      (self as any).postMessage({ type: 'locateStructure', id: m.id, unknown: !known, pos: known ? structSys!.locate(m.ids, m.x, m.y, m.z) : null });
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
