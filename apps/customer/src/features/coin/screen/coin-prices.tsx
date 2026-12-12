import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Fail, Skel } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { Problem } from './parts';
import {
  ChartSourceContext,
  constantSource,
  refusalCopy,
  tickerSource,
  useDataEnv,
  useSource,
  useVenueChartMarkets,
  type Loadable,
  type TickerRow,
} from './deps';

const VENUE_DOOR_OFF = 'trade.user_venue_off';

type Prices = Loadable<Readonly<Record<string, TickerRow>>>;

const VenuePrices = createContext<Prices | null>(null);

export function CoinPrices({ venue, children }: { venue: Prices | null; children: ReactNode }) {
  return <VenuePrices.Provider value={venue}>{children}</VenuePrices.Provider>;
}

function venueTickerOf(prices: Prices, symbol: string): Loadable<TickerRow> {
  if (prices.status !== 'ready') return prices as Loadable<never>;
  const row = prices.data[symbol];
  return row ? { status: 'ready', data: row, asOf: prices.asOf } : { status: 'empty' };
}

const OFF: Loadable<TickerRow> = { status: 'empty' };

export function useCoinTicker(symbol: string): Loadable<TickerRow> {
  const venue = useContext(VenuePrices);
  const env = useDataEnv();
  const venueOn = venue !== null;
  const own = useSource(useMemo(() => (venueOn ? constantSource(OFF) : tickerSource(env, symbol)), [env, symbol, venueOn]));
  return venue ? venueTickerOf(venue, symbol) : own;
}

export function useVenueTickerStates(symbols: readonly string[]): Readonly<Record<string, Loadable<TickerRow>>> | null {
  const venue = useContext(VenuePrices);
  const key = symbols.join(',');
  return useMemo(
    () => (venue ? Object.fromEntries((key ? key.split(',') : []).map((symbol) => [symbol, venueTickerOf(venue, symbol)])) : null),
    [venue, key],
  );
}

export function VenueChartScope({ children }: { children: ReactNode }) {
  const { t } = coinCopy.useCopy();
  const read = useVenueChartMarkets();
  if (read.status === 'loading')
    return (
      <section className="app-panel coin-hero" aria-busy="true">
        <Skel rows={3} label={t('Loading the chart')} />
      </section>
    );
  if (read.status !== 'ready')
    return (
      <section data-testid="coin-chart-problem" className="app-panel coin-hero">
        {read.status === 'error' ? (
          <Problem load={read} title={t('Couldn’t load the chart')} />
        ) : (
          <div data-kind="refused">
            <Fail name={t('Couldn’t load the chart')} sub={refusalCopy(VENUE_DOOR_OFF).body} />
          </div>
        )}
      </section>
    );
  return <ChartSourceContext.Provider value={read.data}>{children}</ChartSourceContext.Provider>;
}
