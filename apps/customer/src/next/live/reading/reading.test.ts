import { describe, expect, it, vi } from 'vitest';
import { add, dec, ZERO } from '../../../data/decimal';
import { chartValue } from '../../../shared/chart-value';
import type { Holding, Position, Trade, WhatIf } from '../../plug';
import type { Copied, CopiedPast, CopyNow } from '../../plug/copy';
import type { Finding } from '../../plug/reading';
import type { Row } from '../money/activity';
import type { Answer } from '../store';
import type { Ended } from '../trades-of';
import { bestOf } from './choose';
import { factsOf } from './facts';
import { before, KINDS, type Found } from './habits';
import { foundLately, lastTrade } from './lately';
import { foundOpen, type Open } from './open';
import { beforeOf, bookedOf, inPieces, pastOf, workedOut, fromOf, readingOf, type ReadAccount } from './index';
import { costsWords, everythingWords } from './words';

const partial = <T>(one: Partial<T>): T => one as T;
const NOW = new Date(2026, 11, 24, 18).getTime();
const on = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const ended = (id: string, at: number, result: string): Ended => {
  const trade = partial<Trade>({ id, market: 'XRP-PERP', side: 'long', openedAt: at - 60_000, closedAt: at, result, ended: 'by hand' });
  return { trade, closed: add(dec(result)!, dec('1.5')!), fees: dec('1.5')!, funding: ZERO, steps: [] };
};
const fill = (at: number, cost: string) =>
  partial<Row>({
    group: 'trades',
    at,
    cost: dec(cost)!,
    closed: ZERO,
    paid: ZERO,
    market: 'XRP-PERP',
    paidFor: 'trading',
    uncounted: null,
  });

// Catches: losing an earlier fill or its fee when the same market is traded again.
it('adds closed amounts, funding and fees exactly in each market and stops at an unknown fee', () => {
  const rows = [
    { ...fill(on(1), '-0.01'), closed: dec('1000000000.000000000000000001')!, paid: dec('-0.02')! },
    { ...fill(on(2), '-1'), market: 'BTC-PERP', closed: dec('4')!, paid: dec('0.5')! },
    { ...fill(on(3), '-0.07'), closed: dec('-1000000000')! },
  ];
  expect([...bookedOf(rows)!.by]).toEqual([
    ['XRP-PERP', dec('-0.099999999999999999')],
    ['BTC-PERP', dec('3.5')],
  ]);
  expect(bookedOf([...rows, { ...fill(on(4), '0'), uncounted: 'Unknown fee' }])).toBeNull();
});

