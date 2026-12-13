// Block tint colors (BlockColors / BiomeColors port).
import type { Blocks } from './blocks';
import { SimplexNoise } from '../gen/biomeinfo';
import { LegacyRandom, WorldgenRandom } from '../gen/random';

const BIOME_INFO = new SimplexNoise(new WorldgenRandom(new LegacyRandom(2345n)), true);
const hex = (v: any): number | null => (v === undefined || v === null ? null : typeof v === 'string' ? parseInt(v.replace('#', ''), 16) : v & 0xffffff);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
function mapColor(map: Uint8ClampedArray, temp: number, rain: number, def: number): number {
  rain *= temp;
  const x = Math.trunc((1.0 - temp) * 255.0), y = Math.trunc((1.0 - rain) * 255.0), i = (y << 8) | x;
  if (i >= 65536) return def;
  return (map[i * 4] << 16) | (map[i * 4 + 1] << 8) | map[i * 4 + 2];
}
export const TINT = { NONE: 0, GRASS: 1, FOLIAGE: 2, DRY: 3, WATER: 4, CONST: 5, TALL_GRASS: 6, REDSTONE: 7, STEM: 8 };
export type BiomeGetter = (x: number, y: number, z: number) => number;

export class Tints {
  /** per block: tint kinds per tint index, and constants */
  private kinds = new Map<number, { kind: number; value: number }[]>();
  private grassBase: Int32Array; private foliage: Int32Array; private dry: Int32Array; water: Int32Array; private modifier: Uint8Array;
  constructor(private blocks: Blocks, public biomeNames: string[], private biomes: Record<string, any>, grassMap: Uint8ClampedArray, foliageMap: Uint8ClampedArray, dryMap: Uint8ClampedArray) {
    const n = biomeNames.length;
    this.grassBase = new Int32Array(n); this.foliage = new Int32Array(n); this.dry = new Int32Array(n); this.water = new Int32Array(n); this.modifier = new Uint8Array(n);
    biomeNames.forEach((name, i) => {
      const e = biomes[name]?.effects ?? {};
      this.water[i] = hex(e.water_color) ?? 0x3f76e4;
      this.modifier[i] = e.grass_color_modifier === 'dark_forest' ? 1 : e.grass_color_modifier === 'swamp' ? 2 : 0;
    });
    this.recolor(grassMap, foliageMap, dryMap);
    this.registerKinds(blocks);
  }
  /** the biomes' colours from the colour maps (GrassColor, FoliageColor, DryFoliageColor), taken again when the resource packs change them */
  recolor(grassMap: Uint8ClampedArray, foliageMap: Uint8ClampedArray, dryMap: Uint8ClampedArray) {
    this.biomeNames.forEach((name, i) => {
      const b = this.biomes[name] ?? {}, e = b.effects ?? {};
      const temp = clamp01(Math.fround(b.temperature ?? 0.5)), rain = clamp01(Math.fround(b.downfall ?? 0.5));
      this.grassBase[i] = hex(e.grass_color) ?? mapColor(grassMap, temp, rain, 0xff00ff);
      this.foliage[i] = hex(e.foliage_color) ?? mapColor(foliageMap, temp, rain, 0x48b518);
      this.dry[i] = hex(e.dry_foliage_color) ?? mapColor(dryMap, temp, rain, 0x5c3c32);
    });
  }
  private registerKinds(blocks: Blocks) {
    const reg = (layers: { kind: number; value: number }[], ...names: string[]) => { for (const nm of names) if (blocks.has(nm)) this.kinds.set(blocks.block(nm), layers); };
    const k = (kind: number, value = 0) => ({ kind, value });
    reg([k(TINT.TALL_GRASS)], 'large_fern', 'tall_grass');
    reg([k(TINT.GRASS)], 'fern', 'short_grass', 'potted_fern', 'bush', 'grass_block', 'sugar_cane');
    reg([k(TINT.CONST, 0xffffff), k(TINT.GRASS)], 'pink_petals', 'wildflowers');
    reg([k(TINT.CONST, 0x619961)], 'spruce_leaves');
    reg([k(TINT.CONST, 0x80a755)], 'birch_leaves');
    reg([k(TINT.FOLIAGE)], 'oak_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'vine', 'mangrove_leaves');
    reg([k(TINT.DRY)], 'leaf_litter');
    reg([k(TINT.WATER)], 'water_cauldron', 'water', 'bubble_column');
    reg([k(TINT.REDSTONE)], 'redstone_wire');
    reg([k(TINT.CONST, 0xe0c71c)], 'attached_melon_stem', 'attached_pumpkin_stem');
    reg([k(TINT.STEM)], 'melon_stem', 'pumpkin_stem');
    reg([k(TINT.CONST, 0x208030)], 'lily_pad');
  }
  hasTint(block: number) { return this.kinds.has(block); }
  private grassAt(biome: number, x: number, z: number): number {
    const base = this.grassBase[biome], m = this.modifier[biome];
    if (m === 1) return ((base & 0xfefefe) + 0x28340a) >> 1;
    if (m === 2) return BIOME_INFO.get(x * 0.0225, z * 0.0225) < -0.1 ? 0x4c763c : 0x6a7039;
    return base;
  }
  /** the biome blend option: the radius of the square of columns a tint is the average of (0: the block's own biome) */
  blend = 2;
  /** ClientLevel.calculateBlockTint */
  private average(kind: number, x: number, y: number, z: number, biomeAt: BiomeGetter): number {
    const d = this.blend, one = (bi: number, cx: number, cz: number) => (kind === TINT.GRASS ? this.grassAt(bi, cx, cz) : kind === TINT.FOLIAGE ? this.foliage[bi] : kind === TINT.DRY ? this.dry[bi] : this.water[bi]);
    if (d <= 0) return one(biomeAt(x, y, z), x, z);
    let r = 0, g = 0, b = 0;
    for (let dz = -d; dz <= d; dz++) for (let dx = -d; dx <= d; dx++) {
      const c = one(biomeAt(x + dx, y, z + dz), x + dx, z + dz);
      r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255;
    }
    const n = (2 * d + 1) * (2 * d + 1);
    return ((Math.trunc(r / n) & 255) << 16) | ((Math.trunc(g / n) & 255) << 8) | (Math.trunc(b / n) & 255);
  }
  /** constant color for a single-biome neighbourhood (fast path) or -1 if position dependent */
  /** returns rgb or -1 when the layer is untinted */
  color(state: number, tintIndex: number, x: number, y: number, z: number, biomeAt: BiomeGetter): number {
    const layers = this.kinds.get(this.blocks.stateBlock[state]);
    if (!layers || tintIndex >= layers.length) return -1;
    const l = layers[tintIndex];
    switch (l.kind) {
      case TINT.CONST: return l.value;
      case TINT.GRASS: case TINT.FOLIAGE: case TINT.DRY: case TINT.WATER: return this.average(l.kind, x, y, z, biomeAt);
      case TINT.TALL_GRASS: return this.average(TINT.GRASS, x, this.blocks.get(state, 'half') === 'upper' ? y - 1 : y, z, biomeAt);
      case TINT.REDSTONE: { const p = +(this.blocks.get(state, 'power') ?? 0), f = p / 15; const rr = f * 0.6 + (p > 0 ? 0.4 : 0.3), gg = Math.max(0, Math.min(1, f * f * 0.7 - 0.5)), bb = Math.max(0, Math.min(1, f * f * 0.6 - 0.7)); return (Math.trunc(Math.max(0, Math.min(1, rr)) * 255) << 16) | (Math.trunc(gg * 255) << 8) | Math.trunc(bb * 255); }
      case TINT.STEM: { const a = +(this.blocks.get(state, 'age') ?? 0); return ((a * 32) << 16) | ((255 - a * 8) << 8) | (a * 4); }
      default: return -1;
    }
  }
  waterColor(x: number, y: number, z: number, biomeAt: BiomeGetter): number { return this.average(TINT.WATER, x, y, z, biomeAt); }
}
