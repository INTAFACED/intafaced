import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { FRESH, type PayoutExecuteContext } from '../seams/guards.js';
import { buildPayGuards } from '../seams/registry.js';

/**
 * S14 acceptance (OPS-0028, OPS-0031, PAY-0129).
 *
 * The custodial send is the guard hook the money path already calls, and the
 * ledger post is the next step in that path (payment-service payout execute,
 * user-money withdrawal claim). A refusal must happen before that post.
 * Amounts and addresses here are TEST fixtures, not live balances.
 */

const TEST_AMOUNT = 1n;
const SETTLEMENT = '11111111-1111-4111-8111-111111111111';
const MERCHANT = '22222222-2222-4222-8222-222222222222';

function payoutCtx(over: Partial<PayoutExecuteContext> = {}): PayoutExecuteContext {
  return {
    sql: {} as Sql,
    settlementId: SETTLEMENT,
    merchantId: MERCHANT,
    assetId: 'USDT',
    amount: TEST_AMOUNT,
    railId: 'crypto-native',
    destination: { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' },
    attempt: 0,
    replay: FRESH,
    ...over,
  };
}

describe('a custodial send with no screening result is refused', () => {
  it('the pay guard registry refuses a fresh payout when the slot has no result', async () => {
    const readableSql = (async () => []) as unknown as Sql;
    const guards = buildPayGuards({ sql: readableSql, merchantControls: 'off' });
    await expect(guards.beforePayoutExecute(payoutCtx({ sql: readableSql }))).rejects.toMatchObject({
      code: 'pay.guard_screening_unavailable',
      kind: 'unavailable',
    });
  });
});
