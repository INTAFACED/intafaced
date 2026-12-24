import { useMemo } from 'react';
import { useDataEnv, useMarkets, useSource, useTickers } from './hooks';
import { tickerSource, type IntervalOption } from './queries';
import type { Loadable, MarketRow, TickerRow } from './types';
import {
  onDesk,
  useVenueMarketStates,
  useVenueMarketStatesIf,
  useVenueTickers,
  useVenueTickersIf,
  venueDoorOff,
  venueMarketRow,
  venueTickerRow,
  venueTickerSource,
  type VenueMarketStates,
  type VenueTickersRead,
} from './venue-market-states';

type Markets = Loadable<MarketRow[]>;
type Tickers = Loadable<Record<string, TickerRow>>;

export interface MarketCatalogue {
  markets: Markets;
  tickers: Tickers;
  perpetuals: Markets;
  source: 'venue' | 'own';
}

export function venuePrices(read: Loadable<VenueTickersRead>): Tickers {
  if (read.status !== 'ready') return read as Tickers;
  const rows = Object.values(read.data.value).map(venueTickerRow);
  return rows.length === 0
    ? { status: 'empty' }
    : { status: 'ready', asOf: read.asOf, data: Object.fromEntries(rows.map((r) => [r.symbol, r])) };
}

/** The same prices as the trade desk counts them ({@link onDesk}). */
export function deskPrices(read: Loadable<VenueTickersRead>): Tickers {
  const prices = venuePrices(read);
  if (prices.status !== 'ready') return prices;
  return { ...prices, data: Object.fromEntries(Object.values(prices.data).map((row) => [row.symbol, onDesk(row)])) };
}

export function pickSource(
  venue: Loadable<VenueMarketStates>,
  own: Markets,
  ownTickers: Tickers,
  venueTickers: Loadable<VenueTickersRead>,
): MarketCatalogue {
  if (venueDoorOff(venue)) return { markets: own, tickers: ownTickers, perpetuals: { status: 'empty' }, source: 'own' };
  if (venue.status !== 'ready')
    return { markets: venue as Markets, tickers: { status: 'empty' }, perpetuals: venue as Markets, source: 'venue' };
  const listed = (kind: string): Markets => {
    const rows = venue.data.value.markets.filter((m) => m.kind === kind).map(venueMarketRow);
    return rows.length === 0 ? { status: 'empty' } : { status: 'ready', data: rows, asOf: venue.asOf };
  };
  return {
    markets: listed('spot'),
    perpetuals: listed('perpetual'),
    tickers: venuePrices(venueTickers),
    source: 'venue',
  };
}

export function useMarketCatalogue(options: IntervalOption = {}): MarketCatalogue {
  const venue = useVenueMarketStates();
  const venueTickers = useVenueTickers();
  const needOwn = venueDoorOff(venue);
  const own = useMarkets({ includeClosed: true, enabled: needOwn });
  const ownTickers = useTickers({ ...options, enabled: needOwn });
  return useMemo(() => pickSource(venue, own, ownTickers, venueTickers), [venue, own, ownTickers, venueTickers]);
}

export function listedCount({ markets, perpetuals }: Pick<MarketCatalogue, 'markets' | 'perpetuals'>): number {
  const spot =
    markets.status === 'ready'
      ? markets.data.filter((m) => m.orderable || m.listing === 'upcoming' || m.listing === 'delisting').length
      : 0;
  return spot + (perpetuals.status === 'ready' ? perpetuals.data.length : 0);
}

export function venueSpotMarkets({ markets, source }: Pick<MarketCatalogue, 'markets' | 'source'>): MarketRow[] {
  return source === 'venue' && markets.status === 'ready' ? markets.data.filter((m) => m.orderable) : [];
}

export function openSpot({ markets, tickers }: Pick<MarketCatalogue, 'markets' | 'tickers'>): Pick<MarketCatalogue, 'markets' | 'tickers'> {
  if (markets.status !== 'ready') return { markets, tickers };
  const open = markets.data.filter((m) => m.orderable);
  return { markets: open.length === 0 ? { status: 'empty' } : { ...markets, data: open }, tickers };
}

export interface FormMarkets {
  markets: Markets;
  venue: boolean;
}

function formMarkets(signedIn: boolean, own: Markets, catalogue: MarketCatalogue): FormMarkets {
  if (signedIn || catalogue.source === 'own') return { markets: own, venue: false };
  return { markets: openSpot(catalogue).markets, venue: true };
}

/** External: What a Buy, Sell or Convert form can price. A visitor prices the venue's open coins before signing in. */
export function useFormMarkets(): FormMarkets {
  const { userId } = useDataEnv();
  const visitor = userId === null;
  const own = useMarkets();
  const venue = useVenueMarketStatesIf(visitor);
  const venueTickers = useVenueTickersIf(visitor);
  return useMemo(
    () => formMarkets(!visitor, own, pickSource(venue, own, { status: 'empty' }, venueTickers)),
    [visitor, own, venue, venueTickers],
  );
}

export function useMarketTicker({ symbol, venue }: Pick<MarketRow, 'symbol' | 'venue'>): Loadable<TickerRow> {
  const env = useDataEnv();
  return useSource(useMemo(() => (venue ? venueTickerSource(env, symbol) : tickerSource(env, symbol)), [env, symbol, venue]));
}

export function everyMarket({ markets, perpetuals }: Pick<MarketCatalogue, 'markets' | 'perpetuals'>): Markets {
  if (markets.status === 'loading' || perpetuals.status === 'loading') return { status: 'loading' };
  const spot = markets.status === 'ready' ? markets.data : [];
  const perps = perpetuals.status === 'ready' ? perpetuals.data : [];
  if (spot.length + perps.length > 0) {
    const asOf = markets.status === 'ready' ? markets.asOf : perpetuals.status === 'ready' ? perpetuals.asOf : 0;
    return { status: 'ready', data: [...spot, ...perps], asOf };
  }
  return markets.status === 'empty' ? perpetuals : markets;
}