describe('what stands open', () => {
  const short = partial<Position>({
    market: 'BTC-PERP',
    side: 'short',
    size: '2',
    entry: '50000',
    mark: '45000',
    value: '90000',
    stop: null,
    guardsRead: 'known',
    liquidation: '60000',
    room: '0.33',
    breakEven: '49950',
    paid: { fees: '40', funding: '-15' },
  });
  const coins = [partial<Holding>({ asset: 'BTC', amount: '3', value: '135000', where: 'wallet' })];
  const whatIf =
    (change?: string): Open['whatIf'] =>
    (prices) =>
      partial<WhatIf>({ change, positions: Object.keys(prices).map((market) => ({ market, profit: '0', ends: 'target' as const })) });
  const open = (part: Partial<Open>): Open => ({
    trades: [short],
    coins,
    opening: [],
    whatIf: whatIf('6000'),
    weak: () => null,
    atEntry: () => dec('-70')!,
    moves: () => null,
    ...part,
  });

  // Catches: an amount that doesn't add up, or that says a different thing than the search line does with the same move.
  it('says what a fall does to the coins and the short together, and what closing at the entry really costs', () => {
    const all = foundOpen(open({}));
    const [moves, even] = ['if it moves', 'break even'].map((id) => all.find((one) => one.id === id));
    expect(all.map((one) => one.id)).toEqual(['if it moves', 'break even']);
    expect(moves?.words).toBe('If BTC falls 10%, you’d lose about $7,500 on it, even if your short fills at its target.');
    expect(moves?.figures.map((one) => [one.name, one.amount])).toEqual([
      ['3 BTC held', '-13500'],
      ['Short, at its target', '6000'],
      ['Together', '-7500'],
    ]);
    expect(even?.words).toBe('Close your BTC short at its entry and you’d still be down $70.00.');
    expect(even?.figures.map((one) => one.amount)).toEqual(['-70', '-40', '15', '-45', '49950']);
  });
  // Catches: a sentence made from something that isn't known now, and "no stop" where a stop only couldn't be read.
  it('says nothing about what isn’t known now', () => {
    const none = foundOpen(open({ whatIf: whatIf(), coins: null, atEntry: () => null, trades: [{ ...short, guardsRead: 'unknown' }] }));
    expect(none).toEqual([]);
  });
  // Catches: "has no stop" emitted when guards are stale ('old'), unread ('unknown'), runtime-missing, or already fired; types alone do not prevent stale ('old') or fired positions from passing a loose absence check.
  it('never claims a trade has no stop unless its guards were freshly read', () => {
    const missing = (p: Position): Position => {
      const copy: Partial<Position> = { ...p };
      delete copy.guardsRead;
      return copy as Position;
    };
    const ids = (trades: readonly Position[]) =>
      foundOpen(open({ coins: [], whatIf: whatIf('-4500'), atEntry: () => null, trades })).map((one) => one.id);
    expect(ids([short])).toEqual(['no stop']);
    expect(ids([{ ...short, guardsRead: 'old' }])).toEqual(['if it moves']);
    expect(ids([{ ...short, guardsRead: 'unknown' }])).toEqual(['if it moves']);
    expect(ids([missing(short)])).toEqual(['if it moves']);
    expect(ids([{ ...short, fired: { trigger: '48000', done: '0.5', left: '1.5' } }])).toEqual(['if it moves']);
    // One stale stopless trade suppresses the count across the account, while a stale trade whose stop WAS seen does not.
    const eth: Position = { ...short, market: 'ETH-PERP', side: 'long', value: '80000' };
    expect(ids([short, { ...eth, guardsRead: 'old' }])).not.toContain('no stop');
    const seen = { orderId: '1', trigger: '48000', result: null, open: null };
    expect(ids([short, { ...eth, stop: seen, guardsRead: 'old' }])).toContain('no stop');
  });
  // Catches: what can cost them most standing behind something else, and a cost in the direction that brings a short money.
  it('puts a near liquidation first, then the trade without a stop with what the move against it costs', () => {
    const asked: string[] = [];
    const moved: Open['whatIf'] = (prices) => (asked.push(JSON.stringify(prices)), whatIf('-4500')(prices));
    const [first, second] = foundOpen(open({ coins: [], whatIf: moved, trades: [{ ...short, room: '0.084', liquidation: '48780' }] }));
    expect([first?.words, first?.urgent]).toEqual(['BTC is 8.4% from your liquidation.', true]);
    expect(second?.words).toBe('Your BTC short has no stop. A 5% rise costs about $4,500.');
    expect(asked[0]).toBe('{"BTC-PERP":"47250"}');
  });
  // Catches: "Your BTC short has a stop" over a trade of which almost everything has none (seen on the beta).
  it('says of a stop for a part how much of the trade it covers, and leads to covering the rest', () => {
    const stop = { orderId: '1', trigger: '52000', result: null, open: null, covers: '0.05', bare: '1.9' };
    const [first] = foundOpen(open({ coins: [], whatIf: whatIf(), trades: [{ ...short, stop }] }));
    expect([first?.id, first?.words]).toEqual(['part stop', 'Only 0.1 of your 2 BTC short have a stop, at 52,000.']);
    expect(first?.opens).toEqual({ to: 'stop', market: 'BTC-PERP' });
    expect(first?.figures[0]).toMatchObject({ name: 'Without a stop', amount: '85500' });
    for (const guardsRead of ['old', 'unknown'] as const) {
      const last = foundOpen(open({ coins: [], whatIf: whatIf(), trades: [{ ...short, stop, guardsRead }] }));
      expect(last.some((one) => one.id === 'part stop')).toBe(false);
    }
    const { orderId, trigger, result, open: made } = stop;
    const whole = foundOpen(open({ coins: [], whatIf: whatIf(), trades: [{ ...short, stop: { orderId, trigger, result, open: made } }] }));
    expect(whole.some((one) => one.id === 'part stop')).toBe(false);
  });
  // Catches: an account that opens with the $5 a tiny trade can cost, and is silent about the large one. A margin that is shared takes the others along.
  it('puts a trade that can cost only its own small margin after what the large ones can cost', () => {
    const large = { ...short, value: '90000' } as Position;
    const tiny = { ...short, market: 'ETH-PERP', side: 'long', value: '199', room: '0.006', liquidation: '1528' } as Position;
    const said = (marginMode: Position['marginMode'], ...more: Position[]) =>
      foundOpen(open({ coins: [], whatIf: whatIf('-4500'), atEntry: () => null, trades: [{ ...tiny, marginMode }, ...more] })).map(
        (one) => [one.words, one.urgent],
      );
    const near = 'ETH is 0.6% from your liquidation.';
    expect(said('isolated', large).slice(0, 2)).toEqual([
      ['Your BTC short has no stop. A 5% rise costs about $4,500.', false],
      [near, false],
    ]);
    // where the stops couldn't be read, what a move costs still comes first
    expect(said('isolated', { ...large, guardsRead: 'unknown' }).slice(0, 2)).toEqual([
      ['If BTC rises 5%, your short costs about $4,500.', false],
      [near, false],
    ]);
    expect(said('cross', large)[0]).toEqual([near, true]);
    expect(said('isolated')[0]).toEqual([near, true]);
    expect(said('isolated', { ...large, room: '0.08' })[0]).toEqual(['BTC is 8% from your liquidation.', true]);
  });
  // Catches: the sentence changing while somebody reads it, because a price went back and forth over a limit or two trades swapped their size.
  it('stays with what it said first until something is clearly nearer or it isn’t true any more', () => {
    const eth = { ...short, market: 'ETH-PERP', side: 'long', value: '80000' } as Position;
    const said = (id: 'near liquidation' | 'no stop' | 'break even', market = 'BTC-PERP') => ({ id, market }) as const;
    const top = (was: Parameters<typeof foundOpen>[1], room: string, more: Partial<Open> = {}) => {
      const [one] = foundOpen(open({ coins: [], whatIf: whatIf('-4500'), trades: [{ ...short, room }, eth], ...more }), was);
      return [one?.id, one?.market];
    };
    const [near, none] = [
      ['near liquidation', 'BTC-PERP'],
      ['no stop', 'BTC-PERP'],
    ];
    expect([top(null, '0.099'), top(null, '0.101')]).toEqual([near, none]);
    expect(['0.099', '0.101', '0.12'].map((room) => top(said('near liquidation'), room))).toEqual([near, near, near]);
    expect(top(said('near liquidation'), '0.13')).toEqual(none);
    expect(['0.101', '0.099', '0.08'].map((room) => top(said('no stop'), room))).toEqual([none, none, none]);
    expect(top(said('no stop'), '0.07')).toEqual(near);
    // the other trade is the larger one now
    expect(top(said('no stop'), '0.3', { trades: [short, { ...eth, value: '91000' }] })).toEqual(none);
    expect(top(null, '0.3', { trades: [short, { ...eth, value: '91000' }] })).toEqual(['no stop', 'ETH-PERP']);
    // it has a stop now, or one that comes too late
    const stop = partial<NonNullable<Position['stop']>>({ trigger: '59000' });
    expect(top(said('no stop'), '0.3', { trades: [{ ...short, stop }, eth] })).toEqual(['no stop', 'ETH-PERP']);
    expect(top(said('break even'), '0.3', { weak: () => ({ why: 'late', price: '61000' }) })).toEqual(['late stop', 'BTC-PERP']);
    // nothing that is near is kept from the list
    expect(foundOpen(open({ coins: [], trades: [{ ...short, room: '0.099' }] }), said('no stop')).map((one) => one.id)).toContain(
      'near liquidation',
    );
  });
  // Catches: "a 5% rise costs about $4,500" twice, once for the trade without a stop and once for the same trade alone.
  it('says what a move costs once', () => {
    const ids = (more: Partial<Position>) =>
      foundOpen(open({ coins: [], whatIf: whatIf('-4500'), atEntry: () => null, trades: [{ ...short, ...more }] })).map((one) => one.id);
    expect(ids({})).toEqual(['no stop']);
    expect(ids({ stop: partial<NonNullable<Position['stop']>>({}) })).toEqual(['if it moves']);
  });
  // Catches: the ending of another open trade told as this one's, and a cost where the exchange may close it on the way.
  it('looks at the ending of the trade it speaks of, and says no cost where a forced close can’t be ruled out', () => {
    const long = { ...short, market: 'ETH-PERP', side: 'long', value: '900' } as Position;
    const ends = [
      { market: 'ETH-PERP', profit: '0', ends: 'liquidation' as const },
      { market: 'BTC-PERP', profit: '-4500', ends: null, fills: 1 },
    ];
    const first = (more: Partial<WhatIf>) =>
      foundOpen(
        open({ coins: [], trades: [long, short], whatIf: () => partial<WhatIf>({ change: '-4500', positions: ends, ...more }) }),
      )[0];
    expect(first({})?.words).toBe('Your BTC short has no stop. A 5% rise costs about $4,500.');
    expect(first({})?.figures[0]?.name).toBe('If BTC rises 5%, after an order on the way');
    expect(first({ unsure: true })?.words).toBe('Your BTC short has no stop.');
  });
  // Catches: "you'd lose $900" about trades that share their margin, without that they are closed by force together or that it may happen.
  it('says who is liquidated when everything moves, what is gone at worst, and where it can’t be ruled out', () => {
    const two = [short, { ...short, market: 'ETH-PERP' }] as Position[];
    const asked: string[][] = [];
    const all = (more: Partial<WhatIf>) =>
      foundOpen(
        open({
          trades: two,
          coins: [],
          opening: [{ market: 'SOL-PERP', mark: '100' }],
          whatIf(prices) {
            asked.push(Object.keys(prices));
            return partial<WhatIf>({
              change: '-900',
              positions: two.map(({ market }) => ({ market, profit: '-450', ends: null })),
              ...more,
            });
          },
        }),
      ).find((one) => one.id === 'if everything moves');
    expect(all({})?.words).toBe('If everything falls 10%, you’d lose about $900.');
    expect(asked).toContainEqual(['SOL-PERP', 'BTC-PERP', 'ETH-PERP']);
    expect(all({ unsure: true })?.words).toBe(
      'If everything falls 10%, you’d lose about $900. That the exchange closes a trade by force on the way can’t be ruled out.',
    );
    // Catches: a stop of an order that waits told as the end of one of their trades, and a sum that is silent about an order it leaves out.
    const ends = two.map(({ market }) => ({ market, profit: '-450', ends: null }));
    expect(all({ positions: [...ends, { market: 'SOL-PERP', profit: '-15', ends: 'stop', opens: true }] })?.words).toBe(
      'If everything falls 10%, you’d lose about $900. Your waiting SOL order would fill, and that is counted.',
    );
    expect(all({ leftOut: ['SOL-PERP'] })).toBeUndefined();
    const gone = all({ worst: '-1000', positions: two.map(({ market }) => ({ market, profit: '-450', ends: 'liquidation' })) });
    expect(gone?.words).toBe('If everything falls 10%, you’d lose about $900. Of your trades, two would be liquidated.');
    const some = { way: 'falls', percent: 10, lost: dec('-900')!, unsure: false } as const;
    expect(everythingWords({ ...some, gone: 1, stops: 2, targets: 1 })).toMatch(
      / Of your trades, one would be liquidated, two would end at their stop and one at its target\.$/,
    );
    expect(everythingWords({ ...some, gone: 1, stops: 0, targets: 2 })).toMatch(
      /one would be liquidated and two would end at their target\.$/,
    );
    expect(gone?.figures.at(-1)).toMatchObject({ name: 'If the exchange keeps the rest of the margin', amount: '-1000' });
  });
});

