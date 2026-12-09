// Armour trims as EquipmentLayerRenderer draws them: the trim pattern's texture for the layer type, in the palette of
// the trim material, unless the equipment asset overrides the palette for that material (iron armour takes iron trims
// in a darker iron). The textures in each palette are made at setup (tools/build-entities.mjs).
import type { Game } from './game';
import type { ItemStack } from '../game/items';

/** EquipmentLayerRenderer.TrimTextureKey.getOrPrepareTexture: the entity texture of a stack's trim on a layer, or null */
export function trimTexture(g: Game, st: ItemStack, asset: string, layerType: string): string | null {
  // (the young wear no trims)
  if (!st.trim || layerType === 'humanoid_baby') return null;
  const data = g.survival.gameData, pat = data.trimPatterns?.[st.trim.pattern], mat = data.trimMaterials?.[st.trim.material];
  if (!pat || !mat) return null;
  let texture = pat.asset, palette: string | null = mat.palette;
  for (const o of g.assets.equipmentTrims?.[asset] ?? []) {
    if ((o.material !== null && o.material !== st.trim.material) || (o.pattern !== null && o.pattern !== st.trim.pattern)) continue;
    texture = o.texture ?? texture; palette = o.palette; break;
  }
  if (!palette) return null;
  return `_trims/${layerType}/${texture}_${palette.slice(palette.lastIndexOf('/') + 1)}`;
}
