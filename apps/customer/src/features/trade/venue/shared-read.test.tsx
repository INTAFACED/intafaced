// @vitest-environment happy-dom
import { act, useCallback, useMemo, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectWallet } from '../../protocol/venue-wallet/open-connection';
import { UNCONNECTED } from '../../../shared/account-stands';
import type { ApiResult } from '../../../shared/api';
import { PAINT_GAP_MS, paceStartsAfresh, pacedPaint } from '../../../data/paint-pace';
import type { AsOf, VenueMarket } from '../venue-api';
import { liveBook, liveMarks, type BookRead } from './live-updates';
import { VENUE_POLL_MS } from './poll';
import { venueRead } from './venue-reads';
import {
  READ_STALE,
  clockOf,
  forgetLastAnswers,
  keepsReadingUnseen,
  onLookAgain,
  readAhead,
  reconcileCanceledOrders,
  refreshForAlert,
  reloadAfterOrder,
  reloadAllVenueReads,
  speaksForNow,
  type SharedRead,
  setLiveMarketForTests,
  type LiveRead,
  type Load,
} from './shared-read';
import type { LiveChannel, LiveMarket, LiveUpdate, LiveWatcher } from './live-market';

let root: Root;
let host: HTMLDivElement;
const seen = new Map<string, SharedRead<number>>();

/** Draws a read the way the app follows one: through `venueRead`, for as long as the panel is there. */
function useRead<T>(load: Load<T>, key: string, everyMs: number, live?: LiveRead<T>, retryMs = everyMs): SharedRead<T> {
  const one = useMemo(() => venueRead(key, load, everyMs, live, retryMs), [key, load, everyMs, live, retryMs]);
  return useSyncExternalStore(one.subscribe, one.getSnapshot);
}
function useAsOf(answer: { asOf: string } | null): string | null {
  const clock = useMemo(() => clockOf(answer), [answer]);
  return useSyncExternalStore(clock.watch, clock.asOf);
}

function Panel({ name, load, readKey }: { name: string; load: (signal: AbortSignal) => Promise<ApiResult<number>>; readKey: string }) {
  seen.set(name, useRead(load, readKey, VENUE_POLL_MS));
  return null;
}

function Timed({ load }: { load: Load<number> }) {
  useRead(load, 'takes-its-time', 10_000);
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

describe('a read that several panels share', () => {
  it('a price alert refreshes only this user’s idle lists and never interrupts a slow read', async () => {
    const keys = ['next-watched:ann', 'next-rang:ann', 'next-inbox:ann', 'next-watched:ben', 'next-alert-quota:ann'];
    const calls = keys.map(() => vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: 1 })));
    const stops = keys.map((key, i) => venueRead(key, calls[i]!, 10000).subscribe(() => undefined));
    try {
      refreshForAlert('ann');
      await flush();
      expect(calls.map((one) => one.mock.calls.length)).toEqual([1, 1, 1, 1, 1]);
      refreshForAlert('ann');
      refreshForAlert('ann');
      await flush();
      expect(calls.map((one) => one.mock.calls.length)).toEqual([2, 2, 2, 1, 1]);
    } finally {
      for (const stop of stops) stop();
    }
  });

  // Catches: "This wallet is not connected to your account" in three places on Home for up to a minute after it was connected (seen with MetaMask).
  it('says nothing of a wallet that isn’t connected from the moment it is, and asks at once, also where an older question is still open', async () => {
    const OWNER = '0xAb00000000000000000000000000000000000001';
    let isConnected = false;
    const no = { ok: false, reason: 'error', code: UNCONNECTED, message: 'TEST: not connected', status: 412 } as const;
    const late: ((answer: ApiResult<number>) => void)[] = [];
    const told = venueRead(
      'next-history:' + OWNER,
      async (): Promise<ApiResult<number>> => (isConnected ? { ok: true, data: 7 } : no),
      60_000,
    );
    const open = venueRead(
      'next-day:' + OWNER,
      () => (isConnected ? Promise.resolve({ ok: true as const, data: 8 }) : new Promise<ApiResult<number>>((go) => void late.push(go))),
      60_000,
    );
    const others = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
    const stops = [
      told.subscribe(() => undefined),
      open.subscribe(() => undefined),
      venueRead('venue-markets', others, 60_000).subscribe(() => undefined),
    ];
    try {
      await flush();
      expect(told.getSnapshot().failure).toMatchObject({ code: UNCONNECTED });
      const answer = { ok: true, data: { challenge: 'TEST', message: 'TEST' } } as never;
      const connecting = connectWallet(
        { challenge: async () => answer, open: async () => ((isConnected = true), answer) },
        OWNER,
        async () => ({
          status: 'signed',
          signature: '0x1',
        }),
      );
      await connecting;
      expect(told.getSnapshot().failure).toBeNull();
      await flush();
      late[0]!(no);
      await flush();
      expect([told.getSnapshot().data, open.getSnapshot().data, open.getSnapshot().failure]).toEqual([7, 8, null]);
      expect(others).toHaveBeenCalledTimes(1);
    } finally {
      for (const stop of stops) stop();
    }
  });

  // Catches: an order leaving the balance, its own prices or a failed chart behind when another market keeps its existing clock.
  it('refreshes the account and both markets of the traded coin and leaves the next chart update due on time', async () => {
    let price = '1.23000001';
    let down = true;
    const read = (key: string) =>
      venueRead(
        key,
        async (): Promise<ApiResult<{ value: { close: string } | { closePrice: string }[] }>> =>
          down && key === 'next-past:SOL-PERP 30m'
            ? { ok: false, reason: 'unreachable', message: 'down' }
            : { ok: true, data: { value: key === 'next-past:BTC-PERP 30m' ? [{ closePrice: price }] : { close: price } } },
        60_000,
      );
    const reads = [
      'b:owner',
      'next-past:LTC-USDC 30m',
      'next-past:LTC-PERP 1d',
      'next-past:SOL-PERP 30m',
      'next-past:BTC-PERP 30m',
      'next-past:ETH-PERP 30m',
    ].map(read);
    const stop = reads.map((one) => one.subscribe(() => undefined));
    const prices = () =>
      reads.map((one) => {
        const value = one.getSnapshot().data?.value;
        return Array.isArray(value) ? value[0]?.closePrice : value?.close;
      });
    try {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(prices()).toEqual([price, price, price, undefined, price, price]);
      const previous = price;
      down = false;
      price = '1.23000002';
      reloadAfterOrder('LTC-PERP');
      await flush();
      expect(prices()).toEqual([price, price, price, price, price, previous]);
      await vi.advanceTimersByTimeAsync(50_000);
      expect(prices().at(-1)).toBe(price);
      price = '1.23000003';
      reloadAllVenueReads();
      await flush();
      expect(prices()).toEqual(reads.map(() => price));
    } finally {
      for (const off of stop) off();
    }
  });

  // Catches: fast orders that read everything again each time and use up the exchange's minute, so that the next close is declined (intafaced#23141).
  it('reads what an order can change after each order, and what it can’t only at its own turn or after a failure', async () => {
    const asked = new Map<string, number>();
    const keys = [
      'p:0xann:true',
      'o:0xann',
      'b:0xann',
      'f:0xann:origins',
      'next-funding:0xann',
      'next-arrivals:0xann',
      'next-programs:0xann',
    ];
    const down = new Set(['next-arrivals:0xann']);
    const stops = keys.map((key) =>
      venueRead(
        key,
        async (): Promise<ApiResult<number>> => {
          asked.set(key, (asked.get(key) ?? 0) + 1);
          return down.has(key) ? { ok: false, reason: 'unreachable', message: 'down' } : { ok: true, data: 1 };
        },
        13_000,
      ).subscribe(() => undefined),
    );
    const since = async (press: () => void | Promise<unknown>) => {
      asked.clear();
      await press();
      await flush();
      return keys.filter((key) => asked.has(key));
    };
    try {
      await flush();
      const order = () => reloadAfterOrder('BTC-PERP');
      expect(await since(order)).toEqual(keys.slice(0, 6));
      down.clear();
      expect(await since(order)).toEqual(keys.slice(0, 6));
      expect(await since(order)).toEqual(keys.slice(0, 5));
      expect(await since(() => vi.advanceTimersByTimeAsync(13_000))).toEqual(keys);
    } finally {
      for (const stop of stops) stop();
    }
  });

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

