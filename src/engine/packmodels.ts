// What resource packs change of the block and item models (ModelManager reading them again): the packs' models over the
// game's (a pack's parent model changes every model that inherits from it), their block state definitions stacked over the
// game's (the states a pack's variants leave out keep the models from below), and their item model definitions. The
// game's own models come unresolved from models_raw.json (written by the setup) so that the packs' parents can be put in.
import { resolveModel, blockstateOf, itemOf } from '../../tools/assetmodel.mjs';
import type { AssetsJson, BlockstateDef } from '../shared/models';

/** the files of the packs that change models: the top pack's model and item definition of each name, every pack's block states from the bottom up */
export interface PackModelFiles { models: Map<string, any>; blockstates: [string, any][]; items: Map<string, any> }

let raw: Promise<Record<string, any>> | null = null;
/** the game's own models as they are in the jar (read once, when a pack first changes models) */
const vanillaModels = (): Promise<Record<string, any>> => (raw ??= fetch('models_raw.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<Record<string, any>>);

/**
 * the models, block states and items with the packs' over the game's, and the sprites their models name that the atlas
 * does not have; null when no pack changes any of them
 */
export async function packModels(base: Pick<AssetsJson, 'models' | 'blockstates' | 'items' | 'atlas'>, files: PackModelFiles, tintColor: (t: any) => number):
  Promise<{ models: AssetsJson['models']; blockstates: AssetsJson['blockstates']; items: NonNullable<AssetsJson['items']>; sprites: string[] } | null> {
  if (!files.models.size && !files.blockstates.length && !files.items.size) return null;
  const vanilla = await vanillaModels();
  const load = (name: string) => files.models.get(name) ?? vanilla[name] ?? null;
  const names = new Set(Object.keys(base.models));
  // BlockStateModelLoader: each pack's definition over those below it
  const blockstates: Record<string, BlockstateDef> = { ...base.blockstates };
  for (const [id, j] of files.blockstates) {
    let def: BlockstateDef | null = null;
    try { def = blockstateOf(j, names); } catch { def = null; }
    if (def) { const below = blockstates[id]; if (below) def.under = below; blockstates[id] = def; }
  }
  // ClientItemInfoLoader: an item's definition from the top pack that has one (an item the game does not have is left out)
  const items = { ...(base.items ?? {}) };
  for (const [id, j] of files.items) {
    const b = items[id]; if (!b || !j || typeof j !== 'object' || !j.model) continue;
    try { items[id] = itemOf(j, [b.block, b.stack, b.name], tintColor, names); } catch { /* a definition the game could not read: the old one stays */ }
  }
  // every model named, resolved again over the packs' (ModelDiscovery)
  const models: AssetsJson['models'] = {};
  for (const n of names) { try { models[n] = resolveModel(n, load); } catch { models[n] = base.models[n] ?? { ao: true, particle: null, elements: [] }; } }
  // the sprites the models name (TextureSlots) that the atlas does not have yet
  const have = new Set(base.atlas.names), want = new Set<string>();
  for (const m of Object.values(models)) {
    for (const e of m.elements ?? []) for (const f of Object.values(e.faces ?? {}) as { tex: string | null }[]) if (f.tex) want.add(f.tex);
    if (m.particle) want.add(m.particle);
    for (const l of m.layers ?? []) want.add(l);
  }
  return { models, blockstates, items, sprites: [...want].filter((n) => !have.has(n)).sort() };
}
