/**
 * What the booted service hands its live liquidation tick, end to end: `index.ts` → `futuresJobsHostDeps` →
 * `startFuturesJobs` → `runLiquidationTick`, read off the tick's own input in the running service.
 *
 * `__tests__/entry.ts` boots the real entry over a pool that answers no rows and an in-memory bus, with the futures jobs
 * on and the liquidation tick recorded (the real tick still runs). Two boots, the owner's ladder and liquidation limits
 * published in one and blank in the other, so every wiring below is seen to follow the env and not a literal:
 *
 * - the entry hands `startFuturesJobs` exactly what `futuresJobsHostDeps` returned, nothing added beside it;
 * - nothing on the way carries an ADL policy, ranking or reduce size (`adl`, `maxReduceBps`): an underfunded rung
 *   refuses `trade.adl_unconfigured`;
 * - the tick's ladder is the owner's published one or none, never a placeholder;
 * - the tick's margin calls go to the durable store the REST door reads, and its growing-order pull is the position
 *   service's matched-order book.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootTrade, type BootedTrade } from '../__tests__/entry.js';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';

const BOOT_MS = 180_000;

const SPY = {
  './futures/futures-jobs-host.js': ['futuresJobsHostDeps'],
  './futures/futures-jobs.js': ['startFuturesJobs'],
  './futures/liquidation-tick.js': ['runLiquidationTick'],
  './futures/position-service.js': ['PositionService'],
} as const;

const LADDER: FuturesLadderPolicy = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 500 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 1_500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};
const LIMITS = { maxAgeSeconds: 30, liquidationMaxAgeSeconds: 20, maxDeviationBps: 700 };

const JOBS = { TRADE_FUTURES_JOBS_ENABLED: 'true', TRADE_FUTURES_LIQ_INTERVAL_MS: '1000', APP_ENV: 'test' };
const PUBLISHED = {
  ...JOBS,
  TRADE_FUTURES_LADDER_POLICY: JSON.stringify(LADDER),
  TRADE_FUTURES_LIQUIDATION_LIMITS: JSON.stringify(LIMITS),
};
const BLANK = { ...JOBS, TRADE_FUTURES_LADDER_POLICY: undefined, TRADE_FUTURES_LIQUIDATION_LIMITS: undefined };

type TickInput = Record<string, unknown> & {
  ladder: { policy?: FuturesLadderPolicy };
  notifyMarginCall: { notifyMarginCall(input: Record<string, unknown>): Promise<{ delivered: boolean }> };
};

let published: BootedTrade;
let blank: BootedTrade;

/**
 * Boot, wait for a liquidation tick the running service makes once its start-up has finished (it listens only after
 * binding every port the tick reads), and stop the futures jobs.
 */
async function bootAndTick(env: Record<string, string | undefined>): Promise<BootedTrade> {
  const boot = await bootTrade(env, { spy: SPY });
  const ticksAtListen = boot.calls.runLiquidationTick?.length ?? 0;
  try {
    await vi.waitFor(() => expect(boot.calls.runLiquidationTick?.length ?? 0).toBeGreaterThan(ticksAtListen), {
      timeout: 15_000,
      interval: 100,
    });
  } finally {
    for (const handle of (boot.results.startFuturesJobs ?? []) as Array<{ stop(): void }>) handle.stop();
  }
  return boot;
}

beforeAll(async () => {
  published = await bootAndTick(PUBLISHED);
  blank = await bootAndTick(BLANK);
}, BOOT_MS);

afterAll(async () => {
  await published?.close();
  await blank?.close();
});

const tickInput = (boot: BootedTrade) => boot.calls.runLiquidationTick!.at(-1)![0] as TickInput;
const jobsDeps = (boot: BootedTrade) => boot.calls.startFuturesJobs![0]![0] as Record<string, unknown>;

/** Every key of every plain object or array reachable from `root` (class instances, functions and pools are not walked). */
function plainKeys(root: unknown): string[] {
  const keys: string[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown) => {
    if (v === null || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    const proto = Object.getPrototypeOf(v);
    if (!Array.isArray(v) && proto !== Object.prototype && proto !== null) return;
    for (const [k, child] of Object.entries(v)) {
      keys.push(k);
      walk(child);
    }
  };
  walk(root);
  return keys;
}

describe('the booted service’s live liquidation tick', () => {
  it('the entry hands startFuturesJobs exactly what futuresJobsHostDeps returned, once', () => {
    for (const boot of [published, blank]) {
      expect(boot.calls.futuresJobsHostDeps).toHaveLength(1);
      expect(boot.calls.startFuturesJobs).toHaveLength(1);
      expect(jobsDeps(boot)).toBe(boot.results.futuresJobsHostDeps![0]);
    }
  });

  it('carries no ADL policy, ranking or reduce size from the entry to the tick', () => {
    for (const boot of [published, blank]) {
      expect(jobsDeps(boot)).not.toHaveProperty('adl');
      expect(tickInput(boot)).not.toHaveProperty('adl');
      for (const keys of [plainKeys(jobsDeps(boot)), plainKeys(tickInput(boot))]) {
        expect(keys.filter((k) => /adl|maxReduceBps|ranking/i.test(k))).toEqual([]);
      }
    }
  });

  it('the tick’s ladder is the owner’s published policy, or none when blank: never a placeholder', () => {
    expect(jobsDeps(published).ladderPolicy).toEqual(LADDER);
    expect(tickInput(published).ladder.policy).toEqual(LADDER);
    expect(jobsDeps(blank).ladderPolicy).toBeUndefined();
    expect(tickInput(blank).ladder.policy).toBeUndefined();
    expect(tickInput(blank).ladder).not.toHaveProperty('maintenanceBps');
  });

  it('the tick’s liquidation limits are the owner’s publication, or null when blank', () => {
    expect(tickInput(published).publishedLiquidationLimits).toEqual(LIMITS);
    expect(tickInput(blank).publishedLiquidationLimits).toBeNull();
  });

  it('the tick delivers margin calls through the durable store the REST door reads', async () => {
    for (const boot of [published, blank]) {
      const before = boot.queries.length;
      await tickInput(boot).notifyMarginCall.notifyMarginCall({
        positionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        userId: '11111111-1111-4111-8111-111111111111',
        marketId: 'm1',
        healthBps: 11_000,
        at: new Date('2026-09-03T00:00:00.000Z'),
      });
      const written = boot.queries.slice(before);
      expect(written.some((q) => /INSERT INTO trade\.position_margin_calls/.test(q))).toBe(true);
      expect(written.join('\n')).not.toMatch(/grace/i);
    }
  });

  it('the tick pulls a trader’s growing orders from the position service’s matched-order book', async () => {
    for (const boot of [published, blank]) {
      const input = tickInput(boot);
      expect(boot.results.PositionService).toHaveLength(1);
      const port = (boot.results.PositionService![0] as { matchedLiquidation: { increasingOrders: unknown } }).matchedLiquidation;
      // The port is made on each read: the tick's is the one the entry bound after building the position service.
      const matched = input.matched as typeof port & { openSize(id: string): Promise<unknown> };
      expect(Object.keys(matched).sort()).toEqual(Object.keys(port).sort());
      expect(input.increasingOrders).toBeDefined();
      expect(input.increasingOrders).toBe(matched.increasingOrders);
      const before = boot.queries.length;
      expect(await matched.openSize('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toBeNull();
      expect(boot.queries.slice(before).some((q) => /FROM trade\.positions/.test(q))).toBe(true);
    }
  });
});