it('a refused read is tried again after its own shorter wait, then keeps its interval', async () => {
  const held = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'held' } as ApiResult<number>;
  const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
  load.mockResolvedValueOnce(held);
  function Slow() {
    seen.set('slow', useRead(load, 'slow-read', 60_000, undefined, 10_000));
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

it('a held Home history rejoins the group after the venue delay, then keeps its five-minute interval', async () => {
  const held = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'busy', retryAfterSeconds: 17 } as const;
  const load = vi.fn(async (): Promise<ApiResult<string>> => ({ ok: true, data: '0.000000012345' }));
  load.mockResolvedValueOnce(held);
  const history = venueRead('next-past:AAA-PERP 30m', load, 300_000);
  const stop = history.subscribe(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(16_999);
    expect(load).toHaveBeenCalledTimes(1);
    expect(history.getSnapshot().failure).toEqual(held);
    await vi.advanceTimersByTimeAsync(2_002);
    expect(history.getSnapshot()).toMatchObject({ data: '0.000000012345', failure: null });
    await vi.advanceTimersByTimeAsync(280_000);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});

it('only a held history retries early and the last reader leaving ends the wait', async () => {
  const held = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'busy', retryAfterSeconds: 1 } as const;
  const load = vi.fn(async (): Promise<ApiResult<number>> => held);
  const down = vi.fn(async (): Promise<ApiResult<number>> => ({ ...held, code: 'edge.authority_unavailable' }));
  const other = vi.fn(async (): Promise<ApiResult<number>> => held);
  const stop = venueRead('next-past:BBB-PERP 30m', load, 300_000).subscribe(() => undefined);
  const endDown = venueRead('next-past:CCC-PERP 30m', down, 300_000).subscribe(() => undefined);
  const endOther = venueRead('other:BBB-PERP', other, 300_000).subscribe(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(9_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_002);
    expect(load).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    for (const one of [down, other]) expect(one).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    endDown();
    endOther();
  }
});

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

  // Catches: a position, its stop and the balance gone from the desk because the venue stopped answering, or an old answer handed on as a current one; types see only a nullable answer either way.
  it('is kept apart as the last thing the venue said, with the time of its last answer, until the venue answers again', async () => {
    const held = (asOf: string) => ({ asOf, value: ['long 0.001'] });
    let answer: ApiResult<ReturnType<typeof held>> | null = { ok: true, data: held('2026-12-22T10:54:00.000Z') };
    let now: SharedRead<ReturnType<typeof held>> | null = null;
    const load = () => (answer === null ? new Promise<never>(() => undefined) : Promise.resolve(answer));
    const Held = () => {
      now = useRead(load, 'p:said', VENUE_POLL_MS);
      return null;
    };
    const read = () => ({ data: now?.data ?? null, said: now?.lastSaid ?? null });
    await act(async () => root.render(<Held />));
    await flush();
    answer = { ok: true, data: held('2026-12-22T10:54:06.000Z') };
    await tick();
    expect(read()).toMatchObject({ data: { value: ['long 0.001'] }, said: null });
    answer = null;
    await advance(40_000);
    expect(read()).toEqual({ data: null, said: held('2026-12-22T10:54:06.000Z') });
    answer = { ok: false, reason: 'unreachable', message: 'TEST: silent' };
    act(() => now?.reload());
    await advance(40_000);
    expect(read()).toEqual({ data: null, said: held('2026-12-22T10:54:06.000Z') });
    answer = { ok: true, data: { asOf: '2026-12-22T10:56:00.000Z', value: [] } };
    await advance(10_000);
    expect(read()).toMatchObject({ data: { value: [] }, said: null });
  });

  // Catches: one answer that takes longer than the wait for a second one leaves a timer behind that nothing ends. The page then asks for the same every six
  // seconds more, for as long as it is open and even after everybody who wanted it has left. One open page sent fifty questions a second this way.
  it('one slow answer leaves nothing behind that goes on asking', async () => {
    const good: ApiResult<number> = { ok: true, data: 1 };
    const waiting: ((answer: ApiResult<number>) => void)[] = [];
    let slow = true;
    const load = vi.fn(() => (slow ? new Promise<ApiResult<number>>((answer) => void waiting.push(answer)) : Promise.resolve(good)));
    act(() => root.render(<Timed load={load} />));
    await act(async () => void (await vi.advanceTimersByTimeAsync(7_000)));
    expect(load, 'asked once more beside the slow one').toHaveBeenCalledTimes(2);
    slow = false;
    for (const answer of waiting) answer(good);
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    load.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(load.mock.calls.length, 'every ten seconds again').toBeLessThanOrEqual(6);
    act(() => root.render(null));
    load.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(load, 'nobody wants it any more').not.toHaveBeenCalled();
  });

  // Catches: a desk that asks a venue every two seconds for something that venue never offers; the screen reads the same either way.
  it('a read the venue doesn’t offer is asked again a minute later, not at every interval', async () => {
    let answer: ApiResult<number> = {
      ok: false,
      reason: 'not_supported',
      code: 'trade.venue.not_offered',
      message: 'TEST: this venue states none',
    };
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => answer);
    await act(async () => root.render(<Panel name="step" load={load} readKey="levchg:ETH" />));
    await flush();
    expect(seen.get('step')?.failure).toMatchObject({ code: 'trade.venue.not_offered' });
    await act(async () => void (await vi.advanceTimersByTimeAsync(59_000)));
    expect(load).toHaveBeenCalledTimes(1);
    answer = { ok: true, data: 7 };
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(load).toHaveBeenCalledTimes(2);
    expect(seen.get('step')).toMatchObject({ data: 7, failure: null });
    await tick();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('eight hours asleep: the first read after waking that fails takes the answer away at once', async () => {
    let answer: ApiResult<number> = { ok: true, data: 5 };
    const load = vi.fn(async (_signal: AbortSignal) => answer);
    await act(async () => root.render(<Panel name="positions" load={load} readKey="p:0xabc:true" />));
    await flush();
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    answer = down;
    await tick();
    expect(seen.get('positions')?.data).toBeNull();
    expect(seen.get('positions')?.failure?.code).toBe('trade.venue.venue_down');
  });
});

type Row = { symbol: string; price: string };
type Stamped = { asOf: string; value: Row[] };
const drawn = { panel: 0, line: 0 };
const shown: { answer: Stamped | null; asOf: string | null; failure: unknown } = { answer: null, asOf: null, failure: null };

function AsOf({ of }: { of: Stamped | null }) {
  drawn.line += 1;
  shown.asOf = useAsOf(of);
  return null;
}
function Rows({ load }: { load: (signal: AbortSignal) => Promise<ApiResult<Stamped>> }) {
  drawn.panel += 1;
  const read = useRead(load, 'rows', VENUE_POLL_MS);
  shown.answer = read.data;
  shown.failure = read.failure;
  return <AsOf of={read.data} />;
}

describe('an answer that reads the same', () => {
  const stamp = (n: number) => new Date(Date.UTC(2026, 11, 4, 0, 0, n)).toISOString();
  beforeEach(() => {
    drawn.panel = 0;
    drawn.line = 0;
  });

  it('keeps each unchanged row when one row changes', async () => {
    const rows = [
      { symbol: 'BTC-PERP', price: '60000' },
      { symbol: 'ETH-PERP', price: '3000' },
    ];
    let n = 0;
    const load = vi.fn(async (): Promise<ApiResult<Stamped>> => ({
      ok: true,
      data: { asOf: stamp((n += 1)), value: rows.map((r) => ({ ...r })) },
    }));
    await act(async () => root.render(<Rows load={load} />));
    await flush();
    const first = shown.answer!;
    rows[1] = { symbol: 'ETH-PERP', price: '3001' };
    await tick();
    const next = shown.answer!;
    expect(next).not.toBe(first);
    expect(next.asOf).toBe(stamp(2));
    expect(next.value[0]).toBe(first.value[0]);
    expect(next.value[1]).toEqual({ symbol: 'ETH-PERP', price: '3001' });
    expect(shown.asOf).toBe(stamp(2));
  });
});

