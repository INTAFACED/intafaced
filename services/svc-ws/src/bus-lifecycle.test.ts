import { describe, expect, it, vi } from 'vitest';
import { createBusLifecycle, type BusLifecycleConnectResult } from './bus-lifecycle.js';

const log = { info: vi.fn(), warn: vi.fn() };

function ok(partial: Partial<BusLifecycleConnectResult> = {}): BusLifecycleConnectResult {
  return {
    close: vi.fn(async () => undefined),
    tradesUp: true,
    privateUp: false,
    ...partial,
  };
}

async function flushUntil(pred: () => boolean): Promise<void> {
  await vi.waitFor(
    async () => {
      await Promise.resolve();
      expect(pred()).toBe(true);
    },
    { timeout: 2_000, interval: 1 },
  );
}

describe('bus lifecycle reconnect', () => {
  it('reports the tape down when sessionLost resolves while a private retry never attaches', async () => {
    let attempts = 0;
    let privateTries = 0;
    let sleeps = 0;
    const lost: { fire: (() => void) | null } = { fire: null };
    const sleepGate: { release: (() => void) | null } = { release: null };
    const secondGate: { release: (() => void) | null } = { release: null };
    const first = ok({
      tradesUp: true,
      privateUp: false,
      retryPrivate: async () => {
        privateTries += 1;
        return false;
      },
      sessionLost: new Promise<void>((resolve) => {
        lost.fire = resolve;
      }),
    });
    const second = ok({ tradesUp: true, privateUp: true });
    const lifecycle = createBusLifecycle({
      log,
      initialBackoffMs: 1_000,
      sleep: () => {
        sleeps += 1;
        if (sleeps === 1) return Promise.resolve();
        return new Promise<void>((resolve) => {
          sleepGate.release = resolve;
        });
      },
      attempt: async () => {
        attempts += 1;
        if (attempts === 1) return first;
        return new Promise((resolve) => {
          secondGate.release = () => resolve(second);
        });
      },
    });

    try {
      lifecycle.start();
      await flushUntil(() => lifecycle.tradesBus() && privateTries >= 1);
      expect(lifecycle.tradesBus()).toBe(true);
      expect(attempts).toBe(1);
      expect(privateTries).toBeGreaterThanOrEqual(1);
      expect(first.close).not.toHaveBeenCalled();

      lost.fire?.();
      await flushUntil(() => lifecycle.tradesBus() === false && attempts >= 2);

      expect(first.close).toHaveBeenCalled();
      expect(lifecycle.tradesBus()).toBe(false);
      expect(attempts).toBe(2);
    } finally {
      const stopping = lifecycle.stop();
      sleepGate.release?.();
      secondGate.release?.();
      await stopping;
    }
  });
});

describe('bus lifecycle interrupted half retry', () => {
  it('reattaches a lost session without waiting for a hung half and ignores its late success', async () => {
    let lose!: () => void;
    let release!: (up: boolean) => void;
    let calls = 0;
    const retry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );
    const first = ok({
      privateUp: false,
      retryPrivate: retry,
      sessionLost: new Promise<void>((resolve) => {
        lose = resolve;
      }),
    });
    const next = ok({ privateUp: false, dropCopyUp: true });
    const lifecycle = createBusLifecycle({
      log,
      sleep: async () => undefined,
      attempt: async () => {
        calls++;
        return calls === 1 ? first : next;
      },
    });
    try {
      lifecycle.start();
      await flushUntil(() => retry.mock.calls.length === 1);
      lose();
      await flushUntil(() => calls === 2);
      expect(calls).toBe(2);
      expect(first.close).toHaveBeenCalledTimes(1);
      release(true);
      await flushUntil(() => lifecycle.dropCopyBus());
      expect(lifecycle.privateBus()).toBe(false);
      expect(lifecycle.dropCopyBus()).toBe(true);
    } finally {
      release(false);
      await lifecycle.stop();
    }
  });
});
