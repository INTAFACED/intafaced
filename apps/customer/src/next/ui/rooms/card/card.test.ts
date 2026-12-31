import { describe, expect, it } from 'vitest';
import type { CardNotice, PocketCard } from '../../../plug/rooms/card.ts';
import { why } from '../../../live/rooms/card/notices.ts';
import {
  backOf,
  boughtOf,
  counts,
  daysOf,
  knownSince,
  lostOf,
  moneyOf,
  placesOf,
  purchaseLine,
  saidOf,
  spentIn,
  stateWords,
  sumOf,
} from './state.ts';
import { canUse, fromMinor, toMinor } from '../family.tsx';

const NOW = new Date(2026, 11, 31, 12).getTime(),
  H = 3_600_000;
let n = 0;
const note = (o: Partial<CardNotice>): CardNotice => ({
  id: `n${++n}`,
  purchase: 'p1',
  kind: 'ask',
  at: String(NOW),
  merchant: 'Warung Sari',
  reason: null,
  minor: '1980',
  held: '0',
  charged: '0',
  returned: '0',
  review: '0',
  disputed: '0',
  deadline: '0',
  received: true,
  approved: true,
  state: 'collected',
  repair: 'none',
  description: 'Paid',
  ...o,
});
const card: PocketCard = {
  id: 'c1',
  panTail: '4821',
  status: 'active',
  perAuthorizationLimit: '100',
  assetId: 'USDC',
  designId: 'dragon',
  replacesCardId: null,
  replacedByCardId: null,
};
const report = { available: '100', spending: '1486.409', held: '0', limit: '100', why: '', notices: [] };

