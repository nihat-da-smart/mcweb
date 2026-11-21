import { Xoroshiro, XoroPositional } from './random';
import { NoiseStack, NormalNoiseDef } from './noise';
import { DensityCompiler, CompileEnv, DF, Sampler } from './density';

export interface WorldgenBundle {
  density: Record<string, any>; noise: Record<string, any>; settings: any;
  materialRules: Record<string, any>; materialConditions: Record<string, any>; carvers: Record<string, any>;
  biomes: Record<string, any>; biomeTags: Record<string, string[]>; blockTags: Record<string, string[]>;
  biomeParams: { biome: string; parameters: Record<string, number | number[]> }[] | null;
}
export const nsId = (s: string) => (s.includes(':') ? s : 'minecraft:' + s);

export class RandomState implements CompileEnv {
  random: XoroPositional; compiler: DensityCompiler;
  private noises = new Map<string, NoiseStack>(); private defs = new Map<string, NormalNoiseDef>(); private factories = new Map<string, XoroPositional>();
  constructor(public data: WorldgenBundle, public seed: bigint) {
    this.random = Xoroshiro.fromSeed(seed).forkPositional();
    this.compiler = new DensityCompiler(data, this);
  }
  noiseDef(name: string): NormalNoiseDef {
    name = nsId(name); let d = this.defs.get(name);
    if (!d) { const p = this.data.noise[name]; if (!p) throw new Error('missing noise ' + name); d = new NormalNoiseDef(p); this.defs.set(name, d); }
    return d;
  }
  noise(name: string): NoiseStack {
    name = nsId(name); let n = this.noises.get(name);
    if (!n) { n = this.noiseDef(name).create(this.random.fromHashOf(name)); this.noises.set(name, n); }
    return n;
  }
  randomFor(seedName: string) { return this.random.fromHashOf(nsId(seedName)); }
  factory(name: string): XoroPositional {
    name = nsId(name); let fct = this.factories.get(name);
    if (!fct) { fct = this.random.fromHashOf(name).forkPositional(); this.factories.set(name, fct); }
    return fct;
  }
  fn(def: any): DF { return this.compiler.decode(def); }
  sampler(def: any): Sampler { return this.compiler.getSampler(this.compiler.decode(def)); }
}
