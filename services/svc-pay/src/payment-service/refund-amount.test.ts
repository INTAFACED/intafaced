import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT } from '@intafaced/ledger-client';
import { refundAmountFrom } from './refund-amount.js';

describe('refundAmountFrom', () => {
  it('carries the smallest unit and the widest amount the ledger column holds, exactly', () => {
    expect(refundAmountFrom('0.000000000000000001')).toBe(1n);
    expect(refundAmountFrom('99999999999999999999.999999999999999999')).toBe(MAX_AMOUNT);
    expect(refundAmountFrom('4')).toBe(4n * 10n ** 18n);
  });

  it.each(['0', '0.000000000000000000', '-1', '-0.000000000000000001'])('refuses %s as pay.invalid_amount', (text) => {
    expect(() => refundAmountFrom(text)).toThrow(expect.objectContaining({ code: 'pay.invalid_amount' }));
  });

  it.each(['100000000000000000000', '1e3', '1.0000000000000000001', 'abc', ''])(
    'refuses %s as pay.invalid_amount, not a raw money error',
    (text) => {
      expect(() => refundAmountFrom(text)).toThrow(expect.objectContaining({ name: 'PayError', code: 'pay.invalid_amount' }));
    },
  );
});
