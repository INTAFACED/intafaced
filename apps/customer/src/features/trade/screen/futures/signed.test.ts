import { describe, expect, it } from 'vitest';
import { displayAmount, displayCents } from '../../../../shared/money';
import { signedText } from './signed';
import { signedMoney } from './signed-money';

describe('a gain or a loss on the desk', () => {
  // Catches: a hyphen beside a real minus, a gain without its plus, or a sign before zero, so two figures of one trade do not match.
  it('carries a plus or a real minus, and nothing before zero or a figure not known', () => {
    const shown = ['294.07', '-150', '-0.000001', '0', '-0', '1234567.891', '-5314.63'].map((v) => signedText(displayAmount(v)));
    expect(shown).toEqual(['+294.07', '−150', '−0.000001', '0', '0', '+1,234,567.891', '−5,314.63']);
    expect(['−1.69', '+2.04', '-455.34', '—', ''].map(signedText)).toEqual(['−1.69', '+2.04', '−455.34', '—', '']);
    expect(['-0.004', '0.004'].map((v) => signedText(displayCents(v)))).toEqual(['0.00', '0.00']);
  });

  // Catches: a small loss written as a flat 0.00, or cents rounded by a float.
  it('is written to the cent, and to its last digit when a cent would say nothing', () => {
    expect(['294.07', '-150', '5314.625', '-1234567.005', '0', '-0.004', null].map(signedMoney)).toEqual([
      '+294.07',
      '−150.00',
      '+5,314.63',
      '−1,234,567.01',
      '0.00',
      '−0.004',
      '—',
    ]);
  });
});
