import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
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

const VENUE_TICKERS = 'venue-tickers';

function venueTickerOf(prices: Prices, symbol: string, retry: () => void): Loadable<TickerRow> {
  if (prices.status === 'empty') return { status: 'error', retry };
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
  const retry = useCallback(() => env.poller.refresh(VENUE_TICKERS), [env]);
  return useMemo(() => (venue ? venueTickerOf(venue, symbol, retry) : own), [venue, symbol, retry, own]);
}

export function useVenueTickerStates(symbols: readonly string[]): Readonly<Record<string, Loadable<TickerRow>>> | null {
  const venue = useContext(VenuePrices);
  const env = useDataEnv();
  const key = symbols.join(',');
  return useMemo(() => {
    if (!venue) return null;
    const retry = () => env.poller.refresh(VENUE_TICKERS);
    return Object.fromEntries((key ? key.split(',') : []).map((symbol) => [symbol, venueTickerOf(venue, symbol, retry)]));
  }, [venue, key, env]);
}

export function VenueChartScope({ head, children }: { head: ReactNode; children: ReactNode }) {
  const { t } = coinCopy.useCopy();
  const read = useVenueChartMarkets();
  if (read.status === 'loading')
    return (
      <section className="app-panel app-heropanel" aria-busy="true">
        <div className="app-balance">{head}</div>
        <div className="app-chartwrap">
          <Skel rows={3} label={t('Loading the chart')} />
        </div>
      </section>
    );
  if (read.status !== 'ready')
    return (
      <section data-testid="coin-chart-problem" className="app-panel app-heropanel">
        <div className="app-balance">{head}</div>
        <div style={{ gridColumn: '1 / -1' }}>
          {read.status === 'error' ? (
            <Problem load={read} title={t('Couldn’t load the chart')} />
          ) : (
            <div data-kind="refused">
              <Fail name={t('Couldn’t load the chart')} sub={refusalCopy(VENUE_DOOR_OFF).body} />
            </div>
          )}
        </div>
      </section>
    );
  return <ChartSourceContext.Provider value={read.data}>{children}</ChartSourceContext.Provider>;
}
