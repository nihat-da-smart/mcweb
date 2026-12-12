// Feature decoration (ChunkGenerator.applyBiomeDecoration). Operates on a 3x3 chunk region around the chunk being decorated.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';
import type { TerrainGenerator } from './chunkgen';
import { nsId } from './state';
import { WorldgenRandom, Xoroshiro } from './random';
import { Core } from './feat/core';
import { MIN_Y } from './feat/level';
import './feat/basic';
import './feat/tree';
import './feat/caves';
import './feat/sculk';
import './feat/misc';
import './feat/template';
import './feat/nether';
import './feat/end';
import type { StructurePlacer, GenOut } from './struct/place';

export interface DecoResult { changed: number; post: Int32Array; ticks: Int32Array; /** block entity data and entities of structures */ bes: any[]; ents: any[]; /** the scattered pieces this chunk settled (GenOut.settled) */ settled: [string, number[]][] }
export class Decorator extends Core {
  private order: string[][]; private indexOf: Map<string, number>[]; private stepsOfBiome: Int32Array[][];
  /** restrict decoration to these placed features (testing) */
  only: Set<string> | null = null;
  /** the structure pieces placed before the features of each step (none in tests of features alone) */
  structures: StructurePlacer | null = null;
  /** run every placed feature this many times (testing against oracles that list a chunk twice) */
  repeat = 1;
  constructor(data: any, blocks: Blocks, info: StateInfo, gen: TerrainGenerator, seed: bigint) {
    super(data, blocks, info, gen, seed);
    this.order = (data.featureOrder ?? []).map((l: string[]) => l.map(nsId));
    this.indexOf = this.order.map((l) => new Map(l.map((n, i) => [n, i] as [string, number])));
    this.stepsOfBiome = gen.biomeNames.map((n) => {
      const steps: any[] = data.biomes[n]?.features ?? [];
      return this.order.map((_l, step) => Int32Array.from(([steps[step] ?? []].flat() as string[]).map((k) => this.indexOf[step].get(nsId(k)) ?? -1).filter((i) => i >= 0)));
    });
  }
  /**
   * FeatureSorter over the one biome of a FixedBiomeSource (or a superflat world's adjusted biome settings): its features
   * in its own order, step by step
   */
  useSingleBiome(biome: number, steps: string[][]) {
    this.order = steps.map((l) => l.map(nsId));
    this.indexOf = this.order.map((l) => new Map(l.map((n, i) => [n, i] as [string, number])));
    this.stepsOfBiome = this.gen.biomeNames.map((_n, b) => this.order.map((l) => (b === biome ? Int32Array.from(l.map((_x, i) => i)) : new Int32Array(0))));
  }
  /** chunks/biomes/heightmaps: 9 entries, index (dz+1)*3+(dx+1). Returns a bitmask of modified chunks. */
  decorate(cx: number, cz: number, chunks: Uint16Array[], biomes: Uint8Array[], wsWG: Int16Array[], ofWG: Int16Array[]): DecoResult {
    const L = this.L; L.begin(cx, cz, chunks, biomes, wsWG, ofWG);
    const random = new WorldgenRandom(Xoroshiro.fromSeed(0n)), ox = cx << 4, oz = cz << 4;
    const decorationSeed = random.setDecorationSeed(this.seed, ox, oz);
    const possible = new Set<number>();
    for (const b of biomes) for (let i = 0; i < b.length; i++) possible.add(b[i]);
    const steps = Math.max(11, this.order.length), out: GenOut = { bes: [], ents: [], settled: [] };
    this.bes = out.bes; this.ents = out.ents;
    for (let step = 0; step < steps; step++) {
      // the structures of the step come first, each with its own seed
      if (this.structures) { this.topName = null; L.writer = 'structure'; this.structures.placeStep(step, decorationSeed, random, cx, cz, out); }
      if (step >= this.order.length) continue;
      const set = new Set<number>();
      for (const biome of possible) { const l = this.stepsOfBiome[biome][step]; for (let i = 0; i < l.length; i++) set.add(l[i]); }
      const indices = [...set].sort((a, b) => a - b);
      for (const index of indices) {
        const name = this.order[step][index];
        if (this.only && !this.only.has(name)) continue;
        random.setFeatureSeed(decorationSeed, index, step);
        this.topName = name; L.writer = name;
        for (let k = 0; k < this.repeat; k++) this.place(this.placed(name), random, ox, L.minY, oz);
      }
    }
    this.topName = null; this.bes = null; this.ents = null;
    return { changed: L.changed, post: Int32Array.from(L.post), ticks: Int32Array.from(L.ticks), bes: out.bes, ents: out.ents, settled: out.settled! };
  }
}