describe('what a card bought', () => {
  it('is one line for each purchase, told by its newest notice, where it was bought', () => {
    const all = boughtOf([
      note({ purchase: 'p1', state: 'returned', charged: '1980', returned: '1980', at: String(NOW) }),
      note({ purchase: 'p2', state: 'collected', charged: '450', minor: '450', at: String(NOW - H) }),
      note({ purchase: 'p1', state: 'collected', charged: '1980', at: String(NOW - 2 * H) }),
      note({ purchase: 'p1', state: 'approved', held: '1980', at: String(NOW - 3 * H) }),
    ]);
    expect(all.map((x) => [x.id, x.state, x.amount, x.at])).toEqual([
      ['p2', 'collected', '4.50', NOW - H],
      ['p1', 'returned', '19.80', NOW - 3 * H],
    ]);
  });
  it('shows the original price for a fully returned purchase and a plus for a separate credit', () => {
    const [both, credit] = boughtOf([
      note({ kind: 'refund', state: 'returned', minor: '265', charged: '1265', returned: '1265' }),
      note({ kind: 'cleared', state: 'collected', minor: '1265', charged: '1265' }),
      note({ purchase: 'other', kind: 'refund', state: 'returned', minor: '500', returned: '500' }),
    ]);
    expect(purchaseLine(both!)).toEqual({ words: 'Paid, then returned', amount: '$12.65', quiet: true });
    expect(purchaseLine(credit!)).toEqual({ words: 'Money back', amount: '+$5.00', quiet: false });
  });
  it('keeps the remaining hold separate from money collected, and an unfunded decision out of the total', () => {
    const all = boughtOf([
      note({ purchase: 'one', kind: 'released', state: 'released', held: '900', minor: '100' }),
      note({ purchase: 'two', kind: 'advice', state: 'review', minor: '780', review: '780' }),
    ]);
    expect(all[0]).toMatchObject({ state: 'approved', amount: '9.00' });
    expect(all[0]?.says).toContain('$9.00 is still set aside');
    expect(counts(all[1]!)).toBe(false);
    expect(sumOf(all)).toBe('9.00');
    expect(placesOf(all)).toHaveLength(1);
  });
  it('keeps the order of the notices where two carry the same millisecond', () => {
    const [one] = boughtOf([note({ state: 'collected', charged: '1980' }), note({ state: 'approved', held: '1980' })]);
    expect(one!.state).toBe('collected');
  });
  it('counts what is with a shop or on its way there, to the cent, and nothing that was refused or came back', () => {
    const all = boughtOf([
      note({ purchase: 'a', state: 'collected', charged: '1980', returned: '500' }),
      note({ purchase: 'b', state: 'approved', held: '10' }),
      note({ purchase: 'c', state: 'refused', minor: '18400' }),
      note({ purchase: 'd', state: 'released' }),
      note({ purchase: 'e', state: 'returned', charged: '4400', returned: '4400' }),
    ]);
    expect(sumOf(all)).toBe('14.90');
    expect(placesOf(all)).toEqual([{ shop: 'Warung Sari', amount: '14.90', times: 2 }]);
  });
  it('stays a purchase where only a part came back, or the shop asked for less', () => {
    const [part, less, all] = boughtOf([
      note({ purchase: 'a', state: 'returned', charged: '1980', returned: '500', minor: '500' }),
      note({ purchase: 'b', state: 'returned', charged: '300', minor: '0', description: 'The shop reduced its charge.' }),
      note({ purchase: 'c', state: 'returned', charged: '4400', returned: '4400', minor: '4400' }),
    ]);
    expect([part!, less!, all!].map((x) => [moneyOf(x), stateWords(x), counts(x)])).toEqual([
      ['$14.80', '$5.00 came back', true],
      ['$3.00', '', true],
      ['+$44.00', 'Money back', false],
    ]);
    const [held] = boughtOf([note({ state: 'released', charged: '1500', minor: '480' })]);
    expect([moneyOf(held!), counts(held!), held!.says]).toEqual([
      '$15.00',
      true,
      'The shop took less than was set aside. The rest is free again.',
    ]);
    expect(less!.says).toBe('The shop reduced its charge.');
    expect(backOf([part!, less!, all!])).toBe('49.00');
    expect(sumOf([part!, less!, all!])).toBe('17.80');
  });
  it('says nothing about days that may be missing purchases', () => {
    const many = Array.from({ length: 50 }, (_, i) => note({ purchase: `q${i}`, charged: '100', minor: '100', at: String(NOW - i * H) })),
      all = boughtOf(many),
      since = knownSince(many);
    expect(knownSince(many.slice(0, 49))).toBeNull();
    expect(since).toBe(NOW - 49 * H);
    // Fifty hours back begins in the middle of the day before yesterday, so only yesterday and today are whole.
    expect(spentIn(all, 1, since, NOW)).toBe('13.00');
    expect(spentIn(all, 2, since, NOW)).toBe('37.00');
    expect(spentIn(all, 7, since, NOW)).toBeNull();
    expect(daysOf(all, 14, since, NOW)).toHaveLength(2);
  });
});
describe('a closed card', () => {
  it('is replaced by itself where no other is open, and never where a new one for something else is chosen', () => {
    const closed: PocketCard = { ...card, status: 'closed' },
      now = { all: [closed], open: [] };
    expect(lostOf('c1', now)).toBe(closed);
    expect(lostOf('again/c1', { all: [closed, card], open: [card] })).toBe(closed);
    expect(lostOf('new/trip', now)).toBeNull();
    expect(lostOf('', { all: [closed, card], open: [card] })).toBeNull();
  });
});
describe('what a card can spend', () => {
  it('is never a cent more than there is', () => {
    expect(saidOf(card, { ...report, available: '1486.409', why: why('spending') }, false)).toEqual({
      figure: '$1,486.40',
      under: 'All of it can go in one purchase.',
    });
  });
  // Catches: "This card can spend $500.00" on a day that has $20 left, and nothing about the rent that waits for the same money (red team, 31 Dec 2026).
  it('is what can really go now, with its reason and the bills that wait', () => {
    const at = (available: string | null, reason: string, waiting = '0') =>
      saidOf(card, { ...report, available, spending: '500', why: why(reason, waiting) }, false);
    const bills = '$300.00 for bills isn’t set aside yet, so a purchase can still use it.';
    expect(at('20', 'leaving', '300')).toEqual({
      figure: '$20.00',
      under: `Cards, bank payments and sends share one limit for 24 hours. This is what’s left of it. ${bills} Spending has $500.00.`,
    });
    expect(at('20', 'day')).toEqual({ figure: '$20.00', under: 'That’s what is left of this card’s daily limit. Spending has $500.00.' });
    expect(at('100', 'limit')).toEqual({ figure: '$100.00', under: 'That’s your limit for one purchase. Spending has $500.00.' });
    expect(at('500', 'spending', '300')).toEqual({ figure: '$500.00', under: `All of it can go in one purchase. ${bills}` });
    expect(at(null, '')).toEqual({ figure: '–', under: 'How much can go now can’t be read right now. Spending has $500.00.' });
  });
  it('is unknown where nobody could read it, and never zero', () => {
    expect(saidOf(card, undefined, true).figure).toBe('–');
    expect(saidOf(card, { ...report, spending: null }, false).figure).toBe('–');
  });
  it('is nothing while nothing can go, however much is there, and says why', () => {
    expect(saidOf(card, { ...report, available: '0', why: 'Payments are paused right now.' }, false)).toEqual({
      figure: '$0.00',
      under: 'Payments are paused right now. Spending has $1,486.40.',
    });
    expect(saidOf(card, { ...report, available: '0', spending: '0' }, false).under).toBe('Spending is empty, so this card can’t pay yet.');
  });
  it('is nothing while it is frozen, and says where the money is', () => {
    expect(saidOf({ ...card, status: 'frozen' }, report, false)).toEqual({
      figure: '$0.00',
      under: 'Frozen: no new purchases. $1,486.40 waits in Spending.',
    });
  });
  it('turns cents into dollars and back without a rounding', () => {
    for (const minor of ['0', '7', '50', '1980', '999999999999']) expect(toMinor(fromMinor(minor))).toBe(minor);
    expect(() => toMinor('1.005')).toThrow();
    expect(canUse('0.999')).toBe('$0.99');
  });
});
