import { describe, expect, it } from 'vitest';
import type { Order } from './deps';
import { canCancel, pickRows, statusWord } from './orders-view';

const order = (over: Partial<Order>): Order =>
  ({
    id: 'o',
    timestamp: 1,
    symbol: 'BTC/USDT',
    side: 'buy',
    status: 'open',
    amount: '1',
    filled: '0',
    remaining: '1',
    recoveryRequired: false,
    recoveryReason: null,
    ...over,
  }) as Order;

describe('statusWord', () => {
  it('says being checked whenever recovery is required, and never guesses an unknown status', () => {
    expect(statusWord(order({ status: 'closed', recoveryRequired: true }))).toBe('checking');
    expect(statusWord(order({ status: 'weird' as Order['status'] }))).toBeNull();
  });
});

describe('canCancel', () => {
  it('only for a plain open order', () => {
    expect(canCancel(order({}))).toBe(true);
    expect(canCancel(order({ recoveryRequired: true }))).toBe(false);
    expect(canCancel(order({ status: 'closed' }))).toBe(false);
  });
});

describe('pickRows', () => {
  it('keeps an order being checked with the open ones', () => {
    const rows = pickRows(
      [],
      [order({ id: 'x', status: 'closed', timestamp: 1, recoveryRequired: true }), order({ id: 'y', status: 'closed', timestamp: 50 })],
    );
    expect(rows.map((r) => r.id)).toEqual(['x', 'y']);
  });
});
