// The item tints that depend on the stack (ItemTintSource: Potion, Dye, Firework), for icons, held and dropped items.
import { potionColor, potionEffects } from './effects';

/** the parts of a stack a tint can depend on */
export interface TintStack { potion?: string; color?: number; explosion?: { colors: number[] }; /** an armour trim picks a model of its own */ trim?: { material: string } }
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
export function tintSig(st: TintStack | null | undefined): string { return st ? `${st.potion ?? ''}|${st.color ?? ''}|${st.explosion?.colors.join('.') ?? ''}|${st.trim?.material ?? ''}` : ''; }
