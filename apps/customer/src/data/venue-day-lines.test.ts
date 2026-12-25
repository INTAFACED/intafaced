import { describe, expect, it, vi } from 'vitest';
import {
  DAY_LINE_STEP_MS,
  TRADE_DAY_LINES,
  encodeCompactDayLine,
  type DayLine,
  type DayLines,
} from '@intafaced/contracts/trade-day-lines-procedures';
import { createApiClient } from '../shared/api';
import { createPoller } from './poll';
import type { DataEnv } from './types';
import { decodeDayLinesAnswer, halfHourLinesSource, hourlyDayLine, hourlyDayLines } from './venue-day-lines';

const HOUR = 3_600_000;
const HALF = HOUR / 2;
const NOW = Date.UTC(2026, 11, 24, 10, 20, 0);

describe('exact client-side hourly rollup from 30m lines', () => {
  // Catches: float precision loss on tiny decimals or huge numbers, wrong OHLC aggregation, or wrong 25-hour window cutoff.
  it('aggregates 30m candles into exact 1h OHLCV using BigInt math with zero digit loss', () => {
    const start = Date.UTC(2026, 11, 23, 9, 0, 0);
    const line: DayLine = {
      readAt: new Date(NOW).toISOString(),
      openAt: [
        // 09:00 & 09:30 yesterday are <= readAt - 25h (09:20) so the hour bucket 09:00 must be excluded
        new Date(start).toISOString(),
        new Date(start + HALF).toISOString(),
        // 10:00 & 10:30 yesterday -> included and merged
        new Date(start + HOUR).toISOString(),
        new Date(start + HOUR + HALF).toISOString(),
        // 11:30 yesterday (missing 11:00 half-hour) -> bucketed to 11:00
        new Date(start + 2 * HOUR + HALF).toISOString(),
        // 12:00 & 12:30 yesterday -> extreme huge + tiny decimals + zero
        new Date(start + 3 * HOUR).toISOString(),
        new Date(start + 3 * HOUR + HALF).toISOString(),
      ],
      open: ['1', '2', '0.00001234', '0.0000125', '0', '99999999999999999.000000000000000001', '99999999999999999.5'],
      high: ['3', '4', '0.00001301', '0.00001302', '0.000000000000000001', '99999999999999999.999999999999999999', '99999999999999999.8'],
      low: ['0.5', '1', '0.000012', '0.00001199', '0', '99999999999999999', '99999999999999998.999999999999999999'],
      close: ['2', '3', '0.0000125', '0.00001289', '0', '99999999999999999.5', '99999999999999999.123456789012345678'],
      volume: ['10', '20', '0.000000000000000001', '0.000000000000000002', '0', '100.00001234', '200.00008766'],
    };

    const rolled = hourlyDayLine(line);
    expect(rolled).not.toBeNull();
    expect(rolled?.readAt).toBe(line.readAt);
    expect(rolled?.openAt).toEqual([
      new Date(start + HOUR).toISOString(),
      new Date(start + 2 * HOUR).toISOString(),
      new Date(start + 3 * HOUR).toISOString(),
    ]);
    expect(rolled?.open).toEqual(['0.00001234', '0', '99999999999999999.000000000000000001']);
    expect(rolled?.high).toEqual(['0.00001302', '0.000000000000000001', '99999999999999999.999999999999999999']);
    expect(rolled?.low).toEqual(['0.00001199', '0', '99999999999999998.999999999999999999']);
    expect(rolled?.close).toEqual(['0.00001289', '0', '99999999999999999.123456789012345678']);
    expect(rolled?.volume).toEqual(['0.000000000000000003', '0', '300.0001']);
    // Memoized by object identity
    expect(hourlyDayLine(line)).toBe(rolled);
  });

  // Catches: stale (>2h) 30m lines leaking into hourly consumers that assume candles run up to now.
  it('excludes lines older than 2 hours from derived hourly lines while preserving fresh ones', () => {
    const fresh: DayLine = {
      readAt: new Date(NOW - HOUR).toISOString(),
      openAt: [new Date(NOW - 2 * HOUR).toISOString()],
      open: ['100'],
      high: ['101'],
      low: ['99'],
      close: ['100.5'],
      volume: ['5'],
    };
    const stale: DayLine = { ...fresh, readAt: new Date(NOW - 3 * HOUR).toISOString() };
    const result = hourlyDayLines({ 'BTC-PERP': fresh, 'OLD-PERP': stale }, NOW);
    expect(Object.keys(result)).toEqual(['BTC-PERP']);
    expect(result['BTC-PERP']).toEqual(hourlyDayLine(fresh));
  });

  // Catches: a single >18-decimal legacy symbol throwing inside hourlyDayLine and aborting hourly derivation for all neighbouring markets.
  it('isolates >18-decimal symbols per market without throwing or rounding while preserving neighbouring markets and 30m lines', () => {
    const valid: DayLine = {
      readAt: new Date(NOW).toISOString(),
      openAt: [new Date(NOW - 2 * HALF).toISOString(), new Date(NOW - HALF).toISOString()],
      open: ['100', '101'],
      high: ['102', '103'],
      low: ['99', '100'],
      close: ['101', '102.5'],
      volume: ['10', '20'],
    };
    const ultraFine: DayLine = {
      readAt: new Date(NOW).toISOString(),
      openAt: [new Date(NOW - 2 * HALF).toISOString()],
      open: ['0.0000000000000000001'],
      high: ['0.0000000000000000002'],
      low: ['0.0000000000000000001'],
      close: ['0.0000000000000000002'],
      volume: ['1'],
    };

    // 30m decode retains both markets untouched (compact for BTC-PERP, legacy fallback for TINY-PERP).
    const decoded = decodeDayLinesAnswer(
      {
        kept: true,
        asOf: new Date(NOW).toISOString(),
        lines: { 'TINY-PERP': ultraFine },
        compact: { 'BTC-PERP': encodeCompactDayLine(valid, DAY_LINE_STEP_MS['30m'])! },
      },
      '30m',
    );
    expect(decoded.lines['TINY-PERP']).toEqual(ultraFine);
    expect(decoded.lines['BTC-PERP']).toEqual(valid);

    // Hourly derivation skips ONLY the >18-decimal symbol (never rounding or aborting BTC-PERP).
    expect(hourlyDayLine(ultraFine)).toBeNull();
    expect(hourlyDayLine(ultraFine)).toBeNull();
    const rolled = hourlyDayLines(decoded.lines, NOW);
    expect(Object.keys(rolled)).toEqual(['BTC-PERP']);
    expect(rolled['BTC-PERP']).toEqual(hourlyDayLine(valid));
  });
});

