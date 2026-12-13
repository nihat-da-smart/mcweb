// Armour trims as EquipmentLayerRenderer draws them: the trim pattern's texture for the layer type, in the palette of
// the trim material, unless the equipment asset overrides the palette for that material (iron armour takes iron trims
// in a darker iron). The textures in each palette are made at setup (tools/build-entities.mjs).
import type { Game } from './game';
import type { ItemStack } from '../game/items';
import { parseTag, plain } from '../game/cmd/tag';

/**
 * EquipmentLayerRenderer.getTextureLocation: the picture of a layer of an equipment asset, under
 * textures/entity/equipment/<layer type>/ of the texture's namespace (the game's own by its name among the entities')
 */
export function equipmentTexture(type: string, texture: string): string {
  const i = texture.indexOf(':');
  return i < 0 || texture.startsWith('minecraft:') ? 'equipment/' + type + '/' + texture.slice(i + 1) : texture.slice(0, i) + ':entity/equipment/' + type + '/' + texture.slice(i + 1);
}
const equippables = new Map<string, Record<string, unknown> | null>();
/**
 * DataComponents.EQUIPPABLE of a stack: its own (a component it was given, kept as SNBT) or its item's; the slot it goes
 * in, the equipment asset it shows as
 */
export function equippableOf(g: Game, st: { id: string; extra?: Record<string, string> }): Record<string, any> | null {
  const raw = st.extra?.['minecraft:equippable'];
  if (raw) {
    let v = equippables.get(raw);
    if (v === undefined) { try { const t = parseTag(raw); v = t.t === 'compound' ? (plain(t) as Record<string, unknown>) : null; } catch { v = null; } equippables.set(raw, v); if (equippables.size > 512) equippables.delete(equippables.keys().next().value!); }
    return v;
  }
  return g.itemData.get(st.id, 'equippable') ?? null;
}
/** an equipment asset's key as the assets keep it (the game's without their namespace) */
export const assetKey = (id: unknown): string => String(id).replace(/^minecraft:/, '');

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
