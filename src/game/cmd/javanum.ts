// How Java prints numbers: Float.toString, Double.toString and String.format("%.Nf").
/** Float.toString: the fewest digits that read back as the same float, with a point (1.0, 0.1, 1.0E-5) */
export function javaFloat(v: number): string {
  const f = Math.fround(v); if (!Number.isFinite(f)) return f > 0 ? 'Infinity' : f < 0 ? '-Infinity' : 'NaN';
  if (f === 0) return Object.is(f, -0) ? '-0.0' : '0.0';
  let s = ''; for (let p = 1; p <= 9; p++) { s = f.toPrecision(p); if (Math.fround(parseFloat(s)) === f) break; }
  const n = parseFloat(s), a = Math.abs(n);
  if (a >= 1e-3 && a < 1e7) { const t = String(n); return t.includes('.') ? t : t + '.0'; }
  const [m, e] = n.toExponential().split('e'); return (m.includes('.') ? m : m + '.0') + 'E' + (e.startsWith('+') ? e.slice(1) : e);
}
/**
 * String.format(Locale.ROOT, "%.Nf"): the fewest digits that read back as the number, rounded half up to N places (a sign is
 * kept for anything below zero, -0.0 too)
 */
export function javaFixed(v: number, places: number): string {
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : 'NaN';
  const neg = v < 0 || Object.is(v, -0), [m, e] = Math.abs(v).toExponential().split('e');
  let digits = m.replace('.', ''), intLen = +e + 1;
  if (intLen <= 0) { digits = '0'.repeat(1 - intLen) + digits; intLen = 1; }
  const need = intLen + places;
  if (digits.length < need) digits += '0'.repeat(need - digits.length);
  else if (digits.length > need) {
    const up = digits.charCodeAt(need) >= 53; digits = digits.slice(0, need);
    if (up) {
      const d = digits.split('').map(Number); let i = d.length - 1;
      while (i >= 0 && d[i] === 9) d[i--] = 0;
      if (i >= 0) d[i]++; else { d.unshift(1); intLen++; }
      digits = d.join('');
    }
  }
  const ip = digits.slice(0, intLen).replace(/^0+(?=\d)/, ''), fp = digits.slice(intLen);
  return (neg ? '-' : '') + ip + (places > 0 ? '.' + fp : '');
}
/** Double.toString, the same for doubles */
export function javaDouble(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : 'NaN';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e7) { const t = String(v); return t.includes('.') ? t : t + '.0'; }
  const [m, e] = v.toExponential().split('e'); return (m.includes('.') ? m : m + '.0') + 'E' + (e.startsWith('+') ? e.slice(1) : e);
}
