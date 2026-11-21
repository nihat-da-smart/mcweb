// Stateless job worker: terrain generation, feature decoration, meshing.
import { Blocks } from '../shared/blocks';
import { StateInfo } from '../shared/stateinfo';
import { StateModels } from '../shared/models';
import { Tints, BiomeGetter } from '../shared/tint';
import { Mesher } from '../shared/mesher';
import { TerrainGenerator, MIN_Y } from '../gen/chunkgen';
import { BiomeZoom } from '../gen/climate';
import { obfuscateSeed } from '../gen/num';
import { Decorator } from '../gen/decorate';

let gen: TerrainGenerator, mesher: Mesher, zoom: BiomeZoom, deco: Decorator | null = null;
const QMIN = MIN_Y >> 2;

function biomeGetter(cx: number, cz: number, biomes: (Uint8Array | null)[]): BiomeGetter {
  const uni = new Int16Array(96);
  for (let qy = 0; qy < 96; qy++) {
    let b = -2;
    outer: for (const arr of biomes) { if (!arr) continue; for (let c = 0; c < 16; c++) { const v = arr[qy + c * 96]; if (b === -2) b = v; else if (b !== v) { b = -1; break outer; } } }
    uni[qy] = b;
  }
  const bx = (cx - 1) * 4, bz = (cz - 1) * 4;
  return (x, y, z) => {
    const q0 = Math.min(Math.max(((y - 2) >> 2) - QMIN, 0), 95), q1 = Math.min(q0 + 1, 95);
    if (uni[q0] >= 0 && uni[q0] === uni[q1]) return uni[q0];
    zoom.locate(x, y, z);
    const lx = Math.min(Math.max(zoom.qx - bx, 0), 11), lz = Math.min(Math.max(zoom.qz - bz, 0), 11), ly = Math.min(Math.max(zoom.qy - QMIN, 0), 95);
    const arr = biomes[(lz >> 2) * 3 + (lx >> 2)];
    return arr ? arr[ly + ((lx & 3) + (lz & 3) * 4) * 96] : 0;
  };
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const [worldgen, blocksJ, statesJ, assets] = await Promise.all(['worldgen.json', 'blocks.json', 'states.json', 'assets.json'].map((f) => fetch(m.base + f).then((r) => r.json())));
      const blocks = new Blocks(blocksJ), info = new StateInfo(statesJ), models = new StateModels(blocks, assets);
      const seed = BigInt(m.seed);
      gen = new TerrainGenerator(worldgen, blocks, seed);
      zoom = new BiomeZoom(obfuscateSeed(seed));
      const tints = new Tints(blocks, gen.biomeNames, worldgen.biomes, m.grass, m.foliage, m.dry);
      mesher = new Mesher(blocks, info, models, tints);
      deco = new Decorator(worldgen, blocks, info, gen, seed);
      (self as any).postMessage({ type: 'ready', biomeNames: gen.biomeNames });
    } else if (m.type === 'gen') {
      const r = gen.generate(m.cx, m.cz);
      (self as any).postMessage({ type: 'gen', cx: m.cx, cz: m.cz, blocks: r.blocks, biomes: r.biomes, post: r.post, wsWG: r.wsWG, ofWG: r.ofWG }, [r.blocks.buffer, r.post.buffer, r.wsWG.buffer, r.ofWG.buffer]);
    } else if (m.type === 'deco') {
      const r = deco!.decorate(m.cx, m.cz, m.chunks, m.biomes, m.wsWG, m.ofWG);
      (self as any).postMessage({ type: 'deco', cx: m.cx, cz: m.cz, chunks: m.chunks, changed: r.changed, post: r.post, ticks: r.ticks }, m.chunks.map((c: Uint16Array) => c.buffer));
    } else if (m.type === 'mesh') {
      const r = mesher.mesh(m.chunks, m.cx, m.cz, biomeGetter(m.cx, m.cz, m.biomes));
      (self as any).postMessage({ type: 'mesh', cx: m.cx, cz: m.cz, rev: m.rev, solid: r.solid, solidCount: r.solidCount, trans: r.trans, transCount: r.transCount, light: r.sky, special: r.special }, [r.solid, r.trans, r.sky.buffer, r.special.buffer]);
    } else if (m.type === 'spawn') {
      const p = gen.findSpawn();
      (self as any).postMessage({ type: 'spawn', id: m.id, x: p[0], z: p[1] });
    } else if (m.type === 'biome') {
      // spawn search helper: uncached biome at quart position
      (self as any).postMessage({ type: 'biome', id: m.id, biome: gen.uncachedBiome(m.qx, m.qy, m.qz) });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: 'error', job: m.type, cx: m.cx, cz: m.cz, message: String(err && err.stack ? err.stack : err) });
  }
};