describe('a read with a live channel', () => {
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
    seen.set(name, useRead(load, 'live:BTC', VENUE_POLL_MS, live));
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
    expect(load).toHaveBeenCalledTimes(2);
    act(() => watchers[0]!.watcher.update(book('8')));
    expect(seen.get('book')?.data).toBe(8);
    await act(async () => watchers[0]!.watcher.down());
    await flush();
    expect(load).toHaveBeenCalledTimes(3);
    expect(seen.get('book')).toMatchObject({ data: 1, live: false });
    await tick();
    expect(load).toHaveBeenCalledTimes(4);
    await act(async () => root.render(<></>));
    expect(watchers[0]!.stopped).toBe(true);
  });

  // Catches: a desk that stops answering in a fast market: every message drew the desk again at once, so eight charts asked for more work each second than a second holds. The figures it ended on were right.
  it('a fast market is drawn ten times a second at most, with every trade in what is drawn', async () => {
    let draws = 0;
    let drawnTrades: string[] = [];
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<string[]>> => ({ ok: true, data: [] }));
    const tape: LiveRead<string[]> = {
      channel: { ch: 'trades', market: 'BTC-PERP' },
      apply: (held, u) => (u.ch === 'trades' ? [...held, ...u.prints.map((print) => print.tradeId)] : undefined),
    };
    function Tape() {
      draws += 1;
      drawnTrades = useRead(load, 'live:tape', VENUE_POLL_MS, tape).data ?? [];
      return null;
    }
    await act(async () => root.render(<Tape />));
    await flush();
    draws = 0;
    const sent = Array.from({ length: 40 }, (_, n) => `t${n}`);
    for (const tradeId of sent) {
      const prints = [{ tradeId, price: '1', amount: '1', takerSide: null, tradedAt: '2026-12-22T00:00:00.000Z' }];
      act(() => watchers[0]!.watcher.update({ ch: 'trades', prints, at: 0 }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(25)));
    }
    await act(async () => void (await vi.advanceTimersByTimeAsync(PAINT_GAP_MS * 2)));
    expect(drawnTrades).toEqual(sent);
    expect(draws).toBeLessThanOrEqual(1_000 / PAINT_GAP_MS + 2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Catches: an update that arrived just before the connection dropped and is never drawn, so the desk holds an older price while it reads again; the stream and the reads each pass alone.
  it('a stream that is lost still shows the last update it brought, drawn yet or not', async () => {
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    load.mockImplementation(() => new Promise(() => undefined));
    act(() => watchers[0]!.watcher.update(book('7')));
    act(() => watchers[0]!.watcher.update(book('8')));
    expect(seen.get('book')?.data).toBe(7);
    act(() => watchers[0]!.watcher.down());
    expect(seen.get('book')).toMatchObject({ data: 8, live: false });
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

  // Catches: a quiet market's chart a whole minute behind: the app stops asking once the stream is up, so if the first update, a lost stream or a slower read sets the answer's time back, nothing moves it before the next minute turns; the rows are equal, so every other test sees the right data.
  it('an answer whose rows stay the same never goes back to an earlier time', async () => {
    const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 14, 54, second)).toISOString();
    const answers: ((second: number) => Promise<void>)[] = [];
    const load = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<ApiResult<Stamped>>((resolve) =>
          answers.push((second) =>
            act(async () => resolve({ ok: true, data: { asOf: at(second), value: [{ symbol: 'BTC-PERP', price: '60000' }] } })),
          ),
        ),
    );
    const stamped: LiveRead<Stamped> = {
      channel: { ch: 'candles', market: 'BTC-PERP', interval: '1m' },
      apply: (read, update) => ({ asOf: new Date(update.at).toISOString(), value: read.value.map((row) => ({ ...row })) }),
    };
    const update = (second: number) => act(() => watchers[0]!.watcher.update({ ch: 'trades', prints: [], at: Date.parse(at(second)) }));
    function Minute() {
      const read = useRead(load, 'live:rows', VENUE_POLL_MS, stamped);
      shown.asOf = useAsOf(read.data);
      return null;
    }
    await act(async () => root.render(<Minute />));
    await answers[0]!(58);
    expect(shown.asOf).toBe(at(58));
    update(60);
    expect(shown.asOf, 'the first update').toBe(at(60));
    await act(async () => watchers[0]!.watcher.down());
    expect(shown.asOf, 'a lost stream').toBe(at(60));
    expect(load).toHaveBeenCalledTimes(2);
    update(63);
    await answers[1]!(61);
    expect(shown.asOf, 'a read that was overtaken').toBe(at(63));
    update(64);
    await act(async () => void (await vi.advanceTimersByTimeAsync(PAINT_GAP_MS * 2)));
    expect(shown.asOf).toBe(at(64));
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
    for (let waited = VENUE_POLL_MS; waited <= 30_000; waited += VENUE_POLL_MS) await tick();
    expect(seen.get('book')).toMatchObject({ data: null, failure: { message: 'venue down' } });
  });

  const quietly = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  // Catches: yesterday's price read as live: while a stream claims to be up the desk stopped both asking and ageing the answer, so a stream that froze upstream held one price for ever; the number and its type stay right.
  it('a live answer nobody has renewed is asked for again, and gone past 30 s when nothing answers', async () => {
    let answer: ApiResult<number> = { ok: true, data: 1 };
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => answer);
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    act(() => watchers[0]!.watcher.update(book('7')));
    answer = { ok: true, data: 9 };
    await quietly(16_000);
    expect(seen.get('book')?.data).toBe(9);
    expect(load.mock.calls.length, 'a quiet market is not read at every interval').toBeLessThanOrEqual(3);
    answer = { ok: false, reason: 'unreachable', message: 'no answer' };
    await quietly(46_000);
    expect(seen.get('book')?.data).toBeNull();
    answer = { ok: true, data: 11 };
    await tick();
    expect(seen.get('book')?.data).toBe(11);
  });

  // Catches: an hour-old price kept as live after the computer slept, because the stream never said it had closed.
  it('an hour asleep: the old live answer goes at once and is read again, though the stream never closed', async () => {
    let answer: (value: ApiResult<number>) => void = () => undefined;
    const load = vi.fn((_signal: AbortSignal) => new Promise<ApiResult<number>>((resolve) => (answer = resolve)));
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await act(async () => answer({ ok: true, data: 1 }));
    act(() => watchers[0]!.watcher.update(book('7')));
    await quietly(2_500);
    vi.setSystemTime(Date.now() + 3_600_000);
    await quietly(5_000);
    expect(seen.get('book')?.data).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => answer({ ok: true, data: 12 }));
    expect(seen.get('book')?.data).toBe(12);
  });

  // Catches: an old price given a fresh age by the closing of its stream, so it stays on screen past its limit.
  it('a stream that closes does not make its last answer young again', async () => {
    let ok = true;
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> =>
      ok ? { ok: true, data: 1 } : { ok: false, reason: 'unreachable', message: 'no answer' },
    );
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    act(() => watchers[0]!.watcher.update(book('7')));
    ok = false;
    await quietly(14_000);
    await act(async () => watchers[0]!.watcher.down());
    await quietly(17_000);
    expect(seen.get('book')?.data).toBeNull();
  });

  // Catches: an hour of invented flat bars on the chart: a live candle joined to one from before the computer slept leaves a hole that the chart then fills, and every row in it is well formed.
  it('an update that skips past what is held is read again whole, not joined on', async () => {
    let rows = [1, 2];
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number[]>> => ({ ok: true, data: rows }));
    const next = (u: LiveUpdate) => (u.ch === 'candles' ? u.candle.t : 0);
    const counted: LiveRead<number[]> = {
      channel: { ch: 'candles', market: 'BTC-PERP', interval: '1m' },
      apply: (held, u) => (next(u) > held[held.length - 1]! ? [...held, next(u)] : held),
      skips: (held, u) => next(u) > held[held.length - 1]! + 1,
    };
    const drawnRows: number[][] = [];
    function Bars() {
      const read = useRead(load, 'live:bars', VENUE_POLL_MS, counted);
      if (read.data) drawnRows.push(read.data);
      return null;
    }
    const candle = (t: number): LiveUpdate => ({ ch: 'candles', candle: { t, o: '1', h: '1', l: '1', c: '1', v: '1' }, at: 0 });
    await act(async () => root.render(<Bars />));
    await flush();
    act(() => watchers[0]!.watcher.update(candle(3)));
    expect(drawnRows.at(-1)).toEqual([1, 2, 3]);
    rows = [1, 2, 3, 4, 5, 6];
    act(() => watchers[0]!.watcher.update(candle(6)));
    await flush();
    expect(drawnRows.at(-1)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(drawnRows).not.toContainEqual([1, 2, 3, 6]);
    expect(load).toHaveBeenCalledTimes(2);

    act(() => watchers[0]!.watcher.update(candle(9)));
    await flush();
    expect(drawnRows.at(-1), 'a market that did not trade in between').toEqual([1, 2, 3, 4, 5, 6, 9]);
    act(() => watchers[0]!.watcher.update(candle(10)));
    await flush();
    expect(load).toHaveBeenCalledTimes(3);
  });

  // Catches: prices that are back within seconds, and a page that calls them old for another minute.
  it('reads the whole at its own pace while it says that prices are away, and leaves it to the stream afterwards', async () => {
    let away = false;
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<{ away: boolean }>> => ({ ok: true, data: { away } }));
    const marks: LiveRead<{ away: boolean }> = {
      channel: { ch: 'marks' },
      refreshMs: 60_000,
      unsettled: (read) => read.away,
      apply: (read) => ({ ...read }),
    };
    const seen: (boolean | undefined)[] = [];
    function Markets() {
      seen.push(useRead(load, 'live:markets-away', 5_000, marks).data?.away);
      return null;
    }
    const tick = async (seconds: number) => {
      for (let s = 0; s < seconds; s += 1) {
        await act(async () => {
          watchers[0]!.watcher.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', '1']]), at: Date.now() });
          await vi.advanceTimersByTimeAsync(1_000);
        });
      }
    };
    await act(async () => root.render(<Markets />));
    await flush();
    await tick(20);
    expect(load).toHaveBeenCalledTimes(1);

    away = true;
    await act(async () => watchers[0]!.watcher.down());
    await flush();
    expect(seen.at(-1)).toBe(true);
    // the first price is back, and with it the stream; the whole still says "away"
    await tick(1);
    away = false;
    await tick(6);
    expect(seen.at(-1)).toBe(false);
    const read = load.mock.calls.length;
    await tick(30);
    expect(load).toHaveBeenCalledTimes(read);
  });

  // Catches: live marks parking `/venue/markets` forever so funding/OI/status go stale, or failing a 60 s refresh into a 1 ms retry loop, or dropping in-flight mark deltas.
  it('refreshes metadata every refreshMs while marks stay live, merges in-flight deltas, backs off on failure, and falls back when down', async () => {
    type MarketRow = { symbol: string; mark: string; funding: string };
    type MarketsAnswer = { asOf: string; value: MarketRow[] };
    const FALLBACK_MS = 5_000;
    const REFRESH_MS = 60_000;

    let funding = '0.0001';
    let failHttp = false;
    let pendingResolve: ((value: ApiResult<MarketsAnswer>) => void) | null = null;
    let holdNext = false;
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<MarketsAnswer>> => {
      if (holdNext) {
        holdNext = false;
        return new Promise<ApiResult<MarketsAnswer>>((resolve) => {
          pendingResolve = resolve;
        });
      }
      if (failHttp) return { ok: false, reason: 'unreachable', message: 'temporary 503' };
      return {
        ok: true,
        data: {
          asOf: new Date(Date.now()).toISOString(),
          value: [
            { symbol: 'BTC-PERP', mark: '95000', funding },
            { symbol: 'ETH-PERP', mark: '3200', funding },
          ],
        },
      };
    });

    const marksLive: LiveRead<MarketsAnswer> = {
      channel: { ch: 'marks' },
      refreshMs: REFRESH_MS,
      apply: (read, update) => {
        if (update.ch !== 'marks') return undefined;
        let next: MarketRow[] | null = null;
        for (let i = 0; i < read.value.length; i += 1) {
          const row = read.value[i]!;
          const mark = update.marks.get(row.symbol);
          if (typeof mark !== 'string' || row.mark === mark) continue;
          next ??= read.value.slice();
          next[i] = { ...row, mark };
        }
        return next === null
          ? { ...read, asOf: new Date(update.at).toISOString() }
          : { ...read, asOf: new Date(update.at).toISOString(), value: next };
      },
    };

    const box: { latest: SharedRead<MarketsAnswer> | null } = { latest: null };
    function Markets() {
      box.latest = useRead(load, 'live:markets-refresh', FALLBACK_MS, marksLive);
      return null;
    }

    await act(async () => root.render(<Markets />));
    await flush();
    expect(load).toHaveBeenCalledTimes(1);

    // Marks snapshot arrives -> live becomes true, HTTP polling slows to 60 s instead of 5 s.
    act(() =>
      watchers[0]!.watcher.update({
        ch: 'marks',
        whole: true,
        marks: new Map([
          ['BTC-PERP', '95001.5'],
          ['ETH-PERP', '3201.25'],
        ]),
        at: Date.now(),
      }),
    );
    expect(box.latest?.live).toBe(true);
    expect(box.latest?.data?.value[0]?.mark).toBe('95001.5');

    // Keep ticking marks every 5 s for 55 s: zero extra HTTP calls!
    for (let s = 5; s <= 55; s += 5) {
      await quietly(5_000);
      act(() =>
        watchers[0]!.watcher.update({
          ch: 'marks',
          whole: false,
          marks: new Map([['BTC-PERP', String(95001 + s)]]),
          at: Date.now(),
        }),
      );
    }
    expect(load).toHaveBeenCalledTimes(1);

    // At 60 s: metadata refresh fires once; two deltas arrive while it is in flight and both survive!
    funding = '0.0002';
    holdNext = true;
    await quietly(5_000);
    expect(load).toHaveBeenCalledTimes(2);
    act(() =>
      watchers[0]!.watcher.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', '95999.123456789']]), at: Date.now() }),
    );
    act(() => watchers[0]!.watcher.update({ ch: 'marks', whole: false, marks: new Map([['ETH-PERP', '3299.5']]), at: Date.now() }));
    await act(async () =>
      pendingResolve?.({
        ok: true,
        data: {
          asOf: new Date(Date.now()).toISOString(),
          value: [
            { symbol: 'BTC-PERP', mark: '95000', funding },
            { symbol: 'ETH-PERP', mark: '3200', funding },
          ],
        },
      }),
    );
    await flush();
    expect(box.latest?.data?.value).toEqual([
      { symbol: 'BTC-PERP', mark: '95999.123456789', funding: '0.0002' },
      { symbol: 'ETH-PERP', mark: '3299.5', funding: '0.0002' },
    ]);

    // If the next 60 s refresh fails while marks keep ticking, it retries after retryMs (5 s), NOT in a tight 1 ms loop.
    failHttp = true;
    for (let s = 5; s <= 55; s += 5) {
      await quietly(5_000);
      act(() => watchers[0]!.watcher.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', `960${s}`]]), at: Date.now() }));
    }
    expect(load).toHaveBeenCalledTimes(2);
    await quietly(5_000);
    expect(load).toHaveBeenCalledTimes(3);
    // Mark arrives 1 s later while retry timer is pending: should NOT loop immediately!
    await quietly(1_000);
    act(() => watchers[0]!.watcher.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', '96100']]), at: Date.now() }));
    await quietly(2_000);
    expect(load).toHaveBeenCalledTimes(3);
    failHttp = false;
    await quietly(1_500);
    expect(load).toHaveBeenCalledTimes(4);

    // When the marks stream drops, HTTP immediately resumes 5 s polling.
    await act(async () => watchers[0]!.watcher.down());
    await flush();
    expect(load).toHaveBeenCalledTimes(5);
    expect(box.latest?.live).toBe(false);
    await quietly(FALLBACK_MS);
    expect(load).toHaveBeenCalledTimes(6);
  });

  describe('with a listing that live marks only partly renew', () => {
    type Listing = AsOf<VenueMarket[]>;
    const LISTING_MS = 5_000;
    const T0 = Date.parse('2026-12-25T00:00:00.000Z');
    const iso = (second: number) => new Date(T0 + second * 1_000).toISOString();
    const row = (symbol: string, mark: string, lot: string) =>
      ({ symbol, lotSize: lot, mark: { known: true, value: mark }, feed: { known: false } }) as VenueMarket;
    const listed = (second: number, btc: string, eth: string, lot = '1'): ApiResult<Listing> => ({
      ok: true,
      data: { venueId: 'practice', asOf: iso(second), value: [row('BTC-PERP', btc, lot), row('ETH-PERP', eth, lot)] },
    });
    const marks = (second: number, said: Record<string, string>, whole = false) =>
      act(() => watchers[0]!.watcher.update({ ch: 'marks', whole, marks: new Map(Object.entries(said)), at: T0 + second * 1_000 }));
    let read: SharedRead<Listing>;
    let answer: ApiResult<Listing>;
    const load = vi.fn(async (_signal: AbortSignal) => answer);
    const listingLive = liveMarks();
    function Listed() {
      read = useRead(load, 'live:listing', LISTING_MS, listingLive);
      return null;
    }
    const shown = () => read.data?.value.map((one) => (one.mark.known ? one.mark.value : null));
    /** The stream goes on for this many seconds, with a new price for BTC in each fifth one. */
    const streaming = async (from: number, seconds: number) => {
      for (let s = from + 5; s <= from + seconds; s += 5) {
        await quietly(5_000);
        marks(s, { 'BTC-PERP': String(100_000 + s) });
      }
      await quietly(200);
    };
    const open = async () => {
      vi.setSystemTime(T0);
      load.mockClear();
      answer = listed(0, '95000', '3200');
      await act(async () => root.render(<Listed />));
      await flush();
      marks(0, { 'BTC-PERP': '95000', 'ETH-PERP': '3200' }, true);
      expect(read.live).toBe(true);
    };

    // Catches: somebody who may no longer have the listing keeps it for as long as the public marks run, and is never told to verify.
    it('a refusal takes the listing away at once, and no mark brings it back or hides the refusal', async () => {
      await open();
      answer = { ok: false, reason: 'forbidden', code: 'denied.kyc_required', message: 'Verify first', status: 403 };
      await streaming(0, 65);
      expect(load.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(read).toMatchObject({ data: null, failure: { code: 'denied.kyc_required' } });
      expect(read.lastSaid ?? null).toBeNull();
      await streaming(65, 30);
      expect(read).toMatchObject({ data: null, failure: { code: 'denied.kyc_required' } });
      answer = listed(95, '100095', '3200', '2');
      await quietly(LISTING_MS);
      expect(read).toMatchObject({ failure: null, live: true });
      expect(shown()).toEqual(['100095', '3200']);
    });

    // Catches: rules and funding from before an outage read as current, because the marks go on renewing the whole answer.
    it('a listing that can’t be read grows old while the marks run, and says so', async () => {
      await open();
      await streaming(0, 55);
      answer = { ok: false, reason: 'unreachable', message: 'no answer' };
      await streaming(55, 10);
      expect(read.data).not.toBeNull();
      expect(read.failure).toMatchObject({ message: 'no answer' });
      const asked = load.mock.calls.length;
      await streaming(65, 30);
      expect(read).toMatchObject({ data: null, failure: { message: 'no answer' } });
      expect(load.mock.calls.length - asked, 'asked again every few seconds, not in a loop').toBeLessThanOrEqual(8);
    });

    // Catches: the price jumps back once a minute, when the listing comes out of a cache; or an older set of marks overtakes the first listing.
    it('an older listing never moves a live mark back, and older marks never overtake a newer listing', async () => {
      vi.setSystemTime(T0);
      load.mockClear();
      let first: (value: ApiResult<Listing>) => void = () => undefined;
      load.mockImplementationOnce(() => new Promise((resolve) => (first = resolve)));
      await act(async () => root.render(<Listed />));
      marks(-5, { 'BTC-PERP': '90000', 'ETH-PERP': '3000' }, true);
      await act(async () => first(listed(0, '95000', '3200')));
      expect(shown()).toEqual(['95000', '3200']);

      await streaming(0, 55);
      const asked = load.mock.calls.length;
      answer = listed(40, '100040', '3240', '2');
      await streaming(55, 10);
      expect(load).toHaveBeenCalledTimes(asked + 1);
      expect(read.data?.value[0]?.lotSize).toBe('2');
      expect(shown(), 'the newer live price, and the newer listed one').toEqual(['100065', '3240']);
      marks(50, { 'BTC-PERP': '100050' });
      await quietly(200);
      expect(shown()).toEqual(['100065', '3240']);
      expect(read.data?.asOf).toBe(iso(65));
    });

    // Catches: while the full listing is on its way after a pause, an ETH update makes the old BTC mark look current.
    it('keeps the previous marks dated on return until a full answer, preserving newer deltas', async () => {
      await open();
      let finish: (value: ApiResult<Listing>) => void = () => undefined;
      load.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const show = (value: 'visible' | 'hidden') => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      try {
        act(() => show('hidden'));
        vi.setSystemTime(T0 + 20_000);
        await act(async () => show('visible'));
        expect(read.unsure).toBe(true);
        marks(21, { 'ETH-PERP': '3201' });
        await quietly(200);
        expect(read.unsure).toBe(true);
        expect(read.data?.asOf).toBe(iso(0));
        await act(async () => finish(listed(20, '95100', '3200')));
        expect(shown()).toEqual(['95100', '3201']);
        expect(read.unsure).toBeFalsy();
        expect(load).toHaveBeenCalledTimes(2);
      } finally {
        Reflect.deleteProperty(document, 'visibilityState');
      }
    });

    it('publishes the refreshed rules with the newer live mark in a single answer', async () => {
      await open();
      marks(5, { 'BTC-PERP': '95005' });
      await quietly(200);
      const one = venueRead('live:listing', load, LISTING_MS, listingLive);
      const heard: unknown[] = [];
      const stop = one.subscribe(() => {
        const btc = one.getSnapshot().data?.value[0];
        heard.push([btc?.lotSize, btc?.mark]);
      });
      try {
        answer = listed(4, '95004', '3204', '2');
        await act(async () => read.reload());
        expect(heard).toEqual([['2', { known: true, value: '95005' }]]);
        expect(shown()).toEqual(['95005', '3204']);
      } finally {
        stop();
      }
    });

    it('keeps the newer listing time when prices stayed the same and a delayed mark arrives', async () => {
      await open();
      answer = listed(10, '95000', '3200');
      await act(async () => read.reload());
      expect(clockOf(read.data).asOf()).toBe(iso(10));
      marks(5, { 'BTC-PERP': '95005' });
      await quietly(200);
      expect(shown()).toEqual(['95000', '3200']);
      expect(clockOf(read.data).asOf()).toBe(iso(10));
      marks(11, { 'BTC-PERP': '95011' });
      await quietly(200);
      expect(shown()).toEqual(['95011', '3200']);
    });

    // Catches: a market whose feed is gone keeps its last price, under a time that the other markets renew.
    it('a market the stream drops has no mark, also after the next listing, until the stream has it again', async () => {
      await open();
      marks(1, { 'ETH-PERP': '3201' }, true);
      await quietly(200);
      expect(shown()).toEqual([null, '3201']);
      answer = listed(0, '95000', '3200');
      for (let s = 5; s <= 65; s += 5) {
        await quietly(5_000);
        marks(s, { 'ETH-PERP': String(3_200 + s) });
      }
      await quietly(200);
      expect(load).toHaveBeenCalledTimes(2);
      expect(shown()).toEqual([null, '3265']);
      marks(66, { 'BTC-PERP': '95066', 'ETH-PERP': '3266' }, true);
      await quietly(200);
      expect(shown()).toEqual(['95066', '3266']);
      // A list without a single mark is no stream: the listing is asked for as if there were none.
      marks(67, {}, true);
      await flush();
      expect(load).toHaveBeenCalledTimes(3);
      expect(read.live).toBe(false);
    });

    // Catches: funding and rules that stand still for an hour after the computer's clock was put back.
    it('a clock that was put back an hour doesn’t hold up the next listing', async () => {
      await open();
      await quietly(5_000);
      vi.setSystemTime(Date.now() - 3_600_000);
      marks(5, { 'BTC-PERP': '95005' });
      await quietly(16_000);
      expect(load).toHaveBeenCalledTimes(2);
      marks(21, { 'BTC-PERP': '95021' });
      await quietly(14_000);
      expect(load, 'once, not in a loop').toHaveBeenCalledTimes(2);
    });
  });

  // Catches: a book, tape or chart that asks every two seconds, or stops showing its stream, after one failed read, because a listing needs that.
  it('a stream that brings the whole answer is not held back by a read that failed', async () => {
    let result: ApiResult<number> = { ok: true, data: 1 };
    const load = vi.fn(async (_signal: AbortSignal): Promise<ApiResult<number>> => result);
    await act(async () => root.render(<LivePanel name="book" load={load} />));
    await flush();
    act(() => watchers[0]!.watcher.update(book('7')));
    result = { ok: false, reason: 'forbidden', message: 'not now' };
    await quietly(15_100);
    expect(load).toHaveBeenCalledTimes(2);
    expect(seen.get('book')).toMatchObject({ data: 7, failure: { message: 'not now' }, live: true });
    await quietly(10_000);
    expect(load).toHaveBeenCalledTimes(2);
    act(() => watchers[0]!.watcher.update(book('8')));
    await quietly(200);
    expect(seen.get('book')).toMatchObject({ data: 8, failure: null, live: true });
  });
});

