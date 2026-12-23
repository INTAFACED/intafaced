import { describe, expect, it } from 'vitest';
import { parseAmount } from '../../../../shared/money';
import { holdShort } from './form-logic';
import { amountForValue, flattenSplit, maxAmount, scaled } from './order-math';

const market = { tickSize: '0.01', lotSize: '0.00001', minAmount: '0.00001', minCost: '5', taker: '0.002', maker: '0.001' };

describe('maxAmount and portionOf', () => {
  it('market buy: sized from the price protection, so the hold is never more than the balance', () => {
    const max = maxAmount({ side: 'buy', type: 'market', price: '', available: '9937.39399533', market, protectionPrice: '65409.08' })!;
    expect(max).toBe('0.15192');
    expect(scaled(max)! * scaled('65409.08')! <= scaled('9937.39399533')! * 10n ** 18n).toBe(true);
    expect(maxAmount({ side: 'buy', type: 'market', price: '', available: '100', market, protectionPrice: null })).toBeNull();
  });
});

// Catches: a buy sized from a typed spend that holds more than the person typed, by rounding up to the next lot.
it('a market buy sized from a typed spend never holds more than that spend', () => {
  const sized = amountForValue('1000', '65409.08', '0.00001')!;
  expect(sized).toBe('0.01528');
  expect(scaled(sized)! * scaled('65409.08')! <= scaled('1000')! * 10n ** 18n).toBe(true);
});

// Catches: an order that needs more than the balance let through to Confirm; the hold and the balance are both text.
it('an order whose hold is above the balance is short, one that uses all of it is not', () => {
  const short = (holdAmount: string) => holdShort({ holdAsset: 'USDT', holdAmount }, 'USDT', '1000');
  expect([short('1000.000000000000000001'), short('1000')]).toEqual([true, false]);
});

// Catches: flattenSplit rounding up past the free balance or misstating the leftover dust.
it('flattenSplit sells every whole lot and leaves the part under one lot; the two add up to the free balance', () => {
  const split = flattenSplit('0.2504', '0.001');
  expect(split).toEqual({ sell: '0.25', left: '0.0004' });
  expect(parseAmount(split!.sell) + parseAmount(split!.left!)).toBe(parseAmount('0.2504'));
});