describe('the last weeks', () => {
  const facts = factsOf([ended('a', on(3), '20'), ended('b', on(9), '1576.19'), ended('c', on(15), '-40'), ended('d', on(22), '12')]);
  const rows = [fill(on(20), '-100'), fill(on(21, 0), '-4.501'), fill(on(23), '-3'), fill(on(24), '0.25')];
  const weeks = { facts, untold: [], rows, silent: false, from: 0 };
  it('tells the best trade of the month with its costs, and what the days since Monday cost', () => {
    const [best, fees] = foundLately(weeks, NOW);
    expect([best?.words, best?.at, best?.trades]).toEqual(['Your best trade this month: XRP long, +$1,576.19.', on(9), ['b']]);
    expect(best?.figures.map((one) => one.amount)).toEqual(['1576.19', '1577.69', '-1.5', '0']);
    expect(fees?.words).toBe('You paid $7.25 in fees this week.');
  });
  // Catches: "You paid $7.25 in fees this week" over an Activity that says $10.50, because only the trades were counted; and a sum of the rest while
  // nobody knows what one of them cost.
  it('counts every fee of the week, and says nothing while one of them isn’t known', () => {
    const left = { ...fill(on(22), '-3'), group: 'money' as const, market: null, paidFor: 'withdrawals' as const };
    const gas = { ...left, cost: dec('-0.25')!, paidFor: 'the network' as const };
    const of = (more: readonly Row[], silent = false) =>
      foundLately({ ...weeks, rows: [...rows, ...more], silent }, NOW).find((one) => one.id === 'fees this week');
    expect(of([left, gas])?.words).toBe('You paid $10.50 in fees this week.');
    expect(of([left, gas])?.figures.map((one) => [one.name, one.amount])).toEqual([
      ['Fees', '-10.5'],
      ['Trading', '-7.25'],
      ['Withdrawals', '-3'],
      ['Network', '-0.25'],
    ]);
    expect(of([{ ...gas, cost: ZERO, uncounted: 'What ETH was worth isn’t known.' }])).toBeUndefined();
    expect(of([left, gas], true)).toBeUndefined();
  });
  // Catches: "your best trade" while the best one may be among those that nobody can tell or that the exchange no longer lists.
  it('names no best trade of a month that wasn’t read whole', () => {
    const ids = (part: Partial<typeof weeks>) => foundLately({ ...weeks, ...part }, NOW).map((one) => one.id);
    expect(ids({ untold: [{ market: 'BTC-PERP', at: on(5) }] as never })).toEqual(['fees this week']);
    expect(ids({ from: on(2) })).toEqual(['fees this week']);
    expect(ids({ from: on(22) })).toEqual([]);
  });
});

