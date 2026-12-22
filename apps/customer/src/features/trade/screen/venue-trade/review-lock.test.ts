import { describe, expect, it } from 'vitest';
import { isFreeStep, keepsReview } from './review-lock';

describe('a review someone is reading', () => {
  // Catches: picking another coin in the desktop list while a review is open rebuilds that review for the new coin.
  it('stays when another coin is picked on the desktop', () => {
    expect(keepsReview(true, 'review', 'BTC', 'ETH')).toBe(true);
    expect(keepsReview(true, 'waiting', 'BTC', 'ETH')).toBe(true);
  });

  // Catches: the ticket refusing to follow a coin picked while nothing is under review.
  it('follows the picked coin while the ticket is a form, a route, a picker or closed', () => {
    for (const step of ['form', 'route', 'closed', 'pickCoin']) {
      expect(isFreeStep(step)).toBe(true);
      expect(keepsReview(true, step, 'BTC', 'ETH')).toBe(false);
    }
  });

  // Catches: the phone ticket changing how it behaves, or a pick of the same coin being reported as kept.
  it('never holds on the phone, nor for the same coin or no coin', () => {
    expect(keepsReview(false, 'review', 'BTC', 'ETH')).toBe(false);
    expect(keepsReview(true, 'review', 'BTC', 'BTC')).toBe(false);
    expect(keepsReview(true, 'review', 'BTC', undefined)).toBe(false);
  });
});
