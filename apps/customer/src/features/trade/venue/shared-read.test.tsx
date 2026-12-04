// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { VENUE_POLL_MS } from './poll';
import type { LiveChannel, LiveMarket, LiveUpdate, LiveWatcher } from './live-market';
import { STALE_AFTER_MS, setLiveMarketForTests, useVenueRead, type LiveRead, type SharedRead } from './shared-read';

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

describe('useVenueRead', () => {
  it('two panels on one market make one request per interval', async () => {
    let value = 1;
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: value }));
    await act(async () =>
      root.render(
        <>
          <Panel name="ticket" load={load} readKey="best:BTC" />
          <Panel name="preview" load={load} readKey="best:BTC" />
        </>,
      ),
    );
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(seen.get('ticket')?.data).toBe(1);
    expect(seen.get('preview')?.data).toBe(1);

    value = 2;
    await tick();
    expect(load).toHaveBeenCalledTimes(2);
    expect(seen.get('preview')?.data).toBe(2);
    await tick();
    await tick();
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('a panel mounted later adds no request and shows the answer at once', async () => {
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 7 }));
    await act(async () => root.render(<Panel name="chart" load={load} readKey="book:ETH" />));
    await flush();
    await act(async () =>
      root.render(
        <>
          <Panel name="chart" load={load} readKey="book:ETH" />
          <Panel name="ladder" load={load} readKey="book:ETH" />
        </>,
      ),
    );
    expect(seen.get('ladder')?.data).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a different market is its own read, and the last panel to leave stops the reads', async () => {
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
    await act(async () =>
      root.render(
        <>
          <Panel name="a" load={load} readKey="best:BTC" />
          <Panel name="b" load={load} readKey="best:ETH" />
        </>,
      ),
    );
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => root.render(<Panel name="a" load={load} readKey="best:BTC" />));
    await tick();
    expect(load).toHaveBeenCalledTimes(3);
    await act(async () => root.render(null));
    await tick();
    await tick();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('a refusal keeps the last answer on screen, and reload reads once for every panel', async () => {
    const answers: ApiResult<number>[] = [
      { ok: true, data: 5 },
      { ok: false, reason: 'not_supported', message: 'down' } as ApiResult<number>,
      { ok: true, data: 6 },
    ];
    const load = vi.fn(async (_signal: AbortSignal) => answers.shift() ?? { ok: true as const, data: 9 });
    await act(async () =>
      root.render(
        <>
          <Panel name="positions" load={load} readKey="b:0xabc" />
          <Panel name="ticket" load={load} readKey="b:0xabc" />
        </>,
      ),
    );
    await flush();
    await tick();
    expect(seen.get('ticket')?.data).toBe(5);
    expect(seen.get('ticket')?.failure).not.toBeNull();

    await act(async () => seen.get('positions')?.reload());
    await flush();
    expect(load).toHaveBeenCalledTimes(3);
    expect(seen.get('ticket')?.data).toBe(6);
    expect(seen.get('ticket')?.failure).toBeNull();
  });
});

/**
 * Unit card — a shared read fed by the live stream
 *
 * 1. Promise: a read with a live channel shows each update as it comes and stops reading the venue while the stream is
 *    live; the moment the stream is down it reads at once and every interval again; an answer older than 30 s whose
 *    reads fail is dropped (an old price is missing, not live).
 * 2. Break: the desk read its book, best prices and candles every 2 s and nothing was live; a failed read kept its answer
 *    on screen for ever.
 * 3. Done bar: the cases below.
 */
