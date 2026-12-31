import { expect, it } from 'vitest';
import { brings } from './prices.js';

const E18 = 10n ** 18n;
const book = {
  bids: [
    [2_000n * E18, E18 / 2n],
    [1_990n * E18, E18],
  ],
  asks: [
    [2_010n * E18, E18 / 2n],
    [2_020n * E18, E18],
  ],
} as const;

// Catches: a practice trade at a better price than the live book gives for its size, or one the book could not carry at all.
it('an amount brings what the levels of the book give, and nobody knows a price for more than it holds', () => {
  expect(brings(book, true, E18 / 4n)).toBe(500_000_000n);
  expect(brings(book, true, E18)).toBe(1_000_000_000n + 995_000_000n);
  expect(brings(book, true, 2n * E18)).toBeNull();
  // 1005 dollars take the first level whole, and 1010 more buy half an ETH at the next.
  expect(brings(book, false, 2_015_000_000n)).toBe(E18);
  expect(brings(book, false, 3_025_000_001n)).toBeNull();
  expect(brings({ bids: [], asks: [] }, true, 1n)).toBeNull();
});
