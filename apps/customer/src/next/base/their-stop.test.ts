import { expect, it } from 'vitest';
import { stopFor } from './their-stop.ts';

// Catches: an order that can't be reviewed, because it was offered the open trade's stop and waits at a price past it (27 Dec 2026).
it('an order gets the stop of the open trade only where that stop comes after its own price', () => {
  expect(stopFor('2930.1', 'long', '3000')).toBe('2930.1');
  expect(stopFor('2930.1', 'long', '2850')).toBeNull();
  expect(stopFor('2930.1', 'long', '2930.10')).toBeNull();
  expect(stopFor('3200', 'short', '3100')).toBe('3200');
  expect(stopFor('3200', 'short', '3300')).toBeNull();
  // one that trades at once goes on with what stands
  expect(stopFor('2930.1', 'long', null)).toBe('2930.1');
  expect(stopFor(undefined, 'long', '2850')).toBeNull();
});
