import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../data/types';
import { dataStatus } from '../../charts/data-status';
import { CANDLE_POLL_MS } from '../chart/candles';
import { deskFeed } from './desk-data-status';

const NOW = 1_800_000_000_000;
const BAR: Candle = { t: NOW - 60_000, o: '1', h: '1', l: '1', c: '1', v: '1', filled: false };
const retry = () => undefined;

/** The chip the room's rule gives the desk's feed alone, on an open market whose owner values are blank. */
const chipOf = (feed: ReturnType<typeof deskFeed>) =>
  dataStatus({
    now: NOW,
    serverClock: { status: 'ready', data: 0, asOf: NOW },
    owner: { status: 'ready', data: { dataClass: null, delayedBoundarySeconds: null, staleAgeSeconds: null }, asOf: NOW },
    lifecycle: { status: 'ready', data: { state: 'OPEN', effectiveAt: null, evidenceRefs: [] }, asOf: NOW },
    bookHalt: { status: 'ready', data: { halted: false, venueHalted: false, haltedSinceMs: null, venueHaltedSinceMs: null }, asOf: NOW },
    candles: feed,
    lastTrade: { status: 'ready', data: BAR.t, asOf: NOW },
    pollIntervalMs: CANDLE_POLL_MS,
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
});
