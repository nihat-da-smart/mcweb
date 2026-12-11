// Bundles (BundleItem, BundleContents): a bag that holds up to a stack's worth of items by weight (each item a share of its
// own stack size, a bundle a sixteenth plus what it holds, a hive with bees all of it). The newest stack comes first.
import { setBundleSel, type Items, type ItemStack } from './items';

/** a weight as an exact fraction (Apache Fraction): numerator and denominator */
export type Frac = [number, number];
const gcd = (a: number, b: number) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const fr = (n: number, d: number): Frac => { const g = gcd(n, d); return d < 0 ? [-n / g, -d / g] : [n / g, d / g]; };
const add = (a: Frac, b: Frac) => fr(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const sub = (a: Frac, b: Frac) => fr(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
const times = (a: Frac, k: number) => fr(a[0] * k, a[1]);
export const cmp = (a: Frac, b: Frac) => a[0] * b[1] - b[0] * a[1];
export const ONE: Frac = [1, 1], ZERO: Frac = [0, 1];
/** Mth.mulAndTruncate: the fraction of k, rounded toward zero */
export const mulTrunc = (a: Frac, k: number) => Math.trunc((a[0] * k) / a[1]);
const BUNDLE_IN_BUNDLE: Frac = [1, 16];

export class Bundles {
  constructor(private items: Items) {}
  /** an item with the bundle_contents component (the bundle and its sixteen colours) */
  is(id: string): boolean { return this.items.data.get(id, 'bundle_contents') !== undefined; }
  contents(st: ItemStack): ItemStack[] { return st.bundle ?? []; }
  /** BundleContents.getWeight of one item */
  weightOf(st: ItemStack): Frac {
    if (this.is(st.id)) return add(this.weight(this.contents(st)), BUNDLE_IN_BUNDLE);
    if (st.bees?.length) return ONE;
    return [1, this.items.maxStack(st.id)];
  }
  /** BundleContents.computeContentWeight */
  weight(list: ItemStack[]): Frac { let w = ZERO; for (const s of list) w = add(w, times(this.weightOf(s), s.count)); return w; }
  /** BundleContents.canItemBeInBundle: anything but a shulker box (Item.canFitInsideContainerItems) */
  canHold(st: ItemStack | null): boolean { return !!st && st.count > 0 && !st.id.endsWith('shulker_box'); }
  /** Mutable.getMaxAmountToAdd */
  private room(st: ItemStack, list: ItemStack[]): number {
    const left = sub(ONE, this.weight(list)), w = this.weightOf(st);
    return Math.max(Math.trunc((left[0] * w[1]) / (left[1] * w[0])), 0);
  }
  /** ItemStack.isStackable */
  private stackable(st: ItemStack) { return this.items.maxStack(st.id) > 1 && !(this.items.damageable(st) && (st.damage ?? 0) > 0); }
  /** Mutable.tryInsert: as many as fit go in (onto a stack of the same at the front, or as a new first stack); the count taken */
  tryInsert(bundle: ItemStack, st: ItemStack): number {
    if (!this.canHold(st)) return 0;
    const list = this.contents(bundle).slice(), n = Math.min(st.count, this.room(st, list));
    if (!n) return 0;
    const i = this.stackable(st) ? list.findIndex((s) => this.items.same(s, st)) : -1;
    if (i >= 0) { const [m] = list.splice(i, 1); list.unshift(this.items.copy(m, m.count + n)); }
    else list.unshift(this.items.copy(st, n));
    st.count -= n;
    this.set(bundle, list);
    return n;
  }
  /** how many of a stack would go in */
  roomFor(bundle: ItemStack, st: ItemStack): number { return this.canHold(st) ? this.room(st, this.contents(bundle)) : 0; }
  /** Mutable.removeOne: the selected stack, or the first; the selection goes */
  removeOne(bundle: ItemStack): ItemStack | null {
    const list = this.contents(bundle).slice(); if (!list.length) return null;
    const sel = bundle.bundleSel ?? -1, i = sel < 0 || sel >= list.length ? 0 : sel;
    const [s] = list.splice(i, 1);
    this.set(bundle, list); setBundleSel(bundle, undefined);
    return this.items.copy(s);
  }
  private set(bundle: ItemStack, list: ItemStack[]) { if (list.length) bundle.bundle = list; else delete bundle.bundle; }
  /** BundleItem.toggleSelectedItem: that stack, or none when it was already the one (or is not there) */
  toggleSelected(bundle: ItemStack, i: number) {
    const n = this.contents(bundle).length, cur = bundle.bundleSel ?? -1;
    const v = cur !== i && i >= 0 && i < n ? i : -1;
    setBundleSel(bundle, v);
  }
  /** BundleContents.getNumberOfItemsToShow: up to twelve (eleven and a count of the rest when there are more), rows of four */
  shown(bundle: ItemStack): number {
    const n = this.contents(bundle).length, avail = n > 12 ? 11 : 12, onRow = n % 4, gap = onRow === 0 ? 0 : 4 - onRow;
    return Math.min(n, avail - gap);
  }
  /** BundleItem.getFullnessDisplay / isBarVisible / getBarWidth / getBarColor */
  bar(bundle: ItemStack): { width: number; color: number } | null {
    const w = this.weight(this.contents(bundle));
    if (cmp(w, ZERO) <= 0) return null;
    return { width: Math.min(1 + mulTrunc(w, 12), 13), color: cmp(w, ONE) >= 0 ? 0xff5454 : 0x7087ff };
  }
}
