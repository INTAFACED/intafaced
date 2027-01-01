import { expect, test } from 'vitest';
import type { Holding } from '../../plug.ts';
import type { Place } from '../../plug/money.ts';
import { add } from '../../base/dec.ts';
import { written } from '../../live/money/cents.ts';
import { freePart, heldAt, heldShort, leavesOf } from './leaves.ts';

// Catches: "$11,106.03 can leave now" over a trading account that couldn't be read, and "Can leave now $0.00" where nobody had said it (the beta, 25 Dec 2026).
test('promises only what was just read: an old figure has its time, and what nobody said is no zero', () => {
  const at = new Date().setHours(0, 0, 0, 0);
  const place = (more: Partial<Place> = {}) =>
    ({ where: 'trading', read: 'known', at: Date.now(), stuck: [], mayLeave: '11106.03', ...more }) as Place;
  const silent = { id: 'trading', where: 'trading', amount: null } as const;
  expect(leavesOf(place(), [])).toEqual({ label: 'Can leave now', amount: '11106.03', now: true });
  // a little late, and it answers
  expect(leavesOf(place({ read: 'old' }), []).now).toBe(true);
  expect(leavesOf(place({ read: 'old' }), [silent])).toMatchObject({ amount: '11106.03', now: false });
  expect(leavesOf(place({ read: 'old', at }), [silent]).label).toMatch(/^Could leave (at|on) /);
  expect(leavesOf(place({ read: 'old', at }), [{ ...silent, id: 'wallet-Base', where: 'wallet' }]).amount).toBe('11106.03');
  expect(leavesOf(place({ read: 'unknown', mayLeave: '0' }), [silent])).toMatchObject({ amount: null, now: false });
  const check: Place['stuck'][number] = { why: 'check', words: 'We couldn’t read what may leave', amount: '50', until: null };
  expect(leavesOf(place({ mayLeave: '0', stuck: [check] }), [])).toMatchObject({ amount: null, now: false });
});

// Catches: $480.28 in the strip above and $480.29 in the panel below it, while the total counts the cent that lies in neither part.
test('the parts of all the money come to the total, and what may leave is still never a cent more than there is', () => {
  const place = (where: 'trading' | 'wallet', value: string): Place =>
      ({ where, name: where, keptBy: '', address: null, read: 'known', at: 0, value, mayLeave: value, stuck: [] }) as Place,
    { places } = written({ holdings: [], places: [place('trading', '9500'), place('wallet', '480.287')] }),
    [trading, wallet] = places as [Place, Place];
  expect([trading.value, wallet.value]).toEqual(['9500', '480.29']);
  expect(add(freePart(trading), freePart(wallet))).toBe('9980.29');
  expect(freePart(wallet)).toBe('480.29');
  expect(wallet.mayLeave).toBe('480.28');
  // Where something is missing nothing is evened out, and a real difference is no rounding.
  expect(freePart({ ...wallet, read: 'unknown' })).toBe('480.28');
  expect(freePart({ ...wallet, value: '500' })).toBe('480.28');
  expect(freePart({ ...wallet, value: '0.01', mayLeave: '0' })).toBe('0');
  // Three places share out the cents of the total. None takes one that would put it a whole cent beside what it is: $20.208 never reads $20.22.
  const three = written({
    holdings: [{ asset: 'ETH', where: 'wallet', value: '20.208', price: '1577' } as Holding],
    places: [place('trading', '100.004'), { ...place('wallet', '7.004'), where: 'spending' }, place('wallet', '20.208')],
  }).places;
  expect(three.map((p) => p.value)).toEqual(['100', '7.01', '20.21']);
  expect(three.map(freePart)).toEqual(three.map((p) => p.value));
  expect(freePart({ ...wallet, value: '480.32' })).toBe('480.28');
});

// Catches: "Kept by INTAFACED" over money that only its owner can take out (Phantom, 1 Jan 2027), and a promise where nobody said so.
test('says where trading money lies and who can take it out, and no more than is known', () => {
  const trading = (keptBy: string, yours?: true) => ({ where: 'trading' as const, keptBy, ...(yours && { yours }) });
  expect(heldAt(trading('Hyperliquid', true))).toBe('In your account at Hyperliquid. Only you can take it out');
  expect(heldShort(trading('Hyperliquid', true))).toBe('Hyperliquid');
  for (const says of [heldAt, heldShort]) {
    expect(says(trading('', true))).toBe('Only you can take it out');
    expect(says(trading(''))).toBe('');
    expect(says({ where: 'wallet', keptBy: 'Only you' })).toBe('Only you');
  }
});
