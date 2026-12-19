/** Display formatting for direction B. Figures shown only; money steps go through the review host in decimals. */
const cache = new Map<string, Intl.NumberFormat>();
const nf = (min: number, max: number, sign = false) => {
  const k = `${min}:${max}:${sign}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: min,
      maximumFractionDigits: max,
      signDisplay: sign ? 'exceptZero' : 'auto',
    });
    cache.set(k, f);
  }
  return f;
};
const places = (p: number) => {
  const a = Math.abs(p);
  return a >= 10000 ? 1 : a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : 5;
};
export const price = (p: number) => (Number.isFinite(p) ? nf(places(p), places(p)).format(p) : '—');
export const usd = (v: number, sign = false) => (Number.isFinite(v) ? nf(2, 2, sign).format(v) : '—');
export const usd0 = (v: number) => (Number.isFinite(v) ? nf(0, 0).format(v) : '—');
export const pct = (v: number, sign = true) => (Number.isFinite(v) ? `${nf(2, 2, sign).format(v * 100)}%` : '—');
export const size = (v: number, coin?: string) => {
  if (!Number.isFinite(v)) return '—';
  const d = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 10 ? 2 : Math.abs(v) >= 1 ? 3 : 4;
  return `${nf(d, d).format(v)}${coin ? ` ${coin}` : ''}`;
};
export const compact = (v: number) =>
  Number.isFinite(v) ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : '—';
/** A sign that never relies on colour alone: + and − are always written. */
export const tone = (v: number) => (!Number.isFinite(v) || v === 0 ? 'flat' : v > 0 ? 'up' : 'down');
