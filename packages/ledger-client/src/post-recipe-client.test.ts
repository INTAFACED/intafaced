import { describe, expect, it } from 'vitest';
import { POST_RECIPE_INPUT_INVALID, postRecipeRequest } from './post-recipe-client.js';
const refusesInput = (body: unknown) =>
  expect(() => postRecipeRequest(body)).toThrow(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));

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
