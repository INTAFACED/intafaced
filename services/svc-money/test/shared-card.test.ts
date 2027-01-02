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
/** Somebody with a limit of $200 who shared a card with $100 a day, or hasn't yet. */
const owner = async ({ shared = true } = {}) => {
  const [me, mine, slot] = [s.someone(), wallet(), number()];
  const asks = s.payer(me);
  await asks.day('200');
  const signs = async (one: Pick<Terms, 'nonce' | 'to' | 'amount'>, more: { yes?: true; diesAt?: string } = {}) => {
    const { nonce, to, amount } = one;
    const coin = { chainId: 84_532, token: USD };
    const send = { from: 'signature' as const, coin, wallet: mine, nonce, to, amount, validFrom: null, diesAt: inDays(1 / 24), ...more };
    return (await s.leaves().ask({ userId: me, send })).no;
  };
  const share = (amount: string, which = slot) => signs({ nonce: which, to: s.cards.address, amount });
  if (shared) {
    expect(await share('100')).toBeNull();
    s.cards.make(mine, slot, toUnits('100'));
  }
  return {
    me,
    mine,
    share,
    /** The owner's yes to one payment with the card. */
    yes: (one: Terms) => signs(one, { yes: true, diesAt: one.diesAt }),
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

// Holds: whatever fits beside the card fits also while the card's own payment is only in the newest blocks, promised or handed in past us.
it('a payment of the card that can still be taken back leaves the rest of the day as it was', async () => {
  for (const promised of [true, false]) {
    const it_ = await owner();
    const dinner = payment('100', { by: s.cards.address });
    if (promised) expect((await it_.take(dinner)).ok).toBe(true);
    it_.card(dinner);
    await s.network.blocks(1);
    await s.look();
    expect(await it_.used()).toBe('100');
    expect(await it_.take(payment('100.01'))).toEqual(no);
    expect((await it_.take(payment('50'))).ok).toBe(true);
    await final();
    expect((await it_.take(payment('50'))).ok).toBe(true);
    expect(await it_.take(payment('0.01'))).toEqual(no);
    expect(await it_.used()).toBe('200');
  }
});

/** Agreed to now, for a day in three days. */
const onALaterDay = (amount: string, more: Partial<Terms> = {}) => payment(amount, { validFrom: inDays(3), diesAt: inDays(3.5), ...more });

// Holds: on each later day the card can take all of its own again, and that much is kept free for it then.
it('what the card has used today is kept free for it again on every later day', async () => {
  const [took, goes] = [await owner(), await owner()];
  took.card(payment('100'));
  await final();
  expect((await goes.take(payment('100', { by: s.cards.address }))).ok).toBe(true);
  for (const it_ of [took, goes]) {
    expect(await it_.used()).toBe('100');
    expect(await it_.take(onALaterDay('100.01'))).toEqual(no);
    await s.again();
    const both = await Promise.all(['100', '100'].map((amount) => it_.take(onALaterDay(amount))));
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    // Nothing of today is gone by that.
    expect((await it_.take(payment('100'))).ok).toBe(true);
    expect(await it_.used()).toBe('200');
  }
});

// Holds: a payment with the card for a later day is a part of the card then, as it is today.
it('a payment with the card for a later day is one amount on that day', async () => {
  const it_ = await owner();
  expect((await it_.take(onALaterDay('100', { by: s.cards.address }))).ok).toBe(true);
  expect(await it_.take(onALaterDay('100.01'))).toEqual(no);
  expect((await it_.take(onALaterDay('100'))).ok).toBe(true);
});

// Holds: a card is good for any day, so it has to fit beside all that is agreed to already.
it('a card is shared only if it fits beside what is agreed to for every later day', async () => {
  const it_ = await owner({ shared: false });
  expect((await it_.take(onALaterDay('150'))).ok).toBe(true);
  expect(await it_.share('50.01')).toBe('over_day');
  // A no keeps nothing free.
  expect(await it_.used()).toBe('0');
  const both = await Promise.all([it_.share('50', number()), it_.share('50', number())]);
  expect(both.sort()).toEqual([null, 'over_day'].sort());
  expect(await it_.used()).toBe('50');
});

// Holds: a card that takes no more than before is shared again, also by somebody who lowered their own limit since.
it('the same card for no more can always be signed again', async () => {
  const it_ = await owner();
  await s.payer(it_.me).day('50');
  expect(await it_.share('100')).toBeNull();
  expect(await it_.share('40')).toBeNull();
  expect(await it_.share('100.01')).toBe('over_day');
  expect(await it_.share('10', number())).toBe('over_day');
});

// Holds: after a yes the payment stands beside the card, and both have to fit.
it('a yes to a payment that is promised already counts with all that the card can take then', async () => {
  const [full, room] = [await owner(), await owner()];
  const [dinner, lunch] = [payment('60', { by: s.cards.address }), payment('60', { by: s.cards.address })];
  expect((await full.take(dinner)).ok).toBe(true);
  expect((await full.take(payment('100'))).ok).toBe(true);
  expect(await full.yes(dinner)).toBe('over_day');
  expect(await full.used()).toBe('200');
  // The no changed nothing: the card still pays it by itself.
  await s.again();
  expect(await full.used()).toBe('200');
  full.card(dinner);
  await final();
  expect(await full.used()).toBe('200');
  // It has paid that one for good, so a yes moves nothing any more.
  expect(await full.yes(dinner)).toBeNull();
  expect(await full.used()).toBe('200');

  expect((await room.take(lunch)).ok).toBe(true);
  expect((await room.take(payment('40'))).ok).toBe(true);
  expect(await room.yes(lunch)).toBeNull();
  expect(await room.used()).toBe('200');
  expect(await room.take(payment('0.01'))).toEqual(no);
});

// Holds: a payment that the card has no room for any more needs room in the day like a new one, before a word of its owner makes it possible again.
it('a yes or a higher limit for a payment that the card has no room for counts as one for more', async () => {
  const it_ = await owner();
  const dinner = payment('60', { by: s.cards.address });
  expect((await it_.take(dinner)).ok).toBe(true);
  expect((await it_.take(payment('100'))).ok).toBe(true);
  // Without us the card pays all of its limit to somebody else, so dinner can't go now.
  it_.card(payment('100', { by: s.cards.address }));
  await final();
  expect(await it_.used()).toBe('260');
  expect(await it_.yes(dinner)).toBe('over_day');
  expect(await it_.share('160')).toBe('over_day');
  // The same limit again is nothing new.
  expect(await it_.share('100')).toBeNull();
});
