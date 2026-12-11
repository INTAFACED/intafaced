import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { layeredTradeService } from '../controls/test-admission.js';
import { createTradeRouter } from '../router.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks } from './testing.js';
import { describeOptionsPolicy } from './options-policy.js';
import { withBracketPlace } from './bracket-place.js';
import { withOcoPlace } from './oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layeredTradeService(withBracketPlace, withOcoPlace);


describe('options.policy route (trade.options honesty door)', () => {
  it('router mounts describeOptionsPolicy on options.policy', async () => {
    const trade = new LayeredTradeService(
      {} as Sql,
      tradeLedgerOver(new MemoryLedger()),
      new StubMatching(),
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
      },
    );
    const answer = await createTradeRouter(trade)
      .createCaller({ principal: null } as never)
      .options.policy();
    expect(JSON.stringify(answer)).toBe(JSON.stringify(describeOptionsPolicy()));
  });
});
