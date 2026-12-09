import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, parseAmount } from './money.js';
import { POST_RECIPE_INPUT_INVALID, postRecipeRequest } from './post-recipe-client.js';

const PAYEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HOLD = { holdId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', userId: PAYEE, assetId: 'USDC', amount: '12.5' } as const;
const refusesInput = (body: unknown) =>
  expect(() => postRecipeRequest(body)).toThrow(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));

describe("postRecipeRequest: svc-trade's spot fee paid in the token is the registry's feeCharge, key and body", () => {
  const PAYER = 'abcdef33-3333-4333-8333-333333333333';
  const TOKEN_FEE = {
    chargeId: 'ifc:BTC-USDT:7:taker',
    userId: PAYER,
    module: 'trade',
    reason: 'trade.fill.fee_ifc',
    mode: 'token',
    tokenAssetId: 'IFC',
    grossTokenAmount: '100.000000000000000001',
    discountBps: 2000,
  } as const;

  it('applies the amount limit to the net it posts: a gross past the column whose net fits is charged, a net past it is refused', () => {
    // 10^20 gross is one past numeric(38,18); 20% off, 8 × 10^19 is posted, which it holds.
    const body = { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000' } };
    expect(() => postRecipeRequest(body)).not.toThrow();
    const { request } = postRecipeRequest(body);
    expect(request.entries.map((e) => e.amount)).toEqual([parseAmount('80000000000000000000'), parseAmount('80000000000000000000')]);
    expect(request.meta).toMatchObject({ gross: (10n ** 38n).toString() });
    // With no discount the net is the gross, past the column.
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000', discountBps: 0 } });
    // Past 128 bits at half off: 1.8 × 10^20 gross, 9 × 10^19 net, posted.
    const half = postRecipeRequest({
      recipe: 'feeCharge',
      input: { ...TOKEN_FEE, grossTokenAmount: '180000000000000000000', discountBps: 5_000 },
    });
    expect(half.request.entries[0]!.amount).toBe(parseAmount('90000000000000000000'));
    // The largest gross whose net fits at the largest discount is posted; one unit more is refused for its net.
    const top = '999999999999999999999999.999999999999999999';
    const last = postRecipeRequest({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: top, discountBps: 9_999 } });
    expect(last.request.entries[0]!.amount).toBe(MAX_AMOUNT);
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '1000000000000000000000000', discountBps: 9_999 } });
    // The asset mode posts its amount as it is: past the column, refused.
    refusesInput({
      recipe: 'feeCharge',
      input: { chargeId: 'c', userId: PAYER, module: 'trade', mode: 'asset', assetId: 'IFC', amount: '100000000000000000000' },
    });
  });
});

describe("postRecipeRequest: svc-pay's FX conversions are the registry's, key and body", () => {
  const CONVERSION = '77777777-7777-4777-8777-777777777777';
  const MERCHANT = '66666666-6666-4666-8666-666666666666';
  const OWNER = '44444444-4444-4444-8444-444444444444';
  const HOLD = {
    conversionId: CONVERSION,
    merchantId: MERCHANT,
    fromAsset: 'USD',
    amount: '100',
  };
  const FILL = {
    conversionId: CONVERSION,
    merchantId: MERCHANT,
    merchantUserId: OWNER,
    venueId: 'binance-spot',
    fromAsset: 'USD',
    toAsset: 'USDT',
    fromAmount: '100',
    toAmount: '99.5',
    feeAmount: '0.3',
    spreadAmount: '0.2',
  };
  const fillAmounts = {
    fromAmount: parseAmount('100'),
    toAmount: parseAmount('99.5'),
    feeAmount: parseAmount('0.3'),
    spreadAmount: parseAmount('0.2'),
  };

  it('a zero fee or spread books no house leg, and reverse/inventory late fill omit merchant and fee legs', () => {
    expect(
      postRecipeRequest({ recipe: 'fxConversion', input: { ...FILL, feeAmount: '0', spreadAmount: '0' } }).request.entries,
    ).toHaveLength(4);
    const rev = postRecipeRequest({ recipe: 'fxConversionReverse', input: { ...FILL, feeAmount: '0' } }).request;
    expect(rev.entries).toHaveLength(6);
    expect(rev.entries.some((entry) => entry.account.ownerType === 'user' || entry.account.ownerId?.startsWith('fees:'))).toBe(false);
    const inv = postRecipeRequest({ recipe: 'fxConversionLateFill', input: { ...FILL, auditId: 'audit-1', funding: 'inventory' } }).request;
    expect(inv.reason).toBe('pay.conversion.late_shortfall');
    expect(inv.entries).toHaveLength(4);
  });
});
