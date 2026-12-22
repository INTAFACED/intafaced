import { describe, expect, it } from 'vitest';
import { guardSchema } from './guard.js';
import { makeRef, type AccountRef } from './ref.js';

const account = 'acc-0f3a9c5d7e1b2a4c6d8e0f1a2b3c4d5e' as AccountRef;
const other = 'acc-ffffffffffffffffffffffffffffffff' as AccountRef;
const positionOf = (of: AccountRef) =>
  makeRef({ kind: 'position', account: of, venue: 'sim-a', symbol: 'BTC-PERP', side: 'long', opened: '2026-12-19T14:00:00.000Z' });
const guard = {
  account,
  target: { ref: positionOf(account), version: 'long:1' },
  side: 'sell',
  size: '1',
  reduceOnly: true,
  worstPrice: '59000',
  maxFee: '30',
  quotedAt: '2026-12-19T14:38:12.000Z',
  maxAgeMs: 30_000,
  deadline: '2026-12-19T14:39:12.000Z',
};

describe('what the person confirmed', () => {
  // Catches: a review of one account sent against another account's position; both halves are valid on their own.
  it('names one account, the one its target belongs to', () => {
    expect(guardSchema.safeParse(guard).success).toBe(true);
    expect(guardSchema.safeParse({ ...guard, target: { ...guard.target, ref: positionOf(other) } }).success).toBe(false);
  });

  // Catches: a guard that leaves out or blanks one figure the person saw, which the server would then have nothing to hold the order to.
  it('is refused when any figure in it is missing, zero or a JavaScript number', () => {
    for (const field of Object.keys(guard)) expect(guardSchema.safeParse({ ...guard, [field]: undefined }).success, field).toBe(false);
    for (const bad of [{ size: '0' }, { size: 1 }, { worstPrice: '0' }, { maxFee: -1 }, { maxFee: '-1' }, { maxAgeMs: 3_600_000 }])
      expect(guardSchema.safeParse({ ...guard, ...bad }).success, JSON.stringify(bad)).toBe(false);
    expect(guardSchema.safeParse({ ...guard, deadline: guard.quotedAt }).success).toBe(false);
  });
});
