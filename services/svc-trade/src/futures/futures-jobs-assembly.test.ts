/**
 * Every job `startFuturesJobs` schedules, run once through the host's own interval callback, with each tick replaced
 * by a recorder: what the module hands its ticks, on every path it has, read off their inputs.
 *
 * With every setting on (jobs, funding interval, funding markets, the funding computer's poll, a published ladder, a
 * settlement stamp) each scheduled job is driven, and the test checks the list it drove is the list the host holds, so
 * a new job cannot skip these checks. The module is fresh-imported with the test-only ladder table watched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';

const runs = vi.hoisted(() => ({
  inputs: [] as Array<{ tick: string; input: unknown }>,
  fundingResult: null as Record<string, unknown> | null,
}));

/** Each tick the jobs can run, by the module that defines it, replaced by a recorder. */
vi.mock('./liquidation-tick.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runLiquidationTick: async (input: unknown) => {
    runs.inputs.push({ tick: 'runLiquidationTick', input });
    return { scanned: 0, liquidated: 0, partial: 0, marginCalls: 0, errored: 0, parked: 0, items: [] };
  },
}));
vi.mock('./funding-tick.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runFundingTick: async (input: unknown, marketId: string) => {
    runs.inputs.push({ tick: 'runFundingTick', input: { input, marketId } });
    return runs.fundingResult ?? { status: 'skipped', reason: 'no_rate', periodId: `${marketId}:no_rate:x` };
  },
}));
vi.mock('./dated-futures-settlement.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runDatedFuturesSettlementScan: async (input: unknown) => {
    runs.inputs.push({ tick: 'runDatedFuturesSettlementScan', input });
    return [];
  },
}));
vi.mock('./futures-payouts.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runPayoutTick: async (input: unknown) => {
    runs.inputs.push({ tick: 'runPayoutTick', input });
    return { paid: [], errored: [] };
  },
}));
vi.mock('./funding-rate-computer.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runFundingComputerJob: async (input: unknown, marketId: string) => {
    runs.inputs.push({ tick: 'runFundingComputerJob', input: { input, marketId } });
  },
}));

/** Distinct intervals, so each scheduled period can be traced to the setting it came from. */
const LIQ_MS = 11_000;
const FUNDING_MS = 22_000;
const COMPUTER_MS = 33_000;

afterEach(() => {
  runs.fundingResult = null;
  vi.doUnmock('./ladder-policy.test-harness.js');
  vi.resetModules();
});

/** Every key at any depth of plain objects and arrays inside `value`. */

/** Every primitive at any depth of plain objects and arrays inside `value`. */

async function driveAll(extra: Record<string, unknown> = {}, config: Record<string, unknown> = {}) {
  runs.inputs.length = 0;
  const harness: string[] = [];
  vi.resetModules();
  vi.doMock('./ladder-policy.test-harness.js', async (importOriginal) => {
    harness.push('loaded');
    return importOriginal();
  });
  const mod = await import('./futures-jobs.js');
  const scheduled: Array<{ ms: number; fn: () => unknown }> = [];
  const handle = mod.startFuturesJobs({
    sql: Object.assign(() => Promise.resolve([]), { unsafe: () => Promise.resolve([]) }) as never,
    ledger: { post: vi.fn(), balance: vi.fn() },
    matching: { depth: vi.fn(async () => ({ bids: [], asks: [], sequence: 0 })) } as never,
    bus: null,
    setIntervalFn: partial<typeof setInterval>((fn: () => unknown, ms: number) => {
      scheduled.push({ ms, fn });
      return scheduled.length;
    }),
    clearIntervalFn: (() => undefined) as typeof clearInterval,
    onError: () => undefined,
    config: {
      enabled: true,
      liqIntervalMs: LIQ_MS,
      fundingIntervalMs: FUNDING_MS,
      fundingComputerPollMs: COMPUTER_MS,
      fundingMarketIds: ['m1', 'm2'],
      fundingMaxAbsRate: '0.01',
      ...config,
    },
    ...extra,
  } as never);
  const names = handle.host.list().sort();
  for (const job of scheduled) await job.fn();
  await vi.waitFor(() => expect(runs.inputs.length).toBeGreaterThanOrEqual(scheduled.length));
  handle.stop();
  return { mod, handle, names, scheduled, inputs: [...runs.inputs], harness };
}

describe('the dated settlement job', () => {
  it('reports recorded funding shortfalls through onError instead of discarding the tick result', async () => {
    const errors: Array<{ name: string; message: string }> = [];
    runs.fundingResult = {
      status: 'settled',
      periodId: 'm1:p1',
      marketId: 'm1',
      rate: '0.01',
      legCount: 1,
      summary: '1 leg(s), total transfer 4 (1 shortfall(s) recorded)',
      shortfalls: [
        {
          periodId: 'm1:p1',
          marketId: 'm1',
          payerPositionId: 'pB',
          payeePositionId: 'pD',
          reason: 'ledger_insufficient_funds',
          amount: '3',
        },
      ],
    };
    await driveAll(
      {
        onError: (name: string, err: unknown) => {
          errors.push({ name, message: err instanceof Error ? err.message : String(err) });
        },
      },
      { fundingMarketIds: ['m1'] },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.name).toBe('futures.funding.m1');
    expect(errors[0]?.message).toContain('trade.funding_shortfall');
    expect(errors[0]?.message).toContain('pB->pD:3(ledger_insufficient_funds)');
  });

  it('reports unrecoverable funding periods through onError instead of silently writing them off', async () => {
    const errors: Array<{ name: string; message: string }> = [];
    runs.fundingResult = {
      status: 'skipped',
      reason: 'no_rate',
      periodId: 'm1:no_rate:2026-12-02T00:00:00.000Z',
      unrecoverablePeriods: [
        {
          periodId: 'm1:2026-01-01T00:00:00.000Z',
          marketId: 'm1',
          reason: 'missing_member_snapshots',
          memberPositionIds: ['pos-legacy-1'],
        },
      ],
    };
    await driveAll(
      {
        onError: (name: string, err: unknown) => {
          errors.push({ name, message: err instanceof Error ? err.message : String(err) });
        },
      },
      { fundingMarketIds: ['m1'] },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.name).toBe('futures.funding.m1');
    expect(errors[0]?.message).toContain('trade.funding_unrecoverable_period');
    expect(errors[0]?.message).toContain('m1:2026-01-01T00:00:00.000Z(missing_member_snapshots;members=pos-legacy-1)');
  });
});