describe('useVenueRead with a live channel', () => {
  let watchers: { channel: LiveChannel; watcher: LiveWatcher; stopped: boolean }[];
  let was: LiveMarket;
  const fake: LiveMarket = {
    watch(channel, watcher) {
      const w = { channel, watcher, stopped: false };
      watchers.push(w);
      return () => void (w.stopped = true);
    },
  };
  const live: LiveRead<number> = {
    channel: { ch: 'book', market: 'BTC-PERP' },
    apply: (_read: number, update: LiveUpdate) => (update.ch === 'book' ? Number(update.bids[0]?.[0]) : undefined),
  };
  const book = (bid: string): LiveUpdate => ({ ch: 'book', bids: [[bid, '1']], asks: [], at: 0 });
  function LivePanel({ name, load }: { name: string; load: (signal: AbortSignal) => Promise<ApiResult<number>> }) {
    seen.set(name, useVenueRead(load, 'live:BTC', VENUE_POLL_MS, live));
    return null;
  }
  beforeEach(() => {
    watchers = [];
    was = setLiveMarketForTests(fake);
  });
  afterEach(() => void setLiveMarketForTests(was));

  it('shows each update, stops reading while live, and reads at once and every interval when the stream is down', async () => {
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    expect(watchers).toHaveLength(1);
    expect(seen.get('book')).toMatchObject({ data: 1, live: false });
    await tick();
    expect(load).toHaveBeenCalledTimes(2);
    act(() => watchers[0]!.watcher.update(book('7')));
    expect(seen.get('book')).toMatchObject({ data: 7, live: true });
    await tick();
    await tick();
    await tick();
    expect(load).toHaveBeenCalledTimes(3);
    act(() => watchers[0]!.watcher.update(book('8')));
    expect(seen.get('book')?.data).toBe(8);
    await act(async () => watchers[0]!.watcher.down());
    await flush();
    expect(load).toHaveBeenCalledTimes(4);
    expect(seen.get('book')).toMatchObject({ data: 1, live: false });
    await tick();
    expect(load).toHaveBeenCalledTimes(5);
    await act(async () => root.render(<></>));
    expect(watchers[0]!.stopped).toBe(true);
  });

  it('an update that comes before the first read answers goes into that answer, and the read is live from then', async () => {
    let answer: (value: ApiResult<number>) => void = () => undefined;
    const load = vi.fn((_signal: AbortSignal) => new Promise<ApiResult<number>>((resolve) => (answer = resolve)));
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    act(() => watchers[0]!.watcher.update(book('9')));
    expect(seen.get('book')?.data).toBeNull();
    await act(async () => answer({ ok: true, data: 1 }));
    await flush();
    expect(seen.get('book')).toMatchObject({ data: 9, live: true });
    await tick();
    await tick();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('drops an answer older than 30 s once the stream is down and the reads fail', async () => {
    let ok = true;
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> =>
      ok ? { ok: true, data: 1 } : { ok: false, reason: 'unreachable', message: 'venue down' },
    );
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    ok = false;
    await tick();
    expect(seen.get('book')).toMatchObject({ data: 1, failure: { message: 'venue down' } });
    for (let waited = VENUE_POLL_MS; waited <= STALE_AFTER_MS; waited += VENUE_POLL_MS) await tick();
    expect(seen.get('book')).toMatchObject({ data: null, failure: { message: 'venue down' } });
  });
});

/**
 * Every widget of the venue desks (futures, perps and spot) reads through the shared store, never its own poll, but for
 * the reads whose load acts for its own caller, which one shared load would do for one panel only: the session read takes
 * the tab's held key into its caller's state, a pending row hands its order up to its own list, and the cancelled-orders
 * read keeps its caller's finished orders.
 */
const OWN_POLL = new Set([
  './VenueSession.tsx',
  '../../../screens/trade/desk/VenuePending.tsx',
  '../../../screens/trade/desk/venue-order-reads.ts',
]);
describe('the venue desks', () => {
  const sources = import.meta.glob(
    [
      '../../../screens/trade/futures/*.{ts,tsx}',
      '../../../screens/trade/perps/*.{ts,tsx}',
      '../../../screens/trade/desk/Venue*.{ts,tsx}',
      '../../../screens/trade/desk/venue-*.{ts,tsx}',
      '../../../screens/trade/desk/use-ticket-rates.ts',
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
