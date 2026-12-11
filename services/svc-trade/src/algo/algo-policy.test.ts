import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { createTradeRouter } from '../router.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks } from '../spot/testing.js';
import { withBracketPlace } from '../spot/bracket-place.js';
import { withOcoPlace } from '../spot/oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layeredTradeService(withBracketPlace, withOcoPlace);


describe('algo.policy route (trade.algo honesty door)', () => {
  const sql = {} as Sql;
  const service = (options: { algoEnabled?: boolean; algoJobsEnabled?: boolean }) =>
    new LayeredTradeService(
      sql,
      tradeLedgerOver(new MemoryLedger()),
      new StubMatching(),
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        ...options,
      },
    );
  const policyOf = (trade: TradeService) =>
    createTradeRouter(trade)
      .createCaller({ principal: null } as never)
      .algo.policy();

  it('router mounts the service policy on algo.policy', async () => {
    const trade = service({ algoJobsEnabled: true });
    expect(JSON.stringify(await policyOf(trade))).toBe(JSON.stringify(trade.algoPolicy()));
  });

  it('reports the scheduler the service was started with, not the shipped default', async () => {
    const on = await policyOf(service({ algoJobsEnabled: true }));
    expect(on.capability.jobsEnabled).toBe(true);
    expect(on.capability.jobsDefault).toBe(false);
    const off = await policyOf(service({}));
    expect(off.capability.jobsEnabled).toBe(false);
    expect(off.capability.createEnabled).toBe(true);
    const killed = await policyOf(service({ algoEnabled: false, algoJobsEnabled: true }));
    expect(killed.capability.createEnabled).toBe(false);
    expect(killed.capability.jobsEnabled).toBe(true);
  });
});
