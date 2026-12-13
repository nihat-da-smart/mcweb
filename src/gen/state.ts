import { Xoroshiro, XoroPositional, LegacyPositional, LegacyRandom, RandomSource } from './random';
import { NoiseStack, NormalNoiseDef } from './noise';
import { DensityCompiler, CompileEnv, DF, Sampler } from './density';

export interface WorldgenBundle {
  density: Record<string, any>; noise: Record<string, any>; settings: any;
  materialRules: Record<string, any>; materialConditions: Record<string, any>; carvers: Record<string, any>;
  biomes: Record<string, any>; biomeTags: Record<string, string[]>; blockTags: Record<string, string[]>;
  biomeParams: { biome: string; parameters: Record<string, number | number[]> }[] | null;
  /** the dimension type (min_y, height, has_skylight, ...) */
  dimension?: any;
  /** the dimension's id (the End has a biome source of its own) */
  dimId?: string;
}
export const nsId = (s: string) => (s.includes(':') ? s : 'minecraft:' + s);

/** a positional random factory of either algorithm, reseedable without allocating */
export type PosFactory = XoroPositional | LegacyPositional;

export class RandomState implements CompileEnv {
  random: PosFactory; compiler: DensityCompiler;
  /** NoiseGeneratorSettings.useLegacyRandomSource (the Nether and the End) */
  legacy: boolean;
  private noises = new Map<string, NoiseStack>(); private defs = new Map<string, NormalNoiseDef>(); private factories = new Map<string, PosFactory>();
  constructor(public data: WorldgenBundle, public seed: bigint) {
    this.legacy = !!data.settings?.legacy_random_source;
    this.random = this.legacy ? new LegacyRandom(seed).forkPositional() : Xoroshiro.fromSeed(seed).forkPositional();
    this.compiler = new DensityCompiler(data, this);
  }
  noiseDef(name: string): NormalNoiseDef {
    name = nsId(name); let d = this.defs.get(name);
    if (!d) { const p = this.data.noise[name]; if (!p) throw new Error('missing noise ' + name); d = new NormalNoiseDef(p); this.defs.set(name, d); }
    return d;
  }
  noise(name: string): NoiseStack {
    name = nsId(name); let n = this.noises.get(name);
    if (!n) {
      // the biome noises of the Nether keep their old initialization (RandomState: createForLegacyNetherBiome)
      if (name === 'minecraft:nether/temperature' || name === 'minecraft:nether/vegetation') n = this.noiseDef(name).createForLegacyNetherBiome(new LegacyRandom(this.seed + (name === 'minecraft:nether/vegetation' ? 1n : 0n)));
      else n = this.noiseDef(name).create(this.random.fromHashOf(name));
      this.noises.set(name, n);
    }
    return n;
  }
  /** CompileContext.createRandom: with the legacy algorithm the blended terrain noise is seeded from the world seed itself */
  randomFor(seedName: string): RandomSource { seedName = nsId(seedName); return this.legacy && seedName === 'minecraft:terrain' ? new LegacyRandom(this.seed) : this.random.fromHashOf(seedName); }
  /** CompileContext.createEndIslandRandom */
  endIslandRandom(): LegacyRandom { return new LegacyRandom(this.seed); }
  /** RandomState.verticalAnchors: the noise settings' bottom and height and the sea level (VerticalAnchor.Context) */
  verticalAnchors(): { minY: number; height: number; seaLevel: number } {
    const s = this.data.settings ?? {};
    return { minY: s.noise?.min_y ?? -64, height: s.noise?.height ?? 384, seaLevel: s.sea_level ?? 63 };
  }
  factory(name: string): PosFactory {
    name = nsId(name); let fct = this.factories.get(name);
    if (!fct) { fct = this.random.fromHashOf(name).forkPositional(); this.factories.set(name, fct); }
    return fct;
  }
  fn(def: any): DF { return this.compiler.decode(def); }
  sampler(def: any): Sampler { return this.compiler.getSampler(this.compiler.decode(def)); }
}
