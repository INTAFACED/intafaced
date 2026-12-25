// Catches: `'pending'` or `'partially_filled'` orders treated as final because code only checked `status !== 'open'`.
import { expect, it } from 'vitest';
import { isVenueOrderFinal, isVenueOrderWorking } from './order-status';

it('treats pending, open, and partially_filled as working and only terminal states as final', () => {
  for (const status of ['pending', 'open', 'partially_filled']) {
    expect(isVenueOrderWorking(status)).toBe(true);
    expect(isVenueOrderFinal(status)).toBe(false);
  }
  for (const status of ['filled', 'canceled', 'rejected', 'expired']) {
    expect(isVenueOrderWorking(status)).toBe(false);
    expect(isVenueOrderFinal(status)).toBe(true);
  }
  expect(isVenueOrderWorking('unknown')).toBe(false);
  expect(isVenueOrderFinal('unknown')).toBe(false);
});
