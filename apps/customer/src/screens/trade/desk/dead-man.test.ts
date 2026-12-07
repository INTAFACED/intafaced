import { describe, expect, it } from 'vitest';
import { deadManRefusal } from './dead-man';

describe('dead-man switch refusals', () => {
  const published = [10, 30];
  it('names an unpublished timeout, a sign-in that ends too soon, and an unpublished set apart', () => {
    expect(deadManRefusal('trade.cancel_all_after_rejected', 7, published)).toBe('timeout');
    expect(deadManRefusal('trade.cancel_all_after_rejected', 30, published)).toBe('session');
    expect(deadManRefusal('trade.cancel_all_after_unset', 10, null)).toBe('unset');
    expect(deadManRefusal(undefined, 10, published)).toBe('other');
  });
});
