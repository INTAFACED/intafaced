/**
 * WIDE_POLICY and the placeholder ladder are test harnesses, never production D3: the live host runs no ladder until
 * the owner publishes one, and then exactly the published one.
 *
 * Asked of the live wiring: `futuresJobsHostDeps` (what `index.ts` hands `startFuturesJobs`) from svc-trade's own env
 * schema, with the ladder setting blank and with each test ladder published. The booted service's tick receives the
 * same (futures-host-liquidation.boot.test.ts, "the tick’s ladder is the owner’s published policy, or none").
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tradeEnvOf } from '../__tests__/entry.js';
import { futuresJobsHostDeps } from './futures-jobs-host.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';

/** The wide test ladder the real-book partial-liquidation tests run with. */
const WIDE_POLICY: FuturesLadderPolicy = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 500 },
    { uptoDepthBps: 5_000, maintenanceBps: 800 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 1_500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};

const PARTS = {
  sql: {} as never,
  ledger: {} as never,
  matching: {} as never,
  bus: null,
  liquidationFeeFraction: null,
  fundingMarketIds: [],
  fundingMaxAbsRate: null,
};

describe('WIDE_POLICY is not claimed as production D3', () => {
  it('does not tell the next reader that production uses DEFAULT_FUTURES_LADDER_POLICY', () => {
    // Blank (the default a deploy gets): no ladder at all — not the placeholder, not the wide test ladder.
    const blank = futuresJobsHostDeps(tradeEnvOf(), PARTS);
    expect(blank).toHaveProperty('ladderPolicy');
    expect(blank.ladderPolicy).toBeUndefined();
    expect(futuresJobsHostDeps(tradeEnvOf({ TRADE_FUTURES_LADDER_POLICY: '  ' }), PARTS).ladderPolicy).toBeUndefined();
    // Only a publication runs a ladder, and it is the one published, whichever it is.
    for (const published of [WIDE_POLICY, DEFAULT_FUTURES_LADDER_POLICY]) {
      const deps = futuresJobsHostDeps(tradeEnvOf({ TRADE_FUTURES_LADDER_POLICY: JSON.stringify(published) }), PARTS);
      expect(deps.ladderPolicy).toEqual(published);
    }
  });
});

const here = dirname(fileURLToPath(import.meta.url));

describe('kept source pins', () => {
  it('does not tell the next reader that production uses DEFAULT_FUTURES_LADDER_POLICY (kept source pin)', () => {
    const src = readFileSync(join(here, 'partial-liquidation-real-book.test.ts'), 'utf8');
    expect(src).not.toMatch(/Production still uses DEFAULT_FUTURES_LADDER_POLICY/);
    expect(src).toMatch(/Test harness only/);
  });
});
