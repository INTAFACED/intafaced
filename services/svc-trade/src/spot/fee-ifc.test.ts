import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, LedgerError, parseAmount as amt, stampPostAttempts, type PostRequest } from '@intafaced/ledger-client';

function refusal<E extends Error>(err: E, attempts = 1): E {
  stampPostAttempts(err, attempts);
  return err;
}
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { chargeIfcLeg } from './fee-ifc.js';

const TERMS = { tokenAsset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } };
const USER = '11111111-1111-4111-8111-111111111111';





describe('charging one leg', () => {
  const leg: Parameters<typeof chargeIfcLeg>[1] = {
    legId: 'leg-1',
    userId: USER,
    feeAsset: 'BTC',
    fee: amt('0.002'),
    discountBps: 2000,
    terms: TERMS,
    rebateFill: false,
  };

  function ledger(outcome: 'ok' | 'short' | 'short-but-booked' | 'down') {
    const posts: PostRequest[] = [];
    const calls: PostRecipeCall[] = [];
    return {
      posts,
      calls,
      postRecipe: async (call: PostRecipeCall) => {
        calls.push(call);
        posts.push(postRecipeRequest(call).request);
        if (outcome === 'ok') return { id: 'tx' };
        if (outcome === 'down') throw new Error('socket hang up');
        throw refusal(new InsufficientFundsError('user:test', 'IFC', '80', '10'));
      },
      getTxByKey: async (key: string) => (outcome === 'short-but-booked' && key === 'fee:trade:ifc:leg-1' ? { id: 'tx' } : null),
    };
  }

  it('posts feeCharge in token mode under the leg key, at the order discount', async () => {
    const l = ledger('ok');
    expect(await chargeIfcLeg(l, leg)).toEqual({ charged: { tokenAsset: 'IFC', net: amt('80') }, fallback: null });
    expect(l.posts).toHaveLength(1);
    expect(l.calls[0]).toMatchObject({ recipe: 'feeCharge', input: { mode: 'token', tokenAssetId: 'IFC', grossTokenAmount: '100' } });
    expect(l.posts[0]).toMatchObject({
      idempotencyKey: 'fee:trade:ifc:leg-1',
      module: 'trade',
      reason: 'trade.fill.fee_ifc',
      meta: { mode: 'token', discountBps: 2000, gross: amt('100').toString() },
    });
  });




  it('applies the amount limit to the net fee posted, not the gross before the discount', async () => {
    const huge = { ...leg, feeAsset: 'USDT', fee: amt('2'), terms: { tokenAsset: 'IFC', perUnit: { USDT: '50000000000000000000' } } };
    const short = ledger('short');
    const decision = await chargeIfcLeg(short, huge).catch((err: unknown) => err);
    expect(decision).toEqual({ charged: null, fallback: 'trade.fee_ifc_insufficient' });
    expect(short.calls[0]).toMatchObject({ input: { grossTokenAmount: '100000000000000000000', discountBps: 2000 } });
    expect(short.posts[0]!.entries[0]!.amount).toBe(amt('80000000000000000000'));
    const paid = ledger('ok');
    expect(await chargeIfcLeg(paid, huge)).toEqual({ charged: { tokenAsset: 'IFC', net: amt('80000000000000000000') }, fallback: null });
  });


  it('never falls back on a refusal of a retried charge whose earlier attempt may still book the token', async () => {
    for (const err of [new InsufficientFundsError('user:test', 'IFC', '80', '10'), new LedgerError('refused', 'ledger.invalid_entry')]) {
      const retried = {
        postRecipe: async () => {
          throw refusal(err, 2);
        },
        getTxByKey: async () => null,
      };
      await expect(chargeIfcLeg(retried, leg)).rejects.toBe(err);
    }
  });


});

