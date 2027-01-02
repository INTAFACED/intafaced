import { beforeEach, describe, expect, it, vi } from 'vitest';
import { behindEach } from '../../base/aside';
import { bareTradesLine, bareTradesOf } from '../../base/bare-trades';
import { cmp, sub } from '../../base/dec';
import { percentAsked } from '../../base/asked-move';
import { byLoss, moveOf } from '../../base/trade-risk';
import type { Draft, Known, Plug, Quote } from '../../plug';
import type { CopyPart, Found, FoundOrder, FoundTrade } from '../../plug/copy';
import type { HurtMarket } from '../../../features/trade/risk/hurt';
import { cell } from '../cell';
import { publicMarks } from '../market';
import type { Store } from '../store';
import type { AskBefore } from './before';
import { lookOnly } from './look-only';
import { readBook } from './read-book';

/** What each market wants kept, once it is read. The rest of this file goes without it, as an account does until it is here. */
const steps = vi.hoisted(() => ({ rate: new Map<string, string>(), told: new Set<() => void>() }));
vi.mock('../risk/steps.ts', async () => {
  const { derive, perKey } = await import('../store');
  const marginRules = perKey((symbol) => {
    const rate: Store<string | null> = {
      read: () => steps.rate.get(symbol) ?? null,
      watch: (tell) => (steps.told.add(tell), () => void steps.told.delete(tell)),
    };
    return derive((get): HurtMarket | null => {
      const maintenanceRate = get(rate);
      return maintenanceRate === null
        ? null
        : {
            symbol,
            tickSize: '0.01',
            marginTiers: {
              known: true,
              value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate, maintenanceDeduction: '0' }],
            },
            listedBy: { known: false },
            session: { known: false },
            mark: { known: false },
          };
    });
  });
  return { marginRules };
});
const stepsCome = (rates: Readonly<Record<string, string>>) => {
  for (const [symbol, rate] of Object.entries(rates)) steps.rate.set(symbol, rate);
  for (const tell of steps.told) tell();
};
beforeEach(() => steps.rate.clear());

const partial = <T>(one: Partial<T>): T => one as T;
const AT = Date.parse('2026-12-26T03:42:00.000Z');
const trade = (one: Partial<FoundTrade> & Pick<FoundTrade, 'market' | 'side' | 'size' | 'value' | 'result'>): FoundTrade => ({
  entry: '100',
  leverage: '5',
  isolated: false,
  margin: '0',
  liquidation: null,
  ...one,
});
const btc = trade({
  market: 'BTC-PERP',
  side: 'short',
  size: '0.0325',
  value: '1604.59',
  result: '-12.34',
  entry: '49000',
  margin: '320.918',
});
const eth = trade({ market: 'ETH-PERP', side: 'long', size: '2', value: '3137.6', result: '40.02', entry: '1548.79', margin: '627.52' });
const own = trade({
  market: 'SOL-PERP',
  side: 'long',
  size: '10',
  value: '604.45',
  result: '3',
  isolated: true,
  margin: '61',
  liquidation: '55',
});
const stop: FoundOrder = {
  id: '7',
  market: 'ETH-PERP',
  side: 'sell',
  kind: 'stop',
  trigger: '1500',
  price: null,
  size: '2',
  closesOnly: true,
  placed: AT - 1_000,
  behind: null,
};
const found: Found = {
  address: null,
  at: AT,
  byKey: null,
  others: [],
  restless: null,
  there: '10200.68',
  here: '10200.68',
  elsewhere: null,
  history: null,
  dollars: '9970',
  trades: [btc, eth, own],
  orders: [stop],
  coins: [{ coin: 'HYPE', size: '3', worth: '200' }],
  left: [],
  leftInAll: 0,
  turned: [],
  line: null,
};
const SIGNED_IN = { mayRead: () => false };
const quote = (mark: string) => ({ mark }) as Quote;
type Prices = Readonly<Record<string, Quote>>;
const THEN: Prices = {
  'BTC-PERP': quote('49372'),
  'ETH-PERP': quote('1568.8'),
  'SOL-PERP': quote('60.445'),
  'HYPE-USDC': quote('66.7'),
};

