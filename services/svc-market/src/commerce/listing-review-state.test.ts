import { describe, expect, it } from 'vitest';
import { listingReviewState } from './commerce-service.js';

describe('listingReviewState', () => {
  it('a live listing stands on its seller review', () => {
    expect(listingReviewState('active', 'approved')).toBe('approved');
    expect(listingReviewState('archived', 'approved')).toBe('approved');
    expect(listingReviewState('active', 'applied')).toBe('in_review');
    expect(listingReviewState('active', 'rejected')).toBe('rejected');
    expect(listingReviewState('active', 'suspended')).toBe('suspended');
  });

  it('a taken-down listing reads taken_down, whatever its seller review', () => {
    for (const vendor of ['applied', 'approved', 'rejected', 'suspended'] as const) {
      expect(listingReviewState('taken_down', vendor)).toBe('taken_down');
    }
  });
});
