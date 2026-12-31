import { expect, it } from 'vitest';
import { ZERO, add, dec, str } from '../../data/decimal';
import { haveOf, type Seen } from '../live/money/have';
import type { Where } from '../plug/money';
import { PARTS_HOLD } from './parts-hold';

const at = 1;
const TRADING = { coins: [], leaves: '0', stays: false, apart: [], positions: [], orders: [] };
const nothing: Seen = {
  address: '0xann',
  exchange: 'Test',
  trading: { value: TRADING, at },
  wallet: [],
  spending: null,
  between: { value: [], at },
  price: () => '1',
  change: () => null,
  name: () => null,
};
const dollars = (amount: string) => [{ asset: 'USDC', amount, sure: true }];
/** One dollar and a little more in each place, so that no two of them add up to a third. */
const WITH: Record<Where, Partial<Seen>> = {
  trading: { trading: { value: { ...TRADING, coins: dollars('1.01'), leaves: '1.01' }, at } },
  wallet: { wallet: [{ chainId: 1, name: 'Test', coins: { value: dollars('1.02'), at }, unread: [], gas: null }] },
  spending: { spending: { value: { label: 'Bank', coins: dollars('1.04'), leaves: null }, at } },
  savings: { savings: { value: { worth: '1.64' }, at } },
  protected: { protected: { value: { at: ['0x5afe'], coins: dollars('1.08'), unread: [], unproven: [] }, at } },
  ideas: { ideas: { value: { worth: '1.16' }, at } },
  orders: { orders: { value: { on: 'Test', address: '0xann', coins: dollars('1.32'), unread: [] }, at } },
};
const AWAY: Record<Where, Partial<Seen>> = {
  trading: { trading: { missing: 'unread', why: '' } },
  wallet: { wallet: [{ chainId: 1, name: 'Test', coins: { missing: 'unread', why: '' }, unread: [], gas: null }] },
  spending: { spending: { missing: 'unread', why: '' } },
  savings: { savings: { missing: 'unread', why: '' } },
  protected: { protected: { missing: 'unread', why: '' } },
  ideas: { ideas: { missing: 'unread', why: '' } },
  orders: { orders: { missing: 'unread', why: '' } },
};
const PLACES = Object.keys(WITH) as Where[];

// Catches: a part of the app with money of theirs in it, and a total that doesn't know: $500 of an idea and a whole wallet were in none (main, 30 Dec 2026).
it('has a part for every place, and every place a part names', () => {
  const named = new Set(Object.values(PARTS_HOLD).flatMap((one) => (one && 'lies' in one ? one.lies : [])));
  expect([...named].sort()).toEqual([...PLACES].sort());
});
it.each(PLACES)('counts what lies in %s, by a name of its own, and names it when nobody can read it', (where) => {
  const have = haveOf({ ...nothing, ...WITH[where] }, at);
  const place = have.places.find((one) => one.where === where)!;
  expect(have.everything).toBe(place.value);
  expect(place.value).not.toBe('0');
  expect(have.holdings.map((one) => one.where)).toEqual([where]);
  expect(place.name).not.toBe('');
  expect(haveOf({ ...nothing, ...AWAY[where] }, at).gaps).toContainEqual(expect.objectContaining({ where, amount: null }));
});
it('adds all of them up to the cent', () => {
  const all = haveOf(
    PLACES.reduce((seen, where) => ({ ...seen, ...WITH[where] }), nothing),
    at,
  );
  expect(all.everything).toBe('8.27');
  expect(str(all.places.reduce((sum, one) => add(sum, dec(one.value)!), ZERO))).toBe('8.27');
  expect(new Set(all.places.map((one) => one.name)).size).toBe(PLACES.length);
});
