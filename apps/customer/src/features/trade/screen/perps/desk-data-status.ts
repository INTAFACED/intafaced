import { useRef } from 'react';
import type { Candle, Loadable } from '../../../../data/types';
import { dataStatus, tradeRefusal, type DataStatus, type TradeRefusal } from '../../../charts';
import type { VenueMarket } from '@intafaced/contracts/trade-venue-door';
import { venueStatusInputs } from '../../../charts';
import { rememberLastTrade, useServerClock } from '../../../charts';
import { useChartOwnerCounts } from '../../../charts';
import { CANDLE_POLL_MS } from '../chart/candles';

export function deskFeed(
  bars: readonly Candle[] | null,
  failed: boolean,
  live: boolean,
  seenAt: number | null,
  now: number,
  retry: () => void,
): Loadable<Candle[]> {
  if (bars === null) return failed ? { status: 'error', retry } : { status: 'loading' };
  if (bars.length === 0) return { status: 'empty' };
  return { status: 'ready', data: [...bars], asOf: live ? now : (seenAt ?? now) };
}

export function useSeenAt(asOf: string | null): number | null {
  const seen = useRef<{ asOf: string; at: number } | null>(null);
  if (asOf !== null && asOf !== seen.current?.asOf) seen.current = { asOf, at: Date.now() };
  return seen.current?.at ?? null;
}

const STOPS: ReadonlySet<TradeRefusal> = new Set<TradeRefusal>(['halted', 'book_halted', 'not_open']);

export function useDeskDataStatus({
  market,
  feed,
  now,
  newestTradeMs = null,
  asOf = 0,
}: {
  market: VenueMarket;
  feed: Loadable<Candle[]>;
  now: number;
  newestTradeMs?: number | null;
  /** When the venue's market read was taken (epoch ms), which a halt is told as of; 0 while unread. */
  asOf?: number;
}): { status: DataStatus; stop: { code: TradeRefusal; state: string | null } | null } {
  const serverClock = useServerClock();
  const owner = useChartOwnerCounts();
  const symbol = market.symbol;
  const priced = market.feed.known ? { state: market.feed.value.state, lastUpdateAt: market.feed.value.lastOracleUpdateAt } : null;
  const { lifecycle, bookHalt, lastTrade, feedStoppedAtMs } = venueStatusInputs(
    { kind: 'venue', venueId: '', venueName: '', test: false, intervals: [], asOf, markets: [{ ...market, feed: priced }] },
    symbol,
    feed,
    now,
    newestTradeMs,
  );
  const lastTradeSeenMs = rememberLastTrade(symbol, lastTrade);
  const status = dataStatus({
    now,
    serverClock,
    owner,
    lifecycle,
    bookHalt,
    candles: feed,
    lastTrade,
    lastTradeSeenMs,
    feedStoppedAtMs,
    pollIntervalMs: CANDLE_POLL_MS,
  });
  const refusal = tradeRefusal(lifecycle, bookHalt, now);
  return { status, stop: refusal && STOPS.has(refusal.code) ? refusal : null };
}
