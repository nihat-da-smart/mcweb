// Blocks drawn by block entity renderers instead of (or on top of) their block model.
import type { Blocks } from './blocks';
import type { StateInfo } from './stateinfo';

export const SP_CHEST = 1, SP_SHULKER = 2, SP_BANNER = 3, SP_SKULL = 4, SP_POT = 5, SP_BELL = 6, SP_ENCHANT = 7, SP_LECTERN = 8, SP_END_PORTAL = 9, SP_END_GATEWAY = 10, SP_STATUE = 11, SP_CONDUIT = 12;
const KINDS: [string, number][] = [
  ['AbstractChestBlock', SP_CHEST], ['ShulkerBoxBlock', SP_SHULKER], ['AbstractBannerBlock', SP_BANNER], ['AbstractSkullBlock', SP_SKULL],
  ['DecoratedPotBlock', SP_POT], ['BellBlock', SP_BELL], ['EnchantingTableBlock', SP_ENCHANT], ['LecternBlock', SP_LECTERN],
  ['EndPortalBlock', SP_END_PORTAL], ['EndGatewayBlock', SP_END_GATEWAY], ['CopperGolemStatueBlock', SP_STATUE], ['ConduitBlock', SP_CONDUIT],
];
/** renderer kind per block state (0: none) */
export function specialKinds(blocks: Blocks, info: StateInfo): Uint8Array {
  const out = new Uint8Array(info.count);
  for (let s = 0; s < info.count; s++) {
    const name = blocks.name(s);
    for (const [cls, kind] of KINDS) if (info.isA(name, cls)) { out[s] = kind; break; }
    // a lectern only has something extra to draw while it holds a book
    if (out[s] === SP_LECTERN && blocks.get(s, 'has_book') !== 'true') out[s] = 0;
  }
  return out;
}
