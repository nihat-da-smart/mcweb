// GrassBlock.performBonemeal, run on a worker against copies of the chunks around the grass block: short grass and the
// biome's bone meal flowers spread over the grass blocks around it (the features it places are the world generation's).
import type { Core } from './core';
import type { RandomSource } from '../random';
import { nextIntBetweenInclusive } from '../random';
import { nsId } from '../state';
import { F } from '../../shared/stateinfo';

/** FeatureTags.CAN_SPAWN_FROM_BONE_MEAL as the game has it (for data without the feature tags) */
const BONE_MEAL_FLOWERS = ['minecraft:flower_default', 'minecraft:flower_flower_forest', 'minecraft:flower_swamp', 'minecraft:flower_plain', 'minecraft:flower_meadow', 'minecraft:flower_cherry', 'minecraft:wildflower', 'minecraft:flower_pale_garden'];
const cache = new WeakMap<Core, Map<number, string[]>>();

/**
 * BiomeGenerationSettings.getBoneMealFeatures: of the features the biome's placed features name (PlacedFeature.getFeatures:
 * each one's feature and the features inside it), those in the tag, in order and as often as they come
 */
function boneMealFeatures(D: Core, biome: number): string[] {
  let byBiome = cache.get(D); if (!byBiome) cache.set(D, (byBiome = new Map()));
  let list = byBiome.get(biome); if (list) return list;
  const tag = new Set(((D.data.featureTags?.['minecraft:can_spawn_from_bone_meal'] as string[] | undefined) ?? BONE_MEAL_FLOWERS).map(nsId));
  const out: string[] = [], seen = new Set<string>();
  const inside = (def: any) => {
    if (Array.isArray(def)) { for (const v of def) inside(v); return; }
    if (!def || typeof def !== 'object') return;
    for (const [k, v] of Object.entries(def)) { if (k === 'feature') feature(v); else inside(v); }
  };
  const feature = (ref: any) => {
    if (typeof ref === 'string') {
      const id = nsId(ref); if (tag.has(id)) out.push(id);
      // (a named feature's own insides once: they hold no flower features that are not named)
      if (!seen.has(id)) { seen.add(id); inside(D.data.features[id]); }
    } else inside(ref);
  };
  for (const step of D.data.biomes[D.gen.biomeNames[biome]]?.features ?? []) for (const k of [step].flat() as any[]) {
    const placed = typeof k === 'string' ? D.data.placed[nsId(k)] : k;
    if (placed) feature(placed.feature);
  }
  byBiome.set(biome, (list = out));
  return list;
}

/** GrassBlock.performBonemeal on the grass block at x, y, z */
export function grassBonemeal(D: Core, r: RandomSource, x: number, y: number, z: number): boolean {
  const L = D.L, b = D.blocks, sb = b.stateBlock, info = D.info;
  const grassBlock = b.block('grass_block'), shortGrass = b.block('short_grass'), tallGrass = b.id('tall_grass');
  // stopBonemealSpread: off the grass blocks, or into a block with a full collision shape
  const stop = (tx: number, ty: number, tz: number) => sb[L.get(tx, ty - 1, tz)] !== grassBlock || (info.flags[L.get(tx, ty, tz)] & F.FULL_COLLISION) !== 0;
  for (let attempt = 0; attempt < 128; attempt++) {
    let tx = x, ty = y + 1, tz = z, stopped = false;
    const steps = Math.trunc(attempt / 16);
    for (let i = 0; i < steps; i++) {
      const dx = nextIntBetweenInclusive(r, -1, 1), dy = Math.trunc((nextIntBetweenInclusive(r, -1, 1) * r.nextIntB(3)) / 2), dz = nextIntBetweenInclusive(r, -1, 1);
      tx += dx; ty += dy; tz += dz;
      if (stop(tx, ty, tz)) { stopped = true; break; }
    }
    if (stopped) continue;
    // placeBonemealEffect: short grass there may grow tall; into air goes short grass (VegetationPlacements.GRASS_BONEMEAL), or
    // one time in eight one of the biome's bone meal flowers
    const st = L.get(tx, ty, tz);
    if (sb[st] === shortGrass && r.nextFloat() < 0.1) {
      // (TallGrassBlock.isValidBonemealTarget and performBonemeal)
      if (D.rules.canSurvive(tallGrass, tx, ty, tz, L) && L.isAir(L.get(tx, ty + 1, tz)) && !L.outsideBuildHeight(ty + 1)) D.placeDoublePlant(tallGrass, tx, ty, tz);
    }
    if (L.isAir(st) && !L.outsideBuildHeight(ty)) {
      if (r.nextFloat() < 0.125) {
        const list = boneMealFeatures(D, L.biome(tx, ty, tz)); if (!list.length) continue;
        D.placeConfigured(list[r.nextIntB(list.length)], r, tx, ty, tz);
      } else if (D.data.placed['minecraft:grass_bonemeal']) D.place(D.placed('minecraft:grass_bonemeal'), r, tx, ty, tz);
    }
  }
  return true;
}