// Catches: "your last trade" about an older one, while the one that really ended last can't be told.
it('names the last trade only when no other one ended after it', () => {
  const trades = [ended('a', on(23), '-12.22'), ended('b', on(20), '5')].map((one) => one.trade);
  expect(lastTrade(trades, [], NOW)?.words).toBe('No trade open now. Your last one: XRP long, closed yesterday, −$12.22.');
  expect(lastTrade(trades, [{ market: 'BTC-PERP', at: on(24) }], NOW)).toBeNull();
});

// Catches: a losing trade that opened and closed in one moment counted as "opened right after a loss", because it was taken for the one before itself.
it('never takes a trade for the one before itself', () => {
  const facts = factsOf([ended('a', on(3), '-5'), ended('b', on(9), '-7'), ended('c', on(9) + 60_000, '4')]).map((one) =>
    one.id === 'b' ? { ...one, from: one.to } : one,
  );
  expect([...before(facts)].map(([one, was]) => [one.id, was.id])).toEqual([
    ['b', 'a'],
    ['c', 'b'],
  ]);
});

// Catches: the reading missing a trade opened after a loss because it closed on the next UTC day.
it('counts from the moment the daily limit is reached through the last opening before midnight', () => {
  const trades = Array.from({ length: 30 }, (_, i) => {
    const at = Date.UTC(2026, 10, 1 + i * 3, 1);
    const first = ended(`first-${i}`, at, '-11');
    return i < 8 ? [first, ended(`next-${i}`, at + 60_000, '-50'), ended(`overnight-${i}`, at + 23 * 3_600_000, '-50')] : [first];
  }).flat();
  const facts = factsOf(trades).map((one) => ({ ...one, share: chartValue(one.id.startsWith('first-') ? '-0.11' : '-0.50') }));
  const found = KINDS.map((kind) => kind({ facts, since: null, booked: null })).find((one) => one?.id === 'after a bad start');
  expect(found?.trades).toEqual(Array.from({ length: 8 }, (_, i) => [`overnight-${7 - i}`, `next-${7 - i}`]).flat());
  expect(found?.figures.map((one) => one.amount)).toEqual(['-10', '-800', '-330', '8', '16']);
});

