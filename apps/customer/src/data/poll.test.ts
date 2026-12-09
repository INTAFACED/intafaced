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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => vi.useRealTimers());

describe('poller: failures', () => {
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
      await vi.advanceTimersByTimeAsync(600_000 - 1_002 - 1); // the backoff still ends on time: 2 intervals after the read at 0
      expect(fetcher.mock.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher.mock.calls).toHaveLength(2);
    } finally {
      stop();
      poller.dispose();
    }
  });
});