describe('a read that keeps its last answer', () => {
  afterEach(forgetLastAnswers);
  /** What each read had to show at the moment it was opened, before anybody answered. */
  const startsFrom: Array<number | null> = [];
  type CandlesProps = { load: () => Promise<ApiResult<number>>; readKey: string; keeps?: boolean; live?: LiveRead<number> };
  function Candles({ load, readKey, keeps = true, live }: CandlesProps) {
    const one = useMemo(() => venueRead(readKey, load, VENUE_POLL_MS, live, VENUE_POLL_MS, keeps), [readKey, load, live, keeps]);
    const opened = useCallback(
      (changed: () => void) => {
        const stop = one.subscribe(changed);
        startsFrom.push(one.getSnapshot().data);
        return stop;
      },
      [one],
    );
    useSyncExternalStore(opened, one.getSnapshot);
    return null;
  }
  const answers = (value: number) => vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: value }));
  const show = (readKey: string, load: () => Promise<ApiResult<number>>, keeps?: boolean) =>
    act(async () => root.render(<Candles load={load} readKey={readKey} keeps={keeps} />));
  beforeEach(() => void startsFrom.splice(0));

  // Catches: a market opened again starting from nothing, or its old answer standing as the newest without a fresh read; both are well typed.
  it('starts from it when the market is opened again, and reads again as soon as a poll is due', async () => {
    const eth = answers(1);
    await show('candles:ETH', eth);
    await flush();
    await show('candles:BTC', answers(2));
    await flush();
    await show('candles:ETH', eth);
    expect(startsFrom).toEqual([null, null, 1]);
    expect(eth, 'the answer is younger than one poll').toHaveBeenCalledTimes(1);
    await tick();
    expect(eth).toHaveBeenCalledTimes(2);

    await show('candles:BTC', answers(2));
    vi.setSystemTime(Date.now() + VENUE_POLL_MS);
    await show('candles:ETH', eth);
    expect(eth, 'the answer is a poll old').toHaveBeenCalledTimes(3);
  });

  // Catches: a live price taken as proof that the kept answer is whole, so what traded between the two is never read.
  it('still reads once when live prices arrive first', async () => {
    let push: LiveWatcher | undefined;
    const was = setLiveMarketForTests({
      watch: (_channel: LiveChannel, watcher: LiveWatcher) => {
        push = watcher;
        return () => undefined;
      },
    });
    const live: LiveRead<number> = { channel: { ch: 'book', market: 'SOL-PERP' }, apply: () => 9 };
    readAhead('candles:SOL', answers(4));
    await flush();
    const sol = answers(5);
    await act(async () => root.render(<Candles load={sol} readKey="candles:SOL" live={live} />));
    act(() => push!.update({ ch: 'book', bids: [['9', '1']], asks: [], at: 0 }));
    expect(sol).not.toHaveBeenCalled();
    await tick();
    expect(sol).toHaveBeenCalledTimes(1);
    setLiveMarketForTests(was);
  });

  // Catches: an old book or tape price reaching the ticket: only a read that asks for it may start from its last answer.
  it('never for a read that did not ask for it', async () => {
    await show('best:ETH', answers(1), false);
    await flush();
    await show('best:BTC', answers(2), false);
    await show('best:ETH', answers(3), false);
    expect(startsFrom).toEqual([null, null, null]);
  });

  // Catches: candles from minutes ago drawn as the market now.
  it('not once it is older than half a minute', async () => {
    await show('candles:ETH', answers(1));
    await flush();
    await act(async () => root.render(null));
    vi.setSystemTime(Date.now() + 30_001);
    await show('candles:ETH', answers(3));
    expect(startsFrom).toEqual([null, null]);
  });

  // Catches: a market read ahead and then asked for a second time, or its answer lost because it came after the press.
  it('takes an answer read ahead, before the market is opened or while it opens, and asks for nothing twice', async () => {
    readAhead('candles:SOL', answers(4));
    await flush();
    const sol = answers(5);
    await show('candles:SOL', sol);
    expect(startsFrom).toEqual([4]);
    expect(sol).not.toHaveBeenCalled();

    let answer!: (value: ApiResult<number>) => void;
    readAhead('candles:DOGE', () => new Promise<ApiResult<number>>((done) => (answer = done)));
    const doge = answers(7);
    await act(async () => root.render(<Panel name="doge" load={doge} readKey="candles:DOGE" />));
    expect(seen.get('doge')?.data).toBeNull();
    await act(async () => answer({ ok: true, data: 6 }));
    expect(seen.get('doge')?.data).toBe(6);
    expect(doge).not.toHaveBeenCalled();
    await tick();
    expect(seen.get('doge')?.data).toBe(7);
  });

  // Catches: a chart left waiting on the read of a row the pointer has long left: once its chart is open, that read is the chart's own.
  it('a read ahead that a chart took is not let go for the next four rows, and stops when the chart leaves', async () => {
    let asked: AbortSignal | undefined;
    const never = (signal: AbortSignal) => {
      asked ??= signal;
      return new Promise<ApiResult<number>>(() => undefined);
    };
    readAhead('candles:DOGE', never);
    await act(async () => root.render(<Panel name="doge" load={never} readKey="candles:DOGE" />));
    for (const market of ['A', 'B', 'C', 'D']) readAhead(`candles:${market}`, () => new Promise(() => undefined));
    expect(asked!.aborted).toBe(false);
    await act(async () => root.render(null));
    expect(asked!.aborted).toBe(true);
  });

  // Catches: a pointer moved over forty rows sending forty reads at the venue's limit.
  it('reads at most four ahead at once: the oldest is let go', () => {
    const signals = new Map<string, AbortSignal>();
    for (const market of ['A', 'B', 'C', 'D', 'E', 'F'])
      readAhead(`candles:${market}`, (signal) => {
        signals.set(market, signal);
        return new Promise(() => undefined);
      });
    expect([...signals].filter(([, signal]) => !signal.aborted).map(([market]) => market)).toEqual(['C', 'D', 'E', 'F']);
  });
});

