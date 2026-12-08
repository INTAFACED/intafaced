/**
 * Unit card — WIDE_POLICY is a test harness, not production D3
 * 1. Promise: production never runs the tests' wide ladder or any default ladder; the live jobs take none until the owner names one
 * 2. Break: the live boot hands startFuturesJobs a ladder policy with TRADE_FUTURES_LADDER_POLICY unset
 * 3. Done bar: the booted service's startFuturesJobs call carries no ladderPolicy, and its ladder gate holds none
 * 4. Class N
 * 5. Paths: svc-trade/src/index.ts, svc-trade/src/futures/futures-jobs-host.ts
 * 6. RED: ladderPolicy: DEFAULT_FUTURES_LADDER_POLICY (or WIDE_POLICY) on the live host
 * 7. Collision: none
 */

import { describe, expect, it } from 'vitest';
import { bootTrade } from '../__tests__/entry.js';
import type { FuturesJobsDeps, FuturesJobsHandle } from './futures-jobs.js';

describe('WIDE_POLICY is not production D3', () => {
  it('the live boot, with no owner ladder set, hands the futures jobs no ladder policy at all', async () => {
    for (const ladder of [undefined, '']) {
      const boot = await bootTrade({ TRADE_FUTURES_LADDER_POLICY: ladder }, { spy: { 'futures/futures-jobs.js': ['startFuturesJobs'] } });
      try {
        const calls = boot.calls.startFuturesJobs ?? [];
        expect(calls, String(ladder)).toHaveLength(1);
        const deps = calls[0]![0] as FuturesJobsDeps;
        expect(deps.ladderPolicy, String(ladder)).toBeUndefined();
        const handle = boot.results.startFuturesJobs![0] as FuturesJobsHandle;
        expect(handle.ladderGate.policy, String(ladder)).toBeUndefined();
      } finally {
        await boot.close();
      }
    }
  }, 120_000);
});
