import { describe, expect, it } from 'vitest';
import { merchantProceeds, merchantProceedsPayoutHold, parseAmount, railBoundary, recipes } from '@intafaced/ledger-client';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { settlementLedgerPlan, type SettlementDestinationKind } from './settlement-ledger.js';

const MERCHANT = '11111111-1111-4111-8111-111111111111';

describe('settlementLedgerPlan', () => {
  it.each([
    { destinationKind: 'bank', railId: 'bank-payout' },
    { destinationKind: 'crypto', railId: 'crypto-native' },
  ] satisfies Array<{ destinationKind: SettlementDestinationKind; railId: string }>)(
    'uses the proceeds payout trio on the postRecipe door for a $destinationKind payout',
    ({ destinationKind, railId }) => {
      const amount = parseAmount('98.75');
      const withdrawalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:2';
      const payout = {
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount,
        rail: railId,
        withdrawalId,
      };
      const wire = { merchantId: MERCHANT, assetId: 'USDT', amount: '98.75', rail: railId, withdrawalId };

      const plan = settlementLedgerPlan({
        settlementId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        payoutAttempt: 2,
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount,
        railId,
        destinationKind,
      });

      expect(plan).toEqual({
        withdrawalId,
        destinationKind,
        holdKey: `pay.proceeds.payout.hold:${withdrawalId}`,
        hold: { recipe: 'merchantProceedsPayoutHold', input: wire },
        settle: { recipe: 'merchantProceedsPayoutSettle', input: wire },
        reverse: { recipe: 'merchantProceedsPayoutReverse', input: wire },
      });
      const holdReq = postRecipeRequest(plan.hold).request;
      const settleReq = postRecipeRequest(plan.settle).request;
      const reverseReq = postRecipeRequest(plan.reverse).request;
      expect(holdReq).toEqual(recipes.merchantProceedsPayoutHold(payout));
      expect(settleReq).toEqual(recipes.merchantProceedsPayoutSettle(payout));
      expect(reverseReq).toEqual(recipes.merchantProceedsPayoutReverse(payout));
      expect(holdReq.entries[0]?.account).toEqual(merchantProceeds(MERCHANT, 'USDT'));
      expect(holdReq.entries[1]?.account).toEqual(merchantProceedsPayoutHold(MERCHANT, 'USDT', withdrawalId));
      expect(settleReq.entries[1]?.account).toEqual(railBoundary(railId, 'USDT'));
      expect(reverseReq.entries[1]?.account).toEqual(merchantProceeds(MERCHANT, 'USDT'));
      expect([holdReq.reason, settleReq.reason, reverseReq.reason]).toEqual([
        'pay.proceeds.payout.held',
        'pay.proceeds.payout.settled',
        'pay.proceeds.payout.reversed',
      ]);
      expect(holdReq.idempotencyKey).toBe(`pay.proceeds.payout.hold:${withdrawalId}`);
      expect(settleReq.idempotencyKey).toBe(`pay.proceeds.payout.settle:${withdrawalId}`);
      expect(reverseReq.idempotencyKey).toBe(`pay.proceeds.payout.reverse:${withdrawalId}`);
      const named = [
        holdReq.idempotencyKey,
        settleReq.idempotencyKey,
        reverseReq.idempotencyKey,
        holdReq.reason,
        settleReq.reason,
        reverseReq.reason,
      ].join('\n');
      expect(named).not.toContain('withdraw');
    },
  );

  it('refuses to invent a third settlement destination kind', () => {
    expect(() =>
      settlementLedgerPlan({
        settlementId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        payoutAttempt: 0,
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount: parseAmount('1'),
        railId: 'some-future-rail',
        destinationKind: 'cash',
      }),
    ).toThrow(/expected bank or crypto/);
  });
});
