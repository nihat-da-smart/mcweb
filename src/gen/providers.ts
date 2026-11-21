// Int / float / height providers (subset of net.minecraft.util.valueproviders and heightproviders).
import { f } from './num';
import type { RandomSource } from './random';
export interface GenY { minY: number; height: number; seaLevel: number; }
export const anchorY = (a: any, g: GenY): number => ('absolute' in a ? a.absolute : 'above_bottom' in a ? g.minY + a.above_bottom : 'below_top' in a ? g.height - 1 + g.minY - a.below_top : g.seaLevel + (a.relative_to_sea_level ?? 0));
const t = (d: any) => String(d.type).replace('minecraft:', '');
const between = (r: RandomSource, lo: number, hi: number) => r.nextIntB(hi - lo + 1) + lo;

export function sampleFloat(d: any, r: RandomSource): number {
  if (typeof d === 'number') return f(d);
  switch (t(d)) {
    case 'constant': return f(d.value);
    case 'uniform': { const lo = f(d.min_inclusive), hi = f(d.max_exclusive); return f(f(r.nextFloat() * f(hi - lo)) + lo); }
    case 'trapezoid': { const lo = f(d.min), range = f(f(d.max) - lo), ps = f(f(range - f(d.plateau)) / 2), pe = f(range - ps); const a = r.nextFloat(), b = r.nextFloat(); return f(f(lo + f(a * pe)) + f(b * ps)); }
    case 'clamped_normal': { const v = f(f(d.mean) + f(f(r.nextGaussian()) * f(d.deviation))); const lo = f(d.min), hi = f(d.max); return v < lo ? lo : Math.min(v, hi); }
    default: throw new Error('float provider ' + d.type);
  }
}
export function sampleInt(d: any, r: RandomSource): number {
  if (typeof d === 'number') return d;
  if (d.type === undefined) return between(r, d.min_inclusive, d.max_inclusive);
  switch (t(d)) {
    case 'constant': return d.value;
    case 'uniform': return between(r, d.min_inclusive, d.max_inclusive);
    case 'biased_to_bottom': return d.min_inclusive + r.nextIntB(r.nextIntB(d.max_inclusive - d.min_inclusive + 1) + 1);
    case 'very_biased_to_bottom': return d.min_inclusive + r.nextIntB(r.nextIntB(r.nextIntB(d.max_inclusive - d.min_inclusive + 1) + 1) + 1);
    case 'clamped': { const v = sampleInt(d.source, r); return Math.min(Math.max(v, d.min_inclusive), d.max_inclusive); }
    case 'clamped_normal': { const v = f(f(d.mean) + f(f(r.nextGaussian()) * f(d.deviation))); const c = v < d.min_inclusive ? d.min_inclusive : Math.min(v, d.max_inclusive); return c < 0 ? Math.ceil(c) : Math.floor(c); }
    case 'trapezoid': {
      const lo = d.min_inclusive ?? d.min, hi = d.max_inclusive ?? d.max, plateau = d.plateau ?? 0;
      if (plateau === 0 && hi === -lo) return r.nextIntB(hi + 1) - r.nextIntB(hi + 1);
      const range = hi - lo; if (plateau === range) return between(r, lo, hi);
      const ps = Math.trunc((range - plateau) / 2), pe = range - ps; const a = between(r, 0, pe); return lo + a + between(r, 0, ps);
    }
    case 'weighted_list': { const list = d.distribution as { data: any; weight: number }[]; let total = 0; for (const e of list) total += e.weight; let pick = r.nextIntB(total); for (const e of list) { pick -= e.weight; if (pick < 0) return sampleInt(e.data, r); } return 0; }
    default: throw new Error('int provider ' + d.type);
  }
}
export function sampleHeight(d: any, r: RandomSource, g: GenY): number {
  if (!d.type) return anchorY(d, g);
  switch (t(d)) {
    case 'constant': return anchorY(d.value, g);
    case 'uniform': { const lo = anchorY(d.min_inclusive, g), hi = anchorY(d.max_inclusive, g); return lo > hi ? lo : between(r, lo, hi); }
    case 'biased_to_bottom': { const lo = anchorY(d.min_inclusive, g), hi = anchorY(d.max_inclusive, g); if (hi - lo - (d.inner ?? 1) + 1 <= 0) return lo; const k = r.nextIntB(hi - lo - (d.inner ?? 1) + 1); return r.nextIntB(k + (d.inner ?? 1)) + lo; }
    case 'very_biased_to_bottom': { const lo = anchorY(d.min_inclusive, g), hi = anchorY(d.max_inclusive, g), inner = d.inner ?? 1; if (hi - lo - inner + 1 <= 0) return lo; const a = between(r, lo + inner, hi), b = between(r, lo, a - 1); return between(r, lo, b - 1 + inner); }
    case 'trapezoid': { const lo = anchorY(d.min_inclusive, g), hi = anchorY(d.max_inclusive, g), plateau = d.plateau ?? 0; if (lo > hi) return lo; const range = hi - lo; if (plateau >= range) return between(r, lo, hi); const ps = Math.trunc((range - plateau) / 2), pe = range - ps; return lo + between(r, 0, pe) + between(r, 0, ps); }
    default: throw new Error('height provider ' + d.type);
  }
}
