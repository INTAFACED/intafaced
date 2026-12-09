// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { VENUE_POLL_MS } from './poll';
import { READ_STALE, useVenueRead, type SharedRead } from './shared-read';

/**
 * Unit card — one read per market across the desk's panels
 *
 * 1. Promise: every panel showing one market's read (the ticket and its preview on best prices, the book and the ladder,
 *    the positions and the ticket on an account) shares one loop, so the venue is asked once per interval however many
 *    panels the desk mounts; the venue weight the beta spends stays what one panel costs.
 * 2. Break: each panel ran its own `usePolled`, so two panels on one market made two requests every interval.
 * 3. Done bar: two panels on one key make one request at mount and one per interval; a third panel mounted later adds
 *    none and shows the answer at once; the last to leave stops the reads; a refusal keeps the last answer; `reload`
 *    reads once for everyone; a different key is its own read.
 */
let root: Root;
let host: HTMLDivElement;
const seen = new Map<string, SharedRead<number>>();

function Panel({ name, load, readKey }: { name: string; load: (signal: AbortSignal) => Promise<ApiResult<number>>; readKey: string }) {
  seen.set(name, useVenueRead(load, readKey, VENUE_POLL_MS));
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  seen.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const flush = () => act(async () => void (await Promise.resolve()));
const tick = () => act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS)));

it('a refused read is tried again after its own shorter wait, then keeps its interval', async () => {
  const held = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'held' } as ApiResult<number>;
  const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
  load.mockResolvedValueOnce(held);
  function Slow() {
    seen.set('slow', useVenueRead(load, 'slow-read', 60_000, undefined, 10_000));
    return null;
  }
  await act(async () => root.render(<Slow />));
  await flush();
  expect(seen.get('slow')?.failure?.message).toBe('held');
  await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
  expect(seen.get('slow')?.data).toBe(1);
  await act(async () => void (await vi.advanceTimersByTimeAsync(50_000)));
  expect(load).toHaveBeenCalledTimes(2);
});

/**
 * After an outage or a sleep, old prices must not look live. One failed read keeps the answer (nothing flickers);
 * past max(30 s, 3 intervals) with no good answer the answer goes and the failure stays beside it, whether the reads
 * fail, hang, or the laptop slept through them.
 */
describe('an answer too old to show', () => {
  const down = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'down' } as ApiResult<number>;
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('one failed read keeps the answer; reads that keep failing take it away past 30 s, the failure beside it', async () => {
    let answer: ApiResult<number> = { ok: true, data: 5 };
    const load = vi.fn(async (_signal: AbortSignal) => answer);
    await act(async () => root.render(<Panel name="book" load={load} readKey="venue-book:BTC" />));
    await flush();
    expect(seen.get('book')?.data).toBe(5);

    answer = down;
    await tick();
    expect(seen.get('book')?.data).toBe(5);
    expect(seen.get('book')?.failure?.code).toBe('trade.venue.venue_down');

    await advance(30_000);
    expect(seen.get('book')?.data).toBeNull();
    expect(seen.get('book')?.failure?.code).toBe('trade.venue.venue_down');

    answer = { ok: true, data: 6 };
    await tick();
    expect(seen.get('book')?.data).toBe(6);
    expect(seen.get('book')?.failure).toBeNull();
  });

  it('a read that hangs takes the answer away past 30 s, named as no answer', async () => {
    let hang = false;
    const load = vi.fn((_signal: AbortSignal) =>
      hang ? new Promise<ApiResult<number>>(() => undefined) : Promise.resolve<ApiResult<number>>({ ok: true, data: 5 }),
    );
    await act(async () => root.render(<Panel name="ticket" load={load} readKey="best:BTC" />));
    await flush();
    hang = true;
    await advance(29_000);
    expect(seen.get('ticket')?.data).toBe(5);
    await advance(2_000);
    expect(seen.get('ticket')?.data).toBeNull();
    expect(seen.get('ticket')?.failure?.code).toBe(READ_STALE);
  });

  it('eight hours asleep: the first read after waking that fails takes the answer away at once', async () => {
    let answer: ApiResult<number> = { ok: true, data: 5 };
    const load = vi.fn(async (_signal: AbortSignal) => answer);
    await act(async () => root.render(<Panel name="positions" load={load} readKey="p:0xabc:true" />));
    await flush();
    // The wall clock moves eight hours while no timer runs, as a laptop asleep.
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    answer = down;
    await tick();
    expect(seen.get('positions')?.data).toBeNull();
    expect(seen.get('positions')?.failure?.code).toBe('trade.venue.venue_down');
  });
});

/**
 * Every widget of the venue desks (futures, perps and spot) reads through the shared store, never its own poll, but for
 * the reads whose load acts for its own caller, which one shared load would do for one panel only: the session read takes
 * the tab's held key into its caller's state, a pending row hands its order up to its own list, and the cancelled-orders
 * read keeps its caller's finished orders.
 */
const OWN_POLL = new Set(['./VenueSession.tsx', '../screen/desk/VenuePending.tsx', '../screen/desk/venue-order-reads.ts']);
describe('the venue desks', () => {
  const sources = import.meta.glob(
    [
      '../../../features/trade/screen/futures/*.{ts,tsx}',
      '../../../features/trade/screen/perps/*.{ts,tsx}',
      '../../../features/trade/screen/desk/Venue*.{ts,tsx}',
      '../../../features/trade/screen/desk/venue-*.{ts,tsx}',
      '../screen/desk/use-ticket-rates.ts',
      './*.{ts,tsx}',
      '!**/*.test.{ts,tsx}',
    ],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;

  it('import no per-widget poll', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const polling = Object.entries(sources)
      .filter(([file, text]) => !OWN_POLL.has(file) && /\busePolled\s*[<(]/.test(text))
      .map(([file]) => file);
    expect(polling).toEqual([]);
  });
});
