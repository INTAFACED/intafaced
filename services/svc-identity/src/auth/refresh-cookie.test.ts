import { expect, it } from 'vitest';
import { parseRefreshRecoverySeconds } from './refresh-cookie.js';

// Catches: real servers where a lost answer signs a person out on every device, because only the beta sets the number.
it('a sign-in whose answer got lost waits ten minutes wherever nobody sets another number, and 0 switches that off', () => {
  for (const blank of [undefined, null, '', '  ']) expect(parseRefreshRecoverySeconds(blank)).toBe(600);
  expect(parseRefreshRecoverySeconds('0')).toBe(0);
  expect(parseRefreshRecoverySeconds('120')).toBe(120);
  for (const wrong of ['601', '-1', 'on', true]) expect(() => parseRefreshRecoverySeconds(wrong)).toThrow('REFRESH_RECOVERY_SECONDS');
});
