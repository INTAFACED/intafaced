import { describe, expect, it } from 'vitest';
import type { CardNotice, PocketCard } from '../../plug/rooms/card.ts';
import type { TillBill } from '../../plug/rooms/pay.ts';
import { identify } from '../../live/rooms/pay/identify.ts';
import { boughtOf, daysOf, knownSince, placesOf, saidOf, spentIn, sumOf } from './card/state.ts';
import { canUse, fromMinor, toMinor } from './family.tsx';
import { cantPay, meantBy, opensAs } from './pay/state.ts';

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
describe('what a card can spend', () => {
  it('is never a cent more than there is', () => {
    expect(saidOf(card, report, false)).toEqual({ figure: '$1,486.40', under: 'Up to $100 in one purchase.' });
  });
  it('is unknown where nobody could read it, and never zero', () => {
    expect(saidOf(card, undefined, true).figure).toBe('–');
    expect(saidOf(card, { ...report, spending: null }, false).figure).toBe('–');
  });
  it('is nothing while it is frozen, and says where the money is', () => {
    expect(saidOf({ ...card, status: 'frozen' }, report, false)).toEqual({
      figure: '$0.00',
      under: 'Frozen, so nothing goes. $1,486.40 waits in Spending.',
    });
  });
  it('turns cents into dollars and back without a rounding', () => {
    for (const minor of ['0', '7', '50', '1980', '999999999999']) expect(toMinor(fromMinor(minor))).toBe(minor);
    expect(() => toMinor('1.005')).toThrow();
    expect(canUse('0.999')).toBe('$0.99');
  });
});
describe('the line of the Pay room', () => {
  const engine = { identify: (text: string) => identify(text, 'https://app.example') },
    meant = (text: string) => meantBy(text, engine);
  it.each([
    ['maya 40 dinner', { way: 'pay', names: ['maya'], amount: '40', note: 'dinner' }, 'Pay @maya $40'],
    ['@maya $40.50', { way: 'pay', names: ['maya'], amount: '40.5' }, 'Pay @maya $40.50'],
    ['40 to maya for the taxi', { way: 'pay', names: ['maya'], amount: '40', note: 'the taxi' }, 'Pay @maya $40'],
    ['ask tomas for 24', { way: 'ask', names: ['tomas'], amount: '24' }, 'Ask @tomas for $24'],
    ['split 120 with ana and leo', { way: 'split', names: ['ana', 'leo'], amount: '120' }, 'Split $120 with @ana and @leo'],
  ])('reads "%s"', (text, asked, says) => {
    const is = meant(text);
    expect(is).toMatchObject({ is: 'people', asked });
    expect(is.is === 'people' && opensAs(is)).toBe(says);
  });
  it('tells a name, an address and a bill apart', () => {
    const id = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
      address = `0x${'ab'.repeat(20)}`;
    expect(meant('maya')).toEqual({ is: 'name', name: 'maya' });
    expect(meant(address)).toEqual({ is: 'address', to: address });
    expect(meant(`https://app.example/my/pay/bill/${id}`)).toEqual({ is: 'bill', id });
  });
  it('opens nothing for the bill of another site, and takes no amount it can’t read whole', () => {
    expect(meant('https://elsewhere.example/my/pay/bill/6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11').is).toBe('unknown');
    expect(meant('maya 40.505')).not.toHaveProperty('asked');
  });
  it.each(['maya 40 euros', 'maya 40 btc', '0.5 maya eth', 'maya 40 idr', 'maya 40k', 'maya 40%', 'maya 40 sats'])(
    'never reads "%s" as dollars',
    (text) => {
      expect(meant(text)).not.toHaveProperty('asked');
    },
  );
  it('still takes a note that begins like nothing else', () => {
    expect(meant('maya 40 kopi')).toMatchObject({ asked: { amount: '40', note: 'kopi' } });
  });
});
describe('a card and a bill', () => {
  const bill: TillBill = {
    id: 'b',
    shop: 'Warung Sari',
    category: '5812',
    minor: '10000',
    state: 'open',
    mine: false,
    seller: false,
    cardId: null,
  };
  it('says why a card can’t pay it before anybody presses', () => {
    expect(cantPay(card, bill)).toBeNull();
    expect(cantPay(card, { ...bill, minor: '10001' })).toBe('Pays at most $100 at once');
    expect(cantPay({ ...card, status: 'frozen' }, bill)).toBe('Frozen');
    expect(cantPay({ ...card, onlyMerchant: 'Kopi' }, bill)).toBe('Only for Kopi');
    expect(cantPay({ ...card, onlyCategory: '5411' }, bill)).toBe('Only for another kind of shop');
  });
});
