import { describe, expect, it } from 'vitest';
import { MemoryLedger } from '../memory-ledger.js';
import { parseAmount as amt } from '../money.js';
import { POST_RECIPE_INPUT_INVALID, postRecipeRequest } from '../post-recipe-client.js';
import { InvalidEntryError } from '../types.js';
import { earnedBuilderFeeKey } from './builder-fee.js';
import { feeGiveBackKey } from './fee-giveback.js';
import { recipes } from './index.js';

const VENUE = 'hyperliquid-testnet';
const OWNER = '0x02be596d88d5d997b50467cb6b14f869646176a0';
const FILL = '1797158544158:BTC:130201961300938';
const USER = 'abcdef33-3333-4333-8333-333333333333';
const LEAD = 'abcdef44-4444-4444-8444-444444444444';
const earn = { venueId: VENUE, venueAccount: OWNER, fillId: FILL, assetId: 'USDC', amount: '0.012345', userId: USER };

describe("builder fees on a Hyperliquid fill: the venue's own fill id, colons and all, is the ledger key (intafaced#15723)", () => {
  it('posts the earned fee once, under builder-fee:<venue>:<account>:<time>:<coin>:<tid>', async () => {
    const { request } = postRecipeRequest({ recipe: 'builderFeeEarn', input: earn });
    expect(request.idempotencyKey).toBe(`builder-fee:${VENUE}:${OWNER}:${FILL}`);
    expect(request.idempotencyKey).toBe(earnedBuilderFeeKey(VENUE, OWNER, FILL));
    const ledger = new MemoryLedger();
    const tx = await ledger.post(request);
    expect(tx.reason).toBe('trade.builder_fee.earned');
    expect(tx.entries).toHaveLength(2);
    expect(tx.idempotencyKey).toBe(`builder-fee:${VENUE}:${OWNER}:${FILL}`);
    expect((await ledger.post(postRecipeRequest({ recipe: 'builderFeeEarn', input: earn }).request)).id).toBe(tx.id);
  });

  it('owes a lead trader their share of it, and gives it back, under the same fill id', () => {
    const owe = postRecipeRequest({
      recipe: 'feeShareOwe',
      input: {
        venueId: VENUE,
        venueAccount: OWNER,
        fillId: FILL,
        recipient: { kind: 'lead-trader', userId: LEAD },
        assetId: 'USDC',
        feeEarned: '0.012345',
        rate: { bps: 2000 },
        amount: '0.002469',
        sharedSoFarOnFill: '0',
      },
    });
    expect(owe.request.meta).toMatchObject({ earnKey: `builder-fee:${VENUE}:${OWNER}:${FILL}` });
    expect(feeGiveBackKey(VENUE, OWNER, FILL)).toBe(`fee-refund:builder-fee:${VENUE}:${OWNER}:${FILL}`);
  });

  it('still refuses a fill id with a space or none at all, and an account or venue with a colon, which would blur the key', () => {
    for (const fillId of ['1797158544158 BTC 1', '', ' 1:BTC:2']) {
      expect(() => postRecipeRequest({ recipe: 'builderFeeEarn', input: { ...earn, fillId } })).toThrow(
        expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }),
      );
      expect(() => recipes.builderFeeEarn({ ...earn, fillId, amount: amt('0.01') })).toThrow(InvalidEntryError);
    }
    expect(() => postRecipeRequest({ recipe: 'builderFeeEarn', input: { ...earn, venueAccount: `${OWNER}:sub` } })).toThrow(
      expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }),
    );
    expect(() => recipes.builderFeeEarn({ ...earn, venueAccount: `${OWNER}:sub`, amount: amt('0.01') })).toThrow(InvalidEntryError);
  });
});
