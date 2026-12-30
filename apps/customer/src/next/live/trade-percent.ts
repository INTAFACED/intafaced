/** What a trade made of what it was worth when it opened, in percent: so a trade of $50 in a run stands beside one of $1,000 in its test. */
import { compare, dec, ratio, str, times, ZERO } from '../../data/decimal';
import type { Dec } from '../plug';

const HUNDRED = dec('100')!;
export function tradePercent(net: Dec | null, size: Dec, price: Dec): Dec | null {
  const [n, s, p] = [dec(net), dec(size), dec(price)],
    worth = s === null || p === null ? null : times(s, p);
  if (n === null || worth === null || compare(worth, ZERO) <= 0) return null;
  const part = ratio(times(n, HUNDRED), worth);
  return part === null ? null : str(part);
}