/** The plug of a person who has a book of their own. Whatever a room reads of it by name is noted. */
function person(as: 'visitor' | 'person' = 'person') {
  const prices = cell<Prices>({ is: 'loading' });
  const taken = new Set<string>();
  const saved = new Map<string, unknown>();
  const sent = vi.fn();
  const mine = { read: () => ({ is: 'known', value: 'MINE', at: 0 }), watch: () => () => undefined };
  const copy = { clear: vi.fn(async () => ({ at: 'none' })), read: vi.fn(async () => ({ at: 'read' })) };
  const all: Record<string, unknown> = {
    mode: 'practice',
    who: { read: () => ({ is: 'known', value: { as, name: null, blocked: null }, at: 0 }), watch: () => () => undefined },
    markets: mine,
    quotes: prices,
    quote: () => mine,
    book: () => mine,
    prints: () => mine,
    candles: () => mine,
    watchlist: mine,
    copy,
    kept: (name: string, first: unknown) => ({
      ...mine,
      read: () => ({ ...mine.read(), value: saved.get(name) ?? mine.read().value }),
      set: (value: unknown) => void saved.set(name, value ?? first),
    }),
    ...Object.fromEntries(
      ['positions', 'orders', 'account', 'holdings', 'fills', 'trades', 'events', 'dangers', 'past'].map((k) => [k, mine]),
    ),
    ...Object.fromEntries(
      ['review', 'send', 'preview', 'say', 'whatIf', 'money', 'daily', 'person', 'owned', 'waits'].map((k) => [k, sent]),
    ),
  };
  const plug = new Proxy(partial<Plug>({}), {
    get: (_none, name) => {
      if (typeof name !== 'string') return undefined;
      taken.add(name);
      return all[name];
    },
  });
  const go = (value: Prices, at = AT + 1_000, is: 'known' | 'old' = 'known') => prices.set({ is, value, at });
  return { plug, go, prices, taken, saved, sent, copy: Object.assign(partial<CopyPart>({}), copy) };
}
const value = <T>(known: Known<T>): T => {
  if (!('value' in known)) throw new Error(known.is);
  return known.value;
};

// Catches: another amount on the desk than on Home for the same trade, because each of them worked it out from prices of its own.
it('gives Home and the desk the same figures at every price, and the same answer to a move of 5%', () => {
  const { plug, go } = person();
  const [home, desk] = [readBook(plug, found), lookOnly(plug, found, SIGNED_IN)];
  const answers = (of: Plug) => byLoss(of.whatIf, value(of.positions.read()), percentAsked(null)).map((x) => [x.trade.market, x.change]);
  for (const btcAt of ['49372', '50000.5', '47123.9']) {
    go({ ...THEN, 'BTC-PERP': quote(btcAt) });
    expect(desk.positions.read()).toBe(home.positions.read());
    expect(desk.account.read()).toBe(home.account.read());
    expect(answers(desk)).toEqual(answers(home));
  }
  const [short, long] = value(desk.positions.read());
  // 0.0325 × 47,123.9 × 5%, and nothing of it is rounded away
  expect(moveOf(desk.whatIf, short!, 5).change).toBe('-76.5763375');
  // the stop at 1,500 ends the trade before the price has fallen by 5%
  expect(moveOf(desk.whatIf, long!, -5)).toMatchObject({ change: '-137.6', ends: 'stop' });
});

// Catches: a result that drifts from the one the exchange shows, a margin that stays behind, and a total that doesn't follow its parts.
it('moves only what follows the price, and to the last digit', () => {
  const { plug, go } = person();
  const { positions, account, holdings } = readBook(plug, found);
  expect(value(positions.read()).map((p) => p.profit)).toEqual(['-12.34', '40.02', '3']);
  go({ ...THEN, 'BTC-PERP': quote('50000'), 'SOL-PERP': quote('61'), 'HYPE-USDC': quote('70') });
  const [short, long, isolated] = value(positions.read());
  expect(short).toMatchObject({ mark: '50000', value: '1625', profit: '-32.75', margin: '325', entry: '49000', size: '0.0325' });
  expect(long).toMatchObject({ profit: '40.02', margin: '627.52', stop: { trigger: '1500' } });
  // the margin of an isolated trade is what was put into it, and its liquidation stays where it was read
  expect(isolated).toMatchObject({ profit: '8.55', margin: '61', liquidation: '55' });
  const all = value(account.read());
  expect(all).toMatchObject({ openProfit: '15.82', equity: '9985.82', marginUsed: '1013.52' });
  expect(sub(all.everything!, found.here)).toBe('-4.86');
  // the desk names the same sum as Home, its coins in it ($3,239.88 there and $2,995.14 here for one account, 26 Dec 2026)
  expect([all.inTrading, all.everything]).toEqual(['10195.82', '10195.82']);
  expect(value(holdings.read()).map((h) => [h.asset, h.value])).toEqual([
    ['HYPE', '210'],
    ['USDC', '9985.82'],
  ]);
});

