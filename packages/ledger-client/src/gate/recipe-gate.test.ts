import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as amt, recipes, type PostRequest } from '../index.js';
import { RECIPE_REQUIRED_CODE, assertKnownRecipePost } from './recipe-gate.js';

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
