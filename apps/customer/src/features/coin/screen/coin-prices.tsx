import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Skeleton } from '@intafaced/ui/lit/templates';
import {
  ChartSourceContext,
  constantSource,
  tickerSource,
  useDataEnv,
  useSource,
  useVenueChartMarkets,
  type Loadable,
  type TickerRow,
} from './deps';

type Prices = Loadable<Readonly<Record<string, TickerRow>>>;

/**
 * Where the page's prices come from: the venue's own prices while the venue door is on here (the one market catalogue's
 * `tickers`), or null where it is off and our own book's ticker per market is read, as before (intafaced issue 13383).
 */
const VenuePrices = createContext<Prices | null>(null);

export function CoinPrices({ venue, children }: { venue: Prices | null; children: ReactNode }) {
  return <VenuePrices.Provider value={venue}>{children}</VenuePrices.Provider>;
}

/** One market's price from the venue's read, where it lists one: no row is no price (empty), never a zero. */
export function venueTickerOf(prices: Prices, symbol: string): Loadable<TickerRow> {
  if (prices.status !== 'ready') return prices as Loadable<never>;
  const row = prices.data[symbol];
  return row ? { status: 'ready', data: row, asOf: prices.asOf } : { status: 'empty' };
}

const OFF: Loadable<TickerRow> = { status: 'empty' };

/** The ticker of one of the coin's markets: the venue's own price while its door is on, our own book's otherwise. */
export function useCoinTicker(symbol: string): Loadable<TickerRow> {
  const venue = useContext(VenuePrices);
  const env = useDataEnv();
  const venueOn = venue !== null;
  const own = useSource(useMemo(() => (venueOn ? constantSource(OFF) : tickerSource(env, symbol)), [env, symbol, venueOn]));
  return venue ? venueTickerOf(venue, symbol) : own;
}

/** The tickers of several of the coin's markets side by side, from the same place `useCoinTicker` reads. */
export function useVenueTickerStates(symbols: readonly string[]): Readonly<Record<string, Loadable<TickerRow>>> | null {
  const venue = useContext(VenuePrices);
  const key = symbols.join(',');
  return useMemo(
    () => (venue ? Object.fromEntries((key ? key.split(',') : []).map((symbol) => [symbol, venueTickerOf(venue, symbol)])) : null),
    [venue, key],
  );
}

/**
 * The price card's candles from the venue while its door is on: the chart reads the venue's own candles under the venue's
 * chart source, the way the desk's chart does. While that source is read, the chart's placeholder stands.
 */
export function VenueChartScope({ children }: { children: ReactNode }) {
  const read = useVenueChartMarkets();
  if (read.status === 'loading') return <Skeleton shape="chart" />;
  if (read.status !== 'ready') return <>{children}</>;
  return <ChartSourceContext.Provider value={read.data}>{children}</ChartSourceContext.Provider>;
}
