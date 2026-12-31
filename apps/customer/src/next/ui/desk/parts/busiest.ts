import { useMemo, useSyncExternalStore } from 'react';
import type { MarketId } from '../../../plug';
import { useFeed, usePlug, val } from '../core';

/** The markets most traded in the last 24 hours, the busiest first. */
export function useBusiest(): readonly MarketId[] {
  const p = usePlug(),
    markets = useFeed(p.markets),
    // They are picked again once the prices are there: they often come a moment after the markets. Only that, never each new price.
    priced = useSyncExternalStore(p.quotes.watch, () => 'value' in p.quotes.read());
  return useMemo(() => {
    const quotes = priced ? val(p.quotes.read()) : undefined;
    return (val(markets) ?? [])
      .filter((m) => m.open && m.kind === 'perp' && m.base.length <= 8 && quotes?.[m.id]?.volume24h)
      .sort((a, b) => Number(quotes?.[b.id]?.volume24h) - Number(quotes?.[a.id]?.volume24h))
      .slice(0, 64)
      .filter((m, i, all) => all.findIndex((x) => x.base === m.base) === i) // the same share on two exchanges: the busier one
      .map((m) => m.id);
  }, [markets, p, priced]);
}
