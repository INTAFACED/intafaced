import { describe, expect, it } from 'vitest';
import type { Account, Change, Event, Known, Live, Market, Order, Past, Plug, Position, Quote, Trade, Who } from '../../plug';
import type { Move, Place } from '../../plug/money';
import type { PayNow } from '../../plug/pay';
import { cell, type Cell } from '../cell';
import { movedOf, type Landing } from '../money/moved';
import { movesOf } from '../money/moves';
import { untoldOf, type Untold } from '../trades-of';
import type { Paid } from '../../plug/rest';
import * as whole from '../say/whole';
import { answersFrom } from './index';
import { spanOf } from '../../base/when';

// a Thursday, by this machine's own clock
const NOW = new Date(2026, 11, 24, 15).getTime();
const DAY = 86_400_000;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: NOW });
const NOT_READ = { is: 'unknown', why: 'It could not be read.' } as const;
/** As much of a thing as the code under test reads. */
const partial = <T>(one: Partial<T>): T => one as T;

function world() {
  const reads = {
    who: cell<Who>(known({ as: 'person', name: null, blocked: null })),
    account: cell<Account>(known(partial<Account>({ equity: '1000', withdrawable: '600.5', marginUsed: '399.5' }))),
    day: cell<Change>(known(partial<Change>({ trading: '-12', coins: '0', funding: '-0.3', fees: '-0.045' }))),
    positions: cell<readonly Position[]>(known([])),
    orders: cell<readonly Order[]>(known([])),
    past: cell<readonly Past[]>(known([])),
    trades: cell<readonly Trade[]>(known([])),
    untold: cell<readonly Untold[]>(known([])),
    paid: cell<readonly Paid[]>(known([])),
    events: cell<readonly Event[]>(known([])),
    moves: cell<readonly Move[]>(known([])),
    places: cell<readonly Place[]>(NOT_READ),
    mayLeave: cell<string>(NOT_READ),
    markets: cell<readonly Market[]>(known([])),
    quote: (): Live<Quote> => cell<Quote>(NOT_READ),
    preview: (() => partial<ReturnType<Plug['preview']>>({ ifStop: null, fee: null })) satisfies Plug['preview'],
    reach: NOW - 7 * DAY,
    now: () => NOW,
  };
  return { reads, ...answersFrom(reads, () => whole) };
}
const long = (market: string, more: Partial<Position> = {}) =>
  partial<Position>({
    market,
    side: 'long',
    size: '1',
    leverage: '5',
    profit: '-3',
    stop: null,
    room: null,
    liquidation: null,
    guardsRead: 'known',
    ...more,
  });

