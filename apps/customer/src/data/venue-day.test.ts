import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import type { ApiClient } from '../shared/api';
import { HOUR_MS } from './derive';
import { createPoller, type Poller, type VisibilitySource } from './poll';
import type { DataEnv } from './queries';
import type { Source } from './source';
import { venueDaysSource } from './venue-day';

/**
 * Markets draws a perpetual's day the way the desk charts it, from the venue's own candles: the last 24 hourly candles'
 * closes are the line, their highest high and lowest low the 24h range. Every figure is TEST.
 */

// 2026-12-02 06:30 UTC, the middle of an hour.
const NOW = Date.UTC(2026, 11, 2, 6, 30, 0);
const alwaysVisible: VisibilitySource = { isVisible: () => true, subscribe: () => () => undefined };
let pollers: Poller[] = [];

type Answer = unknown | { fail: { reason: string; status: number; code?: string } };
function fakeApi(answer: (query: Record<string, unknown>) => Answer) {
  const calls: Array<{ path: string; query: Record<string, unknown> }> = [];
  const rest = vi.fn(async (path: string, schema: ZodType, options: { query?: Record<string, unknown> } = {}) => {
    const query = options.query ?? {};
    calls.push({ path, query });
    if (path !== '/venue/chart-candles') return { ok: false, reason: 'not_mounted', status: 404, message: 'no route' };
    const result = answer(query);
    if (result && typeof result === 'object' && 'fail' in result) return { ok: false, message: 'x', ...(result as { fail: object }).fail };
    const parsed = schema.safeParse(result);
    if (!parsed.success) throw new Error(`fixture does not match the client schema: ${parsed.error.message}`);
    return { ok: true, data: parsed.data };
  });
  const client: Partial<ApiClient> = { rest: rest as ApiClient['rest'] };
  return { api: client as ApiClient, calls };
}

function envFor(api: ApiClient): DataEnv {
  const poller = createPoller({ visibility: alwaysVisible });
  pollers.push(poller);
  return { poller, api, userId: null };
}

async function read<T>(source: Source<T>) {
  const stop = source.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(200);
  return { snap: source.getSnapshot(), stop };
}

/** The venue's 24 hourly TEST candles for a symbol, oldest first: the candle h hours ago closes at base + 24 - h. */
function day(symbol: string, base: number) {
  const top = Math.floor(NOW / HOUR_MS) * HOUR_MS;
  const value = Array.from({ length: 24 }, (_, i) => {
    const h = 23 - i;
    const close = base + 24 - h;
    return {
      openAt: new Date(top - h * HOUR_MS).toISOString(),
      openPrice: String(close - 1),
      // The day's top is 10 above the close two hours ago; its bottom 7 below the close twenty hours ago.
      highPrice: String(h === 2 ? close + 10 : close + 1),
      lowPrice: String(h === 20 ? close - 7 : close - 1),
      closePrice: String(close),
      baseVolume: '1',
    };
  });
  return { venueId: 'test-venue', symbol, value, asOf: new Date(NOW).toISOString(), test: true, depth: 240 };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  pollers.forEach((p) => p.dispose());
  pollers = [];
  vi.useRealTimers();
});

describe("a perpetual's day from the venue's own hourly candles (#12317)", () => {
  it("draws the last 24 hourly closes and takes the day's high and low from the candles", async () => {
    const { api, calls } = fakeApi((query) => day(String(query.symbol), query.symbol === 'BTC-PERP' ? 59_700 : 1_640));
    const { snap, stop } = await read(venueDaysSource(envFor(api), ['BTC-PERP', 'ETH-PERP']));
    if (snap.status !== 'ready') throw new Error(`not ready: ${snap.status}`);
    const btc = snap.data['BTC-PERP']!;
    expect(btc.closes).toHaveLength(24);
    expect(btc.closes[0]).toBe('59701');
    expect(btc.closes[23]).toBe('59724');
    expect(btc.high).toBe('59732'); // 59722 + 10, two hours ago
    expect(btc.low).toBe('59697'); // 59704 − 7, twenty hours ago
    expect(snap.data['ETH-PERP']!.high).toBe('1672');
    // One read per market, the venue's hourly candles for the last day, the very read the desk's chart makes.
    expect(calls.map((c) => c.query)).toEqual([
      { symbol: 'BTC-PERP', interval: '1h', limit: 24 },
      { symbol: 'ETH-PERP', interval: '1h', limit: 24 },
    ]);
    stop();
  });

  it('leaves out a market the venue has no candles for, and keeps the others', async () => {
    const { api } = fakeApi((query) =>
      query.symbol === 'BTC-PERP' ? day('BTC-PERP', 59_700) : { fail: { reason: 'refused', status: 422, code: 'not_offered' } },
    );
    const { snap, stop } = await read(venueDaysSource(envFor(api), ['BTC-PERP', 'xyz:NVDA-PERP']));
    if (snap.status !== 'ready') throw new Error(`not ready: ${snap.status}`);
    expect(Object.keys(snap.data)).toEqual(['BTC-PERP']);
    stop();
  });

  it('asks nothing when no perpetual is shown', async () => {
    const { api, calls } = fakeApi(() => day('BTC-PERP', 1));
    const { snap, stop } = await read(venueDaysSource(envFor(api), []));
    expect(snap.status).toBe('empty');
    expect(calls).toHaveLength(0);
    stop();
  });
});
