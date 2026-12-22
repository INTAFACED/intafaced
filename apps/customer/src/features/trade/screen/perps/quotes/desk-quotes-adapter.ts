import { marketsQuotesResponse } from '@intafaced/contracts/desk-api-routes.generated';
import { marketDataFrameSchema, type MarketDataFrame } from '@intafaced/contracts/desk-api-streams.generated';
import {
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketStates,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import type { z } from 'zod';
import type { ApiResult } from '../../../../../shared/api';
import type { LiveMarket, LiveUpdate } from '../../../venue/live-market';

export type DeskQuotes = z.infer<typeof marketsQuotesResponse>;

export interface DeskQuotesBackend {
  readonly tickers: (signal?: AbortSignal) => Promise<ApiResult<VenueTickersRead>>;
  readonly marketStates: (signal?: AbortSignal) => Promise<ApiResult<VenueMarketStates>>;
  readonly live: LiveMarket;
}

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

export type MarketStatuses = {
  readonly value: { readonly markets: readonly { readonly symbol: string; readonly status?: string | null }[] };
};

export function quotesFromVenue(tickers: VenueTickersRead, states: MarketStatuses | null, symbols: readonly string[]): DeskQuotes {
  const status = new Map((states?.value.markets ?? []).map((m) => [m.symbol, m.status ?? null]));
  const quotes = symbols.flatMap((symbol) => {
    const t = tickers.value[symbol];
    if (!t) return [];
    const last = t.last ?? t.mark ?? null;
    const s = status.get(symbol) ?? null;
    return [
      {
        ask: t.ask,
        bid: t.bid,
        last,
        price24hAgo: t.open ?? null,
        symbol,
        halted: s === null ? null : s === 'halted',
        traded: last !== null,
        asOf: tickers.asOf,
        marketId: symbol,
        status: s,
      },
    ];
  });
  return marketsQuotesResponse.parse({ quotes });
}

function framesFromLive(symbol: string, update: LiveUpdate, interval?: string): MarketDataFrame[] {
  if (update.ch === 'marks') return [];
  const frames: unknown[] =
    update.ch === 'book'
      ? [
          {
            kind: 'quote',
            symbol,
            time: update.at,
            bid: update.bids[0]?.[0] ?? null,
            bidSize: update.bids[0]?.[1] ?? null,
            ask: update.asks[0]?.[0] ?? null,
            askSize: update.asks[0]?.[1] ?? null,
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
              tradeCount: null,
            },
          ];
  return frames.map((f) => marketDataFrameSchema.parse(f));
}

export async function readDeskQuotes(
  backend: DeskQuotesBackend,
  symbols: readonly string[],
  signal?: AbortSignal,
): Promise<ApiResult<DeskQuotes>> {
  const [tickers, states] = await Promise.all([backend.tickers(signal), backend.marketStates(signal)]);
  if (!tickers.ok) return tickers;
  return { ok: true, data: quotesFromVenue(tickers.data, states.ok ? states.data : null, symbols) };
}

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
