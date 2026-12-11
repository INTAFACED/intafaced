import { describe, expect, it } from 'vitest';
import { formatAmount, LedgerError, MemoryLedger, parseAmount, recipes, stampPostAttempts, userAvailable } from '@intafaced/ledger-client';
import { acceptConvertQuote, assertFirmConvertQuote, buildFirmConvertQuote, estimateConvert } from './quote.js';
import { convertCustomerHoldKey, convertSettleKey, planConvertSettle, postConvertSettle } from './settle.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { tradeLedgerOver } from '../trade-ledger.js';
import { convertSettleIdsFor } from './ids.js';

const USER = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-08-26T12:00:00.000Z');
const ACCEPT_AT = new Date('2026-08-26T12:00:01.000Z');

function boundBuy() {
  const estimate = estimateConvert({
    side: 'buy',
    qty: parseAmount('1'),
    levels: [['100', '5']],
    convertSpreadBps: 100,
    tickSize: parseAmount('0.01'),
  });
  const quote = buildFirmConvertQuote({
    quoteId: 'q-convert-settle',
    userId: USER,
    symbol: 'BTC/USDT',
    marketId: 'm1',
    side: 'buy',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    requestedQty: parseAmount('1'),
    estimate,
    convertSpreadBps: 100,
    source: { kind: 'book', symbol: 'BTC/USDT', asOf: NOW.toISOString() },
    now: NOW,
    quoteTtlMs: 15_000,
  });
  return acceptConvertQuote({ quote, now: ACCEPT_AT });
}

describe('planConvertSettle / postConvertSettle', () => {
  it('posts the customer hold first, then house inventory, at the bound quoted notional (not a book fill)', async () => {
    const ledger = tradeLedgerOver(new MemoryLedger());
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'cvt-btc' }));
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'cvt-u' }));

    const bound = boundBuy();
    expect(bound.fillNotional).toBe(bound.quote.userNotional);
    expect(bound.fillPrice).toBe(bound.quote.avgPrice);
    const ids = convertSettleIdsFor(bound.quote.quoteId);
    const plan = planConvertSettle({ bound, ...ids, now: ACCEPT_AT });
    const hold = postRecipeRequest(plan.hold).request;
    const mmHold = postRecipeRequest(plan.mmHold).request;
    const fill = postRecipeRequest(plan.fill).request;
    expect(fill.entries.length).toBeGreaterThan(0);
    expect(fill.reason).toBe('trade.fill.mm_maker');
    expect(fill.meta).toMatchObject({ product: 'convert' });
    expect(hold.meta).not.toHaveProperty('product');
    expect(hold.reason).toBe('order.hold');
    expect(mmHold.reason).toBe('order.hold.mm');
    await postConvertSettle(ledger, plan);

    expect(formatAmount((await ledger.balance(userAvailable(USER, 'BTC'))).amount)).toBe('1');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('never releases the customer hold when a retried house hold is refused: its earlier attempt may still book', async () => {
    const memory = tradeLedgerOver(new MemoryLedger());
    await memory.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'cvt-u' }));
    const bound = boundBuy();
    const plan = planConvertSettle({ bound, ...convertSettleIdsFor(bound.quote.quoteId), now: ACCEPT_AT });
    const mmHoldKey = convertSettleKey(plan.mmHold);
    const posted: string[] = [];
    const ledger = {
      getTxByKey: (key: string) => memory.getTxByKey(key),
      postRecipe: async (call: Parameters<typeof memory.postRecipe>[0]) => {
        const key = convertSettleKey(call);
        posted.push(key);
        if (key === mmHoldKey) {
          const err = new LedgerError('house short', 'ledger.insufficient_funds');
          stampPostAttempts(err, 2);
          throw err;
        }
        return memory.postRecipe(call);
      },
    };
    await expect(postConvertSettle(ledger, plan)).rejects.toMatchObject({ code: 'ledger.insufficient_funds' });
    expect(posted).not.toContain(convertSettleKey(plan.holdRelease));
    expect(await memory.getTxByKey(convertSettleKey(plan.holdRelease))).toBeNull();
    expect(await memory.getTxByKey(convertSettleKey(plan.hold))).not.toBeNull();
  });

  it('convertCustomerHoldKey matches the plan hold key', () => {
    const bound = boundBuy();
    const ids = convertSettleIdsFor(bound.quote.quoteId);
    const plan = planConvertSettle({ bound, ...ids, now: ACCEPT_AT });
    expect(convertCustomerHoldKey(ids.takerOrderId)).toBe(convertSettleKey(plan.hold));
  });

  it('settle keys are stable for the same quote id', () => {
    expect(convertSettleIdsFor('q-a')).toEqual(convertSettleIdsFor('q-a'));
    expect(convertSettleIdsFor('q-a').fillId).not.toBe(convertSettleIdsFor('q-b').fillId);
  });

  it('planConvertSettle now past expiresAt refuses even if bound', () => {
    const bound = boundBuy();
    const ids = convertSettleIdsFor(bound.quote.quoteId);
    try {
      planConvertSettle({ bound, ...ids, now: new Date('2026-08-26T12:00:16.000Z') });
      throw new Error('should have refused expired bound quote');
    } catch (err) {
      expect((err as { code: string }).code).toBe('trade.convert_quote_expired');
    }
    // A firm quote with a blank expiry is refused by the quote's own check, not left to a later date parse (#15153).
    expect(() => assertFirmConvertQuote({ ...bound.quote, expiresAt: ' ' })).toThrow(
      expect.objectContaining({ code: 'trade.convert_expiry_missing' }),
    );
  });
});
