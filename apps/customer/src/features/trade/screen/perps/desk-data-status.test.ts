import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { dataStatus, venueStatusInputs } from '../../../charts';
import { CANDLE_POLL_MS } from '../chart/candles';
import { deskFeed } from './desk-data-status';

const NOW = 1_800_000_000_000;
const BAR: Candle = { t: NOW - 60_000, o: '1', h: '1', l: '1', c: '1', v: '1', filled: false };
const retry = () => undefined;

const chipOf = (
  feed: ReturnType<typeof deskFeed>,
  lastTradeMs: number | null = BAR.t,
  over: Partial<Parameters<typeof dataStatus>[0]> = {},
) =>
  dataStatus({
    now: NOW,
    serverClock: { status: 'ready', data: 0, asOf: NOW },
    owner: { status: 'ready', data: { dataClass: null, delayedBoundarySeconds: null, staleAgeSeconds: null }, asOf: NOW },
    lifecycle: { status: 'ready', data: { state: 'OPEN', effectiveAt: null, evidenceRefs: [] }, asOf: NOW },
    bookHalt: { status: 'ready', data: { halted: false, venueHalted: false, haltedSinceMs: null, venueHaltedSinceMs: null }, asOf: NOW },
    candles: feed,
    lastTrade: { status: 'ready', data: lastTradeMs, asOf: NOW },
    pollIntervalMs: CANDLE_POLL_MS,
    ...over,
  });

describe('the desk chart feed as the data status reads it (J-charts-desk-02 #4)', () => {
  it('is loading before any answer, and down once a read failed with nothing held', () => {
    expect(deskFeed(null, false, false, null, NOW, retry).status).toBe('loading');
    expect(deskFeed(null, true, false, null, NOW, retry).status).toBe('error');
    expect(chipOf(deskFeed(null, true, false, null, NOW, retry)).chip).toBe('down');
  });

  it('reads no data when the venue answered no candles', () => {
    expect(chipOf(deskFeed([], false, false, NOW, NOW, retry)).chip).toBe('no_data');
  });

  it('is current while answers keep coming, and stale once none came for two polls', () => {
    expect(chipOf(deskFeed([BAR], false, false, NOW - 1_000, NOW, retry)).feed).toBe('connected');
    const quiet = deskFeed([BAR], true, false, NOW - 2 * CANDLE_POLL_MS - 1_000, NOW, retry);
    expect(chipOf(quiet)).toMatchObject({ chip: 'stale', staleBy: 'feed' });
  });

  it('is current while the stream feeds the read, however long since the last polled answer', () => {
    const streamed = deskFeed([BAR], false, true, NOW - 10 * CANDLE_POLL_MS, NOW, retry);
    expect(streamed).toMatchObject({ status: 'ready', asOf: NOW });
    expect(chipOf(streamed).feed).toBe('connected');
  });

  // Catches: the chip never reading stale by age, or judging the trade's age on the client clock instead of the server's (#15153); both are plain numbers and no test set an owner stale age or a clock offset.
  it('reads stale once the newest trade is past the owner stale age on the server clock', () => {
    const feed = deskFeed([BAR], false, true, NOW, NOW, retry);
    const status = chipOf(feed, NOW - 30_000, {
      serverClock: { status: 'ready', data: 60_000, asOf: NOW },
      owner: { status: 'ready', data: { dataClass: 'real_time', delayedBoundarySeconds: 15, staleAgeSeconds: 60 }, asOf: NOW },
    });
    expect(status).toMatchObject({ chip: 'stale', staleBy: 'age', ageSeconds: 90 });
  });
});

describe('the chart head counts the last trade from the tape, not the bar', () => {
  const venue = { kind: 'venue', venueId: '', venueName: '', test: false, intervals: [], asOf: 0, markets: [] } as const;

  // Catches: the chart head counting the last trade from the newest bar's open again; the bar's open and a print's time are both numbers, so types and existing tests pass it.
  it('reads 1 s ago for a 5m bar opened 4 min ago and a trade 1 s ago', () => {
    const feed = deskFeed([{ ...BAR, t: NOW - 240_000 }], false, true, NOW, NOW, retry);
    const { lastTrade } = venueStatusInputs(venue, 'BTC-PERP', feed, NOW, NOW - 1_000);
    expect(lastTrade).toMatchObject({ status: 'ready', data: NOW - 1_000 });
    expect(chipOf(feed, lastTrade.status === 'ready' ? lastTrade.data : null)).toMatchObject({ ageSeconds: 1 });
  });

  // Catches: the last trade going blank (no age, tick unread) while the tape's first read is still out; nothing typed tells a null tape from no trades.
  it('keeps the bar as the last trade while no tape has been read', () => {
    const feed = deskFeed([BAR], false, true, NOW, NOW, retry);
    expect(venueStatusInputs(venue, 'BTC-PERP', feed, NOW, null).lastTrade).toMatchObject({ data: BAR.t });
  });
});