describe('the exchange’s record after a new fill', () => {
  // each test its own person: how long ago the record was asked for is remembered for everybody
  const setUp = async (
    owner: string,
    record = vi.fn(async () => ({ ok: true as const, data: { value: 'record', asOf: String(Date.now()) } })),
    whose = owner,
    ids = ['1'],
  ) => {
    const fills = async () => ({ ok: true as const, data: { value: ids.map((fillId) => ({ fillId })), asOf: String(Date.now()) } });
    const stops = [
      venueRead(`f:${owner}:origins`, fills, VENUE_POLL_MS).subscribe(() => undefined),
      venueRead(`perps-account-history:${whose}:all`, record, 60_000).subscribe(() => undefined),
    ];
    await flush();
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    return {
      record,
      pass,
      fill: (id: string) => void (ids = [id, ...ids]),
      change: (to: (was: string[]) => string[]) => void (ids = to(ids)),
      stop: () => stops.forEach((one) => one()),
    };
  };

  // Catches: Home saying "Checking…" for up to 59 s after a stop, because the record was only read once a minute (#19868).
  it('is asked for within seconds, also while the trade still reads as open', async () => {
    const t = await setUp('0xone');
    await t.pass(15_000);
    expect(t.record).toHaveBeenCalledTimes(1);
    t.fill('2');
    await t.pass(VENUE_POLL_MS + 1_000);
    expect(t.record).toHaveBeenCalledTimes(2);
    t.stop();
  });

  it('is asked for twice at most by ten fills in a row, the last time after the last of them', async () => {
    const t = await setUp('0xten');
    await t.pass(15_000);
    for (let i = 0; i < 10; i++) {
      t.fill(`row-${i}`);
      await t.pass(900);
    }
    const lastFill = Date.now();
    await t.pass(15_000);
    expect(t.record).toHaveBeenCalledTimes(3);
    expect(Number((await t.record.mock.results.at(-1)!.value).data.asOf)).toBeGreaterThan(lastFill);
    t.stop();
  });

  it('is left alone by the same fills read again and by somebody else’s', async () => {
    const t = await setUp('0xmine');
    const other = await setUp('0xother', t.record, '0xmine');
    const asked = t.record.mock.calls.length;
    other.fill('9');
    await t.pass(20_000);
    expect(t.record).toHaveBeenCalledTimes(asked);
    t.stop();
    other.stop();
  });

  // Catches: a fill missed because it doesn't stand on top, or the record asked for though every fill was known.
  it.each<[string, (ids: string[]) => string[], boolean]>([
    ['the same ones', (ids) => ids, false],
    ['one on top', (ids) => ['new', ...ids], true],
    ['one on top while the oldest leaves', (ids) => ['new', ...ids.slice(0, -1)], true],
    ['one in the middle', (ids) => ids.toSpliced(5_000, 0, 'new'), true],
    ['one in the place of another', (ids) => ids.with(5_000, 'new'), true],
    ['one at the end', (ids) => [...ids, 'new'], true],
    ['fewer', (ids) => ids.toSpliced(5_000, 3), false],
    ['none', () => [], false],
    ['another order', (ids) => ids.toReversed(), false],
    ['one of them twice', (ids) => [ids[7_000]!, ...ids], false],
  ])('of 10,000 fills, then %s', async (name, change, asks) => {
    const owner = `0xlong-${name.replaceAll(' ', '-')}`;
    const t = await setUp(
      owner,
      undefined,
      owner,
      Array.from({ length: 10_000 }, (_, at) => `f${at}`),
    );
    await t.pass(15_000);
    expect(t.record).toHaveBeenCalledTimes(1);
    t.change(change);
    await t.pass(VENUE_POLL_MS + 1_000);
    expect(t.record).toHaveBeenCalledTimes(asks ? 2 : 1);
    t.stop();
  });

  it('looks at no fill when the list itself is the same one', async () => {
    let looked = 0;
    const value = Array.from({ length: 10_000 }, (_, at) => ({
      get fillId() {
        looked += 1;
        return `f${at}`;
      },
    }));
    let part = 'first';
    const heard = vi.fn();
    const stop = venueRead('f:0xsame:origins', async () => ({ ok: true as const, data: { value, part } }), VENUE_POLL_MS).subscribe(heard);
    await flush();
    heard.mockClear();
    looked = 0;
    part = 'second';
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 1_000)));
    expect(heard).toHaveBeenCalled();
    expect(looked).toBe(0);
    stop();
  });
});

