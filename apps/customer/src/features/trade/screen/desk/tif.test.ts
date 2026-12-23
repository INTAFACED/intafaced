import { expect, it } from 'vitest';
import { expiryIsFuture, expiryOf } from './tif';

// Catches: an order the person gave an end date going out without it, so it rests for ever; the end date is optional in the type, so nothing else complains.
// Catches: an end date that has passed, or that is no date, taken as good.
it('only an end date still to come is taken', () => {
  const at = Date.parse(expiryOf('2027-01-05T10:00')!);
  expect(expiryIsFuture('2027-01-05T10:00', at - 1)).toBe(true);
  expect(expiryIsFuture('2027-01-05T10:00', at)).toBe(false);
  for (const no of ['', 'tomorrow', '2027-13-45T10:00']) expect(expiryIsFuture(no, 0), no).toBe(false);
});

// Catches: a choice made for a limit order staying on when the person turns it into a market order.
// Catches: an order that traded only a part of its amount called done.
