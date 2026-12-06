/**
 * The desk chart's data status (J-charts-desk-02): the Charts room's one rule (`charts/data-status.ts`), fed from what the
 * desk already reads. The candles are the venue's shared read: a read the stream feeds is current however quiet the
 * market; otherwise it is as current as the last answer this device saw, so a read that keeps failing turns stale and,
 * once the shared read drops its last answer, down. The market's state is the venue's own and our listing's, as the desk
 * read them (`venueStatusInputs`, the room's). The TEST mark stays the desk's own (`TestMark`).
 */
import { useRef } from 'react';
import type { Candle, Loadable } from '../../../data/types';
import { dataStatus, tradeRefusal, type DataStatus, type TradeRefusal } from '../../charts/data-status';
import type { VenueChartMarket } from '@intafaced/contracts/trade-venue-door';
import { venueStatusInputs } from '../../charts/venue-charts';
import { rememberLastTrade, useServerClock } from '../../charts/market-state';
import { useChartOwnerCounts } from '../../charts/owner-values';
import { CANDLE_POLL_MS } from '../chart/candles';

/** The candles as the status reads them: loading, failed, empty, or drawn with the time this device last saw them current. */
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

/** This device's time when the read's `asOf` last changed: a new answer, even one that reads the same as the last. */
export function useSeenAt(asOf: string | null): number | null {
  const seen = useRef<{ asOf: string; at: number } | null>(null);
  if (asOf !== null && asOf !== seen.current?.asOf) seen.current = { asOf, at: Date.now() };
  return seen.current?.at ?? null;
}

/** The refusals that stop the chart's own order entry: the market is halted or not open. */
const STOPS: ReadonlySet<TradeRefusal> = new Set<TradeRefusal>(['halted', 'book_halted', 'not_open']);

export function useDeskDataStatus({
  market,
  feed,
  now,
}: {
  /** The desk's own read of the market: the venue's trading state and our listing's routing. */
  market: VenueChartMarket;
  feed: Loadable<Candle[]>;
  now: number;
}): { status: DataStatus; stop: { code: TradeRefusal; state: string | null } | null } {
  const serverClock = useServerClock();
  const owner = useChartOwnerCounts();
  const symbol = market.symbol;
  const { lifecycle, bookHalt, lastTrade } = venueStatusInputs(
    { kind: 'venue', venueId: '', venueName: '', test: false, intervals: [], asOf: 0, markets: [market] },
    symbol,
    feed,
    now,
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
    pollIntervalMs: CANDLE_POLL_MS,
  });
  const refusal = tradeRefusal(lifecycle, bookHalt, now);
  return { status, stop: refusal && STOPS.has(refusal.code) ? refusal : null };
}
