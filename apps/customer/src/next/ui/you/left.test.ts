import { overviews } from '@intafaced/savings-contract/examples';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { billTime } from '../../base/bill-goes.ts';
import type { Position } from '../../plug.ts';
import type { AloneNow } from '../../plug/alone.ts';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import type { Move } from '../../plug/money.ts';
import type { PayItem } from '../../plug/pay.ts';
import type { DueBill } from '../../plug/payday.ts';
import type { Wallets } from '../../plug/person.ts';
import type { Account, Allowance } from '../../plug/protected.ts';
import type { BankHome, BankOrder } from '../../plug/rooms/bank.ts';
import type { UnderWay } from '../../plug/rooms/pay.ts';
import type { SavingsNow } from '../../plug/rooms/savings.ts';
import { leftOf, loanOf, listed, type Left, type LeftFrom } from './left.ts';

// The rent below falls due on 2 January 2027, and this is the day before it. Once it is due the app rightly says other words.
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 1, 12) }));
afterAll(() => void vi.useRealTimers());
// Catches: somebody who freezes and isn't told that the exchange still takes orders from a key their wallet allowed.
it('names what can still trade at the exchange, until when, and never the permission for the stops', () => {
  const until = (hour: number) => Date.UTC(2027, 0, 1, hour),
    of = (frozen: boolean, ...traders: { id: string; ends: number | null }[]) => leftOf({ traders: known(traders) }, frozen),
    app = { id: 'app', ends: until(18) };
  expect(of(false, app, { id: 'stops', ends: null }).runs).toMatchObject([
    { name: 'A trading permission at the exchange', at: { room: 'account', part: 'keys' } },
  ]);
  expect(of(true, app, { id: 's2.1', ends: until(20) }).decide).toMatchObject([
    {
      name: '2 trading permissions at the exchange',
      more: expect.stringMatching(/until Fri 1 Jan, \d\d:00, but not withdraw. Only your wallet/),
    },
  ]);
  expect(of(true, app, { id: '0xabc', ends: null }).decide[0]?.more).toContain('can trade until you end it');
  expect(of(true, { id: 'app', ends: until(11) }, { id: 'stops', ends: null })).toMatchObject({ decide: [], runs: [] });
  expect(leftOf({ traders: { is: 'unknown', why: '' } }, true).unread).toEqual(['your trading permissions']);
});
const known = <T>(value: T): { is: 'known'; value: T; at: number } => ({ is: 'known', value, at: 1 }),
  paid = (more: Partial<PayItem>): PayItem => ({
    id: 'p1',
    kind: 'payment',
    way: 'out',
    who: { handle: 'maya', was: null, lastPaid: null },
    amount: '40',
    note: 'Dinner',
    at: 1,
    state: 'on its way',
    final: false,
    waits: null,
    ends: null,
    may: [],
    proof: null,
    ...more,
  }),
  bill = (more: Partial<DueBill>): DueBill => ({
    id: 'b1',
    name: 'Rent',
    amount: '800',
    dueAt: '2027-01-02T00:00:00Z',
    stage: 'reserved',
    receipt: null,
    ...more,
  }),
  bills = (...all: DueBill[]): LeftFrom['bills'] => known({ rule: null, moves: [], bills: all }),
  NOW: AloneNow = { off: true, tradesNothing: true, pays: [], acts: [], unread: [], wallets: [], stays: [] },
  trade = (market: string, more: Partial<Position> = {}): Position =>
    ({
      market,
      side: 'long',
      size: '0.01172',
      value: '596.548',
      stop: { trigger: '49883.0', covers: '1' },
      guardsRead: 'known',
      ...more,
    }) as Position,
  names = (of: Left): Record<'runs' | 'decide' | 'waits', string[]> => ({
    runs: of.runs.map((x) => x.name),
    decide: of.decide.map((x) => x.name),
    waits: of.waits.map((x) => x.name),
  });