// Catches: the open result of a trade with money of its own taken off twice, or not at all, before the others are said to share the rest.
it.each([
  // 300 was put in and it made 300: 600 of the 1,000 is its own, and 400 is shared
  ['300', '300'],
  // all of what was put in was taken out again, and more: -300 and 900 are 600 as well
  ['-300', '900'],
])('says a read trade without a stop can cost what the others share: %s put in, %s made', (margin, result) => {
  const { plug, go } = person();
  const alone = { ...own, margin, result };
  const shares = trade({ market: 'ETH-PERP', side: 'long', size: '10', value: '20000', result: '0', leverage: '50', margin: '400' });
  const guard = { ...stop, market: 'SOL-PERP', trigger: '55', size: '10' };
  const { positions, account } = readBook(plug, {
    ...found,
    dollars: sub('1000', result),
    trades: [shares, alone],
    orders: [guard],
    coins: [],
  });
  const said = () => {
    const [open, money] = [value(positions.read()), value(account.read())];
    const behind = behindEach(money, open);
    return [money.equity, behind['ETH-PERP'], bareTradesLine(bareTradesOf(open, { backingEquity: behind }))?.cost];
  };
  expect(said()).toEqual(['1000', '400', '400']);
  // what it makes from here on is its own too, and the others share no more for it
  go({ 'SOL-PERP': quote('61') });
  expect(said()).toEqual(['1005.55', '400', '400']);
});

// Catches: "Prices live" over a price of before the reading, and a price that nobody has as if it were one of now.
it('says from when its prices are', () => {
  const { plug, go, prices } = person();
  const { positions } = readBook(plug, found);
  const now = () => {
    const known = positions.read();
    return 'value' in known ? [known.is, known.at, known.value[0]!.mark] : [known.is];
  };
  const [read, later] = ['49372', AT + 5_000];
  expect(now()).toEqual(['known', AT, read]);
  go({ ...THEN, 'BTC-PERP': quote('40000') }, AT - 1);
  expect(now()).toEqual(['known', AT, read]);
  go({ ...THEN, 'BTC-PERP': quote('50000') }, later);
  expect(now()).toEqual(['known', later, '50000']);
  go({ ...THEN, 'BTC-PERP': quote('50000') }, later, 'old');
  expect(now()).toEqual(['old', later, '50000']);
  const { 'BTC-PERP': _, ...without } = THEN;
  go(without, later);
  expect(now()).toEqual(['old', AT, read]);
  prices.set({ is: 'unknown', why: '' });
  expect(now()).toEqual(['old', AT, read]);
});

