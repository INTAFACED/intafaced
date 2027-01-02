/** How often a market went as far as somebody's stop: counted from its own last 90 finished days, by the same count as on the desk. */
import { useMemo } from 'react';
import type { Dec, MarketId, Side } from '../../plug.ts';
import { abs, div, sub, toPixel } from '../../base/dec.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { pct } from '../columns/figure.ts';
import { noiseWords, reached } from '../desk/chart/noise.ts';

export interface Often {
  hits: number;
  of: number;
  /** "Ethereum fell 2.3% or more from the daily open on 40 of the last 90 days." */
  words: string;
}
/** Null: too near to say anything, or its past isn't known. */
export function useOften(
  name: string,
  market: MarketId,
  side: Side,
  from: Dec | null | undefined,
  stop: Dec | null | undefined,
): Often | null {
  const plug = usePlug(),
    days = useKnown(useMemo(() => plug.candles(market, '1d'), [plug, market])),
    way = side === 'long' ? ('down' as const) : ('up' as const),
    far = from && stop ? (toPixel(stop) / toPixel(from) - 1) * (way === 'down' ? -1 : 1) : 0;
  if (!days || !from || !stop || !(far >= 0.002)) return null;
  const n = reached(days, '1d', way, far, Date.now());
  return n.of
    ? { ...n, words: `${noiseWords(name, '1d', way, n, `${pct(abs(sub(div(stop, from, 'half-up'), '1')), 1, false)} or more`)}.` }
    : null;
}
