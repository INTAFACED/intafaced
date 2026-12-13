import { vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { FuturesJobsDeps, FuturesJobsHandle } from '../futures-jobs.js';

export interface JobsRun {
  ran: string[];
  queries: string[];
  errors: Array<{ name: string; err: unknown }>;
  handle: FuturesJobsHandle;
}

export async function runEveryFuturesJobOnce(extra: Partial<FuturesJobsDeps> = {}): Promise<JobsRun> {
  const { startFuturesJobs } = await import('../futures-jobs.js');
  const queries: string[] = [];
  const answer = (text: string) => {
    queries.push(text);
    return Promise.resolve(Object.assign([], { count: 0 }));
  };
  const sql = Object.assign(
    (strings: TemplateStringsArray | readonly string[]) => {
      if (!Array.isArray(strings) || !('raw' in strings)) return strings;
      return answer((strings as TemplateStringsArray).join('?'));
    },
    {
      unsafe: (text: string) => answer(text),
      begin: async (fn: (tx: unknown) => unknown) => fn(sql),
      json: (v: unknown) => v,
    },
  );
  const callbacks: Array<() => unknown> = [];
  const errors: Array<{ name: string; err: unknown }> = [];
  const handle = startFuturesJobs({
    sql: sql as never,
    ledger: { post: vi.fn(), balance: vi.fn(async () => ({ account: {} as never, accountId: 'x', amount: 0n })) } as never,
    matching: { depth: vi.fn(async () => ({ bids: [], asks: [], sequence: 0 })) } as never,
    bus: null,
    setIntervalFn: partial<typeof setInterval>((fn: () => unknown) => {
      callbacks.push(fn);
      return callbacks.length;
    }),
    clearIntervalFn: (() => undefined) as typeof clearInterval,
    onError: (name, err) => errors.push({ name, err }),
    config: {
      enabled: true,
      liqIntervalMs: 1000,
      fundingIntervalMs: 1000,
      fundingComputerPollMs: 1000,
      fundingMarketIds: ['m1'],
      fundingMaxAbsRate: '1',
      settlementFixing: '',
    },
    ...extra,
  });
  const ran = handle.host.list();
  for (const fn of callbacks) await fn();
  handle.stop();
  return { ran, queries, errors, handle };
}
