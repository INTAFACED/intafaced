import { describe, expect, it } from 'vitest';
import { isMarketListingCategory } from './market-listing-categories.js';

describe('market listing categories', () => {
  it('accepts only those slugs', () => {
    expect(isMarketListingCategory('bots')).toBe(true);
    expect(isMarketListingCategory('partner_integrations')).toBe(true);
    expect(isMarketListingCategory('signals')).toBe(false);
    expect(isMarketListingCategory('Bots')).toBe(false);
    expect(isMarketListingCategory('')).toBe(false);
  });
});
