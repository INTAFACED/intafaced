import { describe, expect, it } from 'vitest';
import { parseSymbol, symbolsEqual, SymbolError } from './symbols.js';
import { createOrderRequestSchema } from './schemas.js';

describe('CCXT unified symbols', () => {
  it('rejects a fifth hyphen segment instead of the four-field call', () => {
    const extra = 'BTC/USDT:USDT-251226-90000-C-EXTRA';
    const call = 'BTC/USDT:USDT-251226-90000-C';
    expect(() => parseSymbol(extra)).toThrow(SymbolError);
    expect(symbolsEqual(extra, call)).toBe(false);
  });
});

describe('order validation at the boundary', () => {
  const base = { symbol: 'BTC/USDT', side: 'buy', amount: '1', clientOrderId: 'cli-1' } as const;

  it('refuses a zero or negative amount, price, or stopPrice, and refuses postOnly on a market order when time in force is omitted', () => {
    const nonPositive = ['0', '0.0', '000', '-0', '-1'] as const;

    for (const amount of nonPositive) {
      const result = createOrderRequestSchema.safeParse({ ...base, type: 'market', amount });
      expect(result.success, `amount ${amount}`).toBe(false);
    }

    for (const price of nonPositive) {
      const result = createOrderRequestSchema.safeParse({ ...base, type: 'limit', price });
      expect(result.success, `price ${price}`).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path[0] === 'price' && /requires a price/.test(issue.message))).toBe(false);
      }
    }

    for (const stopPrice of nonPositive) {
      const result = createOrderRequestSchema.safeParse({ ...base, type: 'stop', stopPrice });
      expect(result.success, `stopPrice ${stopPrice}`).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path[0] === 'stopPrice' && /requires a stopPrice/.test(issue.message))).toBe(
          false,
        );
      }
    }

    const marketPostOnly = createOrderRequestSchema.safeParse({ ...base, type: 'market', postOnly: true });
    expect(marketPostOnly.success).toBe(false);

    expect(
      createOrderRequestSchema.safeParse({
        ...base,
        type: 'limit',
        amount: '0.000000000000000001',
        price: '0.000000000000000001',
      }).success,
    ).toBe(true);
    expect(createOrderRequestSchema.safeParse({ ...base, type: 'stop', stopPrice: '0.000000000000000001' }).success).toBe(true);
  });

  it('names a bad amount, price or stopPrice even when another field has already failed (one refusal, every field)', () => {
    const result = createOrderRequestSchema.safeParse({ ...base, type: 'limit', side: 'sideways', amount: '-1', price: '0' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const byField = new Map(result.error.issues.map((issue) => [String(issue.path[0]), issue.message]));
      expect([...byField.keys()].sort()).toEqual(['amount', 'price', 'side']);
      expect(byField.get('amount')).toBe('amount must be a positive decimal string');
      expect(byField.get('price')).toBe('price must be a positive decimal string');
    }
    const stop = createOrderRequestSchema.safeParse({ ...base, type: 'stop', side: 'sideways', stopPrice: '-5' });
    expect(stop.success).toBe(false);
    if (!stop.success) expect(stop.error.issues.map((issue) => issue.path[0]).sort()).toEqual(['side', 'stopPrice']);
    // A sign failure does not stop the cross-field checks: a negative amount on a priceless limit names both.
    const both = createOrderRequestSchema.safeParse({ ...base, type: 'limit', amount: '-1' });
    expect(both.success).toBe(false);
    if (!both.success) {
      expect(both.error.issues.map((issue) => [issue.path[0], issue.message])).toEqual([
        ['amount', 'amount must be a positive decimal string'],
        ['price', 'a limit order requires a price'],
      ]);
    }
  });

  it('rejects a GTD order with expireAt "soon"', () => {
    const result = createOrderRequestSchema.safeParse({
      ...base,
      type: 'limit',
      price: '90000',
      timeInForce: 'GTD',
      expireAt: 'soon',
    });
    expect(result.success).toBe(false);
  });

  it('accepts a GTD order with an offset expireAt', () => {
    const result = createOrderRequestSchema.safeParse({
      ...base,
      type: 'limit',
      price: '90000',
      timeInForce: 'GTD',
      expireAt: new Date(1750000000000).toISOString(),
    });
    expect(result.success).toBe(true);
  });

  it('still refuses a GTD order that omits expireAt', () => {
    const result = createOrderRequestSchema.safeParse({
      ...base,
      type: 'limit',
      price: '90000',
      timeInForce: 'GTD',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message === 'GTD/GTT requires expireAt; the engine does not invent one')).toBe(true);
    }
  });
});