describe('what a freeze leaves', () => {
  // Catches: rent for a friend that never went, and that nobody hears of on the page that says what a freeze left behind.
  it('asks about a payment that fell due meanwhile, frozen or open again, and about no other', () => {
    const kept = known([
      paid({ id: 'due', heldBack: true, state: 'not paid', may: ['finish'] }),
      paid({ id: 'asked', heldBack: true, kind: 'ask', way: 'in', state: 'asked', note: null, may: ['yes'] }),
      paid({ id: 'paid since', heldBack: true, state: 'arrived', final: true }),
      paid({ id: 'too late', heldBack: true, state: 'never left', final: true }),
      paid({ id: 'an ask like any other', kind: 'ask', way: 'in', state: 'asked' }),
    ]);
    for (const [frozen, now] of [
      [true, 'Once your account is open, pay it or leave it.'],
      [false, 'Pay it now or leave it.'],
    ] as const) {
      const { decide, runs, waits } = leftOf({ paid: kept }, frozen);
      expect([decide.map((x) => x.id), runs, waits]).toEqual([['paid due', 'paid asked'], [], []]);
      expect(decide[0]).toMatchObject({
        name: '$40 to @maya · Dinner',
        more: `Not paid: your account was frozen. ${now} Nothing happens automatically.`,
        at: { room: 'more', part: 'pay' },
      });
    }
  });
  // Catches: the same rent twice, once as a bill that waits and once as money on its way, and one that only the moves know left out.
  it('names a bill and a card purchase once, and keeps what only the moves know', () => {
    const move = (id: string, words: string): Move =>
        ({ id, kind: 'send', words, state: 'moving', canStop: false, now: { words: 'It waits.' } }) as Move,
      moves = known([
        move('spent:bill:b1', 'Set aside for Rent'),
        // As the bank names them: the purchase by the shop's own number, and by a count of its own among what the card approved.
        move('spent:card:18738b18-dbb7-4f15-8710-6d0dd7111ae4:shop-1', 'Payment to Corner Cafe'),
        move('spent:bill:b2', 'Set aside for Power'),
      ]),
      card = known([{ id: '1', to: 'Corner Cafe', amount: '11.7', since: '2026-12-31T08:00:00Z' }]);
    expect(names(leftOf({ moves, card, bills: bills(bill({})) }, true))).toEqual({
      runs: ['$11.70 at Corner Cafe', 'Set aside for Power'],
      decide: [],
      waits: ['$800 for Rent'],
    });
    const unread = { is: 'unknown', why: '' } as const;
    expect(names(leftOf({ moves, card: unread, bills: unread }, true)).runs).toHaveLength(3);
  });
  // Catches: a payment from their own wallet that is still under way, missing from what goes on, or the same one twice, once more as the bank's.
  it('names a payment from the wallet that waits at a partner, once, and says what can still become of it', () => {
    const until = Date.parse('2027-01-01T16:00:00Z'),
      one = (id: string, state: UnderWay['state'], payee = 'Warung Ibu Sari'): UnderWay => ({ id, state, payee, amount: '2.47', until }),
      underWay = known([one('b1', 'sending', 'Rent'), one('o1', 'held'), one('s1', 'unclear')]),
      from: LeftFrom = {
        underWay,
        bills: bills(bill({})),
        bank: known({
          payees: [],
          orders: [
            { id: 'o1', plan: 'o1', cadence: 'once', debit: '247', dueMs: '1', stage: 'on_way', shop: 'Warung Ibu Sari' } as BankOrder,
          ],
        }),
        moves: known([
          { id: 'spent:bill:o1', kind: 'send', words: 'To the shop', state: 'moving', canStop: false, now: { words: 'It waits.' } } as Move,
          {
            ...{ id: 'wallet:0xa:0', kind: 'send', words: 'Payment to Rent', state: 'moving', partner: true, canStop: false },
            now: { words: 'It waits.' },
          } as Move,
        ]),
      };
    const { runs, waits, decide } = leftOf(from, true);
    expect([waits, decide]).toEqual([[], []]);
    expect(runs.map((x) => [x.id, x.name])).toEqual([
      ['spend b1', '$2.47 to Rent'],
      ['spend o1', '$2.47 to Warung Ibu Sari'],
      ['spend s1', '$2.47 to Warung Ibu Sari'],
    ]);
    expect(runs[0]!.more).toMatch(/may already be sent.*needs your approval again/);
    expect(runs[1]!.more).toMatch(/has left your wallet.*returns to your wallet automatically, from /);
    expect(runs[2]!.more).toMatch(/can’t tell right now/);
    // Before the press nothing of it is promised: a freeze hasn't dropped anything yet.
    expect(leftOf({ underWay }, false).runs[0]!.more).toBe('You signed it. It may already be sent.');
    // Nobody here holds dollars that went straight to a partner, so nobody says that they come back by themselves.
    const straight = (dollars: 'there' | 'returning' | 'kept', backBy: number | null = null) =>
      leftOf({ underWay: known([{ ...one('d1', 'held'), straight: { dollars, backBy } }]) }, false).runs[0]!.more;
    expect(straight('there')).toBe('Sent straight to the partner that pays the shop. It hasn’t said yet whether the shop was paid.');
    expect(straight('returning')).toBe('Not paid. The partner is sending it back to your wallet.');
    expect(straight('returning', 1_800_000_000_000)).toMatch(/back to your wallet, by .* at the latest\.$/);
    expect(straight('returning', 1_800_000_001_000)).toContain(`by ${billTime(1_800_000_060_000)} at the latest.`);
    expect(straight('kept')).toBe('Not paid. The shop’s money is with the partner in your name.');
    expect(leftOf({ underWay: { is: 'unknown', why: '' } }, true).unread).toEqual(['your payments from your wallet']);
  });
  // Catches: somebody who freezes everything and believes that nothing costs them anything any more.
  it('says that a loan goes on, and where it is paid back', () => {
    for (const frozen of [true, false])
      expect(leftOf({ loan: known('149.5') }, frozen).runs).toMatchObject([
        {
          name: '$149.50 you borrowed on your coins',
          more: expect.stringMatching(/Interest.*repay at any time with dollars in your trading account.*no coins can be sold/),
          at: { part: 'borrow' },
        },
      ]);
    expect(leftOf({}, true).runs).toEqual([]);
  });
  // Catches: a debt that nobody hears of because Money couldn't be read.
  it('says that it can’t tell what was borrowed while trading isn’t read', () => {
    const place = (read: 'known' | 'unknown', amount?: string) =>
      known([{ where: 'trading' as const, read, stuck: amount ? [{ why: 'loan' as const, words: '', amount, until: null }] : [] }]);
    expect(leftOf({ loan: loanOf({ is: 'unknown', why: 'no answer' }) }, true).unread).toEqual(['your borrowed amount']);
    expect(leftOf({ loan: loanOf(place('unknown')) }, true).unread).toEqual(['your borrowed amount']);
    expect(loanOf({ is: 'loading' })).toEqual({ is: 'loading' });
    expect(loanOf(place('known'))).toBeUndefined();
    expect(names(leftOf({ loan: loanOf(place('known', '-0.01')) }, true)).runs).toEqual(['$0.01 you borrowed on your coins']);
  });
  // Catches: "frozen" over money that is still on its way out, and a payment that waits standing among those that left.
  it('keeps apart what goes on, what waits and what is over', () => {
    const left = leftOf(
      {
        card: known([{ id: 'c1', to: 'Corner Cafe', amount: '11.7', since: '2026-12-31T08:00:00Z' }]),
        paid: known([
          paid({ id: 'gone' }),
          paid({ id: 'held', amount: '15', note: null, waits: 'frozen', state: 'unsure' }),
          paid({ id: 'over', state: 'arrived', final: true }),
          paid({ id: 'theirs', way: 'in' }),
          paid({ id: 'nobody signed', cut: true }),
        ]),
      },
      true,
    );
    expect(names(left)).toEqual({ runs: ['$11.70 at Corner Cafe', '$40 to @maya · Dinner'], decide: [], waits: ['$15 to @maya'] });
    expect(left.waits[0]!.stop).toBeUndefined();
    expect(left.unread).toEqual([]);
  });
  // Catches: a rent that fell due while everything was frozen, shown as one that simply goes out again, or not at all once the account is open.
  it('asks about a bill that fell due, during the freeze and after it', () => {
    const due = bill({ pause: '1798848000000' });
    for (const frozen of [true, false]) expect(names(leftOf({ bills: bills(due) }, frozen)).decide).toEqual(['$800 for Rent']);
    const [open] = leftOf({ bills: bills(due) }, false).decide;
    expect(open!.more).toMatch(/Nothing happens automatically/);
    // Exactly that bill, with the freeze it fell into: a second freeze makes it another question.
    expect(open!.missed!.bill).toEqual({ kind: 'bill', id: 'b1', name: 'Rent', amount: '800', dueAt: due.dueAt, pause: due.pause });
    expect(leftOf({ bills: bills(due) }, true).decide[0]!.missed).toBeUndefined();
    // Through the bank it is paid only to the account it was saved for, and never while that can't be read.
    expect(leftOf({ bills: bills({ ...due, bankRouted: true }) }, false).decide[0]!.missed!.to).toBeNull();
    expect(names(leftOf({ bills: bills(bill({ pause: 'paused' })) }, true)).waits).toEqual(['$800 for Rent']);
    expect(leftOf({ bills: bills(bill({ pause: 'paused' })) }, true).waits[0]!.stop).toEqual({
      of: 'bill',
      edit: { kind: 'bill', action: 'cancel', id: 'b1', name: 'Rent', amount: '800', dueAt: '2027-01-02T00:00:00Z' },
    });
    // An open account with an ordinary bill has nothing to do with a freeze, and a paid one with nobody.
    expect(names(leftOf({ bills: bills(bill({}), bill({ stage: 'paid', pause: '5' })) }, false))).toEqual({
      runs: [],
      decide: [],
      waits: [],
    });
  });
  // Catches: "it may have been paid already" about next month's rent, and a missed one that nobody is asked about while the bank is slow to answer.
  it('keeps asking, and keeps a later one waiting, while the bank looks for the money of it', () => {
    const now = Date.parse('2027-01-02T10:00:00Z'),
      later = bill({ id: 'later', stage: 'checking', dueAt: '2027-02-01T00:00:00Z' }),
      missed = bill({ id: 'missed', stage: 'checking', pause: '1798848000000' });
    for (const one of [later, { ...later, pause: 'paused' }]) {
      const left = leftOf({ bills: bills(one) }, true, now);
      expect(left).toMatchObject({ runs: [], decide: [] });
      expect(left.waits[0]!.more).toBe('Set for Mon 1 Feb. It isn’t paid while your account is frozen.');
    }
    for (const frozen of [true, false]) expect(names(leftOf({ bills: bills(missed) }, frozen, now)).decide).toEqual(['$800 for Rent']);
    expect(leftOf({ bills: bills(missed) }, false, now).decide[0]!.missed!.to).toBe('Rent');
    // Its day came while the account is frozen, and the bank says no more yet.
    expect(leftOf({ bills: bills(bill({ pause: 'paused' })) }, true, now).waits[0]!.more).toMatch(/^It was due on .*frozen\.$/);
    expect(leftOf({ bills: bills(bill({ stage: 'checking' })) }, true, now).runs[0]!.more).toMatch(/may already be paid/);
  });
  // Catches: a payment that somebody else left behind for a later day, opened together with the account because nobody showed it.
  it('shows everything that is set for a later day, to whom, when, and how it is stopped', () => {
    const day = Date.parse('2027-01-08T12:00:00Z'),
      left = leftOf(
        {
          paid: known([
            paid({ id: 'later', state: 'planned', at: day, may: ['stop'], note: null }),
            paid({
              id: 'weekly',
              kind: 'repeat',
              state: 'runs',
              every: 'week',
              amount: '55',
              note: null,
              may: ['stop'],
              each: [{ id: 'one', at: day, state: 'planned' }],
            }),
            paid({ id: 'asked', kind: 'ask', state: 'asked' }),
          ]),
          bills: bills(bill({ bankRouted: true })),
          bank: known({
            payees: [{ id: 'l', name: 'Island Homes', country: 'GB', tail: '0001', currency: 'GBP' }],
            orders: [
              { id: 'b1', plan: 'b1', payee: 'l', cadence: 'once', debit: '80000', dueMs: String(day), stage: 'reserved' },
              { id: 'o2', plan: 'plan', payee: 'l', cadence: 'monthly', debit: '2550', dueMs: String(day), stage: 'waiting' },
              {
                id: 'o3',
                plan: 'late',
                payee: 'gone',
                cadence: 'once',
                debit: '900',
                dueMs: String(day),
                stage: 'waiting',
                pause: '1798848000000',
              },
            ].map((o) => ({ currency: 'GBP', minor: '1', fee: '0', times: '1', number: '1', ...o })) as BankHome['orders'],
          }),
        },
        true,
      );
    expect(left.waits.map((x) => [x.name, x.stop])).toEqual([
      ['$40 to @maya', { of: 'paid', item: 'later', what: 'stop' }],
      ['$55 to @maya, every week', { of: 'paid', item: 'weekly', what: 'stop' }],
      ['$800 for Rent · to Island Homes, account ending 0001', { of: 'bank', plan: 'b1' }],
      ['$25.50 to Island Homes, account ending 0001, every month', { of: 'bank', plan: 'plan' }],
    ]);
    expect(left.waits[0]!.more).toMatch(/^Set for Fri 8 Jan\. /);
    expect(left.waits[1]!.more).toMatch(/^Next on Fri 8 Jan\. /);
    expect(names(left).decide).toEqual(['$9 to a recipient we can’t name right now']);
  });
  // Catches: the promise that something never goes by itself, given for a bill where nobody has said so.
  it('never says of an ordinary bill what becomes of it after the freeze', () => {
    expect(leftOf({ bills: bills(bill({})) }, true).waits[0]!.more).toMatch(
      /^Set for [^.]+\. It isn’t paid while your account is frozen\.$/,
    );
  });
  it('names a trade without its stop, an order that can still fill, and what lies in their own wallet', () => {
    const standing: LeftFrom['standing'] = known({
      stops: [{ id: 's', coin: 'BTC', holds: 'long', size: '0.01', price: '58000' }],
      orders: [{ id: 'o', coin: 'ETH', side: 'buy', size: '0.5', price: '2100', stopCannotFollow: true }],
      keeps: [],
      unread: false,
    });
    // Opening the account brings no stop back.
    expect(names(leftOf({ standing }, false)).decide).toEqual(['BTC no longer has a stop loss']);
    const left = leftOf(
      {
        standing,
        alone: known({
          ...NOW,
          acts: [{ id: 'r', kind: 'wallet', name: null, state: 'on', wallet: '0x1' }],
          stays: ['Stop losses that protect a coin in your wallet'],
        }),
      },
      true,
    );
    expect(names(left).decide).toEqual([
      'BTC no longer has a stop loss',
      'Your order to buy 0.5 ETH at 2,100 can still fill',
      '1 recurring buy from your own wallet',
    ]);
    expect(names(left).runs).toEqual(['Stop losses that protect a coin in your wallet']);
  });
  // Catches: a stop that still sells in a frozen account and that nobody hears of, or one said without its coin, its price or the way to end it.
  it('says which stop on a coin goes on, why, and that it can be taken away', () => {
    const kept = { id: 'k', market: 'BTC-USDC', coin: 'BTC', size: '0.01', price: '60000' };
    const standing = known({ stops: [], orders: [], keeps: [kept], unread: false });
    const [frozen, before] = [true, false].map((is) => leftOf({ standing }, is));
    expect([names(frozen!), names(before!)]).toEqual(Array(2).fill({ runs: ['Your stop loss on BTC at 60,000'], decide: [], waits: [] }));
    expect(frozen!.runs[0]!.more).toBe(
      'Still active, because you set it more than a day before the freeze. At that price it sells up to 0.01 BTC into dollars in your own trading account, and nothing else. You can cancel it at any time.',
    );
    expect(before!.runs[0]!.more).toMatch(/^Still active\. At that price/);
    // Catches: a press on that line that leads somewhere it can't be ended (the nightly walk, 2 Jan 2027)
    const ends = { k: 'sure', draft: { do: 'protect', market: 'BTC-USDC', stop: 'none', target: 'keep' } };
    expect([frozen!.runs[0]!.page, before!.runs[0]!.page]).toEqual([ends, ends]);
  });
  // Catches: an order that is out and can trade for days, said without its coin, its price or its end, and one that is held said as if it could trade.
  it('names an order from their own wallet that is out, says until when, and never says that one is safe with us', () => {
    const order = (more: Partial<WalletOrder>): WalletOrder => ({
      id: '0xAB',
      do: 'at price',
      side: 'buy',
      coin: 'ETH',
      gives: { asset: 'USDC', amount: '50' },
      least: { asset: 'ETH', amount: '0.02' },
      price: '2100',
      at: 1,
      ends: Date.parse('2027-01-08T12:00:00Z'),
      state: 'waits',
      final: false,
      words: null,
      got: null,
      may: ['stop'],
      stopping: 'signature',
      proof: null,
      ...more,
    });
    const WAITS = 'Orders you signed for one price in your wallet',
      alone = (...priced: string[]) => known({ ...NOW, stays: [WAITS], priced });
    const out = leftOf({ orders: known([order({})]), alone: alone('0xab') }, true);
    expect(names(out)).toEqual({ runs: [], decide: ['Your order to buy ETH for $50.00 at 2,100 can still trade'], waits: [] });
    expect(out.decide[0]!.more).toMatch(/until .*8 Jan/);
    expect(out.decide[0]!.stop).toEqual({ of: 'wallet', order: '0xAB' });
    // The answer to it can have been lost, so nobody may say that it is with us alone.
    for (const more of [{ unsent: true }, { state: 'unsure' }, { state: 'not there' }] as const) {
      const maybe = leftOf({ orders: known([order(more)]), alone: alone('0xab') }, true);
      expect(names(maybe)).toEqual({ runs: [], decide: ['Your order to buy ETH for $50.00 at 2,100 may still trade'], waits: [] });
      expect(maybe.decide[0]!.more).toMatch(/If it was(?: sent before that)?, it can fill until/);
    }
    // Called back and still out: only the network ends it, so no press here says that it does.
    const back = leftOf({ orders: known([order({ state: 'stopping', may: ['rule out'] })]), alone: alone('0xab') }, true);
    expect(back.decide[0]!.more).toMatch(/called back/);
    expect(back.decide[0]!.stop).toBeUndefined();
    // Where it can be ended for certain is its own page, and the list of Activity doesn’t hold it.
    expect(back.decide[0]!.page).toEqual({ k: 'fromwallet', id: '0xAB' });
    expect(back.decide[0]!.more).toMatch(/Only your wallet can cancel it for certain\./);
    const down = order({ state: 'stopping', may: ['rule out'], turnedDown: true });
    expect(leftOf({ orders: known([down]) }, true).decide[0]!.more).toMatch(/turned down/);
    const sells = order({ side: 'sell', gives: { asset: 'ETH', amount: '0.5' }, price: null, do: 'now' });
    expect(names(leftOf({ orders: known([sells]) }, true)).decide).toEqual(['Your order to sell 0.5 ETH can still trade']);
    // Another wallet of theirs has one too, which nobody can name here. And where nobody numbered them, the line stays as well.
    expect(names(leftOf({ orders: known([order({})]), alone: alone('0xab', '0xcd') }, true)).runs).toEqual([WAITS]);
    expect(names(leftOf({ orders: known([order({})]), alone: alone() }, true)).runs).toEqual([WAITS]);
    for (const over of [
      order({ state: 'traded' }),
      order({ state: 'stopping', may: [] }),
      order({ state: 'stopped', final: true }),
      order({ do: 'stop' }),
    ])
      expect(names(leftOf({ orders: known([over]) }, true))).toEqual({ runs: [], decide: [], waits: [] });
    expect(leftOf({ orders: { is: 'unknown', why: '' } }, true).unread).toEqual(['the orders from your wallet']);
    // Open again, it is an order like any other.
    expect(names(leftOf({ orders: known([order({})]) }, false)).decide).toEqual([]);
  });
  // Catches: an open trade that nobody mentions, because "new trades are stopped" sounds as if none were left.
  it('says that open trades go on, with the stop each has, and asks about those without one', () => {
    const one = leftOf({ trades: known([trade('BTC-PERP')]) }, true);
    expect(one.runs).toEqual([
      expect.objectContaining({
        name: '0.01172 BTC long, $596.55 now',
        more: 'It stays open. Its stop loss at 49,883 lies at the exchange and still closes it.',
      }),
    ]);
    // Catches: "its stop loss lies at the exchange, but waits on our server and not at the exchange", right where somebody decides on a freeze.
    const ours = known([trade('BTC-PERP', { stop: { ...trade('BTC-PERP').stop!, unsure: 'server' } })]);
    expect(leftOf({ trades: ours }, false).runs[0]).toMatchObject({
      face: 'alarm',
      more: 'It stays open. Its stop loss at 49,883 waits on our server. A freeze tries to move it to the exchange. If that fails, it ends and nothing closes the trade. You can close it.',
    });
    expect(leftOf({ trades: ours }, true).decide[0]!.more).toBe(
      'It stays open. Its stop loss at 49,883 isn’t confirmed at the exchange. You can close it.',
    );
    const all = [
        trade('BTC-PERP'),
        trade('ETH-PERP', { stop: null, side: 'short', size: '2' }),
        trade('SOL-PERP', { stop: null, guardsRead: 'unknown' }),
      ],
      left = leftOf({ trades: known(all) }, true);
    expect(left.decide.map((x) => x.more)).toEqual([
      'It stays open and has no stop loss, so nothing closes it when the price rises. You can close it.',
      'It stays open. Whether its stop loss still stands can’t be read right now. You can close it.',
    ]);
    // Before the press nothing is asked yet, and all of them still stand there.
    expect(leftOf({ trades: known(all) }, false).runs).toHaveLength(3);
    // A stop that ended with the freeze is said once, with its price.
    const standing = known({
      stops: [{ id: 's', coin: 'ETH-PERP', holds: 'short' as const, size: '2', price: '3100' }],
      orders: [],
      keeps: [],
      unread: false,
    });
    expect(names(leftOf({ standing, trades: known(all.slice(0, 2)) }, true)).decide).toEqual(['ETH no longer has a stop loss']);
    // A coin sells only once the account is open. A trade closes in both.
    const coin = known({
      stops: [{ id: 'c', coin: 'ETH-USDC', holds: 'coin' as const, size: '2', price: '2900' }],
      orders: [],
      keeps: [],
      unread: false,
    });
    expect(leftOf({ standing: coin }, true).decide[0]!.more).toMatch(/To sell it, unfreeze your account\.$/);
    expect(leftOf({ standing: coin }, false).decide[0]!.more).toMatch(/You can sell it\.$/);
    expect(leftOf({ standing }, true).decide[0]!.more).toMatch(/You can close it now\.$/);
    expect(names(leftOf({ trades: known(['A', 'B', 'C', 'D', 'E'].map((x) => trade(`${x}-PERP`))) }, true)).runs).toEqual([
      '5 open trades, each with its stop loss',
    ]);
    expect(leftOf({ trades: { is: 'unknown', why: '' } }, true).unread).toEqual(['your open trades']);
  });
  // Catches: "it doesn't go out while your account is frozen" over money that is with somebody else already, which the network could still undo.
  it('never says of money that is gone that the freeze keeps it', () => {
    const day = Date.parse('2027-01-08T12:00:00Z'),
      left = leftOf(
        {
          paid: known([
            paid({ id: 'there', state: 'arrived', amount: '500', note: null }),
            paid({ id: 'taken', kind: 'link', state: 'collected', note: null }),
            paid({ id: 'taking', kind: 'link', state: 'collecting', note: null }),
            paid({ id: 'home', kind: 'link', state: 'back', note: null }),
            paid({ id: 'no', state: 'never left' }),
            paid({ id: 'open link', kind: 'link', who: null, state: 'waits', note: null }),
            paid({
              id: 'weekly',
              kind: 'repeat',
              state: 'runs',
              every: 'week',
              note: null,
              each: [
                { id: 'a', at: day - 7 * 86_400_000, state: 'on its way' },
                { id: 'b', at: day, state: 'planned' },
              ],
            }),
          ]),
        },
        true,
      );
    expect(left.runs.map((x) => [x.id, x.more])).toEqual([
      ['paid there', 'Already arrived.'],
      ['paid taken', 'Already collected.'],
      ['paid taking', 'It is being collected and can no longer be taken back.'],
      [`paid weekly ${day - 7 * 86_400_000}`, 'Sent before you froze your account.'],
    ]);
    expect(left.waits.map((x) => x.id)).toEqual(['paid open link', 'paid weekly']);
  });
  // Catches: a freeze that seems to hold protected money too, which somebody with a stolen everyday wallet still takes out through the network.
  it('says that a freeze doesn’t reach protected money, and offers to switch the everyday wallet off', () => {
    const partial = <T>(f: Partial<T>): T => f as T,
      one = (more: Partial<Account> = {}): Account =>
        partial<Account>({
          address: '0xacc',
          name: null,
          key: 'main',
          everyday: '0xday',
          inside: '1599.99',
          canTake: '99.99',
          byMainKey: { today: '99.99', aDay: '500' },
          restsUntil: null,
          next: null,
          heir: null,
          waiting: [],
          allowances: [],
          now: 0,
          ...more,
        }),
      opens = (opens: 'passkey' | 'sign-in') => known({ made: partial<NonNullable<Wallets['made']>>({ address: '0xday', opens }) }),
      of = (more?: Partial<Account>, frozen = true) => leftOf({ kept: known([one(more)]), wallets: opens('sign-in') }, frozen);
    const [line] = of().decide;
    expect(line).toMatchObject({ off: '0xacc', at: { room: 'account', part: 'kept:kept money:0xacc' } });
    expect(line!.more).toContain('withdraw up to $99.99 today');
    // Without the key on this device it leads to the page, before the press it only says so.
    expect(of({ key: null }).decide[0]!.off).toBeUndefined();
    expect(of({ key: null }, false)).toMatchObject({ decide: [], runs: [{ id: 'kept 0xacc' }] });
    // The press that freezes ends it too where this device has a key for it, so nobody reads there that it goes on.
    expect(of({ key: null }, false).runs[0]!.ends).toBeUndefined();
    for (const more of [{}, { key: null, everydayHere: true }]) {
      expect(of(more, false).runs[0]!.ends).toBe(true);
      expect(of(more).decide[0]!.off).toBe('0xacc');
    }
    const asked = { everyday: null, waiting: [{ id: '1', deed: { what: 'unknown' as const }, from: 1, until: 2 }] };
    expect(of(asked).decide.map((x) => [x.id, x.off])).toEqual([['kept asks 0xacc', '0xacc']]);
    expect(
      of(asked, false)
        .runs.filter((x) => !x.ends)
        .map((x) => x.id),
    ).toEqual(['kept 0xacc']);
    // Catches: a freeze that seems to end an allowance, which somebody goes on taking through the network.
    const given = { everyday: null, allowances: [partial<Allowance>({ until: 9, total: '5' })] };
    expect(of(given).decide.map((x) => [x.id, x.off])).toEqual([['kept gives 0xacc', '0xacc']]);
    expect(of(given, false).runs.map((x) => [x.id, x.ends])).toContainEqual(['kept gives 0xacc', true]);
    expect(of({ ...given, now: 9 }).decide).toEqual([]);
    const claim = partial<NonNullable<Account['next']>>({ by: 'guardians' });
    expect(
      of({ next: claim }, false)
        .runs.filter((x) => !x.ends)
        .map((x) => x.id),
    ).toEqual(['kept asks 0xacc']);
    expect(of({ canTake: null }).decide[0]!.more).toContain('up to your limit a day');
    expect(of({ everyday: null })).toMatchObject({ decide: [], runs: [{ face: 'lock' }] });
    // Catches: "whoever has your main key" to an heir whose wallet owns the account.
    expect(line!.more).toContain('The wallet we made for you is frozen too');
    expect(of({ everyday: null }).runs[0]!.more).toContain('Anyone with your main key can withdraw');
    for (const key of ['wallet', 'wallet, closed'] as const) {
      const owned = of({ everyday: null, key }).runs[0]!.more;
      expect(owned).toContain('If we made the wallet that owns it, that wallet is frozen too');
      expect(owned).not.toContain('main key');
    }
    // Catches: "frozen too" about a wallet whose keeper obeys its passkey and not us.
    for (const wallets of [opens('passkey'), undefined])
      for (const more of [{}, { everyday: null, key: 'wallet' }] as const) {
        const { runs, decide } = leftOf({ kept: known([one(more)]), wallets }, true);
        const { more: said } = [...runs, ...decide].find(({ id }) => id === 'kept 0xacc')!;
        expect(said).toMatch(/nyone with the passkey or key of/);
        expect(said).not.toContain('frozen too');
      }
    const own = (frozen: boolean) =>
      leftOf({ wallets: opens('passkey') }, frozen).runs.map(({ id, more: said }) => [id, said.split('. ')[1]]);
    expect(own(true)).toEqual([['wallet', 'If someone else might have it, unfreeze your account and send your money to another wallet.']]);
    expect(own(false)).toEqual([['wallet', 'If someone else might have it, send your money to another wallet first.']]);
    expect(leftOf({ wallets: opens('sign-in') }, true).runs).toEqual([]);
    // Nothing in it, or nothing can leave: no alarm about it. What a key asked for before stands first.
    expect(of({ inside: '0' })).toMatchObject({ decide: [], runs: [] });
    expect(of({ restsUntil: 5 })).toMatchObject({ decide: [], runs: [] });
    expect(of({ waiting: [{ id: '1', deed: { what: 'unknown' }, from: 1, until: 2 }] }).decide.map((x) => x.id)).toEqual([
      'kept asks 0xacc',
      'kept 0xacc',
    ]);
    expect(leftOf({ kept: { is: 'unknown', why: '' } }, true).unread).toEqual(['your protected money']);
  });
  // Catches: savings that nobody mentions after a freeze, so that whoever has money there doesn't know whether it is still theirs.
  it('says what becomes of savings, and never nothing where they can’t be read', () => {
    const now = (state: SavingsNow['state'], worth: string | null) =>
        known({ state, savings: worth === null ? null : { ...overviews.on.savings!, worth } }),
      of = (savings: LeftFrom['savings'], frozen = true) => leftOf({ savings }, frozen),
      [it] = of(now('on', '401.459')).runs;
    // To the cent below: nobody reads a cent that isn't there.
    expect(it!.name).toBe('$401.45 in savings');
    expect(it!.more).toMatch(/No automatic deposits or withdrawals\. Switch savings off to return it to your wallet\.$/);
    expect(it!.at).toEqual({ room: 'more', part: 'savings' });
    // Catches: "nothing comes back by itself" and "switch it off" to somebody who had switched it off, while it was still coming back.
    expect(of(now('stopping', '401.45')).runs[0]!.more).toMatch(/^Savings are off\. .* returns to your wallet as soon as the pool can pay/);
    expect(of(now('stopping', '401.45')).runs[0]!.more).toContain('No new deposits.');
    // Catches: "No new deposits" while the signature that ends their approval is still missing.
    const unsigned = known({ state: 'stopping' as const, savings: { ...overviews.on.savings!, worth: '401.45' }, canSignStop: true });
    expect(of(unsigned).runs[0]!.more).toBe('Savings are off. Your balance returns to your wallet as soon as the pool can pay.');
    // Without a yes that still holds nothing can be brought back by a press, so nobody is told that it can.
    expect(of(now('must_sign', '401.45')).runs[0]!.more).not.toMatch(/Switch/);
    for (const state of ['on', 'stopping', 'must_sign'] as const)
      expect(of(now(state, null))).toMatchObject({ runs: [], unread: ['your savings'] });
    expect(of({ is: 'unknown', why: '' }).unread).toEqual(['your savings']);
    for (const none of [of(now('off', null)), of(now('off', '0'))]) expect([none.runs, none.unread]).toEqual([[], []]);
    expect(of(now('on', '401.45'), false).runs).toEqual([]);
  });
  // Catches: "it may have left already" over a payment that they stopped themselves a moment ago.
  it('says of a payment they stopped that it can still go out until that is certain', () => {
    const [it] = leftOf({ paid: known([paid({ kind: 'repeat', state: 'stopping', every: 'week', settles: 2 })]) }, true).runs;
    expect(it!.more).toBe(
      'You stopped it, and the network has to confirm that. That usually takes 2 minutes. Until then it can still go out.',
    );
  });
  // Catches: a short, calm list because half of it didn't answer.
  it('names what couldn’t be read, also when an older answer stands there', () => {
    const left = leftOf(
      {
        card: { is: 'unknown', why: '' },
        paid: { is: 'old', value: [paid({})], at: 1 },
        standing: known({ stops: [], orders: [], keeps: [], unread: true }),
        alone: known({ ...NOW, unread: ['Repeated buys'] }),
        bills: { is: 'loading' },
      },
      true,
    );
    expect(left.unread).toEqual(['repeated buys', 'your card purchases', 'your payments to people', 'open orders at the exchange']);
    expect(left.loading).toBe(true);
    expect(names(left).runs).toEqual(['$40 to @maya · Dinner']);
    expect(listed(left.unread.slice(0, 2))).toBe('repeated buys and your card purchases');
  });
  // Catches: a card or payments called stopped where this person never had any.
  it('says stopped only of what is offered here', () => {
    expect(leftOf({}, true).stopped).toEqual(['new trades', 'withdrawals']);
    expect(leftOf({ card: known([]), paid: known([]) }, true).stopped).toEqual(['new trades', 'card purchases', 'payments', 'withdrawals']);
  });
});
