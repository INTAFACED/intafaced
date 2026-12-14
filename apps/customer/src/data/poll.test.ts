import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller, type Fetcher, type Outcome, type VisibilitySource } from './poll';

function visibility(): VisibilitySource & { set(visible: boolean): void } {
  let visible = true;
  const listeners = new Set<() => void>();
  return {
    isVisible: () => visible,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      visible = next;
      listeners.forEach((l) => l());
    },
  };
}

function counter<T>(make: (n: number) => Outcome<T>) {
  const fn = vi.fn(async () => make(fn.mock.calls.length));
  return fn as Fetcher<T> & { mock: { calls: unknown[] } };
}

const ok = <T>(data: T): Outcome<T> => ({ ok: true, data });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => vi.useRealTimers());

describe('poller: request budget', () => {
  it('a frozen wall clock never stops the budget refilling: a read past the burst still starts (#14326)', async () => {
    const poller = createPoller({
      visibility: visibility(),
      budgetPerMinute: 120,
      now: () => 1_800_000_000_000,
      elapsed: () => vi.getMockedSystemTime()!.valueOf(),
    });
    const stops: Array<() => void> = [];
    for (let i = 0; i < 20; i += 1)
      stops.push(poller.source(`k${i}`, async () => ok(i), { intervalMs: 60_000 }).subscribe(() => undefined));
    await vi.advanceTimersByTimeAsync(1);
    expect(poller.stats().totalRequests).toBe(20);
    const late = poller.source('chart-card', async () => ok('drawn'), { intervalMs: 60_000 });
    stops.push(late.subscribe(() => undefined));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(late.getSnapshot()).toMatchObject({ status: 'ready', data: 'drawn', asOf: 1_800_000_000_000 });
    stops.forEach((s) => s());
    poller.dispose();
  });
});

describe('poller: failures', () => {
  it('surfaces a refusal as soon as it arrives', async () => {
    const poller = createPoller({ visibility: visibility() });
    const fetcher: Fetcher<number> = async () => ({ ok: false, reason: 'forbidden', status: 403, code: 'trade.no_book' });
    const fetch = vi.fn(fetcher);
    const source = poller.source('k', fetch, { intervalMs: 300_000 });
    const stop = source.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(source.getSnapshot()).toEqual({ status: 'refused', code: 'trade.no_book' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    stop();
    poller.dispose();
  });

  it('retries a failed first read soon, not a whole slow interval later, and backs off from there', async () => {
    const poller = createPoller({ visibility: visibility() });
    let fails = 3;
    const fetcher: Fetcher<number> = vi.fn(async (): Promise<Outcome<number>> =>
      fails-- > 0 ? { ok: false, reason: 'unreachable', status: 502 } : ok(9),
    );
    const calls = () => vi.mocked(fetcher).mock.calls.length;
    const source = poller.source('markets', fetcher, { intervalMs: 300_000 });
    const stop = source.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(source.getSnapshot().status).toBe('error');
    expect(calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_998);
    expect(calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls()).toBe(2);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(calls()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls()).toBe(3);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(source.getSnapshot()).toMatchObject({ status: 'ready', data: 9 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(4);
    stop();
    poller.dispose();
  });

  it('a rate limit (429) is never retried early: it waits the whole backoff', async () => {
    const poller = createPoller({ visibility: visibility() });
    const fetcher: Fetcher<number> = vi.fn(async (): Promise<Outcome<number>> => ({
      ok: false,
      reason: 'error',
      status: 429,
      code: 'edge.rate_limited',
    }));
    const source = poller.source('markets', fetcher, { intervalMs: 300_000 });
    const stop = source.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(599_999);
    expect(source.getSnapshot().status).toBe('error');
    expect(vi.mocked(fetcher).mock.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.mocked(fetcher).mock.calls.length).toBe(2);
    stop();
    poller.dispose();
  });

  it('refocusing the tab or remounting the screen does not cut short a 429 backoff (#9748)', async () => {
    const vis = visibility();
    const poller = createPoller({ visibility: vis });
    const fetcher = counter<number>(() => ({ ok: false, reason: 'error', status: 429 }));
    const source = poller.source('markets', fetcher, { intervalMs: 300_000 });
    let stop = source.subscribe(() => undefined);
    try {
      await vi.advanceTimersByTimeAsync(1);
      expect(source.getSnapshot().status).toBe('error');
      expect(fetcher.mock.calls).toHaveLength(1);
      vis.set(false);
      await vi.advanceTimersByTimeAsync(999);
      vis.set(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher.mock.calls).toHaveLength(1);
      stop();
      stop = source.subscribe(() => undefined);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher.mock.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(600_000 - 1_002 - 1);
      expect(fetcher.mock.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher.mock.calls).toHaveLength(2);
    } finally {
      stop();
      poller.dispose();
    }
  });

  it('stops retrying early after three tries, then backs off as before', async () => {
    const poller = createPoller({ visibility: visibility() });
    const fetcher: Fetcher<number> = vi.fn(async (): Promise<Outcome<number>> => ({ ok: false, reason: 'unreachable', status: 503 }));
    const source = poller.source('parked', fetcher, { intervalMs: 60_000 });
    const stop = source.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(vi.mocked(fetcher).mock.calls.length).toBe(4);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(vi.mocked(fetcher).mock.calls.length).toBe(5);
    stop();
    poller.dispose();
  });

  it('a screen that went from stale to an error is retried early too', async () => {
    const poller = createPoller({ visibility: visibility(), minStaleMs: 30_000, staleIntervals: 3 });
    let good = true;
    const fetcher: Fetcher<number> = vi.fn(async (): Promise<Outcome<number>> =>
      good ? ok(5) : { ok: false, reason: 'unreachable', status: 502 },
    );
    const source = poller.source('markets', fetcher, { intervalMs: 300_000 });
    const stop = source.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    good = false;
    await vi.advanceTimersByTimeAsync(960_000);
    expect(source.getSnapshot().status).toBe('error');
    good = true;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(source.getSnapshot()).toMatchObject({ status: 'ready', data: 5 });
    stop();
    poller.dispose();
  });
});