// Catches: somebody who signs in on the same page being shown what was read from the trades of the person before them.
it('never shows one person what another one’s trades say', async () => {
  type From = Parameters<typeof inPieces>[0] extends { read(): Answer<infer F> } ? F : never;
  const of = (whose: string): Answer<From> => ({
    at: NOW,
    value: { whose, ended: [ended(whose, on(3), '20')], untold: [], rows: [fill(on(3), '-1')], silent: false, start: null, left: false },
  });
  let now = of('one');
  const watchers = new Set<() => void>();
  const made = inPieces({ read: () => now, watch: (tell) => (watchers.add(tell), () => void watchers.delete(tell)) });
  const seen: string[] = [];
  const look = () => {
    const is = made.read();
    if ('value' in is) seen.push(`${('value' in now && now.value.whose) || ''} sees ${is.value.weeks.facts.map((one) => one.id).join()}`);
  };
  const stop = made.watch(look);
  look();
  await vi.waitFor(() => expect(seen).toContain('one sees one'));
  now = of('two');
  for (const tell of watchers) tell();
  look();
  await vi.waitFor(() => expect(seen).toContain('two sees two'));
  stop();
  expect([...new Set(seen)]).toEqual(['one sees one', 'two sees two']);
});

// Catches: the sentence somebody is reading, or is about to press, sliding away when their past has been read.
it('leaves the first sentence where it is when the past comes in', () => {
  const [stop, even, last] = (['no stop', 'break even', 'last trade'] as const).map((id) => partial<Finding>({ id }));
  const habits = (['costs', 'held'] as const).map((id) => partial<Found>({ id, theme: id as Found['theme'], good: false }));
  const ids = (...of: Parameters<typeof bestOf>) => bestOf(...of).map((one) => one.id);
  expect(ids({ open: [stop!, even!], lately: [], habits: [] }, true)).toEqual(['no stop']);
  expect(ids({ open: [stop!, even!], lately: [], habits }, false)).toEqual(['no stop', 'costs', 'held', 'break even']);
  expect(ids({ open: [], lately: [last!], habits }, false)).toEqual(['last trade', 'costs', 'held']);
});

