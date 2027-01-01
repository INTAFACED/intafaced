import { expect, it } from 'vitest';
import { startsAt, stopFor, tradesNow } from './their-stop.ts';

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

// Catches: a stop loss that is worked out from a limit above the price, lies above the price itself and stops the order (27 Dec 2026).
it('an order starts at its own price while it waits, and at the price now once it would trade at once', () => {
  const q = { mark: '0.18519', bid: '0.18518', ask: '0.1852' };
  expect(startsAt('long', '0.18', q)).toBe('0.18');
  expect(startsAt('long', '0.18518', q)).toBe('0.18518');
  expect(startsAt('long', '0.19', q)).toBe('0.18519');
  expect(startsAt('short', '0.19', q)).toBe('0.19');
  expect(startsAt('short', '0.18', q)).toBe('0.18519');
  // a book that isn't read yet, and one that lies off the mark: the stop has to come after both
  expect(startsAt('long', '0.19', { mark: '0.18519', bid: null, ask: null })).toBe('0.18519');
  expect(startsAt('long', '0.183', { mark: '0.18519', bid: '0.182', ask: '0.183' })).toBe('0.183');
  expect(startsAt('long', '0.19', undefined)).toBe('0.19');
});

test('a limit says that it waits only where the market has still to come to it', () => {
  const q = { mark: '100', bid: '99', ask: '101' };
  expect(tradesNow('short', '99', q), 'a long closed just at the bid').toBe(true);
  expect(tradesNow('short', '98.5', q)).toBe(true);
  expect(tradesNow('short', '99.5', q)).toBe(false);
  expect(tradesNow('long', '101', q)).toBe(true);
  expect(tradesNow('long', '100.5', q)).toBe(false);
  expect(tradesNow('long', '100.5', undefined), 'without a price nobody says that it waits').toBeNull();
});
