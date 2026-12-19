import { num as figure } from '../../data/figures';
import { PLUS, UNKNOWN } from '../../data/format';

const decimalOf = (v: number, places: number) => {
  const all = String(Math.round(Math.abs(v) * 10 ** places)).padStart(places + 1, '0');
  const whole = all.slice(0, all.length - places);
  return `${v < 0 ? '-' : ''}${whole}${places > 0 ? `.${all.slice(-places)}` : ''}`;
};
const fixed = (v: number, places: number) => figure.asSent(decimalOf(v, places));
const round = (v: number, places: number) => String(Math.round(v * 10 ** places) / 10 ** places);
const places = (p: number) => {
  const a = Math.abs(p);
  return a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : 5;
};
const shown = (v: number, show: (v: number) => string) => (Number.isFinite(v) ? show(v) : UNKNOWN);

export const price = (p: number) => shown(p, (v) => fixed(v, places(v)));
export const usd = (v: number, sign = false) => shown(v, (x) => `${sign && x > 0 ? PLUS : ''}${figure.cents(round(x, 2))}`);
export const pct = (v: number, sign = true) => shown(v, (x) => (sign ? figure.percent(round(x, 6)) : figure.share(round(x, 6))));
export const size = (v: number, coin?: string) =>
  shown(v, (x) => {
    const a = Math.abs(x);
    return `${fixed(x, a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4)}${coin ? ` ${coin}` : ''}`;
  });
export const compact = (v: number) => shown(v, (x) => figure.volume(round(x, 0), '').trim());
export const tone = (v: number) => (!Number.isFinite(v) || v === 0 ? 'flat' : v > 0 ? 'gain' : 'down');
export { UNKNOWN };