const DRAFTS: Draft[] = [
  {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '1' },
    kind: 'market',
    leverage: '1',
    marginMode: 'cross',
    stop: 'none',
    target: 'none',
  },
  { do: 'close', market: 'BTC-PERP', share: '1' } as Draft,
  { do: 'close all' },
  { do: 'flip', market: 'BTC-PERP' },
  { do: 'protect', market: 'ETH-PERP', stop: '1400', target: 'keep' } as Draft,
  { do: 'cancel', orders: ['7'] },
  { do: 'cancel', orders: 'all' },
  { do: 'margin', market: 'SOL-PERP', change: 'add', amount: '1' },
  { do: 'leverage', market: 'BTC-PERP', leverage: '1', marginMode: 'cross' },
];
// Catches: an order, a stop, a close or a cancel that leaves for the person's own account while somebody else's stands on the desk.
it.each(DRAFTS.map((draft) => [draft.do, draft] as const))('refuses "%s" at every step, and asks nobody', async (_, draft) => {
  const { plug, sent } = person();
  const desk = lookOnly(plug, found, SIGNED_IN);
  expect(desk.preview(draft).problems.some((p) => p.weight === 'stops')).toBe(true);
  const reviewed = await desk.review(draft);
  expect(reviewed).toMatchObject({ refused: 'watching.look_only' });
  await expect(desk.send(reviewed as never)).resolves.toMatchObject({ result: 'refused' });
  expect(desk.say('close all', 'BTC-PERP').draft).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

// Catches: the person's own trades, orders, money, alerts or messages beside the borrowed account, and what they keep about them written over.
it('takes nothing of the person’s own account, and leaves what they keep about it alone', () => {
  const { plug, taken, saved, go } = person();
  const desk = lookOnly(plug, found, SIGNED_IN);
  go(THEN);
  for (const part of Object.values(desk)) if (part && typeof part === 'object' && 'read' in part) (part as Plug['account']).read();
  const PUBLIC = [
    'who',
    'markets',
    'quotes',
    'quote',
    'book',
    'prints',
    'candles',
    'lately',
    'interestSince',
    'hourlyRsi',
    'dates',
    'glass',
    'watchlist',
    'copy',
    'kept',
  ];
  // `replay`: only whether there is a room for its ten minutes, and nothing of it is handed on.
  expect([...taken].filter((name) => ![...PUBLIC, 'replay'].includes(name))).toEqual([]);
  expect(desk.replay).toBeUndefined();
  for (const name of ['money', 'daily', 'person', 'owned', 'waits', 'seen', 'told', 'records', 'lines'] as const)
    expect(desk[name]).toBeUndefined();
  // whose it is isn't known, so the desk says nothing about its past instead of "none"
  for (const part of [desk.fills, desk.events, desk.trades!, desk.past!]) expect(part.read().is).toBe('unknown');

  desk.kept!('desk:receipt:mine', null as unknown).set('theirs');
  desk.kept!('desk:bare', null as unknown).set('theirs');
  expect(saved.size).toBe(0);
  expect(desk.kept!('desk:bare', null as unknown).read()).toMatchObject({ value: 'theirs' });
  // how the desk is laid out is the person's, whoever's account stands on it
  desk.kept!('desk:boxes', null as unknown).set('wide');
  expect([...saved]).toEqual([['desk:boxes', 'wide']]);
  // Only the named scan collection follows the person through read-only desks.
  const scans = [{ id: '1', name: 'Morning', set: { floor: 1 } }];
  desk.kept!('desk:scans', null as unknown).set(scans);
  desk.kept!('desk:scans:receipt', null as unknown).set('theirs');
  expect(saved.get('desk:scans')).toEqual(scans);
  expect(saved.has('desk:scans:receipt')).toBe(false);
  expect(lookOnly(plug, found, SIGNED_IN).kept!('desk:scans', null as unknown).read()).toMatchObject({ value: scans });
});

// Catches: "No matches" for the ten costly minutes on the desk, while Home offers them for this very account (seen on the beta).
it('says whether its ten minutes can be looked for, and never offers them where there is no room for it', () => {
  const { plug } = person();
  expect(lookOnly(plug, found, SIGNED_IN).borrowed!.replays).toBeUndefined();
  const there = new Proxy(plug, { get: (of, name) => (name === 'replay' ? {} : Reflect.get(of, name)) });
  expect(lookOnly(there, found, SIGNED_IN).borrowed!.replays).toBe(true);
});

// Catches: a trade or a percent of one account asked about the next one, and an address told of an account that was only lent.
it('keeps the question for both rooms, and for this reading alone', () => {
  const { plug } = person();
  const [home, desk] = [readBook(plug, found), lookOnly(plug, found, SIGNED_IN)];
  home.borrowed!.asked.set({ market: 'ETH-PERP', move: 7.5, all: false });
  expect(value(desk.borrowed!.asked.read())).toMatchObject({ market: 'ETH-PERP', move: 7.5 });
  expect(desk.borrowed!.address).toBeNull();
  // its past comes in a moment later, and it is still the same one
  const later = { ...found, history: { points: [], words: '' } };
  expect(lookOnly(plug, later, SIGNED_IN)).toBe(desk);
  const next = lookOnly(plug, { ...found, at: AT + 60_000 }, SIGNED_IN);
  expect(next).not.toBe(desk);
  expect(value(next.borrowed!.asked.read())).toEqual({ market: null, move: null, all: false });
});

// Catches: the page loaded anew and asking 5% of another trade again, what was asked of one account put to the next, and an address left in the tab.
it('keeps the question over a reload, for the same reading, without a word on whose it is', () => {
  const tab = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => tab.get(key) ?? null,
    setItem: (key: string, said: string) => tab.set(key, said),
  });
  // every `person()` is a page of its own
  const asked = (of: Found) => lookOnly(person().plug, of, SIGNED_IN).borrowed!.asked;
  const address = `0x${'c0'.repeat(20)}`,
    question = { market: 'ETH-PERP', move: -7.5, all: false },
    nothing = { market: null, move: null, all: false };
  asked({ ...found, address }).set(question);
  expect(value(asked({ ...found, address }).read())).toEqual(question);
  expect(value(asked({ ...found, address, at: AT + 60_000 }).read())).toEqual(nothing);
  expect([...tab.values()].join()).not.toContain('c0c0');
  for (const key of tab.keys()) tab.set(key, '{"of":');
  expect(value(asked({ ...found, address }).read())).toEqual(nothing);
  vi.unstubAllGlobals();
});

