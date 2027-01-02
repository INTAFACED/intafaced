/** How a figure looks on every page but the desk's own. It stands apart from the pieces of a page, so that the desk can say one without them. */
import { abs, isDec, places, round, sign } from '../../base/dec.ts';
import { usd } from '../../base/cents.ts';
import * as f from '../../base/format.ts';
import type { Dec, Market } from '../../plug.ts';

// ---- how a figure looks
/** What is only shown may come out of a sum made with floats, with more digits than an amount has, or as "1e-7". That must never stop a page. Nothing that is sent goes through here. */
export const seen = (a: Dec | null | undefined): Dec | null => {
  if (a === null || a === undefined || isDec(a)) return a ?? null;
  const n = Number(a);
  return Number.isFinite(n) ? n.toFixed(12) : null;
};
export const tone = (of: Dec | null | undefined, places = 2): string => {
  const a = seen(of || null);
  if (!a) return '';
  const s = sign(round(a, places, 'half-up'));
  return s > 0 ? 'up' : s < 0 ? 'down' : '';
};
export function cash(of: Dec | null | undefined, plus = false, places = 2): string {
  const a = seen(of);
  if (a === null) return '–';
  return usd(a, { plus, places });
}
/** Whole dollars, to the nearest one: with the cents cut off, a trade of $3,599.89 on the desk was $3,599 on Home. */
export const whole = (of: Dec | null | undefined, plus = false): string => cash(of, plus, 0);
/** The same of money that somebody can use: rounded down, because a dollar too many would be one that isn't there. */
export const usable = (of: Dec): string => whole(round(of, 0, 'floor'));
/** A gain or a loss in whole dollars from a hundred on. Below it the cents count. */
export const rough = (d: Dec): string => (Math.abs(Number(d)) >= 100 ? whole(d, true) : cash(d, true));
/** Up to this many figures an amount always stands whole, however little room its list asked for: a trade of 0.00998 BTC never reads 0.0099. */
const WHOLE = 8;
/** An amount of a coin. A longer one keeps about `most` figures and ends in "…", so that what is left of it is never read as the amount. */
export function many(of: Dec, most = 6): string {
  const a = seen(of);
  if (a === null) return '–';
  const [w = '0', d = ''] = abs(a).split('.'),
    whole = `${sign(a) < 0 ? '−' : ''}${w.replace(/\B(?=(\d{3})+$)/g, ',')}`,
    before = w === '0' ? 0 : w.length;
  if (!d || before + d.length <= Math.max(most, WHOLE)) return d ? `${whole}.${d}` : whole;
  // a tiny amount keeps its first two digits: it is never shown as none. One decimal always stays, or "…" would read as more thousands.
  const keep = Math.max(1, most - before, before ? 0 : d.search(/[1-9]/) + 2);
  return keep < d.length ? `${whole}.${d.slice(0, keep)}…` : `${whole}.${d}`;
}
/** "+0.05 ETH": what moved where that was a coin and no dollars. Null: the line is about dollars. */
export const inCoin = ({ coin, asset }: { coin?: Dec | undefined; asset: string }): string | null =>
  coin ? `${coin.startsWith('-') ? '' : '+'}${many(coin, 5)} ${asset}` : null;
export const pct = (of: Dec | null | undefined, places = 2, plus = true): string => {
  const a = seen(of);
  return a === null ? '–' : f.percent(a, { places, plus });
};
export const priced = (m: Market | null, of: Dec | null | undefined): string => {
  const p = seen(of);
  return p === null || !m ? '–' : f.price(p, m.priceStep(p));
};
