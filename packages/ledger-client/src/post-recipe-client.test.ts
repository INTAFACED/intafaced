import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, parseAmount } from './money.js';
import { POST_RECIPE_INPUT_INVALID, postRecipeRequest } from './post-recipe-client.js';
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
    const body = { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000' } };
    expect(() => postRecipeRequest(body)).not.toThrow();
    const { request } = postRecipeRequest(body);
    expect(request.entries.map((e) => e.amount)).toEqual([parseAmount('80000000000000000000'), parseAmount('80000000000000000000')]);
    expect(request.meta).toMatchObject({ gross: (10n ** 38n).toString() });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000', discountBps: 0 } });
    const half = postRecipeRequest({
      recipe: 'feeCharge',
      input: { ...TOKEN_FEE, grossTokenAmount: '180000000000000000000', discountBps: 5_000 },
    });
    expect(half.request.entries[0]!.amount).toBe(parseAmount('90000000000000000000'));
    const top = '999999999999999999999999.999999999999999999';
    const last = postRecipeRequest({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: top, discountBps: 9_999 } });
    expect(last.request.entries[0]!.amount).toBe(MAX_AMOUNT);
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '1000000000000000000000000', discountBps: 9_999 } });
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

describe("postRecipeRequest: a Hyperliquid fill's builder fee is keyed by the venue's own fill id", () => {
  const VENUE = 'hyperliquid-testnet';
  const OWNER = '0x02be596d88d5d997b50467cb6b14f869646176a0';
  const FILL = '1797158544158:BTC:130201961300938';
  const PAYER_ID = 'abcdef33-3333-4333-8333-333333333333';
  const earn = { venueId: VENUE, venueAccount: OWNER, fillId: FILL, assetId: 'USDC', amount: '0.012345', userId: PAYER_ID };

  // Catches: every Hyperliquid builder fee refused on our ledger because its `<time>:<coin>:<tid>` fill id held a colon;
  // the record samples check only the wire schema, and the recipe's own check sits behind it.
  it('posts the earned fee and its lead-trader share under the fill id, colons and all; a spaced fill id or a colon in the account is refused', () => {
    expect(() => postRecipeRequest({ recipe: 'builderFeeEarn', input: earn })).not.toThrow();
    expect(postRecipeRequest({ recipe: 'builderFeeEarn', input: earn }).request.idempotencyKey).toBe(
      `builder-fee:${VENUE}:${OWNER}:${FILL}`,
    );
    const owe = {
      venueId: VENUE,
      venueAccount: OWNER,
      fillId: FILL,
      recipient: { kind: 'lead-trader', userId: PAYER_ID },
      assetId: 'USDC',
      feeEarned: '0.012345',
      rate: { bps: 2000 },
      amount: '0.002469',
      sharedSoFarOnFill: '0',
    };
    expect(postRecipeRequest({ recipe: 'feeShareOwe', input: owe }).request.meta).toMatchObject({
      earnKey: `builder-fee:${VENUE}:${OWNER}:${FILL}`,
    });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...earn, fillId: '1797158544158 BTC 1' } });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...earn, venueAccount: `${OWNER}:1` } });
  });
});
