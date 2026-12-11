import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as amt, recipes, type PostRequest } from '../index.js';
import { RECIPE_REQUIRED_CODE, assertKnownRecipePost, recipeCandidates } from './recipe-gate.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function toWire(req: PostRequest) {
  return {
    module: req.module,
    reason: req.reason,
    entries: req.entries.map((e) => ({
      account: e.account,
      direction: e.direction,
      amount: formatAmount(e.amount),
    })),
  };
}

describe('recipe-gate', () => {
  it('accepts the agent usage charge as svc-agents posts it: earned, then collected into our money at the partner (J-agents-01)', () => {
    const earned = recipes.chargeEarn({
      module: 'agents',
      saleId: '22222222-2222-4222-8222-222222222222.2026-11-15#0012',
      userId: USER,
      assetId: 'USDT',
      price: { perUnit: amt('0.0123') },
      units: 1n,
    });
    const collected = recipes.chargeCollect({
      module: 'agents',
      userId: USER,
      to: { kind: 'partner-reserve', partnerId: 'test' },
      paymentId: 'test-partner-move-0a1b2c3d4e5f-000000000001',
      assetId: 'USDT',
      amount: amt('0.0123'),
    });
    expect(recipeCandidates(toWire(earned))).toEqual(['chargeEarn']);
    expect(recipeCandidates(toWire(collected))).toEqual(['chargeCollect']);
    expect(() => assertKnownRecipePost(toWire(collected))).not.toThrow();
  });

  it('accepts our fee on a hosted-checkout payment exactly as svc-pay posts it, under module pay (J-merchant-04)', () => {
    const partner = recipes.partnerFeeEarn({
      partnerId: 'bank-transfer-sandbox',
      module: 'pay',
      paymentId: '11111111-1111-4111-8111-111111111111',
      assetId: 'EUR',
      grossAmount: amt('30'),
      rate: { bps: 250 },
    });
    const merchant = recipes.merchantFeeEarn({
      module: 'pay',
      merchantId: USER,
      paymentId: '11111111-1111-4111-8111-111111111111',
      assetId: 'USDT',
      grossAmount: amt('100'),
      rate: { bps: 250 },
    });
    expect(recipeCandidates(toWire(partner))).toContain('partnerFeeEarn');
    expect(recipeCandidates(toWire(merchant))).toContain('merchantFeeEarn');
  });

  it('accepts a below-minimum fxConversionReverse straight to inventory and refuses one that touches userAvailable', () => {
    const rev = recipes.fxConversionReverse({
      conversionId: 'cv-gate-rev',
      merchantId: 'm1',
      merchantUserId: USER,
      venueId: 'binance-spot',
      fromAsset: 'USD',
      toAsset: 'USDT',
      fromAmount: amt('10'),
      toAmount: amt('7'),
      feeAmount: amt('2'),
      spreadAmount: amt('1'),
    });
    expect(rev.entries.some((entry) => entry.account.ownerType === 'user' || entry.account.ownerId?.startsWith('fees:'))).toBe(false);
    expect(() => assertKnownRecipePost(toWire(rev))).not.toThrow();

    const booked = recipes.fxConversion({
      conversionId: 'cv-gate-rev',
      merchantId: 'm1',
      merchantUserId: USER,
      venueId: 'binance-spot',
      fromAsset: 'USD',
      toAsset: 'USDT',
      fromAmount: amt('10'),
      toAmount: amt('10'),
      feeAmount: 0n,
      spreadAmount: 0n,
    });
    expect(() =>
      assertKnownRecipePost({
        module: booked.module,
        reason: 'pay.conversion.reversed',
        entries: booked.entries.map((entry) => ({ account: entry.account, direction: entry.direction })),
      }),
    ).toThrow(expect.objectContaining({ code: RECIPE_REQUIRED_CODE }));
  });
});
