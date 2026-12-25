import { useMemo } from 'react';
import { div, sub } from '../../base/dec';
import type { Candle, Dec, Live, Market, Quote } from '../../plug';
import { useFeed, usePlug, val } from './core';
import { newYork, usListed } from './sessions';

const none: Live<readonly Candle[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/**
 * What a US share did since the last New York bell, by the contract's own last hourly close there. A gap is unknown, never another day's candle, and it
 * stands only under its own name: every list says the 24 hours of `Quote.change24h`, the same figure as in the other rooms. Null: no share, or not known.
 */
export function useSinceBell(m?: Market, q?: Quote): { value: Dec; label: string } | null {
  const p = usePlug(),
    id = m?.group === 'stock' && usListed.has(m.base) ? m.id : undefined;
  const hours = useFeed(useMemo(() => (id ? p.candles(id, '1h') : none), [id, p]));
  const { close, label } = newYork();
  const last = close && val(hours)?.find((b) => b.t === close - 3600000)?.c;
  const ref = last && last > 0 ? last.toFixed(12) : null;
  return q && ref && Number(ref) > 0 ? { value: div(sub(q.mark, ref), ref, 'half-up'), label: `${label} NY` } : null;
}