// Catches: "No closed trade yet" to somebody whose trades of the last months are still on their way behind the copy.
it('never says that nobody traded while the past of a copy is still coming, or never came', () => {
  const nothing: Parameters<typeof pastOf>[0] = {
    at: NOW,
    value: partial<{ from: never; weeks: never; habits: never }>({ from: { rows: [] } as never, weeks: { facts: [] } as never }),
  };
  const copied = (past: CopiedPast | null): CopyNow => partial<CopyNow>({ at: 'copied', made: partial<Copied>({ past }) });
  const past = (state: CopiedPast['state']) =>
    beforeOf({
      is: 'known',
      at: NOW,
      value: copied({ state, trades: 0, from: null, funding: null, older: false, left: 0, words: 'It gave none.' }),
    });
  expect(pastOf(nothing, past('coming')).state).toBe('reading');
  expect(pastOf(nothing, beforeOf({ is: 'loading' })).state).toBe('reading');
  const [here, days] = [
    { state: 'here' as const, trades: 3, from: null, funding: null, older: false, left: 0, words: '' },
    [fill(on(22), '-1'), fill(on(23), '-1')],
  ];
  const listed = (rows: Row[]) => ({ at: NOW, value: { ...nothing.value, from: { rows } as never } });
  expect([[], days, [fill(on(3), '-1'), ...days]].map((rows) => pastOf(listed(rows), here).state)).toEqual(['reading', 'reading', 'few']);
  expect(pastOf(nothing, past('missing'))).toMatchObject({ state: 'unread', words: 'It gave none.' });
  for (const none of [past('here'), beforeOf({ is: 'known', at: NOW, value: copied(null) }), beforeOf(null)])
    expect(pastOf(nothing, none)).toMatchObject({ state: 'few', words: expect.stringMatching(/^No closed trade yet\./) });
});

