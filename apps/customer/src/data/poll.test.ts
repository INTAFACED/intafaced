import { describe, expect, it, vi } from 'vitest';
import type { LinkEvent } from './feed-link';
import { createPoller, type Outcome, type VisibilitySource } from './poll';

function createClock(initialWall = 1_700_000_000_000, initialElapsed = 1_000) {
  let wallMs = initialWall;
  let elapsedMs = initialElapsed;
  return {
    now: () => wallMs,
    elapsed: () => elapsedMs,
    sleep(ms: number) {
      // Simulate OS sleep: wall clock advances, monotonic performance.now() pauses.
      wallMs += ms;
    },
    tick(ms: number) {
      wallMs += ms;
      elapsedMs += ms;
    },
  };
}

function createVisibility(initial = true) {
  let visible = initial;
  const listeners = new Set<() => void>();
  const source: VisibilitySource = {
    isVisible: () => visible,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return {
    source,
    set(next: boolean) {
      visible = next;
      for (const listener of Array.from(listeners)) listener();
    },
  };
}

describe('createPoller sleep/wake recovery', () => {
  it('expires stale snapshots and aborts pre-sleep in-flight requests even when monotonic elapsed clock pauses during sleep', async () => {
    const clock = createClock();
    const vis = createVisibility(true);
    const link: { fire: ((event: LinkEvent) => void) | null } = { fire: null };
    const poller = createPoller({
      now: clock.now,
      elapsed: clock.elapsed,
      visibility: vis.source,
      link: (listener) => {
        link.fire = listener;
        return () => {
          link.fire = null;
        };
      },
      setTimer: () => 0,
      clearTimer: () => undefined,
      minStaleMs: 30_000,
    });

    const aborted: number[] = [];
    const resolvers: Array<(value: Outcome<number>) => void> = [];
    const fetcher = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Outcome<number>>((resolve) => {
          const call = resolvers.length + 1;
          signal.addEventListener('abort', () => aborted.push(call));
          resolvers.push(resolve);
        }),
    );

    const src = poller.source('tickers', fetcher, { intervalMs: 10_000 });
    const stop = src.subscribe(() => undefined);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // First read succeeds before sleep.
    resolvers[0]!({ ok: true, data: 100 });
    await Promise.resolve();
    expect(src.getSnapshot()).toMatchObject({ status: 'ready', data: 100 });

    // Start a second read right before OS sleep (stays in flight during sleep).
    clock.tick(10_000);
    poller.refresh('tickers');
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Laptop sleeps 1 hour: wall clock advances 3_600_000 ms, monotonic clock freezes!
    clock.sleep(3_600_000);

    // Wake event arrives: stale snapshot MUST expire (not remain 'ready'), and pre-sleep call #2 MUST be aborted.
    link.fire?.('woke');
    expect(src.getSnapshot().status).toBe('loading');
    expect(aborted).toEqual([2]);
    expect(fetcher).toHaveBeenCalledTimes(3);

    // Resolving the aborted pre-sleep request does nothing; resolving call #3 publishes fresh data.
    resolvers[1]!({ ok: true, data: 999 });
    await Promise.resolve();
    expect(src.getSnapshot().status).toBe('loading');

    resolvers[2]!({ ok: true, data: 200 });
    await Promise.resolve();
    expect(src.getSnapshot()).toMatchObject({ status: 'ready', data: 200 });

    stop();
    poller.dispose();
  });

  it('coalesces visibilitychange followed closely by woke into one fresh fetch after sleep', async () => {
    const clock = createClock();
    const vis = createVisibility(true);
    const link: { fire: ((event: LinkEvent) => void) | null } = { fire: null };
    const poller = createPoller({
      now: clock.now,
      elapsed: clock.elapsed,
      visibility: vis.source,
      link: (listener) => {
        link.fire = listener;
        return () => {
          link.fire = null;
        };
      },
      setTimer: () => 0,
      clearTimer: () => undefined,
      minStaleMs: 30_000,
    });

    const aborted: number[] = [];
    const resolvers: Array<(value: Outcome<number>) => void> = [];
    const fetcher = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Outcome<number>>((resolve) => {
          const call = resolvers.length + 1;
          signal.addEventListener('abort', () => aborted.push(call));
          resolvers.push(resolve);
        }),
    );

    const src = poller.source('markets', fetcher, { intervalMs: 30_000 });
    const stop = src.subscribe(() => undefined);
    resolvers[0]!({ ok: true, data: 1 });
    await Promise.resolve();

    vis.set(false);
    clock.sleep(3_600_000);

    // Visibility returns first -> expires stale snapshot and starts call #2 using wall-clock check.
    vis.set(true);
    expect(src.getSnapshot().status).toBe('loading');
    expect(fetcher).toHaveBeenCalledTimes(2);

    // feed-link emits 'woke' 50 ms later -> coalesces with call #2 without aborting it.
    clock.tick(50);
    link.fire?.('woke');
    expect(aborted).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);

    resolvers[1]!({ ok: true, data: 2 });
    await Promise.resolve();
    expect(src.getSnapshot()).toMatchObject({ status: 'ready', data: 2 });

    stop();
    poller.dispose();
  });
});

describe('a service that comes back', () => {
  // Catches: prices that were asked for just before their service came back, which hang and then wait their own turn while everything beside them is of now.
  it('asks again beside a call that hangs once something else answers, and takes whichever answers first', async () => {
    const clock = createClock();
    let fire: ((event: LinkEvent) => void) | null = null;
    const calls: { readonly signal: AbortSignal; readonly say: (answer: Outcome<number>) => void }[] = [];
    const poller = createPoller({
      now: clock.now,
      elapsed: clock.elapsed,
      visibility: createVisibility(true).source,
      link: (listener) => {
        fire = listener;
        return () => undefined;
      },
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    const source = poller.source<number>('prices', (signal) => new Promise((say) => void calls.push({ signal, say })), {
      intervalMs: 30_000,
    });
    source.subscribe(() => undefined);
    const tell = () => fire?.('answered');
    tell();
    expect(calls).toHaveLength(1);
    clock.tick(5_000);
    tell();
    expect(calls).toHaveLength(2);
    clock.tick(5_000);
    tell();
    expect(calls).toHaveLength(2);
    calls[1]!.say({ ok: false, reason: 'unreachable' });
    await Promise.resolve();
    expect(calls[0]!.signal.aborted).toBe(false);
    calls[0]!.say({ ok: true, data: 7 });
    await Promise.resolve();
    expect(source.getSnapshot()).toMatchObject({ status: 'ready', data: 7 });
    poller.dispose();
  });
});
