/**
 * The matched-order book is bound to the futures jobs after they start (index.ts builds the book later), so the
 * liquidation job reads the bound book at each tick, never once at start: a book bound after start is the one the next
 * tick pulls growing orders from, and a book unbound again is not used.
 */
import { describe, expect, it, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { FuturesJobsDeps } from './futures-jobs.js';
import type { LiquidationTickResult } from './liquidation-tick.js';

const ticks = vi.hoisted(() => ({ inputs: [] as Array<Record<string, unknown>> }));

vi.mock('./liquidation-tick.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./liquidation-tick.js')>();
  return {
    ...actual,
    runLiquidationTick: async (input: Record<string, unknown>): Promise<LiquidationTickResult> => {
      ticks.inputs.push(input);
      return partial<LiquidationTickResult>({ items: [], liquidated: 0, marginCalls: 0 });
    },
  };
});

const { startFuturesJobs } = await import('./futures-jobs.js');

describe('futures jobs read the matched-order book at tick time', () => {
  it('a book bound after start is used by the next tick; unbound again, the next tick has none', async () => {
    const holder: { current: NonNullable<FuturesJobsDeps['matchedLiquidation']>['current'] } = { current: null };
    const jobs = new Map<string, () => unknown>();
    const sql = Object.assign(() => Promise.resolve([]), { unsafe: () => Promise.resolve([]) });
    const handle = startFuturesJobs({
      sql: sql as never,
      ledger: { post: vi.fn(), balance: vi.fn() } as never,
      matching: { depth: vi.fn(async () => ({ bids: [], asks: [], sequence: 0 })) } as never,
      bus: null,
      matchedLiquidation: holder,
      setIntervalFn: partial<typeof setInterval>((fn: () => unknown) => {
        jobs.set(`job-${jobs.size}`, fn);
        return jobs.size;
      }),
      clearIntervalFn: (() => undefined) as typeof clearInterval,
      config: { enabled: true, liqIntervalMs: 1000, fundingIntervalMs: null, fundingMarketIds: [], fundingMaxAbsRate: null },
    });
    const runAll = async () => {
      ticks.inputs.length = 0;
      for (const fn of jobs.values()) await fn();
      expect(ticks.inputs).toHaveLength(1);
      return ticks.inputs[0]!;
    };
    try {
      expect(await runAll()).not.toHaveProperty('increasingOrders');
      const increasingOrders = partial<NonNullable<NonNullable<typeof holder.current>['increasingOrders']>>({});
      const port = partial<NonNullable<typeof holder.current>>({ increasingOrders });
      holder.current = port;
      const bound = await runAll();
      expect(bound.matched).toBe(port);
      expect(bound.increasingOrders).toBe(increasingOrders);
      const other = partial<NonNullable<typeof holder.current>>({
        increasingOrders: partial<NonNullable<NonNullable<typeof holder.current>['increasingOrders']>>({}),
      });
      holder.current = other;
      expect((await runAll()).matched).toBe(other);
      holder.current = null;
      const unbound = await runAll();
      expect(unbound).not.toHaveProperty('matched');
      expect(unbound).not.toHaveProperty('increasingOrders');
    } finally {
      handle.stop();
    }
  });
});