// Catches: "BTC cost you $300" and "your five largest losses" from the newest part of a history, while an older trade could make both untrue.
it('names the start and no ranking where older trades are missing', async () => {
  const trades = Array.from({ length: 60 }, (_, i) => {
    const one = ended(`t${i}`, on(1) + i * 3_600_000 * 6, i % 6 === 0 ? '-30' : '2');
    return {
      ...one,
      trade: {
        ...one.trade,
        market: i % 6 === 0 ? 'BTC-PERP' : i % 2 ? 'XRP-PERP' : 'SOL-PERP',
        ended: i % 6 === 0 ? ('liquidation' as const) : one.trade.ended,
      },
    };
  });
  const rows = trades.map((one) => partial<Row>({ ...fill(one.trade.closedAt, '-1.5'), closed: one.closed, market: one.trade.market }));
  const read = async (cut: boolean) =>
    (await workedOut(fromOf({ whose: 'me', ended: trades, untold: [], rows, silent: false, cut, came: null }), () => false))?.habits ?? [];
  const [all, later] = [await read(false), await read(true)];
  const ids = (found: readonly Found[]) => found.map((one) => one.id);
  const ranked = ['coin that carries', 'coin that costs', 'few losses', 'few wins', 'given back'];
  expect(ids(all)).toContain('coin that costs');
  expect(ids(later).filter((id) => ranked.includes(id))).toEqual([]);
  expect(all.find((one) => one.id === 'costs')?.words).toMatch(/^Your trades lost \$200\.00\. \$\d+\.\d\d of it is fees\.$/);
  expect(later.find((one) => one.id === 'costs')?.words).toMatch(/^Your trades lost \$200\.00 since 1 Dec\. /);
  expect(later.find((one) => one.id === 'liquidations')?.words).toBe(
    'Nine of your trades since 1 Dec ended in a liquidation. They cost $270.00, 100% of all you lost in that time.',
  );
});

// Catches: what older trades came to told without the funding they paid, and "your best trade" while others didn't come along with the copy.
it('counts only what was opened once the funding is known, and says from when that is', async () => {
  const trades = Array.from({ length: 30 }, (_, i) => ended(`t${i}`, on(1 + i / 2), i < 6 ? '-500' : '9'));
  const rows = trades.map((one) => partial<Row>({ ...fill(one.trade.closedAt, '-1.5'), closed: one.closed }));
  const of = (came: Partial<CopiedPast>) =>
    fromOf({
      whose: 'me',
      ended: trades,
      untold: [],
      rows,
      silent: false,
      cut: false,
      came: { state: 'here', trades: 30, from: null, funding: on(1), older: false, left: 0, words: '', ...came },
    });
  expect(of({})).toMatchObject({ start: null, left: false, untold: [] });
  const known = of({ funding: on(4, 0) });
  // the first fill after it, so that no sentence names an earlier day than "24 fills since 4 Dec"
  expect([known.start, known.ended.length, known.untold.length]).toEqual([on(4), 24, 6]);
  const made = await workedOut(known, () => false);
  // 24 trades with 10.50 before a fee of 1.50 each: nothing of the 3,000 lost before that
  const costs = made?.habits.find((one) => one.id === 'costs');
  expect(costs?.figures.map((one) => one.amount)).toEqual(['252', '-36', '0', '216']);

  // funding that came in: "$100.00 of the $50.00 is fees" is no sentence
  const paid = { made: dec('-10')!, fees: dec('100')!, funding: dec('60')!, left: dec('-50')!, since: null };
  expect(costsWords(paid)).toBe('Your trades lost $50.00. They paid $100.00 in fees, and funding brought $60.00.');
  // Activity adds the coins to it, so beside that sum the sentence says which trades it means
  expect(costsWords({ ...paid, coins: true })).toMatch(/^Your futures trades lost \$50\.00\. /);

  // a coin is no trade: what it made isn't always known, so neither that nor its fee is in the sum, and the sentence says so
  const coin = { ...fill(on(5), '-7'), market: 'HYPE-USDC' };
  const sold = [partial<Row>({ ...coin, closed: dec('900')!, sold: dec('900')! }), partial<Row>({ ...coin, blind: 'HYPE' })];
  const beside = await workedOut({ ...known, rows: [...rows, ...sold] }, () => false);
  expect(beside?.habits.find((one) => one.id === 'costs')).toMatchObject({
    words: costs?.words.replace('your trades', 'your futures trades'),
    figures: costs?.figures,
    how: expect.stringContaining('The coins you bought and sold aren’t counted in'),
  });
  expect(foundLately((await workedOut(of({ left: 2 }), () => false))!.weeks, NOW)).toEqual([]);

  const none = await workedOut(of({ funding: NOW }), () => false);
  expect(
    pastOf({ at: NOW, value: none! }, { state: 'here', trades: 30, from: null, funding: NOW, older: false, left: 0, words: '' }),
  ).toMatchObject({
    state: 'unread',
    words: 'What you paid in funding is known only since 24 Dec, so older trades can’t be counted.',
  });
});