describe('single shared dayLines poll & legacy fallback', () => {
  const sampleLine = (): DayLine => ({
    readAt: new Date(NOW).toISOString(),
    openAt: [new Date(NOW - 2 * HALF).toISOString(), new Date(NOW - HALF).toISOString()],
    open: ['100', '101'],
    high: ['102', '103'],
    low: ['99', '100'],
    close: ['101', '102.5'],
    volume: ['10.25', '20.75'],
  });

  // Catches: multiple subscribers (30m charts + derived 1h sparklines) firing duplicate HTTP requests on cold load.
  it('issues only one compact 30m request across shared subscribers and derives hourly lines locally', async () => {
    const line = sampleLine();
    const compact = encodeCompactDayLine(line, DAY_LINE_STEP_MS['30m'])!;
    const payload: DayLines = { kept: true, asOf: new Date(NOW).toISOString(), lines: {}, compact: { 'BTC-PERP': compact } };
    const call = vi.fn(async () => ({ ok: true as const, data: payload }));
    const poller = createPoller({ now: () => NOW, elapsed: () => NOW, setTimer: () => 0, clearTimer: () => undefined });
    const api: DataEnv['api'] = { ...createApiClient(), call: call as DataEnv['api']['call'] };
    const env: DataEnv = { poller, api, userId: null };

    const src1 = halfHourLinesSource(env);
    const src2 = halfHourLinesSource(env);
    let u1: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      u1 = src1.subscribe(() => {
        if (src1.getSnapshot().status === 'ready') resolve();
      });
    });
    const u2 = src2.subscribe(() => undefined);
    await ready;

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(TRADE_DAY_LINES, { every: '30m', compact: true }, expect.any(Object));

    const snap = src1.getSnapshot();
    expect(snap.status).toBe('ready');
    if (snap.status === 'ready') {
      expect(snap.data.lines['BTC-PERP']).toEqual(line);
      expect(hourlyDayLines(snap.data.lines, snap.data.asOf ?? snap.asOf)['BTC-PERP']).toEqual(hourlyDayLine(line));
    }

    u1();
    u2();
    poller.dispose();
  });

  // Catches: new frontend failing against an older svc-trade that rejects `{ compact: true }` with 400.
  it('falls back once to legacy `{ every: "30m" }` when an older service rejects `compact: true` with 400', async () => {
    const line = sampleLine();
    const call = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, reason: 'error', status: 400, message: 'Unrecognized key: compact' })
      .mockResolvedValueOnce({ ok: true as const, data: { kept: true, lines: { 'BTC-PERP': line } } satisfies DayLines });
    const poller = createPoller({ now: () => NOW, elapsed: () => NOW, setTimer: () => 0, clearTimer: () => undefined });
    const api: DataEnv['api'] = { ...createApiClient(), call: call as DataEnv['api']['call'] };
    const env: DataEnv = { poller, api, userId: null };

    const src = halfHourLinesSource(env);
    let unsub: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      unsub = src.subscribe(() => {
        if (src.getSnapshot().status === 'ready') resolve();
      });
    });
    await ready;

    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0]?.[1]).toEqual({ every: '30m', compact: true });
    expect(call.mock.calls[1]?.[1]).toEqual({ every: '30m' });
    const snap = src.getSnapshot();
    expect(snap.status).toBe('ready');
    if (snap.status === 'ready') {
      expect(snap.data).toEqual(decodeDayLinesAnswer({ kept: true, lines: { 'BTC-PERP': line } }, '30m'));
    }

    unsub();
    poller.dispose();
  });
});