describe('visibility pause and account reads', () => {
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('pauses polling while hidden and resumes immediately when returning overdue', async () => {
    let n = 0;
    const load = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: ++n }));
    await act(async () => root.render(<Panel name="p" load={load} readKey="vis:test" />));
    await flush();
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => setHidden(true));
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS * 5)));
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => setHidden(false));
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(seen.get('p')?.data).toBe(2);
  });

  // Catches: an alert that nobody hears because the tab behind another one stopped asking, and one that goes on asking when its sound is off.
  it('reads on while hidden what an alert rings by, and only until nobody listens', async () => {
    const load = vi.fn(() => Promise.resolve({ ok: true as const, data: 1 }));
    await act(async () => root.render(<Panel name="alerts" load={load} readKey="next-watched:somebody" />));
    const end = keepsReadingUnseen('next-watched:somebody');
    act(() => setHidden(true));
    load.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * VENUE_POLL_MS)));
    expect(load.mock.calls.length).toBeGreaterThan(1);
    end();
    await act(async () => void (await vi.advanceTimersByTimeAsync(2 * VENUE_POLL_MS)));
    load.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(5 * VENUE_POLL_MS)));
    expect(load).not.toHaveBeenCalled();
  });

  it('coalesces visibilitychange, woke, and online after 1h asleep into one single fetch without aborting it', async () => {
    let wakeAborts = 0;
    let calls = 0;
    let resolveWake!: () => void;
    const load = vi.fn(async (signal: AbortSignal): Promise<ApiResult<number>> => {
      calls += 1;
      if (calls === 1) return { ok: true, data: 1 };
      signal.addEventListener('abort', () => {
        wakeAborts += 1;
      });
      await new Promise<void>((resolve) => {
        resolveWake = resolve;
      });
      return { ok: true, data: calls };
    });
    await act(async () => root.render(<Panel name="p" load={load} readKey="p:0xsleep:true" />));
    await flush();
    expect(calls).toBe(1);

    await act(async () => setHidden(true));
    vi.setSystemTime(Date.now() + 3_600_000);
    await act(async () => {
      setHidden(false);
      window.dispatchEvent(new Event('online'));
    });
    expect(calls).toBe(2);
    expect(wakeAborts).toBe(0);
    await act(async () => {
      resolveWake();
      await flush();
    });
    expect(seen.get('p')?.data).toBe(2);
  });

  // Catches: hiding and showing the tab within 250 ms of a completed read starving polling permanently.
  it('keeps polling after a brief tab hide/show within 250 ms of a completed read', async () => {
    let n = 0;
    const load = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: ++n }));
    await act(async () => root.render(<Panel name="p" load={load} readKey="vis:quick-flip" />));
    await flush();
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(50);
      setHidden(true);
    });
    await act(async () => {
      vi.advanceTimersByTime(50);
      setHidden(false);
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS * 3)));
    expect(load.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  // Catches: warm market cache resurrecting a failed read as healthy or leaking private account answers across remounts.
  it('only caches public opt-in reads without failure, never failed reads or default account reads', async () => {
    let fail = false;
    const marketLoad = vi.fn(async (): Promise<ApiResult<number>> =>
      fail ? { ok: false, reason: 'unreachable', message: 'down' } : { ok: true, data: 42 },
    );
    const pub = venueRead('venue-book:TEST-CACHE', marketLoad, VENUE_POLL_MS, undefined, VENUE_POLL_MS, true);
    const stop1 = pub.subscribe(() => undefined);
    await flush();
    expect(pub.getSnapshot().data).toBe(42);
    stop1();

    // Opt-in healthy read starts warm on remount.
    const stop2 = pub.subscribe(() => undefined);
    expect(pub.getSnapshot().data).toBe(42);
    // Next poll fails: unmounting while failed must drop any previously kept healthy snapshot.
    fail = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS)));
    expect(pub.getSnapshot().failure).not.toBeNull();
    stop2();

    const stop3 = pub.subscribe(() => undefined);
    expect(pub.getSnapshot().data).toBeNull();
    stop3();
    forgetLastAnswers();

    // Default venueRead (keepsLastAnswer = false) never caches private reads across unmount/remount.
    let balance = 100;
    const acctLoad = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: balance }));
    const acct = venueRead('b:0xnocache', acctLoad, 10_000);
    const stopA = acct.subscribe(() => undefined);
    await flush();
    expect(acct.getSnapshot().data).toBe(100);
    stopA();

    balance = 40;
    const stopB = acct.subscribe(() => undefined);
    expect(acct.getSnapshot().data).toBeNull();
    await flush();
    expect(acct.getSnapshot().data).toBe(40);
    stopB();
  });

  // Catches: a trade opened in another tab, and this one saying "nothing open" from what it had read before it was out of sight.
  it('an account read before the page was out of sight is asked for again at once, and doesn’t speak for now until it answered', async () => {
    let [n, answers] = [0, (): void => undefined];
    const load = vi.fn((): Promise<ApiResult<number>> => new Promise((go) => (answers = () => go({ ok: true, data: (n += 1) }))));
    await act(async () => root.render(<Panel name="p" load={load} readKey="p:0xabc:true" />));
    await act(async () => answers());
    expect(seen.get('p')).toMatchObject({ data: 1 });
    expect(seen.get('p')?.unsure).toBeUndefined();
    const readAt = Date.now();
    expect(speaksForNow(readAt)).toBe(true);
    const heard = vi.fn();
    const stop = onLookAgain(heard);

    await act(async () => setHidden(true));
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 500)));
    await act(async () => setHidden(false));
    expect(load).toHaveBeenCalledTimes(2);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(speaksForNow(readAt)).toBe(false);
    // what it had said stays where it is
    expect(seen.get('p')).toMatchObject({ data: 1, unsure: true, failure: null });

    await act(async () => answers());
    expect(seen.get('p')).toMatchObject({ data: 2 });
    expect(seen.get('p')?.unsure).toBeUndefined();

    // the same once nobody has answered for a while
    await act(async () => void (await vi.advanceTimersByTimeAsync(9_000)));
    expect(seen.get('p')?.unsure).toBeUndefined();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_100)));
    expect(seen.get('p')).toMatchObject({ data: 2, unsure: true });
    stop();
  });

  it('pauses parked live-backed reads while hidden and catches up on return', async () => {
    let push: LiveWatcher | undefined;
    const was = setLiveMarketForTests({
      watch: (_channel: LiveChannel, watcher: LiveWatcher) => {
        push = watcher;
        return () => undefined;
      },
    });
    const load = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: 1 }));
    const live: LiveRead<number> = { channel: { ch: 'book', market: 'BTC-PERP' }, apply: () => 2 };
    function Parked() {
      seen.set('parked', useRead(load, 'vis:parked', VENUE_POLL_MS, live));
      return null;
    }
    try {
      await act(async () => root.render(<Parked />));
      await flush();
      act(() => push?.update({ ch: 'book', bids: [['2', '1']], asks: [], at: 0 }));
      expect(load).toHaveBeenCalledTimes(1);

      await act(async () => setHidden(true));
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
      expect(load).toHaveBeenCalledTimes(1);

      await act(async () => setHidden(false));
      await flush();
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      setLiveMarketForTests(was);
    }
  });

  // Catches: hidden tabs keeping live WebSocket subscriptions decoding and diffing market ticks, or returning with stale prices looking live.
  it('unsubscribes live streams after staying hidden, dates the last value on return, and clears unsure once fresh data arrives', async () => {
    let activeSubs = 0;
    let push: LiveWatcher | undefined;
    const was = setLiveMarketForTests({
      watch: (_channel: LiveChannel, watcher: LiveWatcher) => {
        activeSubs += 1;
        push = watcher;
        return () => {
          activeSubs -= 1;
        };
      },
    });
    const load = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: true, data: 100 }));
    const live: LiveRead<number> = {
      channel: { ch: 'book', market: 'BTC-PERP' },
      apply: (_prev, update) => (update.ch === 'book' ? Number(update.bids[0]?.[0] ?? 100) : undefined),
    };
    function LiveBook() {
      seen.set('live-hidden', useRead(load, 'vis:live-hidden', VENUE_POLL_MS, live));
      return null;
    }
    try {
      await act(async () => root.render(<LiveBook />));
      await flush();
      expect(activeSubs).toBe(1);
      act(() => push?.update({ ch: 'book', bids: [['101', '1']], asks: [], at: Date.now() }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
      expect(seen.get('live-hidden')).toMatchObject({ data: 101, live: true });

      // Staying hidden past HIDE_LIVE_MS (2s) unsubscribes the WS channel.
      await act(async () => setHidden(true));
      await act(async () => void (await vi.advanceTimersByTimeAsync(2_500)));
      expect(activeSubs).toBe(0);

      // Returning immediately re-subscribes and marks the cached price unsure until a fresh snapshot lands.
      await act(async () => setHidden(false));
      expect(activeSubs).toBe(1);
      expect(seen.get('live-hidden')).toMatchObject({ data: 101, unsure: true });

      act(() => push?.update({ ch: 'book', bids: [['102', '1']], asks: [], at: Date.now() }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
      expect(seen.get('live-hidden')).toMatchObject({ data: 102, live: true });
      expect(seen.get('live-hidden')?.unsure).toBeUndefined();
    } finally {
      setLiveMarketForTests(was);
    }
  });

  // Catches: money that came or went elsewhere shown beside positions, orders and fills from before it, until each is asked for on its own turn.
  it('asks again at once for all else about a flat account when its balance changes', async () => {
    const owner = '0xflatbalance';
    let balance = '100';
    let summaryCalls = 0;
    let positionCalls = 0;
    let orderCalls = 0;
    let fillCalls = 0;
    let levCalls = 0;
    let roomCalls = 0;
    let balanceCalls = 0;
    const SELDOM_MS = 15_000;

    const loadBalances = vi.fn(async () => {
      balanceCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: [{ asset: 'USDC', total: balance }] } };
    });
    const loadSummary = vi.fn(async () => {
      summaryCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: { accountValue: balance } } };
    });
    const loadOrders = vi.fn(async () => {
      orderCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: [] } };
    });
    const loadPositions = vi.fn(async () => {
      positionCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: [] } };
    });
    const loadFills = vi.fn(async () => {
      fillCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: [] } };
    });
    const loadLev = vi.fn(async () => {
      levCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: { leverageBps: 50_000 } } };
    });
    const loadRoom = vi.fn(async () => {
      roomCalls += 1;
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value: { room: balance } } };
    });

    function Probe() {
      useRead(loadBalances, `b:${owner}`, VENUE_POLL_MS);
      useRead(loadSummary, `perps-account-summary:${owner}`, SELDOM_MS);
      useRead(loadOrders, `o:${owner}`, SELDOM_MS);
      useRead(loadPositions, `p:${owner}:true`, SELDOM_MS);
      useRead(loadFills, `f:${owner}`, SELDOM_MS);
      useRead(loadLev, `lev:${owner}:BTC-PERP`, SELDOM_MS);
      useRead(loadRoom, `room:${owner}:BTC-PERP`, SELDOM_MS);
      return null;
    }

    await act(async () => root.render(<Probe />));
    await flush();
    expect([balanceCalls, summaryCalls, orderCalls, positionCalls, fillCalls, levCalls, roomCalls]).toEqual([1, 1, 1, 1, 1, 1, 1]);

    balance = '250';
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS)));
    expect(balanceCalls).toBe(2);
    expect(summaryCalls).toBe(2);
    expect(orderCalls).toBe(2);
    expect(positionCalls).toBe(2);
    expect(fillCalls).toBe(2);
    expect(levCalls).toBe(2);
    expect(roomCalls).toBe(2);
  });

  // Catches: a venue-confirmed cancel staying on screen for 2 s (VENUE_POLL_MS) when the first open-orders poll after submit still returns it.
  it('reconciles venue-confirmed cancels immediately and fast-polls past one lagging open-orders read', async () => {
    const owner = '0xcancelreconcile';
    let calls = 0;
    const box: { latest: { value: Array<{ venueClientOrderId: string }> } | null } = { latest: null };
    const loadOrders = vi.fn(async () => {
      calls += 1;
      const value = calls <= 2 ? [{ venueClientOrderId: '0xaa' }, { venueClientOrderId: '0xbb' }] : [{ venueClientOrderId: '0xbb' }];
      return { ok: true as const, data: { asOf: new Date(Date.now()).toISOString(), value } };
    });

    function Probe() {
      const read = useRead(loadOrders, `o:${owner}`, VENUE_POLL_MS);
      box.latest = read.data;
      return null;
    }

    await act(async () => root.render(<Probe />));
    await flush();
    expect(box.latest?.value.map((o) => o.venueClientOrderId)).toEqual(['0xaa', '0xbb']);

    await act(async () => reconcileCanceledOrders(owner, ['0xAA']));
    expect(box.latest?.value.map((o) => o.venueClientOrderId)).toEqual(['0xbb']);

    // Poll #2 still lags and returns 0xaa; reconciled snapshot stays clean and schedules fast follow-up (150 ms) instead of 2 s.
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS)));
    expect(calls).toBe(2);
    expect(box.latest?.value.map((o) => o.venueClientOrderId)).toEqual(['0xbb']);

    await act(async () => void (await vi.advanceTimersByTimeAsync(150)));
    expect(calls).toBe(3);
    expect(box.latest?.value.map((o) => o.venueClientOrderId)).toEqual(['0xbb']);

    // Once venue caught up on poll #3, fast polling stops and normal 2 s cadence resumes.
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    expect(calls).toBe(3);
  });

  // Catches: live book, trades, and marks arriving on the same tick painting across 3 separate frames instead of 1 batched frame.
  it('coalesces multiple ready paced feeds into one animation frame', async () => {
    paceStartsAfresh();
    const rafCallbacks: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    globalThis.cancelAnimationFrame = vi.fn();
    const painted: string[] = [];
    const a = pacedPaint(() => painted.push('a'));
    const b = pacedPaint(() => painted.push('b'));
    const c = pacedPaint(() => painted.push('c'));
    try {
      a.ask();
      b.ask();
      c.ask();
      // First feed paints immediately on a free frame; b and c wait for the next rAF and coalesce into one callback.
      expect(painted).toEqual(['a']);
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(rafCallbacks).toHaveLength(1);
      rafCallbacks[0]!(performance.now());
      expect(painted).toEqual(['a', 'b', 'c']);
    } finally {
      a.drop();
      b.drop();
      c.drop();
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });

  // Catches: first Desk visit waiting 380ms for a heavy HTTP /venue/book batch while the live WS book arrived in 3ms, or seeding from a stale post-sleep frame.
  it('seeds a live book immediately from an open WS snapshot, skips redundant HTTP, falls back on down(), and refuses stale frames', async () => {
    vi.setSystemTime(Date.parse('2026-12-25T12:00:00.000Z'));
    let open = true;
    const watchers = new Map<string, Set<LiveWatcher>>();
    const prevMarket = setLiveMarketForTests({
      isOpen: () => open,
      watch(channel: LiveChannel, watcher: LiveWatcher) {
        const key = `${channel.ch}:${'market' in channel ? channel.market : '*'}`;
        let set = watchers.get(key);
        if (!set) watchers.set(key, (set = new Set()));
        set.add(watcher);
        return () => void set?.delete(watcher);
      },
    });
    try {
      const httpBook = vi.fn(async () => ({
        ok: true as const,
        data: {
          venueId: 'practice',
          asOf: new Date(Date.now()).toISOString(),
          test: true,
          value: { symbol: 'BTC-PERP', bids: [{ price: '59000', amount: '1' }], asks: [{ price: '61000', amount: '1' }] },
        },
      }));
      const read = venueRead<BookRead>('venue-book:SEED-BTC', httpBook, VENUE_POLL_MS, liveBook('BTC-PERP', 20), VENUE_POLL_MS, true);
      const stop = read.subscribe(() => undefined);
      // Open WS gets a brief head start before redundant HTTP fires.
      expect(httpBook).toHaveBeenCalledTimes(0);

      // A stale frame (>= 15s old) is refused and never seeds as live.
      const wsSet = watchers.get('book:BTC-PERP')!;
      for (const w of wsSet) {
        w.update({ ch: 'book', bids: [['50000', '1']], asks: [['50001', '1']], at: Date.now() - 60_000 });
      }
      expect(read.getSnapshot().data).toBeNull();

      // Fresh WS snapshot seeds immediately (0ms, no 100ms pacedPaint delay) and parks HTTP.
      for (const w of wsSet) {
        w.update({ ch: 'book', bids: [['60000', '2']], asks: [['60001', '3']], at: Date.now() });
      }
      expect(read.getSnapshot().data?.value.bids[0]).toEqual({ price: '60000', amount: '2' });
      expect(read.getSnapshot().live).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(httpBook).toHaveBeenCalledTimes(0);
      stop();

      // When WS fails with down() before delivering, HTTP fallback runs immediately without waiting 150ms.
      const httpFallback = vi.fn(async () => ({
        ok: true as const,
        data: {
          venueId: 'practice',
          asOf: new Date(Date.now()).toISOString(),
          test: true,
          value: { symbol: 'ETH-PERP', bids: [{ price: '3000', amount: '1' }], asks: [{ price: '3001', amount: '1' }] },
        },
      }));
      const eth = venueRead<BookRead>('venue-book:SEED-ETH', httpFallback, VENUE_POLL_MS, liveBook('ETH-PERP', 20), VENUE_POLL_MS, true);
      const stopEth = eth.subscribe(() => undefined);
      expect(httpFallback).toHaveBeenCalledTimes(0);
      for (const w of watchers.get('book:ETH-PERP')!) w.down();
      await Promise.resolve();
      expect(httpFallback).toHaveBeenCalledTimes(1);
      expect(eth.getSnapshot().data?.value.bids[0]).toEqual({ price: '3000', amount: '1' });
      stopEth();

      // When WS is closed at attach time, HTTP runs immediately and is not allowed to regress a newer WS snapshot.
      open = false;
      let resolveHttp!: (v: unknown) => void;
      const slowHttp = vi.fn(
        () =>
          new Promise<ApiResult<import('../venue-api').VenueBookRead>>((resolve) => {
            resolveHttp = resolve as (v: unknown) => void;
          }),
      );
      const sol = venueRead<BookRead>('venue-book:SEED-SOL', slowHttp, VENUE_POLL_MS, liveBook('SOL-PERP', 20), VENUE_POLL_MS, true);
      const stopSol = sol.subscribe(() => undefined);
      expect(slowHttp).toHaveBeenCalledTimes(1);
      const olderIso = new Date(Date.now() - 500).toISOString();
      for (const w of watchers.get('book:SOL-PERP')!) {
        w.update({ ch: 'book', bids: [['155', '4']], asks: [['156', '4']], at: Date.now() });
      }
      expect(sol.getSnapshot().data?.value.bids[0]).toEqual({ price: '155', amount: '4' });
      resolveHttp({
        ok: true,
        data: {
          venueId: 'practice',
          asOf: olderIso,
          test: true,
          value: { symbol: 'SOL-PERP', bids: [{ price: '140', amount: '1' }], asks: [{ price: '141', amount: '1' }] },
        },
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(sol.getSnapshot().data?.value.bids[0]).toEqual({ price: '155', amount: '4' });
      stopSol();

      // If WS stays open but sends nothing within WS_SEED_WAIT_MS (150ms), HTTP fallback fires automatically.
      open = true;
      const silentHttp = vi.fn(async () => ({
        ok: true as const,
        data: {
          venueId: 'practice',
          asOf: new Date(Date.now()).toISOString(),
          test: true,
          value: { symbol: 'AVAX-PERP', bids: [{ price: '35', amount: '10' }], asks: [{ price: '36', amount: '10' }] },
        },
      }));
      const avax = venueRead<BookRead>('venue-book:SEED-AVAX', silentHttp, VENUE_POLL_MS, liveBook('AVAX-PERP', 20), VENUE_POLL_MS, true);
      const stopAvax = avax.subscribe(() => undefined);
      expect(silentHttp).toHaveBeenCalledTimes(0);
      await vi.advanceTimersByTimeAsync(160);
      expect(silentHttp).toHaveBeenCalledTimes(1);
      expect(avax.getSnapshot().data?.value.bids[0]).toEqual({ price: '35', amount: '10' });
      stopAvax();

      // A synchronous cached replay from watch() seeds immediately, parks without HTTP, and ages from update.at (not Date.now()).
      const replayAt = Date.now() - 10_000;
      const prevSync = setLiveMarketForTests({
        isOpen: () => true,
        watch: (_ch, watcher) => {
          watcher.update({ ch: 'book', bids: [['42', '5']], asks: [['43', '5']], at: replayAt });
          return () => undefined;
        },
      });
      try {
        const linkHttp = vi.fn(async () => ({
          ok: true as const,
          data: {
            venueId: 'practice',
            asOf: new Date(Date.now()).toISOString(),
            test: true,
            value: { symbol: 'LINK-PERP', bids: [{ price: '44', amount: '5' }], asks: [{ price: '45', amount: '5' }] },
          },
        }));
        const link = venueRead<BookRead>('venue-book:SEED-LINK', linkHttp, VENUE_POLL_MS, liveBook('LINK-PERP', 20), VENUE_POLL_MS, true);
        const stopLink = link.subscribe(() => undefined);
        expect(link.getSnapshot().data?.value.bids[0]).toEqual({ price: '42', amount: '5' });
        expect(linkHttp).toHaveBeenCalledTimes(0);
        // Replayed frame was 10s old, so QUIET_LIVE_MS (15s) expires after 5s — not a fresh 15s!
        await vi.advanceTimersByTimeAsync(4_500);
        expect(linkHttp).toHaveBeenCalledTimes(0);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(linkHttp).toHaveBeenCalledTimes(1);
        stopLink();
      } finally {
        setLiveMarketForTests(prevSync);
      }

      // Regression (Astra #1): synchronous cached replay inside watch() must not re-enter listener before subscribe() returns.
      let reenterCount = 0;
      const reenterWatchers = new Set<LiveWatcher>();
      const prevReenter = setLiveMarketForTests({
        isOpen: () => true,
        watch: (_ch, watcher) => {
          reenterWatchers.add(watcher);
          watcher.update({ ch: 'book', bids: [['77', '1']], asks: [['78', '1']], at: Date.now() });
          return () => void reenterWatchers.delete(watcher);
        },
      });
      try {
        const reHttp = vi.fn(async () => ({
          ok: true as const,
          data: {
            venueId: 'practice',
            asOf: new Date(Date.now()).toISOString(),
            test: true,
            value: { symbol: 'DOT-PERP', bids: [{ price: '77', amount: '1' }], asks: [{ price: '78', amount: '1' }] },
          },
        }));
        const dot = venueRead<BookRead>('venue-book:REENTER-DOT', reHttp, VENUE_POLL_MS, liveBook('DOT-PERP', 20), VENUE_POLL_MS, true);
        let storedUnsub = false;
        const stopDot = dot.subscribe(() => {
          reenterCount += 1;
          // Must only run after subscribe() returned so callers like derive/link have stored the unsub callback.
          expect(storedUnsub).toBe(true);
        });
        storedUnsub = true;
        expect(dot.getSnapshot().data?.value.bids[0]).toEqual({ price: '77', amount: '1' });
        await Promise.resolve();
        expect(reenterCount).toBe(1);
        stopDot();
        expect(reenterWatchers.size).toBe(0);
      } finally {
        setLiveMarketForTests(prevReenter);
      }

      // Regression (Astra #2): an older cached WS replay must never replace a newer kept HTTP book or park HTTP.
      let cachedReplay: LiveUpdate | null = null;
      const prevKept = setLiveMarketForTests({
        isOpen: () => true,
        watch: (_ch, watcher) => {
          if (cachedReplay) watcher.update(cachedReplay);
          return () => undefined;
        },
      });
      try {
        const keptHttp = vi.fn(async () => ({
          ok: true as const,
          data: {
            venueId: 'practice',
            asOf: new Date(Date.now()).toISOString(),
            test: true,
            value: { symbol: 'UNI-PERP', bids: [{ price: '120', amount: '1' }], asks: [{ price: '121', amount: '1' }] },
          },
        }));
        const uni1 = venueRead<BookRead>('venue-book:KEPT-UNI', keptHttp, VENUE_POLL_MS, liveBook('UNI-PERP', 20), VENUE_POLL_MS, true);
        const stopU1 = uni1.subscribe(() => undefined);
        await vi.advanceTimersByTimeAsync(200);
        expect(uni1.getSnapshot().data?.value.bids[0]).toEqual({ price: '120', amount: '1' });
        stopU1();

        // Reopen with a 7s-older cached WS replay while kept HTTP is fresher.
        cachedReplay = { ch: 'book', bids: [['105', '1']], asks: [['106', '1']], at: Date.now() - 7_000 };
        const uni2 = venueRead<BookRead>('venue-book:KEPT-UNI', keptHttp, VENUE_POLL_MS, liveBook('UNI-PERP', 20), VENUE_POLL_MS, true);
        const stopU2 = uni2.subscribe(() => undefined);
        expect(uni2.getSnapshot().data?.value.bids[0]).toEqual({ price: '120', amount: '1' });
        stopU2();
      } finally {
        setLiveMarketForTests(prevKept);
      }

      // Regression (Opus Probe D + Astra #3): client clock 1s behind server — WS frame arriving during HTTP still wins,
      // merges real venueId/test, and preserves the WS frame's true age (not bumped to Date.now()).
      const clockWatchers = new Set<LiveWatcher>();
      const prevClock = setLiveMarketForTests({
        isOpen: () => false,
        watch: (_ch, watcher) => {
          clockWatchers.add(watcher);
          return () => void clockWatchers.delete(watcher);
        },
      });
      try {
        let resolveSkewHttp!: (v: ApiResult<import('../venue-api').VenueBookRead>) => void;
        const skewHttp = vi.fn(
          () =>
            new Promise<ApiResult<import('../venue-api').VenueBookRead>>((resolve) => {
              resolveSkewHttp = resolve;
            }),
        );
        const arb = venueRead<BookRead>('venue-book:SKEW-ARB', skewHttp, VENUE_POLL_MS, liveBook('ARB-PERP', 20), VENUE_POLL_MS, true);
        const stopArb = arb.subscribe(() => undefined);
        expect(skewHttp).toHaveBeenCalledTimes(1);
        const wsAt = Date.now() - 12_000;
        for (const w of clockWatchers) w.update({ ch: 'book', bids: [['155', '2']], asks: [['156', '2']], at: wsAt });
        expect(arb.getSnapshot().data?.value.bids[0]).toEqual({ price: '155', amount: '2' });

        // Server clock is +5s ahead of browser clock, yet HTTP carries older bid 140.
        resolveSkewHttp({
          ok: true,
          data: {
            venueId: 'practice',
            asOf: new Date(Date.now() + 5_000).toISOString(),
            test: true,
            value: { symbol: 'ARB-PERP', bids: [{ price: '140', amount: '1' }], asks: [{ price: '141', amount: '1' }] },
          },
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(arb.getSnapshot().data?.value.bids[0]).toEqual({ price: '155', amount: '2' });
        expect(arb.getSnapshot().data?.venueId).toBe('practice');
        expect(arb.getSnapshot().data?.test).toBe(true);
        // WS frame was 12s old -> quiet refresh fires in ~3s (15s - 12s), proving older HTTP did NOT renew age to Date.now().
        await vi.advanceTimersByTimeAsync(4_000);
        expect(skewHttp).toHaveBeenCalledTimes(2);
        stopArb();
      } finally {
        setLiveMarketForTests(prevClock);
      }

      // Regression (Opus Probe A / Astra #4): refused non-seed read with repeated down() must respect retry backoff.
      const backoffWatchers = new Set<LiveWatcher>();
      const prevBackoff = setLiveMarketForTests({
        isOpen: () => true,
        watch: (_ch, watcher) => {
          backoffWatchers.add(watcher);
          return () => void backoffWatchers.delete(watcher);
        },
      });
      try {
        const refused = vi.fn(async (): Promise<ApiResult<number>> => ({
          ok: false,
          reason: 'unreachable',
          code: 'trade.venue.not_offered',
          message: 'not offered',
        }));
        const nonSeedLive: LiveRead<number> = { channel: { ch: 'trades', market: 'BTC-PERP' }, apply: (r) => r };
        const tr = venueRead('venue-tape:REFUSED', refused, VENUE_POLL_MS, nonSeedLive, VENUE_POLL_MS, true);
        const stopTr = tr.subscribe(() => undefined);
        await Promise.resolve();
        expect(refused).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 5; i += 1) {
          await vi.advanceTimersByTimeAsync(2_000);
          for (const w of backoffWatchers) w.down();
          await Promise.resolve();
        }
        expect(refused).toHaveBeenCalledTimes(1);
        stopTr();
      } finally {
        setLiveMarketForTests(prevBackoff);
      }

      // Regression (Opus Probe B): non-seed kept read (like best:) reopened with 20s-old kept answer must fetch HTTP immediately, not delay 2s.
      const prevBest = setLiveMarketForTests({
        isOpen: () => true,
        watch: (_ch, watcher) => {
          watcher.update({ ch: 'book', bids: [['60000', '1']], asks: [['60001', '1']], at: Date.now() });
          return () => undefined;
        },
      });
      try {
        const bestHttp = vi.fn(async () => ({ ok: true as const, data: { bid: '60000', cap: '50' } }));
        const bestLive: LiveRead<{ bid: string; cap: string }> = {
          channel: { ch: 'book', market: 'BTC-PERP' },
          apply: (r, u) => (u.ch === 'book' ? { ...r, bid: u.bids[0]?.[0] ?? r.bid } : undefined),
        };
        const b1 = venueRead('best:KEPT-BTC', bestHttp, VENUE_POLL_MS, bestLive, VENUE_POLL_MS, true);
        const stopB1 = b1.subscribe(() => undefined);
        await Promise.resolve();
        expect(bestHttp).toHaveBeenCalledTimes(1);
        stopB1();

        await vi.advanceTimersByTimeAsync(20_000);
        const b2 = venueRead('best:KEPT-BTC', bestHttp, VENUE_POLL_MS, bestLive, VENUE_POLL_MS, true);
        const stopB2 = b2.subscribe(() => undefined);
        expect(bestHttp).toHaveBeenCalledTimes(2);
        stopB2();
      } finally {
        setLiveMarketForTests(prevBest);
      }
    } finally {
      setLiveMarketForTests(prevMarket);
      forgetLastAnswers();
    }
  });
});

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

describe('a service that went away and answers nothing it was asked before', () => {
  const SAID = { ok: true as const, data: 1 };
  const AWAY = { ok: false as const, reason: 'unreachable' as const, message: '' };
  /** Calls that hang until somebody answers them by hand. */
  const hanging = () => {
    const calls: { readonly signal: AbortSignal; readonly say: (answer: ApiResult<number>) => void }[] = [];
    const load = (signal: AbortSignal) => new Promise<ApiResult<number>>((say) => void calls.push({ signal, say }));
    return { calls, load };
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let hour = 0;
  // `answered` is told at most every five seconds, also from one of these to the next
  beforeEach(() => void vi.setSystemTime(Date.now() + (hour += 1) * 3_600_000));

  // Catches: a balance that stays old until the call that was lost runs out of time, and the wait after it as well.
  it('asks again beside the call that hangs, two at the most, and the first answer counts', async () => {
    const { calls, load } = hanging();
    const one = venueRead('hangs', load, 10_000);
    const stop = one.subscribe(() => undefined);
    try {
      await pass(5_000);
      expect(calls).toHaveLength(1);
      await pass(1_100);
      expect(calls).toHaveLength(2);
      await pass(30_000);
      expect(calls).toHaveLength(2);
      calls[1]!.say(SAID);
      await pass(0);
      expect(one.getSnapshot()).toMatchObject({ data: 1, failure: null });
      expect(calls.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    } finally {
      stop();
    }
  });

  it('never ends a call that is only slow, and says that nobody answered while the second still waits', async () => {
    const { calls, load } = hanging();
    const one = venueRead('slow', load, 10_000);
    const stop = one.subscribe(() => undefined);
    try {
      await pass(6_100);
      calls[1]!.say(AWAY);
      await pass(0);
      expect(one.getSnapshot()).toMatchObject({ data: null, failure: AWAY });
      expect(calls[0]!.signal.aborted).toBe(false);
      calls[0]!.say(SAID);
      await pass(0);
      expect(one.getSnapshot()).toMatchObject({ data: 1, failure: null });
    } finally {
      stop();
    }
  });

  it('asks a dear read only once, until something else answers again', async () => {
    const dear = hanging();
    let away = true;
    const stops = [
      venueRead('dear', dear.load, 300_000).subscribe(() => undefined),
      venueRead('other', async () => (away ? AWAY : SAID), 10_000).subscribe(() => undefined),
    ];
    try {
      await pass(9_000);
      expect(dear.calls).toHaveLength(1);
      away = false;
      await pass(3_100);
      expect(dear.calls).toHaveLength(2);
    } finally {
      for (const stop of stops) stop();
    }
  });

  it('asks at once what was silent when another service answers again, and leaves a refusal alone', async () => {
    let away = true;
    const slow = vi.fn(async (): Promise<ApiResult<number>> => (away ? AWAY : SAID));
    const refused = vi.fn(async (): Promise<ApiResult<number>> => ({ ok: false, reason: 'forbidden', message: '' }));
    const stops = [
      venueRead('minutes', slow, 300_000).subscribe(() => undefined),
      venueRead('refused', refused, 300_000).subscribe(() => undefined),
      venueRead('seconds', async () => (away ? AWAY : SAID), 4_000).subscribe(() => undefined),
    ];
    try {
      await pass(9_000);
      expect(slow).toHaveBeenCalledTimes(1);
      away = false;
      await pass(4_100);
      expect(slow).toHaveBeenCalledTimes(2);
      expect(refused).toHaveBeenCalledTimes(1);
    } finally {
      for (const stop of stops) stop();
    }
  });
});
