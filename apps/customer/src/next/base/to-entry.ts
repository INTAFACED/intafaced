import type { Draft, MarketId } from '../plug.ts';

/** The stop of each of these trades to its entry, its fees included. Every way in asks here: the button, the key, Search and a spoken line. */
export const toEntry = (markets: readonly MarketId[]): Draft =>
  markets.length === 1
    ? { do: 'protect', market: markets[0]!, stop: 'entry', target: 'keep' }
    : { do: 'protect all', stops: markets.map((market) => ({ market, stop: 'entry' })) };
