import { expect, it } from 'vitest';
import { due } from './feeds.js';

// Catches: a feed that follows every tick, or one that sleeps through a fall. Both would make a stop on practice go off at another moment than a real one.
it('a feed writes a price down after half a percent or after its time, and not before', () => {
  const last = { price: 200_000_000_000n, at: 1_000 };
  expect(due(200_999_999_999n, last, 1_010, 3_600)).toBe(false);
  expect(due(201_000_000_000n, last, 1_010, 3_600)).toBe(true);
  expect(due(199_000_000_000n, last, 1_010, 3_600)).toBe(true);
  expect(due(199_000_000_001n, last, 1_010, 3_600)).toBe(false);
  expect(due(200_000_000_000n, last, 4_599, 3_600)).toBe(false);
  expect(due(200_000_000_000n, last, 4_600, 3_600)).toBe(true);
  expect(due(1n, null, 0, 3_600)).toBe(true);
});
