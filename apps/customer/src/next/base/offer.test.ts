import { expect, it } from 'vitest';
import { isLarge, percent, stopAway, stopsAway } from './offer';

// Catches: a form that offers 2% as its closest stop to a trade five times the account, and a warning about it once it stands.
it('offers no stop that would be a large loss for this account', () => {
  // 15,000 on 2,900: 2% and the fee are 315, more than a tenth
  const large = { value: '15000', equity: '2900' };
  expect([stopAway('0.05', large), stopsAway(large)]).toEqual(['0.01', ['0.0015', '0.005', '0.01']]);
  expect([isLarge('315', '2900'), isLarge('165', '2900')]).toEqual([true, false]);
  // a small one, and one nobody can weigh yet, keep the usual ones
  for (const small of [
    { value: '500', equity: '2900' },
    { value: '500', equity: null },
    { value: null, equity: '2900' },
  ])
    expect([stopAway('0.05', small), stopsAway(small).map(percent)]).toEqual(['0.05', ['2%', '3%', '5%', '8%', '12%']]);
  // never past half the way to liquidation, and never nothing
  expect(stopAway('0.05', { value: '500', equity: '2900', room: '0.05' })).toBe('0.02');
  expect(stopsAway({ value: '200000', equity: '2900' })).toEqual(['0.0015']);
  expect(percent('0.0015')).toBe('0.15%');
});
