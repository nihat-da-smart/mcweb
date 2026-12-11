// The decoration steps of the world types with one biome (single biome, superflat), as the worker and the tests set them up.
import type { TerrainGenerator } from './chunkgen';

/** the placed features of a biome's decoration steps */
export function biomeSteps(wg: any, name: string): string[][] {
  const steps: any[] = wg.biomes[name]?.features ?? [];
  return Array.from({ length: 11 }, (_v, i) => ([steps[i] ?? []].flat() as string[]).filter((k) => !k.startsWith('#')));
}
/**
 * FlatLevelGeneratorSettings.adjustGenerationSettings: the lava lakes (with lakes on), the biome's own features but for
 * the structure steps (with features on; in a void world only for the void's biome), and a FILL_LAYER feature for every
 * layer MOTION_BLOCKING does not count, at the top layer modification step
 */
export function flatFeatures(wg: any, g: TerrainGenerator, flat: { layers: { block: string; height: number }[]; biome: string; features?: boolean; lakes?: boolean }): string[][] {
  const steps: string[][] = Array.from({ length: 11 }, () => []), own = biomeSteps(wg, g.biomeNames[g.fixed]);
  const LAKES = 1, UNDERGROUND_STRUCTURES = 3, SURFACE_STRUCTURES = 4, TOP_LAYER = 10;
  if (flat.lakes) steps[LAKES].push('minecraft:lake_lava_underground', 'minecraft:lake_lava_surface');
  const voidGen = flat.layers.every((l) => l.block.replace('minecraft:', '') === 'air');
  if ((!voidGen || g.biomeNames[g.fixed] === 'minecraft:the_void') && flat.features) {
    own.forEach((l, i) => { if (i !== UNDERGROUND_STRUCTURES && i !== SURFACE_STRUCTURES && (!flat.lakes || i !== LAKES)) steps[i].push(...l); });
  }
  let y = 0;
  for (const l of flat.layers) for (let k = 0; k < l.height; k++, y++) {
    const st = g.blocks.parse(l.block);
    if (g.motionOpaque(st)) continue;
    const id = 'mcweb:fill_layer/' + y;
    wg.placed[id] = { feature: { type: 'minecraft:fill_layer', config: { height: y, state: l.block } }, placement: [] };
    steps[TOP_LAYER].push(id);
  }
  return steps;
}
