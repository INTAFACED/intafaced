/**
 * The desk contract's quotes slice, on our back end: the one adapter between what our services answer today and what
 * the desk contract types (`@intafaced/contracts/desk-api-*`).
 *
 * - REST `markets.quotes` (GET /desk/v1/markets/quotes): from svc-trade's public `GET /venue/tickers` (the venue's book
 *   and tape) and `GET /venue/market-states` (each market's trading status).
 * - WebSocket market data: from svc-ws's multiplexed door (`/ws/stream`) through the tab's one live market: a book
 *   update becomes a `quote` frame, each venue print a `trade` frame, a candle a `candle` frame.
 *
 * Every answer is parsed by the contract before a screen sees it, so a field the contract marks absent is null here
 * and a field it sources carries our value or nothing at all.
 */
import { marketsQuotesResponse } from '@intafaced/contracts/desk-api-routes.generated';
import { marketDataFrameSchema, type MarketDataFrame } from '@intafaced/contracts/desk-api-streams.generated';
import {
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketStates,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import type { z } from 'zod';
import type { ApiResult } from '../../../../shared/api';
import type { LiveMarket, LiveUpdate } from '../../../../features/trade/venue/live-market';

export type DeskQuotes = z.infer<typeof marketsQuotesResponse>;
export type DeskQuote = DeskQuotes['results'][number];

/** What the adapter reads from our back end. */
export interface DeskQuotesBackend {
  readonly tickers: (signal?: AbortSignal) => Promise<ApiResult<VenueTickersRead>>;
  readonly marketStates: (signal?: AbortSignal) => Promise<ApiResult<VenueMarketStates>>;
  readonly live: LiveMarket;
}

/** The back end the app talks to: svc-trade's public venue reads through the API client, svc-ws through the live market. */
export function deskQuotesBackend(
  api: { rest: <T>(path: string, schema: z.ZodType<T>, options?: { signal?: AbortSignal }) => Promise<ApiResult<T>> },
  live: LiveMarket,
): DeskQuotesBackend {
  return {
    tickers: (signal) => api.rest('/venue/tickers', venueTickersReadSchema, { signal }),
    marketStates: (signal) => api.rest('/venue/market-states', venueMarketStatesSchema, { signal }),
    live,
  };
}

/** The part of svc-trade's market states the quotes read: each market's trading status. */
export type MarketStatuses = {
  readonly value: { readonly markets: readonly { readonly symbol: string; readonly status?: string | null }[] };
};

/** The contract's `markets.quotes` answer for `symbols`, from our two reads (market states optional: null fields without them). */
export function quotesFromVenue(tickers: VenueTickersRead, states: MarketStatuses | null, symbols: readonly string[]): DeskQuotes {
  const status = new Map((states?.value.markets ?? []).map((m) => [m.symbol, m.status ?? null]));
  const results = symbols.flatMap((symbol) => {
    const t = tickers.value[symbol];
    if (!t) return [];
    const last = t.last ?? t.mark ?? null;
    const s = status.get(symbol) ?? null;
    return [
      {
        askPrice: t.ask,
        askSize: null,
        venueAskTime: null,
        bidPrice: t.bid,
        bidSize: null,
        venueBidTime: null,
        lastTradePrice: last,
        venueLastTradeTime: null,
        lastExtendedHoursTradePrice: null,
        lastNonRegTradePrice: null,
        venueLastNonRegTradeTime: null,
        previousClose: t.open ?? null,
        adjustedPreviousClose: null,
        previousCloseDate: null,
        symbol,
        tradingHalted: s === null ? null : s === 'halted',
        hasTraded: last !== null,
        lastTradePriceSource: null,
        lastNonRegTradePriceSource: null,
        updatedAt: tickers.asOf,
        instrument: null,
        instrumentId: symbol,
        state: s,
      },
    ];
  });
  return marketsQuotesResponse.parse({ results });
}

/** One live update from svc-ws as the contract's market-data frames (none for an update the contract has no frame for). */
export function framesFromLive(symbol: string, update: LiveUpdate, interval?: string): MarketDataFrame[] {
  const frames: unknown[] =
    update.ch === 'book'
      ? [
          {
            kind: 'quote',
            symbol,
            time: update.at,
            bidPrice: update.bids[0]?.[0] ?? null,
            bidSize: update.bids[0]?.[1] ?? null,
            askPrice: update.asks[0]?.[0] ?? null,
            askSize: update.asks[0]?.[1] ?? null,
            lastTradePrice: null,
            previousClose: null,
            volume: null,
          },
        ]
      : update.ch === 'trades'
        ? update.prints.map((p) => ({
            kind: 'trade',
            symbol,
            tradeId: p.tradeId,
            time: Date.parse(p.tradedAt),
            price: p.price,
            size: p.amount,
            side: p.takerSide,
            extendedHours: null,
          }))
        : [
            {
              kind: 'candle',
              symbol,
              interval: interval ?? '',
              time: update.candle.t,
              open: update.candle.o,
              high: update.candle.h,
              low: update.candle.l,
              close: update.candle.c,
              volume: update.candle.v,
              vwap: null,
              count: null,
            },
          ];
  return frames.map((f) => marketDataFrameSchema.parse(f));
}

/** GET markets.quotes through the adapter: the tickers read must answer; the market states only add status. */
export async function readDeskQuotes(
  backend: DeskQuotesBackend,
  symbols: readonly string[],
  signal?: AbortSignal,
): Promise<ApiResult<DeskQuotes>> {
  const [tickers, states] = await Promise.all([backend.tickers(signal), backend.marketStates(signal)]);
  if (!tickers.ok) return tickers;
  return { ok: true, data: quotesFromVenue(tickers.data, states.ok ? states.data : null, symbols) };
}

/**
 * Market data for `symbols` through the adapter: each market's book and trades on svc-ws, told as contract frames.
 * `down(symbol)` when a market's stream is lost (the panel keeps its last figures and says so). Returns the stop.
 */
export function watchDeskQuotes(
  backend: DeskQuotesBackend,
  symbols: readonly string[],
  tell: (frame: MarketDataFrame) => void,
  down: (symbol: string) => void,
): () => void {
  const stops = symbols.flatMap((symbol) =>
    (['book', 'trades'] as const).map((ch) =>
      backend.live.watch(
        { ch, market: symbol },
        {
          update: (update) => {
            for (const frame of framesFromLive(symbol, update)) tell(frame);
          },
          down: () => down(symbol),
        },
      ),
    ),
  );
  return () => {
    for (const stop of stops) stop();
  };
}
