import { useMemo } from 'react';
import { useVenueTickers, venuePrices, type Loadable, type MarketRow as ListedMarket, type TickerRow } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { useFreshAsOf, useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/venue-words';
import { useScreenMarkets } from '../../screener/reads';
import type { VenueFigures } from '../../screener/model';
import { hourlyFunding, rowOf } from './markets-logic';
import { dayMove } from './quotes/desk-quotes-state';

const MARKETS_MS = 5_000;

export interface Universe {
  markets: readonly ListedMarket[];
  tickers: Readonly<Record<string, TickerRow>> | undefined;
  figures: VenueFigures;
  marketsRead: 'loading' | 'ready' | 'empty' | 'failed';
  pricesRead: 'loading' | 'ready' | 'failed';
  source: 'own' | 'venue';
  pricesAt: number | null;
  volumesAt: number | null;
  retry: (() => void) | null;
}

const listed = (m: VenueMarket): ListedMarket => ({
  symbol: m.symbol,
  base: m.baseAsset,
  quote: m.quoteAsset,
  orderable: true,
  tickSize: m.tickSize,
  lotSize: m.lotSize,
  priceSignificantFigures: m.priceSignificantFigures ?? null,
  minAmount: null,
  listedAt: null,
});

const UNPRICED: Omit<TickerRow, 'symbol'> = {
  last: null,
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
};

export function atMark(market: VenueMarket, read: TickerRow | undefined): TickerRow {
  const ticker = read ?? { symbol: market.symbol, ...UNPRICED };
  if (!market.mark.known) return ticker;
  const last = market.mark.value;
  const move = dayMove({ last, price24hAgo: ticker.open24h });
  return { ...ticker, last, ...(move ? { change24h: move.change, changePct24h: move.ratio } : {}) };
}

const retryOf = (...reads: readonly Loadable<unknown>[]): (() => void) | null => {
  const failed = reads.flatMap((read) => (read.status === 'error' ? [read.retry] : []));
  return failed.length === 0 ? null : () => failed.forEach((retry) => retry());
};

const timeOf = (stamped: string | null | undefined): number | null => {
  const at = stamped ? Date.parse(stamped) : Number.NaN;
  return Number.isNaN(at) ? null : at;
};

export function usePerpUniverse(perps: readonly VenueMarket[]): Universe {
  const read = useVenueTickers();
  const venue = useVenueApi();
  const listing = useVenueRead((signal) => venue.markets(signal), 'venue-markets', MARKETS_MS);
  const marksAt = useFreshAsOf(listing.data);
  return useMemo(() => {
    const tickers = venuePrices(read);
    const byName = tickers.status === 'ready' ? tickers.data : {};
    const volumesAt = read.status === 'ready' ? (timeOf(read.data.asOf) ?? read.asOf) : null;
    return {
      markets: perps.map(listed),
      tickers: Object.fromEntries(perps.map((m) => [m.symbol, atMark(m, byName[m.symbol])])),
      figures: {
        funding: Object.fromEntries(perps.map((m) => [m.symbol, hourlyFunding(m)])),
        openInterest: Object.fromEntries(perps.map((m) => [m.symbol, rowOf(m.symbol, [m]).openInterest])),
      },
      marketsRead: perps.length === 0 ? 'empty' : 'ready',
      pricesRead: tickers.status === 'loading' ? 'loading' : tickers.status === 'ready' ? 'ready' : 'failed',
      source: 'venue',
      pricesAt: timeOf(marksAt) ?? volumesAt,
      volumesAt,
      retry: retryOf(tickers),
    };
  }, [read, perps, marksAt]);
}

export function useSpotUniverse(): Universe {
  const { markets, tickers, source } = useScreenMarkets('spot');
  const venue = useVenueApi();
  const listing = useVenueRead((signal) => venue.markets(signal), 'venue-markets', MARKETS_MS).data?.value;
  return useMemo((): Universe => {
    const figuresOf = new Map(listing?.map((m) => [m.symbol, m.priceSignificantFigures ?? null]));
    const readAt = tickers.status === 'ready' ? tickers.asOf : null;
    return {
      markets:
        markets.status === 'ready' ? markets.data.map((m) => ({ ...m, priceSignificantFigures: figuresOf.get(m.symbol) ?? null })) : [],
      tickers: tickers.status === 'ready' ? tickers.data : undefined,
      figures: {},
      marketsRead:
        markets.status === 'ready' ? 'ready' : markets.status === 'empty' ? 'empty' : markets.status === 'loading' ? 'loading' : 'failed',
      pricesRead: tickers.status === 'loading' ? 'loading' : tickers.status === 'ready' || tickers.status === 'empty' ? 'ready' : 'failed',
      source,
      pricesAt: readAt,
      volumesAt: readAt,
      retry: retryOf(markets, tickers),
    };
  }, [markets, tickers, source, listing]);
}