describe('questions about the own account', () => {
  // Catches: "you have no stop", "nothing was refused" or "$0 in fees" told while nobody could read it; every one is a valid answer to the types.
  it('tells nothing of theirs while it could not be read', () => {
    const { reads, told, asks } = world();
    const all: readonly Cell<never>[] = [
      reads.account,
      reads.positions,
      reads.orders,
      reads.past,
      reads.trades,
      reads.paid,
      reads.events,
      reads.moves,
    ] as never;
    for (const one of all) one.set(NOT_READ);
    for (const asked of [
      'which have no stop?',
      'why was my order refused?',
      'what did I pay in fees?',
      'where is my deposit?',
      'why can’t I withdraw?',
      'how am I doing',
      'how did I do yesterday',
      'how far to liquidation?',
    ])
      expect(told(asked), asked).toBeNull();
    expect('value' in asks.read() && asks.read()).toMatchObject({
      value: expect.not.arrayContaining(['Which have no stop loss?']),
    });
  });

  // Catches: a stop that couldn't be read told as "No stop loss", so that somebody sets a second one.
  it('says "no stop" only where that was read', () => {
    const { reads, told } = world();
    reads.positions.set(known([long('BTC-PERP'), long('ETH-PERP', { guardsRead: 'unknown' })]));
    expect(told('which have no stop?')).toMatchObject({
      title: 'No stop loss on BTC',
      lines: [
        { words: 'BTC long', text: 'No stop loss' },
        { words: 'ETH long', text: 'Not known' },
      ],
    });
    reads.positions.set(known([long('ETH-PERP', { guardsRead: 'unknown' })]));
    expect(told('which have no stop?')?.title).toBe('Not every stop loss could be read');
  });

  // Catches: "No stop loss on BTC" while the exchange still sells the rest of the stop that fired.
  it('says of a stop that fired and isn’t done how much is still being sold', () => {
    const { reads, told } = world();
    reads.positions.set(known([long('BTC-PERP', { fired: { trigger: '98000', done: '0.0094', left: '0.0094' } })]));
    expect(told('which have no stop?')).toMatchObject({
      title: 'The stop loss on BTC fired and isn’t done',
      lines: [{ words: 'BTC long, its stop loss fired', text: '0.0094 BTC still being sold', bad: true }],
    });
  });

  // Catches: "Every position has a stop loss" told to somebody whose stop closes a tenth of it, or nothing because the liquidation comes first.
  it('never calls a position protected when its stop closes only a part of it', () => {
    const { reads, told, asks } = world();
    const stop = (covers?: string) => ({ orderId: '1', trigger: '90', result: '-5', open: '-5', ...(covers ? { covers } : {}) });
    reads.positions.set(
      known([long('BTC-PERP', { stop: stop('0.10999') }), long('ETH-PERP', { stop: stop('0') }), long('SOL-PERP', { stop: stop() })]),
    );
    expect(told('are my positions protected?')).toMatchObject({
      title: 'Not fully protected: BTC, ETH',
      lines: [
        { words: 'BTC long, stop loss at $90', text: '0.89001 of 1 BTC has no stop loss', bad: true },
        { text: 'Liquidation comes first', bad: true },
        { amount: '-5' },
      ],
    });
    expect(asks.read()).toMatchObject({ value: expect.arrayContaining(['Are my positions protected?']) });
    reads.positions.set(known([long('SOL-PERP', { stop: stop() })]));
    expect(told('are my positions protected?')?.title).toBe('Every position has a stop loss');
  });

  // Catches: "Every position has a stop loss" and "BTC is nearest, 12.0% away" told as of now from what was read before the connection went
  //; an old answer has the same type as a fresh one.
  it('says neither that a trade is protected nor how far its liquidation is from an answer of before', () => {
    const { reads, told } = world();
    const open = [
      long('BTC-PERP', { stop: { orderId: '1', trigger: '90', result: '-5', open: '-5' }, room: '0.12', liquidation: '88' }),
      long('SOL-PERP', { stop: { orderId: '2', trigger: '90', result: '-5', open: '-5' } }),
    ];
    const old = <T>(value: T): Known<T> => ({ is: 'old', value, at: NOW });
    const unsure = {
      title: 'Your current risk can’t be confirmed',
      lines: [
        { words: 'BTC long', text: 'Being checked' },
        { words: 'SOL long', text: 'Being checked' },
      ],
      before: expect.stringContaining('last read at 15:00'),
    };
    const asked = ['are my positions protected?', 'how far am I from liquidation?'];
    reads.positions.set(old(open));
    for (const one of asked) expect(told(one), one).toMatchObject(unsure);
    // Their orders are what protects them. How far the liquidation is doesn't ask those.
    reads.positions.set(known(open));
    reads.orders.set(old([]));
    expect(told(asked[0]!)).toMatchObject(unsure);
    expect(told(asked[1]!)?.title).toBe('BTC is nearest, 12.0% away');
    reads.positions.set(old([]));
    for (const one of asked) expect(told(one)?.title, one).toBe(unsure.title);
    reads.positions.set(known(open));
    reads.orders.set(known([]));
    expect(told(asked[0]!)?.title).toBe('Every position has a stop loss');
  });

  // Catches: "$600.50 can leave your trading account" told as of now from what was read before the connection went.
  it('says what could leave with its time, and never as what can leave now', () => {
    const { reads, told } = world();
    const at = new Date(2026, 11, 24, 14, 30).getTime();
    const why = 'Why can’t I withdraw?';
    const now = '$600.50 can leave your trading account';
    expect(told(why)?.title).toBe(now);
    const account = reads.account.read() as Extract<Known<Account>, { value: Account }>;
    reads.account.set({ ...account, is: 'old', at });
    const unsure = {
      title: 'What can leave now is being checked',
      before: 'As it was at 14:30. It may have changed since.',
    };
    expect(told(why)).toMatchObject({ ...unsure, lines: [{ amount: '1000' }, { amount: '399.5' }, { words: 'Could leave at 14:30' }] });
    reads.account.set(account);
    expect(told(why)).toMatchObject({ title: now });
    expect(told(why)).not.toHaveProperty('before');
    // the same of all their places: the sum is old, or one place in it is
    const place = partial<Place>({ name: 'Trading', mayLeave: '70', stuck: [] });
    reads.mayLeave.set(known('70'));
    reads.places.set(known([place]));
    expect(told(why)).toMatchObject({ title: '$70.00 can leave now' });
    reads.mayLeave.set({ is: 'old', value: '70', at });
    expect(told(why)).toMatchObject(unsure);
    reads.mayLeave.set(known('70'));
    reads.places.set(known([{ ...place, read: 'old', at }]));
    expect(told(why)).toMatchObject(unsure);
    // nothing there, and nothing that holds it back
    reads.places.set(known([]));
    reads.mayLeave.set(known('0'));
    expect(told(why)).toMatchObject({ title: '$0.00 can leave now', lines: [{ words: 'Can leave now', amount: '0' }] });
  });

  // Catches: "$0.00 can leave now", held by the network's fee, over dollars that can be paid to somebody by name right away (#20463).
  it('says what can be paid by name where the wallet has dollars and none of the network’s own coin', () => {
    const { reads } = world();
    const lacks = { coin: 'ETH', network: 'TEST net', chainId: 5, dollars: '300' };
    const part = { id: 'gas', words: 'TEST', market: null, amount: '360', free: null, lacks };
    const stuck = [{ why: 'other', words: 'Waiting for the network’s fee', amount: '360', until: null, parts: [part] }] as const;
    reads.mayLeave.set(known('0'));
    reads.places.set(known([partial<Place>({ where: 'wallet', name: 'Your wallet', read: 'known', at: NOW, mayLeave: '0', stuck })]));
    const payable = cell<PayNow>(known({ most: '300', off: null, links: true, chainId: 5 }));
    const { told } = answersFrom({ ...reads, payable }, () => whole);
    expect(told('Why can’t I withdraw?')).toMatchObject({
      title: '$300.00 can be paid by name now',
      lines: [
        { words: 'To pay somebody by name', amount: '300' },
        { words: 'Waiting for the network’s fee', amount: '60' },
      ],
    });
    // Catches: "$9,014.90 can leave now" beside "Your limit lets nothing more go now", on the day a person has used up their limit.
    const keeps = { left: '100', words: 'Your limit lets $100.00 go now.' };
    payable.set(known({ most: '300', off: null, links: true, chainId: 5, keeps }));
    expect(told('Why can’t I withdraw?')).toMatchObject({
      title: '$100.00 can be paid by name now',
      before: expect.stringMatching(/^Your limit lets \$100\.00 go now\. /),
    });
    reads.mayLeave.set(known('7000'));
    expect(told('Why can’t I withdraw?')).toMatchObject({ title: '$7,000.00 can move between your own places' });
    payable.set(known({ most: '300', off: null, links: true, chainId: 5, keeps: { left: '7300', words: 'x' } }));
    expect(told('Why can’t I withdraw?')).toMatchObject({ title: '$7,000.00 can leave now' });
    reads.mayLeave.set(known('0'));
    payable.set({ is: 'loading' });
    expect(told('Why can’t I withdraw?')).toMatchObject({ title: '$0.00 can leave now', lines: [{ amount: '360' }] });
  });

  // Catches: "BTC long, still open −$3.00" told as of now while nobody can read whether it is.
  it('says of an open trade of before that it was open when it was read last', () => {
    const { reads, told } = world();
    const at = new Date(2026, 11, 23, 14, 30).getTime();
    const ask = 'how did I do yesterday';
    reads.positions.set(known([long('BTC-PERP')]));
    expect(told(ask)).toMatchObject({
      lines: [{ words: 'BTC long, still open', amount: '-3' }],
      ended: { counts: expect.not.stringContaining('last read') },
    });
    reads.positions.set({ is: 'old', value: [long('BTC-PERP')], at });
    expect(told(ask)).toMatchObject({
      lines: [{ words: 'BTC long, open when last read' }],
      ended: { counts: expect.stringMatching(/Your account was last read .*23.* at 14:30\.$/) },
    });
    expect(told('how did I do today')).toMatchObject({
      lines: expect.arrayContaining([expect.objectContaining({ words: 'BTC long, open when last read' })]),
      before: expect.stringContaining('last read'),
    });
    reads.positions.set(known([long('BTC-PERP')]));
    expect(told('how did I do today')).not.toHaveProperty('before');
  });

  // Catches: "No transfer is on its way" while a deposit waits for the network, so that somebody sends it a second time.
  it('finds a deposit that is still being confirmed, and says when one was not credited', () => {
    const { reads, told, asks } = world();
    const landing = (status: Landing['status']): readonly Move[] => {
      const one: Landing = { txHash: '0xa', asset: 'USDC', amount: '25.5', status, seenAt: new Date(NOW - 60_000).toISOString() };
      const none = { fills: [], funding: [], arrivals: [], left: [], departed: [], apart: [], passed: [], own: [], door: null };
      return movesOf(movedOf({ ...none, address: '0x1', landings: [one] }), NOW);
    };
    reads.moves.set(known(landing('confirming')));
    expect(told('where is my deposit?')).toMatchObject({
      title: 'One transfer is on its way',
      lines: [{ text: '25.5 USDC' }, { words: 'Where it is', text: 'On its way to your trading account.' }],
      about: { kind: 'move', id: 'deposit:0xa' },
    });
    expect(asks.read()).toMatchObject({ value: expect.arrayContaining(['Where is my deposit?']) });
    reads.moves.set(known(landing('not_credited')));
    expect(told('where is my deposit?')).toMatchObject({
      title: 'Your last transfer was not credited',
      lines: [{ bad: true }, { bad: true }],
    });
    reads.moves.set(known([]));
    expect(told('where is my deposit?')?.title).toBe('No transfer is on its way');
  });

  // Catches: a loss that closed yesterday left out of "your trades made $X", because its position was opened before the fills we read.
  it('says when a trade closed whose beginning it has not read', () => {
    const { reads, told } = world();
    const at = NOW - DAY;
    const fill = (symbol: string, side: 'buy' | 'sell', positionBefore: string, amount = '2') =>
      ({ symbol, side, positionBefore, amount, price: '10', filledAt: new Date(at).toISOString() }) as Parameters<
        typeof untoldOf
      >[0][number];
    const seen = [fill('ETH-PERP', 'buy', '0'), fill('ETH-PERP', 'sell', '2'), fill('SOL-PERP', 'sell', '5')];
    expect(untoldOf([...seen, { ...fill('HYPE-USDC', 'buy', '0'), positionBefore: undefined }], [])).toEqual([]);
    const older = untoldOf([...seen, fill('BTC-PERP', 'sell', '2')], []);
    expect(older).toEqual([{ market: 'BTC-PERP', at }]);
    // one fill ends a long and begins a short: both are told. A fill that isn't here leaves the trade it was part of untold
    const turned = [fill('BTC-PERP', 'buy', '0'), fill('BTC-PERP', 'sell', '2', '3'), fill('BTC-PERP', 'buy', '-1', '1')];
    expect([untoldOf(turned, []), untoldOf([turned[0]!, fill('BTC-PERP', 'sell', '3', '3')], [])]).toEqual([
      [],
      [{ market: 'BTC-PERP', at }],
    ]);

    reads.untold.set(known(older));
    expect(told('how did I do yesterday')).toMatchObject({
      title: 'An older trade closed yesterday, result not known',
      lines: [{ text: 'Not known' }],
    });
    reads.trades.set(known([partial<Trade>({ market: 'ETH-PERP', side: 'long', closedAt: at, result: '7' })]));
    expect(told('how did I do yesterday')).toMatchObject({
      title: 'Your trade made $7.00 yesterday, without 1 older',
      lines: [{ text: 'Not known' }, { amount: '7' }],
    });
    expect(told('how am I doing')?.days?.filter((one) => one.amount !== null)).toEqual([]);
  });

  // Catches: float sums of money, a fee told as income, and a time that wasn't read answered with the days that were.
  it('adds fees and results exactly, and only for a time it has read', () => {
    const { reads, told, uncounted } = world();
    const at = NOW - DAY;
    const fee = (paid: string | null, kind: Paid['for'] = 'trading', when = at): Paid => ({
      at: when,
      for: kind,
      fee: paid,
      why: paid === null ? 'What XYZ was worth on 23 Dec isn’t known.' : null,
    });
    const three = [fee('0.1'), fee('0.2'), fee('50', 'trading', NOW - 9 * DAY)];
    reads.paid.set(known(three));
    reads.events.set(known([partial<Event>({ what: 'funding', at, amount: '-0.05' })]));
    expect(told('what did I pay in fees?')).toMatchObject({
      title: '−$0.30 in fees in the last 7 days',
      lines: [
        { words: 'Trading', amount: '-0.3' },
        { words: 'Funding', amount: '-0.05' },
      ],
    });
    // to the nearest cent, as Activity says the same sum: rounded up it was a cent more here than there
    reads.paid.set(known([fee('11.971696425')]));
    expect(told('what did I pay in fees?')).toMatchObject({
      title: '−$11.97 in fees in the last 7 days',
      lines: [{ amount: '-11.97' }, { amount: '-0.05' }],
    });
    expect(told('what did I pay in fees last month?')).toBeNull();
    // Catches: withdrawals and the network left out of "fees", which was $0.16 here and $3.24 in Activity; and lines that miss the sum above them by a cent.
    reads.paid.set(known([fee('0.164'), fee('3.004', 'withdrawals'), fee('0.084', 'the network')]));
    expect(told('what did I pay in fees?')).toMatchObject({
      title: '−$3.25 in fees in the last 7 days',
      lines: [
        { words: 'Trading', amount: '-0.16' },
        { words: 'Withdrawals', amount: '-3.01' },
        { words: 'Network', amount: '-0.08' },
        { words: 'Funding', amount: '-0.05' },
      ],
    });
    // the other way round, with one that came back and one that comes to no cent by itself
    reads.paid.set(known([fee('-0.026'), fee('2.006', 'withdrawals'), fee('0.004', 'the network')]));
    expect(told('what did I pay in fees?')).toMatchObject({
      title: '−$1.98 in fees in the last 7 days',
      lines: [{ words: 'Trading', amount: '0.03' }, { words: 'Withdrawals', amount: '-2.01' }, { words: 'Funding' }],
    });
    reads.paid.set(known([...three, fee(null, 'the network')]));
    expect(told('what did I pay in fees?')).toBeNull();
    expect(uncounted('what did I pay in fees?')).toBe('What XYZ was worth on 23 Dec isn’t known.');
    // it is in no sum of today, so that one is known, and a time that wasn't read has another reason
    expect(told('what did I pay in fees today?')?.title).toBe('No fees today');
    expect([uncounted('what did I pay in fees today?'), uncounted('what did I pay in fees last week?')]).toEqual([null, null]);
    const trade = (result: string) => partial<Trade>({ market: 'BTC-PERP', side: 'long', closedAt: at, result });
    reads.trades.set(known([trade('10.1'), trade('-30.3')]));
    expect(told('how did I do yesterday')).toMatchObject({ title: 'Your 2 trades lost $20.20 yesterday', lines: [{ amount: '-30.3' }] });
    expect(told('how did I do last week')).toBeNull();
    expect(told('why can’t I withdraw?')).toMatchObject({
      title: '$600.50 can leave your trading account',
      lines: [{ amount: '1000' }, { amount: '399.5' }, { amount: '600.5' }],
    });
    // Catches: "Spending $0.00" for somebody whose money there only can't be moved, and a held line in the middle of what makes up the sum.
    const lies = (name: string, mayLeave: string, stuck: readonly (readonly [string, string])[]) =>
      partial<Place>({ name, mayLeave, stuck: stuck.map(([words, amount]) => ({ why: 'other', words, amount, until: null })) });
    reads.places.set(
      known([
        lies('Trading', '11263.89', [['In coins', '59936.11']]),
        lies('Your wallet', '5678.18', []),
        lies('Spending', '0', [['In Spending', '1450']]),
      ]),
    );
    reads.mayLeave.set(known('16942.07'));
    expect(told('how much can I withdraw')).toMatchObject({
      title: '$16,942.07 can leave now',
      lines: [
        { words: 'Trading', amount: '11263.89' },
        { words: 'Your wallet', amount: '5678.18' },
        { words: 'In coins', amount: '59936.11' },
        { words: 'In Spending', amount: '1450' },
      ],
    });
    // Beside a borrowed account their own wallet is in no sum, so it is no part of this one either.
    reads.places.set(known([lies('Trading', '11263.89', []), { ...lies('Your wallet', '5678.18', []), aside: true }]));
    reads.mayLeave.set(known('11263.89'));
    expect(told('how much can I withdraw')?.lines).toMatchObject([{ words: 'Trading', amount: '11263.89' }]);
  });

  // Catches: "$0.04 for $100 of Bitcoin", the price of a trade, told to somebody who asked what they paid and has paid nothing.
  it('says that nothing was paid, and prices an example only for who asks what a trade costs', () => {
    const { reads, told } = world();
    reads.markets.set(known([partial<Market>({ id: 'BTC-PERP', priceStep: () => '1' })]));
    reads.quote = () => cell<Quote>(known(partial<Quote>({ mark: '50000' })));
    reads.preview = () => partial<ReturnType<Plug['preview']>>({ ifStop: null, fee: '0.04' });
    expect(told('how much did I pay in fees')).toMatchObject({
      title: 'No fees in the last 7 days',
      lines: [{ amount: '0' }, { amount: '0' }],
    });
    expect(told('what are the fees')?.title).toMatch(/for \$100 of Bitcoin$/);
    reads.paid.set(NOT_READ);
    expect(told('how much did I pay in fees')).toBeNull();
  });

  it('places the days people name', () => {
    const from = (text: string) => {
      const span = spanOf(text, NOW);
      return span && span !== 'unknown' ? [new Date(span.from).getDate(), new Date(span.to).getDate()] : span;
    };
    expect(from('last week')).toEqual([14, 21]);
    expect(from('3 days ago')).toEqual([21, 22]);
    expect(from('on monday')).toEqual([21, 22]);
    expect(from('since monday')).toBe('unknown');
    expect(from('in june')).toEqual([1, 1]);
    // Catches: "last 30 days" answered with the 24 of this month, and "7 days" with the four since Monday.
    expect(
      ['last 30 days', '30d', 'the past month', 'past 30 days', '7 days', 'the last week of it', 'this week', 'this month'].map(from),
    ).toEqual([...Array<number[]>(4).fill([25, 25]), [18, 25], [14, 21], [21, 28], [1, 1]]);
    expect(['last 30 days', '7 days', 'this month', '3 months'].map((text) => (spanOf(text, NOW) as { words: string }).words)).toEqual([
      'in the last 30 days',
      'in the last 7 days',
      'this month',
      'in the last 90 days',
    ]);
    // A month that can't be placed is no reason to answer for the last seven days.
    expect(['a month ago', '4 hours', '2 years ago', 'my best month'].map(from)).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
    expect(from('fees')).toBeNull();
  });
});