// Catches: a screen writing a sentence of its own about an account that was read and not copied yet, which says something else a second later.
it('says the same about an account that was only read, and nothing that isn’t known of it', () => {
  const row = (symbol: string) => ({ symbol, side: 'short', size: '2', entryPrice: '50000', markPrice: '45000' });
  const short = partial<Position>({
    market: 'BTC-PERP',
    side: 'short',
    mark: '45000',
    value: '90000',
    stop: null,
    guardsRead: 'known',
    liquidation: null,
  });
  const read = (part: Partial<ReadAccount>, orders: object[] = []) => {
    const known = readingOf({
      at: NOW,
      trades: [short],
      coins: [],
      account: partial<ReadAccount['account']>({
        positions: ['BTC-PERP', 'SOL-PERP'].map(row) as never,
        orders: orders as never,
        protections: [],
      }),
      whatIf: () => partial<WhatIf>({ change: '-4500', positions: [{ market: 'BTC-PERP', profit: '-4500', ends: null }] }),
      ...part,
    }).read();
    return known.is === 'known' ? known.value : null;
  };
  expect(read({})?.first).toMatchObject({
    words: 'Your BTC short has no stop. A 5% rise costs about $4,500.',
    stands: 'Your BTC short has no stop.',
  });
  // read again a moment later, as the copy of it: the price has crossed the limit in between
  const crossed = (room: string) => read({ trades: [{ ...short, size: '3', liquidation: '49500', room }] })?.first?.id;
  expect([crossed('0.099'), crossed('0.101')]).toEqual(['near liquidation', 'near liquidation']);
  expect(read({ trades: [{ ...short, size: '4', liquidation: '49500', room: '0.101' }] })?.first?.id).toBe('no stop');
  expect(read({})?.past).toMatchObject({ state: 'unread', words: 'What was traded before comes along with the copy.' });
  const two = { trades: [short, { ...short, market: 'SOL-PERP' }] };
  expect(read(two)?.all.map((one) => [one.id, one.stands])).toEqual([
    ['no stop', 'Your BTC short has no stop.'],
    ['if everything moves', ''],
  ]);
  // an order elsewhere opens a trade on the way, at a price that isn't known
  const opens = { symbol: 'ETH-PERP', side: 'buy', status: 'open', remaining: '2', reduceOnly: false, price: '2000' };
  expect(read(two, [opens])?.all.map((one) => one.id)).toEqual(['no stop']);
  expect(read({ trades: [{ ...short, guardsRead: 'unknown' }] })?.first?.id).not.toBe('no stop');
});
