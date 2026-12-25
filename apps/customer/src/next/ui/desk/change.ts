import { useMemo } from 'react';
import { div, sub } from '../../base/dec';
import type { Candle, Live, Market, Quote } from '../../plug';
import { useFeed, usePlug, val } from './core';
import { newYork, usListed } from './sessions';

const none: Live<readonly Candle[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** The contract's own last hourly close at the New York bell. A gap is
 * unknown, never another day's candle or the rolling 24-hour figure. */
export function useChange(m?: Market, q?: Quote) {
  const p = usePlug(),
    id = m?.group === 'stock' && usListed.has(m.base) ? m.id : undefined;
  const hours = useFeed(useMemo(() => (id ? p.candles(id, '1h') : none), [id, p]));
  if (!id) return { value: q?.change24h, label: '24h', stock: false, reading: false };
  const { close, label } = newYork();
  const last = close && val(hours)?.find((b) => b.t === close - 3600000)?.c;
  const ref = last && last > 0 ? last.toFixed(12) : null;
  return {
    value: q && ref && Number(ref) > 0 ? div(sub(q.mark, ref), ref, 'half-up') : null,
    label,
    stock: true,
    reading: hours.is === 'loading',
  };
}
