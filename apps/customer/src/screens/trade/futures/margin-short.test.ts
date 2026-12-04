import { describe, expect, it } from 'vitest';
import { centsUp, marginShortfall } from './margin-short';

const order = { cost: '295686.075', free: '8250.5', reduceOnly: false, side: 'buy' as const, size: '50', position: undefined };

describe('marginShortfall (#12898)', () => {
  it('an order that costs more than the margin available is short by the difference', () => {
    expect(marginShortfall(order)).toBe('287435.575');
  });
  it('an order that costs exactly the margin available fits', () => {
    expect(marginShortfall({ ...order, cost: '8250.5' })).toBeNull();
    expect(marginShortfall({ ...order, cost: '8250.500000000000000001' })).toBe('0.000000000000000001');
  });
  it('a reduce-only order needs no new margin', () => {
    expect(marginShortfall({ ...order, reduceOnly: true })).toBeNull();
  });
  it('an order against a position no larger than it only reduces it, so it needs no new margin', () => {
    expect(marginShortfall({ ...order, position: { side: 'short', size: '50' } })).toBeNull();
    expect(marginShortfall({ ...order, position: { side: 'short', size: '80' } })).toBeNull();
  });
  it('an order that flips a position needs margin for the part past it only', () => {
    // 10 of 50 opens past a 40 short: a fifth of the cost, 59,137.215, against 8,250.5 free.
    expect(marginShortfall({ ...order, position: { side: 'short', size: '40' } })).toBe('50886.715');
  });
  it('an order on the same side as the position pays its whole cost', () => {
    expect(marginShortfall({ ...order, position: { side: 'long', size: '40' } })).toBe('287435.575');
  });
  it('an unread balance or cost is not a zero one: nothing is held', () => {
    expect(marginShortfall({ ...order, free: null })).toBeNull();
    expect(marginShortfall({ ...order, cost: null })).toBeNull();
    expect(marginShortfall({ ...order, size: '' })).toBeNull();
  });
});

describe('centsUp', () => {
  it('shows a cost in cents, rounded up', () => {
    expect(centsUp('59.137215')).toBe('59.14');
    expect(centsUp('600.6')).toBe('600.6');
    expect(centsUp('118.059')).toBe('118.06');
    expect(centsUp('25443.42')).toBe('25443.42');
  });
});