// Catches: the second at which an order was placed on the account that we lend. The exchange's public record names whoever placed one then.
it('tells the time of an order only for an address that somebody pasted themselves', async () => {
  const orders = (of: Found) => value(lookOnly(person().plug, of, SIGNED_IN).orders.read());
  expect(orders(found)).toMatchObject([{ id: '7', at: AT, undated: true }]);
  const pasted = { ...found, address: `0x${'c0'.repeat(20)}` };
  expect(orders(pasted)).toMatchObject([{ id: '7', at: AT - 1_000 }]);
  expect(orders(pasted)[0]!.undated).toBeUndefined();
  const refused = async (of: Found) => lookOnly(person().plug, of, SIGNED_IN).review({ do: 'close all' });
  expect(await refused(found)).toMatchObject({ words: 'This is a borrowed account. You can look at it, not trade it.' });
  expect(await refused(pasted)).toMatchObject({ words: 'This is a public account. You can look at it, not trade it.' });
});

// Catches: "no fills" about an account whose fills we only don't tell, and a past that is asked for before anybody wants to see it.
it('tells the past of a lent account only as closed trades, and asks for it when somebody looks', async () => {
  const fill = {
    id: '1:buy',
    symbol: 'BTC-PERP',
    side: 'buy' as const,
    size: '1',
    price: '100',
    fee: '0.1',
    made: null,
    at: '2026-12-20T09:00:00.000Z',
  };
  const closed = [{ symbol: 'BTC-PERP', side: 'long' as const, result: '11.75', closedAt: '2026-12-20T00:00:00.000Z' }];
  const told = (lent: boolean) => ({ state: 'here' as const, lent, from: null, closed, fills: lent ? [] : [fill] });
  const deskOf = (of: Found, lent: boolean) => {
    const before = vi.fn<AskBefore>(async () => ({ ok: true, data: { before: told(lent) } }));
    return { before, desk: lookOnly(person().plug, { ...of, reading: '1-1' }, { ...SIGNED_IN, before }) };
  };
  const lent = deskOf(found, true);
  lent.desk.fills.watch(() => undefined);
  expect(lent.before).not.toHaveBeenCalled();
  lent.desk.borrowed!.before!.watch(() => undefined);
  await vi.waitFor(() => expect(value(lent.desk.borrowed!.before!.read()).closed).toMatchObject([{ market: 'BTC-PERP', result: '11.75' }]));
  expect(value(lent.desk.borrowed!.before!.read()).fills).toBeNull();
  expect(lent.desk.fills.read().is).toBe('unknown');

  const pasted = deskOf({ ...found, address: `0x${'c0'.repeat(20)}` }, false);
  pasted.desk.fills.watch(() => undefined);
  await vi.waitFor(() => expect(value(pasted.desk.fills.read())).toMatchObject([{ market: 'BTC-PERP', price: '100', profit: null }]));
  expect(pasted.before.mock.calls).toEqual([['1-1']]);
});

// Catches: leaving that clears the copy a person has made, or a reading from the desk that becomes a copy by itself.
it('leaves without touching a person’s own account, and ends what a visitor read', async () => {
  const signedIn = person();
  const theirs = lookOnly(signedIn.plug, found, SIGNED_IN);
  await theirs.look!(null);
  await expect(theirs.look!(`0x${'c0'.repeat(20)}`)).resolves.toMatchObject({ refused: 'watching.at_home' });
  expect(signedIn.copy.clear).not.toHaveBeenCalled();
  expect(signedIn.copy.read).not.toHaveBeenCalled();
  const visitor = person('visitor');
  await lookOnly(visitor.plug, found, { mayRead: () => true }).look!(null);
  expect(visitor.copy.clear).toHaveBeenCalledOnce();
});

