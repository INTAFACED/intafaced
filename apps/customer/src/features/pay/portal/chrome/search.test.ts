import { describe, expect, it } from 'vitest';
import { paymentTarget } from './search';

describe('portal search', () => {
  it('sends a pasted payment ID straight to that payment, and nothing else', () => {
    expect(paymentTarget(' aa000003-0000-4000-8000-000000000003 ')).toBe('/pay/payments/aa000003-0000-4000-8000-000000000003');
    expect(paymentTarget('aa000003')).toBeNull();
    expect(paymentTarget('../../etc')).toBeNull();
  });
});
