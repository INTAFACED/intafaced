import { randomBytes } from 'node:crypto';
import { toUnits, type Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Service, USD } from './support/world.js';

/** A card that its owner shared takes its limit out of their wallet without anybody here. So that much is kept free for it, and the day never goes over. */
let s: Service;
beforeAll(async () => {
  s = await Service.start({ env: { MONEY_DAY_MOST: '1000' } });
});
afterAll(() => s?.stop());

let made = 0;
const number = () => `0x${randomBytes(32).toString('hex')}`;
const inDays = (days: number): string => new Date((Math.floor(Number(s.network.newest.ms) / 1000) + days * 86_400) * 1000).toISOString();
const payment = (amount: string, more: Partial<Terms> = {}): Terms => ({
  key: `spend:${++made}`,
  amount,
  to: s.cards.shops,
  toUser: null,
  nonce: number(),
  validFrom: null,
  diesAt: inDays(1 / 24),
  what: { kind: 'purchase', title: 'Dinner', payee: 'Warung' },
  refunds: null,
  ...more,
});
const wallet = () => {
  const one = s.wallet();
  s.give(one, '100000');
  return one;
};
/** Somebody with a limit of $200 who shared a card with $100 a day. */
const owner = async () => {
  const [me, mine, slot] = [s.someone(), wallet(), number()];
  const asks = s.payer(me);
  await asks.day('200');
  const coin = { chainId: 84_532, token: USD };
  const share = { from: 'signature' as const, coin, wallet: mine, nonce: slot, to: s.cards.address, amount: '100' };
  expect((await s.leaves().ask({ userId: me, send: { ...share, validFrom: null, diesAt: inDays(1 / 24) } })).no).toBeNull();
  s.cards.make(mine, slot, toUnits('100'));
  return {
    me,
    mine,
    take: (...takes: Terms[]) => s.door('people-pay').take({ userId: me, wallet: mine, takes }),
    takeFrom: (other: string, ...takes: Terms[]) => s.door('people-pay').take({ userId: me, wallet: other, takes }),
    /** Whoever holds the card hands it to the network. */
    card: (terms: Terms) => s.cards.pays(mine, slot, terms, toUnits(terms.amount)),
    used: async () => (await asks.open()).ward.used,
    /** What has left the wallet. */
    left: () => toUnits('100000') - s.usdc.units(mine as `0x${string}`),
  };
};
const final = async () => {
  await s.pass(200);
  await s.look();
};
const no = { ok: false, code: 'money.over_day' };

// Holds: the day and all that the shared card can still take stay within the limit together, whoever else pays.
it('only what the shared card itself pays uses up what is kept free for it', async () => {
  for (const which of ['somebody else', 'another wallet of theirs'] as const) {
    const it_ = await owner();
    const other = wallet();
    expect(await it_.used()).toBe('100');
    const first = (amount: string) =>
      which === 'somebody else' ? it_.take(payment(amount, { by: other })) : it_.takeFrom(other, payment(amount, { by: s.cards.address }));
    expect(await first('100.01'), which).toEqual(no);
    expect((await first('100')).ok, which).toBe(true);
    expect(await it_.used(), which).toBe('200');
    expect(await it_.take(payment('0.01')), which).toEqual(no);
    await s.again();
    expect(await it_.take(payment('100')), which).toEqual(no);
    // The card still has all of its own, and with it the day is full and not over.
    it_.card(payment('100'));
    await final();
    expect(it_.left(), which).toBe(toUnits('100'));
    expect(await it_.used(), which).toBe('200');
    expect(await it_.take(payment('0.01')), which).toEqual(no);
  }
});

// Holds: one payment with the card is one amount of the day.
it('a payment with the shared card counts once, while it is promised, once it went, and after a restart', async () => {
  const it_ = await owner();
  const [dinner, rest] = [payment('60', { by: s.cards.address }), payment('40', { by: s.cards.address })];
  for (const one of [dinner, rest]) {
    expect((await it_.take(one)).ok).toBe(true);
    expect(await it_.used()).toBe('100');
  }
  await s.again();
  expect(await it_.used()).toBe('100');
  it_.card(dinner);
  await s.network.blocks(1);
  await s.look();
  expect(await it_.used()).toBe('100');
  it_.card(rest);
  await final();
  expect(it_.left()).toBe(toUnits('100'));
  expect(await it_.used()).toBe('100');
  expect((await it_.take(payment('100'))).ok).toBe(true);
  expect(await it_.take(payment('0.01'))).toEqual(no);
});

// Holds: a payment that the day doesn’t count changes nothing about the card’s part.
it('a payment with the shared card that doesn’t count today leaves all of the card’s part kept free', async () => {
  const [later, over] = [await owner(), await owner()];
  const month = payment('100', { by: s.cards.address, validFrom: inDays(30), diesAt: inDays(31) });
  expect((await later.take(month)).ok).toBe(true);
  expect(await later.used()).toBe('100');
  expect(await later.take(payment('100.01'))).toEqual(no);

  const old = payment('100', { by: s.cards.address, diesAt: inDays(1 / 1_440) });
  expect((await over.take(old)).ok).toBe(true);
  await final();
  expect(await over.used()).toBe('100');
  // Asked about once more beside one that still stands, it frees nothing either.
  const stands = payment('1');
  expect((await over.take(stands)).ok).toBe(true);
  expect(await over.take(old, stands, payment('99.01'))).toEqual(no);
  expect((await over.take(old, stands, payment('99'))).ok).toBe(true);
  expect(await over.used()).toBe('200');
});

// Holds: the same for many at the same moment.
it('of many that ask at the same moment only so many get a yes that the card can still pay all of its own', async () => {
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      const it_ = await owner();
      const other = wallet();
      // Two of the card's own fifties are its hundred. Of all the others there is room for a hundred beside it.
      const by = [s.cards.address, s.cards.address, other, other, other, undefined, undefined, undefined];
      const said = await Promise.all(by.map(async (one) => (await it_.take(payment('50', one === undefined ? {} : { by: one }))).ok));
      expect(said.slice(0, 2)).toEqual([true, true]);
      expect(said.slice(2).filter(Boolean)).toHaveLength(2);
      expect(await it_.used()).toBe('200');
    }),
  );
});
