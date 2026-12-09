import { describe, expect, it } from 'vitest';
import { conversionInventory, houseFees, merchantClearing, merchantClearingHold, userAvailable, venueBoundary } from '../accounts.js';
import { MemoryLedger } from '../memory-ledger.js';
import { formatAmount, parseAmount as amt } from '../money.js';

const MERCHANT = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';

const input = {
  conversionId: 'cv-1',
  merchantId: MERCHANT,
  merchantUserId: USER,
  venueId: 'binance-spot',
  fromAsset: 'USD',
  toAsset: 'USDT',
  fromAmount: amt('100'),
  toAmount: amt('97'),
  feeAmount: amt('2'),
  spreadAmount: amt('1'),
};

describe('fx conversion recipe', () => {
  it('posts a balanced fill and settles a below-minimum fill straight to inventory without crediting the merchant', async () => {
    const ledger = new MemoryLedger();
    const { recipes } = await import('./index.js');
    await ledger.post(
      recipes.paymentCapture({
        paymentId: 'p-usd',
        merchantId: MERCHANT,
        assetId: 'USD',
        amount: amt('100'),
        rail: 'test',
        railRef: 'cap-1',
      }),
    );
    await ledger.post(recipes.fxConversionHold({ conversionId: 'cv-1', merchantId: MERCHANT, fromAsset: 'USD', amount: amt('100') }));
    expect(formatAmount((await ledger.balance(merchantClearing(MERCHANT, 'USD'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(merchantClearingHold(MERCHANT, 'USD', 'cv-1'))).amount)).toBe('100');

    await ledger.post(recipes.fxConversion(input));
    expect(formatAmount((await ledger.balance(merchantClearing(MERCHANT, 'USD'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(merchantClearingHold(MERCHANT, 'USD', 'cv-1'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(venueBoundary('binance-spot', 'USD'))).amount)).toBe('100');
    expect(formatAmount((await ledger.balance(venueBoundary('binance-spot', 'USDT'))).amount)).toBe('-100');
    expect(formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('97');
    expect(formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount)).toBe('3');
    expect(ledger.reconcile()).toEqual({ ok: true });

    // A below-minimum fill settles directly from its hold onto house inventory in one post:
    // the merchant's spendable USDT and house fees are never touched.
    const revLedger = new MemoryLedger();
    await revLedger.post(
      recipes.paymentCapture({
        paymentId: 'p-usd-rev',
        merchantId: MERCHANT,
        assetId: 'USD',
        amount: amt('100'),
        rail: 'test',
        railRef: 'cap-rev',
      }),
    );
    await revLedger.post(recipes.fxConversionHold({ conversionId: 'cv-rev', merchantId: MERCHANT, fromAsset: 'USD', amount: amt('100') }));
    const revPost = recipes.fxConversionReverse({ ...input, conversionId: 'cv-rev' });
    expect(revPost.entries.some((entry) => entry.account.ownerType === 'user' || entry.account.ownerId?.startsWith('fees:'))).toBe(false);
    expect(revPost.entries.some((entry) => entry.account.ownerId === 'venue:binance-spot')).toBe(true);
    await revLedger.post(revPost);
    expect(formatAmount((await revLedger.balance(merchantClearingHold(MERCHANT, 'USD', 'cv-rev'))).amount)).toBe('0');
    expect(formatAmount((await revLedger.balance(merchantClearing(MERCHANT, 'USD'))).amount)).toBe('100');
    expect(formatAmount((await revLedger.balance(venueBoundary('binance-spot', 'USD'))).amount)).toBe('100');
    expect(formatAmount((await revLedger.balance(venueBoundary('binance-spot', 'USDT'))).amount)).toBe('-100');
    expect(formatAmount((await revLedger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('0');
    expect(formatAmount((await revLedger.balance(houseFees('pay', 'USDT'))).amount)).toBe('0');
    expect(formatAmount((await revLedger.balance(conversionInventory('USD'))).amount)).toBe('-100');
    expect(formatAmount((await revLedger.balance(conversionInventory('USDT'))).amount)).toBe('100');
    expect(revLedger.reconcile()).toEqual({ ok: true });
  });
});