// Catches: prices that stand still for half a minute before somebody signs in, and an older mark over a newer one.
it('puts live marks into the prices that anybody may read', () => {
  const row = {
    symbol: 'A',
    last: null,
    high: null,
    low: null,
    baseVolume: null,
    quoteVolume: null,
    bid: '1',
    ask: '2',
    spread: null,
    mark: '10',
  };
  const read = { venueId: 'here', asOf: new Date(AT).toISOString(), test: false, value: { A: row, B: row } };
  const marks = (all: [string, string | null][], at: number, whole = false) =>
    publicMarks.apply(read, { ch: 'marks', whole, marks: new Map(all), at });
  const next = marks([['A', '10.5']], AT + 700)!;
  expect(next.value.A).toEqual({ ...row, mark: '10.5' });
  expect(next.value.B).toBe(row);
  expect(Date.parse(next.asOf)).toBe(AT + 700);
  expect(marks([['A', '9']], AT - 1)).toBeUndefined();
  // the line took it back, so nobody knows it, and the last one doesn't stand under a new time
  expect(marks([['A', null]], AT + 700)!.value.A!.mark).toBeNull();
  expect(cmp(marks([['B', '11']], AT + 700, true)!.value.B!.mark!, '11')).toBe(0);
});

// Catches: "margin data is incomplete" under every sentence about a borrowed account, and a margin that is said to hold though nobody knows.
describe('the shared margin of an account that is only looked at', () => {
  // 939 of dollars stand behind BTC and ETH, and SOL has its own 61. BTC and ETH made 27.68, so 966.68 is there and 82.81 of it must stay.
  const thin: Found = {
    ...found,
    dollars: '1000',
    orders: [],
    coins: [],
    trades: [{ ...btc, liquidation: '76232' }, { ...eth, liquidation: '1117.85' }, own],
  };
  const RATES = { 'BTC-PERP': '0.0125', 'ETH-PERP': '0.02', 'SOL-PERP': '0.05' };
  const LIVE: Prices = { ...THEN, 'BTC-PERP': quote('52000'), 'ETH-PERP': quote('1500') };
  const fall = (from: Prices, by: number) =>
    Object.fromEntries(['BTC-PERP', 'ETH-PERP'].map((one) => [one, String(Number(from[one]!.mark) * (1 - by))]));
  const looking = (of: Found = thin) => {
    const { plug, go } = person();
    const book = readBook(plug, of);
    book.positions.watch(() => undefined);
    return { book, go };
  };
  const ethOf = (book: Plug, prices: Readonly<Record<string, string>>) => {
    const { unsure, positions } = book.whatIf(prices);
    const one = positions.find((p) => p.market === 'ETH-PERP')!;
    return { unsure: unsure === true, ends: one.ends, price: Number(one.price) };
  };

  it('is only said to hold once the rules of every market in it are here', () => {
    const { book, go } = looking();
    go(THEN);
    expect(ethOf(book, fall(THEN, 0.4)).unsure).toBe(true);
    stepsCome({ 'ETH-PERP': '0.02' });
    expect(ethOf(book, fall(THEN, 0.4)).unsure).toBe(true);
    stepsCome(RATES);
    expect(ethOf(book, fall(THEN, 0.4))).toMatchObject({ unsure: false, ends: null });
    // 966.68 less 1,533.01 for the whole way meets 82.81 less as much of itself 60.95% down
    const out = ethOf(book, fall(THEN, 0.7));
    expect(out).toMatchObject({ unsure: false, ends: 'liquidation' });
    expect(out.price).toBeCloseTo(612.63, 0);
  });

  it('follows the prices, though the prices of a liquidation were read earlier', () => {
    const { book, go } = looking();
    stepsCome(RATES);
    go(LIVE);
    // BTC cost 85.41 more and ETH 137.60: 743.67 is left, and 81.13 of it must stay
    expect(ethOf(book, fall(LIVE, 0.4))).toMatchObject({ unsure: false, ends: null });
    const out = ethOf(book, fall(LIVE, 0.7));
    expect(out).toMatchObject({ unsure: false, ends: 'liquidation' });
    expect(out.price).toBeCloseTo(1500 * (1 - 662.545 / (3000 - 1690 - 81.125)), 0);
    // and ETH alone: the same margin behind it, with only its own way to go
    const alone = ethOf(book, { 'ETH-PERP': '900' });
    expect(alone).toMatchObject({ unsure: false, ends: 'liquidation' });
    expect(alone.price).toBeCloseTo((3000 - 743.67 + 21.125) / 2 / 0.98, 0);
  });

  it('says that it can’t be told when what was read doesn’t fit together', () => {
    const { book, go } = looking({ ...thin, trades: [thin.trades[0]!, { ...eth, liquidation: '1400' }, own] });
    stepsCome(RATES);
    go(THEN);
    expect(ethOf(book, fall(THEN, 0.4)).unsure).toBe(true);
  });
});
