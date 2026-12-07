import { describe, expect, it } from 'vitest';
import { changeLine } from './order-changes';

const base = { at: '2026-10-01T00:00:00.000Z', quantity: null, price: null, version: null, relatedOrderId: null, direction: null } as const;

describe('changeLine', () => {
  it('says an amend with its own amount and price', () => {
    expect(changeLine({ ...base, kind: 'amend', quantity: '2', price: '55', version: '1' })).toEqual({
      key: 'Order changes amend',
      at: base.at,
      amount: '2',
      price: '55',
    });
  });
});
