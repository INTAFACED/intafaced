import { useMemo } from 'react';
import { useMarkets, useTickers } from './hooks';
import type { IntervalOption } from './queries';
import type { Loadable, MarketRow, TickerRow } from './types';
import {
  useVenueMarketStates,
  useVenueTickers,
  venueDoorOff,
  venueMarketRow,
  venueTickerRow,
  type VenueMarketStates,
  type VenueTickersRead,
} from './venue-market-states';

type Markets = Loadable<MarketRow[]>;
type Tickers = Loadable<Record<string, TickerRow>>;

/** The markets every room lists and the prices beside them, and whose they are. */
export interface MarketCatalogue {
  markets: Markets;
  tickers: Tickers;
  /**
   * The venue's listed perpetuals (gold and stocks are listed only as perpetuals), priced from `tickers` under their own
   * symbols. Empty where the door is off: our own book lists no perpetuals.
   */
  perpetuals: Markets;
  /** `venue` while the venue door is on here (its markets, its prices), `own` where it is off (today's reads). */
  source: 'venue' | 'own';
}

/**
 * The venue's prices on its listed spot markets: its own read's loading, refusal or failure stands as it is (a row then
 * shows no price), and never our own book's prices in its place.
 */
export function venuePrices(read: Loadable<VenueTickersRead>): Tickers {
  if (read.status !== 'ready') return read as Tickers;
  const rows = Object.values(read.data.value).map(venueTickerRow);
  return rows.length === 0
    ? { status: 'empty' }
    : { status: 'ready', asOf: read.asOf, data: Object.fromEntries(rows.map((r) => [r.symbol, r])) };
}

/**
 * The venue's markets while its read answers (its spot markets, each with the venue's own prices), today's read where
 * the venue door is off here, and the venue read's own loading, refusal or failure otherwise: a venue that does not
 * answer is never stood in for by our own book.
 */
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

/**
 * The one markets catalogue: every room that lists markets or their prices (Markets, Home, Home Pro) reads this, so
 * with the venue on they all show the venue's markets at the venue's prices, and with it off they all show today's.
 * Closed and paused markets are included; a room that shows only orderable ones filters on `orderable`.
 */
export function useMarketCatalogue(options: IntervalOption = {}): MarketCatalogue {
  const own = useMarkets({ includeClosed: true });
  const ownTickers = useTickers(options);
  const venue = useVenueMarketStates();
  const venueTickers = useVenueTickers();
  return useMemo(() => pickSource(venue, own, ownTickers, venueTickers), [venue, own, ownTickers, venueTickers]);
}

/**
 * How many markets the catalogue lists to trade, the one number Home's "All N markets" and Markets' own count show:
 * every spot market that is open or announced (upcoming, or delisting on a date), and every perpetual. A paused or
 * delisted spot market is not counted.
 */
export function listedCount({ markets, perpetuals }: Pick<MarketCatalogue, 'markets' | 'perpetuals'>): number {
  const spot =
    markets.status === 'ready'
      ? markets.data.filter((m) => m.orderable || m.listing === 'upcoming' || m.listing === 'delisting').length
      : 0;
  return spot + (perpetuals.status === 'ready' ? perpetuals.data.length : 0);
}

/** The venue's spot markets that take an order now; none where the catalogue is our own book's. */
export function venueSpotMarkets({ markets, source }: Pick<MarketCatalogue, 'markets' | 'source'>): MarketRow[] {
  return source === 'venue' && markets.status === 'ready' ? markets.data.filter((m) => m.orderable) : [];
}

/**
 * The spot markets that take an order now, with their prices: the venue's while its door is on here, our own book's where
 * it is off, and the venue read's own loading, refusal or failure otherwise (what the Screener's Spot view screens,
 * intafaced issue 13383).
 */
export function openSpot({ markets, tickers }: Pick<MarketCatalogue, 'markets' | 'tickers'>): Pick<MarketCatalogue, 'markets' | 'tickers'> {
  if (markets.status !== 'ready') return { markets, tickers };
  const open = markets.data.filter((m) => m.orderable);
  return { markets: open.length === 0 ? { status: 'empty' } : { ...markets, data: open }, tickers };
}

/**
 * Every market the catalogue lists, spot then perpetual, as one read: what a room that finds or keeps any market reads (the
 * header search, a chart watchlist), so a perpetual the Markets room lists is found and kept there too (intafaced issue 12318).
 * Loading while either read is; a refusal or failure stands for itself when nothing else answered.
 */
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
