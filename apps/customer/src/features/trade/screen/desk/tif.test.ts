import { expect, it } from 'vitest';
import { expiryIsFuture, expiryOf, outcomeOf, tifFields, tifFor } from './tif';

// Catches: an order the person gave an end date going out without it, so it rests for ever; the end date is optional in the type, so nothing else complains.
it('a good till date order carries its end date, and no other order carries one', () => {
  const at = '2027-01-05T10:00:00.000Z';
  expect(tifFields('GTD', at)).toEqual({ timeInForce: 'GTD', postOnly: false, expireAt: at });
  for (const tif of ['GTC', 'IOC', 'FOK', 'PO'] as const) expect(tifFields(tif, at)).toEqual({ timeInForce: tif, postOnly: tif === 'PO' });
});

// Catches: an end date that has passed, or that is no date, taken as good.
it('only an end date still to come is taken', () => {
  const at = Date.parse(expiryOf('2027-01-05T10:00')!);
  expect(expiryIsFuture('2027-01-05T10:00', at - 1)).toBe(true);
  expect(expiryIsFuture('2027-01-05T10:00', at)).toBe(false);
  for (const no of ['', 'tomorrow', '2027-13-45T10:00']) expect(expiryIsFuture(no, 0), no).toBe(false);
});

// Catches: a choice made for a limit order staying on when the person turns it into a market order.
it('a market order keeps no choice that only a limit order has', () => {
  for (const tif of ['GTD', 'PO'] as const) {
    expect(tifFor('limit', tif)).toBe(tif);
    expect(tifFor('market', tif)).toBe('GTC');
  }
});

// Catches: an order that traded only a part of its amount called done.
it('an order that ended part filled says so', () => {
  expect(outcomeOf({ status: 'canceled', filled: '0.4', remaining: '0.6' }, 'IOC')).toEqual({ kind: 'partCancelled' });
  expect(outcomeOf({ status: 'closed', filled: '1', remaining: '0' }, 'IOC')).toEqual({ kind: 'filled' });
});
