import { describe, expect, it } from 'vitest';
import { maxAmount, scaled } from './order-math';

const market = { tickSize: '0.01', lotSize: '0.00001', minAmount: '0.00001', minCost: '5', taker: '0.002', maker: '0.001' };

describe('maxAmount and portionOf', () => {
  it('market buy: sized from the price protection, so the hold is never more than the balance', () => {
    const max = maxAmount({ side: 'buy', type: 'market', price: '', available: '9937.39399533', market, protectionPrice: '65409.08' })!;
    expect(max).toBe('0.15192');
    expect(scaled(max)! * scaled('65409.08')! <= scaled('9937.39399533')! * 10n ** 18n).toBe(true);
    expect(maxAmount({ side: 'buy', type: 'market', price: '', available: '100', market, protectionPrice: null })).toBeNull();
  });
});
