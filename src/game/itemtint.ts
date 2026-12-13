// The item tints that depend on the stack (ItemTintSource: Potion, Dye, Firework), for icons, held and dropped items.
import { potionColor, potionEffects } from './effects';

/** the parts of a stack a tint can depend on */
export interface TintStack { potion?: string; color?: number; explosion?: { colors: number[] }; /** an armour trim picks a model of its own */ trim?: { material: string };
  /** a banner's or a shield's patterns and a shield's base colour (drawn by their special renderers) */
  patterns?: { pattern: string; color: string }[]; baseColor?: string;
  /** a copper golem statue's pose (SelectItemModel on block_state) */
  blockState?: Record<string, string>;
  /** the components the port keeps no field for, as SNBT (item_model among them) */
  extra?: Record<string, string> }
/**
 * DataComponents.ITEM_MODEL: the item model a stack is drawn with, when its component names one there is (the item's own
 * otherwise)
 */
export function modelId(id: string, st: TintStack | null | undefined, items: Record<string, unknown> | undefined): string {
  const v = st?.extra?.['minecraft:item_model']; if (!v) return id;
  const m = v.replace(/^"|"$/g, '').replace(/^minecraft:/, '');
  return items && m in items ? m : id;
}
/** whether a stack's banner patterns (banners and shields) or a statue's pose change how it looks */
/** the skin a player head's profile (its SNBT) shows now, set by the game (PlayerSkinRenderCache): the looks of stacks follow it */
export const headSkin: { of: (profile: string) => string } = { of: () => '' };
export function patterned(id: string, st: TintStack | null | undefined): boolean {
  if (!st) return false;
  // (PlayerHeadSpecialRenderer: the skin of the stack's profile)
  if (id === 'player_head' && st.extra?.['minecraft:profile']) return true;
  if (id.endsWith('copper_golem_statue')) { const p = st.blockState?.copper_golem_pose; return !!p && p !== 'standing'; }
  // (the properties of the block a stack places pick its model: SelectItemModel on block_state)
  if (st.blockState && Object.keys(st.blockState).length) return true;
  return (!!st.patterns?.length || !!st.baseColor) && (id === 'shield' || id.endsWith('_banner'));
}
/** the colour of a stack dependent tint, or -1 for the model's own default */
export function stackTint(kind: string | undefined, st: TintStack | null | undefined): number {
  if (!kind || !st) return -1;
  // Potion: PotionContents.getColorOr (the mix of the effects, water blue without any)
  if (kind === 'potion') return st.potion ? potionColor(potionEffects(st.potion)) : -1;
  // Dye: DyedItemColor.getOrDefault
  if (kind === 'dye') return st.color ?? -1;
  // Firework: the star's colour, or the average of its colours
  if (kind === 'firework') {
    const c = st.explosion?.colors ?? [];
    if (!c.length) return -1;
    if (c.length === 1) return c[0] & 0xffffff;
    let r = 0, g = 0, b = 0;
    for (const x of c) { r += (x >> 16) & 255; g += (x >> 8) & 255; b += x & 255; }
    return (Math.trunc(r / c.length) << 16) | (Math.trunc(g / c.length) << 8) | Math.trunc(b / c.length);
  }
  return -1;
}
/** what tells two stacks' tints apart (part of the cache key of an icon or a model) */
export function tintSig(st: TintStack | null | undefined): string { const head = st?.extra?.['minecraft:profile']; return st ? `${st.potion ?? ''}|${st.color ?? ''}|${st.explosion?.colors.join('.') ?? ''}|${st.trim?.material ?? ''}|${st.baseColor ?? ''}|${st.patterns?.map((l) => l.pattern + '.' + l.color).join(',') ?? ''}|${st.blockState ? Object.keys(st.blockState).sort().map((k) => k + '=' + st.blockState![k]).join(',') : ''}${head ? '|' + headSkin.of(head) : ''}` : ''; }
